// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs outside the phone host. Never attach to or terminate an existing Desktop.
import {checkEngine} from "./compat.mjs";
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
    if(!$p -or !$p.InstallLocation){exit 3}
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
    await checkEngine(url,token,identity);
    if(dead||desktopOpen())throw Error("Launch changed");
    gateway=await broker({url,token,dir,identity});
    revoke=await publishDesktop(dir,gateway);
    if(dead)throw Error("Engine stopped");
    desktop=spawn(app,[],{cwd:path.dirname(app),stdio:"ignore",
      env:{...process.env,CODEX_APP_SERVER_WS_URL:gateway.url}});
    const exit=once(desktop,"exit");
    let prior=null;
    const since=Date.now();
    const monitor=setInterval(()=>{
      if(dead)return;
      const state=gateway.connected()?"Desktop Live connected":
        prior||Date.now()-since>15000?"Desktop Live disconnected. Quit Desktop and run Desktop-Live.cmd when idle.":null;
      if(state!==prior){
        prior=state;
        try{status(state);}catch{/* A status file must never interrupt Desktop. */}
      }
    },500);
    try{
      await exit;
      while(!dead&&(gateway.connected()||gateway.active().length))await delay(1000);
    }finally{clearInterval(monitor);}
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
  status("Starting Desktop Live");
  await launch();
}catch{
  status("Live unavailable. Check engine compatibility, account and running Desktop.");
  process.exitCode=1;
}finally{fs.rmSync(lock,{force:true});}
