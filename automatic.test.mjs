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
