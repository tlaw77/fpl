(()=>{
const q=(s,r=document)=>r.querySelector(s);
const MODES={decision:['Current decision','The active recommendation and your saved confirmation.'],compare:['Compare plans','Compare timing and transfer quantity, then select a working plan. Selecting a plan does not make a transfer in FPL.'],evidence:['Evidence','News, price timing, player reports and the reasoning behind the current decision.'],history:['History','Previous gameweek decisions and outcomes.']};
let mode='decision',queued=false,observer;
function group(el,hasSignal,hasPortfolio){
 if(el.matches('[data-transfer-layout]'))return 'navigation';
 if(el.matches('[data-executed-plan],[data-working-plan-banner]'))return 'decision';
 if(el.matches('[data-decision-signal]'))return 'decision';
 if(el.matches('#decision-history-panel,.history-panel,[data-tx-label="history"]'))return 'history';
 if(el.matches('[data-strategy-review]'))return 'compare';
 if(el.matches('[data-ft-portfolio]'))return 'compare';
 if(el.matches('[data-safe-routes],[data-tx-label="routes"]'))return hasPortfolio?'obsolete':'compare';
 // These older surfaces issue independent verdicts from different snapshots or heuristic scores.
 // Keep the authoritative signal as the single decision surface, without mutating model state.
 if(hasSignal&&el.matches('#gw-decision-brief,#decision-twin-card,.transfer-hero,.decision-lens,[data-tx-summary],[data-monitor="pressure"],[data-phase-mode-strip]'))return 'obsolete';
 return 'evidence';
}
function setGroup(el,value){if(el.dataset.transferGroup!==value)el.dataset.transferGroup=value}
function render(){
 const view=q('#view-transfer'),host=q('#dc-transfer-view',view);if(!view||!host)return;
 const signal=q('[data-decision-signal]',view),portfolio=q('[data-ft-portfolio]',view);
 // Do not suppress the existing fallback until a current decision has rendered.
 if(!signal)return;
 let nav=q('[data-transfer-layout]',view);
 if(!nav){nav=document.createElement('section');nav.dataset.transferLayout='1';nav.className='transfer-layout';nav.innerHTML='<div class="transfer-layout-heading"><p class="eyebrow" data-transfer-week></p><h2>Transfer planner</h2></div><nav aria-label="Transfer planner sections">'+Object.entries(MODES).map(([key,value])=>`<button type="button" data-transfer-mode="${key}" aria-pressed="${key===mode}">${value[0]}</button>`).join('')+'</nav><p data-transfer-help></p><p data-transfer-budget></p><p data-alignment hidden style="color:#8edcff;overflow-wrap:anywhere"></p>';nav.addEventListener('click',e=>{const b=e.target.closest('[data-transfer-mode]');if(!b)return;mode=b.dataset.transferMode;render()});view.prepend(nav)}
 if(view.firstElementChild!==nav)view.prepend(nav);
 if(view.dataset.transferMode!==mode)view.dataset.transferMode=mode;
 const d=window.FPLCoreData||{},a=d.decision_synthesis?.current_action||{},gw=d.next_gw||d.decision_synthesis?.next_gw;
 const text=(selector,value)=>{const el=q(selector,nav);if(el.textContent!==value)el.textContent=value};
 updateAlignment(d,nav,view);
 text('[data-transfer-week]',gw?`PLANNING FOR GW${gw}`:'TRANSFER PLANNING');
 text('[data-transfer-help]',MODES[mode][1]);
 const ft=d.free_transfers_remaining_next_gw??a.free_transfers_remaining,bank=d.current_bank??d.me?.bank;
 text('[data-transfer-budget]',[ft!=null?`${ft} free transfer${Number(ft)===1?'':'s'} available`:null,bank!=null?`£${Number(bank).toFixed(1)}m in bank`:null].filter(Boolean).join(' · '));
 nav.querySelectorAll('[data-transfer-mode]').forEach(b=>{const value=String(b.dataset.transferMode===mode);if(b.getAttribute('aria-pressed')!==value)b.setAttribute('aria-pressed',value)});
 [...view.children].filter(el=>el!==host).forEach(el=>setGroup(el,group(el,!!signal,!!portfolio)));
 [...host.children].forEach(el=>setGroup(el,group(el,!!signal,!!portfolio)));
 // The brief's legacy metrics duplicate the heuristic leader and otherwise lack a stable selector.
 if(signal)[...host.children].filter(el=>/IMPACT OF RECOMMENDED TRANSFER|WHAT THE MODEL IMPROVES/.test(q('.eyebrow',el)?.textContent||'')).forEach(el=>setGroup(el,'obsolete'));
}
let latestReview;
function updateAlignment(d,nav,view){
 const review=latestReview, syn=d.decision_synthesis, a=syn?.current_action;
 const gw=d.next_gw, summary=q('[data-alignment]',nav);
 const panel=q('[data-strategy-review]',view);
 if(review && review.next_gw!==gw)panel?.remove();
 const entries=Object.entries(review?.risk?.picks||{});
 const normal=s=>s.normalize('NFC').replace(/\s*(?:→|->)\s*/g,'→').trim().toLowerCase();
 const key=moves=>JSON.stringify(moves.map(normal).sort());
 const moves=a?.action==='TRANSFER'?(a.headline||'').split('+'):[];
 const ready=gw && review?.next_gw===gw && entries.length && syn?.next_gw===gw &&
   !a?.completed_transfer && (a?.action==='HOLD'||(moves.length===a?.transfer_count && moves.every(m=>normal(m).includes('→'))));
 const chip=syn?.chips?.action;
 const known=ready && !!chip;
 const matches=[];
 entries.forEach(([name,x],i)=>{
  const planned=x.moves.filter(m=>m.gw===gw).flatMap(m=>m.moves);
  const plannedChip=x.plan.find(p=>p.gw===gw && p.chip)?.chip||'HOLD';
  const match=known && key(planned)===key(moves) &&
   normal(chip).replace(/[ _-]/g,'')===normal(plannedChip).replace(/[ _-]/g,'');
  if(match)matches.push(name);
  const badge=panel?.querySelector('[data-match="'+i+'"]');
  if(badge)badge.hidden=!match;
 });
 const label=!known?'Strategy comparison unavailable':matches.length?
  'GW'+gw+' decision matches '+matches.length+' of '+entries.length+' plans · '+matches.join(' / '):
  'No listed plan matches the GW'+gw+' decision';
 if(summary.textContent!==label)summary.textContent=label;
 summary.hidden=mode!=='decision' || !review;
}
function showStrategies(review){
 const risk=review?.risk;
 const view=q('#view-transfer');
 if(!view||!risk||review.next_gw!==window.FPLCoreData?.next_gw)return;
 const panel=document.createElement('section');
 latestReview=review;
 panel.dataset.strategyReview='1';
 panel.className='dc-card';
 const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const percent=count=>(100*count/risk.trials).toFixed(1)+'%';
 const entries=Object.entries(risk.picks);
 let selected='Balanced';
 try{selected=localStorage.getItem('fplRiskPreference')||selected}catch{}
 if(!Object.hasOwn(risk.picks,selected))selected='Balanced';
 const gap=n=>n===0?'level':Math.abs(n)+(n>0?' ahead':' behind');
 const opponents=(risk.opponents||[]).map(r=>{
  const latest=r.history.at(-1);
  const history=r.history.map(h=>`<p><b>GW${h.gw}</b> · ${gap(h.gap)} · ${escape(h.chip||'No chip')}<br>${h.arrivals===null?'Starting snapshot':h.arrivals.length?'In · '+h.arrivals.map(escape).join(', '):'No squad changes'}</p>`).join('');
  const possible=Object.entries(r.scenario).map(([gw,c])=>'GW'+gw+' '+escape(c)).join(' · ');
  return `<details style="padding:8px 0;border-top:1px solid #354760"><summary style="cursor:pointer">#${r.rank} ${escape(r.name)} · ${gap(latest.gap)} · ${r.remaining.length} chips left</summary>
   ${history}
   ${r.restored?'<p>Free Hit ended. Projections use the pre-chip squad.</p>':''}
   <p><b>Available through GW${review.expiry}</b> · ${r.remaining.map(escape).join(', ')||'None'}</p>
   <p class="subtle">Possible chip plan · ${possible||'No chip projected'}</p></details>`;
 }).join('');
 const leader=risk.opponents?.find(r=>r.rank===1);
 const tracker=opponents?`<details style="margin:14px 0"><summary style="cursor:pointer;font-weight:700">Rival squads &amp; chips · through GW${risk.observed_gw}</summary>
 <p class="subtle">Gaps are relative to you. Each refresh uses published squads and scores. Future chip dates are simulations.</p>${opponents}</details>`:'';
 panel.innerHTML=`<p class="eyebrow">GW${review.next_gw}–${review.through} · Mini-league scenarios</p>
 <h3>Choose your strategy</h3>
 ${leader?'<p>'+escape(leader.name)+' · '+gap(leader.history.at(-1).gap)+' · '+leader.remaining.length+' chips left through GW'+review.expiry+'</p>':''}
 ${tracker}
 <p class="subtle">Compare projected points, first place and the risk of falling below rank ${risk.rank}. Green shows your preview. A tick marks matching GW${review.next_gw} transfers and chip use only.</p>
 <div style="display:grid;grid-template-columns:1fr repeat(3,auto);gap:8px;font-size:12px;align-items:center">
 <strong>Plan</strong><strong>Pts</strong><strong>First</strong><strong>Drop</strong>
 ${entries.map(([name,x],i)=>`<button type="button" data-choice="${i}" style="font:inherit;font-weight:700;color:inherit;border:1px solid #49617e;border-radius:8px;text-align:left;padding:9px 5px">${escape(name)}<small hidden data-match="${i}" style="color:#bcecff"><br>✓ GW${review.next_gw} decision</small></button><span>${x.points.toFixed(1)}</span><span>${percent(x.first)}</span><span>${percent(x.drop)}</span>`).join('')}</div>
 <div data-strategy-detail aria-live="polite"></div>
 ${risk.picks.Resilient?'<p class="subtle">Resilient picks the plan with the best first-place odds in its weaker rival scenario.</p>':''}
 <details><summary>How the odds are estimated</summary><p>${risk.count} shortlisted plans · ${risk.trials} shared simulations. Protect minimises rank loss, Balanced maximises points and Attack maximises first place at GW${review.through}. The main odds give equal weight to each rival keeping their squad or considering available Wildcard and Free Hit options. These weights are assumptions. Both scenarios model remaining Bench Boost and Triple Captain. Rival budgets are estimates. Ordinary rival transfers and automatic substitutions are omitted. Small differences are uncertain.</p></details>`;
 function select(name){
  const x=risk.picks[name];
  panel.querySelectorAll('[data-choice]').forEach((b,i)=>{
   const active=entries[i][0]===name;
   b.setAttribute('aria-pressed',String(active));
   b.style.background=active?'#145e52':'#15253a';
  });
  const steps=[...x.plan,...x.moves].sort((a,b)=>a.gw-b.gw);
  const items=steps.map(step=>{
   const title=step.chip||step.moves.join(' + ');
   const names=step.squad||step.bench;
   const line='GW'+step.gw+' · '+escape(title);
   return names?`<details><summary>${line}</summary><p>${names.map(escape).join(', ')}</p></details>`:`<p>${line}</p>`;
  });
  if(steps[0]?.gw!==review.next_gw)items.unshift('<p>GW'+review.next_gw+' · Roll</p>');
  q('[data-strategy-detail]',panel).innerHTML=`<h3>${escape(name)} · ${x.low}–${x.high} pts</h3>
  <p class="subtle">Middle 80% of simulated scores · ${x.hits} hit points</p>
  ${items.join('')}
  <p>Free transfers · ${review.starting_ft} now → ${x.after} after GW${review.next_gw} → ${x.end} after GW${review.through}</p>
  <p>${x.shared}/15 shared with ${escape(risk.leader)}${x.elite==null?'':' · '+x.elite+' elite core picks'}</p>
  ${x.first_by_scenario?'<p><b>Chance of first by GW'+review.through+'</b><br>Rivals keep squads · '+percent(x.first_by_scenario[0])+'<br>Rivals consider rebuilds · '+percent(x.first_by_scenario[1])+'</p>':''}
  <p>Opening XI differentials against the leader · ${x.differentials.map(escape).join(', ')||'None'}</p>
  <p class="subtle">Scenario preview only. Check chip readiness and selling prices before committing.</p>`;
 }
 panel.addEventListener('click',event=>{
  const button=event.target.closest('[data-choice]');
  if(!button)return;
  const name=entries[Number(button.dataset.choice)][0];
  select(name);
  try{localStorage.setItem('fplRiskPreference',name)}catch{}
 });
 select(selected);
 q('[data-strategy-review]',view)?.remove();
 q('#dc-transfer-view',view).before(panel);
 render();
}
async function loadStrategies(){
 try{
  const response=await fetch('https://raw.githubusercontent.com/tlaw77/fpl/main/data/chip_sequence_review.json?t='+Date.now(),{cache:'no-store'});
  if(response.ok)showStrategies(await response.json());
 }catch(error){console.warn('Strategy review unavailable',error)}
}


function schedule(){if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;render()})}
function bind(){
 window.addEventListener('fplCoreDataReady',loadStrategies);
 if(window.FPLCoreData)loadStrategies();
 const view=q('#view-transfer');if(!view)return;observer=new MutationObserver(schedule);observer.observe(view,{childList:true,subtree:true});['fplCoreDataReady','fplSafePlanUpdated','fplViewSettled'].forEach(ev=>window.addEventListener(ev,schedule));render()}
window.FPLTransferLayout={group,render};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();

