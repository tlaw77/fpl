(() => {
  function render(d) {
    const box = document.getElementById('deadline-review');
    if (!box || !d?.next_gw) return;
    const week = d.next_gw;
    const moves = (d.current_squad_transfers || []).filter(m => m.event === week);
    const pending = moves.some(m => m.status === 'pending_official_api');
    const boost = moves.some(m => m.chip === 'bboost');
    const before = d.free_transfers_available_before_moves ?? d.free_transfers_next_gw;
    const left = d.free_transfers_remaining_next_gw;
    const cost = d.next_transfer_hit_cost;
    const used = d.free_transfers_used_next_gw;
    const report = d.decision_synthesis;
    const action = report?.current_action;
    const timing = report?.robustness?.hit_timing;
    const incomplete = action?.comparison_incomplete || (cost > 0 && timing?.required && timing.edge_vs_wait == null);
    const conflict = report?.next_gw !== week || !action ||
      ![before,left,used,cost].every(Number.isInteger) || before-used !== left ||
      action.free_transfers_remaining !== left || action.next_transfer_hit_cost !== cost;
    const closed = !(Date.parse(d.next_deadline_utc) > Date.now());
    const title = closed ? 'Refresh deadline and gameweek' : conflict ? 'Verify transfer balance in FPL' :
      action.action === 'HOLD' ? 'Hold transfers' : action.headline;
    box.replaceChildren();
    function line(tag, value, colour) {
      const el = document.createElement(tag);
      el.textContent = value;
      el.style.cssText = 'display:block;margin:5px 0;line-height:1.45;color:'+colour;
      box.append(el);
    }
    line('strong','GW'+week+' · '+title, closed || conflict ? '#ffd28a' : '#80e3fa');
    if (closed) return;
    line('div','Free transfers · '+(before ?? '—')+' before · '+(used ?? '—')+' used · '+(left ?? '—')+' left'+
      (cost == null ? '' : cost ? ' · Next move −'+cost+' pts' : ' · Next move free'),'#eef6ff');
    if (pending) line('small','Recorded moves awaiting official confirmation','#ffd28a');
    if (boost) line('div','Bench Boost recorded · Verify activation and availability of all 15 players in FPL.','#ffd28a');
    if (incomplete) line('small','Comparison with waiting unavailable. The confidence score does not establish a benefit from taking a hit.','#ffd28a');
    if (moves.length) line('small',moves.map(m => m.out_name+' → '+m.in_name).join(' · '),'#bdcee1');
  }
  window.addEventListener('fplCoreDataReady', e => render(e.detail));
  if (window.FPLCoreData) render(window.FPLCoreData);
  setInterval(() => render(window.FPLCoreData),60000);
})();