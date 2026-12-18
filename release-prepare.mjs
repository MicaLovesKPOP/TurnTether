// SPDX-License-Identifier: AGPL-3.0-or-later
// Owner-operated offline release preparation. No GitHub writes, keys generated,
// or binaries built here. Hash the FINAL distributable bytes before signing.
import fs from "node:fs/promises";
import {createReadStream} from "node:fs";
import path from "node:path";
import {createHash,createPublicKey} from "node:crypto";
import {pathToFileURL} from "node:url";
import {validateManifest,planUpdate} from "./release-contract.mjs";
import {signManifest,verifyManifest} from "./release-security.mjs";
const names=["android","windows","relay"];
const max=512*1024*1024;
async function fingerprint(file){
  const stat=await fs.lstat(file);
  if(!stat.isFile()||stat.size<1||stat.size>max)throw Error("Invalid final artifact");
  const h=createHash("sha256");let bytes=0;
  for await(const chunk of createReadStream(file)){
    bytes+=chunk.length;
    if(bytes>max)throw Error("Artifact exceeds size policy");
    h.update(chunk);
  }
  if(bytes!==stat.size)throw Error("Artifact changed during preparation");
  return {bytes,sha256:h.digest("hex")};
}
export function releaseTag(productVersion,channel){
  return "v"+productVersion+(channel==="stable"?"":"-"+channel);
}
export async function prepareRelease(spec,privateKey,{artifactDir,previous}={}){
  if(!spec?.components||Object.keys(spec.components).sort().join()!=="android,relay,windows")throw Error("Specify every component");
  const pinned=createPublicKey(privateKey).export({format:"pem",type:"spki"});
  const prior=previous?verifyManifest(previous.bytes,previous.signature,pinned):null;
  if(prior&&spec.releaseSequence!==prior.releaseSequence+1)throw Error("Release sequence must advance by one");
  if(!prior&&spec.releaseSequence!==1)throw Error("Previous manifest required");
  const tag=releaseTag(spec.productVersion,spec.channel);
  if(prior&&tag===releaseTag(prior.productVersion,prior.channel))throw Error("Release tag must be new");
  if(prior){
    const from=prior.productVersion.split(".").map(Number),to=String(spec.productVersion).split(".").map(Number);
    const diff=to.findIndex((v,i)=>v!==from[i]);
    if(diff!==-1&&to[diff]<from[diff])throw Error("Product version rollback");
  }
  const components={};
  for(const name of names){
    const c=spec.components[name];
    if(c?.reuse===true){
      if(!prior||Object.keys(c).length!==1)throw Error("Reuse requires the previous signed descriptor");
      components[name]=prior.components[name];
      continue;
    }
    const fields=name==="windows"&&c?.desktopProtocols!==undefined?
      "asset,build,desktopProtocols,protocols,sourceCommit,version":"asset,build,protocols,sourceCommit,version";
    if(!c||Object.keys(c).sort().join()!==fields||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(c.asset))throw Error("Invalid artifact specification");
    if(prior&&c.build<=prior.components[name].build)throw Error("New artifact requires a new component build");
    if(!artifactDir)throw Error("Artifact directory required");
    components[name]={...c,tag,...await fingerprint(path.join(artifactDir,c.asset))};
  }
  // An individual release must not map multiple component identities to one filename.
  const current=names.filter(n=>spec.components[n].reuse!==true).map(n=>components[n].asset);
  if(new Set(current).size!==current.length||current.some(n=>["TurnTether-release.json","TurnTether-release.sig"].includes(n)))throw Error("Duplicate or reserved artifact filename");
  const m=validateManifest({schema:1,productVersion:spec.productVersion,channel:spec.channel,releaseSequence:spec.releaseSequence,components});
  if(prior){
    const p=planUpdate(prior.components,m,{channel:"nightly",lastReleaseSequence:prior.releaseSequence});
    if(p.status==="bridge-required")throw Error("Publish a compatibility bridge before this release");
  }
  const bytes=Buffer.from(JSON.stringify(m,null,2)+"\n");
  const signature=signManifest(bytes,privateKey);
  verifyManifest(bytes,signature,pinned);
  return {tag,manifest:m,bytes,signature};
}
async function main(){
  const [specFile,keyFile,artifactDir,out,previousDir]=process.argv.slice(2);
  if(!specFile||!keyFile||!artifactDir||!out)throw Error("Usage: node release-prepare.mjs spec.json release-private.pem artifact-dir NEW-output-dir [previous-manifest-dir]");
  const key=await fs.readFile(keyFile,"utf8");
  const spec=JSON.parse(await fs.readFile(specFile,"utf8"));
  const previous=previousDir?{
    bytes:await fs.readFile(path.join(previousDir,"TurnTether-release.json")),
    signature:await fs.readFile(path.join(previousDir,"TurnTether-release.sig"))
  }:undefined;
  const r=await prepareRelease(spec,key,{artifactDir,previous});
  // New directory only; never overwrite existing release inputs/outputs.
  await fs.mkdir(out,{mode:0o700});
  await fs.writeFile(path.join(out,"TurnTether-release.json"),r.bytes,{flag:"wx",mode:0o600});
  await fs.writeFile(path.join(out,"TurnTether-release.sig"),r.signature,{flag:"wx",mode:0o600});
  console.log("Prepared "+r.tag+" (sequence "+r.manifest.releaseSequence+"); review and publish separately.");
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)await main();
