// SPDX-License-Identifier: AGPL-3.0-or-later
import { inspect } from "./recovery.mjs";
import { EventEmitter } from "node:events";
import { desktopProbe } from "./desktop.mjs";
import { SignedLink } from "./signed-link.mjs";
import { Runtime } from "./runtime.mjs";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
const [exe, mode] = process.argv.slice(2);
const root = path.join(os.tmpdir(), "turntether-signed-check");
fs.mkdirSync(root, { recursive: true });
const stateFile = path.join(root, "session.json");
let state;
const lock = path.join(root, "running.lock");
const save = () => {
  fs.writeFileSync(stateFile + ".new", JSON.stringify(state), {
    flush: true,
    mode: 0o600,
  });
  fs.renameSync(stateFile + ".new", stateFile);
};
const normalized = (p) => path.resolve(p).toLowerCase();
let host;
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await delay(180);
  }
  throw Error("condition timeout");
}
async function start() {
  host = new Runtime(exe, root);
  await host.start();
  if (state && host.identity !== state.owner) throw Error("account changed");
}
async function history() {
  return (
    await host.call("thread/turns/list", {
      threadId: state.id,
      limit: 8,
      itemsView: "full",
      sortDirection: "asc",
    })
  ).data;
}
async function prepare() {
  if (state) {
    await inspect(host, state, root);
    return;
  }
  const { thread: t } = await host.call("thread/start", {
    cwd: root,
    historyMode: "paginated",
    sandbox: "read-only",
    approvalPolicy: "never",
    environments: [],
    dynamicTools: [],
    developerInstructions:
      "TurnTether connection check. Never call tools. Reply with exactly TTConnected for the first message and TTConfirmed for the message TurnTetherReply.",
  });
  if (normalized(t.cwd) !== normalized(root))
    throw Error("unexpected workspace");
  state = { id: t.id, owner: host.identity, key: randomUUID() };
  save();
  await host.call("thread/name/set", {
    threadId: t.id,
    name: "TurnTether connection check",
  });
  const result = await host.call("turn/start", {
    threadId: t.id,
    clientUserMessageId: state.key,
    input: [
      {
        type: "text",
        text: "TurnTether connection check. No tools. Reply only with TTConnected.",
        text_elements: [],
      },
    ],
  });
  const done = await until(async () => {
    const h = await history();
    return h.find((x) => x.id === result.turn.id && x.status !== "inProgress");
  }, 60000);
  console.log(
    "Initial turn",
    done.status,
    done.items.map((i) => i.type),
    done.items.some((i) => i.text?.trim() === "TTConnected"),
  );
  if (done.status !== "completed") throw Error("initial turn failed");
  await inspect(host, state, root);
}
async function lifecycle(sendTest, withUI = true) {
  if (!state) throw Error("prepare a test conversation first");
  const base = await inspect(host, state, root);
  const check = async () => {
    const ids = await inspect(host, state, root);
    if (JSON.stringify(ids) !== JSON.stringify(base))
      throw Error("history diverged");
  };
  const session = new EventEmitter();
  Object.assign(session, { id: state.id, root, host, ready: true });
  session.send = async () => {
    if (!sendTest || state.reply || !session.ready || base.length !== 1)
      throw Error("no pending action");
    if (session.sending) throw Error("already claimed");
    session.sending = true;
    await check();
    state.reply = randomUUID();
    save();
    return host.call("turn/start", {
      threadId: state.id,
      clientUserMessageId: state.reply,
      environments: [],
      input: [{ type: "text", text: "TurnTetherReply", text_elements: [] }],
    });
  };
  const attach = async () => {
    const { thread } = await host.call("thread/resume", {
      threadId: state.id,
      excludeTurns: true,
    });
    if (thread.id !== state.id) throw Error("wrong thread resumed");
    host.on("event", (e) => session.emit("event", e));
    session.host = host;
    session.ready = true;
  };
  await attach();
  async function withWindow(test) {
    const profile = fs.mkdtempSync(
      path.join(os.tmpdir(), "turntether-window-"),
    );
    const env = {
      USERPROFILE: profile,
      HOME: profile,
      TEMP: profile,
      TMP: profile,
      HTTP_PROXY: "http://127.0.0.1:1",
      HTTPS_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "127.0.0.1,localhost",
    };
    for (const k of [
      "SystemRoot",
      "WINDIR",
      "ComSpec",
      "PATHEXT",
      "PATH",
      "SYSTEMDRIVE",
      "LANG",
    ])
      if (process.env[k]) env[k] = process.env[k];
    for (const k of ["APPDATA", "LOCALAPPDATA", "CODEX_HOME"]) {
      env[k] = path.join(profile, k === "CODEX_HOME" ? "home" : k);
      fs.mkdirSync(env[k]);
    }
    let desktop;
    try {
      fs.writeFileSync(
        path.join(env.CODEX_HOME, "config.toml"),
        `model_provider="localview"
model="gpt-5.4"
approval_policy="never"
sandbox_mode="read-only"
[analytics]
enabled=false
[model_providers.localview]
name="localview"
base_url="http://127.0.0.1:1/v1"
wire_api="responses"`,
      );
      session.local = new Runtime(exe, profile, env);
      await session.local.start(true);
      console.log("Starting disposable Desktop with signed-in thread");
      desktop = await desktopProbe({
        env,
        root: profile,
        exe,
        threadId: state.id,
        until,
        upstreamFactory: () => new SignedLink(session),
      });
      await until(() => desktop.ui().TTConnected, 9500);
      if (state.reply) await until(() => desktop.ui().TTConfirmed, 9500);
      console.log("Desktop loaded signed-in thread");
      await test(desktop, profile);
    } finally {
      try {
        await desktop?.close();
      } finally {
        await session.local?.close();
      }
      await delay(600);
      try {
        fs.rmSync(profile, { force: true, recursive: true, maxRetries: 5 });
      } catch {
        console.error("temporary profile cleanup required");
        process.exitCode = 1;
      }
    }
  }
  const exercise = async (desktop, profile) => {
    await check();
    const recovered = new Promise((resolve, reject) => {
      host.once("ended", async (intentional) => {
        session.ready = false;
        if (intentional) return reject(Error("unexpected normal exit"));
        try {
          await start();
          await check();
          await attach();
          resolve();
        } catch (e) {
          reject(e);
        }
      });
    });
    await host.crashForTest();
    await recovered;
    if (desktop && !desktop.running()) throw Error("Desktop disconnected");
    console.log(
      "Recovered owned child after idle crash; identical thread and turn IDs",
    );
    if (sendTest && base.length === 1 && !state.reply) {
      fs.writeFileSync(path.join(profile, "request-send"), "");
      await until(
        () =>
          desktop.report().sent &&
          desktop.ui().TTConfirmed &&
          desktop.report().completed,
        35000,
      );
      const after = await inspect(host, state, root);
      if (after.length !== 2 || after[0] !== base[0])
        throw Error("wrong receipt");
      base.push(after[1]);
      console.log("Desktop-originated model turn verified after crash");
    }
    await check();
  };
  if (mode === "--window-check") {
    await withWindow(async (desktop) => {
      await check();
      await desktop.crashForTest();
    });
    await check();
    console.log("Owned Desktop crash detected, reopening");
    await withWindow(async (desktop) => {
      if (!desktop.running() || desktop.report().sent)
        throw Error("bad window recovery");
      await check();
    });
    console.log("PASS window recovery without resubmission");
  } else if (withUI) await withWindow(exercise);
  else await exercise();
  await host.close();
  console.log("Clean EOF exit");
  await start();
  await check();
  console.log("PASS clean restart, same signed-in history");
}
async function run() {
  await start();
  if (mode === "--check") {
    const r = await host.call("thread/list", {
      limit: 1,
      currentAccountOnly: true,
    });
    console.log("Account-scoped thread listing available", r.data.length === 1);
  } else if (mode === "--prepare") await prepare();
  else if (mode === "--server-check") await lifecycle(false, false);
  else if (
    mode === "--window-check" ||
    mode === "--desktop-check" ||
    mode === "--lifecycle"
  )
    await lifecycle(mode === "--lifecycle");
  else throw Error("unknown mode");
}
// A stale lock requires manual inspection. Never race a second writer.
fs.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
try {
  state = fs.existsSync(stateFile)
    ? JSON.parse(fs.readFileSync(stateFile))
    : null;
  await run();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await host?.close();
  fs.unlinkSync(lock);
  console.log("Signed-in runtime closed");
}