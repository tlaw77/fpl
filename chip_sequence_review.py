"""Score legal chip sequences against the same six-week unchanged-squad baseline."""
from itertools import permutations, combinations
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

    base = project(latest.get('current_squad_next5') or latest['squad_next5'])
    fh = {r['gw']: r['expected_objective_points'] for r in optimizer['free_hit_windows']}
    candidates = [optimizer['best_wildcard'], *optimizer['free_hit_windows']]
    squads = [project(r['squad']) for r in candidates]
    eligible = [g for g in weeks if g <= expiry]
    chips = inventory['remaining_this_half']
    best = {}
    for size in range(min(len(chips), len(eligible)) + 1):
        for order in permutations(chips, size):
            for dates in combinations(eligible, size):
                plan = dict(zip(dates, order))
                last_fh = inventory.get('last_free_hit_gw')
                if any(c == 'Free Hit' and (g not in fh or last_fh == g - 1) for g, c in plan.items()):
                    continue
                wc = next((g for g in dates if plan[g] == 'Wildcard'), 99)
                for idx, squad in enumerate(squads if wc < 99 else [base]):
                    gain = 0
                    lines = []
                    for g in weeks:
                        xi, bench, captain, ids = (squad if g >= wc else base)[g]
                        chip = plan.get(g)
                        score = fh[g] if chip == 'Free Hit' else xi
                        score += bench if chip == 'Bench Boost' else captain if chip == 'Triple Captain' else 0
                        gain += score - base[g][0]
                        if chip:
                            row = {'gw': g, 'chip': chip}
                            if chip == 'Wildcard':
                                row['squad'] = [p['player'] for p in candidates[idx]['squad']]
                            if chip == 'Bench Boost':
                                row.update(bench_points=round(bench, 1), original_bench=round(base[g][1], 1),
                                           bench=[players[i]['player'] for i in ids])
                            lines.append(row)
                    action = plan.get(first, 'Hold')
                    key = (round(gain, 5), -int(plan.get(19) == 'Free Hit'), -size)
                    if action not in best or key > best[action][0]:
                        best[action] = (key, lines)
    ranked = sorted(best.items(), key=lambda item: item[1][0], reverse=True)
    rivals = [r for r in strategy['managers'] if r['rank'] < me['rank']]
    target = max(rivals, key=lambda r: r['rank'], default=None)
    return dict(next_gw=first, expiry=expiry, remaining=chips, slots=expiry-first+1,
                through=weeks[-1], action=ranked[0][0], gain=round(ranked[0][1][0][0], 1),
                plan=ranked[0][1][1], alternatives={a: round(v[0][0], 1) for a,v in ranked[1:]},
                next_rank_gap=target['total_points']-me['total_points'] if target else None)


if __name__ == '__main__':
    (DATA / 'chip_sequence_review.json').write_text(json.dumps(evaluate(), indent=2) + '\n')
