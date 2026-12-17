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
