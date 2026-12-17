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
        data=q.action==="status"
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
  const descriptor=JSON.stringify({port:server.address().port,secret,pid:process.pid});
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

export function combined(app,call){
  async function handle(q){
    const live=await call({action:"status"}).catch(()=>null);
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
    if(q.desktopReply===true && q.action==="reply"){
      if(!live?.connected)throw new ClientError("Desktop disconnected. No reply sent.");
      try {return await call(q);}
      catch(e) {if(e instanceof ClientError)throw e;throw new ClientError("Delivery unknown. Check Desktop history before resending.");}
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
