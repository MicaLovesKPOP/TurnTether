// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs/promises";
import path from "node:path";
import {desktopPermit} from "./live-link.mjs";
import {atomicJSON} from "./windows-update.mjs";
const hour=3600000;
export async function automatic({dir,c,windows,discover,offer,enabled,maintenance,settings,clock=Date.now}){
  if(!await enabled())return {phase:"disabled"};
  const file=path.join(dir,"automatic-status.json");
  let state={nextCheck:0,failures:0};
  try{state=JSON.parse(await fs.readFile(file,"utf8"));}catch(e){if(e.code!=="ENOENT")throw e;}
  const save=async(phase,extra={})=>{
    state={...state,...extra,phase,at:clock()};
    await atomicJSON(file,state);
    return state;
  };
  if(state.retryAt>clock()&&state.retryAt-clock()<=6*hour)return state;
  try{
    let status=await c.status();
    if(status.phase==="uncertain")return save("review required");
    if(status.phase==="staging"){
      status=await c.resume();
    }else if(["none","complete"].includes(status.phase)){
      if(state.nextCheck>clock()&&state.nextCheck-clock()<=6*hour)return save("current");
      const release=await discover();
      if(!await enabled())return save("disabled");
      status=await c.stage(release.bytes,release.signature);
      await save(status.phase,{nextCheck:clock()+6*hour,failures:0,retryAt:0});
    }
    if(status.phase!=="ready")return save(status.phase,{failures:0,retryAt:0});
    if(!await enabled())return save("disabled");
    const next=status.plan.order[0];
    if(next==="relay")return save("relay operator required");
    if(next==="android"){
      await offer();
      return save("awaiting Android approval",{failures:0,retryAt:0});
    }
    if(next!=="windows")return save("waiting for idle");
    if(settings!==false&&!windowRemaining(settings,clock()))return save("outside maintenance window");
    if(!await windows.canApply(next)){
      if(maintenance&&await maintenance())return save("waiting for quiet host");
      return save("waiting for idle");
    }
    const result=await c.applyNext({
      canApply:async(n,d)=>n==="windows"&&d.asset.endsWith(".ttwin")&&await enabled()&&await windows.canApply(n,d),
      apply:windows.apply
    });
    if(result.blocked)return save("waiting for idle or full bundle");
    if(result.phase==="ready"&&result.plan.order[0]==="android"&&await enabled())await offer();
    return save(result.phase==="complete"?"current":result.phase,{failures:0,retryAt:0});
  }catch(e){
    // Keep service URLs, signed redirect tokens and local paths out of status.
    const failures=Math.min(6,(state.failures||0)+1);
    const needsPhone=e.code==="INVENTORY";
    await save(needsPhone?"waiting for paired phone":"retry pending",{failures:needsPhone?0:failures,retryAt:clock()+(needsPhone?0:Math.min(6*hour,600000*2**(failures-1)))});
    throw e;
  }
}

// A maintenance window concerns only the TurnTether phone host. An attached
// Desktop broker is never asked to disconnect. Hours use the PC's local clock.
export function windowRemaining(settings,now){
  if(settings===undefined)return 600000;
  if(settings===false)return 0;
  const {start,end}=settings??{};
  if(![start,end].every(x=>Number.isInteger(x)&&x>=0&&x<24)||start===end)return 0;
  const time=new Date(now),hour=time.getHours();
  if(start<end?hour<start||hour>=end:hour<start&&hour>=end)return 0;
  if(hour>=end)time.setDate(time.getDate()+1);
  time.setHours(end,0,0,0);
  return Math.max(0,Math.min(600000,time.getTime()-now));
}
export async function requestWindow({dir,c,settings,enabled,clock=Date.now}){
  const remaining=windowRemaining(settings,clock());
  if(!remaining||!await enabled())return false;
  const read=async n=>fs.readFile(path.join(dir,n),"utf8").catch(e=>{if(e.code==="ENOENT")return null;throw e;});
  if(await read("disable-watch")!==null)return false;
  const pid=Number(await read("host.lock"));
  if(!Number.isSafeInteger(pid)||pid<=0)return false;
  return (await c.withNext(async (next,sequence)=>{
    if(next.component!=="windows"||!next.descriptor.asset.endsWith(".ttwin")||!await enabled())return false;
    let desktop;
    try{desktop=await desktopPermit(dir,next.descriptor);}catch{return false;}
    const until=clock()+windowRemaining(settings,clock());
    await atomicJSON(path.join(dir,"maintenance.json"),{pid,sequence,until,desktop,sha256:next.descriptor.sha256});
    return true;
  }))===true;
}
