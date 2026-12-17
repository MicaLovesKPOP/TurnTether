// SPDX-License-Identifier: AGPL-3.0-or-later
import { EventEmitter } from "node:events";

// Translate the lab Desktop transport into a very small, account-scoped
// subset of stdio. Never forward a client-supplied path, config or token.
export async function desktopRequest(session, method, p = {}) {
  const { id, root, host, local } = session;
  const T = { threadId: id };
  if (host.dead || !session.ready) throw Error("offline");
  if (
    method.startsWith("thread/") &&
    method !== "thread/list" &&
    p?.threadId !== id
  )
    throw Error("wrong thread");
  switch (method) {
    case "initialize":
      return local.init;
    case "getAuthStatus":
      return local.call(method, { includeToken: false, refreshToken: false });
    case "account/read":
      return local.call(method, { refreshToken: false });
    case "project/list":
      return { data: [], nextCursor: null };
    case "thread/list": {
      if (p?.parentThreadId || p?.attachedToThreadId || p?.archived)
        return {
          data: [],
          readStates: null,
          nextCursor: null,
          backwardsCursor: null,
        };
      const r = await host.call(method, {
        includedThreadIds: [id],
        currentAccountOnly: true,
        cwd: root,
        limit: 1,
      });

      return {
        ...r,
        data: r.data.filter((t) => t.id === id),
        readStates: null,
        nextCursor: null,
        backwardsCursor: null,
      };
    }
    case "thread/read":
      return host.call(method, { ...T, includeTurns: !!p.includeTurns });
    case "thread/resume":
      return host.call(method, { ...T, excludeTurns: true });
    case "thread/turns/list":
    case "thread/items/list":
    case "thread/queue/list": {
      const options = { ...T, limit: 20 };
      if (method !== "thread/queue/list")
        options.sortDirection = p.sortDirection === "asc" ? "asc" : "desc";
      if (method === "thread/turns/list") options.itemsView = "full";
      if (method === "thread/items/list" && p.turnId) options.turnId = p.turnId;
      return host.call(method, options);
    }
    case "turn/start":
      if (p.threadId !== id) throw Error("wrong thread");
      if (
        p.input?.length !== 1 ||
        p.input[0]?.type !== "text" ||
        p.input[0].text?.trim() !== "TurnTetherReply"
      )
        throw Error("unexpected input");
      return session.send();
    case "config/read":
      return local.call(method, { includeLayers: false });
    case "mcpServerStatus/list":
    case "remoteControl/status/read":
    case "account/gatewayOAuth/read":
    case "model/list":
    case "configRequirements/read":
    case "experimentalFeature/list":
    case "windowsSandbox/readiness":
      return local.call(method, {});
    default:
      throw Error("not supported");
  }
}

export class SignedLink extends EventEmitter {
  constructor(session) {
    super();
    this.session = session;
    this.readyState = 1;
    this.notify = (m) => {
      if (
        m.params?.threadId === session.id &&
        /^(item|turn|thread)\//.test(m.method)
      )
        this.respond(m);
    };
    session.on("event", this.notify);
    queueMicrotask(() => this.emit("open"));
  }
  respond(m) {
    if (this.readyState === 1) this.emit("message", JSON.stringify(m));
  }
  async send(data) {
    const { id, method, params } = JSON.parse(data);
    if (id == null || !method) return;
    try {
      this.respond({
        id,
        result: await desktopRequest(this.session, method, params),
      });
    } catch {
      this.respond({
        id,
        error: { code: -32601, message: "Unavailable in signed-in check" },
      });
    }
  }
  terminate() {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.session.off("event", this.notify);
    this.emit("close");
  }
}