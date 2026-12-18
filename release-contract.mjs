// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure planner. Input must come from an independently verified release manifest.
// This module never downloads or installs software.
const components=["android","windows","relay"];
const version=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
function validVersion(v){return typeof v==="string"&&version.test(v)&&v.split(".").every(x=>Number.isSafeInteger(Number(x)));}
function compare(a,b){
  if(!validVersion(a)||!validVersion(b))throw Error("Invalid component version");
  const x=a.split(".").map(Number),y=b.split(".").map(Number);
  for(let i=0;i<3;i++)if(x[i]!==y[i])return Math.sign(x[i]-y[i]);
  return 0;
}
function capabilities(c,name){
  if(!c||!validVersion(c.version)||!Number.isSafeInteger(c.build)||c.build<1||
      !Array.isArray(c.protocols)||!c.protocols.length||c.protocols.length>16||
      new Set(c.protocols).size!==c.protocols.length||
      c.protocols.some(p=>!Number.isSafeInteger(p)||p<1))throw Error("Invalid "+name+" descriptor");
  return c;
}
function common(set){
  return set[0].protocols.filter(p=>set.every(c=>c.protocols.includes(p)));
}
export function validateManifest(m){
  if(!m||m.schema!==1||!validVersion(m.productVersion)||
      !["stable","preview","nightly"].includes(m.channel)||
      !Number.isSafeInteger(m.releaseSequence)||m.releaseSequence<1||
      !m.components||Object.keys(m.components).sort().join()!=="android,relay,windows")throw Error("Invalid release manifest");
  for(const name of components){
    const c=capabilities(m.components[name],name);
    if(c.desktopProtocols!==undefined&&(name!=="windows"||!Array.isArray(c.desktopProtocols)||
      !c.desktopProtocols.length||c.desktopProtocols.length>16||new Set(c.desktopProtocols).size!==c.desktopProtocols.length||
      c.desktopProtocols.some(v=>!Number.isSafeInteger(v)||v<1)))throw Error("Invalid Desktop protocols");
    if(compare(c.version,m.productVersion)>0)throw Error("Component newer than product release");
    if(!/^[a-f0-9]{64}$/.test(c.sha256||"")||!Number.isSafeInteger(c.bytes)||c.bytes<1||
        !/^v\d+\.\d+\.\d+(?:-(?:preview|nightly)(?:\.\d+)?)?$/.test(c.tag||"")||
        !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(c.asset||"")||
        !/^[a-f0-9]{40}$/.test(c.sourceCommit||""))throw Error("Invalid release artifact");
  }
  if(!common(components.map(n=>m.components[n])).length)throw Error("Incompatible target components");
  return m;
}
export function planUpdate(installed, manifest, {channel="stable",lastReleaseSequence=0}={}){
  const m=validateManifest(manifest);
  if(!["stable","preview","nightly"].includes(channel)||
      !Number.isSafeInteger(lastReleaseSequence)||lastReleaseSequence<0)throw Error("Invalid local update policy");
  const rank={stable:0,preview:1,nightly:2};
  if(rank[m.channel]>rank[channel])throw Error("Release channel excluded");
  if(m.releaseSequence<lastReleaseSequence)throw Error("Older release manifest");
  if(!installed?.android||!installed?.windows)throw Error("Installed pair required");
  const names=components.filter(n=>installed[n]);
  const current=Object.fromEntries(names.map(n=>[n,capabilities(installed[n],n)]));
  const pending=names.filter(n=>{
    const from=current[n],to=m.components[n];
    const v=compare(to.version,from.version);
    if(v<0||to.build<from.build||(v>0&&to.build===from.build))throw Error("Component rollback or reused build: "+n);
    if(to.build===from.build && (v!==0||JSON.stringify([...to.protocols].sort())!==JSON.stringify([...from.protocols].sort())))throw Error("Conflicting build identity");
    return to.build>from.build;
  });
  const choices=[];
  function walk(state,left,order){
    if(!left.length){choices.push(order);return;}
    for(const n of left){
      const next={...state,[n]:m.components[n]};
      if(common(names.map(k=>next[k])).length)walk(next,left.filter(k=>k!==n),[...order,n]);
    }
  }
  // Prefer updating relay, then host, then Android when all intermediate states work.
  walk(current,["relay","windows","android"].filter(n=>pending.includes(n)),[]);
  if(!choices.length)return {status:"bridge-required",components:pending,order:[],productVersion:m.productVersion};
  return {status:pending.length?"ready":"current",components:pending,order:choices[0],productVersion:m.productVersion};
}
