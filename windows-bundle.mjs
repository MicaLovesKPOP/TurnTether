// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
const required=("host-runtime runtime wire host-quota quota channel companion sync live-link links update-peer host-watch desktop-live broker suggestions shared delivery recovery windows-update windows-bundle update-action update-cli update-coordinator update-source release-security release-contract automatic windows-entry").split(" ").map(n=>n+".mjs")
  .concat(["start-phone.cmd","stop-phone.cmd","start-desktop.ps1","login-shortcut.ps1","schedule-updates.ps1","LICENSE","package.json","package-lock.json"]);
const magic="TTWIN2\n";
const max=256*1024*1024;
function validate(names){
  if(names.length>512||new Set(names.map(x=>x.toLowerCase())).size!==names.length)throw Error("Duplicate or excessive Windows files");
  for(const name of names){
    if(!required.includes(name)&&!["node.exe","node-license.txt"].includes(name)&&
      !/^node_modules\/ws\/(?:lib\/)?[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(name))throw Error("Unexpected Windows file");
  }
  for(const name of [...required,"node.exe","node-license.txt","node_modules/ws/package.json","node_modules/ws/LICENSE","node_modules/ws/index.js"])
    if(!names.includes(name))throw Error("Missing Windows file "+name);
}
async function regular(file){
  if(!(await fs.lstat(file)).isFile())throw Error("Regular files required");
  return fs.readFile(file);
}
export async function packWindows(root,runtime,license){
  const files=new Map();
  for(const name of required)files.set(name,await regular(path.join(root,name)));
  files.set("node.exe",await regular(runtime));
  files.set("node-license.txt",await regular(license));
  const ws=path.join(root,"node_modules","ws");
  for(const dir of [path.join(root,"node_modules"),ws,path.join(ws,"lib")])
    if(!(await fs.lstat(dir)).isDirectory())throw Error("Dependency links rejected");
  for(const folder of ["","lib/"]){
    for(const n of (await fs.readdir(path.join(ws,folder))).sort()){
      if(!folder&&n==="lib")continue;
      files.set("node_modules/ws/"+folder+n,await regular(path.join(ws,folder,n)));
    }
  }
  validate([...files.keys()]);
  const lock=JSON.parse(files.get("package-lock.json")).packages["node_modules/ws"];
  if(!lock?.integrity||lock.version!==JSON.parse(files.get("node_modules/ws/package.json")).version)throw Error("Dependency version mismatch");
  const header=Buffer.from(magic+JSON.stringify([...files].map(([n,b])=>[n,b.length]))+"\n");
  const bytes=Buffer.concat([header,...files.values()]);
  if(bytes.length>max)throw Error("Windows bundle too large");
  return bytes;
}
export function splitBundle(bytes){
  if(bytes.length>max||bytes.subarray(0,magic.length).toString()!==magic)throw Error("Invalid Windows format");
  const end=bytes.indexOf(10,magic.length);
  if(end<0||end>65536)throw Error("Invalid Windows index");
  const rows=JSON.parse(bytes.subarray(magic.length,end));
  validate(rows.map(r=>r[0]));
  let offset=end+1;
  const files=new Map();
  for(const [name,size] of rows){
    if(!Number.isSafeInteger(size)||size<=0||offset+size>bytes.length)throw Error("Invalid Windows size");
    files.set(name,bytes.subarray(offset,offset+size));offset+=size;
  }
  if(offset!==bytes.length)throw Error("Unexpected Windows bytes");
  return files;
}
export async function unpackWindows(bytes,root){
  for(const [name,body] of splitBundle(bytes)){
    const file=path.join(root,name);
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.writeFile(file,body,{flag:"wx",mode:name==="node.exe"?0o700:0o600});
  }
}
export async function verifyWindows(root,d){
  const bytes=await packWindows(root,path.join(root,"node.exe"),path.join(root,"node-license.txt"));
  if(bytes.length!==d.bytes||createHash("sha256").update(bytes).digest("hex")!==d.sha256)throw Error("Windows installation integrity failure");
  const allowed=new Set([...splitBundle(bytes).keys(),"manifest.json","manifest.sig"]);
  for(const entry of await fs.readdir(root,{recursive:true,withFileTypes:true})){
    const name=path.relative(root,path.join(entry.parentPath,entry.name)).split(path.sep).join("/");
    if(entry.isDirectory()? !["node_modules","node_modules/ws","node_modules/ws/lib"].includes(name):!entry.isFile()||!allowed.has(name))throw Error("Unmanaged Windows file");
  }
}
export async function checkWindows(root){
  if(process.platform!=="win32")throw Error("Windows required for activation");
  const exe=path.join(root,"node.exe");
  const run=args=>execFileSync(exe,args,{cwd:root,windowsHide:true,timeout:30000,encoding:"utf8"});
  if(Number(run(["-p","process.versions.node.split('.')[0]"]).trim())<24)throw Error("Unsupported Node");
  for(const name of required.filter(n=>n.endsWith(".mjs")))run(["--check",name]);
  run(["--input-type=module","-e","await import('./links.mjs');await import('./broker.mjs');await import('./automatic.mjs')"]);
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  const [out,runtime,license]=process.argv.slice(2);
  if(!license)throw Error("Usage: node windows-bundle.mjs OUTPUT NODE.EXE NODE-LICENSE");
  await fs.writeFile(out,await packWindows(import.meta.dirname,runtime,license),{flag:"wx"});
}
