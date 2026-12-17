// SPDX-License-Identifier: AGPL-3.0-or-later
// Manual cold-start pilot. Never run from login, the normal host or the lab.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { broker } from "./broker.mjs";
import { channel } from "./channel.mjs";
import { listen } from "./links.mjs";
import { wire } from "./wire.mjs";

export function scope(args) {
  if (args.length !== 2 || args[0] !== "--test-thread" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(args[1]))
    throw Error("Specify --test-thread and one dedicated test conversation UUID");
  return args[1];
}
function installation() {
  const script = `
    $ErrorActionPreference='Stop'
    $user=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if($user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Use a non-elevated terminal'}
    if(Get-Process | Where-Object { $_.ProcessName -in @('ChatGPT','Codex') }){throw 'Desktop or Codex is running. Leave it alone.'}
    $p=Get-AppxPackage OpenAI.Codex
    if(!$p -or $p.Version -ne '26.1212.5555.0'){throw 'Unqualified Desktop version'}
    $p.InstallLocation
  `;
  return execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",script],
    {windowsHide:true,encoding:"utf8"}).trim();
}

async function start(threadId) {
  if(process.platform!=="win32" || !process.stdout.isTTY || !process.stdin.isTTY ||
      process.env.CODEX_APP_SERVER_WS_URL || process.env.CODEX_HOME)
    throw Error("Use a private Windows terminal with no runtime overrides");
  const base=installation();
  const app=path.join(base,"app","ChatGPT.exe");
  const exe=path.join(base,"app","resources","codex.exe");
  fs.accessSync(app);
  fs.accessSync(exe);
  const local=path.join(process.env.LOCALAPPDATA,"TurnTether","shared-pilot");
  fs.mkdirSync(local,{recursive:true});
  // A new pairing per launch. Existing phone keys never inherit Desktop privileges.
  const key=randomBytes(16).toString("hex");
  const token=randomBytes(32).toString("hex");
  const probe=createServer().listen(0,"127.0.0.1");
  await once(probe,"listening");
  const port=probe.address().port;
  const url="ws://127.0.0.1:"+port;
  probe.close();
  await once(probe,"close");
  const engine=spawn(exe,["app-server","--listen",url,"--ws-auth","capability-token",
    "--ws-token-sha256",createHash("sha256").update(token).digest("hex")],
    {cwd:local,windowsHide:true,detached:true,stdio:"ignore"});
  let gateway,transport,link,desktop,dead=false,cancelled=false;
  engine.on("error",()=>{dead=true;});
  engine.on("exit",()=>{dead=true;link?.close();link=null;});
  function disable(){
    cancelled=true;
    link?.close();
    link=null;
    console.log("Phone access disabled. Keep this terminal open until Desktop exits.");
  }
  process.on("SIGINT",disable);
  try {
    let ready=false;
    for(let i=0;i<60 && !dead;i++){
      try {
        const response=await fetch("http://127.0.0.1:"+port+"/readyz",
          {signal:AbortSignal.timeout(350),redirect:"error"});
        await response.body?.cancel();
        if(response.ok || response.status===401){ready=true;break;}
      } catch {}
      await delay(150);
    }
    if(!ready || dead)throw Error("Shared engine did not start");
    gateway=await broker({url,token,threadId,dir:local});
    transport=channel(gateway,await wire(key,1));
    link=await listen(8790,transport.inbound);
    if(dead || cancelled)throw Error("Shared startup cancelled");
    desktop=spawn(app,[],{cwd:path.dirname(app),stdio:"ignore",
      env:{...process.env,CODEX_APP_SERVER_WS_URL:gateway.url}});
    const exit=once(desktop,"exit");
    console.log("Experimental single-thread pilot. Pair only a trusted test phone.");
    console.log("Temporary pairing key",key);
    console.log("Start a turn in the selected test chat, then refresh on the phone.");
    await exit;
  } finally {
    process.off("SIGINT",disable);
    link?.close();
    await transport?.close();
    gateway?.close();
    if(!dead && engine.pid)engine.kill();
  }
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  await start(scope(process.argv.slice(2)));
