// SPDX-License-Identifier: AGPL-3.0-or-later
// TurnTether: two actual protocol clients, disposable server and offline Responses fixture.
// Node 24. No package install. Run: node lab.mjs <absolute-path-to-codex>
import { ledger } from "./delivery.mjs";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
const exe = process.argv[2];
const physical = process.argv.includes("--physical-test");
const sharing = process.argv.includes("--shared-test");
if ((physical || process.argv.includes("--phone-ui")) && !sharing)
  throw Error("Requires --shared-test");
if (physical && (process.argv.includes("--phone-ui") || !process.stdout.isTTY))
  throw Error("Physical test requires a private interactive terminal");
if (sharing && !process.argv.includes("--send-test")) throw Error("Requires --desktop --send-test");
assert(path.isAbsolute(exe));
if (process.argv.includes("--send-test") && !process.argv.includes("--desktop"))
  throw Error("--send-test requires --desktop");
if (process.argv.includes("--desktop") && process.platform !== "win32")
  throw Error("Desktop lab requires Windows");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "turntether-"));
const token = randomBytes(32).toString("hex"),
  host = "127.0.0.1";
const clients = [],
  requests = [],
  gates = [];
let proc,
  err = "",
  url,
  seq = 0,
  stage = "startup";
function log(s) {
  console.log((stage = s));
}
async function until(fn, ms = 7000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    let v = await fn();
    if (v) return v;
    await wait(40);
  }
  throw Error("timeout during " + stage);
}
const stub = http.createServer(async (req, res) => {
  if (req.method !== "POST" || !req.url.endsWith("/responses"))
    return res.writeHead(404).end();
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  const concurrent = sharing && JSON.stringify(body.input).includes("IndependentFixture");
  const i = concurrent ? 90 : requests.length;
  if (!concurrent) requests.push(JSON.stringify(body.input));
  const id = "resp_" + i,
    mid = "msg_" + i,
    text = "LAB_REPLY_" + i;
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
  });
  function event(type, data) {
    res.write(
      "event: " +
        type +
        "\ndata: " +
        JSON.stringify({ type, ...data }) +
        "\n\n",
    );
  }
  event("response.created", {
    response: { id, status: "in_progress", output: [] },
  });
  const item = {
    type: "message",
    role: "assistant",
    id: mid,
    content: [],
    status: "in_progress",
  };
  event("response.output_item.added", { output_index: 0, item });
  if (i === 0) await new Promise((r) => (gates[2] = r));
  event("response.output_text.delta", {
    item_id: mid,
    output_index: 0,
    content_index: 0,
    delta: text,
  });
  if (concurrent || i < 2 || (sharing && [4,5].includes(i))) await new Promise((r) => (gates[i] = r));
  item.content = [{ type: "output_text", text, annotations: [] }];
  item.status = "completed";
  event("response.output_item.done", { output_index: 0, item });
  event("response.completed", {
    response: {
      id,
      status: "completed",
      output: [item],
      usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 },
    },
  });
  res.end();
});
async function open(name, observer) {
  const ws = new WebSocket(url, {
    headers: { Authorization: "Bearer " + token },
  });
  clients.push(ws);
  const pending = new Map(),
    events = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method) {
      events.push(m);
      observer?.record(m);
      return;
    }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    if (
      name === "labPhone" &&
      m.result?.queuedSubmission &&
      !process.argv.includes("--duplicate-probe")
    ) {
      p.reject(Error("simulated dropped ACK"));
      return;
    }
    if (m.error)
      p.reject(Object.assign(Error(m.error.message), { code: m.error.code }));
    else p.resolve(m.result);
  };
  await once(ws, "open");
  function call(method, params = {}) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(method + " timeout")), 8500);
      timer.unref();
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  const init = await call("initialize", {
    clientInfo: { name, version: "0.1.0" },
    capabilities: { experimentalApi: true },
  });
  ws.send(JSON.stringify({ method: "initialized", params: {} }));
  if (name === "labMain") console.log("runtime", init.userAgent?.split(" ")[0]);
  return {
    call,
    events,
    close: () => ws.close(),
    has: (method, value) =>
      events.some(
        (e) => e.method === method && JSON.stringify(e.params).includes(value),
      ),
  };
}
const input = (text) => [{ type: "text", text, text_elements: [] }];
// Single observer per thread. Gap or restart requires history hydration.
function buffer(threadId) {
  const events = [];
  let seq = 0;
  const epoch = randomUUID();
  return {
    epoch,
    record(m) {
      if (
        m.params?.threadId !== threadId ||
        m.method !== "item/agentMessage/delta"
      )
        return;
      const { itemId, turnId, delta } = m.params;
      events.push({ seq: ++seq, itemId, turnId, delta });
      if (events.length > 512) events.shift();
    },
    read(session, after) {
      if (session !== epoch || after > seq || after < seq - events.length)
        throw Error("refresh history");
      return events.filter((x) => x.seq > after);
    },
  };
}
let desktop, shared, observer;
async function run() {
  stub.listen(0, host);
  await once(stub, "listening");
  const temp = net.createServer().listen(0, host);
  await once(temp, "listening");
  const port = temp.address().port;
  temp.close();
  await once(temp, "close");
  url = "ws://" + host + ":" + port;
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const tmp = path.join(root, "tmp");
  fs.mkdirSync(tmp);
  fs.writeFileSync(
    path.join(home, "config.toml"),
    [
      'model_provider="fixture"',
      'model="gpt-5.4"',
      'approval_policy="never"',
      'sandbox_mode="read-only"',
      "[analytics]",
      "enabled=false",
      "[model_providers.fixture]",
      'name="fixture"',
      'base_url="http://127.0.0.1:' + stub.address().port + '/v1"',
      'wire_api="responses"',
      "supports_websockets=false",
      "request_max_retries=0",
      "stream_max_retries=0",
    ].join("\n"),
  );
  const env = {
    CODEX_HOME: home,
    HOME: root,
    USERPROFILE: root,
    TEMP: tmp,
    TMP: tmp,
    TMPDIR: tmp,
    HTTP_PROXY: "http://127.0.0.1:1",
    HTTPS_PROXY: "http://127.0.0.1:1",
    NO_PROXY: host + ",localhost",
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
  for (const k of ["APPDATA", "LOCALAPPDATA"]) {
    env[k] = path.join(root, k);
    fs.mkdirSync(env[k]);
  }
  proc = spawn(
    exe,
    [
      "app-server",
      "--listen",
      url,
      "--ws-auth",
      "capability-token",
      "--ws-token-sha256",
      createHash("sha256").update(token).digest("hex"),
    ],
    { cwd: root, windowsHide: true, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  proc.stdout.resume();
  proc.stderr.on("data", (d) => (err = (err + d).slice(-1800)));
  await until(async () => {
    if (proc.exitCode !== null) throw Error("server exit " + proc.exitCode);
    try {
      const r = await fetch("http://" + host + ":" + port + "/readyz");
      return r.ok || r.status === 401;
    } catch {
      return false;
    }
  });
  const main = await open("labMain");
  const start = await main.call("thread/start", {
    cwd: root,
    modelProvider: "fixture",
    historyMode: "paginated",
    sandbox: "read-only",
    approvalPolicy: "never",
  });
  const threadId = start.thread.id,
    T = { threadId };
  const history = async (c) =>
    (
      await c.call("thread/turns/list", {
        ...T,
        itemsView: "full",
        sortDirection: "asc",
      })
    ).data;
  const join = async (name, observer) => {
    const c = await open(name, observer);
    const r = await c.call("thread/resume", { ...T, excludeTurns: true });
    assert.equal(r.thread.id, threadId);
    return c;
  };
  const queue = async (c) => (await c.call("thread/queue/list", T)).data;
  const stream = buffer(threadId);

  log("starting held turn");
  const initial = await main.call("turn/start", {
    ...T,
    input: input("LAB_FIRST"),
  });
  const id = initial.turn.id;
  await until(() => gates[2]);
  const watcher = await join("labWatcher", stream);
  if (sharing) {
    const { broker } = await import("./broker.mjs");
    observer = await join("labShared");
    shared = await broker({url,token,threadId,dir:root});
  }
  if (process.argv.includes("--desktop")) {
    log("connecting isolated Windows Desktop");
    const { desktopProbe } = await import("./desktop.mjs");
    desktop = await desktopProbe({
      env,
      root,
      url:shared?.url ?? url,
      token,
      threadId,
      until,
      exe,
    });
  }
  gates[2]();
  await until(
    () => gates[0] && main.has("item/agentMessage/delta", "LAB_REPLY_0"),
  );
  log("joining active thread");
  const mobile = await join("labPhone");
  const live = await history(mobile);
  assert.equal(live.at(-1).id, id);
  assert.equal(live.at(-1).status, "inProgress");
  console.log(
    "partial output visible on join",
    JSON.stringify(live).includes("LAB_REPLY_0"),
  );
  await until(() =>
    stream.read(stream.epoch, 0).some((e) => e.delta === "LAB_REPLY_0"),
  );
  const cursor = stream.read(stream.epoch, 0).at(-1).seq;
  console.log("observer restored first partial");
  log("rejecting stale turn");
  await assert.rejects(
    mobile.call("turn/steer", {
      ...T,
      expectedTurnId: randomUUID(),
      input: input("LAB_STALE"),
    }),
    (e) => {
      console.log("stale rejection", e.code, e.message.slice(0, 120));
      return !!e.code;
    },
  );
  log("steering same turn");
  const { companion } = await import("./companion.mjs");
  const { wire } = await import("./wire.mjs");
  const secret = randomBytes(16).toString("hex");
  const phone = await wire(secret, 0), pc = await wire(secret, 1);
  // Bind only the verified synthetic subscription. Closing the mobile socket revokes it.
  const app = companion({ call: mobile.call, on() {} }, root,
    (thread, turn) => thread === threadId && turn === id &&
      !mobile.has("turn/completed", id));
  const snapshot = await app.view(threadId);
  assert(snapshot.desktopSteer && !snapshot.write && snapshot.turn === id);
  const packet = await phone.seal({action:"steer",id:threadId,turn:snapshot.turn,
    request:randomUUID(),text:"LAB_STEER"});
  const receipt = await app.handle(await pc.open(packet));
  assert(receipt.accepted && receipt.id === threadId);
  assert.equal((await history(main)).at(-1).id, id);
  await assert.rejects(app.handle(await pc.open(packet)), /Already submitted/);
  log("PASS encrypted companion steer, same turn, replay rejected");
  await until(
    () => gates[1] && main.has("item/agentMessage/delta", "LAB_REPLY_1"),
  );
  assert(
    mobile.has("item/agentMessage/delta", "LAB_REPLY_1") ||
      (await until(() => mobile.has("item/agentMessage/delta", "LAB_REPLY_1"))),
  );
  console.log(
    "immediate steer events",
    main.events
      .filter((x) => JSON.stringify(x).includes("LAB_STEER"))
      .map((x) => x.method),
  );
  log("queue during active turn");
  const q = {
    ...T,
    clientUserMessageId: randomUUID(),
    input: input("LAB_NEXT"),
  };
  const dir = path.join(root, "receipts");
  // Deliberately discard the reply by closing after the server committed.
  const lost = ledger(dir)(mobile, q).catch(() => null);
  await until(async () => (await queue(main)).length === 1);
  const queued = (await queue(main))[0];
  if (process.argv.includes("--duplicate-probe")) {
    const dup = await mobile.call("thread/queue/add", q);
    console.log("raw repeated add queue length", (await queue(main)).length);
    if (dup.queuedSubmission.id !== queued.id)
      await mobile.call("thread/queue/delete", {
        ...T,
        queuedSubmissionId: dup.queuedSubmission.id,
      });
  }
  assert.equal((await queue(main))[0].id, queued.id);
  await until(() => main.has("thread/queue/changed", threadId));
  mobile.close();
  await wait(180);
  if (!process.argv.includes("--duplicate-probe"))
    assert.equal(await lost, null);
  log("reconnecting while active");
  const back = await join("labRejoin");
  const recovered = ledger(dir);
  assert.equal(await recovered(back, q), "queued");
  await assert.rejects(
    recovered(back, { ...q, input: input("DIFFERENT") }),
    /ID conflict/,
  );
  assert.equal((await queue(main)).length, 1);
  assert(
    stream.read(stream.epoch, cursor).some((e) => e.delta === "LAB_REPLY_1"),
  );
  assert.throws(() => stream.read("wrong", cursor), /refresh history/);
  console.log(
    "queue reconciled after lost acknowledgement; stream cursor recovered",
  );
  assert.equal((await history(back)).at(-1).id, id);
  console.log(
    "steer visible before model resumes",
    JSON.stringify(await history(main)).includes("LAB_STEER"),
  );
  assert.equal((await queue(back)).length, 1);
  if (desktop) {
    log("checking steering before completion");
    await until(() => desktop.ui().LAB_STEER, 8500);
    console.log("During turn", desktop.ui());
  }
  gates[0]();
  gates[1]();
  log("waiting for steered turn completion");
  await until(
    () => main.has("turn/completed", id) && back.has("turn/completed", id),
  );
  console.log(
    "model calls",
    requests.length,
    "steer delivered",
    requests.some((x) => x.includes("LAB_STEER")),
  );
  console.log(
    "steer events",
    main.events
      .filter((x) => JSON.stringify(x).includes("LAB_STEER"))
      .map((x) => x.method),
  );
  const before = await history(main);
  console.log(
    "statuses",
    before.map((x) => x.status),
    "queued",
    (await queue(main)).length,
  );
  assert(requests.some((x) => x.includes("LAB_STEER")));
  assert(!requests.some((x) => x.includes("LAB_STALE")));
  log("checking queue consumption");
  const args = { ...T, queuedSubmissionId: queued.id };
  await wait(300);
  assert.equal((await queue(main)).length, 0);
  await until(async () => {
    const h = await history(back);
    return h.length === 2 && h[1].status === "completed";
  });
  await assert.rejects(back.call("thread/queue/start", args), (e) => {
    console.log("replay rejected", e.code);
    return !!e.code;
  });
  assert.equal((await queue(back)).length, 0);
  const a = await history(main),
    b = await history(back);
  assert.deepEqual(a, b);
  assert.equal(await recovered(back, q), "recorded");
  assert.equal(a.length, 2);
  assert.equal(requests.filter((x) => x.includes("LAB_NEXT")).length, 1);
  assert.equal(a[0].status, "completed");
  assert(JSON.stringify(a[0]).includes("LAB_STEER"));
  assert(back.events.some((e) => e.method === "item/agentMessage/delta"));
  log("phone drops; main continues");
  back.close();
  watcher.close();
  await wait(150);
  const last = (
    await main.call("turn/start", { ...T, input: input("LAB_MAIN_AGAIN") })
  ).turn;
  await until(() => main.has("turn/completed", last.id));
  const final = await join("labReturn");
  assert.deepEqual(await history(main), await history(final));
  assert.equal((await history(final)).length, 3);
  if (desktop) {
    log("checking Desktop transcript");
    await until(() => {
      const u = desktop.ui();
      return u.LAB_NEXT && u.LAB_REPLY_2 && u.LAB_MAIN_AGAIN && u.LAB_REPLY_3;
    }, 8000);
    assert(
      desktop.report().steered && desktop.report().completed,
      "missing Desktop events",
    );
  }
  if (desktop && process.argv.includes("--send-test")) {
    if (sharing) {
      log("checking Desktop-origin live control");
      const other = await open("independentFixture");
      const second = await other.call("thread/start", {
        cwd:root, modelProvider:"fixture", historyMode:"paginated",
        sandbox:"read-only", approvalPolicy:"never"
      });
      const unrelated = second.thread.id;
      assert.notEqual(unrelated,threadId);
      const running = await other.call("turn/start",{threadId:unrelated,input:input("IndependentFixture")});
      await until(()=>gates[90]);
      await assert.rejects(shared.handle({id:unrelated,action:"steer",turn:running.turn.id,
        text:"STALE",request:randomUUID()}));
      const { checkShared } = await import("./shared-check.mjs");
      fs.writeFileSync(path.join(root, "request-send"), "");
      await checkShared({root,shared,threadId,main,history,desktop,gates,until,requests});
      assert.deepEqual(await history(observer),await history(main));
      assert.deepEqual(await history(final),await history(main));
      const otherHistory = async () => (await other.call("thread/turns/list",
        {threadId:unrelated,itemsView:"full"})).data;
      assert.equal((await otherHistory())[0].status,"inProgress");
      gates[90]();
      await until(async()=> (await otherHistory())[0].status==="completed");
      const isolated=await otherHistory();
      assert.equal(isolated.length,1);
      assert.equal(isolated[0].id,running.turn.id);
      assert(!JSON.stringify(isolated).includes("DesktopCorrection"));
      log("PASS five matching turns and independent concurrent conversation");
      return;
    }
    log("checking reverse delivery");
    fs.writeFileSync(path.join(root, "request-send"), "");
    await until(
      () =>
        desktop.ui().sendInvoked &&
        desktop.report().sent &&
        final.has("item/completed", "TurnTetherReply") &&
        desktop.ui().LAB_REPLY_4,
      9000,
    );
    const h = await history(final);
    assert.equal(h.length, 4);
    assert.deepEqual(h, await history(main));
    log("PASS: 4 turns, including Desktop to companion");
  } else log("PASS: 3 turns, matching history");
  if (process.argv.includes("--reply-check")) {
    const { companion } = await import("./companion.mjs");
    const app = companion({ call: final.call, on() {} }, root);
    const v = await app.view(threadId);
    assert(v.canReply, "expected completed chat to be eligible");
    const result = await app.handle({
      request: randomUUID(),
      action: "reply",
      id: threadId,
      turn: v.turn,
      text: "LAB_PHONE_REPLY",
    });
    assert.equal(result.id, threadId);
    await until(async () => {
      const h = await history(main);
      return h.length === 4 && h[3].status === "completed";
    });
    assert(
      JSON.stringify((await history(main))[3]).includes("LAB_PHONE_REPLY"),
    );
    log("PASS same-thread reply visible to original lab client");
  }
}
const deadline = setTimeout(() => {
  proc?.kill();
  console.error("deadline");
  process.exit(2);
}, physical ? 230000 : sharing ? 78000 : 63000);
try {
  await run();
} catch (e) {
  console.error(stage, e.stack, err.slice(-950));
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  shared?.close();
  await desktop?.close();
  for (const ws of clients) ws.close();
  for (const release of gates) release?.();
  stub.closeAllConnections();
  stub.close();
  if (proc && proc.exitCode === null) {
    proc.kill();
    await Promise.race([once(proc, "exit"), wait(1200)]);
  }
  await wait(400);
  for (let i = 0; i < 4; i++) {
    try {
      fs.rmSync(root, { recursive: true, force: true });
      break;
    } catch (e) {
      if (i === 3) console.error("cleanup needed", root);
      await wait(350);
    }
  }
  await wait(250);
}
