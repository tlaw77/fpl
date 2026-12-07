"""Score legal chip sequences against the same six-week unchanged-squad baseline."""
from itertools import permutations, combinations
from functools import lru_cache
import json
from pathlib import Path

import full_squad_chip_optimizer as opt

DATA = Path('data')


def read(name):
    return json.loads((DATA / (name + '.json')).read_text())


def evaluate():
    latest, strategy, optimizer = map(read, ['latest', 'strategy', 'full_squad_chip_optimizer'])
    first = latest['next_gw']
    expiry = 19 if first <= 19 else 38
    weeks = list(range(first, min(38, first + 5) + 1))
    me = strategy['me']
    inventory = me['inventory']
    if inventory['planning_gw'] != first or not optimizer['best_wildcard'] or optimizer['best_wildcard']['gameweeks'][0]['gw'] != first:
        raise ValueError('Waiting for aligned squad and inventory snapshots')
    pool = read('player_pool')['players']
    players = {opt.pid(p): p for p in pool}
    scores = [p.get('six_gw_score') or 0 for p in pool]
    lo, hi = (opt.s.percentile(scores, q) for q in (.1, .9))
    scout = opt.s.scout_lookup(read('scout_consensus'))
    market = opt.s.market_lookup(read('market'))
    exp = {g: {i: opt.calibrated_expected_gw(p, g, lo, hi, scout, market, current_gw=latest['current_gw'])
               for i, p in players.items()} for g in weeks}

    def project(squad):
        ids = {opt.pid(p) for p in squad}
        if len(ids) != 15 or not ids <= players.keys():
            raise ValueError('Incomplete squad projection')
        rows = {}
        for g in weeks:
            total, xi, captain = opt.p.lineup_expected([players[i] for i in sorted(ids)], g, exp)
            bench = sorted(ids.difference(xi))
            rows[g] = (total, sum(exp[g][i][0] for i in bench), exp[g][captain][0], bench)
        return rows

    current = frozenset(opt.pid(p) for p in (latest.get('current_squad_next5') or latest['squad_next5']))
    @lru_cache(None)
    def projections(ids):
        return project([players[i] for i in ids])

    base = projections(current)
    paths = read('path_simulation')
    budget = read('budget_state')
    start_ft = latest.get('free_transfers_remaining_next_gw')
    if start_ft is None or budget['next_gw'] != first:
        raise ValueError('Waiting for current transfer balance')
    price = {i: round(p['price'] * 10) for i,p in players.items()}
    sales = {p['player_id']: round(p['selling_price'] * 10) for p in budget['players']}
    candidates = [optimizer['best_wildcard'], *optimizer['free_hit_windows']]
    squads = list(dict.fromkeys(frozenset(opt.pid(p) for p in r['squad']) for r in candidates))
    fh = {r['gw']: frozenset(opt.pid(p) for p in r['squad']) for r in optimizer['free_hit_windows']}
    routes = {()}
    for path in paths['paths']:
        actions = path['actions']
        if not actions or actions[0]['gw'] != first:
            continue
        moves = []
        for act in actions:
            bundle = tuple((t['out_id'], t['in_id']) for t in act.get('transfers', []))
            if bundle:
                moves.append((act['gw'], bundle))
                routes.add(tuple(moves))

    def cost(old, new, original):
        return sum(price[i] for i in new-old) - sum(sales.get(i, price[i]) if i in original else price[i] for i in old-new)

    eligible = [g for g in weeks if g <= expiry]
    chips = inventory['remaining_this_half']
    best = {}
    def score(plan, route, wc_squad):
        ids, original = current, current
        bank, ft = round(budget['bank']*10), start_ft
        gain, lines, transactions = 0, [], []
        for g in weeks:
            chip = plan.get(g)
            active = ids
            hit = 0
            if chip in ('Free Hit','Wildcard'):
                active = fh[g] if chip == 'Free Hit' else wc_squad
                spend = cost(ids, active, original)
                if spend > bank:
                    return
                if chip == 'Wildcard':
                    bank -= spend
                    ids = active
                    original &= ids
            else:
                bundle = route.get(g, ())
                outs = {x for x,y in bundle}
                ins = {y for x,y in bundle}
                if not outs <= ids or ins & ids:
                    return
                active = (ids-outs)|ins
                spend = cost(ids, active, original)
                if spend > bank or not opt.p.valid_club_limit([players[i] for i in active]):
                    return
                bank -= spend
                ids = active
                original &= ids
                hit = max(0,len(bundle)-ft)*paths['transfer_hit_cost']
                if bundle:
                    transactions.append(dict(gw=g, moves=[players[x]['player']+' → '+players[y]['player'] for x,y in bundle], hit=hit))
                ft=min(paths['max_free_transfers'],max(0,ft-len(bundle))+1)
            xi, bench, captain, subs = projections(active)[g]
            gain += xi - base[g][0] - hit
            if chip:
                row = dict(gw=g, chip=chip)
                if chip == 'Bench Boost':
                    gain += bench
                    row.update(bench_points=round(bench,1),original_bench=round(base[g][1],1),bench=[players[i]['player'] for i in subs])
                elif chip == 'Triple Captain':
                    gain += captain
                elif chip == 'Wildcard':
                    row['squad']=[players[i]['player'] for i in sorted(ids)]
                lines.append(row)
            if g == first:
                opening = active
        action=plan.get(first,'Hold')
        key=(round(gain,5),-int(plan.get(19)=='Free Hit'),ft,-len(plan))
        if action not in best or key>best[action][0]:
            best[action]=(key,lines,transactions,opening)

    for size in range(min(len(chips), len(eligible))+1):
        for order in permutations(chips,size):
            for dates in combinations(eligible,size):
                plan=dict(zip(dates,order))
                if any(c=='Free Hit' and (g not in fh or inventory.get('last_free_hit_gw')==g-1) for g,c in plan.items()):
                    continue
                for route in sorted(routes):
                    for candidate in squads if 'Wildcard' in order else [None]:
                        score(plan,dict(route),candidate)
    ranked = sorted(best.items(), key=lambda item: item[1][0], reverse=True)
    rivals = [r for r in strategy['managers'] if r['rank'] < me['rank']]
    target = max(rivals, key=lambda r: r['rank'], default=None)
    elite = read('elite_benchmark')
    elite_rows = elite['template']['squad'] if elite.get('current_gw')==latest['current_gw'] else []
    rival = next((r for r in latest['rivals'] if target and r['entry_id']==target['entry_id']), {})
    rival_ids = {p['player_id'] for p in rival.get('picks', [])}
    def exposure(ids):
        return dict(elite_core=[p['player'] for p in elite_rows if p['elite_ownership_pct']>=50 and p['player_id'] in ids],
                    rival_shared=len(ids & rival_ids) if rival_ids else None)
    return dict(next_gw=first, expiry=expiry, remaining=chips, slots=expiry-first+1,
                through=weeks[-1], action=ranked[0][0], gain=round(ranked[0][1][0][0], 1),
                starting_ft=start_ft, route_count=len(routes), rival=rival.get("team_name"),
                comparisons=[dict(action=a,gain=round(v[0][0],1),moves=v[2],plan=v[1],**exposure(v[3])) for a,v in ranked],
                plan=ranked[0][1][1], alternatives={a: round(v[0][0], 1) for a,v in ranked[1:]},
                next_rank_gap=target['total_points']-me['total_points'] if target else None)


if __name__ == '__main__':
    (DATA / 'chip_sequence_review.json').write_text(json.dumps(evaluate(), indent=2) + '\n')
