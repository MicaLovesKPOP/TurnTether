// SPDX-License-Identifier: AGPL-3.0-or-later
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { verifyArtifact, verifyManifest } from "./release-security.mjs";
const origin="https://github.com";
const project="/MicaLovesKPOP/TurnTether/releases/download/";
const allowedTag=/^v\d+\.\d+\.\d+(?:-(?:preview|nightly)(?:\.\d+)?)?$/;
const allowedAsset=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/;
export function assetURL(tag,asset){
  if(!allowedTag.test(tag)||!allowedAsset.test(asset))throw Error("Invalid release path");
  return origin+project+tag+"/"+asset;
}
async function response(url,fetcher,limit){
  const first=new URL(url);
  if(first.origin!==origin||!first.pathname.startsWith(project))throw Error("Invalid release origin");
  let next=first;
  for(let i=0;i<5;i++){
    const r=await fetcher(next.href,{redirect:"manual",signal:AbortSignal.timeout(60000)});
    if([301,302,303,307,308].includes(r.status)){
      const location=r.headers.get("location");
      await r.body?.cancel();
      if(!location)throw Error("Missing release redirect");
      next=new URL(location,next);
      if(next.protocol!=="https:"||next.username||next.password||next.port||
          !["release-assets.githubusercontent.com","objects.githubusercontent.com","github-releases.githubusercontent.com"].includes(next.hostname))
        throw Error("Unexpected release redirect");
      continue;
    }
    const size=r.headers.get("content-length");
    if(!r.ok||!r.body||(size!==null&&(!/^\d+$/.test(size)||Number(size)>limit))){
      await r.body?.cancel();throw Error("Release download unavailable or over limit");
    }
    return r.body;
  }
  throw Error("Too many release redirects");
}
async function boundedBytes(stream,max){
  const chunks=[];let total=0;
  for await (const chunk of Readable.fromWeb(stream)){
    total+=chunk.length;if(total>max)throw Error("Release metadata too large");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks,total);
}
export async function fetchSignedRelease(tag,pinnedPublicKey,{fetcher=fetch}={}){
  const bytes=await boundedBytes(await response(assetURL(tag,"TurnTether-release.json"),fetcher,65536),65536);
  const signature=await boundedBytes(await response(assetURL(tag,"TurnTether-release.sig"),fetcher,64),64);
  const manifest=verifyManifest(bytes,signature,pinnedPublicKey);
  const expected=manifest.channel==="stable"?"v"+manifest.productVersion:"v"+manifest.productVersion+"-"+manifest.channel;
  if(tag!==expected&&!new RegExp("^"+expected.replaceAll(".","\\.")+"\\.\\d+$").test(tag))throw Error("Release tag differs from signed identity");
  return {bytes,signature,manifest};
}
export async function downloadArtifact(descriptor,target,{fetcher=fetch}={}){
  const max=512*1024*1024;
  if(!Number.isSafeInteger(descriptor.bytes)||descriptor.bytes<1||descriptor.bytes>max)throw Error("Artifact exceeds size policy");
  const part=target+".part";
  await fs.rm(part,{force:true});
  try{
    const body=await response(assetURL(descriptor.tag,descriptor.asset),fetcher,descriptor.bytes);
    let total=0;
    const bound=new Transform({transform(chunk,_,cb){
      total+=chunk.length;if(total>descriptor.bytes)return cb(Error("Artifact exceeds signed size"));
      cb(null,chunk);
    }});
    await pipeline(Readable.fromWeb(body),bound,createWriteStream(part,{flags:"wx",mode:0o600}));
    await verifyArtifact(part,descriptor);
    await fs.rename(part,target);
  }catch(e){await fs.rm(part,{force:true});throw e;}
}

// Discover candidates through the fixed public repository, then trust only
// cryptographically verified manifests. No release notes or arbitrary URLs run.
export async function discoverRelease(pinnedPublicKey,{channel="stable",fetcher=fetch}={}){
  const rank={stable:0,preview:1,nightly:2};
  if(!Object.hasOwn(rank,channel))throw Error("Invalid channel");
  const url="https://api.github.com/repos/MicaLovesKPOP/TurnTether/releases?per_page=20";
  const r=await fetcher(url,{redirect:"error",signal:AbortSignal.timeout(20000),headers:{Accept:"application/vnd.github+json"}});
  if(!r.ok||!r.body)throw Error("Release discovery unavailable");
  const list=JSON.parse((await boundedBytes(r.body,1048576)).toString("utf8"));
  if(!Array.isArray(list))throw Error("Invalid release list");
  let best=null,attempts=0;
  for(const entry of list){
    if(entry.draft!==false||typeof entry.tag_name!=="string"||!allowedTag.test(entry.tag_name))continue;
    const type=entry.tag_name.includes("-nightly")?"nightly":entry.tag_name.includes("-preview")?"preview":"stable";
    if(rank[type]>rank[channel])continue;
    if(++attempts>10)break;
    let candidate;
    try{candidate=await fetchSignedRelease(entry.tag_name,pinnedPublicKey,{fetcher});}catch{continue;}
    if(rank[candidate.manifest.channel]>rank[channel])continue;
    const seq=candidate.manifest.releaseSequence;
    if(best&&seq===best.manifest.releaseSequence&&!candidate.bytes.equals(best.bytes))throw Error("Conflicting signed release sequence");
    if(!best||seq>best.manifest.releaseSequence)best={...candidate,tag:entry.tag_name};
  }
  if(!best)throw Error("No signed compatible release found");
  return best;
}
