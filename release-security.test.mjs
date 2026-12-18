// SPDX-License-Identifier: AGPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {signManifest,verifyManifest,verifyArtifact} from "./release-security.mjs";
const keys=()=>{
  const {publicKey,privateKey}=generateKeyPairSync("ed25519");
  return {pub:publicKey.export({type:"spki",format:"pem"}),priv:privateKey.export({type:"pkcs8",format:"pem"})};
};
const component={version:"0.6.3",build:11,protocols:[1],sha256:"a".repeat(64),bytes:10,sourceCommit:"b".repeat(40),tag:"v0.6.3-preview",asset:"fixture.zip"};
const bytes=Buffer.from(JSON.stringify({schema:1,productVersion:"0.6.3",releaseSequence:11,channel:"preview",components:{android:component,windows:component,relay:component}}));
test("exact manifest bytes require trusted signer",()=>{
  const {pub,priv}=keys(),sig=signManifest(bytes,priv);
  assert.equal(verifyManifest(bytes,sig,pub).productVersion,"0.6.3");
  assert.throws(()=>verifyManifest(Buffer.concat([bytes,Buffer.from(" ")]),sig,pub));
  assert.throws(()=>verifyManifest(bytes,sig,keys().pub));
  assert.throws(()=>verifyManifest(bytes,Buffer.alloc(64),pub));
  assert.throws(()=>signManifest(Buffer.from("{}"),priv));
});
test("artifact integrity rejects same-size tampering and truncated/oversized files",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"tt-release-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"fixture"),data=Buffer.from("original");
  const descriptor={bytes:data.length,sha256:createHash("sha256").update(data).digest("hex")};
  fs.writeFileSync(file,data);assert(await verifyArtifact(file,descriptor));
  for(const other of ["modified","short","overlong artifact"]){
    fs.writeFileSync(file,other);await assert.rejects(verifyArtifact(file,descriptor));
  }
});
