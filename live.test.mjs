// SPDX-License-Identifier: AGPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {WebSocketServer, WebSocket} from "ws";
import {randomUUID,createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {broker} from "./broker.mjs";
import {combined,desktopClient,publishDesktop} from "./live-link.mjs";

test("Desktop Live isolates simultaneous turns, checks account, survives phone reconnect and revokes on close",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tt-live-"));
  const server=new WebSocketServer({host:"127.0.0.1",port:0});
  await once(server,"listening");
  const ids=[randomUUID(),randomUUID()], turns=ids.map(()=>randomUUID());
  let userId="one";
  const actions=[];
  server.on("connection",ws=>ws.on("message",raw=>{
    const {id,method,params}=JSON.parse(raw);
    const index=ids.indexOf(params?.threadId);
    const turn={id:turns[index],items:[],status:"inProgress"};
    let result={};
    if(method==="turn/start")result={turn};
    if(method==="account/read")result={account:{type:"chatgpt",workspaceName:"test"},userId};
    if(method==="thread/list")result={data:[{id:params.includedThreadIds[0]}]};
    if(method==="thread/turns/list")result={data:[turn]};
    if(method==="thread/queue/list")result={data:[]};
    if(method==="turn/steer")actions.push(params.expectedTurnId);
    ws.send(JSON.stringify({id,result}));
  }));
  const gateway=await broker({url:"ws://127.0.0.1:"+server.address().port,token:"1".repeat(64),dir,
    identity:createHash("sha256").update(JSON.stringify([userId,"test"])).digest("hex")});
  const stop=await publishDesktop(dir,gateway);
  const peer=new WebSocket(gateway.url);
  t.after(()=>{peer.terminate();stop();gateway.close();server.close();fs.rmSync(dir,{recursive:true,force:true})});
  await once(peer,"open");
  async function send(method,threadId){
    peer.send(JSON.stringify({method,id:randomUUID(),params:{threadId}}));
    await once(peer,"message");
  }
  await send("initialize");
  for(const id of ids)await send("turn/start",id);
  const phone=()=>combined({handle:async()=>({threads:ids.map(id=>({id}))})},desktopClient(dir));
  const first=phone();
  assert.equal((await first.handle({action:"list"})).threads.filter(t=>t.live).length,2);
  assert.equal((await first.view(ids[0])).desktopSteer,true);
  const q={id:ids[1],turn:turns[1],desktop:true,action:"steer",text:"update",request:randomUUID()};
  await assert.rejects(first.handle({...q,turn:turns[0],request:randomUUID()}));
  await phone().handle(q);
  await assert.rejects(phone().handle(q));
  userId="different";
  await assert.rejects(first.handle({...q,request:randomUUID()}));
  userId="one";
  await send("thread/unsubscribe",ids[1]);
  await assert.rejects(first.handle(q));
  assert.deepEqual(gateway.active(),[ids[0]]);
  peer.close();
  await once(peer,"close");
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.deepEqual(gateway.active(),[]);
  assert.deepEqual(actions,[turns[1]]);
});

test("lost Desktop link permits history but cannot replay a live action on the independent host",async()=>{
  const api=combined({handle:async q=>{assert.equal(q.action,"view");return {saved:true}}},async()=>{throw Error()});
  assert.equal((await api.view(randomUUID())).saved,true);
  await assert.rejects(api.handle({desktop:true,action:"queue"}),/Refresh/);
});

import { predictions } from "./suggestions.mjs";
test("suggestions require a matching source turn and explicit prediction fork",()=>{
  const hints=predictions();
  const parent=randomUUID(), turn=randomUUID(), fork=randomUUID();
  const msg=(method,params)=>hints.incoming({method,params});
  const result=()=>{
    hints.incoming({id:42,result:{thread:{id:fork,ephemeral:true,forkedFromId:parent}}});
    msg("item/completed",{threadId:fork,item:{type:"agentMessage",text:"A suggestion"}});
    msg("turn/completed",{threadId:fork,turn:{status:"completed",id:randomUUID()}});
  };
  const request={id:42,method:"thread/fork",params:{threadId:parent,ephemeral:true,lastTurnId:turn}};
  hints.outgoing(request);result();
  assert.equal(hints.get(parent,turn),undefined);
  request.params.experimentalPredictionMode=true;
  hints.outgoing(request);result();
  assert.equal(hints.get(parent,turn),"A suggestion");
  assert.equal(hints.get(parent,randomUUID()),undefined);
  msg("turn/started",{threadId:parent});
  assert.equal(hints.get(parent,turn),undefined);
});

test("native suggestions match the exact chat and turn and respect withdrawals",()=>{
  const hints=predictions(),threadId=randomUUID(),turn=randomUUID();
  const update=(sourceTurnId,result)=>hints.incoming({method:"thread/prediction/updated",params:{threadId,sourceTurnId,result}});
  hints.incoming({method:"turn/completed",params:{threadId,turn:{status:"completed",id:turn}}});
  const result={type:"completed",text:"Check #11 next."};
  update(turn,result);
  update(randomUUID(),{...result,text:"Stale"});
  assert.equal(hints.get(threadId,turn),result.text);
  assert.equal(hints.get(randomUUID(),turn),undefined);
  for(const withdrawn of [{type:"failed"},{type:"completed",text:null},{type:"completed",text:" "}]){
    update(turn,result);
    update(turn,withdrawn);
    assert.equal(hints.get(threadId,turn),undefined);
  }
});

test("idle Desktop reply stays on its owner and checks state again before starting",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tt-reply-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const {companion}=await import("./companion.mjs");
  const id=randomUUID(),turn=randomUUID(),starts=[];
  let queued=false;
  const host={on(){},async call(method,p){
    if(method==="thread/list")return {data:[{id,status:{type:"idle"}}]};
    if(method==="thread/queue/list")return {data:queued?[{}]:[]};
    if(method==="thread/turns/list")return {data:[{id:turn,items:[{type:"agentMessage",text:"Next is #6 — Tracks."}],status:"completed"}]};
    if(method==="turn/start"){starts.push(p);return {};}
    if(method==="model/list")return {data:[]};
    throw Error("Unexpected "+method);
  }};
  const api=companion(host,dir,()=>false,true,true);
  assert.equal((await api.view(id)).desktopReply,true);
  assert.equal((await api.view(id)).suggestion,undefined);
  const send=extra=>api.handle({id,turn,action:"reply",text:"hello",request:randomUUID(),...extra});
  await assert.rejects(send({}));
  await assert.rejects(send({desktopReply:true,turn:randomUUID()}));
  queued=true;
  await assert.rejects(send({desktopReply:true}));
  queued=false;
  await send({desktopReply:true});
  assert.equal(starts.length,1);
  assert.equal(starts[0].threadId,id);
  assert(!("environments" in starts[0]));
});

test("a missing route cannot open a second writer or silently gain Desktop permissions",async()=>{
  const id=randomUUID(),turn=randomUUID(),calls=[];
  let state="loaded";
  const api=combined({handle:async q=>{
    if(q.action==="view")return {id,turn,canReply:true,status:"completed"};
    calls.push("independent");
    return {accepted:true};
  }},async q=>{
    if(state==="timeout")throw Error("timeout");
    if(state==="offline")throw Object.assign(Error(),{code:"ENOENT"});
    if(q.action==="status")return {connected:true,ids:[]};
    if(q.action==="view")return state==="loaded"?{id,turn,canReply:true,desktopReply:true,status:"completed"}:{unloaded:true};
    assert.equal(q.desktopReply,true);
    calls.push("desktop");return {accepted:true};
  });
  const send=(action,extra={})=>api.handle({id,turn,action,request:randomUUID(),...extra});
  // Old APK or stale independent view, even when the caller tries the old reply method.
  await assert.rejects(send("reply"),/destination changed/);
  const plan=await send("replyCheck");
  assert.equal(plan.route,"replyDesktop");
  await assert.rejects(send(plan.route,{turn:randomUUID()}),/changed/);
  state="timeout";
  await assert.rejects(send("reply"),/Cannot verify/);
  state="unloaded";
  await assert.rejects(send(plan.route),/destination changed/);
  const independent=await send("replyCheck");
  assert.equal(independent.route,"replyIndependent");
  state="loaded";
  await assert.rejects(send(independent.route),/destination changed/);
  assert.deepEqual(calls,[]);
  await send(plan.route);
  state="offline";
  await assert.rejects(send(plan.route),/destination changed/);
  await send(independent.route);
  assert.deepEqual(calls,["desktop","independent"]);
});

import {checkEngine} from "./compat.mjs";
test("probe checks the signed-in engine without submitting or resuming",async t=>{
  const server=new WebSocketServer({host:"127.0.0.1",port:0});
  await once(server,"listening");
  t.after(()=>server.close());
  const url="ws://127.0.0.1:"+server.address().port, token="a".repeat(64);
  const identity=createHash("sha256").update(JSON.stringify(["u","w"])).digest("hex");
  let behavior="ok";
  const methods=[];
  server.on("connection",(ws,req)=>{
    assert.equal(req.headers.authorization,"Bearer "+token);
    ws.on("message",raw=>{
      const {id,method}=JSON.parse(raw);
      methods.push(method);
      if(!id||behavior==="hang")return;
      const result=method==="initialize"?{userAgent:"future-build"}:
        method==="account/read"?{userId:"u",account:{type:"chatgpt",workspaceName:"w"}}:
        behavior==="bad"?{}:{data:[]};
      ws.send(JSON.stringify({id,result}));
    });
  });
  await checkEngine(url,token,identity);
  assert.deepEqual(methods,["initialize","initialized","account/read","thread/loaded/list","thread/list"]);
  await assert.rejects(checkEngine(url,token,"b".repeat(64)));
  behavior="bad";await assert.rejects(checkEngine(url,token,identity));
  behavior="hang";await assert.rejects(checkEngine(url,token,identity,120));
  assert.throws(()=>checkEngine("ws://example.org:5555",token,identity));
});
