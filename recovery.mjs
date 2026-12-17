// SPDX-License-Identifier: AGPL-3.0-or-later
// The qualification owns a tiny, fixed transcript. Never replay a missing receipt.
export function receipts(state, turns) {
  const keys = state.reply ? [state.key, state.reply] : [state.key];
  if (
    !state.key ||
    keys.length !== turns.length ||
    new Set(keys).size !== keys.length
  )
    throw Error("missing or unexpected receipt");
  const ids = turns.map((t, i) => {
    const users = t.items.filter((x) => x.type === "userMessage");
    const marker = i ? "TTConfirmed" : "TTConnected";
    if (
      !t.id ||
      t.status !== "completed" ||
      users.length !== 1 ||
      users[0].clientId !== keys[i] ||
      !t.items.some(
        (x) => x.type === "agentMessage" && x.text?.trim() === marker,
      )
    )
      throw Error("unverified turn");
    return t.id;
  });
  if (new Set(ids).size !== ids.length) throw Error("duplicate turn");
  return ids;
}

export async function inspect(host, state, root) {
  if (!state.owner || host.identity !== state.owner)
    throw Error("account changed");
  const { id } = state;
  const list = await host.call("thread/list", {
    includedThreadIds: [id],
    currentAccountOnly: true,
    cwd: root,
    limit: 1,
  });
  if (list.data.length !== 1 || list.data[0].id !== id)
    throw Error("account thread unavailable");
  const { thread: t } = await host.call("thread/read", {
    threadId: id,
    includeTurns: false,
  });
  if (
    t.id !== id ||
    t.cwd.toLowerCase() !== root.toLowerCase() ||
    !["idle", "notLoaded"].includes(t.status.type)
  )
    throw Error("unexpected or busy thread");
  const page = await host.call("thread/turns/list", {
    threadId: id,
    limit: 8,
    itemsView: "full",
    sortDirection: "asc",
  });
  if (page.nextCursor !== null) throw Error("partial history");
  const queue = await host.call("thread/queue/list", { threadId: id });
  if (queue.data.length !== 0 || queue.nextCursor !== null)
    throw Error("queue not clear");
  return receipts(state, page.data);
}