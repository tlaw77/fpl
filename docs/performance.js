(()=>{
'use strict';
const host=document.getElementById('performance-review');
if(!host)return;
const root='https://raw.githubusercontent.com/tlaw77/fpl/main/';
let weeks={},limit=7,clean=false,minutes={};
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
function opponentReview(rows){
 const byId=new Map();
 for(const {result:r,rivals=[]} of rows){
  for(const [id,name,score,captain,chip,rank] of rivals){
   if(!Number.isFinite(score))continue;
   const a=byId.get(id)||{name,n:0,pts:0,delta:0,match:0,chips:[],different:0};
   a.n++;a.pts+=score;a.delta+=r.actual-score;a.rank=rank;
   if(captain===r.captain)a.match++;else a.different+=r.actual-score;
   if(chip)a.chips.push('GW'+r.gw+' '+(chips[chip]||chip));
   byId.set(id,a);
  }
 }
 const list=[...byId.values()].sort((a,b)=>a.rank-b.rank);
 if(!list.length)return '<p>Waiting for opponent records.</p>';
 return table(['Rival','Net pts','Our lead¹','Same C'],list.map(a=>[a.name,a.pts,sign(a.delta),a.match+'/'+a.n]))+
 '<p>¹ Our points minus theirs over shared weeks, after hits. Same C counts matching captains. Ordered by latest league rank.</p>'+
 '<details><summary>Chips and captain differences</summary>'+
 table(['Rival','Chips used','Our lead with different C'],list.map(a=>[a.name,a.chips.join(', ')||'None',a.n>a.match?sign(a.different):'—']))+
 '<p>These are whole-team margins for weeks with different captains. They include other selections.</p></details>';
}
function outlook(f){
 const q=f?.quality;
 if(!q?.profiles)return '';
 const pct=n=>Number.isFinite(n)?Math.round(100*n)+'%':'—';
 const names=ids=>ids.map(id=>q.profiles[id]?.name).join(', ');
 const added=f.xi.filter(id=>!q.baseline.includes(id)),dropped=q.baseline.filter(id=>!f.xi.includes(id));
 const desc=q.boost?'Bench Boost bypasses the lineup tie-break. All 15 players count.':
   (added.length?'Close call · '+names(added)+' in for '+names(dropped):'The projected XI stands after checking close calls.')+' Outfield bench order · '+names(f.bench.filter(id=>q.profiles[id]?.pos!=='GKP'));
 const ordered=[...f.xi,...f.bench].filter(i=>q.profiles[i]).map(i=>({...q.profiles[i],mins:minutes[i]}));
 const clubs=new Map();
 ordered.slice(0,q.boost?15:11).filter(p=>p.club&&['GKP','DEF'].includes(p.pos)).forEach(p=>clubs.set(p.club,(clubs.get(p.club)||0)+1));
 const stacks=[...clubs].filter(([,n])=>n>1).map(([club,n])=>club+' × '+n);
 return '<h3>Selection outlook</h3><p>'+esc(desc)+'</p>'+
 table(['Player','Start','Mins','≤2','6+','10+'],ordered.map(p=>[p.name,pct(p.start),p.mins==null?'—':Math.round(p.mins),pct(p.low),pct(p.six),pct(p.haul)]))+
 '<p>Start uses the last three league starts with a prior. Mins is projected playing time. Neither accounts for late team news. Scoring chances approximate the simulation’s gamma distribution using rounded points. They are model estimates, not observed frequencies.</p>'+
 '<p>Shared clean-sheet exposure · '+esc(stacks.join(', ')||'None')+'</p>'+
 '<details><summary>How the selection is made</summary><p>One legal swap can give up at most 0.15 xP. The comparison considers starts, attacking role, low scores, hauls and defenders sharing a clean sheet. Bench priority accounts for cameo risk.</p>'+
 table(['Player','xP','Role'],ordered.map(p=>[p.name,p.xp,p.attack]))+
 '<h4>Position calibration</h4>'+table(['Position','Eligible weeks','Adjustment'],Object.entries(q.calibration).map(([pos,a])=>[pos,a.weeks,sign(100*(a.factor-1))+'%']))+
 '<p>Adjustments start after eight verified weeks with matching squads. The most recent 12 eligible weeks count. Red-card fixtures are excluded and corrections are capped at ±3%.</p></details>';
}

function trend(rows){
 const gaps=rows.map(({result:r,forecast:f})=>Math.round((r.actual-f.expected)*100));
 const span=Math.max(1,...gaps.map(Math.abs));
 const color=v=>v>0?'#58dfcf':v<0?'#ff998c':'#bdcde0';
 const label=v=>'<strong style="color:'+color(v)+'">'+sign(v/100)+'</strong>';
 const avg=i=>i>=2&&rows[i].result.gw-rows[i-2].result.gw===2
  ?Math.round(sum(gaps.slice(i-2,i+1),x=>x)/3):null;
 const end=rows.length-1,now=avg(end),prev=avg(end-1);
 const direction=prev===null||now===null?'':now>prev?' ↑ rising':now<prev?' ↓ falling':' → steady';
 let streak=1;
 while(streak<=end&&rows[end].result.gw-rows[end-streak].result.gw===streak&&Math.sign(gaps[end-streak])===Math.sign(gaps[end]))streak++;
 const run=streak>1?streak+' straight weeks':'Latest week';
 const grid='display:grid;grid-template-columns:3em 1fr 5em 5em;align-items:center;text-align:right;font-size:12px;font-variant-numeric:tabular-nums;line-height:2.1';
 return '<h3>Actual vs forecast · '+label(sum(gaps,x=>x))+' pts</h3>'+
 '<p>'+run+(gaps[end]>0?' above':gaps[end]<0?' below':' on')+' forecast.'+
 (now===null?'':' 3-week average '+label(now)+direction+(direction?' (was '+sign(prev/100)+')':'')+'.')+'</p>'+
 '<div style="'+grid+'"><b style="text-align:left">GW</b><span style="text-align:center">−　 0　 +</span><b>Gap</b><b>3 GW avg</b>'+
 gaps.map((v,i)=>'<span style="text-align:left">'+Number(rows[i].result.gw)+(rows[i].result.matched?'':'†')+'</span>'+
 '<span aria-hidden="true" style="position:relative;height:100%;background:linear-gradient(to right,transparent 50%,#7589a3 50% calc(50% + 1px),transparent calc(50% + 1px))">'+
 '<i style="position:absolute;top:28%;height:44%;border-radius:3px;background:'+color(v)+';'+(v<0?'right':'left')+':50%;width:'+Math.abs(v)*50/span+'%"></i></span>'+
 label(v)+(avg(i)===null?'<span>—</span>':label(avg(i)))).join('')+'</div>'+
 '<small>Gap = actual after hits minus original forecast. † Squad changed. Average uses three consecutive weeks in view.</small>';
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
 ${trend(rows)}
 <div class="pr-chart" aria-hidden="true">${chart}</div>
 <p><span style="color:#9bafff">■ Forecast</span>　<span style="color:#58dfcf">■ Actual</span>　■ Potential</p>
 ${table(['GW','Forecast','Actual','Best XI','Potential'],rows.map(({result:r,forecast:f})=>[r.gw+(r.matched?'':'†'),f.expected,r.actual,r.best,r.ceiling]).concat([['Total',num(sum(rows,w=>w.forecast.expected)),actual,best,ceiling]]))}
 <p>† Squad changed after the forecast. Best XI keeps the effective captain. Potential also optimises captaincy. Actual and hindsight totals include hits. Forecast is before hits.</p>
 ${latest?'<h3>GW'+latest.gw+' · '+esc(chips[latest.chip]||'Current forecast')+'</h3><p>'+latest.expected+' xP · Captain '+esc(latest.captain)+' · '+esc(latest.at.slice(0,16).replace('T',' '))+' UTC</p><p>'+esc(latest.moves.map(m=>m.join(' → ')).join(', '))+'</p>'+(latest.chip==='bboost'?'<p>All 15 players count. Bench order has no scoring effect.</p>':edge(latest)):''}
 ${outlook(latest)}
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
 ${opponentReview(rows)}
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
   if(w){
    if(!w['17']?.rivals){
     try{
      const history=await fetch(root+'rival_baseline.json',{cache:'no-store'});
      if(history.ok)for(const [k,v] of Object.entries(await history.json()))if(w[k])w[k].rivals??=v;
     }catch(e){console.warn('Rival history',e)}
    }
    minutes={};if(data.next_gw&&w[data.next_gw]?.forecast?.at===data.generated_at_utc)for(const p of [...(data.xi_projection||[]),...(data.selection_rationale||[])])minutes[p.player_id]=p.minutes_review?.expected_minutes;
    weeks=w;draw();return
   }
  }catch(e){console.warn('Performance refresh',e)}
 }
 host.textContent='Performance history unavailable. Reopen this tab to retry.';
}
document.querySelector('[data-view="performance"]')?.addEventListener('click',start);
start();
})();
