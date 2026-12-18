// SPDX-License-Identifier: AGPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {generateKeyPairSync} from "node:crypto";
import {prepareRelease} from "./release-prepare.mjs";
import {verifyManifest,verifyArtifact} from "./release-security.mjs";
async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"tt-release-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const keys=generateKeyPairSync("ed25519",{
    privateKeyEncoding:{format:"pem",type:"pkcs8"},publicKeyEncoding:{format:"pem",type:"spki"}
  });
  const components={};
  for(const n of ["android","windows","relay"]){
    components[n]={asset:n+".bin",version:"0.6.4",build:12,protocols:[1],sourceCommit:"ab".repeat(20)};
    await fs.writeFile(path.join(dir,n+".bin"),"final signed distributable "+n);
  }
  const spec={productVersion:"0.6.4",channel:"preview",releaseSequence:1,components};
  return {dir,keys,spec,prepare:(s=spec,previous)=>prepareRelease(s,keys.privateKey,{artifactDir:dir,previous})};
}
test("owner preparation signs metadata computed from exact finished artifacts",async t=>{
  const f=await fixture(t),r=await f.prepare();
  assert.equal(r.tag,"v0.6.4-preview");
  assert.deepEqual(verifyManifest(r.bytes,r.signature,f.keys.publicKey),r.manifest);
  for(const c of Object.values(r.manifest.components))await verifyArtifact(path.join(f.dir,c.asset),c);
  await fs.appendFile(path.join(f.dir,"android.bin"),"changed");
  await assert.rejects(verifyArtifact(path.join(f.dir,"android.bin"),r.manifest.components.android));
});
test("unchanged assets preserve signed identities and no unnecessary tandem rebuild",async t=>{
  const f=await fixture(t),r=await f.prepare();
  const next={productVersion:"0.6.5",channel:"preview",releaseSequence:2,components:{
    android:{...f.spec.components.android,version:"0.6.5",build:13},windows:{reuse:true},relay:{reuse:true}
  }};
  const n=await f.prepare(next,r);
  assert.deepEqual(n.manifest.components.windows,r.manifest.components.windows);
  assert.equal(n.manifest.components.android.tag,"v0.6.5-preview");
  await assert.rejects(f.prepare({...next,releaseSequence:3},r),/sequence/);
  await assert.rejects(f.prepare(next),/Previous/);
  await assert.rejects(f.prepare({...next,components:{...next.components,android:{...next.components.android,build:12}}},r),/new component build/);
  await assert.rejects(f.prepare(next,{...r,signature:Buffer.alloc(64)}),/signature/);
});
test("release preparation refuses missing compatibility bridge and reserved assets",async t=>{
  const f=await fixture(t),r=await f.prepare();
  const components=Object.fromEntries(Object.entries(f.spec.components).map(([n,c])=>[n,{...c,version:"0.7.0",build:13,protocols:[2]}]));
  await assert.rejects(f.prepare({productVersion:"0.7.0",channel:"preview",releaseSequence:2,components},r),/bridge/);
  await assert.rejects(f.prepare({...f.spec,components:{...f.spec.components,android:{...f.spec.components.android,asset:"../outside.bin"}}}),/specification/);
});

test("Desktop link versions are explicit signed Windows metadata",async t=>{
  const f=await fixture(t);
  f.spec.components.windows.desktopProtocols=[1];
  const r=await f.prepare();
  assert.deepEqual(verifyManifest(r.bytes,r.signature,f.keys.publicKey).components.windows.desktopProtocols,[1]);
  for(const bad of [[],[1,1],[0],["1"],null]){
    f.spec.components.windows.desktopProtocols=bad;
    await assert.rejects(f.prepare(),/Invalid Desktop protocols/);
  }
});
