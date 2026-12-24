(()=>{
'use strict';
const H=3600000, time=Date.parse, esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const stamp=t=>new Date(t).toLocaleString('en-IE',{timeZone:'Europe/Dublin',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const money=t=>'£'+(t/10).toFixed(1)+'m', tenth=x=>Math.round(x*10);
function cost(route,m,b,d){
 if(!route||!m?.players||!b?.players||b.next_gw!==d.next_gw||b.entry_id!==d.me.entry_id||!Number.isFinite(d.current_bank)||b.bank!==d.current_bank)return;
 let spare=tenth(b.bank),risk=0,legs=[],seen=new Set();
 for(const pair of route.split(' + ')){
  const names=pair.split('→').map(x=>x.trim());
  if(names.length!==2)return;
  for(const [i,name] of names.entries()){
   const matches=m.players.filter(p=>p.player===name&&b.players.some(q=>q.player_id===p.player_id)===!i);
   if(matches.length!==1||seen.has(name))return;
   seen.add(name);
   const p=matches[0],owned=b.players.find(q=>q.player_id===p.player_id);
   if(!Number.isFinite(p.price)||(!i&&!Number.isFinite(owned?.selling_price)))return;
   const price=tenth(p.price),buy=owned?.purchase_price;
   if(!i&&!Number.isFinite(buy)&&owned.current_price!==p.price)return;
   const sell=v=>Number.isFinite(buy)?v-Math.ceil(Math.max(0,v-tenth(buy))/2):tenth(owned.selling_price);
   const value=i?price:sell(price);
   spare+=i?-value:value;
   const pressure=String(p.market_status).includes(i?'rise':'fall');
   if(pressure&&(i||!Number.isFinite(buy)||sell(price-1)<value))risk++;
   legs.push({p,i,value,pressure});
  }
 }
 return {spare,risk,legs};
}
function assess(d,m,b,now,newer=false){
 const syn=d.decision_synthesis,a=syn.current_action,api=window.FPLActiveDecisionSignal;
 const left=(time(d.next_deadline_utc)-now)/H;
 const signal=api.fromSynthesis(syn),execution=api.execution({...d,hours_to_deadline:left},signal);
 const chip=execution.state==='chip-review'?syn.chips.review:null;
 const route=chip?chip.moves.join(' + '):signal.route;
 const budget=cost(route,m,b,d);
 const fresh=t=>now>=time(t)&&now-time(t)<=6*H;
 const stale=newer||![d.generated_at_utc,syn.generated_at_utc,m?.generated_at_utc,b?.generated_at_utc,syn.team_news_review?.generated_at_utc].every(fresh);
 const tight=budget&&budget.spare>=0&&budget.risk>budget.spare;
 let state='Wait · monitor',why=execution.copy;
 if(left<=0||execution.state==='closed'){state='Deadline passed';why='Wait for the next gameweek.'}
 else if(execution.state==='completed'){state='Recorded';}
 else if(newer||!Number.isFinite(left)||syn.next_gw!==d.next_gw){state='Refresh dashboard';why='Check the latest squad, decision and deadline.'}
 else if(chip){state='Review '+chip.chip;why='These moves belong to the chip plan. Review the full squad before making any separate transfer.'}
 else if(a.action==='HOLD'){state=a.free_transfer_would_expire_on_hold?'Hold · transfer at cap':'Bank';why='No transfer clears the checks. Price pressure alone doesn’t justify a move.'}
 else if(!signal.gateClear||a.action!=='TRANSFER'){why='The transfer has yet to clear the decision checks.'}
 else if(stale||!budget||a.execution_ready!==true||syn.budget_blocked||budget.spare<0||execution.state==='unaffordable'){
  why=stale?'Refresh prices and team news before acting.':!budget?'Verify selling prices and budget in FPL.':budget.spare<0?'This route is over budget. Recheck alternatives.':execution.copy;
 }else if(execution.canExecute){state='Execute now';why='Final six hours. Confirm the lineup news and selling prices in FPL first.'}
 else if(tight&&['plan','check'].includes(execution.state)){state='Decision tonight';why='Review before the next price update. Waiting risks losing the route. An early transfer carries injury and rotation risk.'}
 return {state,why,route,signal,budget,stale,left,chip,tight};
}
function trend(leg,rows,m){
 const id=leg.p.player_id,series=[];
 for(const r of rows){
  const pt=r.market_rows?.find(x=>x[0]===id),t=time(r.market_at);
  if(pt&&Number.isFinite(pt[2])&&t<time(m.generated_at_utc)&&(!series.length||t>series.at(-1)[0]))series.push([t,pt[2]]);
 }
 series.push([time(m.generated_at_utc),leg.p.net_transfers_event]);
 if(series.length<3||!Number.isFinite(leg.p.net_transfers_event))return 'trend pending';
 const [a,b,c]=series.slice(-3),rate=(x,y)=>(y[1]-x[1])*H/(y[0]-x[0])*(leg.i?1:-1);
 const prev=rate(a,b),last=rate(b,c);
 return last<=0?'easing':(last>prev?'accelerating':'slowing')+' · '+Math.round(last).toLocaleString('en-IE')+'/h '+(leg.i?'in':'out');
}
function render(d,m,b,h,newer=false){
 const el=document.querySelector('#transfer-timing');
 if(!el)return; if(!d?.decision_synthesis?.current_action||!window.FPLActiveDecisionSignal){el.hidden=true;return}
 const now=Date.now(),v=assess(d,m,b,now,newer),{state,why,route,signal,budget,stale,left,chip}=v;
 const rows=(h?.snapshots||[]).filter(r=>r.next_gw===d.next_gw&&time(r.captured_at_utc)<=time(d.decision_synthesis.generated_at_utc)+1000);
 const risks=(d.decision_synthesis.team_news_review?.risks||[]).filter(x=>x.unresolved).map(x=>x.player);
 const deadline=time(d.next_deadline_utc),next=[deadline-24*H,deadline-6*H,deadline-H].find(t=>t>now);
 const key=r=>JSON.stringify([r.action,r.active_route,r.chip_review||null,r.chip_moves||[]]);
 const same=[...rows].reverse(),current=key({action:signal.action,active_route:signal.route,chip_review:chip?.chip,chip_moves:chip?.moves});
 const stability=[24,48,72].map(hours=>{
  const span=same.filter(x=>time(x.captured_at_utc)>=time(d.decision_synthesis.generated_at_utc)-hours*H);
  const covered=rows.length&&time(rows[0].captured_at_utc)<=time(d.decision_synthesis.generated_at_utc)-hours*H;
  return hours+'h '+(!span.length?'unknown':span.some(x=>key(x)!==current)?'changed':covered?'steady':'partial');
 });
 const history=same.filter((r,i)=>!i||key(r)!==key(same[i-1])).slice(0,6);
 const costs=budget&&rows.map(r=>budget.legs.reduce((sum,l)=>{
  const price=r.market_rows?.find(p=>p[0]===l.p.player_id)?.[1];
  return Number.isFinite(price)?sum+(l.i?1:-1)*tenth(price):NaN;
 },0)).filter(Number.isFinite);
 const delta=costs?.length?budget.legs.reduce((sum,l)=>sum+(l.i?1:-1)*tenth(l.p.price),0)-costs[0]:null;
 const color=state==='Execute now'?'#72edbc':state==='Bank'?'#8edcff':'#ffce87';
 const line=s=>'<p style="margin:7px 0">'+s+'</p>';
 const fallback=(d.decision_synthesis.transfer_options||[]).filter(o=>o.available&&o.first_action?.action==='TRANSFER'&&o.first_action.gw===d.next_gw&&o.first_action.route!==route&&cost(o.first_action.route,m,b,d)?.spare>=0&&Number.isFinite(o.edge_vs_roll)).sort((a,b)=>b.edge_vs_roll-a.edge_vs_roll)[0];
 const timing=left>0&&!newer&&!['Recorded','Deadline passed'].includes(state);
 const html='<div style="border-left:3px solid '+color+';padding-left:12px;line-height:1.45;overflow-wrap:anywhere">'+
 '<small>TRANSFER TIMING · GW'+esc(d.next_gw)+'</small><h3 style="margin:4px 0;color:'+color+'">'+esc(state)+'</h3>'+line(esc(why))+
 (timing?line('Deadline '+stamp(deadline)+' Dublin · '+Math.floor(left)+'h '+Math.floor(left*60%60)+'m left')+
 (stale?line('<b>Data check needed</b> · Missing or over 6 hours old. Check FPL before acting.'):line('Next review · '+(v.tight&&signal.gateClear?'before the next price update':next?stamp(next):'now')))+
 (risks.length?line('Awaiting news · '+esc(risks.join(', '))):'')+
 (budget?line('<b>'+(chip?'Chip plan':signal.gateClear?'Recommended move':'Under review only')+'</b><br>'+esc(route))+
 line(budget.spare<0?money(-budget.spare)+' short':money(budget.spare)+' estimated spare · can absorb '+budget.spare+' × £0.1m adverse moves')+
 (v.tight?line('Price risk · one adverse step per pressured player could put this over budget.'): ''):'')+
 '<details><summary>Market &amp; decision history</summary>'+
 (m?.generated_at_utc?line('Market snapshot · '+stamp(time(m.generated_at_utc))+' Dublin'):'')+
 (budget?budget.legs.map(l=>line(esc(l.p.player)+' · '+money(l.value)+(l.i?' buy':' estimated sale')+'<br>'+esc(String(l.p.market_status||'unknown').replaceAll('_',' '))+' · '+trend(l,rows,m))).join(''):'No matched price data for this route.')+
 (delta!=null?line('Market cost since first matched GW snapshot · '+(delta>0?'+':delta<0?'−':'')+money(Math.abs(delta))):'')+
 (!chip&&budget&&signal.gateClear?line('If priced out, rolling gives up '+signal.edge.toFixed(2)+' projected points over six weeks. '+(fallback?'Another affordable scenario is '+esc(fallback.first_action.route)+' ('+fallback.edge_vs_roll.toFixed(2)+' pts vs rolling in the plan comparison).':'Check alternative plans before committing.')):'')+
 line('Transfer flows indicate pressure. Prices may stay unchanged. Selling values are estimates.')+
 line('<b>Standalone transfer</b> · '+esc(signal.action)+' · '+esc(signal.route)+'<br>'+signal.edge.toFixed(2)+' pts vs '+signal.required.toFixed(2)+' required · '+esc(signal.validationLabel)+' '+esc(signal.validationValue))+
 line('Plan across saved checks<br>'+stability.join(' · '))+
 history.map(r=>line('<b>'+stamp(time(r.captured_at_utc))+' · '+esc(r.action)+'</b> · '+esc(r.active_route)+' ('+Number(r.edge_over_hold_6gw).toFixed(2)+' pts)<br>'+esc(r.chip_review? r.chip_review+' review · '+(r.chip_moves||[]).join(' + '):'No chip review')+(r.reason?'<br>'+esc(r.reason):''))).join('')+
 '</details>':'')+'</div>';
 if(el._html!==html){const open=el.querySelector('details')?.open;el.innerHTML=html;el._html=html;if(open&&el.querySelector('details'))el.querySelector('details').open=true}
 el.hidden=false;
}
if(typeof module!=='undefined'){module.exports={assess,render,cost,trend};return}
let market,budget,history,newer=false,busy=false;
function draw(){render(window.FPLCoreData,market,budget,history,newer)}
async function poll(){
 if(busy||document.hidden)return;
 busy=true;
 try{
 const get=async name=>{const r=await fetch('https://raw.githubusercontent.com/tlaw77/fpl/main/data/'+name+'.json?t='+Date.now(),{cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error(name);return r.json()};
 const [m,b,h,d]=await Promise.all(['market','budget_state','decision_signal_history','latest'].map(name=>get(name).catch(()=>null)));
 market=m;budget=b;history=h;
 newer=!d||time(d.generated_at_utc)>time(window.FPLCoreData?.generated_at_utc);
 draw();
 }finally{busy=false}
}
for(const ev of ['fplCoreDataReady','fplSafePlanUpdated','fplTransferBudgetReady'])window.addEventListener(ev,draw);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll()});
setInterval(()=>{if(!document.hidden)draw()},60000);
setInterval(poll,900000);poll();
})();