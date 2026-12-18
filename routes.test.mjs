// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { routes, privateSocket } from "./routes.mjs";
import { listen } from "./links.mjs";
import { wire } from "./wire.mjs";

test("legacy pairing, route order, exclusions and endpoint validation", () => {
  assert.deepEqual(routes(), [{label:"ntfy.sh"}]);
  const config = {vpn:"wss://two.test",lan:"wss://one.test",relay:"wss://three.test",ntfy:false};
  assert.deepEqual(routes(config).map(r=>r.label),["LAN","VPN","Private relay"]);
  assert.deepEqual(routes({...config,ntfy:true}).map(r=>r.label),["LAN","VPN","Private relay","ntfy.sh"]);
  assert.deepEqual(routes({...config,order:["relay","vpn","lan"]}).map(r=>r.label),["Private relay","VPN","LAN"]);
  assert.throws(()=>routes({...config,order:["vpn","lan","lan"]}));
  assert.throws(()=>routes({ntfy:false}));
  for (const lan of ["ws://insecure.test","wss://u:p@one.test","wss://one.test/?token=1","https://one.test","wss://ntfy.sh"])
    assert.throws(()=>routes({lan}));
});

test("wrong host and stale probes cannot activate a route", async () => {
  const phone = await wire("1".repeat(32),0), host = await wire("1".repeat(32),1);
  const socket = {send(){}};
  let active=0, failed=0;
  const stop = privateSocket(socket,phone,()=>active++,()=>active++,()=>failed++);
  await socket.onopen();
  await socket.onmessage({data:await host.seal({request:"old",pong:true})});
  await socket.onmessage({data:await host.seal({threads:[]})});
  await socket.onmessage({data:"bogus"});
  socket.onerror();
  socket.onclose();
  stop();
  assert.equal(active,0);
  assert.equal(failed,1);
});

for (const relayed of [false,true]) test(relayed ? "loopback relay" : "direct loopback", {timeout:5000}, async t=>{
  const phone = await wire("2".repeat(32),0), host = await wire("2".repeat(32),1);
  const token="a".repeat(64), actions=[];
  async function handle(packet,reply) {
    const {action,request}=await host.open(packet);
    actions.push(action);
    reply(await host.seal({request,...(action==="ping"?{pong:true}:{threads:[]})}));
  }
  const link=await listen(0,relayed?null:handle,token);
  t.after(()=>link.close());
  const url="ws://127.0.0.1:"+link.port;
  if (relayed) {
    const denied=new WebSocket(url+"/host");
    const [error]=await once(denied,"error");
    assert.match(error.message,/401/);
    const upstream=new WebSocket(url+"/host",{headers:{authorization:"Bearer "+token}});
    t.after(()=>upstream.terminate());
    await once(upstream,"open");
    upstream.on("message",m=>handle(m.toString(),body=>upstream.send(body)));
  }
  const socket = new WebSocket(url);
  t.after(()=>socket.terminate());
  const received = await new Promise((resolve,reject)=>{
    const stop=privateSocket(socket,phone,async()=>{
      socket.send(await phone.seal({action:"list",request:"read"}));
    },v=>{stop(); resolve(v);},()=>reject(Error("socket failed")));
    t.after(stop);
  });
  assert.deepEqual(received,{request:"read",threads:[]});
  assert.deepEqual(actions,["ping","list"]);
});

test("shared pilot requires a single explicit thread and local engine", async () => {
  const {scope}=await import("./shared-launch.mjs");
  const {broker}=await import("./broker.mjs");
  const id=crypto.randomUUID();
  assert.equal(scope(["--test-thread",id]),id);
  for(const args of [[],["--test-thread","*"],["--test-thread",id,id],["--all",id]])
    assert.throws(()=>scope(args));
  await assert.rejects(broker({url:"ws://example.invalid:8000",token:"f".repeat(64)}));
  await assert.rejects(broker({url:"ws://127.0.0.1:8000",token:""}));
});

// Exercise the actual encrypted dispatcher and loopback WebSocket together,
// rather than just the plaintext lease fixture. Time is virtual at the host.
test("encrypted private watch survives the old deadline and reconnects with a fresh snapshot", {timeout:10000}, async t=>{
  const {channel}=await import("./channel.mjs");
  const phone=await wire("3".repeat(32),0), host=await wire("3".repeat(32),1);
  let now=100000, revision=0, publicCalls=0;
  const view=()=>({id:"thread",status:"inProgress",messages:[["you","history ".repeat(120)],["codex","revision "+revision]],write:true});
  const dispatcher=channel({handle:async()=>view(),view:async()=>view()},host,{
    clock:()=>now,tickMs:1e8,fetcher:async()=>{publicCalls++;throw Error("Unexpected public publication");}
  });
  const link=await listen(0,dispatcher.inbound);
  t.after(async()=>{link.close();await dispatcher.close();});
  const connect=async()=>{
    const s=new WebSocket("ws://127.0.0.1:"+link.port);
    t.after(()=>s.terminate());
    await once(s,"open");
    return s;
  };
  const send=async(s,body)=>{
    const incoming=once(s,"message");
    s.send(await phone.seal(body));
    return phone.open((await incoming)[0].toString());
  };
  let s=await connect();
  const first=await send(s,{action:"view",request:"watch",leaseVersion:1});
  assert.deepEqual(first.messages,view().messages);
  // One virtual session longer than the legacy five-minute window.
  for(let i=0;i<16;i++){
    now+=20000;
    const pong=await send(s,{action:"ping",request:"heartbeat-"+i,renew:"watch"});
    assert.equal(pong.renewed,true);
  }
  revision++;
  const deltaPromise=once(s,"message");
  await dispatcher.observe();
  const delta=await phone.open((await deltaPromise)[0].toString());
  const {applyDelta,viewPayload}=await import("./sync.mjs");
  assert.deepEqual(applyDelta(viewPayload(first),0,delta).view,view());
  s.terminate();
  s=await connect();
  const stale=await send(s,{action:"ping",request:"reconnect",renew:"watch"});
  assert.equal(stale.renewed,false);
  const fresh=await send(s,{action:"view",request:"fresh",leaseVersion:1});
  assert.deepEqual(fresh.messages,view().messages);
  assert.equal(fresh.syncDelta,undefined);
  assert.equal(publicCalls,0);
});
