// SPDX-License-Identifier: AGPL-3.0-or-later
import {WebSocket} from "ws";
import {createHash} from "node:crypto";

// Only probe the fresh loopback engine owned by this launch. Never start or
// resume a thread for compatibility testing. Keep all account data in memory.
export function checkEngine(url,token,identity,timeout=9000){
  if(!/^ws:\/\/127\.0\.0\.1:\d+$/.test(url)||!/^[a-f0-9]{64}$/.test(token))
    throw Error("Invalid engine endpoint");
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket(url,{headers:{Authorization:"Bearer "+token},
      handshakeTimeout:timeout,perMessageDeflate:false});
    const timer=setTimeout(()=>finish(false),timeout);
    let id=0,done=false;
    function finish(ok){
      if(done)return;
      done=true;
      clearTimeout(timer);
      ws.terminate();
      if(ok)resolve();else reject(Error("Engine compatibility or account check failed"));
    }
    function call(method,params){ws.send(JSON.stringify({id:++id,method,params}));}
    ws.on("error",()=>finish(false));
    ws.on("close",()=>finish(false));
    ws.once("open",()=>call("initialize",{clientInfo:{name:"turntether",version:"0.6.3"},
      capabilities:{experimentalApi:true}}));
    ws.on("message",raw=>{
      if(done)return;
      try{
        const m=JSON.parse(raw);
        if(m.method && m.id==null)return;
        if(m.method||m.id!==id||m.error||!m.result)return finish(false);
        const r=m.result;
        if(id===1){
          if(typeof r.userAgent!=="string")return finish(false);
          ws.send(JSON.stringify({method:"initialized",params:{}}));
          call("account/read",{refreshToken:false});
        }else if(id===2){
          if(!r.userId||r.account?.type!=="chatgpt"||
            createHash("sha256").update(JSON.stringify([r.userId,r.account.workspaceName])).digest("hex")!==identity)
            return finish(false);
          call("thread/loaded/list",{limit:1});
        }else if(id===3){
          if(!Array.isArray(r.data))return finish(false);
          call("thread/list",{currentAccountOnly:true,limit:1});
        }else finish(Array.isArray(r.data)&&r.data.every(t=>typeof t.id==="string"));
      }catch{finish(false);}
    });
  });
}
