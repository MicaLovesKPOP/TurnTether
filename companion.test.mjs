// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID, randomBytes } from "node:crypto";
import { companion } from "./companion.mjs";
import { wire } from "./wire.mjs";
test("authenticated, directional envelopes fit a relay message", async () => {
  const secret = randomBytes(16).toString("hex");
  const a = await wire(secret, 0),
    b = await wire(secret, 1);
  assert.equal(a.receive, b.send);
  assert.notEqual(a.receive, a.send);
  const msg = {
    text: randomBytes(1650).toString("base64"),
    request: randomUUID(),
  };
  const packet = await a.seal(msg);
  assert.ok(packet.length < 4000);
  assert.deepEqual(await b.open(packet), msg);
  await assert.rejects(a.open(packet));
  await assert.rejects(
    b.open((packet[0] === "A" ? "B" : "A") + packet.slice(1)),
  );
});
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "turntether-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const host = new EventEmitter(),
    calls = [],
    id = randomUUID(),
    turn = randomUUID();
  const latest = { id: turn, items: [], status: "inProgress" };
  host.call = async (method, p) => {
    calls.push({ method, p });
    if (method === "thread/start") return { thread: { id } };
    if (method === "thread/turns/list") return { data: [latest] };
    if (method === "thread/queue/list") return { data: [] };
    if (method === "thread/list") return { data: [{ id }] };
    return {};
  };
  const api = companion(host, dir);
  return { api, host, dir, id, turn, calls, latest };
}
test("external threads remain view only", async (t) => {
  const { api, calls, id, turn } = setup(t);
  assert.equal((await api.view(id)).write, false);
  for (const action of ["send", "queue", "steer"])
    await assert.rejects(
      api.handle({ request: randomUUID(), id, turn, text: "test", action }),
    );
  assert.deepEqual(
    calls.map((x) => x.method),
    ["thread/list", "thread/turns/list"],
  );
});
test("duplicate requests stay blocked across host sessions", async (t) => {
  const { api, host, dir, calls } = setup(t);
  const q = { action: "new", request: randomUUID(), text: "test" };
  await api.handle(q);
  await assert.rejects(api.handle(q));
  await assert.rejects(companion(host, dir).handle(q));
  assert.equal(calls.filter((x) => x.method === "turn/start").length, 1);
});
test("active steering pins the expected turn and queue is explicit", async (t) => {
  const { api, calls, id, turn } = setup(t);
  await api.handle({ action: "new", request: randomUUID(), text: "test" });
  const submit = (action, target) =>
    api.handle({
      request: randomUUID(),
      action,
      id,
      turn: target,
      text: "next",
    });
  await assert.rejects(submit("steer", randomUUID()));
  await assert.rejects(submit("send", turn));
  await submit("steer", turn);
  assert.equal(calls.at(-1).p.expectedTurnId, turn);
  await submit("queue", turn);
  assert.equal(calls.at(-1).method, "thread/queue/add");
});
test("history continues past 12 turns without splitting or repeating text", async (t) => {
  const { api, host, id } = setup(t);
  const original = host.call;
  const rows = Array.from({ length: 27 }, (_, i) => ({
    id: String(i),
    status: "completed",
    items: [
      {
        type: "userMessage",
        content: [{ type: "text", text: "question " + i }],
      },
      { type: "agentMessage", phase: "commentary", text: "working" },
      {
        type: "agentMessage",
        phase: "final_answer",
        text: i === 0 ? "long".repeat(1400) : "done " + i,
      },
    ],
  }));
  host.call = async (m, p) => {
    if (m === "thread/list") return { data: [{ id, name: "Research" }] };
    if (m !== "thread/turns/list") return original(m, p);
    const n = Number(p.cursor || 0);
    return {
      data: rows.slice(n, n + 12),
      nextCursor: n + 12 < rows.length ? String(n + 12) : null,
    };
  };
  let r = await api.view(id),
    messages = [];
  for (let i = 0; i < 50; i++) {
    assert.equal(r.title, "Research");
    messages.unshift(...r.messages);
    if (!r.more) break;
    r = await api.handle({
      action: "older",
      id,
      request: randomUUID(),
      ...r.more,
    });
  }
  assert.equal(r.more, null);
  assert.deepEqual(
    messages.filter((x) => x[0] === "you").map((x) => x[1]),
    rows.map((x) => "question " + x.id).reverse(),
  );
  assert.equal(messages.filter((x) => x[0] === "progress").length, 27);
  assert.equal(
    messages
      .filter((x) => x[0] === "final")
      .map((x) => x[1])
      .join(""),
    rows
      .map((x) => x.items[2].text)
      .reverse()
      .join(""),
  );
});
test("local cache restores only with the same pairing secret", async () => {
  const secret = randomBytes(16).toString("hex");
  const a = await wire(secret, 0),
    b = await wire(randomBytes(16).toString("hex"), 0);
  const snapshot = {
    title: "private",
    body: randomBytes(45000).toString("hex"),
  };
  const data = await a.pack(snapshot);
  assert.deepEqual(await (await wire(secret, 0)).unpack(data), snapshot);
  await assert.rejects(b.unpack(data));
});
test("completed desktop reply checks the same turn again after resume", async (t) => {
  const { api, host, latest, turn, id, calls } = setup(t);
  let changed = false;
  latest.status = "completed";
  const rpc = host.call;
  const thread = { id, status: { type: "notLoaded" }, model: "a" };
  host.call = async (m, p) => {
    if (m === "thread/list") return { data: [thread] };
    if (m === "model/list")
      return { data: [{ model: "b" }, { model: "hidden", hidden: true }] };
    if (m === "thread/resume") {
      if (changed) latest.id = randomUUID();
      return { thread: { ...thread, status: { type: "idle" } } };
    }
    return rpc(m, p);
  };
  const send = (model) =>
    api.handle({
      id,
      turn,
      model,
      action: "reply",
      text: "test",
      request: randomUUID(),
    });
  const v = await api.view(id);
  assert.equal(v.model, "a");
  assert.deepEqual(v.choices, ["b"]);
  assert.equal(v.canReply, true);
  await assert.rejects(send("hidden"));
  thread.status.type = "active";
  await assert.rejects(send("b"));
  thread.status.type = "notLoaded";
  changed = true;
  await assert.rejects(send("b"));
  assert.equal(calls.filter((c) => c.method === "turn/start").length, 0);
  changed = false;
  latest.id = turn;
  assert.equal((await send("b")).id, id);
  assert.equal(calls.at(-1).p.model, "b");
  assert.equal(calls.at(-1).p.threadId, id);
});
test("thinking levels are model specific and go only to a new turn", async (t) => {
  const { api, host, calls } = setup(t);
  const original = host.call;
  host.call = async (method, p) =>
    method === "model/list"
      ? {
          data: [
            {
              model: "a",
              isDefault: true,
              supportedReasoningEfforts: [{ reasoningEffort: "high" }],
              defaultReasoningEffort: "high",
            },
            {
              model: "b",
              supportedReasoningEfforts: [{ reasoningEffort: "low" }],
              defaultReasoningEffort: "low",
            },
          ],
        }
      : original(method, p);
  const list = await api.handle({ action: "list", request: randomUUID() });
  assert.equal(list.primary, "a");
  assert.deepEqual(list.levels.b.supported, ["low"]);
  const start = (model, effort) =>
    api.handle({
      action: "new",
      request: randomUUID(),
      text: "message",
      model,
      effort,
    });
  await assert.rejects(start("b", "high"));
  await assert.rejects(start(undefined, "high"));
  assert.equal(calls.filter((c) => c.method === "thread/start").length, 0);
  await start("a", "high");
  assert.equal(calls.at(-1).method, "turn/start");
  assert.equal(calls.at(-1).p.effort, "high");
});

test("live Desktop grant is specific, steer-only and revocable", async t => {
  const {host,dir,id,turn,calls} = setup(t);
  let live = true;
  const shared = companion(host,dir,(thread, active) => live && thread===id && active===turn);
  const send = (action, changes = {}) => shared.handle({
    action,id,turn,text:"correction",request:randomUUID(),...changes
  });
  const v = await shared.view(id);
  assert.equal(v.desktopSteer,true);
  assert.equal(v.write,false);
  await assert.rejects(send("queue"));
  await assert.rejects(send("send"));
  await assert.rejects(send("steer",{turn:randomUUID()}));
  await assert.rejects(send("steer",{id:randomUUID()}));
  await send("steer");
  live = false;
  await assert.rejects(send("steer"));
  assert.equal((await shared.view(id)).desktopSteer,undefined);
  assert.deepEqual(calls.filter(c=>c.method==="turn/steer").map(c=>c.p.expectedTurnId),[turn]);
  assert(!calls.some(c=>c.method==="thread/resume"));
});

import { sharedSession } from "./shared.mjs";
test("Desktop controls require a confirmed start and expire with the peer",async t=>{
  const {host,dir,id,turn,calls}=setup(t);
  const peer=Object.assign(new EventEmitter(),{readyState:1});
  const shared=sharedSession(host,dir,id);
  const track=shared.track(peer);
  const view=()=>shared.handle({action:"view",id,request:randomUUID()});
  const queue=()=>shared.handle({action:"queue",id,turn,text:"next",request:randomUUID()});
  track.outgoing({method:"turn/start",id:12,params:{threadId:id}});
  track.incoming({id:11,result:{turn:{id:turn,status:"inProgress"}}});
  await assert.rejects(queue());
  track.incoming({id:12,result:{turn:{id:turn,status:"inProgress"}}});
  assert.equal((await view()).desktopQueue,true);
  await assert.rejects(shared.handle({action:"new",id,request:randomUUID(),text:"no"}));
  await assert.rejects(shared.handle({action:"view",id:randomUUID(),request:randomUUID()}));
  await assert.rejects(queue(),/delivery unknown/);
  peer.emit("close");
  await assert.rejects(queue());
  assert.equal((await view()).desktopSteer,undefined);
  assert.equal(calls.filter(c=>c.method==="thread/queue/add").length,1);
  shared.close();
  await assert.rejects(view());
});

test("maintenance waits for owned turns and complete queue evidence",async t=>{
  const {api,latest,host}=setup(t);
  await api.handle({action:"new",request:randomUUID(),text:"test"});
  assert.equal(await api.maintenanceIdle(),false);
  latest.status="completed";
  assert.equal(await api.maintenanceIdle(),true);
  const call=host.call;
  for(const q of [{data:[{}]},{data:[],nextCursor:"more"},{}]){
    host.call=(m,p)=>m==="thread/queue/list"?q:call(m,p);
    assert.equal(await api.maintenanceIdle(),false);
  }
});
