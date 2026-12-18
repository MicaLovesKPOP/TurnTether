// SPDX-License-Identifier: AGPL-3.0-or-later
export const DAY = 86400000;
export const PUBLIC_BUDGET = Object.freeze({host:140, phone:60});
export function retryDelay(value, now=Date.now()) {
  const fallback=3600000;
  if (typeof value !== "string" || !value.trim()) return fallback;
  const seconds=/^\d+$/.test(value.trim()) ? Number(value)*1000 : Date.parse(value)-now;
  return Number.isSafeInteger(seconds) && seconds>0 ? Math.max(1000,Math.min(seconds,DAY*7)) : fallback;
}
// Count attempts, not successes: an interrupted POST may already have counted.
// Store must read/write synchronously; failed persistence blocks public traffic.
export function quota({limit,reserve,read,write,clock=Date.now}) {
  if(!Number.isInteger(limit)||!Number.isInteger(reserve)||reserve<0||reserve>=limit)throw Error("Invalid quota");
  let blocked=false, state;
  try {
    const raw=read();
    state=raw===null ? {attempts:[],until:0,last:0} : JSON.parse(raw);
    if(!Array.isArray(state.attempts)||state.attempts.length>limit ||
       !state.attempts.every(t=>Number.isSafeInteger(t)&&t>=0) ||
       !Number.isSafeInteger(state.until)||state.until<0 ||
       !Number.isSafeInteger(state.last)||state.last<0)throw Error();
  } catch {blocked=true;state={attempts:[],until:0,last:0};}
  function now() {return Math.max(clock(),state.last);}
  function prune(t) {state.attempts=state.attempts.filter(x=>x>t-DAY);}
  function save() {
    try {if(write(JSON.stringify(state))===false)throw Error();return true;}
    catch {blocked=true;return false;}
  }
  function status() {
    const t=now();prune(t);
    return {used:state.attempts.length,limit,reserve,until:state.until,blocked,available:!blocked&&t>=state.until};
  }
  function canTake(critical=false) {
    const s=status();
    return s.available && s.used < limit-(critical?0:reserve);
  }
  return {
    status,canTake,
    take(critical=false) {
      if(!canTake(critical))return false;
      const t=now();state.last=t;state.attempts.push(t);
      return save();
    },
    coolDown(value) {
      const t=now();state.last=t;
      state.until=Math.max(state.until,t+retryDelay(value,t));
      return save();
    },
    interval() {
      const {used}=status();
      return used<limit*.5?30000:used<limit*.75?60000:120000;
    }
  };
}
