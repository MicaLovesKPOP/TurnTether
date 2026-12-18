// SPDX-License-Identifier: AGPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {generateKeyPairSync,createHash} from "node:crypto";
import {windowsHost,packHost} from "./windows-update.mjs";
import {peerUpdates,binding} from "./update-peer.mjs";
import {coordinator} from "./update-coordinator.mjs";
import {signManifest} from "./release-security.mjs";
import {execFileSync} from "node:child_process";
async function fixture(t,full=false){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"tt-platform-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dir=path.join(root,"turntether-private");
  await fs.mkdir(dir);
  const keys=generateKeyPairSync("ed25519");
  const key=keys.publicKey.export({type:"spki",format:"pem"});
  await fs.writeFile(path.join(dir,"release-public.pem"),key);
  await fs.writeFile(path.join(dir,"pair.key"),"a".repeat(32));
  await fs.writeFile(path.join(dir,"update-config.json"),JSON.stringify({channel:"preview",relayInstalled:false}));
  const host=windowsHost(dir,key);
  const bundle=full?await (await import("./windows-bundle.mjs")).packWindows(import.meta.dirname,process.execPath,path.join(import.meta.dirname,"LICENSE")):await packHost(import.meta.dirname);
  const data={windows:bundle,android:Buffer.from("fake apk"),relay:Buffer.from("relay")};
  const item=n=>({asset:n+(n==="android"?".apk":full&&n==="windows"?".ttwin":".json"),tag:"v0.7.0-preview",version:"0.7.0",protocols:[1],build:n==="android"?12:2,sourceCommit:"a".repeat(40),sha256:createHash("sha256").update(data[n]).digest("hex"),bytes:data[n].length});
  const m={schema:1,releaseSequence:1,channel:"preview",productVersion:"0.7.0",components:{windows:item("windows"),android:item("android"),relay:item("relay")}};
  const bytes=Buffer.from(JSON.stringify(m)),sig=signManifest(bytes,keys.privateKey.export({type:"pkcs8",format:"pem"}));
  const phone={version:"0.6.3",build:11,packageName:"dev.turntether.phone"};
  const report=peerUpdates(dir);report(phone);
  const c=await coordinator(path.join(dir,"updates"),{pinnedPublicKey:key,channel:"preview",fetcher:async url=>new Response(data[url.split("/").pop().split(".")[0]]),readInstalled:async()=>({windows:(await host.active()).identity,android:{...phone,protocols:[1]}})});
  const cli=action=>JSON.parse(execFileSync(process.execPath,[path.join(import.meta.dirname,"update-cli.mjs"),action],{cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"]}));
  return {dir,root,host,phone,report,c,cli,stage:()=>c.stage(bytes,sig)};
}
test("real host selector blocks busy installs, preserves state and reconciles the Android step",async t=>{
  const f=await fixture(t);await f.stage();
  for(const name of ["watch","host","desktop"]){
    const file=path.join(f.dir,name+".lock");await fs.writeFile(file,"1");
    assert.ok(f.cli("apply-windows").blocked);
    await fs.unlink(file);
  }
  assert.throws(()=>f.cli("offer-android"));
  assert.deepEqual(f.cli("apply-windows").plan.order,["android"]);
  // Use only a temporary pairing file. Pair mode exits before Codex or a socket starts.
  const launch=()=>execFileSync(process.execPath,[path.join(import.meta.dirname,"host.mjs"),"unused","--pair"],{cwd:f.root,encoding:"utf8",stdio:["ignore","pipe","pipe"]});
  assert.match(launch(),/Private pairing key/);
  const selected=await f.host.active();
  assert.equal(selected.identity.build,2);
  assert.equal(f.cli("offer-android").phase,"awaiting Android approval");
  assert.equal(f.report(f.phone).build,12);
  assert.equal(f.report({...f.phone,packageName:"dev.turntether.pilot"}),undefined);
  assert.equal(f.report({...f.phone,version:"0.7.0",build:12}),undefined);
  assert.equal(f.cli("status").phase,"complete");
  assert.equal(await fs.readFile(path.join(f.dir,"pair.key"),"utf8"),"a".repeat(32));
  await fs.appendFile(selected.entry,"// damaged");
  await assert.rejects(f.host.active(),/integrity/);
  assert.throws(launch);
  assert.equal(f.cli("rollback-windows").phase,"uncertain");
  assert.equal((await f.host.active()).identity.build,1);
  assert.match(launch(),/Private pairing key/);
});
test("rollback preserves previous build and blocks unattended retry",async t=>{
  const f=await fixture(t);await f.stage();
  f.cli("apply-windows");f.cli("offer-android");
  assert.equal(f.cli("rollback-windows").phase,"uncertain");
  assert.equal(f.report(f.phone),undefined);
  assert.equal(f.cli("apply-windows").phase,"uncertain");
  assert.equal((await f.host.active()).identity.build,1);
  assert.equal(f.cli("acknowledge").phase,"ready");
});
test("stale phone inventory or changed pairing cannot authorize installation",async t=>{
  const f=await fixture(t);await f.stage();
  const file=path.join(f.dir,"phone-build.json");
  const saved=JSON.parse(await fs.readFile(file,"utf8"));
  assert.equal(saved.pair,binding(f.dir));
  await fs.writeFile(file,JSON.stringify({...saved,at:0}));
  assert.throws(()=>f.cli("apply-windows"));
  f.report(f.phone);
  await fs.writeFile(path.join(f.dir,"pair.key"),"b".repeat(32));
  assert.throws(()=>f.cli("apply-windows"));
});
if(process.platform==="win32")test("scheduled full Windows switch, runtime, dependency, Android offer, rollback",async t=>{
  const f=await fixture(t,true);
  await f.stage();
  await fs.writeFile(path.join(f.dir,"automatic.enabled"),"enabled");
  const lock=path.join(f.dir,"watch.lock");
  await fs.writeFile(lock,"1");
  assert.equal(f.cli("auto").phase,"waiting for idle");
  await fs.unlink(lock);
  f.cli("auto");
  const {root,identity}=await f.host.active();
  assert.equal(identity.build,2);
  assert.equal(f.report(f.phone).build,12);
  for(const name of ["node.exe","node_modules/ws/package.json","host-watch.mjs","start-desktop.ps1","start-phone.cmd","desktop-live.mjs","update-action.mjs","broker.mjs"])await fs.access(path.join(root,name));
  assert.equal(f.cli("status").plan.order[0],"android");
  const run=()=>execFileSync(process.execPath,[path.join(import.meta.dirname,"host.mjs"),"unused","--pair"],{cwd:f.root,encoding:"utf8",stdio:["ignore","pipe","pipe"]});
  assert.match(run(),/Private pairing key/);
  // Only a disposable directory. No host lock or external service exists here.
  execFileSync(process.execPath,[path.join(import.meta.dirname,"windows-entry.mjs"),"stop"],{cwd:f.root,stdio:"pipe"});
  await fs.access(path.join(f.dir,"disable-watch"));
  await fs.appendFile(path.join(root,"node_modules/ws/index.js"),"// changed");
  assert.throws(run);
  assert.equal(f.cli("rollback-windows").phase,"uncertain");
  assert.equal((await f.host.active()).identity.build,1);
});
