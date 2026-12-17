// SPDX-License-Identifier: AGPL-3.0-or-later
// Run the actual phone assets with an in-memory Android bridge on loopback.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

export async function phoneUI(root, port, secret, until) {
  const prefix = "/" + randomUUID() + "/";
  const script = `
    window.Android = {
      routes:()=>JSON.stringify({lan:"wss://fixture.invalid",ntfy:false}),
      load:()=>"${secret}",cached:()=>"",cache:()=>{}
    };
    const Socket = WebSocket;
    let active;
    window.WebSocket = class extends Socket {
      constructor(url) {
        if(url!=="wss://fixture.invalid/") throw Error("Unexpected route");
        super("ws://127.0.0.1:${port}/");
        active=this;
      }
    };
    const waitFor = async fn=>{
      for(let i=0;i<500;i++){
        const result=fn();
        if(result)return result;
        await new Promise(r=>setTimeout(r,40));
      }
      throw Error("Timed out");
    };
    const button = name => waitFor(()=>Array.from(document.querySelectorAll("footer button"))
      .find(b=>!b.disabled && b.textContent===name));
    async function run(){
      (await waitFor(()=>document.querySelector("main .row"))).click();
      const steer=await button("Steer now");
      document.querySelector("textarea").value="DesktopCorrection";
      steer.click();
      await waitFor(()=>document.querySelector("main").textContent.includes("DesktopCorrection"));
      const queue=await button("Queue next");
      document.querySelector("textarea").value="DesktopFollowup";
      queue.click();
      await waitFor(()=>document.querySelector("article.queued")?.textContent.includes("DesktopFollowup"));
      const ended=new Promise(r=>active.addEventListener("close",r,{once:true}));
      active.close();
      await ended;
      await fetch("done");
    }
    run().catch(()=>fetch("failed"));
  `;
  let status;
  const server = http.createServer((req,res)=>{
    if (!req.url.startsWith(prefix)) return res.writeHead(404).end();
    const name=req.url.slice(prefix.length);
    if (name==="done" || name==="failed") {
      status=name;
      return res.end();
    }
    res.setHeader("Cache-Control","no-store");
    if (!name) return res.writeHead(200,{"Content-Type":"text/html"}).end(
      fs.readFileSync("index.html","utf8")
        .replace("connect-src wss:", "connect-src 'self' ws://127.0.0.1:"+port)
        .replace('<script type=', '<script src="fixture.js"></script><script type='));
    res.setHeader("Content-Type","text/javascript");
    if(name==="fixture.js")return res.end(script);
    if(["phone.mjs","routes.mjs","wire.mjs"].includes(name))
      return res.end(fs.readFileSync(name));
    res.writeHead(404).end();
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  let child;
  try {
    const edge = path.join(process.env["ProgramFiles(x86)"],"Microsoft","Edge","Application","msedge.exe");
    child=spawn(edge,["--headless","--disable-gpu","--disable-background-networking",
      "--no-first-run","--disable-extensions","--proxy-server=http://127.0.0.1:1",
      "--user-data-dir="+path.join(root,"edge"),"--window-size=360,720",
      "http://127.0.0.1:"+server.address().port+prefix],{windowsHide:true,stdio:"ignore"});
    child.on("error",()=>{status="failed";});
    await until(()=>status,24000);
    if(status!=="done")throw Error("phone UI failed");
  } finally {
    if(child?.pid && child.exitCode===null){
      child.kill();
      await once(child,"exit");
    }
    server.closeAllConnections();
    server.close();
  }
}
