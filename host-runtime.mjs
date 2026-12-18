// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { peerUpdates } from "./update-peer.mjs";
import { Runtime } from "./runtime.mjs";
import { wire } from "./wire.mjs";
import { hostQuota } from "./host-quota.mjs";
import { channel } from "./channel.mjs";
import { companion } from "./companion.mjs";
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
  runtime.on("ended", intentional => {
    if (!intentional && !stop) process.exitCode = 1;
    shutdown();
  });
  const {combined,desktopClient,desktopStamp,sameDesktop,probeDesktop}=await import("./live-link.mjs");
  const transport = channel(combined(app,desktopClient(dir)), keys, {budget:hostQuota(dir),updates:peerUpdates(dir)});
  const stopFile=path.join(dir,"stop-"+process.pid);
  const ticket=path.join(dir,"maintenance.json");
  let checking=false,lastCheck=0;
  function eligible(){
    if(stop||process.env.TT_MANAGED_HOST!=="1"||!fs.existsSync(ticket)||
       fs.existsSync(stopFile)||
       fs.existsSync(path.join(dir,"disable-watch")))return false;
    try{
      const t=JSON.parse(fs.readFileSync(ticket,"utf8"));
      const journal=JSON.parse(fs.readFileSync(path.join(dir,"updates","journal.json"),"utf8"));
      return sameDesktop(t.desktop,desktopStamp(dir))&&journal.phase==="ready"&&journal.sequence===t.sequence&&t.pid===process.pid&&t.until>Date.now()&&t.until-Date.now()<=600000&&
        fs.readFileSync(path.join(dir,"automatic.enabled"),"utf8")==="enabled";
    }catch{return false;}
  }
  const control=setInterval(()=>{
    if(fs.existsSync(stopFile)){
      fs.rmSync(stopFile,{force:true});
      shutdown();
    }else if(!checking&&Date.now()-lastCheck>=15000&&eligible()){
      checking=true;lastCheck=Date.now();
      transport.drainForMaintenance(async()=>{
        if(!await app.maintenanceIdle()||!eligible())return false;
        const t=JSON.parse(fs.readFileSync(ticket,"utf8"));
        if(!t.desktop)return true;
        const current=await probeDesktop(dir,t.desktop);
        return sameDesktop(t.desktop,current);
      },()=>{
        if(!eligible())return false;
        process.exitCode=75;
        shutdown();
        return true;
      }).catch(()=>{}).finally(()=>{checking=false;});
    }
  },1500);
  const links = [];
  try {
    const { TURNTETHER_DIRECT, TURNTETHER_RELAY, TURNTETHER_RELAY_TOKEN, TURNTETHER_NTFY } = process.env;
    if (TURNTETHER_DIRECT === "1" || TURNTETHER_RELAY) {
      const { listen, relayClient } = await import("./links.mjs");
      const { inbound } = transport;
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
          transport.inbound(e.data);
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
    await transport.close();
  }
}
try {
  // A selector switch may have finished while the entry module was loading.
  const selector=path.join(dir,"host-selection.json");
  const active=fs.existsSync(selector)?JSON.parse(fs.readFileSync(selector,"utf8")).active:null;
  const expected=active===null?path.dirname(process.argv[1]):path.join(dir,"host-"+active);
  if(fs.realpathSync(expected)!==fs.realpathSync(import.meta.dirname))throw Error("Host selection changed during launch");
  await run();
} catch {
  console.error("Host stopped. Check sign-in, pairing and network.");
  process.exitCode = 1;
} finally {
  try {
    await runtime?.close({maintenance:process.exitCode===75});
  } catch(e) {
    process.exitCode=1;
    throw e;
  } finally {
    fs.unlinkSync(lock);
  }
}
