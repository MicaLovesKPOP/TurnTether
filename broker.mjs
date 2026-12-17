// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { predictions } from "./suggestions.mjs";
import { companion } from "./companion.mjs";
import { once, EventEmitter } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { sharedSession } from "./shared.mjs";

// A process-local gateway. Only the Desktop child gets this unguessable URL.
// Companion RPCs share the confirmed Desktop connection and its subscriptions.
// Never send phone-provided RPC names or parameters through this gateway.
export async function broker({url,token,threadId,dir,identity}) {
  if (!/^ws:\/\/127\.0\.0\.1:\d+$/.test(url) || !/^[0-9a-f]{64}$/.test(token))
    throw Error("Expected local authenticated server");
  const path = "/" + randomBytes(32).toString("hex");
  const server = new WebSocketServer({host:"127.0.0.1",port:0,path,perMessageDeflate:false,
    verifyClient:({origin})=>!origin});
  await once(server,"listening");
  const pairs = new Set();
  if (!threadId && !/^[a-f0-9]{64}$/.test(identity)) {
    server.close();
    throw Error("Account binding required");
  }
  const selected=new Map(), peers=new Set();
  const hints=predictions();
  let connected=0;
  server.on("connection",client=>{
    const upstream = new WebSocket(url,{headers:{Authorization:"Bearer "+token},
      handshakeTimeout:5000,perMessageDeflate:false});
    const pending = new Map(), early = [];
    let closed = false;
    const sessions=new Map();
    const starts=new Map();
    let initialized=false, initId;
    const observer={call(method,params){
      if (closed || upstream.readyState !== 1 || pending.size >= 16)
        throw Error("Desktop unavailable");
      const id = "turntether-"+randomUUID();
      return new Promise((resolve,reject)=>{
        const timer = setTimeout(()=>{
          pending.delete(id);
          reject(Error("Desktop response unknown"));
        },10000);
        pending.set(id,{resolve,reject,timer});
        if(method==="turn/start")outgoing({id,method,params});
        upstream.send(JSON.stringify({id,method,params}));
      });
    }};
    async function checkAccount(){
      if(!identity)return;
      const a=await observer.call("account/read",{refreshToken:false});
      if(!a.userId || a.account?.type!=="chatgpt" ||
          createHash("sha256").update(JSON.stringify([a.userId,a.account.workspaceName])).digest("hex")!==identity)
        throw Error("Desktop account changed");
    }
    const events=new EventEmitter();
    const idleApi=companion({on:events.on.bind(events),call:observer.call},dir,()=>false,true,true);
    const idlePeer={checkAccount,idleApi,async loaded(id){
      let cursor;
      do{
        const page=await observer.call("thread/loaded/list",{cursor,limit:100});
        if(page.data?.includes(id))return true;
        if(!page.nextCursor||cursor===page.nextCursor)return false;
        cursor=page.nextCursor;
      }while(!closed);
      return false;
    }};
    function forget(id){
      const entry=sessions.get(id);
      if(!entry)return;
      if(selected.get(id)===entry)selected.delete(id);
      entry.session.close();
      sessions.delete(id);
      for(const [request,key] of starts)if(key===id)starts.delete(request);
    }
    function outgoing(m){
      hints.outgoing(m);
      if(m.method==="initialize")initId=m.id;
      const id=m.params?.threadId;
      if(m.method==="thread/unsubscribe")forget(id);
      if(m.method!=="turn/start" || m.id==null || typeof id!=="string" ||
          !/^[a-f0-9-]{36}$/.test(id) || (threadId && id!==threadId))return;
      forget(id);
      const session=sharedSession(observer,dir,id);
      const peer=client;
      const track=session.track(peer,false);
      sessions.set(id,{session,track,checkAccount});
      starts.set(m.id,id);
      track.outgoing(m);
    }
    function incoming(m){
      hints.incoming(m);
      if(!m.method && initId!=null && m.id===initId && m.result && !initialized){
        initialized=true;
        connected++;
        if(identity && !threadId)peers.add(idlePeer);
      }
      if(m.method){

        const id=m.params?.threadId, entry=sessions.get(id);
        if(!entry)return;
        entry.session.event(m);
        if(m.method==="thread/closed" || (entry.turn && !entry.session.live(id,entry.turn)))forget(id);
        return;
      }
      const id=starts.get(m.id);
      if(!id)return;
      starts.delete(m.id);
      const entry=sessions.get(id);
      if(!entry)return;
      entry.track.incoming(m);
      entry.turn=m.result?.turn?.id;
      if(entry.session.live(id,entry.turn))selected.set(id,entry);
      else forget(id);
    }
    function stop(){
      if(closed)return;
      closed=true;
      peers.delete(idlePeer);
      if(initialized)connected--;
      for(const id of sessions.keys())forget(id);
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
        outgoing(m);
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
          if(starts.has(m.id))incoming(m);
          const p=pending.get(m.id);
          if(p){
            pending.delete(m.id);
            clearTimeout(p.timer);
            if(m.error)p.reject(Error("Desktop RPC failed"));
            else p.resolve(m.result);
          }
          return;
        }
        incoming(m);
      } catch {return stop();}
      if(client.readyState===1)client.send(packet);
    });
  });
  return {
    url:"ws://127.0.0.1:"+server.address().port+path,
    connected:()=>connected>0,
    active:()=>[...selected.keys()],
    live:(id,turn)=>!!selected.get(id)?.session.live(id,turn),
    async handle(q){
      if(q.action==="list")return {threads:[...selected.keys()].map(id=>({id,title:"Shared Desktop conversation"}))};
      const entry=selected.get(q.id);
      if(!entry){
        const peer=peers.values().next().value;
        if(!peer || !["view","older","reply"].includes(q.action) ||
           (q.action==="reply" && q.desktopReply!==true))throw Error("Desktop turn ended");
        await peer.checkAccount();
        if(!(await peer.loaded(q.id))){
          if(q.action==="reply")throw Error("Thread unloaded");
          return {unloaded:true};
        }
        if(selected.has(q.id))throw Error("Desktop changed");
        const result=await peer.idleApi.handle(q);
        const prediction=result.desktopReply && hints.get(q.id,result.turn);
        if(prediction){ result.suggestion=prediction; result.nativeSuggestion=true; }
        return result;
      }
      await entry.checkAccount();
      if(selected.get(q.id)!==entry)throw Error("Desktop changed");
      return entry.session.handle(q);
    },
    async view(id){
      return this.handle({action:"view",id,request:randomUUID()});
    },
    close(){for(const stop of pairs)stop();server.close();}
  };
}
