(()=>{
const KEY='fplWorkingPlanV2';
const norm=s=>String(s||'').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const read=()=>{try{return JSON.parse(localStorage.getItem(KEY)||'null')}catch{return null}};
const moves=(plan=read())=>(Array.isArray(plan?.moves)?plan.moves:[]).filter(m=>m?.out&&m?.in);
const matches=(p,ref)=>{const id=Number(ref?.player_id),name=norm(ref?.player||ref?.web_name);return !!p&&(id?Number(p.player_id)===id:!!name&&norm(p.player||p.web_name)===name)};
const find=(rows,ref)=>(rows||[]).find(p=>matches(p,ref));
function state(base,plan=read()){
 const ms=moves(plan),rows=base||[];
 if(plan?.version==='strategy-v1'&&(plan.event!==window.FPLCoreData?.next_gw||plan.baseIds!==rows.map(p=>p.player_id).sort((a,b)=>a-b).join(',')))return [];
 return ms.map(move=>({move,hasOut:!!find(rows,move.out),hasIn:!!find(rows,move.in)}));
}
function pending(base,plan=read()){return state(base,plan).some(x=>x.hasOut&&!x.hasIn)}
function apply(base,catalog=[],plan=read()){
 const original=(base||[]).map(p=>({...p,_cap:false,_vice:false})),steps=state(original,plan);
 if(!steps.length||steps.some(x=>!x.hasOut&&!x.hasIn))return original;
 let rows=original;
 for(const {move,hasOut,hasIn} of steps){
  const outgoing=find(rows,move.out);
  if(hasOut)rows=rows.filter(p=>!matches(p,move.out));
  if(!hasIn&&!find(rows,move.in)){
   const resolved=find(catalog,move.in)||move.in;
   const selection=outgoing?{slot:outgoing.slot,starter:outgoing.starter,multiplier:outgoing.multiplier}:{};
   rows.push({...move.in,...resolved,...selection,_planned:true,_cap:false,_vice:false});
  }else rows=rows.map(p=>matches(p,move.in)?{...p,_planned:true}:p);
 }
 return rows;
}
function label(plan=read()){return moves(plan).map(m=>`${m.out.player||'—'} → ${m.in.player||'—'}`).join(' + ')}
function priceDelta(plan=read()){return moves(plan).reduce((sum,m)=>sum+(Number(m.out?.price)||0)-(Number(m.in?.price)||0),0)}
function ids(side,plan=read()){return new Set(moves(plan).map(m=>Number(m?.[side]?.player_id)).filter(Boolean))}
window.FPLWorkingPlan={KEY,read,moves,matches,find,state,pending,apply,label,priceDelta,ids};

let transferBudget=null;
const money=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Math.round(Number(v)*10):null;
function affordability(ms,core=window.FPLCoreData,budget=transferBudget,catalog=window.FPLPlayerPoolData?.players||[]){
 if(!ms.length)return{ok:true,known:true,remaining:core?.current_bank??core?.me?.bank??0,message:'No spend this gameweek'};
 if(!budget||Number(budget.next_gw)!==Number(core?.next_gw))return{ok:false,known:false,message:'Checking current selling prices…'};
 const held=core?.current_squad_next5||core?.squad_next5||core?.squad||[],sold=new Set(),bought=new Set();
 let balance=money(core?.current_bank??core?.me?.bank??budget.bank);
 if(balance===null)return{ok:false,known:false,message:'Bank balance unavailable'};
 for(const m of ms){
  const out=find(held,m.out),alreadyIn=find(held,m.in);
  if(!out&&alreadyIn)continue;
  const sale=(budget.players||[]).find(p=>matches(p,m.out)),incoming=quote(core,find(quotes,m.in)||find(catalog,m.in)||m.in);
  const proceeds=money(sale?.selling_price),cost=money(incoming?.price);
  const oi=Number(m.out?.player_id),ii=Number(m.in?.player_id);
  if(!out||alreadyIn||sold.has(oi)||bought.has(ii)||proceeds===null||cost===null)return{ok:false,known:false,message:'Refresh prices and squad before choosing this route'};
  sold.add(oi);bought.add(ii);balance+=proceeds-cost;
 }
 const counts=new Map();
 for(const player of apply(held,catalog,{moves:ms})){
  const club=player.club||find(catalog,player)?.club;
  if(!club)continue;
  const key=norm(club);
  const count=(counts.get(key)||0)+1;
  counts.set(key,count);
  if(count>3)return {ok:false,known:true,message:`Too many ${club} players · maximum 3 per club`};
 }
 const remaining=balance/10;
 return{ok:balance>=0,known:true,remaining,shortfall:Math.max(0,-remaining),message:balance<0?`£${(-remaining).toFixed(1)}m short · choose a cheaper route`:`£${remaining.toFixed(1)}m left after transfers`};
}
let quotes=[],marketRows=[],quoteTime='',busy=false;
function observed(core,p){
 // Manager's GW16 FPL screen supersedes only snapshots predating that observation.
 return core?.next_gw===16 && p?.player_id===15 && p.player==='Ødegaard' &&
  Date.parse(quoteTime)<Date.parse('2026-12-17T01:11:00Z') && p.price===6.6;
}
function quote(core,p){return observed(core,p)?{...p,price:6.7}:p}
function routeMoves(core){
 const syn=core?.decision_synthesis||{},a=syn.current_action||{};
 const route=syn.budget_blocked?.route||syn.robustness?.active_route||a.headline;
 const step=syn.budget_blocked||(syn.budget_step?.in_id&&syn.budget_step)||syn.transfer_options?.find(x=>x.first_action?.route===route)?.first_action;
 if(!step)return [];
 return (step.transfers?.length?step.transfers:[step]).map(t=>({out:{player_id:t.out_id??t.out_player_id},in:{player_id:t.in_id??t.in_player_id}}));
}
function decisionBudget(core=window.FPLCoreData){
 const syn=core?.decision_synthesis;
 if(syn?.current_action?.action!=='TRANSFER'&&!syn?.budget_blocked)return{ok:true,message:''};
 const ms=routeMoves(core);
 if(!ms.length||!quotes.length)return{ok:false,known:false,message:'Prices unavailable. Check this route in FPL.'};
 return affordability(ms,core,transferBudget,quotes);
}
function report(core){
 const result=decisionBudget(core),ms=routeMoves(core);
 if(!result.message||result.remaining==null)return result.message?[result.message]:[];
 const lines=[result.message+' · estimated selling prices'];
 const risks=[];
 for(const m of ms){
  for(const [ref,side] of [[m.in,'rise'],[m.out,'fall']]){
   const p=find(marketRows,ref);
   if(p?.market_status?.includes(side+'_pressure'))risks.push(p.player+(side==='rise'?' ↑':' ↓'));
  }
  const p=find(quotes,m.in);
  if(observed(core,p))lines.push('Ødegaard £6.7m in FPL · snapshot £6.6m');
 }
 if(risks.length)lines.push('Transfer pressure · '+risks.join(' · ')+'. Changes are uncertain.');
 if(result.remaining>0&&risks.length)lines.push('Waiting gives you more team news. Recheck prices before committing.');
 if(result.remaining===0)lines.push('No buffer. A £0.1m rise or lost sale value blocks this plan. Check FPL before waiting for news.');
 if(result.remaining<0)lines.push('Do not submit this route. Review cheaper options and team news.');
 if(result.remaining<=0){
  const options=[];
  for(const m of ms){
   const original=find(quotes,m.in);
   if(!original)continue;
   for(const p of quotes){
    if(p.position!==original.position||p.player_id===original.player_id||p.availability!==1||p.fpl_status!=='a'||p.news||find(core.current_squad_next5,p))continue;
    if(money(quote(core,p).price)>=money(quote(core,original).price))continue;
    const trial=ms.map(x=>x===m?{out:x.out,in:p}:x);
    const check=affordability(trial,core,transferBudget,quotes);
    if(check.ok)options.push({loss:original.six_gw_score-p.six_gw_score,ref:m,
     label:p.player+' for '+original.player+' · £'+quote(core,p).price.toFixed(1)+'m · £'+check.remaining.toFixed(1)+'m left'});
   }
  }
  const seen=new Set();
  for(const o of options.sort((a,b)=>a.loss-b.loss)){
   if(seen.has(o.ref))continue;
   if(!seen.size)lines.push('Keep the other moves · alternatives by six-week player score, subject to FPL checks');
   seen.add(o.ref);lines.push(o.label);
  }
  if(!seen.size)lines.push('No affordable single replacement found. Consider rolling.');
 }
 lines.push('Prices · '+new Date(quoteTime).toLocaleString('en-IE',{timeZone:'Europe/Dublin'})+' Irish time · confirm in FPL');
 return lines;
}
window.FPLTransferBudget={evaluate:affordability,decision:decisionBudget,report,catalog:()=>quotes,get:()=>transferBudget};
async function loadTransferBudget(){
 if(busy)return;
 busy=true;
 const get=async name=>{
  const r=await fetch('https://raw.githubusercontent.com/tlaw77/fpl/main/data/'+name+'.json?t='+Date.now(),{cache:'no-store'});
  if(!r.ok)throw Error(name);
  return r.json();
 };
 try{
  const [b,p,m]=await Promise.all([get('budget_state'),get('player_pool'),get('market').catch(()=>null)]);
  if(b.next_gw!==p.next_gw||!Date.parse(p.generated_at_utc))throw Error('Mismatched prices');
  transferBudget=b;quotes=p.players;quoteTime=p.generated_at_utc;marketRows=m?.players||[];
 }catch{quotes=[];transferBudget=null}
 finally{busy=false;window.dispatchEvent?.(new CustomEvent('fplTransferBudgetReady'))}
}
window.addEventListener('fplCoreDataReady',loadTransferBudget);
window.setInterval?.(()=>{if(!document.hidden)loadTransferBudget()},300000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)loadTransferBudget()});
loadTransferBudget();

function setText(el,value){if(el&&el.textContent!==value)el.textContent=value}
function syncPresentation(){
 if(read()?.version==='strategy-v1')return;
 const ms=moves();if(ms.length<2)return;
 const team=document.getElementById('dc-team-view'),full=label();if(!team)return;
 [...team.querySelectorAll('section')].forEach(sec=>{
  const eyebrow=sec.querySelector('.eyebrow');
  if(eyebrow?.textContent.trim()==='YOUR SELECTED TRANSFER'){
   setText(eyebrow,'YOUR SELECTED TRANSFERS');setText(sec.querySelector('h2'),full);
  }
 });
 const outcome=team.querySelector('#selected-transfer-outcome');
 if(outcome){
  setText(outcome.querySelector('.eyebrow'),'YOUR WORKING TRANSFERS · THIS GW');
  setText(outcome.querySelector('h3'),`${full} applied`);
  setText(outcome.querySelector('span'),`${ms.length} MOVES`);
  const cards=[...team.querySelectorAll('.pitch-player-card')],statuses=ms.map(m=>{
   const name=norm(m.in.player),card=cards.find(x=>norm(x.textContent).includes(name));
   return `${m.in.player}: ${card?.closest('.pitch-bench')?'benched':card?'starts':'in squad'}`;
  });
  setText(outcome.querySelector('p.subtle'),`The complete selected route is applied to the effective squad. ${statuses.join(' · ')}.`);
 }
}
function bind(){syncPresentation();new MutationObserver(()=>syncPresentation()).observe(document.body,{childList:true,subtree:true});window.addEventListener('fplSafePlanUpdated',()=>setTimeout(syncPresentation,80))}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
document.documentElement.dataset.workingPlanMultiBuild='stage118-20260915-1';
})();
