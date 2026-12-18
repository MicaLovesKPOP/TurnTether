// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { wire } from "./wire.mjs";
import { ClientError } from "./companion.mjs";

// A separate, per-launch encrypted link keeps the Desktop proxy independent
// of phone host restarts. Never accept a raw app-server method over this link.
export async function publishDesktop(dir, gateway) {
  const file=path.join(dir,"live.json");
  const session=randomUUID(),root=import.meta.dirname,protocol=1;
  const secret=randomBytes(16).toString("hex");
  const keys=await wire(secret,1);
  const server=http.createServer(async(req,res)=>{
    try {
      if(req.method!=="POST" || req.headers.origin || req.url!=="/")throw Error();
      let body="";
      for await(const part of req){
        body+=part;
        if(body.length>4000)throw Error();
      }
      const {nonce,q}=await keys.open(body);
      let data;
      try {
        data=q.action==="maintenanceStatus"
        ? {session,root,protocol,pid:process.pid,connected:gateway.connected()}
        : q.action==="status"
        ? {connected:gateway.connected(),ids:gateway.active()}
          : await gateway.handle(q);
      } catch(e) {
        if(!(e instanceof ClientError))throw e;
        data={rejection:e.message};
      }
      res.end(await keys.seal({nonce,data}));
    }catch{res.writeHead(409);res.end();}
  });
  server.requestTimeout=15000;
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const descriptor=JSON.stringify({port:server.address().port,secret,pid:process.pid,session,root,protocol});
  try {
    fs.writeFileSync(file+".tmp",descriptor,{mode:0o600});
    fs.renameSync(file+".tmp",file);
  }catch(e){server.close();throw e;}
  return ()=>{
    server.close();
    try {if(fs.readFileSync(file,"utf8")===descriptor)fs.unlinkSync(file);}catch{}
  };
}

export function desktopClient(dir){
  return async q=>{
    const {secret,port}=JSON.parse(fs.readFileSync(path.join(dir,"live.json")));
    if(!Number.isInteger(port)||port<1||port>65535)throw Error();
    const keys=await wire(secret,0),nonce=randomUUID();
    const res=await fetch("http://127.0.0.1:"+port+"/",{
      method:"POST",body:await keys.seal({nonce,q}),redirect:"error",
      signal:AbortSignal.timeout(q.action==="status"?1200:14000)
    });
    if(!res.ok)throw Error("Live request unavailable");
    const result=await keys.open(await res.text());
    if(result.nonce!==nonce)throw Error("Wrong response");
    if(result.data?.rejection)throw new ClientError(result.data.rejection);
    return result.data;
  };
}

// This read-only probe never enumerates, resumes or changes a conversation.
// null means standalone. An inconsistent descriptor always fails closed.
export function desktopStamp(dir){
  const lock=path.join(dir,"desktop.lock"),file=path.join(dir,"live.json");
  if(!fs.existsSync(lock)&&!fs.existsSync(file))return null;
  const pid=fs.readFileSync(lock,"utf8");
  const d=JSON.parse(fs.readFileSync(file,"utf8"));
  if(!Number.isSafeInteger(d.pid)||d.pid<1||String(d.pid)!==pid||
    !/^[a-f0-9-]{36}$/.test(d.session)||!path.isAbsolute(d.root)||d.protocol!==1)
    throw Error("Unknown Desktop attachment");
  return {pid:d.pid,session:d.session,root:d.root,protocol:d.protocol};
}
export function sameDesktop(a,b){
  return a===null?b===null:!!a&&!!b&&a.pid===b.pid&&a.session===b.session&&a.protocol===b.protocol&&a.root===b.root;
}
export async function desktopPermit(dir,descriptor){
  const expected=desktopStamp(dir);
  if(!expected)return null;
  if(!descriptor?.asset?.endsWith(".ttwin")||!descriptor.desktopProtocols?.includes(expected.protocol))
    throw Error("Desktop bridge compatibility missing");
  return probeDesktop(dir,expected);
}
export async function probeDesktop(dir,expected){
  if(!sameDesktop(expected,desktopStamp(dir)))throw Error("Desktop session replaced");
  if(!expected)return null;
  const actual=await desktopClient(dir)({action:"maintenanceStatus"});
  if(actual.connected!==true||!sameDesktop(expected,actual)||!sameDesktop(expected,desktopStamp(dir)))
    throw Error("Desktop attachment changed");
  return expected;
}

export function combined(app,call){
  async function handle(q){
    const reply=["replyCheck","replyDesktop","replyIndependent","reply"].includes(q.action);
    let live;
    try {live=await call({action:"status"});}
    catch(e){
      // Missing descriptor is normal on a standalone installation. A broken
      // connection to a configured broker must never imply independent access.
      if(reply && e.code!=="ENOENT")
        throw new ClientError("Cannot verify Desktop. No reply sent. Refresh first.");
    }
    if(reply){
      if(!q.id || !q.turn || live?.ids.includes(q.id))
        throw new ClientError("Conversation changed. No reply sent. Refresh first.");
      if(live && !live.connected)
        throw new ClientError("Desktop is reconnecting. No reply sent.");
      const read={action:"view",id:q.id,request:randomUUID()};
      let view;
      if(live?.connected){
        try {view=await call(read);}
        catch {throw new ClientError("Cannot verify Desktop ownership. No reply sent.");}
        if(!view.unloaded && !view.desktopReply)
          throw new ClientError("Desktop is busy or unavailable. No reply sent.");
      }
      const desktop=view?.desktopReply===true;
      if(!desktop && q.action==="replyCheck")view=await app.handle(read);
      if((desktop || q.action==="replyCheck") && (!view.canReply || view.turn!==q.turn ||
          view.id!==q.id || view.status!=="completed" || view.queued))
        throw new ClientError("Conversation changed. No reply sent. Refresh first.");
      const route=desktop?"replyDesktop":"replyIndependent";
      if(q.action==="replyCheck")return {route,target:q.id,turn:q.turn};
      const confirmed=q.action==="reply" ? (q.desktopReply===true?"replyDesktop":"replyIndependent") : q.action;
      if(confirmed!==route)
        throw new ClientError("Reply destination changed. No reply sent. Refresh and confirm again with version 0.6.2 or newer.");
      const send={...q,action:"reply",desktopReply:desktop};
      if(!desktop)return app.handle(send);
      try {return await call(send);}
      catch(e){
        if(e instanceof ClientError)throw e;
        throw new ClientError("Delivery unknown. Check Desktop history before resending.");
      }
    }
    if(q.action==="list"){
      const result=await app.handle(q);
      result.liveDesktop=!!live?.connected;
      for(const row of result.threads)row.live=!!live?.ids.includes(row.id);
      result.threads.sort((a,b)=>Number(b.live)-Number(a.live));
      return result;
    }
    if(live?.ids.includes(q.id)){
      if(!["view","older","steer","queue"].includes(q.action))
        throw new ClientError("Desktop is active. Refresh to steer or queue.");
      try{return await call(q);}
      catch{
        if(["view","older"].includes(q.action)){
          const saved=await app.handle(q);
          return {...saved,canReply:false,write:false};
        }
        throw new ClientError("Check Desktop history and queue before trying again.");
      }
    }
    if(live?.connected && ["view","older"].includes(q.action)){
      try {
        const result=await call(q);
        if(!result.unloaded)return result;
      } catch {
        const saved=await app.handle(q);
        return {...saved,canReply:false,write:false};
      }
    }
    if(q.desktop)throw new ClientError("Live connection changed. Refresh first.");
    return app.handle(q);
  }
  return {handle,view:id=>handle({action:"view",id,request:randomUUID()})};
}
