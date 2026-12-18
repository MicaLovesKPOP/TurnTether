// SPDX-License-Identifier: AGPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {automatic} from "./automatic.mjs";
import {splitBundle} from "./windows-bundle.mjs";
async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"tt-auto-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const state={now:1e9,on:true,idle:false,phase:"none",checks:0,offers:0,installs:0};
  const status=()=>({phase:state.phase,plan:{order:[state.next??"windows"]}});
  const options={dir,enabled:()=>state.on,clock:()=>state.now,discover:()=>{state.checks++;return {};},
    offer:()=>state.offers++,windows:{canApply:()=>state.idle,apply:()=>state.installs++},
    c:{status,stage:()=>{state.phase="ready";return status();},applyNext:async a=>{
      if(await a.canApply("windows",{asset:"windows.ttwin"})){a.apply();state.phase="complete";}
      return status();
    }}};
  return {state,options,run:()=>automatic(options)};
}
test("automatic checks respect opt-in, defer until idle and persist the interval",async t=>{
  const {state:s,run}=await fixture(t);
  s.on=false;await run();assert.equal(s.checks,0);
  s.on=true;await run();assert.equal(s.checks,1);assert.equal(s.installs,0);
  s.idle=true;await run();await run();assert.equal(s.installs,1);assert.equal(s.checks,1);
  s.now+=21600001;await run();assert.equal(s.checks,2);
});
test("no unattended Android, relay or uncertain activation",async t=>{
  const {state:s,run}=await fixture(t);s.idle=true;s.next="android";await run();
  assert.equal(s.offers,1);s.next="relay";await run();s.phase="uncertain";await run();
  assert.equal(s.installs,0);assert.equal(s.checks,1);
});
test("network failure backs off and interrupted stage resumes the pinned release",async t=>{
  const {state:s,options:o,run}=await fixture(t);
  o.discover=()=>{s.checks++;throw Error("offline");};
  await assert.rejects(run());await run();assert.equal(s.checks,1);
  s.now+=600001;s.phase="staging";o.c.resume=()=>{s.phase="ready";return o.c.status();};
  await run();assert.equal(s.phase,"ready");assert.equal(s.checks,1);
});
test("bundle rejects traversal, aliases and unlisted files",()=>{
  for(const name of ["../private","C:/other","node_modules/ws/../a","account","node.exe"]){
    assert.throws(()=>splitBundle(Buffer.from("TTWIN2\n"+JSON.stringify([["node.exe",1],[name,1]])+"\nab")),/Unexpected Windows file|Duplicate/);
  }
});

import {windowRemaining,requestWindow} from "./automatic.mjs";
import {channel} from "./channel.mjs";
test("local windows cross midnight and expire at the end of the window",()=>{
  const at=(h,m=0)=>new Date(2026,1,1,h,m).getTime(),w={start:22,end:5};
  assert.equal(windowRemaining(w,at(23)),600000);
  assert.equal(windowRemaining(w,at(4,58)),120000);
  assert.equal(windowRemaining(w,at(5)),0);
  assert.equal(windowRemaining({start:9,end:17},at(8)),0);
  assert.equal(windowRemaining(false,at(3)),0);
  assert.equal(windowRemaining({start:25,end:26},at(3)),0);
});
test("maintenance requires a verified Windows step and defers for Desktop or stop",async t=>{
  const {options:{dir}}=await fixture(t);
  const next={component:"windows",descriptor:{asset:"app.ttwin",sha256:"d".repeat(64)}};
  const request=()=>requestWindow({dir,c:{withNext:cb=>cb(next,1)},enabled:()=>true});
  await fs.writeFile(path.join(dir,"host.lock"),"123");
  for(const n of ["desktop.lock","disable-watch"]){
    await fs.writeFile(path.join(dir,n),"1");
    assert.equal(await request(),false);await fs.unlink(path.join(dir,n));
  }
  assert.equal(await request(),true);
  next.component="android";assert.equal(await request(),false);
});
test("a read arriving during the quiet check cancels admission closure",async t=>{
  let now=0,commits=0;
  const c=channel({handle:async()=>({threads:[]})},{open:JSON.parse,seal:JSON.stringify},{clock:()=>now,tickMs:1e8});
  t.after(()=>c.close());
  const check=fn=>c.drainForMaintenance(fn,()=>{commits++;return true;});
  assert.equal(await check(()=>true),false);
  now=601000;
  assert.equal(await check(()=>{c.inbound(JSON.stringify({action:"list",request:"x"}),()=>{});return true;}),false);
  await c.observe();assert.equal(await check(()=>true),false);
  now+=601000;
  assert.equal(await check(()=>false),false);
  assert.equal(await check(()=>true),true);
  assert.equal(commits,1);
});
test("foreground and unresolved writes prevent maintenance",async t=>{
  let now=0;
  const c=channel({handle:async()=>{throw Error("unknown");}},{open:JSON.parse,seal:JSON.stringify},{clock:()=>now,tickMs:1e8});
  t.after(()=>c.close());
  const send=async q=>{c.inbound(JSON.stringify(q),()=>{});await c.observe();};
  now=601000;
  await send({action:"ping",request:"visible",foreground:true});
  assert.equal(await c.drainForMaintenance(()=>true,()=>true),false);
  await send({action:"send",request:"unknown"});
  now+=601000;
  assert.equal(await c.drainForMaintenance(()=>true,()=>true),false);
});
test("an explicit local window also defers automatic switching on a stopped PC host",async t=>{
  const {options,state,run}=await fixture(t);
  state.now=new Date(2026,1,1,15).getTime();state.idle=true;
  options.settings={start:1,end:5};
  assert.equal((await run()).phase,"outside maintenance window");
  assert.equal(state.installs,0);
  state.now=new Date(2026,1,2,2).getTime();await run();assert.equal(state.installs,1);
});
