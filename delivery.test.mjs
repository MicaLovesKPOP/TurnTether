// SPDX-License-Identifier: AGPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ledger } from "./delivery.mjs";
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "turntether-recovery-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const req = {
    threadId: randomUUID(),
    clientUserMessageId: randomUUID(),
    input: [{ type: "text", text: "private sample" }],
  };
  const state = { writes: 0, dir, req };
  const client = {
    async call(method, p) {
      if (method === "thread/queue/add") {
        state.writes++;
        if (state.fail) throw Error("lost ACK");
        return { queuedSubmission: req };
      }
      return state.page?.(method, p) ?? { data: [], nextCursor: null };
    },
  };
  state.send = (q = req) => ledger(dir)(client, q);
  return state;
}
test("32 concurrent attempts share one durable claim", async (t) => {
  const s = setup(t);
  const result = await Promise.all(Array.from({ length: 32 }, () => s.send()));
  assert.equal(result.filter((x) => x === "submitted").length, 1);
  assert.equal(s.writes, 1);
  assert.match(
    fs.readFileSync(path.join(s.dir, s.req.clientUserMessageId), "utf8"),
    /^[a-f0-9]{64}$/,
  );
});
for (const status of ["queued", "recorded"])
  test(
    "recover " + status + " receipt beyond first page after restart",
    async (t) => {
      const s = setup(t);
      s.fail = true;
      await assert.rejects(s.send(), /lost ACK/);
      const item = {
        items: [{ type: "userMessage", clientId: s.req.clientUserMessageId }],
      };
      s.page = (m, p) => {
        assert.equal(p.threadId, s.req.threadId);
        if (!p.cursor) return { data: [], nextCursor: "opaque" };
        assert.equal(p.cursor, "opaque");
        if (m === "thread/queue/list")
          return { data: status === "queued" ? [s.req] : [], nextCursor: null };
        assert.equal(p.itemsView, "full");
        return { data: [item], nextCursor: null };
      };
      assert.equal(await s.send(), status);
      assert.equal(s.writes, 1);
    },
  );
test("partial claim and unknown delivery never trigger resubmission", async (t) => {
  const s = setup(t);
  await s.send();
  assert.equal(await s.send(), "uncertain");
  fs.truncateSync(path.join(s.dir, s.req.clientUserMessageId), 0);
  assert.equal(await s.send(), "uncertain");
  assert.equal(s.writes, 1);
});
test("cursor loop fails closed", async (t) => {
  const s = setup(t);
  await s.send();
  s.page = () => ({ data: [], nextCursor: "same" });
  await assert.rejects(s.send(), /invalid cursor/);
  assert.equal(s.writes, 1);
});
test("reject duplicate receipts even on different pages", async (t) => {
  const s = setup(t);
  await s.send();
  s.page = (_, p) => ({
    data: [s.req],
    nextCursor: p.cursor ? null : "second",
  });
  await assert.rejects(s.send(), /duplicate/);
  assert.equal(s.writes, 1);
});
test("ID cannot select a path or be reused for another thread", async (t) => {
  const s = setup(t);
  await assert.rejects(
    s.send({ ...s.req, clientUserMessageId: "../escape" }),
    /invalid message ID/,
  );
  await s.send();
  await assert.rejects(
    s.send({ ...s.req, threadId: randomUUID() }),
    /conflict/,
  );
  assert.equal(s.writes, 1);
});