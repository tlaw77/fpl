(()=>{
const BUILD='captaincy-review-stage65-20261026-4';
const URL='https://raw.githubusercontent.com/tlaw77/fpl/main/data/captaincy_review.json';
const TC_URL='https://raw.githubusercontent.com/tlaw77/fpl/main/data/triple_captain_review.json';
let data=null,tc=null,observer=null,timer=null,applying=false;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
const n=(v,d=0)=>Number.isFinite(Number(v))?Number(v):d;
const clean=s=>String(s||'').replace(/YOUR IN/gi,'').replace(/\s+/g,' ').trim().toLowerCase();

function forXI(review,players){
 const ids=new Set(players.map(p=>Number(p.player_id)).filter(Boolean)),names=new Set(players.map(p=>clean(p.player)));
 const eligible=c=>c&&(ids.has(Number(c.player_id))||names.has(clean(c.player)));
 const seen=new Set(),shortlist=[...(review.shortlist||[]),review.captain,review.vice_captain].filter(c=>{if(!eligible(c))return false;const key=c.player_id||clean(c.player);if(seen.has(key))return false;seen.add(key);return true});
 const changed=!eligible(review.captain)||!eligible(review.vice_captain);
 const captain=shortlist[0]||null,vice_captain=shortlist[1]||null;
 const edge=captain&&vice_captain?Math.max(0,n(captain.captaincy_score)-n(vice_captain.captaincy_score)):0;
 return {...review,captain,vice_captain,shortlist:shortlist.map(c=>({...c,gap_to_leader:Math.max(0,n(captain?.captaincy_score)-n(c.captaincy_score))})),score_edge_to_second:edge,confidence:changed?null:review.confidence,draftAdjusted:changed,unranked:players.filter(p=>!(review.xi_projection||[]).some(c=>Number(c.player_id)===Number(p.player_id)||clean(c.player)===clean(p.player)))};
}
function playerLabel(el){if(!el)return '';const copy=el.cloneNode(true);copy.querySelectorAll('i.cap,i.vice').forEach(x=>x.remove());return clean(copy.textContent)}
function displayedReview(host){
 const authoritative=host.querySelector('[data-authoritative-pick-team]');
 const cards=authoritative?authoritative.querySelectorAll('.a99-pitch-player'):host.querySelectorAll('.fpl-pitch .pitch-player-card');
 const players=[...cards].map(card=>({player_id:Number(card.dataset.playerId||0),player:card.querySelector('.a99-player-name strong')?.textContent||playerLabel(card.querySelector('.pitch-name'))}));
 return players.length?forXI(authoritative?.pickTeamReview||data,players):null;
}
window.FPLCaptaincyForXI=forXI;

function row(c,i){const edge=n(c.gap_to_leader);return `<div class="captain-review-row ${i===0?'leader':''}"><div><strong>${i===0?'C':i===1?'V':`#${i+1}`} · ${esc(c.player)}</strong><span>${esc(c.club)} · ${esc(c.opponent||'—')} ${esc(c.venue||'')} · FDR ${n(c.fixture_difficulty).toFixed(0)}</span></div><div class="captain-review-metrics"><b>${n(c.expected_points).toFixed(1)} exp</b><span>${i===0?'leader':`${edge.toFixed(2)} score gap`}</span></div></div>`}
function syncPitch(live,review){
 const cap=review?.captain,vice=review?.vice_captain;let capFound=false,viceFound=false;
 live.querySelectorAll('.fpl-pitch .pitch-player-card').forEach(card=>{
  const name=card.querySelector('.pitch-name');if(!name)return;
  const id=Number(card.dataset.playerId||0),label=playerLabel(name);
  const isCap=!!cap&&((id&&id===Number(cap.player_id))||label===clean(cap.player));
  const isVice=!!vice&&((id&&id===Number(vice.player_id))||label===clean(vice.player));
  const role=isCap?'captain':isVice?'vice':'',badges=[...name.querySelectorAll('i.cap,i.vice')];
  const correct=role?badges.length===1&&badges[0].classList.contains(isCap?'cap':'vice'):badges.length===0;
  if(!correct){badges.forEach(x=>x.remove());if(role)name.insertAdjacentHTML('afterbegin',isCap?'<i class="cap">C</i>':'<i class="vice">V</i>')}
  if(card.dataset.captaincyRole!==role){if(role)card.dataset.captaincyRole=role;else delete card.dataset.captaincyRole}
  capFound||=isCap;viceFound||=isVice;
 });document.documentElement.dataset.captaincyPitchAligned=capFound&&viceFound?'1':'0';
}
function tcBlock(review){if(window.FPLChipState&&!window.FPLChipState.isAvailable('3xc'))return '';const d=tc?.decision;if(!d)return '';const c=d.candidate||d.haaland_current_gw||null;if(!c||!(review?.shortlist||[]).some(p=>Number(p.player_id)===Number(c.player_id)))return '';const same=Number(c.player_id)===Number(review?.captain?.player_id);const tone=String(d.status||'HOLD').toLowerCase();const now=(d.reasons_for_now||[]).slice(0,2).map(x=>`<li>${esc(x)}</li>`).join('');const wait=(d.reasons_to_wait||[]).slice(0,2).map(x=>`<li>${esc(x)}</li>`).join('');return `<div class="captain-review-tc ${tone}"><div class="captain-review-tc-head"><div><p class="eyebrow">TRIPLE CAPTAIN DECISION</p><strong>${same?`${esc(c.player)} is also the TC candidate`:`Best TC candidate: ${esc(c.player)}`}</strong><span>${esc(c.opponent||'—')} ${esc(c.venue||'')} · ${n(c.expected_extra_tc_points).toFixed(1)} extra TC modelled points</span></div><span class="captain-review-tc-status">${esc(d.status||'HOLD')}</span></div><div class="captain-review-tc-grid"><div><b>PLAY NOW</b><ul>${now||'<li>No strong activation signal yet.</li>'}</ul></div><div><b>WAIT</b><ul>${wait||'<li>No major preservation signal.</li>'}</ul></div></div><p class="outlook-note">This is a separate chip decision from normal captaincy. Full TC comparison remains in Outlook.</p></div>`}
function apply(){if(applying)return;const host=document.getElementById('dc-team-view');if(!host||!data)return;const live=host.querySelector('.team-live')||host;const old=live.querySelector('.captain-rationale');if(!old)return;const review=displayedReview(host);if(!review)return;applying=true;try{syncPitch(live,review);const cap=review.captain||{},vice=review.vice_captain||{},list=review.shortlist||[];const reasons=(cap.reasons||[]).map(x=>`<li>${esc(x)}</li>`).join('');const alts=list.slice(1,4).map((x,i)=>row(x,i+1)).join('');const markup=`<div class="pitch-head"><div><p class="eyebrow">CAPTAINCY REVIEW · GW${esc(data.next_gw||'—')}</p><h3>${esc(cap.player||'—')} (C) · ${esc(vice.player||'—')} (V)</h3></div><div class="outlook-chip ${n(review.confidence)>=70?'good':'warn'}">${review.confidence==null?'Draft · provisional':`${n(review.confidence)}% confidence`}</div></div><div class="captain-review-summary"><div><span>Expected return</span><b>${n(cap.expected_points).toFixed(1)}</b></div><div><span>Fixture</span><b>${esc(cap.opponent||'—')} ${esc(cap.venue||'')}</b></div><div><span>Uncertainty</span><b>CV ${n(cap.projection_cv).toFixed(2)}</b></div><div><span>Edge to #2</span><b>${n(review.score_edge_to_second).toFixed(2)}</b></div></div><div class="captain-review-grid"><div><p class="eyebrow">WHY CAPTAIN</p><ul>${reasons||'<li>Highest dedicated captaincy score.</li>'}</ul></div><div><p class="eyebrow">TOP ALTERNATIVES</p><div class="captain-review-list">${alts}</div></div></div>${tcBlock(review)}<p class="outlook-note">Captaincy is restricted to this displayed XI, including your working transfers. ${review.unranked.length?'Incoming or unranked players need a fresh captaincy model assessment; this comparison is provisional.':'The pitch C/V markers use this same eligible captaincy result.'}</p>`;if(old._captainReviewMarkup!==markup){old._captainReviewMarkup=markup;old.innerHTML=markup}document.documentElement.dataset.captaincyReviewBuild=BUILD}finally{setTimeout(()=>{applying=false},0)}}
function watch(){const host=document.getElementById('dc-team-view');if(!host||observer)return;observer=new MutationObserver(()=>{if(applying)return;clearTimeout(timer);timer=setTimeout(apply,90)});observer.observe(host,{childList:true,subtree:true})}
async function load(){try{const [a,b]=await Promise.all([fetch(`${URL}?cap65=${Date.now()}`,{cache:'no-store'}),fetch(`${TC_URL}?cap65tc=${Date.now()}`,{cache:'no-store'}).catch(()=>null)]);if(!a.ok)throw new Error(String(a.status));data=await a.json();window.FPLCaptaincyReview=data;window.dispatchEvent(new CustomEvent('fplCaptaincyReviewReady',{detail:data}));if(b?.ok)tc=await b.json();watch();setTimeout(apply,450)}catch(e){console.warn(BUILD,e)}}
window.addEventListener('fplSafePlanUpdated',()=>setTimeout(apply,180),{passive:true});window.addEventListener('fplCoreDataReady',load,{passive:true});window.addEventListener('fplChipStateReady',()=>setTimeout(apply,0),{passive:true});document.querySelector('#decision-nav button[data-view="team"]')?.addEventListener('click',()=>setTimeout(apply,260),{passive:true});if(window.FPLCoreData)load();
})();
