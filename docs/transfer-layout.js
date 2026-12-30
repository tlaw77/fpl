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

const q=(s,r=document)=>r.querySelector(s);
const MODES={decision:['Current decision','The active recommendation and your saved confirmation.'],compare:['Compare plans','Compare timing and transfer quantity, then select a working plan. Selecting a plan does not make a transfer in FPL.'],evidence:['Evidence','News, price timing, player reports and the reasoning behind the current decision.'],history:['History','Previous gameweek decisions and outcomes.']};
let mode='decision',queued=false,observer;
function group(el,hasSignal,hasPortfolio){
 if(el.matches('[data-transfer-layout]'))return 'navigation';
 if(el.matches('[data-executed-plan],[data-working-plan-banner]'))return 'decision';
 if(el.matches('[data-decision-signal],#transfer-timing'))return 'decision';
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
function expires(r,d){
 return !!r && !d.confirmed_wildcard && !r.locked_wildcard && r.next_gw===d.next_gw &&
 r.expiry===r.next_gw && r.remaining?.includes('Free Hit') && r.slots>0;
}
function prioritize(r,d){
 if(!expires(r,d))return r;
 const picks=Object.values(r.risk.picks).filter(x=>x.plan.some(t=>t.gw===r.next_gw&&t.chip==='Free Hit'&&t.squad?.length===15));
 const current=picks.filter(x=>x.plan.some(t=>t.gw===r.next_gw&&t.prices));
 if(current.length){
  const options={};
  for(const x of current){
   const label=x.plan.find(t=>t.gw===r.next_gw).strategy;
   options[label==='Attack Strong'?'Adaptive':label]=x;
  }
  if(options.Adaptive)return {...r,risk:{...r.risk,picks:options}};
 }
 const best=picks.sort((a,b)=>b.opening_points-a.opening_points||b.points-a.points)[0];
 return {...r,risk:{...r.risk,picks:best?{Adaptive:best}:{}}};
}
function riskLines(step){
 const p=step?.prices;if(!p)return [];
 const money=t=>(t<0?'−':'')+'£'+(Math.abs(t)/10).toFixed(1)+'m';
 const list=obj=>Object.entries(obj||{}).map(([club,n])=>club+' ×'+n).join(', ')||'none';
 const flags=[...p.rises.map(n=>n+' ↑'),...p.falls.map(n=>n+' ↓')];
 return ['XI club overlaps · '+list(step.clubs),'Shared clean sheets · '+list(step.defence),
  'Spare '+money(p.spare)+' → '+money(p.stressed)+' if each flagged price moves £0.1m against you',
  p.missing?'Check missing prices before drafting':p.stressed<0?'At risk of becoming unaffordable':p.stressed===0?'No cushion after flagged moves':'Within budget after flagged moves',
  flags.length?'Price pressure · '+flags.join(', '):'No adverse moves flagged',
  p.strong.length?'Strong pressure · '+p.strong.join(', '):'',
  p.protected.length?'First fall leaves selling price unchanged · '+p.protected.join(', '):'',
  p.missing?'Incomplete market coverage. Verify prices.':'',
  'Budget '+(p.confidence||'estimated')+' · '+(p.as_of?new Date(p.as_of).toLocaleString('en-IE',{timeZone:'Europe/Dublin'})+' Dublin':'market time unknown')+' · Scenario only, verify in FPL.'].filter(Boolean);
}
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
 const due=expires(latestReview,d);
 if(!due)updateAlignment(d,nav,view);
 else q('[data-alignment]',nav).hidden=true;
 let card=q('[data-free-hit-decision]',nav);
 if(!due)card?.remove();
 else {
  if(!card){card=document.createElement('section');card.dataset.freeHitDecision='1';nav.append(card)}
  const r=latestReview,x=r.source_utc===d.generated_at_utc?r.risk.picks.Adaptive:null;
  if(card._pick!==x||card._gw!==gw||!card.childNodes.length){
   card._pick=x;card._gw=gw;card.replaceChildren();
   const add=(tag,msg)=>{const el=document.createElement(tag);el.textContent=msg;card.append(el);return el};
   add('h2','GW'+gw+' · Free Hit expires this week');
   const xi=x?.captains||[];
   if(xi.length===11){
    const bench=x.plan.find(t=>t.gw===gw).squad.filter(n=>!xi.some(c=>c.name===n));
    const step=x.plan.find(t=>t.gw===gw);
    if(step.strategy)add('h3',step.strategy+' · XI and captain first');
    if(Number.isFinite(step.bench_cost))add('p','Bench spend · £'+step.bench_cost.toFixed(1)+'m');
    add('p',x.opening_points.toFixed(2)+' projected points · Free transfers carried forward: '+x.after);
    add('p','Starting XI · '+xi.map(c=>c.name+(c.default?' (C)':'')).join(', '));
    add('p','Bench · '+bench.join(', '));
    riskLines(step).forEach(line=>add('p',line));
    const b=add('button','Review Free Hit in Pick Team');
    b.type='button';b.dataset.applyStrategy='Adaptive';b.dataset.snapshot=r.source_utc;
    for(const [name,alt] of Object.entries(r.risk.picks)){
     if(name==='Adaptive')continue;
     const other=alt.plan.find(t=>t.gw===gw);
     const delta=alt.opening_points-x.opening_points;
     add('h3',other.strategy+' · '+alt.opening_points.toFixed(2)+' pts ('+(delta>=0?'+':'')+delta.toFixed(2)+')');
     const changes=(a,b)=>a.filter(n=>!b.includes(n)).join(', ');
     const original=xi.map(c=>c.name), revised=alt.captains.map(c=>c.name);
     add('p','XI · '+changes(original,revised)+' → '+changes(revised,original));
     add('p','Squad · '+changes(step.squad,other.squad)+' → '+changes(other.squad,step.squad));
     riskLines(other).forEach(line=>add('p',line));
     const btn=add('button','Review '+other.strategy+' in Pick Team');
     btn.type='button';btn.dataset.applyStrategy=name;btn.dataset.snapshot=r.source_utc;
    }
   }else add('p','Waiting for a verified Free Hit squad. Check chip availability before the deadline.');
  }
 }
 text('[data-transfer-week]',gw?`PLANNING FOR GW${gw}`:'TRANSFER PLANNING');
 text('[data-transfer-help]',due?'Choose a one-week squad. Your permanent squad returns afterwards.':d.confirmed_wildcard&&mode==='compare'?'Future strategies use your confirmed Wildcard squad.':MODES[mode][1]);
 const ft=d.free_transfers_remaining_next_gw??a.free_transfers_remaining,bank=d.current_bank??d.me?.bank;
 text('[data-transfer-budget]',[ft!=null?`${ft} free transfer${Number(ft)===1?'':'s'} available`:null,bank!=null?`£${Number(bank).toFixed(1)}m in bank`:null].filter(Boolean).join(' · '));
 nav.querySelectorAll('[data-transfer-mode]').forEach(b=>{const value=String(b.dataset.transferMode===mode);if(b.getAttribute('aria-pressed')!==value)b.setAttribute('aria-pressed',value)});
 [...view.children].filter(el=>el!==host).forEach(el=>setGroup(el,group(el,!!signal,!!portfolio)));
 [...host.children].forEach(el=>setGroup(el,group(el,!!signal,!!portfolio)));
 // The brief's legacy metrics duplicate the heuristic leader and otherwise lack a stable selector.
 if(due)[...view.children,...host.children].filter(el=>el.matches('[data-decision-signal],#transfer-timing,[data-ft-portfolio]')).forEach(el=>setGroup(el,'obsolete'));
 if(signal)[...host.children].filter(el=>/IMPACT OF RECOMMENDED TRANSFER|WHAT THE MODEL IMPROVES/.test(q('.eyebrow',el)?.textContent||'')).forEach(el=>setGroup(el,'obsolete'));
}
let latestReview;
function updateAlignment(d,nav,view){
 const review=latestReview, syn=d.decision_synthesis, a=syn?.current_action;
 const gw=d.next_gw, summary=q('[data-alignment]',nav);
 const panel=q('[data-strategy-review]',view);
 if(d.confirmed_wildcard){
  if(review&&!review.locked_wildcard)panel?.remove();
  const msg='GW'+gw+' Wildcard recorded · review your XI, bench and captain in Pick Team.';
  if(summary.textContent!==msg)summary.textContent=msg;
  summary.hidden=mode!=='decision';return;
 }
 if(review && review.next_gw!==gw)panel?.remove();
 const entries=distinctStrategies(review?.risk?.picks||{});
 const normal=s=>s.normalize('NFC').replace(/\s*(?:→|->)\s*/g,'→').trim().toLowerCase();
 const key=moves=>JSON.stringify(moves.map(normal).sort());
 const c=syn?.chips?.review;
 const active=c&&c.gw===gw&&c.source_utc===d.generated_at_utc&&c.source_utc===review?.source_utc;
 const moves=active?c.moves:a?.action==='TRANSFER'?(a.headline||'').split('+'):[];
 const ready=gw && review?.next_gw===gw && entries.length && syn?.next_gw===gw &&
   !a?.completed_transfer && (!c||active) && (active||a?.action==='HOLD'||(moves.length===a?.transfer_count && moves.every(m=>normal(m).includes('→'))));
 const chip=active?c.chip:syn?.chips?.action;
 const known=ready && !!chip;
 const matches=[];
 entries.forEach(([name,x],i)=>{
  const planned=x.moves.filter(m=>m.gw===gw).flatMap(m=>m.moves);
  const plannedChip=x.plan.find(p=>p.gw===gw && p.chip)?.chip||'HOLD';
  const chipSquad=x.plan.find(p=>p.gw===gw)?.squad;
  const sameSquad=!active||!['Wildcard','Free Hit'].includes(chip)||(
   chipSquad&&key(chipSquad)===key(c.squad.map(p=>p.name)));
  const match=known && sameSquad && key(planned)===key(moves) &&
   normal(chip).replace(/[ _-]/g,'')===normal(plannedChip).replace(/[ _-]/g,'');
  if(match)matches.push(name);
  const badge=panel?.querySelector('[data-match="'+i+'"]');
  if(badge)badge.hidden=!match;
 });
 const label=!known?'Strategy comparison unavailable':matches.length?
  'GW'+gw+(active?' chip review matches ':' decision matches ')+matches.length+' of '+entries.length+' plans · '+matches.join(' / '):
  'No listed plan matches the GW'+gw+' decision';
 if(summary.textContent!==label)summary.textContent=label;
 summary.hidden=mode!=='decision' || !review;
}
function showStrategies(review){
 let risk=review?.risk;
 const view=q('#view-transfer');
 if(!view||!risk||review.next_gw!==window.FPLCoreData?.next_gw)return;
 const panel=document.createElement('section');
 if(window.FPLCoreData?.confirmed_wildcard&&!review.locked_wildcard)return;
 review=prioritize(review,window.FPLCoreData);
 risk=review.risk;latestReview=review;window.FPLStrategyDraft?.setReview(review);
 if(!Object.keys(risk.picks).length){q('[data-strategy-review]',view)?.remove();render();return}
 panel.dataset.strategyReview='1';
 panel.className='dc-card';
 const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const percent=count=>(100*count/risk.trials).toFixed(1)+'%';
 const entries=distinctStrategies(risk.picks);
 const title=name=>escape(risk.picks[name]?.plan.find(t=>t.gw===review.next_gw&&t.chip==='Free Hit')?.strategy||name);
 let selected=risk.picks.Adaptive?'Adaptive':'Balanced';
 try{selected=localStorage.getItem('fplRiskPreference')||selected}catch{}
 selected=entries.find(e=>e[2].includes(selected))?.[0]||entries[0][0];
 const gap=n=>n===0?'level':Math.abs(n)+(n>0?' ahead':' behind');
 const opponents=(risk.opponents||[]).map(r=>{
  const latest=r.history.at(-1);
  const history=r.history.map(h=>`<p><b>GW${h.gw}</b> · ${gap(h.gap)} · ${escape(h.chip||'No chip')}<br>${h.arrivals===null?'Starting snapshot':h.arrivals.length?'In · '+h.arrivals.map(escape).join(', '):'No squad changes'}</p>`).join('');
  const possible=Object.entries(r.scenario).map(([gw,c])=>'GW'+gw+' '+escape(c)).join(' · ');
  return `<details style="padding:8px 0;border-top:1px solid #354760"><summary style="cursor:pointer">#${r.rank} ${escape(r.name)} · ${gap(latest.gap)} · ${r.remaining.length} chips left</summary>
   ${history}
   ${r.profile?`<p>Transfers in ${r.profile.active} of ${r.profile.sample} ordinary weeks · hits in ${r.profile.hits}</p>
   <p>Most frequent captain · ${r.profile.captain?escape(r.profile.captain[0])+' ('+r.profile.captain[1]+' weeks)':'No history'}</p>
   <p>Modelled transfer target · ${escape(r.profile.target||'Keep squad')}</p>`:''}
   ${r.restored?'<p>Free Hit ended. Projections use the pre-chip squad.</p>':''}
   <p><b>Available through GW${review.expiry}</b> · ${r.remaining.map(escape).join(', ')||'None'}</p>
   <p class="subtle">Possible chip plan · ${possible||'No chip projected'}</p></details>`;
 }).join('');
 const leader=risk.opponents?.find(r=>r.rank===1);
 function audit(){
  const a=risk.audit;
  if(!a?.weeks?.length)return '';
  return `<details style="margin:12px 0"><summary><b>Decision review · last three completed weeks</b></summary>
  <p>Across the archive, ${a.matches} transfers matched an earlier recommendation. Incoming players scored ${a.net>=0?'+':''}${a.net} points relative to those sold in the first week, before hits.</p>
  ${a.weeks.map(w=>`<p><b>GW${w.gw}</b> · ${escape(w.captain||'Captain unavailable')} ${w.points??'–'} pts before multiplier · bench ${w.bench??'–'} · hit cost ${w.hit}<br>${w.moves.map(m=>escape(m.route)+' ('+(m.delta>0?'+':'')+m.delta+')'+(m.matched?' ✓':'')).join('<br>')||'No recorded move'}</p>`).join('')}
  <small>✓ matches a saved recommendation. Player scores alone cannot establish your XI gain or the quality of a longer-term move.</small></details>`;
 }
 function strategyDetails(x){
  if(!x.captains?.length)return '';
  const best=key=>x.captains.reduce((a,b)=>key(b)>key(a)?b:a);
  const c=best(p=>p.first),safe=best(p=>-p.drop);
  const differential=x.captains.filter(p=>!p.leader).sort((a,b)=>b.points-a.points)[0];
  const bank=risk.picks['Bank transfers'];
  const swing=bank?((x.first-bank.first)*100/risk.trials).toFixed(1):null;
  const leverage=x.captains.filter(p=>!p.leader&&p.leverage!=null).sort((a,b)=>b.leverage-a.leverage)[0];
  const roll=x.after>review.starting_ft?'Adds a free transfer':'';
  return `<section style="border-top:1px solid #45617c;margin:12px 0;padding-top:10px">
  <details ${pointsFirst?'':'open'}><summary>League outlook · ${percent(x.first)} first by GW${review.through}</summary>
  ${x.season_first!=null?`<b>GW38 · estimated finish</b><p>First ${percent(x.season_first)} · top two ${percent(x.season_top_two)} · mean rank ${x.season_rank}</p>
  <small>After GW${review.through}, assumes equal scoring strength and resamples league swings from ${risk.history_size} archived weeks. Future fixtures and chips beyond the forecast are not modelled individually.</small>`:'<p>Season estimate needs eight complete league weeks.</p>'}
  </details><p>GW${review.next_gw} squad budget left · £${x.bank_after.toFixed(1)}m ${roll?' · '+roll:''}</p>
  ${bank&&x!==bank?`<p>Compared with banking · ${x.points>=bank.points?'+':''}${(x.points-bank.points).toFixed(1)} pts through GW${review.through} · ${x.after-bank.after} free transfers next week${pointsFirst?'':' · '+swing+' percentage points for first'}</p>`:''}
  <details><summary>Rival response scenarios</summary>${x.cover?`<details><summary>What if ${escape(risk.leader)} covers your pick?</summary><p>GW${review.next_gw+1} · ${escape(x.cover.outgoing)} → ${escape(x.cover.incoming)}. With rival rebuilds deferred, your chance of first by GW${review.through} changes from ${percent(x.first_by_scenario[0])} to ${percent(x.cover.first)}. This tests one affordable response using estimated funds.</p></details>`:''}
  <p>Chance of first by GW${review.through} if rivals each take one improving move where available and defer rebuilds · ${percent(x.response_first)}</p>
  </details><details><summary><b>Captaincy &amp; differentials · GW${review.next_gw}</b></summary>
  <p>Highest first-place chance · ${escape(c.name)}<br>Lowest drop risk · ${escape(safe.name)}<br>Best projected outside ${escape(risk.leader)}’s squad · ${escape(differential?.name||'None')}</p>
  ${leverage?`<p>Highest differential score outside the rival squad · ${escape(leverage.name)} (${leverage.leverage}). This multiplies projected points by the share of rivals without the player.</p>`:''}
  <small>Only your opening captain changes. First and drop are through GW${review.through}. Points are before multiplier. ★ marks the projected captain.</small>
  <div style="display:grid;grid-template-columns:minmax(0,1fr) repeat(3,auto);gap:8px;font-size:12px;margin:12px 0;overflow-wrap:anywhere"><b>Player</b><b>Pts</b><b>First</b><b>Drop</b>
  ${x.captains.map(p=>`<span>${p.default?'★ ':''}${escape(p.name)}<br><small>${p.owners}/${risk.opponents.length} rivals${p.elite?' · elite core':''}${p.availability<1?' · check news':''}</small></span><span>${p.points}</span><span>${percent(p.first)}</span><span>${percent(p.drop)}</span>`).join('')}</div></details>
  <p><b>Review after each deadline</b> · Recheck rival chips, squad overlap, prices and minutes before following later moves.</p></section>`;
 }
 const policy=risk.policy;
 const pointsFirst=policy && policy.win_weight<.5;
 const priority=policy?(policy.win_weight===0?'Points and flexibility':pointsFirst?'Points with some upside':'Winning the league'):'';
 const focus=policy?`<div style="border-left:3px solid #7ddded;padding-left:12px">
 <b>${title('Adaptive')} · ${title('Adaptive')==='Attack Strong'?'Free Hit':priority}</b>
 <p>${risk.gap>0?risk.gap+' points behind · '+policy.weeks_left+' GW left · '+policy.pace.toFixed(2)+' pts per GW to draw level':risk.gap===0?'Level on points':'Leading by '+Math.abs(risk.gap)+' points'}</p>
 <details><summary>How priorities change</summary>
 <p>${(100*policy.win_weight).toFixed(1)}% weight on winning at GW38. The rest goes to projected points after hits and transfer flexibility. This weight is a preference, not your chance of winning.</p>
 <p>Win odds gain weight from GW26 to GW38. Needing more than two points per remaining week brings some of that weight forward. Without a season forecast, only points and flexibility count.</p>
 <p>Each free transfer saved next week adds 0.4 to the planning score. Each saved at the end of the forecast adds 0.2 if there are later fixtures. This bonus fades over the final five weeks. It does not change the projected points shown.</p></details></div>`:'';
 const tracker=opponents?`<details style="margin:14px 0"><summary style="cursor:pointer;font-weight:700">Rival squads &amp; chips · through GW${risk.observed_gw}</summary>
 <p class="subtle">Gaps are relative to you. Each refresh uses published squads and scores. Future chip dates are simulations.</p>${opponents}</details>`:'';
 panel.innerHTML=`<p class="eyebrow">GW${review.next_gw}–${review.through} · Mini-league scenarios</p>
 <h3>Choose your strategy</h3>
 ${leader?'<p>'+escape(leader.name)+' · '+gap(leader.history.at(-1).gap)+' · '+leader.remaining.length+' chips left through GW'+review.expiry+'</p>':''}
 ${tracker}${audit()}
 ${focus}
 <p class="subtle">Through GW${review.through}, compare projected points, ${pointsFirst?'free transfers next week':'first-place odds'} and the risk of falling below rank ${risk.rank}. Green shows your preview. A tick marks matching GW${review.next_gw} transfers and chip use only.</p>
 <div style="display:grid;grid-template-columns:1fr repeat(3,auto);gap:8px;font-size:12px;align-items:center">
 <strong>Plan</strong><strong>Pts</strong><strong>${pointsFirst?'FT':'First'}</strong><strong>Drop</strong>
 ${entries.map(([name,x,names],i)=>`<button type="button" data-choice="${i}" style="font:inherit;font-weight:700;color:inherit;border:1px solid #49617e;border-radius:8px;text-align:left;padding:9px 5px">${names.length>1?'Consensus · '+title(name):title(name)}<small style="display:block;color:#bcecff;margin-top:4px">${x.opening_points!=null?'GW'+review.next_gw+' · '+x.opening_points.toFixed(1)+' pts · ':''}£${Number(x.bank_after).toFixed(1)}m spare</small><small hidden data-match="${i}" style="color:#bcecff"><br>✓ GW${review.next_gw} decision</small></button><span>${x.points.toFixed(1)}</span><span>${pointsFirst?x.after:percent(x.first)}</span><span>${percent(x.drop)}</span>`).join('')}</div>
 <div data-strategy-detail aria-live="polite"></div>
 ${risk.picks.Resilient?'<p class="subtle">Resilient picks the plan with the best first-place odds in its weaker rival scenario.</p>':''}
 <details><summary>How the odds are estimated</summary><p>${risk.count} shortlisted plans · ${risk.trials} shared simulations. Protect minimises rank loss, Balanced maximises points and Attack maximises first place at GW${review.through}. Where available, the model assumes a 50% chance of considering a rebuild. Otherwise it uses past transfer frequency to sample one possible move. Both scenarios model remaining Bench Boost and Triple Captain. Rival budgets are estimates. Later ordinary transfers and automatic substitutions are omitted. Small differences are uncertain.</p></details>`;
 function select(name){
  const x=risk.picks[name];
  panel.querySelectorAll('[data-choice]').forEach((b,i)=>{
   const active=entries[i][0]===name;
   b.setAttribute('aria-pressed',String(active));
   b.style.background=active?'#145e52':'#15253a';
  });
  const steps=[...x.plan,...x.moves].sort((a,b)=>a.gw-b.gw);
  for(let gw=review.next_gw;gw<=review.through;gw++){
   if(!steps.some(s=>s.gw===gw))steps.push({gw,moves:[review.locked_wildcard&&gw===review.next_gw?'Wildcard confirmed':gw>review.expiry?'Reassess next chip window':'Roll / review']});
  }
  steps.sort((a,b)=>a.gw-b.gw);
  let ft=review.starting_ft;
  const items=steps.map(step=>{
   const title=step.chip||step.moves.join(' + ');
   const names=step.squad||step.bench;
   const last=steps.filter(s=>s.gw===step.gw).at(-1)===step;
   if(last){
    const same=steps.filter(s=>s.gw===step.gw);
    const spent=x.moves.find(s=>s.gw===step.gw)?.moves.length||0;
    if(!(review.locked_wildcard&&step.gw===review.next_gw)&&!same.some(s=>['Free Hit','Wildcard'].includes(s.chip)))ft=Math.min(5,Math.max(0,ft-spent)+1);
   }
   const line='GW'+step.gw+' · '+escape(title)+(last?' <small>('+ft+' FT next)</small>':'');
   return names?`<details><summary>${line}</summary><p>${names.map(escape).join(', ')}</p></details>`:`<p>${line}</p>`;
  });
  if(steps[0]?.gw!==review.next_gw)items.unshift('<p>GW'+review.next_gw+' · Roll</p>');
  q('[data-strategy-detail]',panel).innerHTML=`<h3>${title(name)} · ${x.low}–${x.high} pts</h3>
  ${riskLines(x.plan.find(t=>t.gw===review.next_gw)).map(v=>'<p>'+escape(v)+'</p>').join('')}
  <p class="subtle">Middle 80% of simulated scores · ${x.hits} hit points</p>
  ${entries.find(e=>e[0]===name)[2].length>1?'<p>Same plan chosen by '+entries.find(e=>e[0]===name)[2].map(escape).join(', ')+'</p>':''}
  ${x.opening_points!=null && risk.picks.Adaptive && name!=='Adaptive'?'<p>Compared with Adaptive · GW'+review.next_gw+' '+(x.opening_points-risk.picks.Adaptive.opening_points).toFixed(2)+' pts · through GW'+review.through+' '+(x.points-risk.picks.Adaptive.points).toFixed(2)+' pts</p>':''}
  <h4>Provisional roadmap</h4>${items.join('')}
  ${strategyDetails(x)}
  <p>Free transfers · ${review.starting_ft} now → ${x.after} after GW${review.next_gw} → ${x.end} after GW${review.through}</p>
  <p>${x.shared}/15 shared with ${escape(risk.leader)}${x.elite==null?'':' · '+x.elite+' elite core picks'}</p>
  <details><summary>First-place odds by rival strategy</summary>${x.first_by_scenario?'<p><b>Chance of first by GW'+review.through+'</b><br>Rivals keep squads · '+percent(x.first_by_scenario[0])+'<br>Rivals consider rebuilds · '+percent(x.first_by_scenario[1])+'</p>':''}
  </details><p>Opening XI differentials against the leader · ${x.differentials.map(escape).join(', ')||'None'}</p>
  <button style="padding:12px;background:#12675b;color:white;border:1px solid #68d7bd;border-radius:10px;font-weight:700" type="button" data-snapshot="${escape(review.source_utc)}" ${review.locked_wildcard?'hidden':''} data-apply-strategy="${escape(name).replaceAll('"','&quot;')}">Use ${title(name)} as draft · Pick Team</button>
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


