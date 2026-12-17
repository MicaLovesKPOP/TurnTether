// SPDX-License-Identifier: AGPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { inspect } from "./recovery.mjs";
import { desktopRequest, SignedLink } from "./signed-link.mjs";
import { EventEmitter } from "node:events";
function fixture() {
  const state = { id: "owned", key: "first", owner: "signed" };
  const turn = {
    id: "one",
    status: "completed",
    items: [
      { type: "userMessage", clientId: "first" },
      { type: "agentMessage", text: "TTConnected" },
    ],
  };
  const thread = { id: state.id, cwd: "private", status: { type: "idle" } };
  const queue = { data: [], nextCursor: null };
  const page = { data: [turn], nextCursor: null };
  const calls = [];
  const host = {
    identity: state.owner,
    async call(m, p) {
      calls.push(m);
      if (m === "thread/list") {
        assert.equal(p.currentAccountOnly, true);
        assert.deepEqual(p.includedThreadIds, [state.id]);
        return { data: [thread] };
      }
      assert.equal(p.threadId, state.id);
      if (m === "thread/read") return { thread };
      if (m === "thread/queue/list") return queue;
      if (m === "thread/turns/list") return page;
      throw Error("unexpected call");
    },
  };
  return {
    state,
    host,
    thread,
    queue,
    page,
    turn,
    calls,
    run: () => inspect(host, state, "private"),
  };
}
test("checks stored receipts without resending", async () => {
  const f = fixture();
  assert.deepEqual(await f.run(), ["one"]);
  assert.equal(f.calls.length, 4);
});
for (const [name, mutate] of Object.entries({
  "uncertain delivery": (f) => (f.state.reply = "pending"),
  "changed account": (f) => (f.host.identity = "other"),
  "wrong thread": (f) => (f.thread.id = "other"),
  "wrong workspace": (f) => (f.thread.cwd = "other"),
  "active thread": (f) => (f.thread.status.type = "active"),
  "incomplete turn": (f) => (f.turn.status = "inProgress"),
  "partial history": (f) => (f.page.nextCursor = "more"),
  "queue pending": (f) => f.queue.data.push({}),
  "queue truncated": (f) => (f.queue.nextCursor = "more"),
  "duplicate message": (f) => f.turn.items.push(f.turn.items[0]),
  "different receipt": (f) => (f.turn.items[0].clientId = "foreign"),
  "missing response": (f) => f.turn.items.pop(),
}))
  test("refuses " + name, async () => {
    const f = fixture();
    mutate(f);
    await assert.rejects(f.run());
    assert.ok(!f.calls.includes("turn/start"));
  });
test("local view cannot request signed credentials or access another thread", async () => {
  const { host, calls } = fixture();
  const s = {
    host,
    id: "owned",
    ready: true,
    local: {
      call(m, p) {
        assert.equal(m, "getAuthStatus");
        assert.equal(p.includeToken, false);
        assert.equal(p.refreshToken, false);
      },
    },
  };
  await desktopRequest(s, "getAuthStatus", {
    includeToken: true,
    refreshToken: true,
  });
  await assert.rejects(
    desktopRequest(s, "thread/resume", { threadId: "other" }),
  );
  await assert.rejects(
    desktopRequest(s, "thread/archive", { threadId: "owned" }),
  );
  await assert.rejects(
    desktopRequest(s, "turn/start", {
      threadId: "other",
      input: [{ type: "text", text: "TurnTetherReply" }],
    }),
  );
  assert.equal(calls.length, 0);
});
test("event relay stays scoped and releases listeners", () => {
  const s = Object.assign(new EventEmitter(), { id: "owned", ready: true });
  const link = new SignedLink(s);
  let count = 0;
  link.on("message", () => count++);
  for (const threadId of ["other", "owned"])
    s.emit("event", { method: "turn/completed", params: { threadId } });
  assert.equal(count, 1);
  link.terminate();
  assert.equal(s.listenerCount("event"), 0);
});