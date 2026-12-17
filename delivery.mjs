// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

// Scan newest-first. Bound each scan even when a server sends broken cursors.
// If a scan fails we propagate the error: never turn it into a new submission.
async function* pages(client, method, params) {
  const seen = new Set();
  let cursor;
  for (let n = 0; n < 100; n++) {
    const result = await client.call(method, {
      ...params,
      limit: 25,
      ...(cursor ? { cursor } : {}),
    });
    if (!Array.isArray(result?.data)) throw Error("invalid page");
    yield* result.data;
    if (result.nextCursor === null) return;
    cursor = result.nextCursor;
    if (typeof cursor !== "string" || !cursor || seen.has(cursor))
      throw Error("invalid cursor");
    seen.add(cursor);
  }
  throw Error("recovery scan limit reached");
}

async function recover(client, threadId, key) {
  let queued = false;
  for await (const entry of pages(client, "thread/queue/list", { threadId })) {
    if (entry.clientUserMessageId !== key) continue;
    if (queued) throw Error("duplicate in server queue");
    queued = true;
  }
  if (queued) return "queued";
  for await (const turn of pages(client, "thread/turns/list", {
    threadId,
    itemsView: "full",
    sortDirection: "desc",
  })) {
    if (
      turn.items.some(
        (item) => item.type === "userMessage" && item.clientId === key,
      )
    )
      return "recorded";
  }
  return "uncertain";
}

// One directory per account on a private local filesystem. All producers must
// share this directory. A claim survives a dropped ACK or a client restart.
// Never delete on timeout. A crash before dispatch may require user review.
export function ledger(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return async (client, request) => {
    const key = request?.clientUserMessageId;
    if (
      typeof key !== "string" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key)
    )
      throw Error("invalid message ID");
    const body = JSON.stringify(request);
    const filename = path.join(dir, key);
    const fingerprint = createHash("sha256").update(body).digest("hex");
    try {
      fs.writeFileSync(filename, fingerprint, {
        flag: "wx",
        flush: true,
        mode: 0o600,
      });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const stored = fs.readFileSync(filename, "utf8");
      if (stored.length !== 64) return "uncertain";
      if (stored !== fingerprint) throw Error("message ID conflict");
      return recover(client, request.threadId, key);
    }
    const result = await client.call("thread/queue/add", JSON.parse(body));
    if (result?.queuedSubmission?.clientUserMessageId !== key)
      throw Error("missing submission confirmation");
    return "submitted";
  };
}