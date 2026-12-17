// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { randomBytes, randomUUID } from "node:crypto";
import { channel } from "./channel.mjs";
import { listen } from "./links.mjs";
import { wire } from "./wire.mjs";
import { privateSocket } from "./routes.mjs";

// Exercise the private transport on loopback with an ephemeral pairing.
export async function checkShared({root,shared, threadId, main, history, desktop, gates, until, requests}) {
  const secret = randomBytes(16).toString("hex");
  const phone = await wire(secret,0), pc = await wire(secret,1);
  const useUI = process.argv.includes("--phone-ui");
  const physical = process.argv.includes("--physical-test");
  let key, corrected = false, disconnected;
  const transport = channel({
    view: id=>shared.view(id),
    async handle(q) {
      if (q.action === "steer" && (corrected || q.text !== "DesktopCorrection"))
        throw Error("Expected DesktopCorrection");
      if (q.action === "queue" && (!corrected || q.text !== "DesktopFollowup"))
        throw Error("Expected DesktopFollowup");
      const result = await shared.handle(q);
      if (result.accepted && q.action === "steer") corrected = true;
      if (result.accepted && q.action === "queue") key = q.request;
      return result;
    }
  },pc);
  const link = await listen(physical ? 8790 : 0,(packet, reply)=>{
    disconnected = reply.closed;
    transport.inbound(packet,reply);
  });
  let socket;
  let stop;
  try {
    await until(()=>gates[4] && desktop.ui().sendInvoked && desktop.report().sent,12000);
    const turn=(await history(main)).at(-1).id;
    if (physical) {
      console.log("Private fixture key (do not share)",secret);
      console.log("Steer with DesktopCorrection, queue DesktopFollowup, then disconnect.");
      await until(()=>key && disconnected?.(),160000);
    } else if(useUI){
      const {phoneUI}=await import("./shared-ui.mjs");
      await phoneUI(root,link.port,secret,until);
      console.log("PASS phone UI steered and displayed queued message");
    } else {
      socket = new WebSocket("ws://127.0.0.1:"+link.port);
      console.log("Awaiting phone authentication");
      const responses = new Map();
      await new Promise((resolve,reject) => {
        stop = privateSocket(socket,phone,resolve,v=>{if (!responses.has(v.request)) responses.set(v.request,v);},()=>reject(Error("link failed")));
      });
      async function send(action, turn, text, request=randomUUID()) {
        console.log("Phone request", action);
        responses.delete(request);
        socket.send(await phone.seal({id:threadId,action,turn,text,request}));
        await until(()=>responses.has(request));
        return responses.get(request);
      }

      const v = await send("view");
      console.log("Desktop-origin view",v.status,!!v.desktopSteer,!!v.desktopQueue);
      assert(v.desktopSteer && v.desktopQueue && !v.write);
      assert((await send("steer",randomUUID(),"DesktopCorrection")).error);
      assert((await send("steer",v.turn,"DesktopCorrection")).accepted);
      await until(()=>gates[5] && desktop.ui().DesktopCorrection,10000);
      console.log("Correction visible in Desktop");
      const queueId = randomUUID();
      assert((await send("queue",v.turn,"DesktopFollowup",queueId)).accepted);
      socket.send(await phone.seal({id:threadId,action:"queue",turn:v.turn,text:"DesktopFollowup",request:queueId}));
      const pending = await send("view");
      assert.equal(pending.queued,1);
      assert.equal(pending.turn,v.turn);
      assert(pending.messages.some(([role,text])=>role==="queued" && text==="DesktopFollowup"));
      console.log("Queued once, disconnecting");
      stop();
      const ended = once(socket,"close");
      socket.close();
      await until(()=>socket.readyState===3);
      await ended;
    }
    await until(()=>disconnected?.() && gates[5] && desktop.ui().DesktopCorrection,10000);
    console.log("Phone disconnected");
    gates[4]();
    gates[5]();
    await until(async()=>{
      const h=await history(main);
      return h.length===5 && h[4].status==="completed" && desktop.ui().LAB_REPLY_6;
    },12000);
    const h=await history(main);
    assert.equal(h[3].id,turn);
    assert.equal(h[3].status,"completed");
    assert.equal(h[4].items.filter(i=>i.clientId===key).length,1);
    assert.equal(requests.filter(r=>r.includes("DesktopFollowup")).length,1);
    assert(!requests.some(r=>r.includes("STALE")));
    assert(!shared.live(threadId,turn));
    console.log("PASS Desktop-started turn steered, queued once, phone disconnected before completion");
  } finally {
    stop?.();
    socket?.close();
    link.close();
    await transport.close();
  }
}
