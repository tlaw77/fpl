import json
from datetime import datetime, timezone

import captaincy_model as cm
import path_simulation as p
import simulation_budget as sb
from projection_calibration import expected_gw as calibrated_expected_gw, season_maturity


def run():
    latest = p.load_json(p.LATEST, {})
    pool = p.load_json(p.POOL, {})
    scout = p.load_json(p.SCOUT, {})
    market = p.load_json(p.MARKET, {})
    chip = p.load_json(p.CHIPS, {})
    iterations = sb.iterations(latest, 'path')
    iteration_policy = sb.metadata(latest, 'path')
    p.ITERATIONS = iterations
    by_id, by_name = p.player_maps(pool)
    scout_maps, market_maps = p.scout_lookup(scout), p.market_lookup(market)

    raw = latest.get('current_squad_next5') or latest.get('squad_next5') or latest.get('squad') or []
    base_squad = [p.enrich(x, by_id, by_name) for x in raw]
    base_squad = [x for x in base_squad if x]
    rivals = p.rival_squads(latest, by_id, by_name)
    next_gw = int(latest.get('next_gw') or 1)
    current_gw = int(latest.get('current_gw') or max(0, next_gw - 1))
    maturity = season_maturity(current_gw)
    gws = list(range(next_gw, min(39, next_gw + p.DEPTH)))

    pool_rows = [x for x in pool.get('players') or [] if p.pid(x)]
    model_vals = [p.n(x.get('six_gw_score')) for x in pool_rows]
    lo, hi = p.percentile(model_vals, .10), p.percentile(model_vals, .90)

    p.expected_gw = lambda player, gw, model_lo, model_hi, sm, mm: calibrated_expected_gw(
        player, gw, model_lo, model_hi, sm, mm, current_gw=current_gw
    )
    exp = p.expected_table(pool_rows, gws, lo, hi, scout_maps, market_maps)

    # Install one captaincy decision rule for beam search, Monte Carlo and every
    # downstream module that consumes path_simulation in this process.
    p.lineup_expected = lambda squad, gw, table: cm.lineup_expected(p, squad, gw, table)

    raw_ft = latest.get('free_transfers_remaining_next_gw')
    if raw_ft is None:
        raw_ft = (latest.get('me') or {}).get('free_transfers_next_gw')
    if raw_ft is None:
        raw_ft = 1
    start_ft = max(0, min(p.MAX_FT, int(raw_ft)))
    bank = p.n(latest.get('current_bank', (latest.get('me') or {}).get('bank')))

    base_squad = p.with_selling_prices(base_squad, p.load_json(p.Path('data/budget_state.json'), {}), next_gw)
    finalists = p.beam_search(base_squad, bank, start_ft, gws, pool_rows, exp, locked=bool(latest.get("confirmed_wildcard")))
    results = p.simulate_paths(finalists, rivals, gws, exp, latest)
    rival_meta = [{k: r.get(k) for k in ('entry_id', 'team_name', 'manager', 'rank', 'total_points')} for r in rivals]
    portfolio = chip.get('portfolio') or chip.get('summary') or {}

    output = {
        'status': 'SUCCESS',
        'generated_at_utc': datetime.now(timezone.utc).isoformat(),
        'engine_version': 7,
        'planner': 'bounded same-deadline multi-transfer beam search + GW-specific shared-outcome Monte Carlo + live FT state + season calibration + shared captaincy + deadline-aware sampling',
        'projection_model': 'season-maturity calibrated + shared captaincy model',
        'season_maturity_weight': round(maturity, 3),
        'depth_gameweeks': gws[:p.DEPTH],
        'beam_width': p.BEAM_WIDTH,
        'iterations': iterations,
        'iteration_policy': iteration_policy,
        'starting_free_transfers': start_ft,
        'max_free_transfers': p.MAX_FT,
        'transfer_hit_cost': 4,
        'next_transfer_hit_cost': int(latest.get('next_transfer_hit_cost') or (0 if start_ft > 0 else 4)),
        'chip_portfolio_context': portfolio,
        'rivals': rival_meta,
        'recommendation': results[0] if results else None,
        'paths': results,
        'method_note': 'Each path is scored with the actual squad owned in each Gameweek. A deadline may use one, two or three transfers up to the available free-transfer bank; a no-FT state retains only a single-hit contingency. Current-deadline hits use live FT state. Early-season extremes are shrunk toward priors. Legal XI selection uses the shared captaincy model. Monte Carlo sampling is lighter midweek and increases close to the official FPL deadline without changing decision thresholds.',
    }
    p.OUT.parent.mkdir(parents=True, exist_ok=True)
    p.OUT.write_text(json.dumps(output, indent=2, ensure_ascii=False) + '\n')
    print(json.dumps({'status': 'SUCCESS', 'best': output['recommendation'], 'paths': len(results), 'starting_ft': start_ft, 'maturity': round(maturity, 3), 'iterations': iterations, 'deadline_phase': iteration_policy['deadline_phase'], 'engine_version': 7}))


if __name__ == '__main__':
    run()
