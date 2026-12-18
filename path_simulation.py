import json
import random
import statistics
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path

import captaincy_model as cm
from simulation_engine import (
    load_json, player_maps, enrich, scout_lookup, market_lookup, expected_gw,
    best_xi, valid_club_limit, sample_points, percentile, rival_squads, n
)

LATEST = Path('data/latest.json')
POOL = Path('data/player_pool.json')
SCOUT = Path('data/scout_consensus.json')
MARKET = Path('data/market.json')
CHIPS = Path('data/chip_window.json')
OUT = Path('data/path_simulation.json')

DEPTH = 4
BEAM_WIDTH = 18
INCOMING_PER_POSITION = 8
FINALISTS = 12
ITERATIONS = 1800
MAX_FT = 5
MAX_TRANSFERS_PER_DEADLINE = 3
SAME_DEADLINE_BRANCH_WIDTH = 8


def pid(p):
    return int(p.get('player_id') or 0)


def price(p):
    return n(p.get('price'))


def sell_price(player):
    return n(player.get('selling_price'), price(player))


def with_selling_prices(squad, budget, next_gw):
    """Attach only held-player proceeds; future purchases retain their buy price."""
    if int(budget.get('next_gw') or 0) != int(next_gw):
        raise ValueError('Transfer budget is from a different deadline')
    selling = {int(x['player_id']): x['selling_price'] for x in budget.get('players', [])
               if x.get('selling_price') is not None}
    if any(pid(x) not in selling for x in squad):
        raise ValueError('Selling-price ledger does not cover the current squad')
    return [{**x, 'selling_price': selling[pid(x)]} for x in squad]


def expected_table(players, gws, model_lo, model_hi, scout_maps, market_maps):
    out = {}
    for gw in gws:
        out[gw] = {}
        for p in players:
            if pid(p):
                out[gw][pid(p)] = expected_gw(p, gw, model_lo, model_hi, scout_maps, market_maps)
    return out


def lineup_expected(squad, gw, exp):
    return cm.lineup_expected(__import__(__name__), squad, gw, exp)


def horizon_value(squad, remaining_gws, exp):
    return sum(lineup_expected(squad, gw, exp)[0] for gw in remaining_gws)


def replace_player(squad, out_p, in_p):
    out_id = pid(out_p)
    new = [p for p in squad if pid(p) != out_id]
    if len(new) != 14:
        return None
    new.append(in_p)
    if len({pid(p) for p in new}) != 15 or not valid_club_limit(new):
        return None
    return new


def transfer_candidates(state, remaining_gws, pool_rows, exp, limit=10):
    squad = state['squad']
    owned = {pid(p) for p in squad}
    bank = state['bank']
    ranked_by_pos = {}
    for pos in ('GKP', 'DEF', 'MID', 'FWD'):
        rows = [
            p for p in pool_rows
            if p.get('position') == pos
            and pid(p) not in owned
            and n(p.get('adjusted_availability', p.get('availability')), 1) >= .55
        ]
        rows.sort(
            key=lambda p: sum(exp.get(g, {}).get(pid(p), (0, 0))[0] for g in remaining_gws),
            reverse=True,
        )
        ranked_by_pos[pos] = rows[:INCOMING_PER_POSITION]

    base = horizon_value(squad, remaining_gws, exp)
    moves = []
    for out_p in squad:
        for in_p in ranked_by_pos.get(out_p.get('position'), []):
            if price(in_p) > sell_price(out_p) + bank + 1e-9:
                continue
            new = replace_player(squad, out_p, in_p)
            if not new:
                continue
            val = horizon_value(new, remaining_gws, exp)
            uplift = val - base
            if uplift <= .15:
                continue
            moves.append({
                'out': out_p,
                'in': in_p,
                'squad': new,
                'bank': round(bank + sell_price(out_p) - price(in_p), 2),
                'uplift': uplift,
                'label': f"{out_p.get('player')} → {in_p.get('player')}",
            })
    moves.sort(key=lambda x: x['uplift'], reverse=True)
    # Preserve explicit repair candidates even when long-horizon scores favour other moves.
    repairs = {}
    for move in moves:
        if (move['out'].get('short_term_review') or {}).get('unresolved'):
            repairs.setdefault(pid(move['out']), move)
    chosen = list(repairs.values())[:2]
    chosen += [m for m in moves if m not in chosen][:max(0, limit-len(chosen))]
    return chosen[:limit]


def deadline_transfer_sequences(state, remaining_gws, pool_rows, exp):
    """Build bounded one-, two- and three-transfer routes for one deadline.

    Multiple moves are explored only up to the available free-transfer bank.
    When no free transfer remains, the existing single-hit contingency is kept,
    but the planner never manufactures a multi-hit route.
    """
    free_transfers = max(0, int(state.get('ft') or 0))
    max_count = 1 if free_transfers == 0 else min(MAX_TRANSFERS_PER_DEADLINE, free_transfers)
    partials = [{
        'squad': state['squad'],
        'bank': state['bank'],
        'moves': [],
        'uplift': 0.0,
        'bought_ids': set(),
        'sold_ids': set(),
    }]
    sequences = []
    for _ in range(max_count):
        expanded = []
        for partial in partials:
            interim = {'squad': partial['squad'], 'bank': partial['bank']}
            for move in transfer_candidates(interim, remaining_gws, pool_rows, exp, limit=6):
                out_id, in_id = pid(move['out']), pid(move['in'])
                if not out_id or not in_id or out_id in partial['bought_ids'] or in_id in partial['sold_ids']:
                    continue
                expanded.append({
                    'squad': move['squad'],
                    'bank': move['bank'],
                    'moves': partial['moves'] + [move],
                    'uplift': partial['uplift'] + n(move.get('uplift')),
                    'bought_ids': partial['bought_ids'] | {in_id},
                    'sold_ids': partial['sold_ids'] | {out_id},
                })
        dedup = {}
        for row in expanded:
            key = (tuple(sorted(pid(x) for x in row['squad'])), round(row['bank'], 1))
            if key not in dedup or row['uplift'] > dedup[key]['uplift']:
                dedup[key] = row
        partials = sorted(dedup.values(), key=lambda x: x['uplift'], reverse=True)[:SAME_DEADLINE_BRANCH_WIDTH]
        sequences.extend(partials)
        if not partials:
            break
    return sequences


def transfer_action(gw, moves, hit):
    transfers = [{
        'route': m['label'],
        'out_id': pid(m['out']),
        'in_id': pid(m['in']),
        'uplift': round(n(m.get('uplift')), 2),
        'addresses_short_term_risk': bool((m['out'].get('short_term_review') or {}).get('unresolved')),
    } for m in moves]
    return {
        'gw': gw,
        'action': 'TRANSFER',
        'route': ' + '.join(x['route'] for x in transfers),
        'transfer_count': len(transfers),
        'transfers': transfers,
        'hit': hit,
        # Retain the first IDs for older downstream consumers.
        'out_id': transfers[0]['out_id'],
        'in_id': transfers[0]['in_id'],
    }


def record_snapshot(state, gw):
    state['squad_by_gw'] = dict(state.get('squad_by_gw') or {})
    state['squad_by_gw'][int(gw)] = deepcopy(state['squad'])


def expand_state(state, gw, gws, pool_rows, exp):
    remaining = [x for x in gws if x >= gw]
    children = []

    roll = deepcopy(state)
    roll['actions'] = state['actions'] + [{'gw': gw, 'action': 'ROLL'}]
    roll['ft'] = min(MAX_FT, state['ft'] + 1)
    record_snapshot(roll, gw)
    gw_score, _, _ = lineup_expected(roll['squad'], gw, exp)
    roll['det_points'] = state['det_points'] + gw_score
    roll['search_score'] = roll['det_points'] + horizon_value(roll['squad'], remaining[1:], exp) + .45 * roll['ft']
    children.append(roll)

    for sequence in deadline_transfer_sequences(state, remaining, pool_rows, exp):
        moves = sequence['moves']
        transfer_count = len(moves)
        child = deepcopy(state)
        child['squad'] = sequence['squad']
        child['bank'] = sequence['bank']
        hit = max(0, transfer_count - int(state.get('ft') or 0)) * 4
        ft_after = max(0, int(state.get('ft') or 0) - transfer_count)
        child['ft'] = min(MAX_FT, ft_after + 1)
        child['actions'] = state['actions'] + [transfer_action(gw, moves, hit)]
        record_snapshot(child, gw)
        gw_score, _, _ = lineup_expected(child['squad'], gw, exp)
        child['det_points'] = state['det_points'] + gw_score - hit
        child['search_score'] = child['det_points'] + horizon_value(child['squad'], remaining[1:], exp) + .45 * child['ft'] - hit
        children.append(child)
    return children


def first_deadline_bucket(state):
    action = (state.get('actions') or [{}])[0]
    if action.get('action') != 'TRANSFER':
        return 'roll'
    return 'multiple' if int(action.get('transfer_count') or 1) >= 2 else 'one'


def diverse_states(states, limit):
    """Keep roll, one-now and multiple-now branches alive in the bounded beam."""
    ranked = sorted(states, key=lambda x: x['search_score'], reverse=True)
    selected, seen = [], set()
    # Retain one- and two-risk repairs for a fair full-path comparison, not just
    # routes that win a long-horizon prefilter. Monte Carlo still decides the winner.
    for count in (2, 1):
        repair = next((x for x in ranked if sum(bool(t.get('addresses_short_term_risk')) for t in ((x.get('actions') or [{}])[0].get('transfers') or [])) >= count and id(x) not in seen), None)
        if repair is not None:
            selected.append(repair)
            seen.add(id(repair))
    per_bucket = max(1, limit // 4)
    for bucket in ('roll', 'one', 'multiple'):
        for row in (x for x in ranked if first_deadline_bucket(x) == bucket):
            marker = id(row)
            if marker in seen:
                continue
            selected.append(row)
            seen.add(marker)
            if sum(1 for x in selected if first_deadline_bucket(x) == bucket) >= per_bucket:
                break
    for row in ranked:
        if len(selected) >= limit:
            break
        if id(row) not in seen:
            selected.append(row)
            seen.add(id(row))
    return selected[:limit]


def beam_search(base_squad, bank, start_ft, gws, pool_rows, exp, locked=False):
    beam = [{
        'squad': base_squad,
        'bank': bank,
        'ft': start_ft,
        'actions': [],
        'squad_by_gw': {},
        'det_points': 0.0,
        'search_score': 0.0,
    }]
    for gw in gws[:DEPTH]:
        expanded = []
        for state in beam:
            children = expand_state(state, gw, gws[:DEPTH], pool_rows, exp)
            if locked and gw==gws[0]:
                children = children[:1]
                children[0]['ft'] = start_ft
            expanded.extend(children)
        dedup = {}
        for s in expanded:
            squad_sig = tuple(sorted(pid(p) for p in s['squad']))
            key = (squad_sig, s['ft'], round(s['bank'], 1))
            if key not in dedup or s['search_score'] > dedup[key]['search_score']:
                dedup[key] = s
        beam = diverse_states(dedup.values(), BEAM_WIDTH)
    return diverse_states(beam, FINALISTS)


def rival_lineups(rivals, gws, exp):
    out = []
    for r in rivals:
        by_gw = {}
        for gw in gws[:DEPTH]:
            _, xi, cap = lineup_expected(r['squad'], gw, exp)
            by_gw[gw] = (xi, cap)
        out.append(by_gw)
    return out


def path_lineups(paths, gws, exp):
    out = []
    for state in paths:
        by_gw = {}
        for gw in gws[:DEPTH]:
            squad = (state.get('squad_by_gw') or {}).get(int(gw)) or state['squad']
            _, xi, cap = lineup_expected(squad, gw, exp)
            by_gw[gw] = (xi, cap)
        out.append(by_gw)
    return out


def simulate_paths(paths, rivals, gws, exp, latest):
    universe = set()
    for s in paths:
        for sq in (s.get('squad_by_gw') or {}).values():
            universe.update(pid(p) for p in sq)
    for r in rivals:
        universe.update(pid(p) for p in r['squad'])
    universe.discard(0)

    r_lineups = rival_lineups(rivals, gws, exp)
    p_lineups = path_lineups(paths, gws, exp)
    rng = random.Random(str(latest.get('generated_at_utc')) + '|path-sim-v2')
    me_start = n((latest.get('me') or {}).get('total_points'))
    current_rank = int((latest.get('me') or {}).get('rank') or len(rivals) + 1)
    totals = [[] for _ in paths]
    ranks = [[] for _ in paths]
    gain = [0 for _ in paths]
    beat = [[0 for _ in rivals] for _ in paths]

    for _ in range(ITERATIONS):
        outcomes = {}
        for gw in gws[:DEPTH]:
            outcomes[gw] = {p: sample_points(rng, *exp[gw].get(p, (0, .8))) for p in universe}

        rival_scores = []
        for i, r in enumerate(rivals):
            total = r['total_points']
            for gw in gws[:DEPTH]:
                xi, cap = r_lineups[i][gw]
                total += sum(outcomes[gw].get(x, 0) for x in xi) + outcomes[gw].get(cap, 0)
            rival_scores.append(total)

        for j, s in enumerate(paths):
            total = me_start
            hit_cost = sum(a.get('hit', 0) for a in s['actions'])
            for gw in gws[:DEPTH]:
                xi, cap = p_lineups[j][gw]
                total += sum(outcomes[gw].get(x, 0) for x in xi) + outcomes[gw].get(cap, 0)
            total -= hit_cost
            delta = total - me_start
            totals[j].append(delta)
            rank = 1 + sum(1 for x in rival_scores if x > total)
            ranks[j].append(rank)
            if rank < current_rank:
                gain[j] += 1
            for i, rv in enumerate(rival_scores):
                if total > rv:
                    beat[j][i] += 1

    results = []
    for j, s in enumerate(paths):
        vals = totals[j]
        mean = statistics.fmean(vals) if vals else 0
        p10 = percentile(vals, .10)
        p90 = percentile(vals, .90)
        exp_rank = statistics.fmean(ranks[j]) if ranks[j] else current_rank
        utility = mean + (current_rank - exp_rank) * 5.0 - max(0, mean - p10) * .12 + .35 * s['ft']
        first_gw = gws[0] if gws else None
        first_snapshot = (s.get('squad_by_gw') or {}).get(first_gw, []) if first_gw else []
        first_action = s['actions'][0] if s['actions'] else None
        incoming_starts = None
        if first_action and first_action.get('action') == 'TRANSFER' and first_gw:
            _, xi, _ = lineup_expected(first_snapshot, first_gw, exp)
            incoming_ids = [int(x.get('in_id') or 0) for x in (first_action.get('transfers') or [])]
            if not incoming_ids:
                incoming_ids = [int(first_action.get('in_id') or 0)]
            incoming_starts = all(x in set(xi) for x in incoming_ids if x)
        results.append({
            'actions': s['actions'],
            'expected_points': round(mean, 2),
            'p10_points': round(p10, 2),
            'p90_points': round(p90, 2),
            'expected_rank_after_path': round(exp_rank, 2),
            'prob_gain_league_place': round(gain[j] / ITERATIONS, 3),
            'prob_finish_ahead_each_rival': [round(x / ITERATIONS, 3) for x in beat[j]],
            'next_gw_expected_points': round(sum(exp[gws[0]].get(x, (0,0))[0] for x in p_lineups[j][gws[0]][0]) + exp[gws[0]].get(p_lineups[j][gws[0]][1], (0,0))[0] - sum(a.get('hit',0) for a in s['actions'] if a.get('gw') == gws[0]), 2),
            'next_two_gw_expected_points': round(sum(sum(exp[g].get(x, (0,0))[0] for x in p_lineups[j][g][0]) + exp[g].get(p_lineups[j][g][1], (0,0))[0] for g in gws[:2]) - sum(a.get('hit',0) for a in s['actions'] if a.get('gw') in gws[:2]), 2),
            'ending_bank': s['bank'],
            'ending_free_transfers': s['ft'],
            'first_transfer_incoming_starts': incoming_starts,
            'first_deadline_transfer_count': int((first_action or {}).get('transfer_count') or (1 if (first_action or {}).get('action') == 'TRANSFER' else 0)),
            'utility_score': round(utility, 3),
        })
    results.sort(key=lambda x: x['utility_score'], reverse=True)
    return results


def run():
    latest = load_json(LATEST, {})
    pool = load_json(POOL, {})
    scout = load_json(SCOUT, {})
    market = load_json(MARKET, {})
    chip = load_json(CHIPS, {})
    by_id, by_name = player_maps(pool)
    scout_maps, market_maps = scout_lookup(scout), market_lookup(market)

    raw = latest.get('current_squad_next5') or latest.get('squad_next5') or latest.get('squad') or []
    base_squad = [enrich(p, by_id, by_name) for p in raw]
    base_squad = [p for p in base_squad if p]
    rivals = rival_squads(latest, by_id, by_name)
    next_gw = int(latest.get('next_gw') or 1)
    gws = list(range(next_gw, min(39, next_gw + DEPTH)))

    pool_rows = [p for p in pool.get('players') or [] if pid(p)]
    model_vals = [n(p.get('six_gw_score')) for p in pool_rows]
    lo, hi = percentile(model_vals, .10), percentile(model_vals, .90)
    exp = expected_table(pool_rows, gws, lo, hi, scout_maps, market_maps)

    start_ft = int((latest.get('me') or {}).get('free_transfers_next_gw') or 1)
    start_ft = max(1, min(MAX_FT, start_ft))
    bank = n(latest.get('current_bank', (latest.get('me') or {}).get('bank')))
    base_squad = with_selling_prices(base_squad, load_json(Path('data/budget_state.json'), {}), next_gw)

    finalists = beam_search(base_squad, bank, start_ft, gws, pool_rows, exp)
    results = simulate_paths(finalists, rivals, gws, exp, latest)
    rival_meta = [{k: r.get(k) for k in ('entry_id', 'team_name', 'manager', 'rank', 'total_points')} for r in rivals]
    portfolio = chip.get('portfolio') or chip.get('summary') or {}

    output = {
        'status': 'SUCCESS',
        'generated_at_utc': datetime.now(timezone.utc).isoformat(),
        'engine_version': 3,
        'planner': 'bounded beam search + GW-specific shared-outcome Monte Carlo + shared captaincy model',
        'depth_gameweeks': gws[:DEPTH],
        'beam_width': BEAM_WIDTH,
        'iterations': ITERATIONS,
        'starting_free_transfers': start_ft,
        'max_free_transfers': MAX_FT,
        'transfer_hit_cost': 4,
        'chip_portfolio_context': portfolio,
        'rivals': rival_meta,
        'recommendation': results[0] if results else None,
        'paths': results,
        'method_note': 'Each path is scored with the actual squad owned in each Gameweek after that deadline action. Legal XI selection is followed by the shared captaincy model used by Pick Team. Final-squad leakage into earlier Gameweeks is prevented.',
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(output, indent=2, ensure_ascii=False) + '\n')
    print(json.dumps({'status': 'SUCCESS', 'best': output['recommendation'], 'paths': len(results)}))


if __name__ == '__main__':
    run()
