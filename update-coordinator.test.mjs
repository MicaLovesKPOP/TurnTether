// SPDX-License-Identifier: AGPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash,generateKeyPairSync} from "node:crypto";
import {signManifest} from "./release-security.mjs";
import {fetchSignedRelease,downloadArtifact,assetURL,discoverRelease} from "./update-source.mjs";
import {coordinator} from "./update-coordinator.mjs";
async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"tt-update-"));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const k=generateKeyPairSync("ed25519");
  const pinnedPublicKey=k.publicKey.export({type:"spki",format:"pem"});
  const privateKey=k.privateKey.export({type:"pkcs8",format:"pem"});
  const files=new Map();
  const installed={android:{version:"0.6.3",build:11,protocols:[1]},windows:{version:"0.6.3",build:1,protocols:[1]}};
  const item=(name,build,protocols)=>{
    const data=Buffer.from("new "+name);
    const asset=name+".zip",tag="v0.7.0-preview";
    files.set(assetURL(tag,asset),data);
    return {version:"0.7.0",build,protocols,tag,asset,sourceCommit:"a".repeat(40),sha256:createHash("sha256").update(data).digest("hex"),bytes:data.length};
  };
  const manifest={schema:1,productVersion:"0.7.0",releaseSequence:12,channel:"preview",components:{android:item("android",12,[2]),windows:item("windows",2,[1,2]),relay:item("relay",2,[1,2])}};
  const bytes=Buffer.from(JSON.stringify(manifest)),signature=signManifest(bytes,privateKey);
  files.set(assetURL("v0.7.0-preview","TurnTether-release.json"),bytes);
  files.set(assetURL("v0.7.0-preview","TurnTether-release.sig"),signature);
  let downloads=0;
  const fetcher=async url=>{downloads++;return files.has(url)?new Response(files.get(url)):new Response("",{status:404});};
  const make=()=>coordinator(dir,{pinnedPublicKey,channel:"preview",fetcher,readInstalled:async()=>structuredClone(installed)});
  return {dir,manifest,bytes,signature,privateKey,pinnedPublicKey,files,installed,make,fetcher,downloads:()=>downloads};
}
test("fixed GitHub source verifies manifest and exact tag",async t=>{
  const f=await fixture(t);
  const m=await fetchSignedRelease("v0.7.0-preview",f.pinnedPublicKey,{fetcher:f.fetcher});
  assert.equal(m.manifest.productVersion,"0.7.0");
  assert.throws(()=>assetURL("../evil","a"));
  await assert.rejects(fetchSignedRelease("v0.7.1-preview",f.pinnedPublicKey,{fetcher:async url=>new Response(url.endsWith(".sig")?f.signature:f.bytes)}));
  await assert.rejects(fetchSignedRelease("v0.7.0-preview",f.pinnedPublicKey,{fetcher:async()=>new Response(null,{status:302,headers:{location:"https://evil.example/asset"}})}));
});
test("stage all required artifacts, pause for approval, apply in compatible order",async t=>{
  const f=await fixture(t),c=await f.make();
  const s=await c.stage(f.bytes,f.signature);
  assert.deepEqual(s.plan.order,["windows","android"]);
  assert.equal(f.downloads(),2);
  assert.equal((await c.next()).next.component,"windows");
  const calls=[];
  const adapter={canApply:async()=>false,apply:async()=>assert.fail("not approved")};
  assert.ok((await c.applyNext(adapter)).blocked);
  const allowed={canApply:async()=>true,apply:async(n,file,version)=>{
    calls.push(n);
    assert.equal(await fs.readFile(file,"utf8"),"new "+n);
    f.installed[n]=version;
  }};
  await c.applyNext(allowed);
  assert.equal((await (await f.make()).next()).next.component,"android");
  assert.equal((await c.applyNext(allowed)).phase,"complete");
  assert.deepEqual(calls,["windows","android"]);
});
test("tampered or interrupted staging cannot advance and resumes without re-download",async t=>{
  const f=await fixture(t),c=await f.make();
  const target=assetURL("v0.7.0-preview","android.zip"),good=f.files.get(target);
  f.files.set(target,Buffer.from("bad"));
  await assert.rejects(c.stage(f.bytes,f.signature));
  assert.equal((await c.status()).phase,"staging");
  assert.equal((await c.next()).next,undefined);
  f.files.set(target,good);
  const before=f.downloads();await (await f.make()).resume();
  assert.equal(f.downloads()-before,1);
  const {next}=await c.next();
  await fs.writeFile(next.file,"wrong");
  await assert.rejects(c.next());
});
test("interrupted apply is never automatically repeated; observed successful build advances",async t=>{
  const f=await fixture(t),c=await f.make();
  await c.stage(f.bytes,f.signature);
  await assert.rejects(c.applyNext({canApply:async()=>true,apply:async()=>{throw Error("interrupted");}}));
  const resumed=await f.make();
  assert.equal((await resumed.status()).phase,"uncertain");
  assert.equal((await resumed.applyNext({canApply:async()=>true,apply:async()=>assert.fail("retried")})).phase,"uncertain");
  await resumed.acknowledge();
  await assert.rejects(resumed.applyNext({canApply:async()=>true,apply:async(n,file,v)=>{f.installed[n]=v;throw Error("lost response");}}));
  assert.equal((await (await f.make()).next()).next.component,"android");
});
test("same sequence signed equivocation and old release rejected",async t=>{
  const f=await fixture(t),c=await f.make();
  await c.stage(f.bytes,f.signature);
  const variant=Buffer.concat([f.bytes,Buffer.from(" ")]);
  await assert.rejects(c.stage(variant,signManifest(variant,f.privateKey)),/conflicting/);
  const old=Buffer.from(JSON.stringify({...f.manifest,releaseSequence:11}));
  await assert.rejects(c.stage(old,signManifest(old,f.privateKey)),/Stale/);
});
test("download rejects excessive stream and removes partial file",async t=>{
  const f=await fixture(t),file=path.join(f.dir,"test");
  await assert.rejects(downloadArtifact(f.manifest.components.android,file,{fetcher:async()=>new Response(Buffer.alloc(1024))}));
  await assert.rejects(fs.stat(file+".part"));
  await assert.rejects(fs.stat(file));
});

test("discovery filters channels and verifies signed assets instead of trusting release metadata",async t=>{
  const f=await fixture(t);
  const fetcher=async url=>url.startsWith("https://api.github.com/")?
    new Response(JSON.stringify([{draft:false,tag_name:"v9.0.0-nightly"},{draft:false,tag_name:"v0.7.0-preview"}])):f.fetcher(url);
  const discovered=await discoverRelease(f.pinnedPublicKey,{channel:"preview",fetcher});
  assert.equal(discovered.tag,"v0.7.0-preview");
  await assert.rejects(discoverRelease(f.pinnedPublicKey,{channel:"stable",fetcher}));
});
test("automatic discovery downloads signed artifacts and resumes a failed download",async t=>{
  const {automatic}=await import("./automatic.mjs");
  const f=await fixture(t),c=await f.make();
  const url=assetURL("v0.7.0-preview","android.zip"),good=f.files.get(url);
  let discovery=0,now=1e9;
  const options={dir:f.dir,clock:()=>now,c,enabled:()=>true,windows:{canApply:()=>false},
    discover:()=>discoverRelease(f.pinnedPublicKey,{channel:"preview",fetcher:async u=>{
      if(!u.startsWith("https://api.github.com/"))return f.fetcher(u);
      discovery++;return Response.json([{draft:false,tag_name:"v0.7.0-preview"}]);
    }})};
  f.files.delete(url);
  await assert.rejects(automatic(options));
  assert.equal((await c.status()).phase,"staging");
  const before=f.downloads();
  f.files.set(url,good);
  now+=600001;
  assert.equal((await automatic(options)).phase,"waiting for idle");
  assert.equal(discovery,1);
  assert.equal(f.downloads()-before,1);
  assert.equal((await c.next()).next.component,"windows");
});
