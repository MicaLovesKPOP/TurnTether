// SPDX-License-Identifier: AGPL-3.0-or-later
// Operator-only preview entry point. Does not stop processes or apply installers.
import fs from "node:fs/promises";
import path from "node:path";
import {coordinator} from "./update-coordinator.mjs";
import {discoverRelease,fetchSignedRelease} from "./update-source.mjs";
import {planUpdate} from "./release-contract.mjs";
const [action,tag]=process.argv.slice(2);
if(!["check","stage","status","next","acknowledge"].includes(action))throw Error("Usage: node update-cli.mjs check|stage|status|next|acknowledge [release-tag]");
const privateDir=path.resolve("turntether-private");
const config=JSON.parse(await fs.readFile(path.join(privateDir,"update-config.json"),"utf8"));
const readInstalled=async()=>JSON.parse(await fs.readFile(path.join(privateDir,"installed-components.json"),"utf8"));
// Provision the pinned trust key independently, never from a release download.
const pinnedPublicKey=await fs.readFile(path.join(privateDir,"release-public.pem"),"utf8");
const policy={channel:config.channel,pinnedPublicKey,readInstalled};
const c=await coordinator(path.join(privateDir,"updates"),policy);
let result;
if(action==="check"||action==="stage"){
  const release=tag?await fetchSignedRelease(tag,pinnedPublicKey):await discoverRelease(pinnedPublicKey,policy);
  if(action==="stage")result=await c.stage(release.bytes,release.signature);
  else {
    const current=await c.status();
    result=planUpdate(await readInstalled(),release.manifest,{channel:config.channel,lastReleaseSequence:current.sequence??0});
  }
}else result=await c[action]();
console.log(JSON.stringify(result,null,2));
