(()=>{
const n=(v,d=0)=>Number.isFinite(Number(v))?Number(v):d;
function fromSynthesis(syn={}){
 const a=syn.current_action||{},r=syn.robustness||{};
 if(a.completed_transfer?.source==='local_execution_confirmation'){
  return{action:'HOLD',type:'awaiting_squad_refresh',multi:false,route:'',edge:0,required:0,
   edgeClear:false,validationKind:'pending',validationLabel:'Updated squad',validationValue:'Pending',
   validationClear:false,gateClear:false,score:0,hitCost:n(a.next_transfer_hit_cost),transferCount:0};
 }
 const action=String(a.action||'HOLD').toUpperCase();
 const inferredMulti=action==='TRANSFER'&&!!r.multi_transfer_clears_gate&&!r.transfer_clears_gate;
 const type=r.active_route_type||(inferredMulti?'multi_transfer':action==='TRANSFER'?'single_transfer':'single_transfer_challenger');
 const multi=type==='multi_transfer';
 const route=r.active_route||(multi?r.multi_transfer_route:r.single_step_leader)||a.headline||'—';
 const edge=n(r.active_edge_over_hold_6gw,multi?n(r.multi_transfer_edge_over_roll):n(r.single_step_edge_over_hold_6gw));
 const required=n(r.active_required_edge,multi?n(r.multi_transfer_required_edge):n(r.required_edge));
 const edgeClear=required>0&&edge>=required;
 const validationKind=r.active_validation_kind||(multi?'adaptive_rival':'model_agreement');
 const validationLabel=r.active_validation_label||(multi?'Adaptive-rival test':'Model agreement');
 const support=n(r.measured_leader_support_models),supportNeed=Math.max(1,n(r.required_consensus_models,2));
 const validationClear=r.active_validation_clear!==undefined?!!r.active_validation_clear:(multi?!!r.multi_transfer_clears_gate:support>=supportNeed);
 const gateClear=action==='TRANSFER'&&(r.active_transfer_gate_clear!==undefined?!!r.active_transfer_gate_clear:(action==='TRANSFER'&&(multi?!!r.multi_transfer_clears_gate:!!r.transfer_clears_gate)));
 const validationValue=validationKind==='adaptive_rival'?(validationClear?'PASS':'FAIL'):`${support}/${supportNeed}`;
 const ratio=validationKind==='adaptive_rival'?(validationClear?1:0):Math.min(1,support/supportNeed);
 const score=gateClear?100:Math.min(99,Math.round((Math.min(1,edge/Math.max(1,required))*72+ratio*28)*10)/10);
 return{action,type,multi,route,edge,required,edgeClear,validationKind,validationLabel,validationValue,validationClear,gateClear,score,hitCost:n(a.next_transfer_hit_cost),timingGate:r.hit_timing,transferCount:n(a.transfer_count,multi?n(r.multi_transfer_count,2):action==='TRANSFER'?1:0)};
}
function fromSnapshot(x={}){
 const action=String(x.action||'HOLD').toUpperCase(),route=x.active_route||x.leader||x.single_step_leader||'—';
 const edge=n(x.active_edge_over_hold_6gw,x.edge_over_hold_6gw??x.single_step_edge_over_hold_6gw);
 const required=n(x.active_required_edge,x.required_edge);
 const gateClear=x.active_transfer_gate_clear!==undefined?!!x.active_transfer_gate_clear:!!x.transfer_clears_gate;
 return{...x,action,route,edge,required,gateClear,type:x.active_route_type||'legacy',validationLabel:x.active_validation_label||'Model agreement',validationClear:x.active_validation_clear!==undefined?!!x.active_validation_clear:gateClear};
}
function execution(d={},signal=fromSynthesis(d.decision_synthesis||{})){
 const review=d.decision_synthesis?.current_action,report=d.decision_synthesis?.team_news_review;
 const completed=review?.completed_transfer;
 if(completed&&Number(completed.event)===Number(d.next_gw)&&completed.source==='local_execution_confirmation')return{state:'completed',label:'TRANSFERS EXECUTED',title:'COMPLETED · REVIEW ADDITIONAL MOVES ONLY',canExecute:false,copy:`${completed.route||'Your transfers'} are recorded as done. News now affects lineup choices and any additional moves; do not repeat this route.`};
 const chip=d.decision_synthesis?.chips?.review;
 if(chip&&chip.gw===d.next_gw&&chip.source_utc===d.generated_at_utc){
  if(Date.parse(d.next_deadline_utc)<=Date.now())return{state:'closed',label:'WINDOW CLOSED',title:'DECISION WINDOW CLOSED',canExecute:false,copy:'Waiting for the next gameweek.'};
  return {state:'chip-review',label:'REVIEW '+chip.chip.toUpperCase(),title:'GW'+chip.gw+' · CHIP DECISION',
   canExecute:false,copy:d.decision_synthesis.chips.reason};
 }
 if(signal.action!=='TRANSFER'||!signal.gateClear)return{state:'hold',label:'HOLD · NO FURTHER TRANSFER',title:'KEEP YOUR CURRENT SQUAD',canExecute:false,copy:review?.reason||'No additional transfer clears the full decision checks.'};
 const budget=window.FPLTransferBudget?.decision(d);
 if(budget&&!budget.ok)return{state:'unaffordable',label:'BUDGET CHECK',title:'TRANSFER NOT ACTIONABLE',canExecute:false,copy:budget.message};
 const age=Date.now()-Date.parse(report?.generated_at_utc||'');
 if(report&&(!Number.isFinite(age)||age<0||age>6*3600000))return{state:'team-news',label:'REFRESH TEAM NEWS',title:'NEWS CHECKS EXPIRED',canExecute:false,copy:'Refresh the recommendation and team news before executing.'};
 if(review?.execution_ready===false)return{state:'team-news',label:signal.hitCost?`WAIT · OPTIONAL −${signal.hitCost} HIT`:'WAIT FOR TEAM NEWS',title:'PLAN ONLY · NEWS UNRESOLVED',canExecute:false,copy:`${review.execution_reason||'Team news remains unresolved'}. Waiting buys information but can cost budget if incoming prices rise or selling values fall. An early move can secure affordability, while accepting injury, rotation and later-news risk. Check the current route cost and price evidence before deciding.`};
 const hours=Number.isFinite(Date.parse(d.next_deadline_utc))?(Date.parse(d.next_deadline_utc)-Date.now())/3600000:n(d.hours_to_deadline,d.deadline_context?.hours_to_deadline),phase=String(d.deadline_context?.phase||'normal').toLowerCase();
 if(signal.action!=='TRANSFER'||!signal.gateClear)return{state:'hold',label:'HOLD',title:'NO CALL TO ACTION YET',canExecute:false,copy:'Keep the transfer banked unless the full active-route gate clears.'};
 if(hours<=0||phase==='locked')return{state:'closed',label:'WINDOW CLOSED',title:'DECISION WINDOW CLOSED',canExecute:false,copy:'The deadline has passed; keep the route as review evidence only.'};
 if(hours>24)return{state:'plan',label:`PLAN ${signal.transferCount||1} TRANSFER${signal.transferCount===1?'':'S'}`,title:'PLAN READY · WAIT TO EXECUTE',canExecute:false,copy:'The route has cleared its decision gate, but weigh the value of more team news against price changes. Early execution can secure the route at current prices but accepts later injury and rotation risk. Price movement is uncertain; check affordability and price evidence before deciding.'};
 if(hours>6)return{state:'check',label:'FINAL CHECKS',title:'FINAL CHECKS · THEN TRANSFER',canExecute:false,copy:'The route remains recommended. Confirm availability, price and deadline timing before executing.'};
 return{state:'execute',label:'TRANSFER AFTER CHECKS',title:'EXECUTION WINDOW',canExecute:true,copy:'The route is actionable if the final availability, price and deadline checks remain clear.'};
}
function sameRouteTail(rows=[]){if(!rows.length)return[];const normalized=rows.map(fromSnapshot),last=normalized[normalized.length-1],tail=[];for(let i=normalized.length-1;i>=0;i--){const x=normalized[i];if(x.route!==last.route||x.type!==last.type)break;tail.unshift(x)}return tail}
window.FPLActiveDecisionSignal={fromSynthesis,fromSnapshot,execution,sameRouteTail};
if(typeof module!=='undefined')module.exports=window.FPLActiveDecisionSignal;
document.documentElement.dataset.activeDecisionSignalBuild='stage119-20260915-1';
})();
