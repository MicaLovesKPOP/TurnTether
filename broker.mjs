// SPDX-License-Identifier: AGPL-3.0-or-later
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { sharedSession } from "./shared.mjs";

// A process-local gateway. Only the Desktop child gets this unguessable URL.
// Companion RPCs share the confirmed Desktop connection and its subscriptions.
// Never send phone-provided RPC names or parameters through this gateway.
export async function broker({url,token,threadId,dir}) {
  if (!/^ws:\/\/127\.0\.0\.1:\d+$/.test(url) || !/^[0-9a-f]{64}$/.test(token))
    throw Error("Expected local authenticated server");
  const path = "/" + randomBytes(32).toString("hex");
  const server = new WebSocketServer({host:"127.0.0.1",port:0,path,perMessageDeflate:false,
    verifyClient:({origin})=>!origin});
  await once(server,"listening");
  const pairs = new Set();
  let selected;
  server.on("connection",client=>{
    const upstream = new WebSocket(url,{headers:{Authorization:"Bearer "+token},
      handshakeTimeout:5000,perMessageDeflate:false});
    const pending = new Map(), early = [];
    let closed = false;
    const session = sharedSession({call(method,params){
      if (closed || upstream.readyState !== 1 || pending.size >= 16)
        throw Error("Desktop unavailable");
      const id = "turntether-"+randomUUID();
      return new Promise((resolve,reject)=>{
        const timer = setTimeout(()=>{
          pending.delete(id);
          reject(Error("Desktop response unknown"));
        },10000);
        pending.set(id,{resolve,reject,timer});
        upstream.send(JSON.stringify({id,method,params}));
      });
    }},dir,threadId);
    const track = session.track(client);
    function stop(){
      if(closed)return;
      closed=true;
      if(selected===session)selected=undefined;
      session.close();
      for(const p of pending.values()){
        clearTimeout(p.timer);
        p.reject(Error("Desktop disconnected"));
      }
      pending.clear();
      pairs.delete(stop);
      client.terminate();
      upstream.terminate();
    }
    pairs.add(stop);
    for(const socket of [client,upstream]){
      socket.on("close",stop);
      socket.on("error",stop);
    }
    upstream.on("open",()=>{
      for (const packet of early) upstream.send(packet);
      early.length=0;
    });
    client.on("message",raw=>{
      const packet=raw.toString();
      try {
        const m=JSON.parse(packet);
        if(String(m.id).startsWith("turntether-"))return stop();
        track.outgoing(m);
      } catch {return stop();}
      if(upstream.readyState===1)upstream.send(packet);
      else if(early.length<64)early.push(packet);
      else stop();
    });
    upstream.on("message",raw=>{
      const packet=raw.toString();
      try {
        const m=JSON.parse(packet);
        if(!m.method && String(m.id).startsWith("turntether-")){
          const p=pending.get(m.id);
          if(p){
            pending.delete(m.id);
            clearTimeout(p.timer);
            if(m.error)p.reject(Error("Desktop RPC failed"));
            else p.resolve(m.result);
          }
          return;
        }
        track.incoming(m);
        if(m.method)session.event(m);
        if(session.live(threadId,m.result?.turn?.id))selected=session;
      } catch {return stop();}
      if(client.readyState===1)client.send(packet);
    });
  });
  return {
    url:"ws://127.0.0.1:"+server.address().port+path,
    live:(id,turn)=>!!selected?.live(id,turn),
    async handle(q){
      if(q.action==="list")return {threads:selected?[{id:threadId,title:"Shared Desktop conversation"}]:[]};
      if(!selected)throw Error("Start the selected conversation in Desktop");
      return selected.handle(q);
    },
    async view(id){
      if(!selected)throw Error("Desktop disconnected");
      return selected.view(id);
    },
    close(){for(const stop of pairs)stop();server.close();}
  };
}
