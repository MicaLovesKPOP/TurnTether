// SPDX-License-Identifier: AGPL-3.0-or-later
import {automatic,requestWindow,windowRemaining} from "./automatic.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import {coordinator} from "./update-coordinator.mjs";
import {discoverRelease,fetchSignedRelease} from "./update-source.mjs";
import {planUpdate} from "./release-contract.mjs";
import {windowsHost,atomicJSON} from "./windows-update.mjs";
import {binding} from "./update-peer.mjs";
const [action,tag]=process.argv.slice(2);
if(!["maintain","auto","check","stage","status","next","acknowledge","apply-windows","offer-android","rollback-windows"].includes(action))throw Error("Unknown update action");
const dir=path.resolve("turntether-private");
const read=async n=>JSON.parse(await fs.readFile(path.join(dir,n+".json"),"utf8"));
const config=await read("update-config");
const pinnedPublicKey=await fs.readFile(path.join(dir,"release-public.pem"),"utf8");
const windows=windowsHost(dir,pinnedPublicKey);
const readPeers=async()=>{
  const phone=await read("phone-build").catch(e=>{if(e.code==="ENOENT")e.code="INVENTORY";throw e;});
  const age=Date.now()-phone.at;
  if(phone.pair!==binding(dir)||!Number.isFinite(age)||age<0||age>3600000)throw Object.assign(Error("Connect paired regular Android app privately to refresh inventory"),{code:"INVENTORY"});
  if(typeof config.relayInstalled!=="boolean")throw Error("Specify relayInstalled in update-config.json");
  const installed={android:phone.android};
  if(config.relayInstalled){
    installed.relay=(await read("installed-components")).relay;
    if(!installed.relay)throw Error("Relay inventory required");
  }
  return installed;
};
const readInstalled=async()=>({...await readPeers(),windows:(await windows.active()).identity});
const policy={channel:config.channel,pinnedPublicKey,readInstalled};
const c=await coordinator(path.join(dir,"updates"),policy);
const offer=path.join(dir,"android-offer.json");
const offerAndroid=()=> c.withNext(async next=>{
  if(next.component!=="android")throw Error("Android is not the next step");
  const {android}=await readInstalled();
  const {build,version,asset,tag,sha256,bytes}=next.descriptor;
  if(!asset.endsWith(".apk")||bytes>134217728||!next.descriptor.protocols.includes(1))throw Error("Unsupported Android artifact");
  const until=Date.now()+900000;
  await atomicJSON(offer,{pair:binding(dir),from:android.build,until,target:{build,version,asset,tag,sha256,bytes,until}});
  return {phase:"awaiting Android approval",until};
});
let result;
const enabled=async()=>await fs.readFile(path.join(dir,"automatic.enabled"),"utf8").catch(()=>"")==="enabled";
if(action==="maintain"){
  const t=await read("maintenance");
  await fs.unlink(path.join(dir,"maintenance.json"));
  result=await c.applyNext({
    canApply:async(n,d)=>n==="windows"&&d.asset.endsWith(".ttwin")&&t.sha256===d.sha256&&
      t.until>Date.now()&&windowRemaining(config.maintenance,Date.now())>0&&await enabled()&&await windows.canApply(n,d,t.desktop),
    apply:windows.apply
  });
  if(result.phase==="ready"&&result.plan.order[0]==="android"&&await enabled())await offerAndroid();
}else if(action==="auto"){
  if(await enabled()){
    try{
      const last=await read("cleanup-status").catch(()=>null);
      if(!last||last.at>Date.now()||Date.now()-last.at>=86400000){
        const removed=await c.cleanup(windows);
        await atomicJSON(path.join(dir,"cleanup-status.json"),{at:Date.now(),...removed});
      }
    }catch{console.warn("Maintenance cleanup deferred");}
  }
  result=await automatic({dir,c,windows,enabled,offer:offerAndroid,settings:config.maintenance,
    maintenance:()=>requestWindow({dir,c,settings:config.maintenance,enabled}),discover:()=>discoverRelease(pinnedPublicKey,policy)});
}
else if(action==="check"||action==="stage"){
  const release=tag?await fetchSignedRelease(tag,pinnedPublicKey):await discoverRelease(pinnedPublicKey,policy);
  if(action==="stage")result=await c.stage(release.bytes,release.signature);
  else {
    const current=await c.status();
    result=planUpdate(await readInstalled(),release.manifest,{channel:config.channel,lastReleaseSequence:current.sequence??0});
  }
}else if(action==="apply-windows")result=await c.applyNext(windows);
else if(action==="offer-android")result=await offerAndroid();
else if(action==="rollback-windows")result=await c.rollback(async()=>{
  const installed=await readPeers(),prior=await windows.previous();
  if(!prior.protocols.some(v=>installed.android.protocols.includes(v)&&(!installed.relay||installed.relay.protocols.includes(v))))throw Error("Rollback would break compatibility");
  await fs.rm(offer,{force:true});
  await windows.rollback();
});
else result=await c[action]();
console.log(JSON.stringify(result,null,2));
