// SPDX-License-Identifier: AGPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import { channel } from "./channel.mjs";
import { deltaBetween, applyDelta, LEASE_MS } from "./sync.mjs";
const keys={open:async s=>JSON.parse(s),seal:async v=>JSON.stringify(v)};
const initial={id:"test",title:"test",status:"inProgress",messages:[["you","x".repeat(900)],["codex","first"]],write:true,turn:"turn"};
function fixture(){
  let now=100000, version=0, reads=0;
  const messages=[], view=()=>({...initial,messages:[...initial.messages,["codex","version "+version]]});
  const c=channel({handle:async()=>view(),view:async()=>{reads++;return view();}},keys,{clock:()=>now,tickMs:1e8});
  const reply=body=>messages.push(JSON.parse(body));
  const send=async q=>{c.inbound(JSON.stringify(q),reply);await c.observe();};
  return {c,send,reply,messages,advance:n=>now+=n,change:()=>version++,reads:()=>reads};
}
test("private foreground lease continues over an hour with no public budget",async t=>{
  const f=fixture();t.after(()=>f.c.close());
  await f.send({action:"view",request:"watch",leaseVersion:1});
  for(let n=0;n<181;n++){
    f.advance(20000);
    await f.send({action:"ping",request:"ping"+n,renew:"watch"});
    assert.equal(f.messages.at(-1).renewed,true);
  }
  f.change();await f.c.observe();
  assert.ok(f.messages.at(-1).syncDelta);
  const updated=applyDelta({...initial,messages:[...initial.messages,["codex","version 0"]]},0,f.messages.at(-1));
  assert.equal(updated.view.messages.at(-1)[1],"version 1");
});
test("unrenewed private subscription expires and cannot be revived by stale ping",async t=>{
  const f=fixture();t.after(()=>f.c.close());
  await f.send({action:"view",request:"watch",leaseVersion:1});
  f.advance(LEASE_MS+1);f.change();
  const before=f.reads();await f.c.observe();assert.equal(f.reads(),before);
  await f.send({action:"ping",request:"stale",renew:"watch"});
  assert.equal(f.messages.at(-1).renewed,false);
  await f.send({action:"view",request:"fresh",leaseVersion:1});
  assert.equal(f.messages.at(-1).messages.at(-1)[1],"version 1");
});
test("other socket and old request cannot renew a watch",async t=>{
  const f=fixture();t.after(()=>f.c.close());
  await f.send({action:"view",request:"watch",leaseVersion:1});
  const other=[];
  f.c.inbound(JSON.stringify({action:"ping",request:"other",renew:"watch"}),body=>other.push(JSON.parse(body)));
  await f.c.observe();assert.equal(other[0].renewed,false);
  await f.send({action:"ping",request:"wrong",renew:"old"});assert.equal(f.messages.at(-1).renewed,false);
});
test("legacy private clients get full views and five minute expiry",async t=>{
  const f=fixture();t.after(()=>f.c.close());
  await f.send({action:"view",request:"legacy"});
  f.advance(60000);f.change();await f.c.observe();
  assert.ok(f.messages.at(-1).messages);assert.equal(f.messages.at(-1).syncDelta,undefined);
  f.advance(300000);const before=f.reads();await f.c.observe();assert.equal(f.reads(),before);
});
test("delta replaces transcript tail and drops obsolete write state; gaps fail closed",()=>{
  const next={id:"test",title:"test",status:"completed",messages:[initial.messages[0],["codex","finished"]],turn:"turn"};
  const delta=deltaBetween(initial,next,3);
  assert.deepEqual(applyDelta(initial,3,delta),{view:next,revision:4});
  assert.throws(()=>applyDelta(initial,2,delta));
  assert.throws(()=>applyDelta(initial,3,{...delta,syncDelta:{...delta.syncDelta,set:{id:"other"}}}));
});
