// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { Runtime } from "./runtime.mjs";
import { wire } from "./wire.mjs";
import { companion, ClientError } from "./companion.mjs";
import { setTimeout as delay } from "node:timers/promises";
const [exe, mode] = process.argv.slice(2);
if (!["--serve", "--probe", "--pair"].includes(mode))
  throw Error("Choose a host mode");
const dir = path.resolve("turntether-private");
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = path.join(dir, "pair.key");
if (mode === "--pair") {
  if (!fs.existsSync(file))
    fs.writeFileSync(file, randomBytes(16).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
  console.log("Private pairing key. Enter only in your TurnTether app.");
  console.log(fs.readFileSync(file, "utf8").match(/.{4}/g).join(" "));
  process.exit(0);
}
const lock = path.join(dir, "host.lock");
if (fs.existsSync(lock)) {
  const pid = Number(fs.readFileSync(lock, "utf8"));
  if (!Number.isSafeInteger(pid) || pid <= 0) throw Error("Check host.lock");
  try {
    process.kill(pid, 0);
    throw Error("Host already running");
  } catch (e) {
    if (e.code !== "ESRCH") throw e;
  }
  // Only move the lock of a process which has exited.
  fs.renameSync(lock, lock + "." + pid + ".stale");
}
fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
let runtime,
  socket,
  stop = false;
function shutdown() {
  stop = true;
  socket?.close();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
if (process.env.TURNTETHER_TEST_STDIN === "1") {
  process.stdin.on("end", shutdown);
  process.stdin.resume();
}
async function run() {
  runtime = new Runtime(exe, dir);
  await runtime.start();
  const app = companion(runtime, dir);
  if (mode === "--probe") {
    const result = await app.handle({
      request: crypto.randomUUID(),
      action: "list",
      search: "TurnTether connection check",
    });
    const check = result.threads.find(
      (t) => t.title === "TurnTether connection check",
    );
    if (!check) throw Error("Test conversation missing");
    const view = await app.view(check.id);
    if (
      view.write ||
      !view.messages.some(
        ([role, s]) =>
          ["codex", "final"].includes(role) && s.trim() === "TTConfirmed",
      )
    )
      throw Error("Read check failed");
    console.log("PASS signed-in list, search and view-only transcript");
    return;
  }
  const keys = await wire(fs.readFileSync(file, "utf8"), 1);
  const fingerprint = path.join(dir, "account");
  if (!fs.existsSync(fingerprint))
    fs.writeFileSync(fingerprint, runtime.identity, { flag: "wx" });
  if (fs.readFileSync(fingerprint, "utf8") !== runtime.identity)
    throw Error("Account changed");
  runtime.on("ended", shutdown);
  let watch,
    serial = Promise.resolve(),
    sequence = 0;
  class RelayLimit extends Error {}
  const seen = new Map();
  async function publish(request, result, reply) {
    const body = await keys.seal({ request, sequence: ++sequence, ...result });
    if (reply) return reply(body);
    const response = await fetch("https://ntfy.sh/" + keys.send, {
      method: "POST",
      headers: { Cache: "no", Firebase: "no" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel();
    if (response.status === 429) {
      const wait = Number(response.headers.get("retry-after"));
      console.warn("ntfy rate limit reached.", wait > 0 ? "Retry after " + wait + " seconds." : "");
      throw new RelayLimit();
    }
    if (!response.ok) throw Error("Relay declined update");
  }
  async function update() {
    if (!watch || Date.now() > watch.until) return;
    if (watch.reply?.closed?.()) { watch = null; return; }
    const v = await app.view(watch.id);
    const mark = JSON.stringify(v);
    if (mark !== watch.mark) {
      await publish(watch.request, v, watch.reply);
      watch.mark = mark;
    }
  }
  async function receive(data, reply) {
    let q;
    try {
      const event = reply ? {event:"message", message:data} : JSON.parse(data);
      if (event.event !== "message") return;
      q = await keys.open(event.message);
    } catch {
      return;
    }
    if (!q || typeof q.request !== "string" || seen.has(q.request)) return;
    for (const [key, until] of seen) if (until < Date.now()) seen.delete(key);
    seen.set(q.request, Date.now() + 200000);
    if (q.action === "ping") {
      if (reply) await publish(q.request, {pong:true}, reply);
      return;
    }
    if (q.action !== "older") watch = null;
    try {
      const result = await app.handle(q);
      await publish(q.request, result, reply);
      if (result.id && !result.offset && !result.older) {
        watch = {
          id: result.id,
          request: q.request,
          reply,
          until: Date.now() + 300000,
          mark: result.accepted ? "" : JSON.stringify(result),
        };
        if (result.accepted) await update();
      }
    } catch (e) {
      if (e instanceof RelayLimit) return;
      await publish(q.request, {
        error:
          e instanceof ClientError
            ? e.message
            : "Cannot confirm. Refresh history before trying again.",
      }, reply);
    }
  }
  const schedule = (op) => {
    serial = serial
      .then(op)
      .catch(() =>
        console.warn("Update failed. Check connectivity or relay quota."),
      );
  };
  const stopFile=path.join(dir,"stop-"+process.pid);
  const control=setInterval(()=>{
    if(fs.existsSync(stopFile)){
      fs.rmSync(stopFile,{force:true});
      shutdown();
    }
  },1500);
  let ticking = false;
  const timer = setInterval(() => {
    if (watch && !ticking) {
      ticking = true;
      schedule(async () => {
        try {
          await update();
        } finally {
          ticking = false;
        }
      });
    }
  }, 6000);
  const links = [];
  try {
    const { TURNTETHER_DIRECT, TURNTETHER_RELAY, TURNTETHER_RELAY_TOKEN, TURNTETHER_NTFY } = process.env;
    if (TURNTETHER_DIRECT === "1" || TURNTETHER_RELAY) {
      const { listen, relayClient } = await import("./links.mjs");
      const inbound = (packet, reply) => schedule(() => receive(packet, reply));
      if (TURNTETHER_DIRECT === "1") links.push(await listen(8787, inbound));
      if (TURNTETHER_RELAY) links.push(relayClient(TURNTETHER_RELAY, TURNTETHER_RELAY_TOKEN, inbound));
      console.log("Private routes enabled. Press Ctrl+C to stop.");
    }
    if (TURNTETHER_NTFY === "0") {
      if (!links.length) throw Error("No routes configured");
      while (!stop) await delay(500);
      return;
    }
    while (!stop) {
      await new Promise((resolve) => {
        socket = new WebSocket("wss://ntfy.sh/" + keys.receive + "/ws");
        let last = Date.now();
        const pulse = setInterval(() => {
          if (Date.now() - last > 95000) socket.close();
        }, 15000);
        socket.onmessage = (e) => {
          last = Date.now();
          schedule(() => receive(e.data));
        };
        socket.onopen = () =>
          console.log("TurnTether listening. Press Ctrl+C to stop.");
        socket.onerror = () => socket.close();
        socket.onclose = () => {
          clearInterval(pulse);
          resolve();
        };
      });
      if (!stop) await delay(4000);
    }
  } finally {
    for (const link of links) link.close();
    clearInterval(control);
    clearInterval(timer);
    await serial;
  }
}
try {
  await run();
} catch {
  console.error("Host stopped. Check sign-in, pairing and network.");
  process.exitCode = 1;
} finally {
  try {
    await runtime?.close();
  } finally {
    fs.unlinkSync(lock);
  }
}
