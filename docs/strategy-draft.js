(()=>{
function distinctStrategies(picks){
 const groups=new Map();
 for(const [name,x] of Object.entries(picks).sort(([a],[b])=>Number(b==='Adaptive')-Number(a==='Adaptive'))){
  const key=JSON.stringify([x.plan,x.moves,x.captains?.find(c=>c.default)?.name]);
  if(!groups.has(key))groups.set(key,[name,x,[]]);
  groups.get(key)[2].push(name);
 }
 return [...groups.values()];
}

const api=window.FPLWorkingPlan;
if(!api)return;
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const base=d=>d?.current_squad_next5||d?.squad_next5||[];
const ids=rows=>rows.map(p=>p.player_id).sort((a,b)=>a-b).join(',');
const fail=msg=>{throw Error(msg)};
let review;
function build(d,r,name,pool,budget,now=Date.now()){
 const gw=d.next_gw,x=r?.risk?.picks?.[name],held=base(d);
 if(!x||gw!==r.next_gw||gw!==budget?.next_gw||held.length!==15||r.source_utc!==d.generated_at_utc)
  fail('Strategy and squad are syncing. Refresh before drafting.');
 if(!(Date.parse(d.next_deadline_utc)>now))fail('Check the new gameweek deadline before drafting.');
 const step=x.plan.find(p=>p.gw===gw),chip=step?.chip||null;
 if(chip&&!r.remaining.includes(chip))fail('That chip is no longer available.');
 const unique=(list,n)=>{
  const found=list.filter(p=>p.player===n);
  if(found.length!==1)fail('Cannot identify '+n+' uniquely. Refresh the strategy.');
  return found[0];
 };
 let ms=[];
 if(['Wildcard','Free Hit'].includes(chip)){
  const c=r.risk.chip_comparison;
  const target=step.squad.map((n,index)=>{
   if(step.ids){
    const player=pool.find(p=>p.player_id===step.ids[index]);
    if(!player||player.player!==n)fail('Squad changed. Refresh the review.');
    return player;
   }
   const matches=c?.chip===chip?c.squad.filter(p=>p.name===n):[];
   return matches.length===1?pool.find(p=>p.player_id===matches[0].id)||fail('Player prices missing'):unique(pool,n);
  });
  const outgoing=held.filter(p=>!api.find(target,p));
  for(const incoming of target.filter(p=>!api.find(held,p))){
   const index=outgoing.findIndex(p=>p.position===incoming.position);
   if(index<0)fail('Position mismatch. Refresh the squad.');
   ms.push({out:outgoing.splice(index,1)[0],in:incoming});
  }
  if(outgoing.length||target.length!==15)fail('Incomplete chip squad.');
 }else{
  ms=x.moves.filter(t=>t.gw===gw).flatMap(t=>t.moves).map(label=>{
   const [a,b]=label.split(' → ');
   return {out:unique(held,a),in:unique(pool,b)};
  });
 }
 if(ms.some(m=>m.in.position!==m.out.position))fail('Invalid transfer positions.');
 const check=window.FPLTransferBudget.evaluate(ms,d,budget,pool);
 if(!check.ok)fail(check.message);
 const squad=api.apply(held,pool,{moves:ms});
 if(squad.length!==15||new Set(squad.map(p=>p.player_id)).size!==15)fail('Incomplete draft.');
 const old=api.read();
 return {version:'strategy-v1',strategy:name,chip,event:gw,entry:d.me.entry_id,source:r.source_utc,
  baseIds:ids(held),squadIds:ids(squad),updated_at:new Date(now).toISOString(),
  choice:ms.length?'transfer-plan':'roll',moves:ms,bank:check.remaining,
  hit_cost:['Wildcard','Free Hit'].includes(chip)?0:(x.moves.find(t=>t.gw===gw)?.hit||0),
  future_actions:[...x.plan,...x.moves].filter(t=>t.gw>gw).sort((a,b)=>a.gw-b.gw),
  previous:old?.version==='strategy-v1'?old.previous:old};
}
function active(){
 const d=window.FPLCoreData,p=api.read();
 return p?.version==='strategy-v1'&&p.event===d?.next_gw&&p.entry===d?.me?.entry_id&&p.baseIds===ids(base(d))?p:null;
}
function changed(plan){
 window.dispatchEvent(new CustomEvent('fplSafePlanUpdated',{detail:plan||{moves:[]}}));
 render();
}
function render(){
 const host=document.querySelector('#view-team'),d=window.FPLCoreData;
 if(!host||!d)return;
 const lock=d.confirmed_wildcard;
 if(lock){
  host.querySelector('[data-strategy-picker]')?.remove();
  return;
 }
 const p=active(),ok=review?.next_gw===d.next_gw&&review?.source_utc===d.generated_at_utc;
 let card=host.querySelector('[data-strategy-picker]');
 if(!p&&!ok){card?.remove();return}
 if(!card){card=document.createElement('section');card.className='dc-card';card.dataset.strategyPicker='1';host.prepend(card)}
 const options=ok?distinctStrategies(review.risk.picks).map(([name,x,names])=>{
  const action=x.plan.find(t=>t.gw===d.next_gw)?.chip||((x.moves.find(t=>t.gw===d.next_gw)?.moves.length||0)+' transfers');
  return '<option value="'+esc(name)+'" '+(names.includes(p?.strategy||'Adaptive')?'selected':'')+'>'+esc((names.length>1?'Consensus · ':'')+(x.plan.find(t=>t.gw===d.next_gw)?.strategy||name)+' · '+action+' · £'+Number(x.bank_after).toFixed(1)+'m')+'</option>';
 }).join(''):'';
 const key=JSON.stringify([d.next_gw,p?.updated_at,ok,review?.source_utc]);
 if(card._strategyKey===key)return;
 card._strategyKey=key;
 card.innerHTML='<p class="eyebrow">GW'+d.next_gw+' · '+(p?'DRAFT ONLY':'STRATEGY PREVIEW')+'</p>'+
 (p?'<h3>'+esc(p.strategy)+' · '+esc(p.chip||'Ordinary plan')+'</h3><p>'+p.moves.length+' changes · £'+Number(p.bank).toFixed(1)+'m estimated spare · '+p.hit_cost+' hit points</p><p>No transfers or chips submitted to FPL.</p>'+
 (p.source!==d.generated_at_utc?'<p>Saved squad from an earlier forecast. Check prices before applying the latest plan.</p>':'')+
 '<details><summary>Squad changes and later plans</summary><p>'+esc(api.label(p)||'Keep squad')+'</p>'+p.future_actions.map(t=>'<p>GW'+t.gw+' · '+esc(t.chip||t.moves.join(' + '))+'</p>').join('')+'</details>':'')+
 (ok?'<select aria-label="Strategy to preview" style="width:100%;padding:10px;margin:10px 0;background:#16263b;color:white">'+options+'</select><button type="button" data-apply-strategy>Use selected strategy as draft</button>':'')+
 (p?.chip==='Wildcard'?'<p><button type="button" data-confirm-wildcard>Record Wildcard as played</button></p>':'')+
 (p?' <button type="button" data-clear-strategy>Undo draft</button>':'');
}
function ready(){
 const data=window.FPLCoreData,lock=data?.confirmed_wildcard;
 let banner=document.querySelector('[data-wildcard-confirmed]');
 if(lock){
  if(!banner){
   banner=document.createElement('section');banner.className='dc-card';banner.dataset.wildcardConfirmed='1';
   document.querySelector('#decision-nav')?.before(banner);
  }
  banner.innerHTML='<strong style="color:#76e2c7">GW'+esc(lock.event)+' · Wildcard recorded</strong><p>'+esc(lock.strategy)+' · '+esc(lock.free_transfers)+' FT preserved · 0 hit · £'+Number(data.current_bank).toFixed(1)+'m estimated spare</p><small>'+(lock.local?'Recorded on this device.':'Confirmed by you. Awaiting published FPL picks.')+'</small>'+(lock.local?' <button type="button">Undo local confirmation</button>':'');
  if(lock.local)banner.querySelector('button').onclick=window.FPLExecutedPlan.clearLocal;
  if(api.read()?.version==='strategy-v1')localStorage.removeItem(api.KEY);
 }else banner?.remove();

 const d=window.FPLCoreData,p=api.read();
 if(d?.next_gw&&base(d).length===15&&p?.version==='strategy-v1'&&!active())localStorage.removeItem(api.KEY);
 render();
}
document.addEventListener('click',event=>{
 if(event.target.closest('[data-confirm-wildcard]')){window.FPLExecutedPlan.confirmPlan();return}
 if(window.FPLCoreData?.confirmed_wildcard)return;
 const btn=event.target.closest('[data-apply-strategy],[data-clear-strategy]');
 if(!btn)return;
 try{
  if(btn.hasAttribute('data-clear-strategy')){
   const old=active()?.previous;
   if(old)localStorage.setItem(api.KEY,JSON.stringify(old));else localStorage.removeItem(api.KEY);
   changed(old);return;
  }
  const name=btn.dataset.applyStrategy||btn.closest('[data-strategy-picker]').querySelector('select').value;
  const budget=window.FPLTransferBudget;
  const pool=budget.catalog?.()||[];
  if(!pool.length||!review)fail('Still loading prices and strategy. Tap again shortly.');
  if(btn.dataset.snapshot&&btn.dataset.snapshot!==review.source_utc)fail('The plan changed. Reload the latest review.');
  const plan=build(window.FPLCoreData,review,name,pool,budget.get());
  const raw=JSON.stringify(plan);
  localStorage.setItem(api.KEY,raw);
  if(localStorage.getItem(api.KEY)!==raw)fail('Unable to verify saved draft.');
  changed(plan);
  document.querySelector('#decision-nav button[data-view="team"]')?.click();
  document.querySelector('[data-strategy-picker]')?.scrollIntoView({block:'start'});
 }catch(e){const text=btn.textContent;btn.textContent=e.message;setTimeout(()=>{if(btn.textContent===e.message)btn.textContent=text},4000)}
});
window.FPLStrategyDraft={build,active,setReview:r=>{review=r;render()}};
window.addEventListener('fplCoreDataReady',ready);
window.addEventListener('fplSafePlanUpdated',ready);
window.addEventListener('fplViewSettled',render);
ready();
})();
