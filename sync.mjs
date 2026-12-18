// SPDX-License-Identifier: AGPL-3.0-or-later
// Private watch extensions on the existing authenticated envelope. Old peers
// receive ordinary full views. A delta is scoped to one request and revision.
export const LEASE_MS=75000;
const forbidden=new Set(["__proto__","constructor","prototype","request","sequence","syncRevision","syncDelta"]);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function viewPayload(frame){
  const {request,sequence,syncRevision,syncDelta,...view}=frame;
  return view;
}
export function deltaBetween(prior,next,base){
  if(!prior||prior.id!==next.id||!Array.isArray(prior.messages)||!Array.isArray(next.messages))return null;
  const set={},remove=[];
  for(const key of Object.keys(prior))if(!Object.hasOwn(next,key)&&key!=="messages"&&!forbidden.has(key))remove.push(key);
  for(const [key,value] of Object.entries(next))if(key!=="messages"&&!forbidden.has(key)&&!equal(prior[key],value))set[key]=value;
  let prefix=0;
  while(prefix<prior.messages.length&&prefix<next.messages.length&&equal(prior.messages[prefix],next.messages[prefix]))prefix++;
  const delta={id:next.id,syncDelta:{base,revision:base+1,set,remove,prefix,tail:next.messages.slice(prefix)}};
  // Keep the existing wire maximum. Full views also act as revision checkpoints.
  return JSON.stringify(delta).length<JSON.stringify(next).length?delta:null;
}
export function applyDelta(prior,revision,frame){
  const d=frame.syncDelta;
  if(!prior||frame.id!==prior.id||!d||d.base!==revision||!Number.isSafeInteger(d.revision)||d.revision!==revision+1||
    !d.set||typeof d.set!=="object"||Array.isArray(d.set)||!Array.isArray(d.remove)||
    !Number.isInteger(d.prefix)||d.prefix<0||d.prefix>prior.messages.length||!Array.isArray(d.tail))throw Error("Missing sync base");
  for(const k of [...Object.keys(d.set),...d.remove])if(typeof k!=="string"||forbidden.has(k)||k==="id"||k==="messages")throw Error("Invalid sync field");
  const next={...prior,...d.set,messages:[...prior.messages.slice(0,d.prefix),...d.tail]};
  for(const k of d.remove)delete next[k];
  if(next.messages.length>1000)throw Error("Invalid sync size");
  return {view:next,revision:d.revision};
}
