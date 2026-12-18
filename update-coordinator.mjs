// SPDX-License-Identifier: AGPL-3.0-or-later
// Host-side transaction engine. Platform adapters must observe real installed
// builds, enforce idle/approval gates, and never retry an uncertain activation.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {planUpdate} from "./release-contract.mjs";
import {verifyManifest,verifyArtifact} from "./release-security.mjs";
import {downloadArtifact} from "./update-source.mjs";
const names=["android","windows","relay"];
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
async function atomic(file,data){
  const tmp=file+".tmp";
  const f=await fs.open(tmp,"w",0o600);
  try{await f.writeFile(data);await f.sync();}finally{await f.close();}
  await fs.rename(tmp,file);
}
async function readJSON(file){
  try{return JSON.parse(await fs.readFile(file,"utf8"));}
  catch(e){if(e.code==="ENOENT")return null;throw e;}
}
const sameBuild=(a,b)=>a&&b&&a.version===b.version&&a.build===b.build&&
  JSON.stringify([...a.protocols].sort())===JSON.stringify([...b.protocols].sort());
export async function coordinator(dir,{pinnedPublicKey,readInstalled,channel="stable",fetcher=fetch}){
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const journal=path.join(dir,"journal.json");
  const lock=path.join(dir,"update.lock");
  async function exclusive(fn){
    const l=await fs.open(lock,"wx",0o600);
    try{await l.writeFile(JSON.stringify({pid:process.pid,started:Date.now()}));await l.sync();return await fn();}
    finally{await l.close();await fs.unlink(lock);}
  }
  async function saved(){
    const state=await readJSON(journal);
    if(!state)return null;
    if(!Number.isSafeInteger(state.sequence)||state.sequence<1||! /^[a-f0-9]{64}$/.test(state.digest)||
      !["staging","ready","applying","complete","uncertain"].includes(state.phase)||
      (state.step&&!names.includes(state.step)))throw Error("Invalid update journal");
    return state;
  }
  const folder=s=>path.join(dir,s.sequence+"-"+s.digest);
  async function load(s){
    const root=folder(s),bytes=await fs.readFile(path.join(root,"manifest.json")),sig=await fs.readFile(path.join(root,"manifest.sig"));
    const m=verifyManifest(bytes,sig,pinnedPublicKey);
    if(digest(bytes)!==s.digest||m.releaseSequence!==s.sequence)throw Error("Update journal manifest mismatch");
    return m;
  }
  async function plan(m,s){
    return planUpdate(await readInstalled(),m,{channel,lastReleaseSequence:s?.sequence??0});
  }
  async function staged(s,m,n){
    const file=path.join(folder(s),n+"-"+m.components[n].asset);
    await verifyArtifact(file,m.components[n]);
    return file;
  }
  async function inspect(){
    let s=await saved();
    if(!s)return {phase:"none"};
    const m=await load(s);
    // Compare real observed build after interruption. Never repeat an installer.
    if(s.phase==="applying"){
      const actual=await readInstalled();
      s={...s,phase:sameBuild(actual[s.step],m.components[s.step])?"ready":"uncertain",step:null};
      await atomic(journal,JSON.stringify(s));
    }
    const p=await plan(m,s);
    if(p.status==="current"&&s.phase!=="complete"){
      s={...s,phase:"complete",step:null};await atomic(journal,JSON.stringify(s));
    }
    return {phase:s.phase,sequence:s.sequence,productVersion:m.productVersion,plan:p};
  }
  const withNext=callback=>exclusive(async()=>{
      const i=await inspect();if(i.phase!=="ready"||i.plan.status!=="ready")return i;
      const s=await saved(),m=await load(s);
      // Verify every pending artifact before allowing even the first activation.
      for(const n of i.plan.components)await staged(s,m,n);
      const component=i.plan.order[0],file=await staged(s,m,component);
      const next={component,file,descriptor:m.components[component]};
      return callback?callback(next,s.sequence):{...i,next};
  });
  async function finishStage(s,m,p){
      const root=folder(s);
      for(const n of p.order){
        try{await staged(s,m,n);}
        catch{await downloadArtifact(m.components[n],path.join(root,n+"-"+m.components[n].asset),{fetcher});}
      }
      s.phase=p.status==="current"?"complete":"ready";
      await atomic(journal,JSON.stringify(s));
      return {phase:s.phase,plan:p};
  }
  return {
    cleanup:(windows,now=Date.now())=>exclusive(async()=>{
      const s=await saved();
      const result={installations:0,downloads:0};
      if(!s||!["complete","ready","staging"].includes(s.phase))return result;
      await load(s);
      if(!(await fs.lstat(dir)).isDirectory())return result;
      result.installations=await windows.prune(now);
      for(const name of await fs.readdir(dir)){
        const match=/^([1-9]\d*)-([a-f0-9]{64})$/.exec(name);
        if(!match)continue;
        const sequence=Number(match[1]),current=sequence===s.sequence;
        if(!Number.isSafeInteger(sequence)||sequence>s.sequence||
          (current&&(match[2]!==s.digest||s.phase!=="complete")))continue;
        const root=path.join(dir,name);
        try{
          const info=await fs.lstat(root);
          if(!info.isDirectory()||now-info.mtimeMs<86400000)continue;
          if(current&&now-(await fs.stat(journal)).mtimeMs<86400000)continue;
          const entries=await fs.readdir(root,{withFileTypes:true});
          if(!entries.every(e=>e.isFile()))continue;
          const m=await load({sequence,digest:match[2]});
          const allowed=new Set(["manifest.json","manifest.sig"]);
          for(const n of names){
            const base=n+"-"+m.components[n].asset;
            allowed.add(base);allowed.add(base+".part");
          }
          if(entries.some(e=>!allowed.has(e.name)))continue;
          for(const e of entries){
            if(e.name==="manifest.json"||e.name==="manifest.sig")continue;
            const file=path.join(root,e.name),stat=await fs.lstat(file);
            if(!stat.isFile()||stat.nlink!==1||now-stat.mtimeMs<86400000)continue;
            await fs.unlink(file);result.downloads++;
          }
          if(!current&&(await fs.readdir(root)).length===2){
            for(const n of ["manifest.json","manifest.sig"])await fs.unlink(path.join(root,n));
            await fs.rmdir(root);
          }
        }catch{/* Never broaden cleanup after an unreadable or unfamiliar entry. */}
      }
      return result;
    }),
    resume:()=>exclusive(async()=>{
      const s=await saved();
      if(s?.phase!=="staging")return inspect();
      const m=await load(s),p=await plan(m,s);
      if(p.status==="bridge-required")throw Error("Compatibility bridge required");
      return finishStage(s,m,p);
    }),
    status:()=>exclusive(inspect),
    stage:(bytes,signature)=>exclusive(async()=>{
      const m=verifyManifest(bytes,signature,pinnedPublicKey),old=await saved(),hash=digest(bytes);
      if(old&&(m.releaseSequence<old.sequence||(m.releaseSequence===old.sequence&&hash!==old.digest)))throw Error("Stale or conflicting release");
      if(old&&["applying","uncertain"].includes(old.phase))throw Error("Resolve the interrupted installation first");
      if(old&&old.phase!=="complete"&&m.releaseSequence!==old.sequence)throw Error("Finish the staged release first");
      const p=await plan(m,old);
      if(p.status==="bridge-required")throw Error("Compatibility bridge required");
      const s={sequence:m.releaseSequence,digest:hash,phase:"staging",step:null};
      const root=folder(s);await fs.mkdir(root,{recursive:true,mode:0o700});
      await atomic(path.join(root,"manifest.json"),bytes);
      await atomic(path.join(root,"manifest.sig"),signature);
      await atomic(journal,JSON.stringify(s));
      return finishStage(s,m,p);
    }),
    next:()=>withNext(),
    withNext,
    rollback:fn=>exclusive(async()=>{
      const s=await saved();if(!s)throw Error("No update journal");
      await load(s);
      await atomic(journal,JSON.stringify({...s,phase:"uncertain",step:null}));
      await fn();return inspect();
    }),
    applyNext:adapter=>exclusive(async()=>{
      const i=await inspect();
      if(i.phase!=="ready"||i.plan.status!=="ready")return i;
      const s=await saved(),m=await load(s),component=i.plan.order[0];
      if(!adapter||typeof adapter.canApply!=="function"||typeof adapter.apply!=="function")throw Error("No qualified installer");
      if(!(await adapter.canApply(component,m.components[component])))return {...i,blocked:"Installer not ready or approval required"};
      for(const n of i.plan.components)await staged(s,m,n);
      const file=await staged(s,m,component);
      await atomic(journal,JSON.stringify({...s,phase:"applying",step:component}));
      // A failure leaves applying in the durable journal, even if the caller dies.
      await adapter.apply(component,file,m.components[component]);
      return inspect();
    }),
    // Explicit operator acknowledgement after examining the real installed versions.
    // Does not activate or download anything.
    acknowledge:()=>exclusive(async()=>{
      const i=await inspect();
      if(i.phase!=="uncertain")return i;
      const s=await saved();
      if(i.plan.status!=="ready")throw Error("Cannot safely continue");
      const m=await load(s);
      for(const n of i.plan.components){
        try{await staged(s,m,n);}
        catch{
          await atomic(journal,JSON.stringify({...s,phase:"staging"}));
          return inspect();
        }
      }
      await atomic(journal,JSON.stringify({...s,phase:"ready"}));
      return inspect();
    })
  };
}
