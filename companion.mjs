// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const check = (ok, message) => {
  if (!ok) throw new ClientError(message);
};
export class ClientError extends Error {}
const title = (t) => t.name || (t.preview || "Untitled").slice(0, 80);
const safe = {
  approvalPolicy: "never",
  sandbox: "read-only",
  environments: [],
  dynamicTools: [],
};
// Only a local controller subscribed to the same runtime can grant a live turn.
// Never infer that permission from persisted history or an incoming phone request.
export function companion(host, dir, liveTurn = () => false, shared = false, desktopOwner = false) {
  const owned = new Set(),
    partial = new Map();
  host.on("event", ({ method, params: p }) => {
    if (!owned.has(p?.threadId) && !liveTurn(p?.threadId, p?.turnId)) return;
    if (method === "item/agentMessage/delta") {
      const prior = partial.get(p.threadId);
      partial.set(p.threadId, {
        id: p.itemId,
        turn: p.turnId,
        text: ((prior?.id === p.itemId ? prior.text : "") + p.delta).slice(
          -6000,
        ),
      });
    }
    if (
      method === "turn/completed" ||
      (method === "item/completed" &&
        partial.get(p.threadId)?.id === p.item?.id)
    )
      partial.delete(p.threadId);
  });
  const rpc = (m, p) => host.call(m, p);
  const names = new Map(),
    models = new Map(),
    efforts = new Map();
  let levels = {},
    primary = null;
  let choices = [],
    expires = 0;
  async function catalog(force = false) {
    if (force || Date.now() > expires) {
      try {
        const r = await rpc("model/list", { limit: 40, includeHidden: false });
        choices = [
          ...new Set(
            r.data
              .filter(
                (x) =>
                  !x.hidden &&
                  typeof x.model === "string" &&
                  x.model.length <= 64,
              )
              .map((x) => x.model),
          ),
        ].slice(0, 16);
        primary =
          r.data.find((m) => m.isDefault && choices.includes(m.model))?.model ||
          null;
        levels = Object.fromEntries(
          choices.map((id) => {
            const m = r.data.find((x) => x.model === id && !x.hidden);
            const supported = (m.supportedReasoningEfforts || [])
              .map((x) => x.reasoningEffort)
              .filter((x) => typeof x === "string");
            return [id, { supported, preferred: m.defaultReasoningEffort }];
          }),
        );
        expires = Date.now() + 300000;
      } catch {
        choices = [];
        levels = {};
        primary = null;
        expires = Date.now() + 30000;
      }
    }
    return choices;
  }
  function note(t) {
    if (t.name || t.preview) names.set(t.id, title(t));
    if (t.model) models.set(t.id, t.model);
    if (t.reasoningEffort) efforts.set(t.id, t.reasoningEffort);
  }
  const idle = (t) =>
    ["idle", "notLoaded"].includes(t?.status?.type) && !t.ephemeral;
  async function assertQuiet(id, turn) {
    const [last] = await history(id);
    check(
      last?.id === turn && last.status === "completed",
      "Conversation changed. Refresh first.",
    );
    const q = await rpc("thread/queue/list", { threadId: id, limit: 1 });
    check(
      q.data.length === 0 && !q.nextCursor,
      "This conversation has queued work.",
    );
  }
  const available = async (id) => {
    check(uuid.test(id), "Invalid conversation");
    if (owned.has(id)) return;
    const r = await rpc("thread/list", {
      currentAccountOnly: true,
      includedThreadIds: [id],
      limit: 1,
    });
    check(
      r.data.some((t) => t.id === id),
      "Conversation unavailable",
    );
    const t = r.data.find((t) => t.id === id);
    note(t);
    return t;
  };
  const history = async (id) => {
    const r = await rpc("thread/turns/list", {
      threadId: id,
      limit: 12,
      sortDirection: "desc",
      itemsView: "full",
    });
    return r.data;
  };
  const queue = async (id) =>
    (await rpc("thread/queue/list", { threadId: id, limit: 20 })).data;
  async function view(id, offset = 0, cursor = null, expected = null) {
    const listed = await available(id);
    const batch = await rpc("thread/turns/list", {
      threadId: id,
      limit: 12,
      cursor,
      sortDirection: "desc",
      itemsView: "full",
    });
    check(!cursor || batch.nextCursor !== cursor, "History cursor stalled");
    const turns = batch.data,
      latest = turns[0],
      write = owned.has(id);
    const desktopSteer = !write && !cursor && !offset &&
      latest?.status === "inProgress" && liveTurn(id, latest.id);
    const messages = [];
    for (const t of [...turns].reverse()) {
      for (const i of t.items) {
        if (i.type === "userMessage")
          messages.push([
            "you",
            i.content
              .filter((c) => c.type === "text")
              .map((c) => c.text)
              .join("\n") || "[attachment]",
          ]);
        if (i.type === "agentMessage" && i.text)
          messages.push([
            i.phase === "commentary"
              ? "progress"
              : i.phase === "final_answer"
                ? "final"
                : i.phase === "partial_answer"
                  ? "partial"
                  : "codex",
            i.text,
          ]);
      }
    }
    const live = partial.get(id);
    if (
      !cursor &&
      live &&
      live.turn === latest?.id &&
      latest.status === "inProgress" &&
      !latest.items.some((i) => i.id === live.id && i.text)
    )
      messages.push(["codex", live.text]);
    const pending = (write || (shared && desktopSteer)) && !cursor ? await queue(id) : [];
    for (const i of pending)
      messages.push(["queued", i.input.map((x) => x.text || "").join("\n")]);
    const revision = createHash("sha256")
      .update(JSON.stringify([id, turns.map((t) => t.id), messages]))
      .digest("hex")
      .slice(0, 24);
    check(
      !expected || expected === revision,
      "History changed. Refresh first.",
    );
    // Bound each encrypted response. Older pages count backwards from the end.
    const chunks = [];
    let size = 0,
      page = [];
    for (const [role, text] of messages.reverse()) {
      let rest = Array.from(text);
      while (rest.length) {
        const part = rest.splice(-500).join("");
        const bytes = Buffer.byteLength(JSON.stringify(part));
        if (size + bytes > 2100 || page.length >= 14) {
          chunks.push(page);
          page = [];
          size = 0;
        }
        page.unshift([role, part, rest.length > 0]);
        size += bytes;
      }
    }
    chunks.push(page);
    const ready = latest?.status === "completed" && !cursor && !offset;
    const desktopReply = desktopOwner && ready && idle(listed) &&
      listed.status.type === "idle" && listed.canAcceptDirectInput !== false &&
      !(await queue(id)).length;
    return {
      ...(desktopReply ? {desktopReply:true} : {}),
      id,
      write,
      ...(desktopSteer ? { desktopSteer: true, desktopQueue: shared } : {}),
      model: models.get(id) || null,
      effort: efforts.get(id) || null,
      canReply: desktopReply || (!shared && !write && idle(listed) && latest?.status === "completed"),
      ...(!cursor && !offset && latest?.status === "completed"
        ? { choices: await catalog(), levels, primary }
        : {}),
      title: names.get(id) || "TurnTether chat",
      revision,
      more:
        offset + 1 < chunks.length
          ? { offset: offset + 1, cursor, revision }
          : batch.nextCursor
            ? { offset: 0, cursor: batch.nextCursor }
            : null,
      turn: latest?.id || null,
      status: latest?.status || "empty",
      messages: chunks[offset] || [],
      offset,
      pages: chunks.length,
      queued: pending.length,
    };
  }
  const used = new Set();
  async function handle(q) {
    check(uuid.test(q?.request), "Invalid request");
    const { id, action, request, text, turn } = q;
    if (action === "list") {
      const r = await rpc("thread/list", {
        currentAccountOnly: true,
        limit: 15,
        sortKey: "updated_at",
        ...(q.search ? { searchTerm: String(q.search).slice(0, 80) } : {}),
      });
      for (const t of r.data) note(t);
      return {
        choices: await catalog(),
        levels,
        primary,
        threads: r.data.map((t) => ({
          id: t.id,
          title: title(t).slice(0, 55),
          write: owned.has(t.id),
        })),
      };
    }
    if (action === "older") {
      check(
        Number.isSafeInteger(q.offset) &&
          q.offset >= 0 &&
          (q.offset || typeof q.cursor === "string"),
        "Invalid history request",
      );
      return {
        ...(await view(id, q.offset, q.cursor || null, q.revision)),
        older: true,
      };
    }
    if (action === "view")
      return view(
        id,
        Number.isSafeInteger(q.offset) && q.offset > 0 ? q.offset : 0,
      );
    check(
      ["new", "send", "steer", "queue", "reply"].includes(action),
      "Unknown action",
    );
    check(
      typeof text === "string" &&
        text.trim() &&
        Buffer.byteLength(text) <= 2200,
      "Enter a shorter message",
    );
    check(!used.has(request), "Already submitted");
    used.add(request);
    let target = id;
    if (q.model)
      check(
        ["new", "send", "reply"].includes(action) &&
          (await catalog(true)).includes(q.model),
        "Model unavailable. Refresh first.",
      );
    if (q.effort !== undefined) {
      check(
        typeof q.model === "string" &&
          choices.includes(q.model) &&
          levels[q.model]?.supported.includes(q.effort) &&
          ["reply", "new", "send"].includes(action),
        "Unsupported thinking level. Refresh first.",
      );
    }
    if (action === "reply") {
      check(
        !owned.has(id) && typeof turn === "string" && idle(await available(id)),
        "Desktop is busy or unavailable.",
      );
      await assertQuiet(id, turn);
    } else if (action !== "new") {
      if (!owned.has(id)) {
        check((action === "steer" || (shared && action === "queue")) && typeof turn === "string" && liveTurn(id, turn),
          "Desktop conversations are view only");
        await available(id);
      }
      const [last] = await history(id);
      check(last && last.id === turn, "Conversation changed. Refresh first.");
      if (action === "send")
        check(
          last.status === "completed" && !(await queue(id)).length,
          "Wait for the current turn",
        );
      else check(last.status === "inProgress", "Turn has ended");
    }
    const claim = path.join(
      dir,
      createHash("sha256").update(request).digest("hex") + ".claim",
    );
    try {
      fs.writeFileSync(claim, "claimed", { flag: "wx", flush: true });
    } catch {
      throw new ClientError("Delivery uncertain. Check history first.");
    }
    if (action === "reply" && desktopOwner) {
      const t=await available(id);
      check(q.desktopReply===true && idle(t) && t.status.type==="idle" &&
        t.canAcceptDirectInput!==false,"Desktop changed. No reply sent.");
      await assertQuiet(id,turn);
    } else if (action === "reply") {
      let r;
      try {
        r = await rpc("thread/resume", {
          threadId: id,
          excludeTurns: true,
          sandbox: "read-only",
          approvalPolicy: "never",
          environments: [],
          developerInstructions:
            "Mobile text chat. Do not execute commands or use tools.",
        });
      } catch {
        throw new ClientError(
          "Cannot resume. Desktop may still hold this chat. No reply sent.",
        );
      }
      check(
        r.thread?.id === id && idle(r.thread),
        "Resume was not idle. No reply sent.",
      );
      await assertQuiet(id, turn);
      note(r.thread);
      if (r.model) models.set(id, r.model);
    }
    if (action === "new") {
      const r = await rpc("thread/start", {
        ...safe,
        cwd: dir,
        historyMode: "paginated",
        developerInstructions:
          "This is a mobile text chat. Do not use tools or execute commands.",
      });
      target = r.thread.id;
      check(uuid.test(target), "Unexpected thread ID");
      note(r.thread);
      if (r.model) models.set(target, r.model);
      owned.add(target);
    }
    const args = {
      threadId: target,
      clientUserMessageId: request,
      input: [{ type: "text", text, text_elements: [] }],
    };
    if (action === "steer") {
      check(owned.has(target) || liveTurn(target, turn), "Desktop connection changed.");
      await rpc("turn/steer", { ...args, expectedTurnId: turn });
    }
    else if (action === "queue") {
      const external = !owned.has(target);
      if (external) check(shared && liveTurn(target, turn), "Desktop connection changed.");
      const result = await rpc("thread/queue/add", args);
      if (external) check(result?.queuedSubmission?.clientUserMessageId === request,
        "Queue delivery unknown. Check history before retrying.");
    }
    else {
      await rpc("turn/start", {
        ...args,
        ...(desktopOwner ? {} : {environments: []}),
        ...(q.model ? { model: q.model } : {}),
        ...(q.effort ? { effort: q.effort } : {}),
      });
      if (action === "reply" && !desktopOwner) owned.add(target);
      if (q.model) {
        models.set(target, q.model);
        if (q.effort) efforts.set(target, q.effort);
        else efforts.delete(target);
      }
    }
    return { accepted: true, id: target };
  }
  async function maintenanceIdle(){
    for(const id of owned){
      const [last]=await history(id);
      if(!last||!["completed","failed","interrupted"].includes(last.status))return false;
      const q=await rpc("thread/queue/list",{threadId:id,limit:1});
      if(!Array.isArray(q.data)||q.data.length||q.nextCursor)return false;
    }
    return true;
  }
  return { handle, view, maintenanceIdle };
}
