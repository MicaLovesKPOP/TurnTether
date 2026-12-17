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
