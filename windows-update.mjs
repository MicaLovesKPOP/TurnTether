// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs/promises";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {promisify} from "node:util";
import {execFile,execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {desktopStamp,desktopPermit,sameDesktop} from "./live-link.mjs";
import {verifyManifest} from "./release-security.mjs";
import {verifyWindows,unpackWindows,checkWindows} from "./windows-bundle.mjs";
const modules=["host-runtime","runtime","wire","host-quota","quota","channel","companion","sync","live-link","links","update-peer"];
const baseline={version:"0.6.3",build:1,protocols:[1]};
const hash=b=>createHash("sha256").update(b).digest("hex");
async function optional(file){
  try{return await fs.readFile(file,"utf8");}catch(e){if(e.code==="ENOENT")return null;throw e;}
}
export async function packHost(root){
  const files={};
  for(const name of modules)files[name]=await fs.readFile(path.join(root,name+".mjs"),"utf8");
  return Buffer.from(JSON.stringify({format:1,files}));
}
export async function atomicJSON(file,value){
  const tmp=file+"."+randomUUID();
  const fd=await fs.open(tmp,"wx",0o600);
  try{await fd.writeFile(JSON.stringify(value));await fd.sync();}finally{await fd.close();}
  await fs.rename(tmp,file);
}
export function windowsHost(dir,key){
  const pointer=path.join(dir,"host-selection.json");
  const selections=async()=>JSON.parse((await optional(pointer))??'{"active":null,"previous":null}');
  async function resolve(ref){
    if(ref===null)return {identity:baseline,entry:new URL("./host-runtime.mjs",import.meta.url)};
    if(!/^[a-f0-9-]{36}$/.test(ref))throw Error("Invalid host selector");
    const root=path.join(dir,"host-"+ref);
    const m=verifyManifest(await fs.readFile(path.join(root,"manifest.json")),await fs.readFile(path.join(root,"manifest.sig")),key);
    const d=m.components.windows;
    if(d.asset.endsWith(".ttwin")){
      await verifyWindows(root,d);
      return {identity:d,root,entry:pathToFileURL(path.join(root,"host-runtime.mjs"))};
    }
    const bytes=await packHost(root);
    if(bytes.length!==d.bytes||hash(bytes)!==d.sha256)throw Error("Installed host integrity failure");
    return {identity:d,entry:pathToFileURL(path.join(root,"host-runtime.mjs"))};
  }
  let approved;
  async function idle(){
    for(const n of ["host","watch"]){
      if(await optional(path.join(dir,n+".lock"))!==null)return false;
    }
    return true;
  }
  async function select(active,previous,expected){
    const target=await resolve(active);
    if(!await idle())throw Error("Host or supervisor started");
    if(expected){
      // Exercise the verified candidate client and its own runtime before
      // changing the selector. No broker key or turn data on the command line.
      if(!target.root)throw Error("Attached Desktop requires a full installation");
      await promisify(execFile)(path.join(target.root,"node.exe"),["--input-type=module","-e",`
        import {desktopClient} from "./live-link.mjs";
        const r=await desktopClient(process.argv[1])({action:"maintenanceStatus"});
        if(r?.connected!==true||r.session!==process.argv[2]||r.protocol!==Number(process.argv[3]))process.exitCode=1;
      `,dir,expected.session,String(expected.protocol)],{cwd:target.root,windowsHide:true,timeout:10000});
    }
    // Reserve the same exclusive lock as host startup during the switch.
    const lock=path.join(dir,"host.lock");
    const handle=await fs.open(lock,"wx",0o600);
    try{
      await handle.writeFile(String(process.pid));
      // Block a new broker launch only during the final selector transaction.
      const gate=path.join(dir,"desktop-switch.lock");
      const barrier=await fs.open(gate,"wx",0o600);
      try{
        await barrier.writeFile(String(process.pid));
        const live=await desktopPermit(dir,target.identity);
        if(!sameDesktop(expected,live)||await optional(path.join(dir,"watch.lock"))!==null)
          throw Error("Supervisor or Desktop attachment changed");
        await atomicJSON(pointer,{active,previous});
      }finally{await barrier.close();await fs.unlink(gate);}
    }finally{await handle.close();await fs.unlink(lock);}
  }
  return {
    async prune(now){
      const s=await selections();
      const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
      if(!s.active||!id.test(s.active)||(s.previous!==null&&!id.test(s.previous)))return 0;
      const candidates=(await fs.readdir(dir)).filter(n=>n.startsWith("host-")&&id.test(n.slice(5))&&
        n!=="host-"+s.active&&n!=="host-"+s.previous);
      if(!candidates.length)return 0;
      // Preserve the currently executing supervisor across multiple rotations.
      const watch=await optional(path.join(dir,"watch.lock"));
      const live=watch===null?null:JSON.parse(await optional(path.join(dir,"watch-runtime.json")));
      if(watch!==null&&(!live||String(live.pid)!==watch))return 0;
      let desktop;
      try{desktop=desktopStamp(dir);}catch{return 0;}
      await resolve(s.active);
      if(s.previous)await resolve(s.previous);
      let removed=0;
      for(const name of candidates){
        const root=path.join(dir,name);
        if((desktop&&path.relative(root,desktop.root)==="")||root===live?.root||root===import.meta.dirname||root===path.dirname(process.execPath))continue;
        try{
          const info=await fs.lstat(root);
          if(!info.isDirectory()||now-info.mtimeMs<7*86400000)continue;
          const files=[],dirs=[];
          async function scan(folder){
            for(const e of await fs.readdir(folder,{withFileTypes:true})){
              const file=path.join(folder,e.name);
              if(e.isDirectory()){
                if(!["node_modules","node_modules/ws","node_modules/ws/lib"].includes(path.relative(root,file).split(path.sep).join("/")))throw Error("Unknown directory");
                await scan(file);dirs.push(file);
              }else if(e.isFile()&&(await fs.lstat(file)).nlink===1)files.push(file);
              else throw Error("Unexpected link");
            }
          }
          await scan(root);
          const checked=await resolve(name.slice(5));
          if(!checked.root&&(dirs.length||files.length!==modules.length+2))continue;
          const current=await selections();
          if(!sameDesktop(desktop,desktopStamp(dir)))break;
          if(current.active!==s.active||current.previous!==s.previous)break;
          // Only unlink verified entries. Never recursively erase a directory.
          const exe=path.join(root,"node.exe");
          if(checked.root)await fs.unlink(exe);
          for(const file of files)if(file!==exe)await fs.unlink(file);
          for(const folder of dirs)await fs.rmdir(folder);
          await fs.rmdir(root);removed++;
        }catch{/* Unknown files, in-use executables and failed verification stay put. */}
      }
      return removed;
    },
    active:async()=>resolve((await selections()).active),
    canApply:async (n,d,requested)=>{
      approved=undefined;
      if(n!=="windows"||!await idle())return false;
      if(!d)return true; // preliminary phone-host availability check only
      try{
        const live=await desktopPermit(dir,d);
        if(requested!==undefined&&!sameDesktop(requested,live))return false;
        approved={live,hash:d.sha256};
        return true;
      }catch{return false;}
    },
    async apply(n,file,d){
      if(n!=="windows"||!await idle())throw Error("Windows activation blocked");
      const permit=approved;approved=undefined;
      const live=await desktopPermit(dir,d);
      if(permit&&(permit.hash!==d.sha256||!sameDesktop(permit.live,live)))throw Error("Desktop session changed");
      const source=path.dirname(file);
      const full=d.asset.endsWith(".ttwin");
      if(!full&&(await selections()).active&&(await resolve((await selections()).active)).root)throw Error("Host-only replacement would remove managed components");
      const bytes=await fs.readFile(file);
      if(bytes.length!==d.bytes||bytes.length>(full?256:8)*1024*1024||hash(bytes)!==d.sha256)throw Error("Invalid host bundle");
      const data=full?null:JSON.parse(bytes);
      if(!full&&(data.format!==1||!data.files||Object.keys(data.files).length!==modules.length))throw Error("Unsupported host bundle");
      const ref=randomUUID(),root=path.join(dir,"host-"+ref);
      await fs.mkdir(root,{mode:0o700});
      try{
        if(full)await unpackWindows(bytes,root);
        else for(const name of modules){
          const body=data.files[name];
          if(typeof body!=="string")throw Error("Missing host module");
          const target=path.join(root,name+".mjs");
          await fs.writeFile(target,body,{flag:"wx",mode:0o600});
          execFileSync(process.execPath,["--check",target],{windowsHide:true,timeout:10000});
        }
        for(const name of ["manifest.json","manifest.sig"])await fs.copyFile(path.join(source,name),path.join(root,name));
        const candidate=await resolve(ref);
        if(candidate.identity.sha256!==d.sha256||candidate.identity.build!==d.build)throw Error("Unexpected Windows identity");
        if(full)await checkWindows(root);
        await select(ref,(await selections()).active,live);
      }catch(e){
        // A filesystem error during lock release may follow a committed switch.
        // Leave the directory intact unless the selector proves it is unused.
        const current=await selections().catch(()=>null);
        if(current&&current.active!==ref&&current.previous!==ref)await fs.rm(root,{recursive:true,force:true});
        throw e;
      }
    },
    async rollback(){
      const s=await selections();
      if(!s.active)throw Error("No earlier host");
      await select(s.previous,null,await desktopPermit(dir,(await resolve(s.previous)).identity));
    },
    async previous(){const s=await selections();if(!s.active)throw Error("No earlier host");return (await resolve(s.previous)).identity;}
  };
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  if(process.argv[2]!=="pack"||!process.argv[3])throw Error("Use pack OUTPUT");
  await fs.writeFile(process.argv[3],await packHost(import.meta.dirname),{flag:"wx"});
}
