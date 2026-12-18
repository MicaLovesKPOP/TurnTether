// SPDX-License-Identifier: AGPL-3.0-or-later
// Only supervise the phone process we start. Never restart Desktop or resend work.
import {spawn} from "node:child_process";
import {once} from "node:events";
import fs from "node:fs";
import path from "node:path";
import {setTimeout as delay} from "node:timers/promises";
const dir=path.resolve("turntether-private");
const file=name=>path.join(dir,name);
const lock=file("watch.lock");
if(fs.existsSync(lock)){
  const pid=Number(fs.readFileSync(lock,"utf8"));
  try{process.kill(pid,0);process.exit(0);}
  catch(e){if(e.code!=="ESRCH")throw e;}
  fs.unlinkSync(lock);
}
fs.writeFileSync(lock,String(process.pid),{flag:"wx"});
try{
  fs.writeFileSync(file("watch-runtime.json"),JSON.stringify({pid:process.pid,root:import.meta.dirname}));
  const key=fs.readFileSync(file("pair.key"));
  const stop=file("disable-watch");
  const status=s=>fs.writeFileSync(file("host.status"),s);
  for(let n=0;n<5;n++){
    if(fs.existsSync(stop)||!key.equals(fs.readFileSync(file("pair.key"))))break;
    const child=spawn(process.execPath,["host.mjs",process.argv[2],"--serve"],
      {windowsHide:true,env:{...process.env,TT_MANAGED_HOST:"1"},stdio:["ignore","pipe","ignore"]});
    status("Starting phone host");
    child.stdout.on("data",chunk=>{
      if(/listening|Private routes enabled/.test(chunk.toString()))status("Phone host connected");
    });
    const [code]=await once(child,"exit");
    if(fs.existsSync(stop)||code===0){status("Phone host stopped");break;}
    if(code===75){
      status("Applying a staged update");
      fs.unlinkSync(lock);
      try{
        const updater=spawn(process.execPath,["update-cli.mjs","maintain"],{windowsHide:true,stdio:"ignore"});
        await once(updater,"exit");
      }catch{status("Update deferred");}
      finally{
        if(fs.existsSync(lock))process.exit(0);
        fs.writeFileSync(lock,String(process.pid),{flag:"wx"});
      }
      n=-1;
      continue;
    }
    status("Phone host exited. Check sign-in and network.");
    if(n<4)await delay(2000*2**n);
  }
}finally{if(fs.existsSync(lock)&&fs.readFileSync(lock,"utf8")===String(process.pid))fs.unlinkSync(lock);}

