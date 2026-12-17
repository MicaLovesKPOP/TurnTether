// SPDX-License-Identifier: AGPL-3.0-or-later
// Explicit, signed-in, end-to-end relay test. Creates one text-only conversation.
import { WebSocket } from "ws";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { wire } from "./wire.mjs";
import { setTimeout as wait } from "node:timers/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
if (process.argv[3] !== "--signed-in-relay-test")
  throw Error("Explicit relay test flag required");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "turntether-check-"));
const dir = path.join(root, "turntether-private");
fs.mkdirSync(dir);
const key = randomBytes(16).toString("hex");
fs.writeFileSync(path.join(dir, "pair.key"), key);
const link = await wire(key, 0);
const host = spawn(
  process.execPath,
  [
    fileURLToPath(new URL("./host.mjs", import.meta.url)),
    process.argv[2],
    "--serve",
  ],
  {
    cwd: root,
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, TURNTETHER_TEST_STDIN: "1" },
  },
);
let ready = false;
host.stdout.on("data", (b) => {
  if (b.toString().includes("listening")) ready = true;
});
const ws = new WebSocket("wss://ntfy.sh/" + link.receive + "/ws", {
  origin: "https://appassets.androidplatform.net",
});
const messages = [];
let opened = false,
  failed = false;
ws.on("error", () => {
  failed = true;
});
ws.on("message", async (data) => {
  const m = JSON.parse(data);
  if (m.event === "open") opened = true;
  if (m.event === "message") messages.push(await link.open(m.message));
});
async function until(fn, ms = 20000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (failed || host.exitCode !== null) throw Error("connect failed");
    const x = fn();
    if (x) return x;
    await wait(250);
  }
  throw Error("timeout");
}
async function send(packet) {
  const r = await fetch("https://ntfy.sh/" + link.send, {
    method: "POST",
    headers: { Cache: "no", Firebase: "no", "Content-Type": "text/plain" },
    body: packet,
    signal: AbortSignal.timeout(10000),
  });
  await r.body.cancel();
  if (!r.ok) throw Error("relay status " + r.status);
}
let stage = "connect";
try {
  await until(() => ready && opened);
  await wait(600);
  console.log("Both subscriptions open with Android origin");
  const request = randomUUID();
  const packet = await link.seal({
    request,
    action: "new",
    text: "TurnTether relay connection check. Do not call tools. Reply only with TTLinked.",
  });
  stage = "accept";
  await send(packet);
  const a = await until(() =>
    messages.find((m) => m.request === request && (m.accepted || m.error)),
  );
  if (!a.accepted) throw Error("rejected");
  console.log("Encrypted send accepted");
  stage = "reply";
  const done = await until(
    () =>
      messages.find((m) => m.request === request && m.status === "completed"),
    65000,
  );
  if (
    !done.messages.some(
      ([role, t]) =>
        ["codex", "final"].includes(role) && t.trim() === "TTLinked",
    )
  )
    throw Error("no reply");
  console.log("Signed-in response arrived encrypted");
  stage = "replay";
  await send(packet);
  await wait(1500);
  const refresh = randomUUID();
  await send(await link.seal({ request: refresh, action: "view", id: a.id }));
  const view = await until(() => messages.find((m) => m.request === refresh));
  if (
    view.messages?.filter(([role]) => role === "you").length !== 1 ||
    view.turn !== done.turn ||
    messages.filter((m) => m.accepted).length !== 1
  )
    throw Error("receipt mismatch");
  console.log("PASS replay blocked, same turn and one prompt after refresh");
} catch (e) {
  console.error("Failed at", stage, e.message);
  process.exitCode = 1;
} finally {
  ws.terminate();
  host.stdin.end();
  if (host.exitCode === null)
    await Promise.race([once(host, "exit"), wait(12000, null, { ref: false })]);
  if (host.exitCode === null) {
    host.kill();
    process.exitCode = 1;
  } else if (host.exitCode !== 0) process.exitCode = 1;
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 });
}