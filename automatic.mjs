// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs/promises";
import path from "node:path";
import {atomicJSON} from "./windows-update.mjs";
const hour=3600000;
export async function automatic({dir,c,windows,discover,offer,enabled,clock=Date.now}){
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
    if(next!=="windows"||!await windows.canApply(next))return save("waiting for idle");
    const result=await c.applyNext({
      canApply:async(n,d)=>n==="windows"&&d.asset.endsWith(".ttwin")&&await enabled()&&await windows.canApply(n),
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
