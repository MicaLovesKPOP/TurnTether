// SPDX-License-Identifier: AGPL-3.0-or-later
import { EventEmitter } from "node:events";
import { companion } from "./companion.mjs";

// A trusted local controller supplies a scoped Desktop connection.
// Its observer must use the same engine. Never grant access based on saved turns alone.
export function sharedSession(observer, dir, threadId) {
  const events = new EventEmitter();
  let active, owner, closed = false;
  const live = (thread, turn) => !closed && !!active &&
    thread === threadId && turn === active && owner?.readyState === 1;
  function revoke() {
    active = owner = undefined;
  }
  function event(message) {
    const p = message.params;
    if (p?.threadId !== threadId) return;
    if (message.method === "turn/completed" && p.turn?.id === active ||
        message.method === "turn/started" && p.turn?.id !== active ||
        message.method === "thread/closed") revoke();
    events.emit("event", message);
  }
  // Track only starts issued on this Desktop peer. Validate the response
  // against the same connection, then require matching live history on send.
  function track(peer, listen = true) {
    const pending = new Set();
    let ended = false;
    function detach() {
      ended = true;
      pending.clear();
      if (owner === peer) revoke();
    }
    if(listen)peer.once("close", detach);
    if(listen)peer.once("error", detach);
    return {
      outgoing(m) {
        if (closed || ended || m.params?.threadId !== threadId) return;
        if (m.method === "thread/unsubscribe") detach();
        if (m.method === "turn/start" && m.id != null) {
          revoke();
          pending.add(m.id);
        }
      },
      incoming(m) {
        if (closed || ended) return;
        if (m.method) {
          if (owner === peer && m.params?.threadId === threadId &&
              m.method === "turn/completed" && m.params.turn?.id === active) revoke();
          return;
        }
        if (!pending.delete(m.id)) return;
        const turn = m.result?.turn;
        if (!m.error && turn?.status === "inProgress" && typeof turn.id === "string") {
          owner = peer;
          active = turn.id;
        }
      }
    };
  }
  const api = companion({
    on: events.on.bind(events),
    call: (method, params) => observer.call(method, params)
  }, dir, live, true);
  return {
    track, event, live,
    close() { closed = true; revoke(); events.removeAllListeners(); },
    async view(id) {
      if (closed || id !== threadId) throw Error("Outside shared conversation");
      return api.view(id);
    },
    async handle(q) {
      if (closed || q?.id !== threadId ||
          !["view","older","steer","queue"].includes(q?.action))
        throw Error("Outside shared conversation");
      return api.handle(q);
    }
  };
}
