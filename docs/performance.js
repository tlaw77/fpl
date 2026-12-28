(()=>{
'use strict';
const host=document.getElementById('performance-review');
if(!host)return;
const root='https://raw.githubusercontent.com/tlaw77/fpl/main/';
let weeks={},limit=7,clean=false;
const esc=x=>String(x??'—').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const sum=(a,f)=>a.reduce((s,x)=>s+f(x),0);
const num=x=>Number.isFinite(x)?Number(x.toFixed(2)):'—';
const sign=x=>Number.isFinite(x)?(x>0?'+':'')+num(x):'—';
const table=(cols,rows)=>'<div class="pr-scroll"><table><thead><tr>'+cols.map(c=>'<th>'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const chips={wildcard:'Wildcard',bboost:'Bench Boost',freehit:'Free Hit','3xc':'Triple Captain'};
const red=w=>w.result.players.filter(p=>w.redTeams?.includes(p[5]));
function delta(g,m,n){
 let total=0;
 for(let i=0;i<n;i++){
  const scores=weeks[g+i]?.scores;
  if(scores?.[m[0]]==null||scores?.[m[2]]==null)return null;
  total+=scores[m[2]]-scores[m[0]];
 }
 return total;
}
function draw(){
 const all=Object.values(weeks).filter(w=>w.result&&w.forecast).sort((a,b)=>a.result.gw-b.result.gw);
 const rows=all.slice(-limit),latest=Object.values(weeks).filter(w=>w.forecast&&!w.result).at(-1)?.forecast;
 if(!rows.length){host.textContent='Waiting for the first completed gameweek.';return}
 const actual=sum(rows,w=>w.result.actual),best=sum(rows,w=>w.result.best),ceiling=sum(rows,w=>w.result.ceiling);
 const paired=rows.filter(w=>w.result.matched);
 const samples=paired.flatMap(w=>w.result.players.filter(p=>!clean||!w.redTeams?.includes(p[5])).map(p=>({pos:p[2],name:p[1],diff:p[3]-w.forecast.xp[p[0]]})));
 const bias=a=>a.length?sign(sum(a,x=>x.diff)/a.length):'—';
 const eligible=rows.filter(w=>w.forecast.xi.includes(411)&&w.forecast.xp[411]>0&&w.result.players.some(p=>p[0]===411&&p[4])&&w.result.players.some(p=>p[0]===w.forecast.cap&&p[4]));
 const comparison=t=>sum(eligible,w=>{
  const f=w.forecast,r=w.result;
  const id=f.xp[f.cap]-f.xp[411]<t?411:f.cap;
  return r.players.find(p=>p[0]===id)[3]*(r.chip==='3xc'?2:1)-r.bonus;
 });
 const league=rows.filter(w=>Number.isFinite(w.result.avg));
 const repeats=[...new Set(samples.map(x=>x.name))].map(name=>[name,samples.filter(x=>x.name===name)]).filter(x=>x[1].length>=2);
 const transfers=rows.flatMap(w=>(w.transfers||[]).map(m=>[w.result.gw,m[1]+' → '+m[3],...[1,3,6].map(n=>sign(delta(w.result.gw,m,n)))]));
 const max=Math.max(...rows.map(w=>Math.max(w.result.ceiling,w.forecast.expected)),1);
 const chart=rows.map(({result:r,forecast:f})=>'<div class="pr-column"><div>'+[f.expected,r.actual,r.ceiling].map((v,i)=>'<i title="'+num(v)+'" style="height:'+Math.max(1,v/max*100)+'%;background:'+['#9bafff','#58dfcf','#6f829b'][i]+'"></i>').join('')+'</div>'+r.gw+'</div>').join('');
 const edge=f=>table(['Bench','Could replace','xP gap','Minutes risk'],f.edges.map(([a,b,d,r])=>[a,b,num(d)+' · '+(d<.5?'Marginal':d<1?'Close':d<2?'Moderate':'Strong'),r]));
 const details=[...rows].reverse().map(w=>{
  const r=w.result,f=w.forecast;
  const names=red(w).map(p=>p[1]);
  const moves=(w.transfers||[]).map(m=>m[1]+' → '+m[3]);
  const swap=r.players.filter(p=>!p[4]).sort((a,b)=>b[3]-a[3])[0];
  const chip=r.chip==='bboost'?'All 15 count. The four players outside the forecast XI scored '+(r.matched?sum(r.players.filter(p=>!f.xi.includes(p[0])),p=>p[3]):'an unknown number of')+' points before any alternative auto-subs.':r.chip==='3xc'?'Extra captain copy earned '+r.bonus/2+' points.':['wildcard','freehit'].includes(r.chip)?'Squad change vs keeping the previous 15 (raw player points) '+sign((()=>{
   const before=weeks[r.gw-1]?.result?.players;
   if(!before||before.some(p=>w.scores?.[p[0]]==null))return null;
   return sum(r.players,p=>p[3])-sum(before,p=>w.scores[p[0]]);
  })()):'';
  return '<details '+(w.note?'open':'')+'><summary>GW'+r.gw+' · '+r.actual+' pts · '+esc(chips[r.chip]||r.captain)+(names.length?' · Red card':'')+'</summary>'+
   (w.note?'<p class="pr-note">'+esc(w.note)+' <a href="https://www.skysports.com/football/brentford-vs-newcastle/report/559596">Match report</a></p>':'')+
   (names.length?'<p>Players in affected fixtures · '+esc(names.join(', '))+'</p>':'')+
   '<p>Forecast '+esc(f.at.slice(0,16).replace('T',' '))+' UTC · '+(r.matched?'Same 15':'Squad changed')+' · Captain '+esc(f.captain)+' → '+esc(r.captain)+'</p>'+
   '<p>Official moves · '+esc(moves.join(', ')||(w.transfers?'None':'Awaiting sync'))+' · Hits '+r.hits+'</p>'+
   '<p>Extra scoring players compared with forecast XI · '+esc(r.changed.join(', ')||'None')+'</p>'+
   (chip?'<p>'+esc(chip)+'</p>':'')+(swap?'<p>Highest unused score · '+esc(swap[1])+' ('+swap[3]+')</p>':'')+
   table(['Player','xP','Pts','Counted'],r.players.map(p=>[p[1]+(w.redTeams?.includes(p[5])?' *':''),f.xp[p[0]],p[3],p[4]+'×']))+
   '<h4>Pre-deadline choices</h4>'+edge(f)+'</details>';
 }).join('');
 host.innerHTML=`<style>
 #performance-review{color:#e2ecfa;line-height:1.55;min-width:0;overflow:hidden}
 #performance-review h3{margin:22px 0 6px;font-size:18px}
 #performance-review p{font-size:13px;color:#b8cbe1;margin:8px 0 14px}
 #performance-review button{padding:7px 12px;border-radius:20px;background:#1a304a;color:#c5d7ed;border:1px solid #405672;margin:3px}
 #performance-review button[aria-pressed=true]{background:#58dfcf;color:#10243a}
 #performance-review table{width:100%;font-size:13px;border-collapse:collapse;min-width:0}
 #performance-review :is(td,th){text-align:right;padding:8px 4px;white-space:normal;border-bottom:1px solid #30445a}
 #performance-review :is(td,th):first-child{text-align:left}
 #performance-review summary{cursor:pointer;padding:14px 0;font-weight:650;border-top:1px solid #334964}
 .pr-scroll{overflow:auto}.pr-chart{display:flex;gap:4px;margin:12px 0}.pr-column{flex:1;text-align:center;font-size:12px}
 .pr-column div{height:110px;display:flex;align-items:end;justify-content:center;gap:2px}.pr-column i{width:22%;max-width:22px;border-radius:3px 3px 0 0}
 .pr-note{border-left:3px solid #ff977b;padding-left:12px}#performance-review a{color:#69ddf1}
 </style><div class="eyebrow">PERFORMANCE · GW${rows[0].result.gw}–${rows.at(-1).result.gw}</div>
 <h2>${actual} points earned</h2>
 ${[3,5,7,10,38].map(n=>'<button data-range="'+n+'" aria-pressed="'+(limit===n)+'">'+(n===38?'Season':n+' GW')+'</button>').join('')}
 <p>${rows.length} archived weeks · coverage starts GW${all[0].result.gw}. ${best-actual} selection points and ${ceiling-best} captain points available with hindsight.</p>
 <div class="pr-chart" aria-hidden="true">${chart}</div>
 <p><span style="color:#9bafff">■ Forecast</span>　<span style="color:#58dfcf">■ Actual</span>　■ Potential</p>
 ${table(['GW','Forecast','Actual','Best XI','Potential'],rows.map(({result:r,forecast:f})=>[r.gw+(r.matched?'':'†'),f.expected,r.actual,r.best,r.ceiling]).concat([['Total',num(sum(rows,w=>w.forecast.expected)),actual,best,ceiling]]))}
 <p>† Squad changed after the forecast. Best XI keeps the effective captain. Potential also optimises captaincy. Actual and hindsight totals include hits. Forecast is before hits.</p>
 ${latest?'<h3>GW'+latest.gw+' · '+esc(chips[latest.chip]||'Current forecast')+'</h3><p>'+latest.expected+' xP · Captain '+esc(latest.captain)+' · '+esc(latest.at.slice(0,16).replace('T',' '))+' UTC</p><p>'+esc(latest.moves.map(m=>m.join(' → ')).join(', '))+'</p>'+(latest.chip==='bboost'?'<p>All 15 players count. Bench order has no scoring effect.</p>':edge(latest)):''}
 <h3>Captaincy</h3><p>Replay against the recorded captain bonus over ${eligible.length} eligible weeks. Keep Haaland when the forecast advantage is below the threshold. Historical fitness checks are unavailable.</p>
 ${table(['0.5 xP','0.75 xP','1 xP','Always Haaland'],[ [.5,.75,1,Infinity].map(t=>sign(comparison(t))) ])}
 <p>The new rule uses 0.5 xP when Haaland is in the XI, fit and scheduled. These results are in-sample.</p>
 <h3>Forecast accuracy</h3>
 <p>${paired.length} matching squads · scoring lineup returned ${sign(sum(paired,w=>w.result.actual-w.result.scoringXP))} vs its forecast. This uses final multipliers including substitutions.</p>
 <label><input id="pr-red" type="checkbox" ${clean?'checked':''}> Exclude known red-card fixtures from player averages</label>
 <p>Each player counts once, including bench players. Positive means above forecast. ${rows.filter(w=>w.verified).length} weeks checked automatically. ${rows.some(w=>w.note)?'GW16 also has a manual match flag.':''}</p>
 ${table(['Position','Samples','Avg error','Avg absolute'],['GKP','DEF','MID','FWD'].map(pos=>{const a=samples.filter(x=>x.pos===pos);return [pos,a.length,bias(a),a.length?num(sum(a,x=>Math.abs(x.diff))/a.length):'—']}))}
 <details><summary>Player trends · two or more observations</summary>${table(['Player','Weeks','Avg error'],repeats.map(([name,a])=>[name,a.length,bias(a)]))}</details>
 <h3>League comparison</h3><p>${sign(sum(league,w=>w.result.actual-w.result.avg))} vs the weekly league average over ${league.length} weeks. Latest rank · ${esc(rows.at(-1).result.rank)}</p>
 <h3>Transfer returns</h3><p>Incoming minus outgoing points across consecutive weeks, regardless of starts or later sales. A dash means scores are missing or the window is incomplete. Wildcard pairs follow FPL history.</p>
 ${transfers.length?table(['GW','Move','1','3','6'],transfers):'No recorded moves'}
 <h3>Decisions and match context</h3><p>Expand a week to see the forecast, effective selection and legal bench alternatives. An asterisk marks a red-card fixture.</p>${details}`;
 host.querySelectorAll('[data-range]').forEach(b=>b.onclick=()=>{limit=+b.dataset.range;draw()});
 host.querySelector('#pr-red').onchange=e=>{clean=e.target.checked;draw()};
}
async function start(){
 for(const file of ['data/captaincy_review.json','performance_seed.json']){
  try{
   const res=await fetch(root+file,{cache:'no-store'});
   if(!res.ok)continue;
   const data=await res.json();
   const w=(data.performance||data).weeks;
   if(w && file.includes('captaincy_review') && !data.performance)continue;
   if(w){weeks=w;draw();return}
  }catch(e){console.warn('Performance refresh',e)}
 }
 host.textContent='Performance history unavailable. Reopen this tab to retry.';
}
document.querySelector('[data-view="performance"]')?.addEventListener('click',start);
start();
})();
