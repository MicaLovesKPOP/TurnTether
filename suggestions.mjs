// SPDX-License-Identifier: AGPL-3.0-or-later
// Observe only Desktop's own explicitly marked ephemeral prediction forks.
// Never create a fork, issue a prompt or request tool access for a suggestion.
export function predictions() {
  const pending=new Map(), forks=new Map(), latest=new Map(), hints=new Map();
  function remember(map,key,value){
    if(map.size>=64)map.delete(map.keys().next().value);
    map.set(key,value);
  }
  function save(thread,turn,value){
    if(!thread||!turn||typeof value!=="string")return;
    let text=value.trim();
    if(text.startsWith("{")||text.startsWith('"')){
      try{
        const data=JSON.parse(text);
        text=typeof data==="string"?data:data?.prediction??data?.prompt??data?.suggestion;
      }catch{return;}
    }
    if(typeof text!=="string"||!text.trim()||text.length>500||
        /[\u0000-\u001f]|^\s*(?:null|none|no_prediction|\[.*\]|\x60\x60\x60)$/i.test(text))return;
    remember(hints,thread,{turn,text:text.trim()});
  }
  return {
    outgoing(m){
      const p=m.params;
      if(m.method==="thread/fork"&&m.id!=null&&p?.ephemeral===true&&
         p.experimentalPredictionMode===true&&p.threadId&&!p.beforeTurnId){
        const turn=p.lastTurnId||latest.get(p.threadId);
        if(turn)remember(pending,m.id,{thread:p.threadId,turn});
      }
    },
    incoming(m){
      if(!m.method&&pending.has(m.id)){
        const fork=m.result?.thread,source=pending.get(m.id);
        pending.delete(m.id);
        if(fork?.ephemeral===true&&fork.id&&fork.id!==source.thread&&
            (!fork.forkedFromId||fork.forkedFromId===source.thread))remember(forks,fork.id,source);
      }
      const p=m.params;
      if(!p?.threadId)return;
      const source=forks.get(p.threadId);
      if(source){
        if(m.method==="item/completed"&&p.item?.type==="agentMessage"&&p.item.phase!=="commentary")
          source.text=p.item.text;
        if(m.method==="turn/completed"){
          if(p.turn?.status==="completed")save(source.thread,source.turn,source.text);
          forks.delete(p.threadId);
        }
        return;
      }
      if(m.method==="turn/started"){latest.delete(p.threadId);hints.delete(p.threadId);}
      if(m.method==="turn/completed"&&p.turn?.status==="completed")remember(latest,p.threadId,p.turn.id);
      if(m.method==="thread/prediction/updated"&&p.result?.type==="completed")
        save(p.threadId,p.sourceTurnId,p.result.text);
    },
    get(id,turn){const hint=hints.get(id);return hint?.turn===turn?hint?.text:undefined;}
  };
}

// A local draft is simply an editing aid. Never infer consent or approval.
export function localSuggestion(text){
  if(typeof text!=="string"||!text.trim())return;
  const last=text.slice(-1800).replace(/[*_`]/g,"").trim();
  const next=last.match(/(?:^|\n)\s*(?:next(?: step)?(?: is| up)?|up next)\s*[:–—-]?\s*(#[0-9]+\s*[–—:-]\s*[^.?!\n]{1,70})(?:[.?!\n]|$)/i);
  if(next)return "Please continue with "+next[1].trim()+".";
  if(last.endsWith("?"))return "What would you recommend, and why?";
  if(/\b(?:failed|blocked|unresolved|couldn.t|unable to)\b/i.test(last))
    return "What caused the issue, and how would you fix it?";
  if(/\b(?:next|remaining|still need|pending)\b/i.test(last))
    return "Please walk me through the next step.";
  return "What would you recommend doing next?";
}
