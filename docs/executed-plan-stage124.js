(()=>{
const BUILD='executed-plan-stage124-20261026-5',PLAN_KEY='fplWorkingPlanV2',EXECUTED_KEY='fplExecutedPlanV1',POOL_URL='https://raw.githubusercontent.com/tlaw77/fpl/main/data/player_pool.json';
const q=(s,r=document)=>r.querySelector(s),n=(v,d=0)=>Number.isFinite(Number(v))?Number(v):d;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
const read=(key)=>{try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}};
const write=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}};
const moves=plan=>(Array.isArray(plan?.moves)?plan.moves:[]).filter(x=>x?.out&&x?.in);
const route=plan=>moves(plan).map(x=>`${x.out.player||'—'} → ${x.in.player||'—'}`).join(' + ');
const includes=(rows,ref)=>(rows||[]).some(x=>Number(ref?.player_id)&&Number(x.player_id)===Number(ref.player_id));
function officialApplied(data,receipt){const rows=data?.current_squad_next5||data?.squad_next5||[],ms=moves(receipt);return !!ms.length&&ms.every(x=>includes(rows,x.in)&&!includes(rows,x.out))}
function buildReceipt(data,plan,at=new Date().toISOString()){
 const ms=moves(plan),starting=n(data?.free_transfers_remaining_next_gw,data?.decision_synthesis?.current_action?.free_transfers_remaining),used=plan.chip==='Wildcard'?0:Math.min(starting,ms.length),hit=plan.chip==='Wildcard'?0:Math.max(0,ms.length-starting)*4;
 return{version:1,...(plan.chip==='Wildcard'?{chip:'Wildcard',strategy:plan.strategy,bank:plan.bank,entry:plan.entry,baseIds:plan.baseIds,squadIds:plan.squadIds}:{}),event:n(data?.next_gw),confirmed_at_utc:at,status:'awaiting-official',route:route(plan),starting_free_transfers:starting,free_transfers_used:used,free_transfers_remaining:starting-used,hit_cost:hit,moves:ms};
}
function completeDecision(data,receipt){
 if(receipt.chip==='Wildcard'){
  data.confirmed_wildcard={event:receipt.event,chip:'wildcard',strategy:receipt.strategy,estimated_bank:receipt.bank,free_transfers:receipt.starting_free_transfers,local:true};
  data.current_bank=receipt.bank;
  if(data.decision_synthesis)data.decision_synthesis.chips={action:'HOLD',reason:'Wildcard recorded',review:null};
 }
 const syn=data.decision_synthesis||(data.decision_synthesis={}),a=syn.current_action||(syn.current_action={});
 a.completed_transfer={event:receipt.event,route:receipt.route,transfer_count:receipt.moves.length,confirmed_at_utc:receipt.confirmed_at_utc,source:'local_execution_confirmation'};
 a.action='HOLD';a.headline='HOLD';a.reason=`${receipt.route} is registered as completed. Further moves are assessed separately.`;a.free_transfers_remaining=receipt.free_transfers_remaining;a.next_transfer_hit_cost=receipt.free_transfers_remaining>0?0:4;a.transfer_count=0;
 data.free_transfers_available_before_moves=receipt.starting_free_transfers;data.free_transfers_used_next_gw=receipt.free_transfers_used;data.free_transfers_remaining_next_gw=receipt.free_transfers_remaining;data.transfer_hits_already_incurred_next_gw=receipt.hit_cost;data.next_transfer_hit_cost=receipt.free_transfers_remaining>0?0:4;data.declared_transfer_overlay_status='local_confirmation_pending_official';
}
function isCurrentReceipt(data,receipt){return (!receipt?.entry||receipt.entry===data?.me?.entry_id)&&n(data?.next_gw)>0&&n(receipt?.event)===n(data.next_gw)}
function applyLocal(data,pool,receipt){
 if(data?.confirmed_wildcard||!isCurrentReceipt(data,receipt)||officialApplied(data,receipt))return data;
 if(receipt?.chip==='Wildcard'&&(data.current_squad_next5||[]).map(p=>p.player_id).sort((a,b)=>a-b).join(',')!==receipt.baseIds)return data;
 const base=data.current_squad_next5||data.squad_next5||[],api=window.FPLWorkingPlan;
 if(api?.apply){const applied=api.apply(base,pool?.players||[],receipt);if(applied.length===15){data.current_squad_next5=applied;data.current_squad_source='local_execution_confirmation'}}
 completeDecision(data,receipt);return data;
}
function reconcile(data){
 if(data.confirmed_wildcard)return read(EXECUTED_KEY)?.chip==='Wildcard'&&isCurrentReceipt(data,read(EXECUTED_KEY))?read(EXECUTED_KEY):null;
 const receipt=read(EXECUTED_KEY);if(!isCurrentReceipt(data,receipt))return null;
 const completed=data?.decision_synthesis?.current_action?.completed_transfer;
 if(data.current_squad_source!=='local_execution_confirmation'&&(officialApplied(data,receipt)||(completed&&completed.source!=='local_execution_confirmation'&&Number(completed.event)===Number(receipt.event)&&completed.route===receipt.route))){
  receipt.status='officially-reconciled';receipt.reconciled_at_utc=new Date().toISOString();write(EXECUTED_KEY,receipt);if(read(PLAN_KEY)?.version!=='strategy-v1')localStorage.removeItem(PLAN_KEY);return receipt;
 }
 return receipt;
}
function adoptOfficialPlan(data){if(data?.current_squad_source==='local_execution_confirmation')return null;const plan=read(PLAN_KEY);if(plan?.version==="strategy-v1"||!moves(plan).length||!officialApplied(data,plan))return null;const receipt=buildReceipt(data,plan);receipt.status='officially-reconciled';receipt.reconciled_at_utc=new Date().toISOString();write(EXECUTED_KEY,receipt);localStorage.removeItem(PLAN_KEY);return receipt}
let pool=null,loading=null;
function loadPool(){if(pool)return Promise.resolve(pool);if(window.FPLPlayerPoolData){pool=window.FPLPlayerPoolData;return Promise.resolve(pool)}if(loading)return loading;loading=fetch(`${POOL_URL}?ep124=${Date.now()}`,{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null).then(x=>{pool=x;if(x)window.FPLPlayerPoolData=x;return x}).finally(()=>loading=null);return loading}
async function confirmPlan(){
 const data=window.FPLCoreData||{},plan=read(PLAN_KEY),ms=moves(plan);if(data.confirmed_wildcard||!ms.length)return;
 if(plan?.version==='strategy-v1'){
  if(plan.chip!=='Wildcard'||!window.FPLStrategyDraft?.active())return;
  if(!window.confirm('Already activated your GW'+plan.event+' Wildcard and saved these '+ms.length+' changes in FPL?\\n\\n'+route(plan)+'\\n\\nRecord on this device only. This will not submit anything to FPL.'))return;
  const receipt=buildReceipt(data,plan);
  if(!write(EXECUTED_KEY,receipt)){window.alert('Confirmation could not be saved.');return}
  localStorage.removeItem(PLAN_KEY);
  applyLocal(data,{players:window.FPLTransferBudget?.catalog?.()||[]},receipt);
  window.dispatchEvent(new CustomEvent('fplSafePlanUpdated',{detail:receipt}));
  location.reload();return;
 }
 if(!window.confirm(`Confirm these transfers were completed in FPL?\n\n${route(plan)}\n\nThis records the move in the app; it does not submit a transfer to FPL.`))return;
 const receipt=buildReceipt(data,plan);if(!write(EXECUTED_KEY,receipt))return;
 await loadPool();applyLocal(data,pool,receipt);window.dispatchEvent(new CustomEvent('fplTransferExecuted',{detail:receipt}));window.dispatchEvent(new CustomEvent('fplSafePlanUpdated',{detail:receipt}));render();
}
function effectiveData(data,poolData){const result=JSON.parse(JSON.stringify(data||{})),receipt=read(EXECUTED_KEY);return applyLocal(result,poolData||window.FPLPlayerPoolData,receipt)}
function currentReceipt(data){const receipt=read(EXECUTED_KEY);return isCurrentReceipt(data,receipt)?receipt:null}
function clearLocal(){if(!window.confirm('Remove only the app confirmation? This cannot undo transfers already made in FPL.'))return;localStorage.removeItem(EXECUTED_KEY);location.reload()}
function draftMismatch(data,plan){const recommended=window.FPLActiveDecisionSignal?.fromSynthesis(data?.decision_synthesis||{})?.route;return !!moves(plan).length&&!!recommended&&recommended!=='—'&&route(plan)!==recommended}
function render(){
 const view=q('#view-transfer'),host=q('#dc-transfer-view',view);if(!view||!host)return;q('[data-executed-plan]',view)?.remove();
 const data=window.FPLCoreData||{};if(data.confirmed_wildcard)return;let receipt=reconcile(data)||adoptOfficialPlan(data);const plan=read(PLAN_KEY),ms=moves(plan);if(plan?.version==='strategy-v1'){
 const sec=document.createElement('section');sec.className='dc-card ep124';sec.dataset.executedPlan='1';
 sec.innerHTML='<p class="eyebrow">GW'+esc(plan.event)+' · DRAFT ONLY</p><h3>'+esc(plan.strategy)+' · '+esc(plan.chip||'Ordinary plan')+'</h3><button type="button">Open draft in Pick Team</button>';
 if(plan.chip==='Wildcard'){const b=document.createElement('button');b.type='button';b.textContent='Record Wildcard as played';b.onclick=confirmPlan;sec.append(b)}
 sec.querySelector('button').onclick=()=>q('#decision-nav button[data-view="team"]')?.click();host.prepend(sec);return;
 }
 if(!receipt&&!ms.length)return;
 const sec=document.createElement('section');sec.className=`dc-card ep124 ${receipt?'confirmed':'ready'}`;sec.dataset.executedPlan='1';
 if(receipt){const synced=receipt.status==='officially-reconciled';sec.innerHTML=`<div class="ep124-head"><div><p class="eyebrow">TRANSFER RECEIPT · GW${esc(receipt.event)}</p><h3>${synced?'Transfers confirmed by FPL':'Transfers registered in this app'}</h3></div><span>${synced?'SYNCED ✓':'APPLIED LOCALLY ✓'}</span></div><strong class="ep124-route">${esc(receipt.route)}</strong><p>${synced?'The official squad now contains these moves. The temporary working plan has been cleared.':'Your effective squad, transfer bank and completed-plan state update immediately on this device. The scheduled data refresh will reconcile it with FPL automatically.'}</p><div class="ep124-stats"><span><b>${receipt.moves.length}</b> made</span><span><b>${receipt.free_transfers_remaining}</b> FT left</span><span><b>${receipt.hit_cost?`−${receipt.hit_cost}`:'0'}</b> hit</span></div>${synced?'':`<button type="button" data-ep-correct>Correct this confirmation</button>`}`}
 else {const mismatch=draftMismatch(data,plan);sec.innerHTML=`<div class="ep124-head"><div><p class="eyebrow">${mismatch?'SAVED DRAFT · DIFFERENT ROUTE':'YOUR SELECTED DRAFT'}</p><h3>Made these transfers in FPL?</h3></div><span>${ms.length} MOVE${ms.length===1?'':'S'}</span></div><strong class="ep124-route">${esc(route(plan))}</strong>${mismatch?'<p role="status"><b>This saved draft differs from the current recommendation above.</b> To use that recommendation, select “Use this route as my draft” first. The confirmation below records only the route shown here.</p>':''}<p>Confirm only after completing the moves in the official FPL app. This locks the full route as completed here and starts planning from the new squad immediately.</p><button type="button" data-ep-confirm>Confirm this saved route was made</button>`;}
 const portfolio=q('[data-ft-portfolio]',view);if(portfolio)portfolio.insertAdjacentElement('beforebegin',sec);else host.prepend(sec);q('[data-ep-confirm]',sec)?.addEventListener('click',confirmPlan);q('[data-ep-correct]',sec)?.addEventListener('click',clearLocal);document.documentElement.dataset.executedPlanBuild=BUILD;
}

function renderTeamStatus(){
 const host=q('#dc-team-view'),data=window.FPLCoreData||{};if(!host)return;
 if(data.confirmed_wildcard){q('[data-executed-team-status]',host)?.remove();return}
 const receipt=currentReceipt(data),completed=data.decision_synthesis?.current_action?.completed_transfer,done=receipt||(Number(completed?.event)===Number(data.next_gw)?completed:null),draft=read(PLAN_KEY);
 if(draft?.version==='strategy-v1'||(!done&&!moves(draft).length)){q('[data-executed-team-status]',host)?.remove();return}
 const routeText=done?.route||route(draft);
 const markup=done?`<p class="eyebrow">EXECUTED TRANSFERS · GW${esc(data.next_gw)}</p><h3>${esc(routeText)}</h3><p>Recorded as completed. These players are part of your squad; further news is for lineup selection and additional-move reviews.</p><small>${receipt?'Saved on this device; shared calculations update after the data refresh.':'Included in the shared calculation snapshot.'}</small>`:`<p class="eyebrow">DRAFT ONLY · NOT RECORDED AS EXECUTED</p><h3>${esc(routeText)}</h3><p>If you have already made these exact moves in FPL, record them here.</p><button type="button" data-team-confirm>Record these transfers as executed</button>`;
 let sec=q('[data-executed-team-status]',host);if(!sec){sec=document.createElement('section');sec.className='dc-card ep124';sec.dataset.executedTeamStatus='1';host.prepend(sec)}
 if(sec._receiptMarkup!==markup){sec._receiptMarkup=markup;sec.innerHTML=markup;q('[data-team-confirm]',sec)?.addEventListener('click',confirmPlan)}
}

function hydrate(){const data=window.FPLCoreData;if(!data)return;
 if(data.confirmed_wildcard){render();return}const receipt=reconcile(data);if(receipt&&receipt.status!=='officially-reconciled')loadPool().then(p=>{applyLocal(data,p,receipt);render();window.dispatchEvent(new CustomEvent('fplSafePlanUpdated',{detail:receipt}))});else render()}
function run(){[80,300,800].forEach(ms=>setTimeout(()=>{hydrate();renderTeamStatus()},ms))}
function bind(){
 window.addEventListener('fplCoreDataReady',()=>{
 const d=window.FPLCoreData,r=read(EXECUTED_KEY);
 if(r?.chip==='Wildcard'&&d&&!d.confirmed_wildcard)applyLocal(d,{players:[]},r);
 });
 run();window.addEventListener('fplViewSettled',e=>{if(e.detail?.viewName==='team')setTimeout(renderTeamStatus,150)});q('#decision-nav button[data-view="team"]')?.addEventListener('click',()=>{[200,1000,2500].forEach(ms=>setTimeout(renderTeamStatus,ms))});window.addEventListener('fplCoreDataReady',run,{passive:true});window.addEventListener('fplSafePlanUpdated',()=>setTimeout(()=>{render();renderTeamStatus()},40),{passive:true});q('#decision-nav button[data-view="transfer"]')?.addEventListener('click',()=>setTimeout(render,80),{passive:true})}
window.FPLExecutedPlan={confirmPlan,clearLocal,PLAN_KEY,EXECUTED_KEY,buildReceipt,officialApplied,isCurrentReceipt,applyLocal,reconcile,adoptOfficialPlan,draftMismatch,effectiveData,currentReceipt};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();
