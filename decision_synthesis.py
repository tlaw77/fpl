import json
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

LATEST = Path('data/latest.json')
SIM = Path('data/simulation.json')
PATH_SIM = Path('data/path_simulation.json')
ADAPTIVE = Path('data/adaptive_rival_simulation.json')
CHIPS = Path('data/chip_path_simulation.json')
PLAYER_POOL = Path('data/player_pool.json')
OUT = Path('data/decision_synthesis.json')
DEFAULT_FREE_TRANSFER_CAP = 5


def load(path, default=None):
    try:
        return json.loads(path.read_text())
    except Exception:
        return {} if default is None else default


def n(v, d=0.0):
    try:
        return float(v)
    except Exception:
        return d


def first_action(row):
    actions = (row or {}).get('actions') or []
    return actions[0] if actions else None


def route_of(action):
    if not action or action.get('action') != 'TRANSFER':
        return 'ROLL'
    return str(action.get('route') or 'TRANSFER')


def incoming_of(action):
    route = route_of(action)
    if '→' in route:
        return route.split('→', 1)[1].strip()
    return route


def transfer_count(action):
    if not action or action.get('action') != 'TRANSFER':
        return 0
    return max(1, int(action.get('transfer_count') or len(action.get('transfers') or []) or 1))


def build_transfer_options(paths, adaptive, next_gw, remaining_ft, ft_cap):
    """Expose distinct timing/quantity choices from the simulated path set."""
    rows = paths.get('paths') or []
    adaptive_actions = (adaptive.get('recommendation') or {}).get('actions') or []

    def first(row):
        return first_action(row) or {'gw': next_gw, 'action': 'ROLL'}

    def later_transfer(row):
        return next((a for a in (row.get('actions') or [])[1:] if a.get('action') == 'TRANSFER'), None)

    def best(predicate):
        return max((row for row in rows if predicate(row)), key=lambda x: n(x.get('utility_score'), -9999), default=None)

    selected = [
        ('roll', 'Roll to build the bank', best(lambda r: first(r).get('action') == 'ROLL')),
        ('one_now', 'Take one transfer now' if remaining_ft == 0 else 'Use one free transfer now', best(lambda r: first(r).get('action') == 'TRANSFER' and transfer_count(first(r)) == 1)),
        ('multiple_now', f'Use multiple free transfers now', best(lambda r: first(r).get('action') == 'TRANSFER' and transfer_count(first(r)) >= 2)),
        ('staged', 'Wait, then transfer later', best(lambda r: first(r).get('action') == 'ROLL' and later_transfer(r))),
    ]
    roll_row = selected[0][2]
    roll_points = n((roll_row or {}).get('expected_points'))
    recommendation_actions = (paths.get('recommendation') or {}).get('actions') or []
    output = []
    for key, label, row in selected:
        if not row:
            output.append({'key': key, 'label': label, 'available': False})
            continue
        action = first(row)
        later = later_transfer(row)
        count_now = transfer_count(action)
        hit = int(action.get('hit') or 0)
        output.append({
            'key': key,
            'label': label,
            'available': True,
            'recommended_path': (row.get('actions') or []) == recommendation_actions,
            'adaptive_support': (row.get('actions') or []) == adaptive_actions,
            'first_action': action,
            'later_action': later,
            'transfer_count_now': count_now,
            'free_transfers_before': remaining_ft,
            'free_transfers_after_deadline': min(ft_cap, max(0, remaining_ft - count_now) + 1),
            'hit_cost': hit,
            'expected_points': row.get('expected_points'),
            'next_gw_expected_points': row.get('next_gw_expected_points'),
            'next_two_gw_expected_points': row.get('next_two_gw_expected_points'),
            'p10_points': row.get('p10_points'),
            'p90_points': row.get('p90_points'),
            'edge_vs_roll': round(n(row.get('expected_points')) - roll_points, 2) if roll_row else None,
            'ending_bank': row.get('ending_bank'),
            'ending_free_transfers': row.get('ending_free_transfers'),
            'actions': row.get('actions') or [],
        })
    return output


def first_known(*values):
    return next(value for value in values if value is not None)


def recorded_boost(latest):
    return bool(latest.get('next_gw')) and any(
        move.get('event') == latest['next_gw'] and move.get('chip') == 'bboost'
        for move in latest.get('current_squad_transfers') or []
    )


def hit_timing_gate(options, route, hit_cost, required_edge):
    """A paid move must also beat waiting with future free transfers available.

    Single-step six-GW hold comparisons cannot establish the value of paying now.
    Use expected points (already net of hits), never utility scores, on matched paths.
    """
    if not hit_cost:
        return {'required': False, 'clear': True, 'edge_vs_wait': None}
    now = next((o for o in options if o.get('available') and
                route_of(o.get('first_action')) == route and
                o.get('first_action', {}).get('action') == 'TRANSFER'), {})
    wait = next((o for o in options if o.get('key') == 'roll' and o.get('available')), {})
    edge = (round(n(now['expected_points']) - n(wait['expected_points']), 2)
            if now.get('expected_points') is not None and wait.get('expected_points') is not None else None)
    return {'required': True, 'clear': edge is not None and edge >= required_edge,
            'edge_vs_wait': edge, 'required_edge': required_edge,
            'comparison': 'Best path starting with this move versus best path waiting this deadline; both may transfer later, net of hits.'}


def normalise_name(value):
    text = unicodedata.normalize('NFKD', str(value or ''))
    return ''.join(c for c in text if not unicodedata.combining(c)).lower().strip()


def fixture_timing(route, latest, player_pool):
    """Describe when a route's fixture advantage arrives without double-counting it.

    Projected points already contain fixture difficulty, so this is decision
    context and only modulates the small value assigned to an expiring FT.
    """
    if not route or '→' not in route:
        return {'available': False, 'summary': 'No measured transfer route to compare.'}
    out_name, in_name = [x.strip() for x in route.split('→', 1)]
    rows = (latest.get('current_squad_next5') or latest.get('squad_next5') or []) + (player_pool.get('players') or [])
    by_name = {}
    for row in rows:
        by_name.setdefault(normalise_name(row.get('player')), row)
    outgoing = by_name.get(normalise_name(out_name))
    incoming = by_name.get(normalise_name(in_name))
    if not outgoing or not incoming:
        return {'available': False, 'summary': 'Fixture timing unavailable for this route.'}

    next_gw = int(latest.get('next_gw') or 0)
    def difficulties(row):
        fixtures = [f for f in (row.get('fixtures') or []) if int(f.get('gw') or 0) >= next_gw]
        return [float(f.get('difficulty') or 3) for f in fixtures[:3]]
    out_diffs, in_diffs = difficulties(outgoing), difficulties(incoming)
    count = min(len(out_diffs), len(in_diffs), 3)
    if not count:
        return {'available': False, 'summary': 'Fixture timing unavailable for this route.'}
    swings = [out_diffs[i] - in_diffs[i] for i in range(count)]
    weights = [.55, .30, .15][:count]
    weighted = sum(s * w for s, w in zip(swings, weights)) / sum(weights)
    first = swings[0]
    if first >= 1 or weighted >= .6:
        label = 'front_loaded'
        wording = 'The incoming player has the easier immediate fixture run.'
    elif first <= -1 and weighted < 0:
        label = 'defer_friendly'
        wording = 'The outgoing player has the easier immediate fixture; the move can wait unless other evidence changes.'
    else:
        label = 'balanced'
        wording = 'The fixture swing is broadly balanced rather than time-critical.'
    return {
        'available': True,
        'route': route,
        'next_fixture_swing': round(first, 2),
        'weighted_three_fixture_swing': round(weighted, 2),
        'outgoing_difficulties': out_diffs[:count],
        'incoming_difficulties': in_diffs[:count],
        'timing': label,
        'summary': wording,
    }


def completed_current_transfer(latest):
    next_gw = int(latest.get('next_gw') or 0)
    txs = [t for t in (latest.get('current_squad_transfers') or []) if int(t.get('event') or 0) == next_gw]
    if not txs:
        return None
    declared = latest.get('declared_transfer_overlay_applied') or []
    declared_by_ids = {
        (int(t.get('element_out') or 0), int(t.get('element_in') or 0)): t
        for t in declared
    }
    completed_moves = []
    for tx in txs:
        fallback = declared_by_ids.get((int(tx.get('element_out') or 0), int(tx.get('element_in') or 0)), {})
        out_name = tx.get('out_name') or tx.get('element_out_name') or fallback.get('out_name') or ''
        in_name = tx.get('in_name') or tx.get('element_in_name') or fallback.get('in_name') or ''
        completed_moves.append({
            'out': out_name,
            'in': in_name,
            'route': f'{out_name} → {in_name}' if out_name and in_name else None,
            'element_out': tx.get('element_out'),
            'element_in': tx.get('element_in'),
        })
    routes = [move['route'] for move in completed_moves if move.get('route')]
    last = completed_moves[-1]
    return {
        'event': next_gw,
        'out': last.get('out'),
        'in': last.get('in'),
        'route': ' + '.join(routes) if routes else None,
        'transfer_count': len(completed_moves),
        'moves': completed_moves,
        'source': txs[-1].get('source') or txs[-1].get('transfer_source') or latest.get('current_squad_source'),
    }


def route_balance(step, latest, pool, budget):
    """Remaining tenths of a million using sale proceeds, or None if unverified."""
    gw = latest.get('next_gw')
    if not gw or budget.get('next_gw') != gw or pool.get('next_gw') != gw:
        return None
    if budget.get('entry_id') and latest.get('me', {}).get('entry_id') != budget['entry_id']:
        return None
    sales = {p['player_id']: p.get('selling_price') for p in budget.get('players', [])}
    prices = {p['player_id']: p.get('price') for p in pool.get('players', [])}
    try:
        remaining = round(float(latest.get('current_bank', budget.get('bank'))) * 10)
        for move in step.get('transfers') or [step]:
            outgoing = move.get('out_id') or move.get('out_player_id')
            incoming = move.get('in_id') or move.get('in_player_id')
            remaining += round(float(sales[outgoing]) * 10) - round(float(prices[incoming]) * 10)
        return remaining
    except (KeyError, ValueError, TypeError):
        return None


def current_chip_review(latest, review, remaining_ft):
    gw = latest.get('next_gw')
    if not gw or not latest.get('generated_at_utc') or (
        review.get('source_utc') != latest['generated_at_utc']
        or review.get('next_gw') != gw or review.get('starting_ft') != remaining_ft
    ):
        return None
    risk = review.get('risk') or {}
    plan = risk.get('chip_comparison')
    if not plan or plan.get('chip') not in review.get('remaining', []):
        return None
    if len({p['id'] for p in plan.get('squad', [])}) != 15 or plan.get('bank', -1)<0:
        return None
    if not any(p['gw']==gw and p['chip']==plan['chip'] for p in plan['schedule']):
        return None
    return dict(plan,gw=gw,source_utc=review['source_utc'])


def free_hit_window(latest, review, remaining, cap):
    """Use only the current snapshot. Never treat a temporary move as permanent."""
    gw = latest.get('next_gw')
    if not review or not gw or not latest.get('generated_at_utc') or latest.get('confirmed_wildcard'):
        return None
    if latest.get('free_transfers_remaining_next_gw') != remaining or not 0 <= remaining <= cap:
        return None
    if (review.get('source_utc') != latest['generated_at_utc']
            or review.get('next_gw') != gw or review.get('starting_ft') != remaining
            or 'Free Hit' not in review.get('remaining', [])
            or review.get('expiry') not in (gw, gw + 1)):
        return None
    chosen = (review.get('risk') or {}).get('chip_comparison') or {}
    now = review['expiry'] == gw or chosen.get('chip') == 'Free Hit'
    if now and chosen.get('chip') != 'Free Hit' and len(review['remaining']) > 1:
        return None
    before = latest.get('free_transfers_available_before_moves')
    if now and (type(before) is not int or not 0 <= before <= cap):
        return None
    bank = before if now else min(cap, remaining + 1)
    return dict(gw=gw if now else gw + 1, bank=bank, now=now)


def run():
    latest = load(LATEST)
    sim = load(SIM)
    paths = load(PATH_SIM)
    adaptive = load(ADAPTIVE)
    chips = load(CHIPS)
    player_pool = load(PLAYER_POOL)
    from short_term_risk import readiness
    risk_report = load(Path("data/short_term_risk.json"))
    execution_ready, execution_reason = readiness(risk_report, latest.get("next_gw"))

    sim_routes = sim.get('routes') or []
    sim_top = sim.get('recommendation') or (sim_routes[0] if sim_routes else {})
    roll = next((x for x in sim_routes if x.get('action') == 'ROLL'), {})
    sim_edge = n(sim_top.get('expected_points_6gw')) - n(roll.get('expected_points_6gw'))

    path_top = paths.get('recommendation') or {}
    adaptive_top = adaptive.get('recommendation') or {}
    pa = first_action(path_top)
    aa = first_action(adaptive_top)

    sim_route = str(sim_top.get('route') or 'ROLL')
    routes = [sim_route, route_of(pa), route_of(aa)]
    exact_counts = {r: routes.count(r) for r in set(routes)}
    exact_consensus = max(exact_counts.values(), default=0)
    measured_leader_support = routes.count(sim_route)

    incoming = [incoming_of(pa), incoming_of(aa)]
    if sim_top.get('route'):
        incoming.append(sim_route.split('→', 1)[1].strip() if '→' in sim_route else sim_route)
    incoming_counts = {r: incoming.count(r) for r in set(incoming)}
    target_consensus = max(incoming_counts.values(), default=0)
    measured_target = sim_route.split('→', 1)[1].strip() if '→' in sim_route else sim_route
    measured_target_support = incoming.count(measured_target)

    maturity = n(sim.get('season_maturity_weight'), n(paths.get('season_maturity_weight'), .25))
    hit_cost = int(first_known(latest.get('next_transfer_hit_cost'), sim.get('next_transfer_hit_cost'), 0))
    ft_cap = max(1, int(latest.get('free_transfer_cap') or DEFAULT_FREE_TRANSFER_CAP))
    ft_before = int(first_known(latest.get('free_transfers_available_before_moves'),
                                latest.get('free_transfers_next_gw'),
                                (latest.get('me') or {}).get('free_transfers_next_gw'), 1))
    remaining_ft = int(latest.get('free_transfers_remaining_next_gw') if latest.get('free_transfers_remaining_next_gw') is not None else ft_before)
    completed = completed_current_transfer(latest)
    timing = fixture_timing(sim_route, latest, player_pool)
    transfer_options = build_transfer_options(paths, adaptive, int(latest.get('next_gw') or 0), remaining_ft, ft_cap)

    if hit_cost:
        edge_hurdle = 8.0 if maturity < .35 else 6.0 if maturity < .55 else 4.5
        consensus_required = 2
    else:
        edge_hurdle = 3.0 if maturity < .35 else 2.0
        consensus_required = 2

    base_edge_hurdle = edge_hurdle
    hold_next_ft = min(ft_cap, remaining_ft + 1)
    ft_would_expire = remaining_ft >= ft_cap and hit_cost == 0
    if ft_would_expire:
        timing_swing = n(timing.get('weighted_three_fixture_swing')) if timing.get('available') else 0
        expiry_credit = 1.0 if timing_swing >= .5 else .35 if timing_swing <= -.5 else .75
        rollover_pressure = 'expiring'
    elif remaining_ft == ft_cap - 1:
        expiry_credit = 0.0
        rollover_pressure = 'approaching_cap'
    else:
        expiry_credit = 0.0
        rollover_pressure = 'bankable'
    edge_hurdle = max(1.0, edge_hurdle - expiry_credit)

    if ft_would_expire:
        rollover_sentence = (
            f'The bank is at {remaining_ft}/{ft_cap}; holding would forfeit the next free transfer, so the edge hurdle is '
            f'reduced by {expiry_credit:.2f} points, but route agreement is still required.'
        )
    elif remaining_ft == ft_cap - 1:
        rollover_sentence = f'Holding moves the bank from {remaining_ft}/{ft_cap} to {hold_next_ft}/{ft_cap}; nothing expires this deadline, but the following hold would waste a transfer.'
    else:
        rollover_sentence = f'Holding moves the bank from {remaining_ft}/{ft_cap} to {hold_next_ft}/{ft_cap}; no free transfer expires.'

    hit_timing = hit_timing_gate(transfer_options, sim_route, hit_cost, edge_hurdle)
    transfer_clears = (
        sim_top.get('action') == 'TRANSFER'
        and sim_edge >= edge_hurdle
        and hit_timing['clear']
        and measured_leader_support >= consensus_required
    )
    multi_option = next((x for x in transfer_options if x.get('key') == 'multiple_now' and x.get('available')), {})
    multi_action = multi_option.get('first_action') or {}
    multi_route = route_of(multi_action)
    multi_count = transfer_count(multi_action)
    multi_edge = n(multi_option.get('edge_vs_roll'))
    multi_hurdle = edge_hurdle + 1.5
    multi_clears = (
        multi_option.get('recommended_path')
        and multi_option.get('adaptive_support')
        and multi_count >= 2
        and multi_count <= remaining_ft
        and int(multi_option.get('hit_cost') or 0) == 0
        and multi_edge >= multi_hurdle
    )

    budget = load(Path('data/budget_state.json')) or {}
    blocked = None
    if transfer_clears:
        single_cash = route_balance(sim_top, latest, player_pool, budget)
        if single_cash is not None and single_cash < 0:
            blocked = sim_top
            transfer_clears = False
    if multi_clears:
        multi_cash = route_balance(multi_action, latest, player_pool, budget)
        if multi_cash is not None and multi_cash < 0:
            blocked = multi_action
            multi_clears = False

    if multi_clears and not transfer_clears:
        action = 'TRANSFER'
        headline = multi_route
        confidence = min(89, int(64 + min(14, multi_edge * 1.5) + maturity * 7))
        reason = (
            f'The best path uses {multi_count} free transfers together and is {multi_edge:.1f} projected points ahead of '
            f'rolling now across the path horizon. It clears the higher {multi_hurdle:.1f}-point multi-transfer hurdle, '
            f'has adaptive-rival support and costs no hit. {rollover_sentence}'
        )
    elif transfer_clears:
        action = 'TRANSFER'
        headline = sim_route
        confidence = min(91, int(62 + min(16, sim_edge * 1.8) + measured_leader_support * 4 + maturity * 8))
        reason = (
            f'The leading move clears the {edge_hurdle:.1f}-point robustness hurdle after hit cost and '
            f'the same measured route is supported by {measured_leader_support}/3 decision models. '
            f'{rollover_sentence} {timing.get("summary")}'
        )
    else:
        action = 'HOLD'
        headline = 'Transfer complete · hold' if completed else 'Hold / roll'
        confidence = min(88, int(66 + (1 - maturity) * 10 + (3 - measured_leader_support) * 3))
        if hit_cost and completed:
            gate_detail = (
                f'Its {sim_edge:.1f}-point projected edge clears the {edge_hurdle:.1f}-point magnitude hurdle, but the exact route is supported by only '
                f'{measured_leader_support}/3 models, below the required {consensus_required}/3.'
                if sim_edge >= edge_hurdle
                else f'Its {sim_edge:.1f}-point projected edge remains below the {edge_hurdle:.1f}-point magnitude hurdle and the exact route is supported by only {measured_leader_support}/3 models.'
            )
            reason = (
                f'{completed.get("route") or "This week’s transfer"} is already applied. A further move costs -{hit_cost}. '
                f'{gate_detail} '
                f'{rollover_sentence} {timing.get("summary")}'
            )
        elif hit_cost:
            reason = (
                f'A further move costs -{hit_cost}. The best simulated edge is {sim_edge:.1f} over holding and does not '
                f'clear the full magnitude-and-consensus robustness gate. {rollover_sentence} {timing.get("summary")}'
            )
        else:
            reason = (
                f'The leading transfer edge is {sim_edge:.1f} projected points over holding and does not yet clear the '
                f'full evidence hurdle with sufficient agreement on that exact route. {rollover_sentence} {timing.get("summary")}'
            )

    if hit_cost and not hit_timing['clear']:
        timing_edge = hit_timing['edge_vs_wait']
        comparison = (f"only {timing_edge:.2f} projected points ahead of waiting this deadline"
                      if timing_edge is not None else "missing a valid comparison against waiting this deadline")
        reason = (f"Hold: do not take the -{hit_cost} hit now. {sim_route} is {comparison} "
                  f"with future transfers allowed, after hits; it needs {edge_hurdle:.1f}. "
                  f"The {sim_edge:.1f}-point six-GW gain versus keeping the squad unchanged does not establish that paying now is worthwhile. "
                  + (f"{completed.get('route')} is already completed. " if completed else '')
                  + rollover_sentence)

    # One canonical signal for every consumer.  The single-step challenger remains
    # useful evidence, but it must not be presented as the active route when a
    # same-deadline multi-transfer plan is the action that actually cleared.
    if action == 'TRANSFER' and multi_clears and not transfer_clears:
        active_route = multi_route
        active_route_type = 'multi_transfer'
        active_edge = multi_edge
        active_hurdle = multi_hurdle
        active_validation_kind = 'adaptive_rival'
        active_validation_label = 'Adaptive-rival test'
        active_validation_clear = bool(multi_option.get('adaptive_support'))
    else:
        active_route = sim_route
        active_route_type = 'single_transfer' if action == 'TRANSFER' else 'single_transfer_challenger'
        active_edge = sim_edge
        active_hurdle = edge_hurdle
        active_validation_kind = 'model_agreement'
        active_validation_label = 'Model agreement'
        active_validation_clear = measured_leader_support >= consensus_required
    active_gate_clear = action == 'TRANSFER' and (
        (active_route_type == 'multi_transfer' and multi_clears)
        or (active_route_type == 'single_transfer' and transfer_clears)
    )

    best_tc = chips.get('best_triple_captain_window') or {}
    best_bb = chips.get('best_bench_boost_window') or {}
    tc_gain = n(best_tc.get('chip_incremental_expected_points'))
    bb_gain = n(best_bb.get('chip_incremental_expected_points'))
    portfolio = paths.get('chip_portfolio_context') or {}
    pressure = str(portfolio.get('pressure') or 'comfortable').lower()

    chip_play = None
    if pressure in ('urgent', 'critical'):
        candidates = [
            ('Triple Captain', tc_gain, best_tc.get('chip_gw')),
            ('Bench Boost', bb_gain, best_bb.get('chip_gw')),
        ]
        chip_play = max(candidates, key=lambda x: x[1], default=None)
    chip_action = 'HOLD'
    chip_reason = (
        f'Hold chips. Best visible TC uplift is {tc_gain:.1f} and BB uplift is {bb_gain:.1f}, but the first-half portfolio '
        f'remains {pressure} with {int(portfolio.get("slack_gameweeks") or 0)} slack Gameweeks. Preserve option value for stronger blank/double or squad-structure windows.'
    )
    if chip_play and chip_play[1] >= 12:
        chip_action = 'CONSIDER'
        chip_reason = f'{chip_play[0]} in GW{chip_play[2]} has the strongest current visible window, but should still be checked against the remaining half-season portfolio before activation.'

    chip_review = current_chip_review(latest, load(Path('data/chip_sequence_review.json')), remaining_ft)
    if chip_review:
        chip_action = 'CONSIDER'
        chip_reason = f"Review {chip_review['chip']} for GW{latest['next_gw']} before making ordinary transfers."
        if chip_review.get('roll'):
            edge = chip_review['roll']['edge']
            chip_reason += f" The full sequence projects {edge:+.1f} points versus banking through GW{chip_review['through']}."
        chip_reason += " Verify prices, availability and the deadline in FPL before activating."
        execution_ready = False
        execution_reason = chip_reason + (' ' + execution_reason if execution_reason else '')

    from short_term_risk import compare_first_steps
    risk_report['first_step_sensitivity'] = compare_first_steps(latest, player_pool, transfer_options)
    next_plan = first_action(path_top) or {}
    adaptive_plan = first_action(adaptive_top) or {}
    if action == 'TRANSFER':
        blocked = None
        cash = route_balance(multi_action if multi_clears and not transfer_clears else sim_top,
                             latest, player_pool, budget)
        if cash is None:
            execution_ready = False
            execution_reason = 'Verify selling prices and bank in FPL. ' + (execution_reason or '')
        elif cash == 0:
            reason += ' No budget buffer. A £0.1m adverse change prevents this move.'
    elif blocked:
        reason = 'The projected route exceeds available funds at estimated selling prices. Recheck alternatives before committing.'
        execution_ready = False
        execution_reason = reason
    if latest.get('confirmed_wildcard'):
        action, headline, execution_ready = 'HOLD', 'Wildcard confirmed', False
        reason = execution_reason = 'Wildcard recorded. Review the updated starting XI, captain and bench.'
        chip_action, chip_reason, chip_review = 'HOLD', 'Wildcard already recorded for this gameweek.', None
        blocked = None
        transfer_clears = multi_clears = active_gate_clear = False
        active_route = 'Wildcard confirmed'
        active_route_type = 'confirmed_wildcard'
    window = free_hit_window(latest, load(Path('data/chip_sequence_review.json')), remaining_ft, ft_cap)
    if window:
        week, bank = window['gw'], window['bank']
        note = (f"Free Hit scenario GW{week}: {bank}/{ft_cap} transfers carry into GW{week+1}. "
                "All moves that week are temporary. No extra transfer accrues.")
        if window['now']:
            action, headline, execution_ready = 'HOLD', 'Review Free Hit before transfers', False
            reason = execution_reason = note + ' Confirm chip availability before activation.'
            chip_action = 'CONSIDER'
            if not chip_review or chip_review.get('chip') != 'Free Hit':
                chip_review = None
                chip_reason = 'Review Free Hit before the chip deadline. Verify the squad in FPL.'
            blocked = None
            transfer_clears = multi_clears = active_gate_clear = False
            active_route, active_route_type = headline, 'hold'
            ft_would_expire, hold_next_ft, expiry_credit = False, bank, 0
            rollover_pressure = 'none'
            next_plan = adaptive_plan = dict(gw=week, action='HOLD')
            for option in transfer_options:
                option.update(available=False, recommended_path=False, adaptive_support=False,
                              label='Permanent route paused for Free Hit review', later_action=None)
        else:
            one = remaining_ft or None
            note = f"Rolling now gives {bank}/{ft_cap}. " + note
            if one is not None:
                note += f" One permanent move now leaves {one}/{ft_cap} after Free Hit."
            reason = reason.replace(rollover_sentence, note)
            if note not in reason:
                reason += ' ' + note
            for option in transfer_options:
                if (option.get('later_action') or {}).get('gw') == week:
                    option['later_action'] = None
                    if option.get('key') == 'staged':
                        option.update(available=False, recommended_path=False, adaptive_support=False)
        chip_reason = note + ' ' + (chip_reason or '')

    if chip_review:
        # Keep rejected candidates separate from unresolved risks in the selected squad.
        by_id = {p['player_id']: p for p in player_pool.get('players', [])}
        incoming = [p for p in chip_review['squad'] if p.get('new')]
        risk_report['chip_incoming_checked'] = [p['name'] for p in incoming]
        risk_report['excluded_boost_buys'] = chip_review.get('excluded_buys', [])
        alerts = []
        for pick in incoming:
            p = by_id.get(pick['id'], {})
            if p.get('availability') == 1 and p.get('fpl_status') == 'a' and not (p.get('short_term_review') or {}).get('unresolved'):
                continue
            summary = p.get('news') or 'Availability needs verification'
            alerts.append(pick['name'] + ' — ' + summary)
            if not any(x.get('player_id') == pick['id'] for x in risk_report.get('risks', [])):
                risk_report.setdefault('risks', []).append(dict(player_id=pick['id'], player=pick['name'],
                    kind='chip_incoming', summary=summary, unresolved=True, sources=[],
                    assumption='Check before chip use', official_availability=p.get('availability')))
        notes = []
        if alerts:
            risk_report['execution_ready'] = execution_ready = False
            notes.append('Check incoming players before committing. ' + ' · '.join(alerts))
        if chip_review['chip'] == 'Bench Boost':
            excluded = risk_report['excluded_boost_buys']
            if excluded:
                notes.append('Excluded from Bench Boost purchases — ' + ', '.join(
                    x['player'] + ' (' + (x.get('news') or 'availability unconfirmed') + ')' for x in excluded))
            price_check = chip_review.get('price_review')
            if price_check:
                notes.append(f"Estimated £{price_check['spare_tenths']/10:.1f}m spare.")
                if price_check['pressure']:
                    notes.append('Strong adverse price pressure on ' + ', '.join(price_check['pressure']) +
                        f". One £0.1m move each would leave £{price_check['stressed_tenths']/10:.1f}m.")
        if notes:
            chip_reason = ' '.join(notes + [chip_reason])
            execution_reason = ' '.join(notes + [execution_reason or ''])

    missing_wait = bool(hit_cost and not hit_timing['clear'] and hit_timing['edge_vs_wait'] is None)
    if recorded_boost(latest) and not latest.get('confirmed_wildcard'):
        chip_action, chip_review = 'VERIFY', None
        chip_reason = 'Bench Boost recorded. Verify activation and all 15 players in FPL.'
        execution_reason = chip_reason
        execution_ready = False
        if action == 'HOLD' and missing_wait and not blocked:
            reason = f'Hold. No valid comparison with waiting justifies another −{hit_cost} points.'
    output = {
        'budget_blocked': {k: blocked[k] for k in ('route','transfers','out_id','in_id','out_player_id','in_player_id') if k in blocked} if blocked else None,
        'budget_step': {'route': sim_route, 'out_id': sim_top.get('out_player_id'), 'in_id': sim_top.get('in_player_id')} if transfer_clears else None,
        'status': 'SUCCESS',
        'generated_at_utc': datetime.now(timezone.utc).isoformat(),
        'version': 4,
        'current_gw': latest.get('current_gw'),
        'next_gw': latest.get('next_gw'),
        'current_action': {
            'action': action,
            'headline': headline,
            'confidence': confidence,
            'comparison_incomplete': missing_wait,
            'execution_ready': execution_ready,
            'execution_reason': execution_reason,
            'reason': reason,
            'completed_transfer': completed,
            'free_transfers_remaining': remaining_ft,
            'free_transfer_cap': ft_cap,
            'free_transfer_would_expire_on_hold': ft_would_expire,
            'next_transfer_hit_cost': hit_cost,
            'transfer_count': multi_count if multi_clears and not transfer_clears else (1 if action == 'TRANSFER' else 0),
        },
        'robustness': {
            'season_maturity_weight': round(maturity, 3),
            'single_step_leader': sim_top.get('route'),
            'single_step_edge_over_hold_6gw': round(sim_edge, 2),
            'multi_gw_first_action': route_of(pa),
            'adaptive_rival_first_action': route_of(aa),
            'exact_route_consensus_models': exact_consensus,
            'measured_leader_support_models': measured_leader_support,
            'same_incoming_target_consensus_models': target_consensus,
            'measured_target_support_models': measured_target_support,
            'base_required_edge': base_edge_hurdle,
            'required_edge': edge_hurdle,
            'required_consensus_models': consensus_required,
            'transfer_clears_gate': transfer_clears,
            'multi_transfer_clears_gate': multi_clears,
            'multi_transfer_route': multi_route if multi_option else None,
            'multi_transfer_count': multi_count,
            'multi_transfer_edge_over_roll': round(multi_edge, 2),
            'multi_transfer_required_edge': round(multi_hurdle, 2),
            'active_route': active_route,
            'active_route_type': active_route_type,
            'active_edge_over_hold_6gw': round(active_edge, 2),
            'active_required_edge': round(active_hurdle, 2),
            'active_validation_kind': active_validation_kind,
            'active_validation_label': active_validation_label,
            'active_validation_clear': active_validation_clear,
            'active_transfer_gate_clear': active_gate_clear,
            'free_transfers_before_moves': ft_before,
            'free_transfers_before_decision': remaining_ft,
            'free_transfer_cap': ft_cap,
            'free_transfer_headroom': max(0, ft_cap - remaining_ft),
            'hold_next_week_free_transfers': hold_next_ft,
            'free_transfer_would_expire_on_hold': ft_would_expire,
            'rollover_pressure': rollover_pressure,
            'rollover_edge_credit': round(expiry_credit, 2),
            'fixture_timing': timing,
            'hit_timing': hit_timing,
        },
        'forward_plan': {
            'free_hit_scenario': window,
            'primary_path_first_action': next_plan,
            'adaptive_path_first_action': adaptive_plan,
            'note': 'Forward paths are planning evidence, not instructions to pre-commit future transfers. Re-optimise after each deadline and new information.',
        },
        'transfer_options': transfer_options,
        'team_news_review': risk_report,
        'chips': {
            'action': chip_action,
            'review': chip_review,
            'reason': chip_reason,
            'best_visible_triple_captain': best_tc,
            'best_visible_bench_boost': best_bb,
            'portfolio_pressure': pressure,
            'latest_safe_start_gw': portfolio.get('latest_safe_start_gw'),
        },
        'method_note': 'Authoritative decision gate. It synthesises single-step Monte Carlo, same-deadline one/two/three-transfer routes, multi-GW staged paths, probabilistic rival response, the five-transfer rollover ceiling, fixture timing, live transfer-hit state, season maturity and chip option value. Multiple transfers are promoted only when they fit inside the live free-transfer bank, beat rolling by the higher multi-transfer hurdle and retain adaptive-rival support. Fixture difficulty is already priced into projected points; timing is used as context and to scale only the small credit for a transfer that would otherwise expire.',
    }

    latest['decision_synthesis'] = output
    LATEST.write_text(json.dumps(latest, indent=2, ensure_ascii=False) + '\n')
    OUT.write_text(json.dumps(output, indent=2, ensure_ascii=False) + '\n')

    # Persist the monitoring signal after the authoritative files are written.
    try:
        from decision_signal_history import run as record_signal_history
        record_signal_history()
    except Exception as exc:
        print(json.dumps({'warning': 'decision_signal_history_failed', 'error': str(exc)}))

    print(json.dumps({'status': 'SUCCESS', 'action': action, 'headline': headline, 'sim_edge': round(sim_edge, 2), 'measured_support': measured_leader_support, 'chip_action': chip_action}))


if __name__ == '__main__':
    run()
