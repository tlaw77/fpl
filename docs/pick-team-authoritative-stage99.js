(()=>{
const BUILD='pick-team-authoritative-stage99-20261026-3';
const BASE='https://raw.githubusercontent.com/tlaw77/fpl/main/data/';
const PLAN_KEY='fplWorkingPlanV2';
const q=(s,r=document)=>r.querySelector(s), n=(v,d=0)=>Number.isFinite(Number(v))?Number(v):d;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
let loading=null;
async function get(name){try{const r=await fetch(`${BASE}${name}?a99=${Date.now()}`,{cache:'no-store'});return r.ok?await r.json():null}catch{return null}}
function posOrder(p){return {GKP:0,DEF:1,MID:2,FWD:3}[p?.position]??9}
function firstFixture(p){return (p?.fixtures||[])[0]||null}
function fixtureText(p){const f=firstFixture(p);return f?`${String(f.opponent||'').slice(0,3).toUpperCase()} ${f.venue||''} · FDR ${n(f.difficulty,3)}`:'Fixture pending'}
function fdrClass(v){return `fdr-${Math.max(1,Math.min(5,n(v,3)))}`}
function fixtureStrip(p){const fs=(p?.fixtures||[]).slice(0,3);return `<div class="pitch-fdrs">${[0,1,2].map(i=>{const f=fs[i];return f?`<span class="pitch-fdr ${fdrClass(f.difficulty)}"><b>GW${esc(f.gw||'—')}</b> ${esc(String(f.opponent||'').slice(0,3).toUpperCase())} ${esc(f.venue||'')}</span>`:'<span class="pitch-fdr empty">—</span>'}).join('')}</div>`}
const KIT={'Arsenal':['solid','#e30613','#fff','ARS'],'Aston Villa':['sleeves','#6a1538','#95c8e8','AVL'],'Bournemouth':['stripes','#d71920','#111','BOU'],'Brentford':['stripes','#e30613','#fff','BRE'],'Brighton':['stripes','#0057b8','#fff','BHA'],'Chelsea':['solid','#034694','#fff','CHE'],'Coventry City':['solid','#6ec6e8','#fff','COV'],'Crystal Palace':['stripes','#1b458f','#c4122e','CRY'],'Everton':['solid','#003399','#fff','EVE'],'Fulham':['solid','#fff','#111','FUL'],'Ipswich Town':['solid','#0054a6','#fff','IPS'],'Leeds':['solid','#fff','#1d428a','LEE'],'Liverpool':['solid','#c8102e','#fff','LIV'],'Man City':['solid','#6cabdd','#fff','MCI'],'Man Utd':['solid','#da291c','#111','MUN'],'Newcastle':['stripes','#fff','#111','NEW'],"Nott'm Forest":['solid','#d00','#fff','NFO'],'Sunderland':['stripes','#eb172b','#fff','SUN'],'Spurs':['sleeves','#fff','#132257','TOT'],'Tottenham':['sleeves','#fff','#132257','TOT'],'West Ham':['sleeves','#7a263a','#1bb1e7','WHU'],'Wolves':['solid','#fdb913','#111','WOL']};
function shirt(p){const [pattern,c1,c2,code]=KIT[p?.club]||['solid','#cbd5e1','#475569',String(p?.club||'CLB').replace(/[^A-Za-z]/g,'').slice(0,3).toUpperCase()||'CLB'];return `<div class="pitch-shirt kit-${pattern}" style="--kit1:${c1};--kit2:${c2}"><span>${esc(code)}</span></div>`}
function exposureMap(latest){return new Map((latest?.player_exposure||[]).map(x=>[Number(x.player_id),x]))}
function exposure(p,map){const x=map.get(Number(p?.player_id))||{},eo=n(x.effective_ownership_pct??x.ownership_pct??p?.effective_ownership_pct??p?.ownership_pct);return {eo,role:eo>=75?'shield':eo>=40?'neutral':'leverage'}}
function minutesNote(p){const m=p?.minutes_review;if(!m||m.status!=='observed')return '<small>Recent league minutes unverified</small>';return `<small>PL minutes: ${esc((m.recent_minutes||[]).join(' / '))} · ~${n(m.expected_minutes).toFixed(0)} expected · ${esc(m.risk)} participation risk</small>`}
function pitchPlayer(p,capId,vcId,expMap){const id=Number(p?.player_id||0),tag=id===capId?'C':id===vcId?'VC':'',ex=exposure(p,expMap),icon=ex.role==='shield'?'🛡':ex.role==='leverage'?'🎯':'•';return `<div class="a99-pitch-player role-${ex.role}"><span class="a99-exposure" title="${esc(ex.role)} · ${ex.eo.toFixed(0)}% EO">${icon}</span>${shirt(p)}<div class="a99-player-name">${tag?`<i class="${tag==='C'?'cap':'vice'}">${tag}</i>`:''}<strong>${esc(p?.player||'—')}</strong></div><small>${esc(fixtureText(p))}</small><em>£${n(p?.price).toFixed(1)}m</em>${fixtureStrip(p)}${minutesNote(p)}</div>`}
function benchTile(p,reason){const close=reason&&Math.abs(n(reason.edge,99))<=.35,hasReason=!!reason,points=hasReason?`${n(reason.expected_points).toFixed(2)} xPts`:'';return `<details class="a99-bench-player${close?' close':''}"><summary><div class="a99-bench-identity"><strong>${esc(p?.player||'—')}</strong><span>${esc(p?.club||'')} · ${esc(p?.position||'')} · ${esc(fixtureText(p))}</span></div><div class="a99-bench-metrics">${points?`<b>${points}</b>`:''}<em>£${n(p?.price).toFixed(1)}m</em></div></summary>${hasReason?`<div class="a99-bench-reason">${reason.edge_player?`<div class="a99-edge">Final ${esc(reason.position)} place: <strong>${esc(reason.edge_player)}</strong> ${n(reason.edge_expected_points).toFixed(2)} xPts · ${close?'CLOSE CALL':`+${n(reason.edge).toFixed(2)}`}</div>`:''}<ul>${(reason.reasons||[]).map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:'<div class="a99-bench-reason a99-await">Detailed selection reasoning will appear after the next model refresh.</div>'}</details>`}
function row(label,players,capId,vcId,expMap){return `<div class="a99-pitch-row"><span class="a99-row-label">${label}</span><div class="a99-pitch-row-players">${players.map(p=>pitchPlayer(p,capId,vcId,expMap)).join('')}</div></div>`}
function rationale(review){const rows=Array.isArray(review?.selection_rationale)?review.selection_rationale:[];if(!rows.length)return `<div class="a99-await">Detailed XI explanations will appear after the next model refresh.</div>`;return rows.map(r=>{const close=Math.abs(n(r.edge,99))<=.35;return `<div class="a99-rationale-row ${close?'close':''}"><div class="a99-rationale-head"><div><strong>${esc(r.player||'—')}</strong><span>${esc(r.position||'')} · bench</span></div><b>${n(r.expected_points).toFixed(2)} xPts</b></div>${r.edge_player?`<div class="a99-edge">Final ${esc(r.position)} place: <strong>${esc(r.edge_player)}</strong> ${n(r.edge_expected_points).toFixed(2)} xPts · ${close?'CLOSE CALL':`+${n(r.edge).toFixed(2)}`}</div>`:''}<ul>${(r.reasons||[]).map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`}).join('')}
function captainRationale(review){const c=review?.captain||{},v=review?.vice_captain||{};return `<div class="a99-cap-head"><div><strong>${esc(c.player||'—')} · C</strong><span>${n(c.expected_points).toFixed(2)} xPts · captain score ${n(c.captaincy_score).toFixed(2)}</span></div>${review?.confidence?`<b>${esc(review.confidence)}% confidence</b>`:''}</div><ul>${(c.reasons||[]).map(x=>`<li>${esc(x)}</li>`).join('')}</ul>${v?.player?`<div class="a99-vice">Vice: <strong>${esc(v.player)}</strong> · ${n(v.expected_points).toFixed(2)} xPts · gap ${n(review?.score_edge_to_second).toFixed(2)}</div>`:''}`}
function completedTransfer(latest){const a=latest?.decision_synthesis?.current_action||{},c=a.completed_transfer;if(c&&Number(c.event)===Number(latest?.next_gw))return c;return null}
function transferContext(latest){const c=completedTransfer(latest);if(!c)return'';return `<div class="a99-transfer-context"><span>GW${esc(c.event||latest?.next_gw||'—')} squad includes</span><strong>${esc(c.route||'completed transfer')}</strong><b>APPLIED ✓</b></div>`}
function workingPlan(){try{return JSON.parse(localStorage.getItem(PLAN_KEY)||'null')}catch{return null}}
function effectiveSquad(base,poolRows,plan=workingPlan()){
 const rows=Array.isArray(base)?base:[],api=window.FPLWorkingPlan;
 if(!api?.pending?.(rows,plan))return rows.map(x=>({...x}));
 return api.apply(rows,[...(poolRows||[]),...rows],plan);
}
function optimizeTransfers(review,squad){
 const scores=review.transfer_projections;
 if(!scores||squad.length!==15||squad.some(p=>!scores[p.player_id]))return null;
 const ranked=squad.map(p=>({...p,...scores[p.player_id]})).sort((a,b)=>b.expected_points-a.expected_points);
 const position=pos=>ranked.filter(p=>p.position===pos);
 let best=[],total=-Infinity;
 for(let defenders=3;defenders<=5;defenders++){
   for(let mids=2;mids<=5;mids++){
     const forwards=10-defenders-mids;
     if(forwards<1||forwards>3)continue;
     const xi=[...position('GKP').slice(0,1),...position('DEF').slice(0,defenders),...position('MID').slice(0,mids),...position('FWD').slice(0,forwards)];
     const sum=xi.reduce((points,p)=>points+p.expected_points,0);
     if(xi.length===11&&sum>total){best=xi;total=sum}
   }
 }
 if(!best.length)return null;
 const bench=ranked.filter(p=>!best.includes(p)).sort((a,b)=>Number(a.position==='GKP')-Number(b.position==='GKP'));
 const shortlist=[...best].sort((a,b)=>b.captaincy_score-a.captaincy_score);
 return {...review,recommended_xi_ids:best.map(p=>p.player_id),bench_order_ids:bench.map(p=>p.player_id),xi_projection:best,
   selection_rationale:bench.map(p=>({...p,reasons:['Highest projected legal XI selected from the updated squad.']})),
   captain:shortlist[0],vice_captain:shortlist[1],shortlist,confidence:null,score_edge_to_second:shortlist[0].captaincy_score-shortlist[1].captaincy_score};
}
function render(latest,review,pool){
 latest=window.FPLExecutedPlan?.effectiveData(latest,pool)||latest;
 const host=q('#dc-team-view');if(!host)return;
 if(review?.status!=='SUCCESS'||(review.next_gw&&Number(review.next_gw)!==Number(latest?.next_gw))){
   host.querySelector('[data-authoritative-pick-team]')?.remove();
   return;
 }
 const modelIds=(review.recommended_xi_ids||[]).map(Number);if(modelIds.length!==11)return;
 const baseRows=latest?.current_squad_next5||latest?.squad_next5||latest?.current_squad||latest?.squad||[];
 const strategy=window.FPLStrategyDraft?.active(),receipt=strategy?null:window.FPLExecutedPlan?.currentReceipt(latest),working=window.FPLWorkingPlan,selected=[...(working?.moves?.(receipt)||[]),...(working?.moves?.(workingPlan())||[])];
 const hasDraft=!!working?.pending?.(baseRows,workingPlan());
 // Draft transfers inherit their outgoing player's slot; this is not a model rerun.
 const substitute=id=>{return (hasDraft||receipt)?selected.reduce((slot,move)=>Number(move.out?.player_id)===slot?Number(move.in?.player_id)||slot:slot,id):id};

 const base=baseRows;
 const poolRows=pool?.players||[],squad=effectiveSquad(base,poolRows).map(p=>({...p,minutes_review:poolRows.find(x=>Number(x.player_id)===Number(p.player_id))?.minutes_review})),squadById=new Map(squad.map(x=>[Number(x.player_id),x]));
 const modelSquad=new Set([...modelIds,...(review.bench_order_ids||[]).map(Number)]);
 const optimized=strategy||squad.some(p=>!modelSquad.has(Number(p.player_id)))?optimizeTransfers(review,squad):null;
 if(optimized)review=optimized;
 const ids=optimized?review.recommended_xi_ids:modelIds.map(substitute);
 const xi=ids.map(id=>squadById.get(id)).filter(Boolean),old=host.querySelector('[data-authoritative-pick-team]');
 // A model XI can contain a proposed transfer that the user has not selected. In that
 // case leave the client-side squad view authoritative instead of creating a 16-player
 // hybrid with the proposed player plus the outgoing player still on the bench.
 if(squad.length!==15||xi.length!==11){old?.remove();host.querySelectorAll('.pitch-panel,.pitch-bench-panel,.selection-rationale').forEach(el=>el.style.removeProperty('display'));return}
 const idSet=new Set(ids),benchByModel=(review?.bench_order_ids||[]).map(Number).map(substitute),benchRaw=squad.filter(x=>!idSet.has(Number(x.player_id))),ordered=benchByModel.map(id=>squadById.get(id)).filter(p=>p&&!idSet.has(Number(p.player_id))),orderedIds=new Set(ordered.map(p=>Number(p.player_id))),bench=[...ordered,...benchRaw.filter(p=>!orderedIds.has(Number(p.player_id))).sort((a,b)=>posOrder(a)-posOrder(b))];
 const by={GKP:[],DEF:[],MID:[],FWD:[]};xi.forEach(p=>by[p.position]?.push(p));
 const formation=['DEF','MID','FWD'].map(pos=>by[pos].length).join('-');
 const captainReview=window.FPLCaptaincyForXI?.(review,xi)||review;
 const capId=Number(captainReview?.captain?.player_id||0),vcId=Number(captainReview?.vice_captain?.player_id||0);
 const cap=squadById.get(capId)||review.captain||{},vc=squadById.get(vcId)||review.vice_captain||{},expMap=exposureMap(latest);
 const benchValue=bench.reduce((s,p)=>s+n(p?.price),0),bank=n(strategy?.bank??latest?.current_bank??latest?.me?.bank),reasonByPlayer=new Map((review?.selection_rationale||[]).map(r=>[String(r.player||'').trim().toLowerCase(),r]));
 old?.remove();
 const sec=document.createElement('section');sec.className='a99-card';sec.dataset.authoritativePickTeam='1';sec.pickTeamReview=review;
 sec.innerHTML=`<div class="a99-head"><div><p class="eyebrow">${strategy?esc(strategy.strategy+' · '+(strategy.chip||'Draft')):receipt?'PICK TEAM · CONFIRMED SQUAD':hasDraft?'PICK TEAM · WORKING DRAFT':'PICK TEAM · AUTHORITATIVE'}</p><h2>${esc(formation)} · GW${esc(review.next_gw||latest?.next_gw||'—')}</h2><p>${esc(cap.player||'—')} captain · ${esc(vc.player||'—')} vice</p></div><span>${receipt?'UPDATED SQUAD':hasDraft?'DRAFT XI':'MODEL XI'}</span></div>${hasDraft&&!optimized?'<div class="a99-transfer-context"><strong>Working transfer draft</strong><span>Your chosen incoming players inherit outgoing players\' squad slots. This is not a recalculated model XI.</span></div>':''}${strategy?'':transferContext(latest)}<div class="a99-pitch"><div class="a99-pitch-lines"></div>${row('GK',by.GKP,capId,vcId,expMap)}${row('DEF',by.DEF,capId,vcId,expMap)}${row('MID',by.MID,capId,vcId,expMap)}${row('FWD',by.FWD,capId,vcId,expMap)}</div><div class="a99-legend"><span>🛡 shield</span><span>• neutral</span><span>🎯 leverage</span><span>EO relative to your league</span></div><div class="a99-bench"><div class="a99-bench-head"><div><p class="a99-label">BENCH · TAP FOR WHY</p><small>Selection reasoning is layered into each player</small></div><span>£${benchValue.toFixed(1)}m bench · £${bank.toFixed(1)}m bank</span></div>${bench.map(p=>benchTile(p,reasonByPlayer.get(String(p?.player||'').trim().toLowerCase()))).join('')}</div><details class="a99-explain"><summary>Captaincy summary</summary><div class="a99-explain-body">${captainRationale(captainReview)}</div></details><details><summary>Why this is authoritative</summary><p>${optimized?'The updated squad was ranked using calibrated gameweek projections across every legal formation.':'Selection uses the latest available gameweek model.'}</p></details>`;
 const mode=host.querySelector('[data-global-phase-strip]');if(mode)mode.insertAdjacentElement('afterend',sec);else host.prepend(sec);
 // Only suppress stale primary selection visuals. Complementary evidence survives.
 if(sec.isConnected&&sec.querySelectorAll('.a99-pitch-player').length===11){host.querySelectorAll('.pitch-panel,.pitch-bench-panel,.selection-rationale').forEach(el=>{if(!sec.contains(el))el.style.display='none'});host.querySelectorAll('.pitch-impact,.captain-rationale,[data-consolidation-group="gw-selection"]').forEach(el=>el.style.removeProperty('display'));}
 document.documentElement.dataset.pickTeamAuthoritativeBuild=BUILD;
}
async function run(){if(loading)return loading;loading=Promise.all([get('latest.json'),get('captaincy_review.json'),get('player_pool.json')]).then(([l,r,p])=>render(window.FPLCoreData||l,r,p)).finally(()=>loading=null);return loading}
function bind(){q('#decision-nav button[data-view="team"]')?.addEventListener('click',()=>setTimeout(run,80),{passive:true});window.addEventListener('fplCoreDataReady',()=>{if(q('.dashboard-view.active')?.id==='view-team')setTimeout(run,120)},{passive:true});window.addEventListener('fplViewSettled',e=>{if(e.detail?.viewName==='team')setTimeout(run,80)},{passive:true});window.addEventListener('fplSafePlanUpdated',()=>{if(q('.dashboard-view.active')?.id==='view-team')setTimeout(run,80)},{passive:true});if(q('.dashboard-view.active')?.id==='view-team')run()}
window.FPLPickTeamAuthoritativeTest={effectiveSquad};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();
