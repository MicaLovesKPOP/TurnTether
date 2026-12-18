// SPDX-License-Identifier: AGPL-3.0-or-later
// Private routes carry only wire.mjs ciphertext. TLS terminates at the owner's proxy.
import { once } from "node:events";
import { timingSafeEqual } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";

function send(socket, packet) {
  if (socket.readyState !== 1 || socket.bufferedAmount > 64000)
    throw Error("Link unavailable");
  socket.send(packet);
}
function responder(peer) {
  const reply = body => send(peer, body);
  reply.closed = () => peer.readyState !== 1;
  reply.link = peer;
  return reply;
}
function packets(socket, receive) {
  socket.on("error", () => socket.terminate());
  let budget = 32;
  const timer = setInterval(() => { budget = 32; }, 5000);
  socket.once("close", () => clearInterval(timer));
  socket.on("message", (data, binary) => {
    if (binary || --budget < 0 || !/^[a-zA-Z0-9+/=]{40,4000}$/.test(data.toString()))
      return socket.terminate();
    try { receive(data.toString()); } catch { socket.terminate(); }
  });
}
function credential(token) {
  if (!/^[a-f0-9]{64}$/.test(token || "")) throw Error("Use a separate random relay token");
  return "Bearer " + token;
}

export async function listen(port, receive, token) {
  const auth = receive ? null : credential(token);
  const server = new WebSocketServer({
    host:"127.0.0.1", port, maxPayload:4000, perMessageDeflate:false,
    verifyClient({req}) {
      if (server.clients.size >= 12) return false;
      if (req.url === "/") return true;
      if (!auth || req.url !== "/host") return false;
      const supplied = Buffer.from(req.headers.authorization || "");
      return supplied.length === auth.length && timingSafeEqual(supplied,Buffer.from(auth));
    }
  });
  let host, phone;
  server.on("connection", (peer, req) => {
    if (receive) {
      packets(peer, packet => receive(packet, responder(peer)));
      return;
    }
    // Single-pair relay. Refuse extra phones rather than broadcasting replies.
    const upstream = req.url === "/host";
    if (upstream) {
      host?.terminate();
      phone?.terminate();
      host = peer;
    } else {
      if (host?.readyState !== 1 || phone?.readyState === 1) return peer.terminate();
      phone = peer;
      // Do not let an idle browser occupy the phone slot indefinitely.
      let expires;
      const renew = () => {
        clearTimeout(expires);
        expires = setTimeout(() => peer.terminate(), 55000);
      };
      renew();
      peer.on("message", renew);
      peer.on("close", () => clearTimeout(expires));
    }
    peer.on("close", () => {
      if (host === peer) { host = null; phone?.terminate(); }
      if (phone === peer) phone = null;
    });
    packets(peer, body => {
      if (upstream && host === peer && phone?.readyState === 1) send(phone,body);
      if (!upstream && phone === peer) send(host,body);
    });
  });
  await once(server, "listening");
  const timer = setInterval(() => {
    for (const peer of server.clients) {
      if (peer.awaiting) { peer.terminate(); continue; }
      peer.awaiting = true;
      peer.once("pong", () => { peer.awaiting = false; });
      peer.ping();
    }
  }, 25000);
  return { port:server.address().port, close() {
    clearInterval(timer);
    for (const peer of server.clients) peer.terminate();
    server.close();
  }};
}

export function relayClient(address, token, receive) {
  const url = new URL(address);
  if (url.protocol !== "wss:" || url.pathname !== "/" || url.username || url.password ||
      url.search || url.hash) throw Error("Expected wss://host[:port]");
  const headers = {authorization:credential(token)};
  let closed = false, timer, socket;
  function connect() {
    const peer = socket = new WebSocket(new URL("/host",url),{
      headers, maxPayload:4000, perMessageDeflate:false, handshakeTimeout:8000
    });
    const check = () => {
      clearTimeout(timer);
      timer = setTimeout(() => peer.terminate(), 60000);
    };
    peer.on("ping", check);
    peer.on("open", check);
    packets(peer, packet => receive(packet, responder(peer)));
    peer.on("close", () => {
      clearTimeout(timer);
      if (!closed) timer = setTimeout(connect,5000);
    });
  }
  connect();
  return { close() { closed = true; clearTimeout(timer); socket.terminate(); } };
}
