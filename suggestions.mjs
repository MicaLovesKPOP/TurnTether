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
      if(m.method==="thread/prediction/updated" && p.sourceTurnId){
        const known=latest.get(p.threadId);
        if(known && known!==p.sourceTurnId)return;
        if(hints.get(p.threadId)?.turn===p.sourceTurnId)hints.delete(p.threadId);
        const text=p.result?.text;
        if(p.result?.type==="completed" && typeof text==="string" && text.trim() && text.length<=500)
          remember(hints,p.threadId,{turn:p.sourceTurnId,text});
      }
    },
    get(id,turn){const hint=hints.get(id);return hint?.turn===turn?hint?.text:undefined;}
  };
}
