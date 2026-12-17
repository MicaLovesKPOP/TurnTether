// SPDX-License-Identifier: AGPL-3.0-or-later
export function routes(config = {}) {
  const result = [];
  const fields = config.order ?? ["lan","vpn","relay"];
  if (!Array.isArray(fields) || [...fields].sort().join() !== "lan,relay,vpn" || fields.length !== 3)
    throw Error("Invalid route order");
  for (const field of fields) {
    const label = {lan:"LAN",vpn:"VPN",relay:"Private relay"}[field];
    const value = config[field]?.trim();
    if (!value) continue;
    const url = new URL(value);
    if (url.protocol !== "wss:" || url.username || url.password ||
        url.search || url.hash || url.pathname !== "/" || url.hostname === "ntfy.sh")
      throw Error("Use a private wss://host[:port] address");
    if (!result.some(r => r.url === url.href)) result.push({ label, url: url.href });
  }
  if (config.ntfy === true || !Object.keys(config).length) result.push({label:"ntfy.sh"});
  if (!result.length) throw Error("Select at least one route");
  return result;
}

// A fresh challenge proves the paired host is reachable over this socket.
// Only encrypted, read-only probes are generated here. Never buffer user sends.
export function privateSocket(socket, keys, ready, receive, failed, interval = 6000) {
  let challenge, timer, closed = false, verified = false;
  function stop() {
    closed = true;
    clearTimeout(timer);
  }
  function fail() {
    if (closed) return;
    stop();
    failed();
  }
  async function probe() {
    challenge = crypto.randomUUID();
    timer = setTimeout(fail, interval);
    try {
      const probe = await keys.seal({action:"ping",request:challenge});
      if (!closed) socket.send(probe);
    } catch { fail(); }
  }
  socket.onopen = () => { if (!closed) { clearTimeout(timer); probe(); } };
  socket.onclose = socket.onerror = fail;
  socket.onmessage = async ({data}) => {
    try {
      const response = await keys.open(data);
      if (closed) return;
      if (response.pong) {
        if (!challenge || response.request !== challenge) return;
        challenge = null;
        clearTimeout(timer);
        timer = setTimeout(probe, 20000);
        if (!verified) { verified = true; ready(); }
      } else if (verified) await receive(response);
    } catch { /* Unauthenticated frames never establish a connection. */ }
  };
  timer = setTimeout(fail, interval);
  return stop;
}
