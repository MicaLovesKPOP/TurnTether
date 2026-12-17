// SPDX-License-Identifier: AGPL-3.0-or-later
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import os from "node:os";
import { wire } from "./wire.mjs";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "turntether-edge-"));
const link = await wire("1".repeat(32), 1);
let sequence = 0;
const test = `
window.Android={cache:data=>window.saved=data,load:()=>"",save:()=>{},publish:async(topic,packet,id)=>{
 const res=await fetch("/mock",{method:"POST",body:packet});
 if(res.status!==200)return window.deliveryFailed(id);
 window.sock.onmessage({data:JSON.stringify({event:"message",message:await res.text()})})
}};
window.WebSocket=class{constructor(){window.sock=this;this.readyState=1;setTimeout(()=>this.onmessage({data:JSON.stringify({event:"open"})}),10)}close(){}};
async function run(){
 const wait=async fn=>{for(let i=0;i<220;i++){if(fn())return;await new Promise(r=>setTimeout(r,25))}throw Error("timeout")};
 const button=async s=>{const b=()=>Array.from(document.querySelectorAll("button")).find(e=>e.textContent.startsWith(s));await wait(b);b().click()};
 const input=()=>document.querySelector("textarea");
 await wait(()=>document.querySelector("#key"));document.querySelector("#key").value="1".repeat(32);
 await button("Pair device");await button("Old chat");await wait(()=>document.querySelector("article"));
 if(document.querySelectorAll("article").length!==3||!document.querySelector("article b")?.textContent.includes("catalogue")||!document.querySelector("article h3")||document.querySelectorAll("td").length!==2)throw Error("broken transcript");
 if(!input()||!document.querySelector("select")||!document.querySelector(".title").parentNode.textContent.includes("test-model")||document.querySelector("svg"))throw Error("bad read view");
 const [model,thinking]=document.querySelectorAll("select");
 if(thinking.value!=="high")throw Error("saved level");
 model.value="second-model";model.onchange();
 if(thinking.value!=="low"||thinking.options.length!==2)throw Error("model change");
 const before=window.saved;
 input().value="offline draft";input().dispatchEvent(new Event("input"));
 await wait(()=>window.saved&&window.saved!==before);
 if(!(await fetch("/draft",{method:"POST",body:window.saved})).ok)throw Error("draft cache");
 if(!document.querySelector(".title").textContent.includes("Full title"))throw Error("title");
 window.sock.onclose();
 document.querySelector("main").scrollTop=180;
 await button("‹ Chats");if(document.querySelector("main").scrollTop!==0)throw Error("chat list offset");
 await button("Old chat");
 if(!document.querySelector("article b"))throw Error("lost cached chat");
 await button("Earlier");
 window.dispatchEvent(new Event("online"));
 await wait(()=>document.querySelector("article.progress"));
 if(!document.querySelector("article.final"))throw Error("phase");
 await button("‹ Chats");await button("+ New");input().value="test";await button("Send");
 await wait(()=>document.body.textContent.includes("Steer now"));
 input().value="next";await button("Queue next");await wait(()=>document.body.textContent.includes("Delivery unknown"));
 if(!input().disabled||document.body.scrollWidth>innerWidth)throw Error("bad send");
 await fetch("/passed")
}
run().catch(()=>fetch("/failed"))
`;
let resolve;
const done = new Promise((r) => (resolve = r));
const server = http.createServer(async (req, res) => {
  if (req.url === "/passed" || req.url === "/failed") {
    res.end();
    resolve(req.url === "/passed");
    return;
  }
  if (req.url === "/draft") {
    let payload = "";
    for await (const d of req) payload += d;
    const snapshot = await link.unpack(payload);
    return res
      .writeHead(
        snapshot.drafts.some(([id, t]) => id === "old" && t === "offline draft")
          ? 200
          : 400,
      )
      .end();
  }
  if (req.url === "/mock") {
    let body = "";
    for await (const d of req) body += d;
    const q = await link.open(body);
    let v;
    if (q.action === "list")
      v = {
        threads: Array.from({ length: 15 }, (_, i) => ({
          id: "old",
          title: "Old chat " + i,
        })),
      };
    else if (q.action === "older")
      v = {
        id: "old",
        older: true,
        revision: "older",
        messages: [
          ["progress", "Reading"],
          ["final", "Earlier answer"],
        ],
        more: null,
      };
    else if (q.action === "view")
      v = {
        id: "old",
        title: "Full title",
        canReply: true,
        model: "test-model",
        choices: ["test-model", "second-model"],
        effort: "high",
        levels: {
          "test-model": {
            supported: ["medium", "high", "persistent"],
            preferred: "medium",
          },
          "second-model": { supported: ["low", "medium"], preferred: "low" },
        },
        revision: "recent",
        more: { cursor: "next", offset: 0 },
        status: "completed",
        messages: [
          ["you", "hello"],
          ["codex", "**cata"],
          [
            "codex",
            "logue**\n### Verification\n| Check | Result |\n|---|---|\n| Audio | 45/45 |\n".padEnd(
              500,
              "x",
            ),
          ],
          ["codex", "<svg onload=alert(1)>"],
        ],
        pages: 1,
        offset: 0,
      };
    else if (q.action === "new")
      v = {
        id: "new1",
        turn: "one",
        write: true,
        status: "inProgress",
        messages: [["you", q.text]],
        offset: 0,
        pages: 1,
      };
    else return res.writeHead(500).end();
    return res.end(
      await link.seal({ request: q.request, sequence: ++sequence, ...v }),
    );
  }
  if (req.url === "/")
    return res
      .writeHead(200, { "Content-Type": "text/html" })
      .end(
        fs
          .readFileSync("index.html", "utf8")
          .replace("connect-src wss://ntfy.sh", "connect-src 'self'")
          .replace(
            "<script type=",
            '<script src="/test.js"></script><script type=',
          ),
      );
  if (req.url === "/test.js")
    return res.writeHead(200, { "Content-Type": "text/javascript" }).end(test);
  if (["/phone.mjs", "/wire.mjs"].includes(req.url))
    return res
      .writeHead(200, { "Content-Type": "text/javascript" })
      .end(fs.readFileSync(req.url.slice(1)));
  res.writeHead(404).end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const child = spawn(
  process.argv[2],
  [
    "--headless",
    "--disable-gpu",
    "--disable-background-networking",
    "--no-first-run",
    "--disable-extensions",
    "--proxy-server=http://127.0.0.1:1",
    "--user-data-dir=" + dir,
    "--window-size=360,720",
    "http://127.0.0.1:" + server.address().port,
  ],
  { windowsHide: true, stdio: "ignore" },
);
const timeout = setTimeout(() => resolve(false), 15000);
child.once("exit", () => resolve(false));
const pass = await done;
clearTimeout(timeout);
server.closeAllConnections();
server.close();
if (child.exitCode === null) {
  child.kill();
  await once(child, "exit");
}
fs.rmSync(dir, {
  recursive: true,
  force: true,
  maxRetries: 8,
  retryDelay: 200,
});
console.log(
  pass
    ? "PASS browser pairing, safe history, composer, queue ACK loss"
    : "FAILED browser test",
);
process.exitCode = pass ? 0 : 1;