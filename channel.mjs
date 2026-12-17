// SPDX-License-Identifier: AGPL-3.0-or-later
import { ClientError } from "./companion.mjs";

// One serialized dispatcher for all routes. A response stays on its original link.
export function channel(app, keys) {
  let watch,
    serial = Promise.resolve(),
    sequence = 0;
  class RelayLimit extends Error {}
  const seen = new Map();
  async function publish(request, result, reply) {
    const body = await keys.seal({ request, sequence: ++sequence, ...result });
    if (reply) return reply(body);
    const response = await fetch("https://ntfy.sh/" + keys.send, {
      method: "POST",
      headers: { Cache: "no", Firebase: "no" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel();
    if (response.status === 429) {
      const wait = Number(response.headers.get("retry-after"));
      console.warn("ntfy rate limit reached.", wait > 0 ? "Retry after " + wait + " seconds." : "");
      throw new RelayLimit();
    }
    if (!response.ok) throw Error("Relay declined update");
  }
  async function update() {
    if (!watch || Date.now() > watch.until) return;
    if (watch.reply?.closed?.()) { watch = null; return; }
    const v = await app.view(watch.id);
    const mark = JSON.stringify(v);
    if (mark !== watch.mark) {
      await publish(watch.request, v, watch.reply);
      watch.mark = mark;
    }
  }
  async function receive(data, reply) {
    let q;
    try {
      const event = reply ? {event:"message", message:data} : JSON.parse(data);
      if (event.event !== "message") return;
      q = await keys.open(event.message);
    } catch {
      return;
    }
    if (!q || typeof q.request !== "string" || seen.has(q.request)) return;
    for (const [key, until] of seen) if (until < Date.now()) seen.delete(key);
    seen.set(q.request, Date.now() + 200000);
    if (q.action === "ping") {
      if (reply) await publish(q.request, {pong:true}, reply);
      return;
    }
    if (q.action !== "older") watch = null;
    try {
      const timer=q.receipts===true && ["new","reply","replyDesktop","replyIndependent","send","queue","steer"].includes(q.action)
        ? setTimeout(()=>publish(q.request,{received:true},reply).catch(()=>{}),1200) : null;
      let result;
      try {result=await app.handle(q);} finally {clearTimeout(timer);}
      await publish(q.request, result, reply);
      if (result.id && !result.offset && !result.older) {
        watch = {
          id: result.id,
          request: q.request,
          reply,
          until: Date.now() + 300000,
          mark: result.accepted ? "" : JSON.stringify(result),
        };
        if (result.accepted) await update().catch(()=>{});
      }
    } catch (e) {
      if (e instanceof RelayLimit) return;
      await publish(q.request, {
        error:
          e instanceof ClientError
            ? e.message
            : "Cannot confirm. Refresh history before trying again.",
      }, reply);
    }
  }
  const schedule = (op) => {
    serial = serial
      .then(op)
      .catch(() =>
        console.warn("Update failed. Check connectivity or relay quota."),
      );
  };
  let ticking = false;
  const timer = setInterval(() => {
    if (watch && !ticking) {
      ticking = true;
      schedule(async () => {
        try {
          await update();
        } finally {
          ticking = false;
        }
      });
    }
  }, 6000);
  return {
    inbound(packet, reply) { schedule(() => receive(packet, reply)); },
    async close() {
      clearInterval(timer);
      await serial;
    }
  };
}
