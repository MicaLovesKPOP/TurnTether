// SPDX-License-Identifier: AGPL-3.0-or-later
// One random 128-bit pairing secret. Topics and direction keys are independent.
const enc = new TextEncoder(),
  dec = new TextDecoder();
const hex = (data) =>
  Array.from(new Uint8Array(data), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
export async function wire(secret, side) {
  if (!/^[a-f0-9]{32}$/.test(secret)) throw Error("Invalid pairing key");
  const root = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    "HKDF",
    false,
    ["deriveBits"],
  );
  const derive = (label) =>
    crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: enc.encode("TurnTether-v1"),
        info: enc.encode(label),
      },
      root,
      256,
    );
  const keys = [],
    topics = [];
  for (const n of [0, 1]) {
    keys.push(
      await crypto.subtle.importKey(
        "raw",
        await derive("key" + n),
        "AES-GCM",
        false,
        ["encrypt", "decrypt"],
      ),
    );
    topics.push("tt1-" + hex(await derive("topic" + n)).slice(0, 40));
  }
  const transform = async (bytes, stream) =>
    new Uint8Array(
      await new Response(
        new Blob([bytes]).stream().pipeThrough(stream),
      ).arrayBuffer(),
    );
  const storage = await crypto.subtle.importKey(
    "raw",
    await derive("phone-cache-v1"),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  return {
    async pack(snapshot) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await transform(
        enc.encode(JSON.stringify(snapshot)),
        new CompressionStream("gzip"),
      );
      const encrypted = new Uint8Array(
        await crypto.subtle.encrypt({ name: "AES-GCM", iv }, storage, data),
      );
      let raw = String.fromCharCode(...iv);
      for (let i = 0; i < encrypted.length; i += 8192)
        raw += String.fromCharCode(...encrypted.subarray(i, i + 8192));
      return btoa(raw);
    },
    async unpack(value) {
      const raw = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
      const bytes = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: raw.slice(0, 12) },
        storage,
        raw.slice(12),
      );
      return JSON.parse(
        dec.decode(await transform(bytes, new DecompressionStream("gzip"))),
      );
    },
    send: topics[side],
    receive: topics[1 - side],
    async seal(body) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const bytes = await transform(
        enc.encode(JSON.stringify({ time: Date.now(), body })),
        new CompressionStream("gzip"),
      );
      if (bytes.length > 2930) throw Error("Payload too large");
      const packet = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        keys[side],
        bytes,
      );
      return btoa(String.fromCharCode(...iv, ...new Uint8Array(packet)));
    },
    async open(data) {
      if (typeof data !== "string" || data.length > 4000)
        throw Error("Bad envelope");
      const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const bytes = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: raw.slice(0, 12) },
        keys[1 - side],
        raw.slice(12),
      );
      const msg = JSON.parse(
        dec.decode(await transform(bytes, new DecompressionStream("gzip"))),
      );
      if (!Number.isFinite(msg.time) || Math.abs(Date.now() - msg.time) > 90000)
        throw Error("Expired");
      return msg.body;
    },
  };
}