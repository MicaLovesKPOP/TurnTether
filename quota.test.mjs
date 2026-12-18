// SPDX-License-Identifier: AGPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import {quota, DAY, retryDelay, PUBLIC_BUDGET} from "./quota.mjs";
import {hostQuota} from "./host-quota.mjs";
import {channel} from "./channel.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const fixture=(limit=4,reserve=1)=>{
  let state=null,now=100000;
  const make=()=>quota({limit,reserve,read:()=>state,write:s=>{state=s},clock:()=>now});
  return {make,advance:n=>now+=n,now:()=>now};
};
test("rolling budget, priority reserve and restart",()=>{
  const f=fixture(), q=f.make();
  for(let i=0;i<3;i++)assert(q.take());
  assert(!q.take());assert(q.take(true));assert(!q.take(true));
  assert.equal(f.make().status().used,4);
  f.advance(DAY);assert(f.make().take());
});
test("cooldown persists, respects HTTP date and duration",()=>{
  const f=fixture(),q=f.make();
  q.coolDown("120");assert(!f.make().take(true));
  f.advance(120000);assert(f.make().take());
  assert.equal(retryDelay(new Date(f.now()+60000).toUTCString(),f.now()),60000);
  assert.equal(retryDelay("",f.now()),3600000);
});
test("corrupt or unwritable ledger is fail closed",()=>{
  assert(!quota({limit:4,reserve:1,read:()=>"bad",write:()=>true}).take());
  const q=quota({limit:4,reserve:1,read:()=>null,write:()=>false});
  assert(!q.take());assert(!q.take(true));
});
test("host and phone caps leave shared margin",()=>{
  assert.equal(PUBLIC_BUDGET.host+PUBLIC_BUDGET.phone,200);
});
test("host persistence survives reopening",t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tt-quota-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  assert(hostQuota(dir).take());assert.equal(hostQuota(dir).status().used,1);
});
const keys={open:async s=>JSON.parse(s),seal:async v=>JSON.stringify(v),send:"fixture"};
const message=(action,request)=>JSON.stringify({event:"message",message:JSON.stringify({action,request})});
test("public mutation without response budget never dispatches, private still works",async()=>{
  const f=fixture(),budget=f.make();
  for(let i=0;i<4;i++)assert(budget.take(true));
  let calls=0,publicPosts=0,privateReplies=0;
  const c=channel({handle:async()=>{calls++;return {};}},keys,{budget,fetcher:async()=>{publicPosts++;return new Response()},tickMs:100000});
  c.inbound(message("reply","a"));
  c.inbound(JSON.stringify({action:"reply",request:"b"}),()=>privateReplies++);
  await c.close();
  assert.equal(calls,1);assert.equal(publicPosts,0);assert.equal(privateReplies,1);
});
test("429 pauses publication attempts including subsequent reads",async()=>{
  const budget=fixture().make();
  let calls=0,posts=0;
  const c=channel({handle:async()=>{calls++;return {};}},keys,{budget,fetcher:async()=>{posts++;return new Response("",{status:429,headers:{"retry-after":"3600"}})},tickMs:100000});
  c.inbound(message("list","a"));c.inbound(message("list","b"));
  await c.close();assert.equal(posts,1);assert.equal(calls,1);
});
test("busy public watch coalesces updates but flushes completion; unchanged stays quiet",async()=>{
  const f=fixture(140,40),budget=f.make();
  let version=0,status="inProgress";
  const view=()=>({id:"test",status,messages:[["codex",String(version)]]});
  const sent=[];
  const c=channel({handle:async()=>view(),view:async()=>view()},keys,{budget,clock:f.now,fetcher:async(_,q)=>{sent.push(JSON.parse(q.body));return new Response()},tickMs:100000});
  c.inbound(message("view","a"));
  await c.observe();
  assert.equal(sent.length,1);
  for(let i=0;i<5;i++){f.advance(6000);version++;await c.observe();}
  assert.equal(sent.length,2);
  assert.equal(sent.at(-1).messages[0][1],"5");
  f.advance(6000);status="completed";await c.observe();
  assert.equal(sent.length,3);assert.equal(sent.at(-1).status,"completed");
  f.advance(30000);await c.observe();assert.equal(sent.length,3);
  await c.close();
});
