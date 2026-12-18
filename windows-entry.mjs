// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {windowsHost} from "./windows-update.mjs";
const [target,...args]=process.argv.slice(2);
const names={phone:"start-phone.cmd",stop:"stop-phone.cmd",desktop:"start-desktop.ps1",login:"login-shortcut.ps1",schedule:"schedule-updates.ps1",update:"update-action.mjs",host:"host-runtime.mjs"};
if(!Object.hasOwn(names,target))throw Error("Unknown entry point");
const dir=path.resolve("turntether-private");
let key;
try{key=await fs.readFile(path.join(dir,"release-public.pem"),"utf8");}catch(e){if(e.code!=="ENOENT")throw e;}
const emergency=(target==="update"&&args[0]==="rollback-windows")||(target==="schedule"&&args[0]==="Disable");
let selected;
try{if(!emergency)selected=await windowsHost(dir,key).active();}
catch(e){if(target!=="stop")throw e;}
const root=selected?.root??import.meta.dirname;
const node=selected?.root?path.join(root,"node.exe"):process.execPath;
const file=path.join(root,names[target]);
let command=node,argv=[file,...args];
if(target==="host"&&!selected?.root){
  await import("./host.mjs");
}else{
  const env={...process.env,TT_NODE:node,TT_ROOT:root};
  if(file.endsWith(".cmd")){
    command=path.join(process.env.SystemRoot,"System32","cmd.exe");
    argv=["/d","/v:off","/s","/c",'""%TT_ROOT%\\'+names[target]+'""'];
  }else if(file.endsWith(".ps1")){
    command=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
    argv=["-NoProfile","-File",file,...args];
  }
  const child=spawnSync(command,argv,{env,stdio:"inherit",windowsVerbatimArguments:file.endsWith(".cmd")});
  if(child.error)throw child.error;
  process.exitCode=child.status??1;
}
