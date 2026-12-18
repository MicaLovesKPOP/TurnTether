// SPDX-License-Identifier: AGPL-3.0-or-later
import { ClientError } from "./companion.mjs";
import { LEASE_MS, deltaBetween } from "./sync.mjs";

// One serialized dispatcher for all routes. A response stays on its original link.
export function channel(app, keys, {budget, updates, fetcher=fetch, clock=Date.now, tickMs=6000} = {}) {
  let watch,
    serial = Promise.resolve(),
    sequence = 0;
  class RelayLimit extends Error {}
  const seen = new Map();
  let lastUse=clock(),draining=false,uncertain=false;
  const quiet=()=>!draining&&!uncertain&&clock()-lastUse>=600000&&(!watch||watch.until<clock());
  async function publish(request, result, reply, critical=false, reserved=false) {
    const body = await keys.seal({ request, sequence: ++sequence, ...result });
    if (reply) return reply(body);
    if (!budget || (!reserved && !budget.take(critical))) throw new RelayLimit();
    // A provider cooldown overrides even a reserved publication.
    if (!budget.status().available) throw new RelayLimit();
    const response = await fetcher("https://ntfy.sh/" + keys.send, {
      method: "POST",
      headers: { Cache: "no", Firebase: "no" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel();
    if (response.status === 429) {
      budget.coolDown(response.headers.get("retry-after"));
      console.warn("ntfy rate limit reached. Public publications paused.");
      throw new RelayLimit();
    }
    if (!response.ok) throw Error("Relay declined update");
  }
  async function update() {
    if (!watch || clock() > watch.until) {watch=null;return;}
    if (!watch.reply && !budget?.canTake(true)) return;
    if (watch.reply?.closed?.()) { watch = null; return; }
    const v = await app.view(watch.id);
    if(clock()>watch.until||watch.reply?.closed?.()){watch=null;return;}
    const mark = JSON.stringify(v);
    if (mark !== watch.mark) {
      const completion=watch.status==="inProgress" && v.status && v.status!=="inProgress";
      if (!watch.reply && !completion && (clock()-watch.sentAt<budget.interval() || !budget.canTake()))return;
      const delta=watch.leased && deltaBetween(watch.view,v,watch.revision);
      if(delta){
        try{
          await publish(watch.request,delta,watch.reply,completion);
          watch.revision++;
        }catch(e){
          if(e.message!=="Payload too large")throw e;
          await publish(watch.request,v,watch.reply,completion);
          watch.revision=0;
        }
      } else {
        await publish(watch.request,v,watch.reply,completion);
        watch.revision=0;
      }
      watch.view=v;
      watch.mark = mark;
      watch.status=v.status;
      watch.sentAt=clock();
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
    for (const [key, until] of seen) if (until < clock()) seen.delete(key);
    seen.set(q.request, clock() + 200000);
    if(q.action!=="ping"||q.renew||q.foreground!==false)lastUse=clock();
    if (q.action === "ping") {
      if (reply) {
        const renewed=!!(watch?.leased && q.renew===watch.request &&
          clock()<=watch.until && (watch.reply.link??watch.reply)===(reply.link??reply));
        if(renewed)watch.until=clock()+LEASE_MS;
        let upgrade;
        try{if(q.phone&&updates)upgrade=updates(q.phone);}catch{console.warn("Update inventory unavailable");}
        await publish(q.request,{pong:true,leaseVersion:1,renewed,upgrade},reply);
      }
      return;
    }
    const mutation=["new","reply","replyDesktop","replyIndependent","send","queue","steer"].includes(q.action);
    // Reserve a final response before invoking a public command. Never dispatch
    // an operation if no response budget remains. Private links bypass quota.
    const reserved=!reply;
    if (reserved && !budget?.take(mutation)) return;
    if (q.action !== "older") watch = null;
    let publishing=false;
    try {
      const timer=reply && q.receipts===true && ["new","reply","replyDesktop","replyIndependent","send","queue","steer"].includes(q.action)
        ? setTimeout(()=>publish(q.request,{received:true},reply).catch(()=>{}),1200) : null;
      let result;
      try {result=await app.handle(q);}
      catch(e){if(mutation)uncertain=true;throw e;}
      finally {clearTimeout(timer);}
      publishing=true;
      await publish(q.request, result, reply, mutation, reserved);
      if (result.id && !result.offset && !result.older) {
        watch = {
          id: result.id,
          request: q.request,
          reply,
          leased: !!reply && q.leaseVersion===1,
          until: clock() + (reply && q.leaseVersion===1 ? LEASE_MS : 300000),
          view:result.accepted?null:result,
          revision:0,
          mark: result.accepted ? "" : JSON.stringify(result),
          status: result.accepted ? "inProgress" : result.status,
          sentAt: clock(),
        };
        if (result.accepted) await update().catch(()=>{});
      }
    } catch (e) {
      if(mutation&&publishing)uncertain=true;
      if (e instanceof RelayLimit || publishing) return;
      await publish(q.request, {
        error:
          e instanceof ClientError
            ? e.message
            : "Cannot confirm. Refresh history before trying again.",
      }, reply, mutation, reserved);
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
  }, tickMs);
  return {
    inbound(packet, reply) { if(!draining)schedule(() => receive(packet, reply)); },
    async drainForMaintenance(check,commit){
      if(!quiet())return false;
      const before=serial;
      await before;
      if(before!==serial||!quiet()||!await check()||before!==serial||!quiet())return false;
      // No await between the final generation check and closing admission.
      if(!commit())return false;
      draining=true;
      clearInterval(timer);
      return true;
    },
    observe() { schedule(update); return serial; },
    async close() {
      clearInterval(timer);
      await serial;
    }
  };
}
