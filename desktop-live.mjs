// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs outside the phone host. Never attach to or terminate an existing Desktop.
import fs from "node:fs";
import path from "node:path";
import {spawn,execFileSync} from "node:child_process";
import {createHash,randomBytes} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:net";
import {setTimeout as delay} from "node:timers/promises";
import {publishDesktop} from "./live-link.mjs";
import {broker} from "./broker.mjs";

const dir=path.resolve("turntether-private");
const status=s=>fs.writeFileSync(path.join(dir,"desktop.status"),s);
const lock=path.join(dir,"desktop.lock");
function desktopOpen(){
  return execFileSync("tasklist.exe",["/FI","IMAGENAME eq ChatGPT.exe","/NH"],
    {windowsHide:true,encoding:"utf8"}).toLowerCase().includes("chatgpt.exe");
}
async function launch(){
  if(process.platform!=="win32"||process.env.CODEX_HOME||process.env.CODEX_APP_SERVER_WS_URL)
    throw Error("Unexpected environment");
  const base=execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",`
    $u=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if($u.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){exit 2}
    $p=Get-AppxPackage OpenAI.Codex
    if($p.Version -ne '26.1212.5555.0'){exit 3}
    $p.InstallLocation
  `],{windowsHide:true,encoding:"utf8"}).trim();
  const app=path.join(base,"app","ChatGPT.exe");
  const exe=path.join(base,"app","resources","codex.exe");
  const identity=fs.readFileSync(path.join(dir,"account"),"utf8");
  if(!/^[a-f0-9]{64}$/.test(identity)||desktopOpen())throw Error("Unavailable");
  const token=randomBytes(32).toString("hex");
  const probe=createServer().listen(0,"127.0.0.1");
  await once(probe,"listening");
  const url="ws://127.0.0.1:"+probe.address().port;
  probe.close();
  await once(probe,"close");
  const engine=spawn(exe,["app-server","--listen",url,"--ws-auth","capability-token",
    "--ws-token-sha256",createHash("sha256").update(token).digest("hex")],
    {cwd:dir,windowsHide:true,stdio:"ignore"});
  let dead=false, gateway, revoke, desktop;
  function offline(){
    dead=true;
    revoke?.();
    if(desktop)status("Engine stopped. Check Desktop before restarting.");
  }
  engine.once("error",offline);
  engine.once("exit",offline);
  try{
    let ready=false;
    for(let i=0;i<60&&!dead;i++){
      try{
        const r=await fetch(url.replace("ws:","http:")+"/readyz",
          {signal:AbortSignal.timeout(350),redirect:"error"});
        await r.body?.cancel();
        if(r.ok||r.status===401){ready=true;break;}
      }catch{}
      await delay(150);
    }
    if(!ready||dead||desktopOpen())throw Error("Startup failed");
    gateway=await broker({url,token,dir,identity});
    revoke=await publishDesktop(dir,gateway);
    if(dead)throw Error("Engine stopped");
    desktop=spawn(app,[],{cwd:path.dirname(app),stdio:"ignore",
      env:{...process.env,CODEX_APP_SERVER_WS_URL:gateway.url}});
    const exit=once(desktop,"exit");
    const monitor=setInterval(()=>{
      if(!dead&&gateway.connected()){
        clearInterval(monitor);
        status("Desktop Live connected");
      }
    },500);
    try{await exit;}finally{clearInterval(monitor);}
    // Wait for detached windows and confirmed turns before closing our engine.
    while(!dead&&(gateway.connected()||gateway.active().length))await delay(1000);
    status("Desktop closed");
  }finally{
    revoke?.();
    gateway?.close();
    if(!dead&&engine.pid)engine.kill();
  }
}
if(fs.existsSync(lock)){
  const pid=Number(fs.readFileSync(lock,"utf8"));
  try{process.kill(pid,0);process.exit(0);}
  catch(e){if(e.code!=="ESRCH")throw e;}
  fs.unlinkSync(lock);
}
fs.writeFileSync(lock,String(process.pid),{flag:"wx"});
try{
  // Only startup participates in the selector gate. The running engine,
  // Desktop process and broker never wait for or handle update operations.
  const gate=path.join(dir,"desktop-switch.lock");
  for(let n=0;n<60&&fs.existsSync(gate);n++)await delay(50);
  if(fs.existsSync(gate))throw Error("Windows installation switch pending");
  const pointer=path.join(dir,"host-selection.json");
  const selected=fs.existsSync(pointer)?JSON.parse(fs.readFileSync(pointer,"utf8")).active:null;
  let expected=process.cwd();
  if(selected){
    const root=path.join(dir,"host-"+selected);
    if(fs.existsSync(path.join(root,"desktop-live.mjs")))expected=root;
  }
  if(fs.realpathSync(expected)!==fs.realpathSync(import.meta.dirname))throw Error("Desktop selection changed");
  status("Starting Desktop Live");
  await launch();
}catch{
  status("Live unavailable. Check version, account and running Desktop.");
  process.exitCode=1;
}finally{fs.rmSync(lock,{force:true});}

