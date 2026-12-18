// SPDX-License-Identifier: AGPL-3.0-or-later
// Offline manifest signing and host-side verification primitives. Callers must
// pin the release public key independently of GitHub metadata.
import {createPrivateKey,createPublicKey,sign,verify,createHash,timingSafeEqual} from "node:crypto";
import {createReadStream} from "node:fs";
import {validateManifest} from "./release-contract.mjs";
const MAX_MANIFEST=65536;
function parse(bytes){
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>MAX_MANIFEST)throw Error("Invalid manifest size");
  return validateManifest(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));
}
export function signManifest(bytes,privateKey){
  parse(bytes);
  const key=createPrivateKey(privateKey);
  if(key.asymmetricKeyType!=="ed25519")throw Error("Expected Ed25519 release key");
  return sign(null,bytes,key);
}
export function verifyManifest(bytes,signature,pinnedPublicKey){
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>MAX_MANIFEST ||
     !(signature instanceof Uint8Array)||signature.length!==64)throw Error("Invalid signed manifest");
  const key=createPublicKey(pinnedPublicKey);
  if(key.asymmetricKeyType!=="ed25519"||!verify(null,bytes,key,signature))throw Error("Release signature invalid");
  return parse(bytes);
}
// This checks bytes only; Android must independently validate the APK signer.
// Reverify staged artifacts immediately before applying an update.
export async function verifyArtifact(file,descriptor){
  if(!Number.isSafeInteger(descriptor?.bytes)||descriptor.bytes<1||
     !/^[a-f0-9]{64}$/.test(descriptor.sha256||""))throw Error("Invalid artifact descriptor");
  const hash=createHash("sha256");
  let length=0;
  for await (const chunk of createReadStream(file)){
    length+=chunk.length;
    if(length>descriptor.bytes)throw Error("Artifact length mismatch");
    hash.update(chunk);
  }
  if(length!==descriptor.bytes||!timingSafeEqual(hash.digest(),Buffer.from(descriptor.sha256,"hex")))throw Error("Artifact integrity mismatch");
  return true;
}
