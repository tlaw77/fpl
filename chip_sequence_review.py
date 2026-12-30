"""Score legal chip sequences against the same six-week unchanged-squad baseline."""
from itertools import permutations, combinations
from functools import lru_cache
import json
import random
from rival_rebase import rebase
import league_strategy as league
from collections import Counter
from pathlib import Path

import full_squad_chip_optimizer as opt

DATA = Path('data')


def read(name):
    return json.loads((DATA / (name + '.json')).read_text())


def evaluate():
    latest, strategy, optimizer = map(read, ['latest', 'strategy', 'full_squad_chip_optimizer'])
    latest, reports = rebase(latest, strategy)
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
            rows[g] = (total, sum(exp[g][i][0] for i in bench), exp[g][captain][0], bench, xi, captain)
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

    locked = bool(latest.get('confirmed_wildcard'))
    eligible = [g for g in weeks if g <= expiry]
    own_dates = eligible[1:] if locked else eligible
    chips = inventory['remaining_this_half']
    leader = min(latest.get('rivals', []), key=lambda r: r['rank'], default={})
    leader_ids = {p['player_id'] for p in leader.get('picks', [])}
    elite = read('elite_benchmark')
    elite_rows = elite['template']['squad'] if elite.get('current_gw') == latest['current_gw'] else []
    core = {p['player_id'] for p in elite_rows if p['elite_ownership_pct'] >= 50}

    def legal(ids):
        positions = Counter(players[i]['position'] for i in ids)
        return positions == dict(GKP=2, DEF=5, MID=5, FWD=3) and opt.p.valid_club_limit([players[i] for i in ids])

    # Explore alternative Wildcards with more or less exposure to the leader.
    seed = squads[0]
    values = {i: sum(exp[g][i][0] for g in weeks) for i in players}
    for protect in (False, True):
        variants = []
        for outgoing in sorted(seed):
            if (outgoing in leader_ids) == protect:
                continue
            choices = [i for i in players if i not in seed and (i in leader_ids) == protect
                       and players[i]['position'] == players[outgoing]['position']]
            for incoming in sorted(choices, key=lambda i: -values[i])[:8]:
                candidate = (seed - {outgoing}) | {incoming}
                if legal(candidate) and cost(current, candidate, current) <= round(budget['bank']*10):
                    variants.append((values[incoming]-values[outgoing],candidate))
        squads.extend(sq for _,sq in sorted(variants,key=lambda v:-v[0])[:4] if sq not in squads)

    best = {}
    finalists = {}
    @lru_cache(None)
    def lineup(ids,g,chip):
        _,_,_,bench,xi,captain = projections(ids)[g]
        active = list(xi) + [captain]
        if chip == 'Bench Boost':
            active.extend(bench)
        if chip == 'Triple Captain':
            active.append(captain)
        return tuple(sorted(active))

    def score(plan, route, wc_squad, opening_fh=None):
        ids, original = current, current
        bank, ft = round(budget['bank']*10), start_ft
        gain, lines, transactions = 0, [], []
        lineups, hits = [], 0
        for g in weeks:
            chip = plan.get(g)
            active = ids
            hit = 0
            if chip in ('Free Hit','Wildcard'):
                active = (opening_fh if g==first else fh[g]) if chip == 'Free Hit' else wc_squad
                if active == ids or not legal(active):
                    return
                spend = cost(ids, active, original)
                if spend > bank:
                    return
                if chip == 'Wildcard':
                    bank -= spend
                    ids = active
                    original &= ids
            else:
                bundle = route.get(g, ())
                if locked and g==first and bundle:
                    return
                outs = {x for x,y in bundle}
                ins = {y for x,y in bundle}
                if len(outs)!=len(bundle) or len(ins)!=len(bundle) or not outs <= ids or ins & ids:
                    return
                active = (ids-outs)|ins
                spend = cost(ids, active, original)
                if spend > bank or not legal(active):
                    return
                bank -= spend
                ids = active
                original &= ids
                hit = max(0,len(bundle)-ft)*paths['transfer_hit_cost']
                if bundle:
                    transactions.append(dict(gw=g, moves=[players[x]['player']+' → '+players[y]['player'] for x,y in bundle], hit=hit))
                if not (locked and g==first):
                    ft=min(paths['max_free_transfers'],max(0,ft-len(bundle))+1)
            if g == first:
                next_ft = ft
            lineups.append(lineup(active,g,chip))
            hits += hit
            xi, bench, captain, subs, _, _ = projections(active)[g]
            gain += xi - base[g][0] - hit
            if chip:
                row = dict(gw=g, chip=chip)
                if chip == 'Bench Boost':
                    gain += bench
                    row.update(bench_points=round(bench,1),original_bench=round(base[g][1],1),bench=[players[i]['player'] for i in subs])
                elif chip == 'Triple Captain':
                    gain += captain
                elif chip in ('Wildcard','Free Hit'):
                    # A Free Hit changes this week's scored squad, not the permanent squad.
                    row['squad']=[players[i]['player'] for i in sorted(active)]
                    if chip == 'Free Hit':
                        window = next(w for w in optimizer['free_hit_windows'] if w['gw']==g)
                        if window.get('strategy'):
                            row.update(strategy=window['strategy'], bench_cost=window.get('bench_cost'))
                        if g == first:
                            clubs, defence = stacks(projections(active)[g][4])
                            row.update(strategy=variants[active], ids=sorted(active), clubs=clubs, defence=defence,
                                       prices=fh_prices(active), bench_cost=sum(price[i] for i in subs)/10)
                lines.append(row)
            if g == first:
                opening = active
        action=plan.get(first,'Hold')
        key=(round(gain,5),int(first==expiry and action=='Free Hit'),ft,-len(plan))
        # Retain different opening moves and Wildcard timings for the rank simulation.
        wc_week = next((g for g,c in plan.items() if c=='Wildcard'),None)
        signature = (action, opening, wc_week, wc_squad, next_ft)
        if signature not in finalists or key > finalists[signature][0]:
            finalists[signature] = (key, tuple(lineups), hits, lines, transactions, opening, next_ft)
        if action not in best or key>best[action][0]:
            best[action]=(key,lines,transactions,opening)

    # Ordinary XI shortlists can omit valuable bench-only replacements.
    # Limit extra paths to immediate Bench Boost and free, legal singles.
    boost_routes = set()
    boost_options = []
    if not locked and start_ft > 0 and 'Bench Boost' in chips:
        for out in sorted(current):
            review = players[out].get('minutes_review') or {}
            recent = review.get('recent_minutes') or []
            if out not in base[first][3] and not (recent and recent[-1] == 0):
                continue
            choices = []
            for inc, player in players.items():
                if inc in current or player['position'] != players[out]['position']:
                    continue
                new = (current - {out}) | {inc}
                spare = round(budget['bank'] * 10) - cost(current, new, current)
                if spare < 0 or player.get('availability') != 1 or not legal(new):
                    continue
                gain = exp[first][inc][0] - exp[first][out][0]
                if gain > 0:
                    choices.append((gain, values[inc], inc, spare))
            for gain, _, inc, spare in sorted(choices, reverse=True)[:3]:
                boost_routes.add(((first, ((out, inc),)),))
                boost_options.append(dict(out_id=out, in_id=inc, spare_tenths=spare,
                                          gw_gain=round(gain, 2)))

    # Also test using a remaining free transfer alongside an opening bundle.
    for single in tuple(boost_routes):
        out, inc = single[0][1][0]
        for path in routes:
            if not path or path[0][0] != first:
                continue
            bundle = path[0][1]
            if len(bundle) >= start_ft or any(o == out or i == inc for o, i in bundle):
                continue
            combined = bundle + ((out, inc),)
            new = (current - {o for o, i in combined}) | {i for o, i in combined}
            if legal(new) and cost(current, new, current) <= round(budget['bank'] * 10):
                boost_routes.add(((first, combined),) + path[1:])

    # A path selected for the XI may contain a flagged purchase. Test
    # dropping each leg and replacing flagged buys before ranking BB plans.
    from short_term_risk import availability
    def fit(i):
        p = players[i]
        return p.get('availability') == 1 and p.get('fpl_status') == 'a' and availability(p, first) >= 1 and not (p.get('short_term_review') or {}).get('unresolved', False)

    excluded = set()
    if 'Bench Boost' in chips and not locked:
        for path in sorted(routes | boost_routes):
            if not path or path[0][0] != first:
                continue
            bundle = path[0][1]
            if len(bundle) > start_ft:
                continue
            for out, inc in bundle:
                rest = tuple(pair for pair in bundle if pair[0] != out)
                if rest:
                    boost_routes.add(((first, rest),))
                if fit(inc):
                    continue
                excluded.add(inc)
                base_ids = (current - {o for o,i in bundle}) | {i for o,i in rest}
                possible = []
                for i in players:
                    if i in current or i in base_ids or not fit(i) or players[i]['position'] != players[out]['position']:
                        continue
                    new = base_ids | {i}
                    spare = round(budget['bank']*10) - cost(current,new,current)
                    if spare >= 0 and legal(new):
                        possible.append((exp[first][i][0], values[i], spare, i))
                for _, _, _, i in sorted(possible, reverse=True)[:4] + sorted(possible,key=lambda x:-x[1])[:2]:
                    boost_routes.add(((first, rest + ((out,i),)),) + path[1:])

    # Keep a version without speculative later buys and allow one
    # bench upgrade alongside a reduced opening bundle.
    for path in sorted(routes | boost_routes):
        if not path or path[0][0] != first:
            continue
        bundle = path[0][1]
        boost_routes.add((path[0],))
        if 2 < len(bundle) <= min(5, start_ft):
            for size in range(1,len(bundle)):
                for subset in combinations(bundle,size):
                    boost_routes.add(((first,subset),))
        if len(bundle) != 1 or start_ft < 2 or not fit(bundle[0][1]):
            continue
        out, inc = bundle[0]
        for row in boost_options:
            if row['out_id'] != out and row['in_id'] != inc:
                boost_routes.add(((first, bundle + ((row['out_id'],row['in_id']),)),))

    market_snapshot = read('market')
    status = {p['player_id']: p.get('market_status') or '' for p in market_snapshot['players']}
    purchases = {p['player_id']:p.get('purchase_price') for p in budget['players']}
    def fh_prices(ids):
        spare = round(budget['bank']*10) - cost(current,ids,current)
        rises = [i for i in sorted(ids-current) if status.get(i,'').endswith('rise_pressure')]
        falls, protected = [], []
        for i in sorted(current-ids):
            if not status.get(i,'').endswith('fall_pressure'):
                continue
            paid = purchases.get(i)
            premium = price[i]-round(paid*10) if paid is not None else 0
            (protected if premium>0 and premium%2 else falls).append(i)
        names = lambda group: [players[i]['player'] for i in group]
        return dict(spare=spare, stressed=spare-len(rises)-len(falls),
                    rises=names(rises), falls=names(falls), protected=names(protected),
                    strong=names([i for i in rises+falls if status[i].startswith('strong_')]),
                    as_of=market_snapshot.get('generated_at_utc'), confidence=budget.get('budget_confidence'),
                    missing=len((current ^ ids)-status.keys()))
    def stacks(xi):
        clubs = Counter(players[i]['club'] for i in xi)
        defence = Counter(players[i]['club'] for i in xi if players[i]['position'] in ('GKP','DEF'))
        return ({k:v for k,v in clubs.items() if v>1},{k:v for k,v in defence.items() if v>1})
    @lru_cache(None)
    def assess(ids):
        pts, xi, _ = opt.p.lineup_expected([players[i] for i in sorted(ids)], first, exp)
        clubs, defence = stacks(xi)
        return pts, frozenset(xi), sum(v-2 for v in clubs.values()), sum(v-1 for v in defence.values())
    def free_hit_choices(seed):
        # Search same-position replacements, reselecting XI and captain at every step.
        choices = {}
        for pos in opt.POS_ORDER:
            pool_ids = [i for i in players if players[i]['position']==pos and price[i]>0 and fit(i)]
            choices[pos] = sorted(pool_ids,key=lambda i:(-exp[first][i][0],price[i],i))[:18]
        def variant(split):
            ids = seed
            def rank(team):
                pts, xi, triples, pairs = assess(team)
                return (triples+(pairs if split else 0), -round(pts,6), -fh_prices(team)['stressed'], sorted(team))
            for _ in range(8):
                if rank(ids)[0]==0:
                    return ids
                _, xi, _, _ = assess(ids)
                clubs, defence = stacks(sorted(xi))
                options = [ids]
                for i in sorted(xi):
                    pos, team = players[i]['position'], players[i]['club']
                    if clubs.get(team,0)<3 and not (split and team in defence and pos in ('GKP','DEF')):
                        continue
                    for j in choices[pos]:
                        if j in ids or players[j]['club']==team:
                            continue
                        trial = ids-{i}|{j}
                        if trial!=current and legal(trial) and fh_prices(trial)['spare']>=0:
                            options.append(trial)
                winner = min(options,key=rank)
                if rank(winner)[0]>=rank(ids)[0]:
                    return None
                ids = winner
            return ids if not rank(ids)[0] else None
        result = {seed:'Attack Strong'}
        used = {assess(seed)[1]}
        for label, split in [('Max two per club',False),('Split defence',True)]:
            candidate = variant(split)
            if candidate and assess(candidate)[1] not in used:
                used.add(assess(candidate)[1])
                result[candidate] = label
        return result
    variants = free_hit_choices(fh[first]) if first in fh and 'Free Hit' in chips and not locked and inventory.get('last_free_hit_gw')!=first-1 else {}

    for size in range(min(len(chips), len(own_dates))+1):
        for order in permutations(chips,size):
            for dates in combinations(own_dates,size):
                plan=dict(zip(dates,order))
                if any(c=='Free Hit' and (g not in fh or inventory.get('last_free_hit_gw')==g-1) for g,c in plan.items()):
                    continue
                options = routes | boost_routes if plan.get(first) == 'Bench Boost' else routes
                for route in sorted(options):
                    if plan.get(first) == 'Bench Boost':
                        buys = dict(route).get(first, ())
                        excluded.update(i for _, i in buys if not fit(i))
                        if any(not fit(i) for _, i in buys):
                            continue
                    # Do not rely on an unconfirmed recovery in a later permanent transfer.
                    if any(not fit(i) for g, pairs in route if g > first and plan.get(g) not in ('Free Hit','Wildcard') for _,i in pairs):
                        continue
                    for candidate in squads if 'Wildcard' in order else [None]:
                        for choice in variants if plan.get(first)=='Free Hit' else [None]:
                            score(plan,dict(route),candidate,choice)
    # A legal expiring Free Hit takes precedence over future transfer value.
    if first == expiry and 'Free Hit' in best and not locked:
        finalists = {k:v for k,v in finalists.items() if k[0]=='Free Hit'}
        best = {'Free Hit': best['Free Hit']}
    ranked = sorted(best.items(), key=lambda item: item[1][0], reverse=True)
    rivals = [r for r in strategy['managers'] if r['rank'] < me['rank']]
    target = max(rivals, key=lambda r: r['rank'], default=None)
    rival = next((r for r in latest['rivals'] if target and r['entry_id']==target['entry_id']), {})
    rival_ids = {p['player_id'] for p in rival.get('picks', [])}
    def exposure(ids):
        return dict(elite_core=[p['player'] for p in elite_rows if p['elite_ownership_pct']>=50 and p['player_id'] in ids],
                    rival_shared=len(ids & rival_ids) if rival_ids else None)
    def compare():
        # Shared draws ensure a player owned by two managers scores identically.
        trials = 3000
        archive, profiles, review = league.history(latest)
        extension = league.tail(archive, weeks[-1], trials, len(reports))
        @lru_cache(None)
        def draws(g,i):
            rng = random.Random(f'{first}:{g}:{i}')
            return [opt.s.sample_points(rng,*exp[g][i]) for _ in range(trials)]

        @lru_cache(None)
        def weekly(g,line):
            return [sum(row) for row in zip(*(draws(g,i) for i in line))]

        def totals(lines):
            return [sum(row) for row in zip(*(weekly(g,line) for g,line in zip(weeks,lines)))]

        # Rival selling prices are private. Estimate buying power at market prices.
        inventories = {m['entry_id']:m['inventory'] for m in strategy['managers']}
        def rival_plan(r, ids, rebuild):
            inventory = inventories.get(r['entry_id'], {})
            remaining = inventory.get('remaining_this_half', [])
            if not rebuild:
                remaining = [c for c in remaining if c in ('Bench Boost','Triple Captain')]
            funds = sum(price[i] for i in ids) + round((r.get('bank') or 0)*10)
            options = [sq for sq in squads if legal(sq) and sum(price[i] for i in sq)<=funds]
            best_score = -1
            for size in range(min(len(eligible),len(remaining))+1):
                for order in permutations(remaining,size):
                    for dates in combinations(eligible,size):
                        plan = dict(zip(dates,order))
                        if plan.get(first)=='Free Hit' and inventory.get('last_free_hit_gw')==first-1:
                            continue
                        for wild in options if 'Wildcard' in order else [ids]:
                            permanent = ids
                            lines = []
                            score = 0
                            for g in weeks:
                                chip = plan.get(g)
                                if chip == 'Wildcard':
                                    permanent = wild
                                active = permanent
                                if chip == 'Free Hit':
                                    active = max([permanent,*options],key=lambda sq:projections(sq)[g][0])
                                line = lineup(active,g,chip)
                                lines.append(line)
                                score += sum(exp[g][i][0] for i in line)
                            if score > best_score:
                                best_score, best_lines, best_plan = score, lines, plan
            return best_lines, best_plan

        # A rival who defers a rebuild can instead make one affordable free move.
        def respond(ids,r):
            moves = []
            for out in sorted(ids):
                for i in players:
                    if i in ids or players[i]['position'] != players[out]['position']:
                        continue
                    if price[i]>price[out]+round((r.get('bank') or 0)*10) or players[i].get('availability')!=1:
                        continue
                    if values[i]>values[out]:
                        moves.append((values[i]-values[out],i,out))
            best, chosen = sum(projections(ids)[g][0] for g in weeks), ids
            for _,i,out in sorted(moves, reverse=True)[:30]:
                new = (ids-{out})|{i}
                if legal(new):
                    score = sum(projections(new)[g][0] for g in weeks)
                    if score>best:
                        best,chosen = score,new
            return chosen

        opponents, keep, optimise, responses = [], [], [], []
        for r in latest['rivals']:
            ids = frozenset(p['player_id'] for p in r['picks'])
            if not ids <= players.keys() or len(ids)!=15:
                return None
            rebuild_lines, plan = rival_plan(r,ids,True)
            rebuilt = totals(rebuild_lines)
            retained = totals(rival_plan(r,ids,False)[0])
            keep.append([x+r['total_points'] for x in retained])
            optimise.append([x+r['total_points'] for x in rebuilt])
            reports[len(opponents)]['scenario'] = plan
            profile = profiles[r['entry_id']]
            changed = respond(ids,r)
            profile['target'] = next((players[i]['player'] for i in changed-ids),None)
            reports[len(opponents)]['profile'] = profile
            move_scores = totals(rival_plan(r,changed,False)[0]) if changed != ids else retained
            responses.append([x+r['total_points'] for x in move_scores])
            # Rebuild intentions remain unknown. Condition ordinary moves on observed frequency.
            rng = random.Random(f"rival:{first}:{r['entry_id']}")
            can_rebuild = any(c in reports[len(opponents)]['remaining'] for c in ('Free Hit','Wildcard'))
            scores = [a if can_rebuild and rng.random()<.5 else c if rng.random()<profile['move_rate'] else b
                      for a,b,c in zip(rebuilt,retained,move_scores)]
            opponents.append([x+r['total_points'] for x in scores])
        if not opponents:
            return None
        thresholds = [[max(row)-me['total_points'] for row in zip(*case)] for case in (keep, optimise)]
        standings = [sorted(row, reverse=True) for row in zip(*opponents)]
        response_cut = [max(row)-me['total_points'] for row in zip(*responses)]
        season = [sorted((score+extra-me['total_points'] for score,extra in zip(table,noise)),reverse=True)
                  for table,noise in zip(zip(*opponents),extension)]
        baseline = sum(base[g][0] for g in weeks)
        options, details = [], {}
        for key,lines,hits,plan,moves,opening,next_ft in finalists.values():
            scores = [x-hits for x in totals(lines)]
            ranks = Counter(1+sum(other>=me['total_points']+x for other in table)
                            for x,table in zip(scores,standings))
            ordered = sorted(scores)
            options.append(dict(points=round(baseline+key[0],2),gain=round(key[0],2),
                season_first=sum(x>row[0] for x,row in zip(scores,season)) if season else None,
                response_first=sum(x>cut for x,cut in zip(scores,response_cut)),
                first_by_scenario=[sum(x>cut for x,cut in zip(scores,limits)) for limits in thresholds],
                first=ranks[1],drop=sum(v for rank,v in ranks.items() if rank>me['rank']),
                low=round(ordered[trials//10]),high=round(ordered[9*trials//10]),
                moves=moves,plan=plan,after=next_ft,end=key[2],hits=hits,
                shared=len(opening & leader_ids),elite=len(opening & core) if core else None,
                differentials=[players[i]['player'] for i in sorted(set(lines[0])-leader_ids,key=lambda i:(-exp[first][i][0],i))]))
            details[id(options[-1])] = (lines,opening,hits)
        modes = dict(Protect=lambda x:(-x['drop'],x['points'],x['shared'],x['elite']),
                     Balanced=lambda x:(x['points'],x['end'],x['elite']),
                     Attack=lambda x:(x['first'],x['points'],-x['shared']))
        picks = {name:max(options,key=objective) for name,objective in modes.items()}
        picks['Resilient'] = max(options, key=lambda x:(min(x['first_by_scenario']), x['first'], x['points']))
        gap = max(r['total_points'] for r in latest['rivals'])-me['total_points']
        policy, adaptive_rank = league.adaptive_policy(first,gap,trials,bool(season))
        picks['Adaptive'] = max(options,key=adaptive_rank)
        if any(t['gw']==first and t['chip']=='Free Hit' for t in picks['Adaptive']['plan']):
            attack = [x for x in options if details[id(x)][1]==fh[first] and any(
                t['gw']==first and t['chip']=='Free Hit' for t in x['plan'])]
            if attack:
                picks['Adaptive'] = max(attack,key=adaptive_rank)
        rolls = [x for x in options if not any(t['gw']==first for t in x['moves']+x['plan'])]
        if rolls:
            picks['Bank transfers'] = max(rolls,key=adaptive_rank)
        for delay in (1,2) if start_ft else ():
            recovery = [x for x in options if any(t['gw']==first and len(t['moves'])==start_ft and not t['hit'] for t in x['moves'])
                        and any(c['chip']=='Wildcard' and c['gw']==first+delay for c in x['plan'])]
            if recovery:
                picks[f'Spend {start_ft} · GW{first+delay} Wildcard'] = max(recovery,key=adaptive_rank)
        @lru_cache(None)
        def cover(target):
            # One possible response by the front rival next week, no squad chip.
            if len(weeks)<2 or target in leader_ids:
                return None
            bank = round((leader.get('bank') or 0)*10)
            replacements = []
            for old in sorted(leader_ids):
                if players[old]['position'] != players[target]['position'] or price[target]>price[old]+bank:
                    continue
                new = (frozenset(leader_ids)-{old})|{target}
                if legal(new):
                    replacements.append((sum(projections(new)[g][0] for g in weeks[1:]),old,new))
            if not replacements:
                return None
            _,old,new = max(replacements)
            original = frozenset(leader_ids)
            plan = rival_plan(leader,original,False)[1]
            changed = totals([lineup(new if g>first else original,g,plan.get(g)) for g in weeks])
            others = [row for row,r in zip(keep,latest['rivals']) if r['entry_id']!=leader['entry_id']]
            thresholds = [max(group)-me['total_points'] for group in zip([v+leader['total_points'] for v in changed],*others)]
            return players[old]['player'],thresholds

        # Preserve every objective winner. Offer distinct opening squads
        # separately so duplicate winners do not crowd out useful choices.
        def signature(x):
            chip = next((p['chip'] for p in x['plan'] if p['gw']==first), None)
            return chip, details[id(x)][1]

        seen = {signature(x) for x in picks.values()}
        def offer(label, candidates, objective):
            available = [x for x in candidates if signature(x) not in seen]
            if available:
                choice = max(available,key=objective)
                picks[label] = choice
                seen.add(signature(choice))

        def opening_score(x):
            return sum(exp[first][i][0] for i in details[id(x)][0][0])

        for x in options:
            x['opening_points'] = round(opening_score(x) - sum(
                t['hit'] for t in x['moves'] if t['gw']==first),2)
        preferred = signature(picks['Adaptive'])[0]
        if not locked and preferred not in ('Free Hit','Wildcard'):
            comparable = [x for x in options if signature(x)[0]==preferred
                          and not any(t['hit'] for t in x['moves'] if t['gw']==first)
                          and all(fit(i) for i in signature(x)[1]-current)]
            for count in range(min(start_ft,5)+1):
                subset = [x for x in comparable if len(signature(x)[1]-current)==count]
                if not any(len(ids-current)==count and chip==preferred for chip,ids in seen):
                    label = 'Keep squad' if not count else f'{count} move' + ('s' if count>1 else '')
                    offer(label, subset, lambda x:(x['opening_points'],adaptive_rank(x)))
            offer('Alternative attack', comparable, lambda x:(x['first'],x['points'],-x['shared']))
            offer('Alternative protection', comparable, lambda x:(-x['drop'],x['points'],x['after']))
        elif not locked:
            offer('Alternative squad', [x for x in options if signature(x)[0]==preferred], adaptive_rank)
        offer('Different chip timing', [x for x in options if signature(x)[0]!=preferred
              and not any(t['hit'] for t in x['moves'] if t['gw']==first)
              and all(fit(i) for i in signature(x)[1]-current)], adaptive_rank)

        for team,label in variants.items():
            same = [x for x in options if signature(x)==('Free Hit',team)]
            if same:
                picks[label] = max(same,key=adaptive_rank)
        if first==expiry and 'Attack Strong' in picks:
            picks = {'Adaptive':picks['Attack Strong'], **{k:picks[k] for k in variants.values() if k in picks and k!='Attack Strong'}}
        for x in picks.values():
            if 'captains' in x:
                continue
            lines,opening,hits = details[id(x)]
            xi, cap = projections(opening)[first][4:6]
            extra = lines[0].count(cap)-1
            base_scores = [v-hits for v in totals(lines)]
            x['captains'] = []
            for i in sorted(xi,key=lambda i:(-exp[first][i][0],i)):
                alt = [v+extra*(a-b) for v,a,b in zip(base_scores,draws(first,i),draws(first,cap))]
                x['captains'].append(dict(name=players[i]['player'],default=i==cap,
                    points=round(exp[first][i][0],2), leader=i in leader_ids,
                    owners=sum(any(p['player_id']==i for p in r['picks']) for r in latest['rivals']),
                    elite=i in core, availability=players[i].get('availability'),
                    first=sum(v+me['total_points']>table[0] for v,table in zip(alt,standings)),
                    drop=sum(v+me['total_points']<=table[me['rank']-1] for v,table in zip(alt,standings))
                         if me['rank']<=len(opponents) else 0))
            for p in x['captains']:
                p['leverage'] = round(p['points']*(1-p['owners']/len(reports)),2)
            for i in sorted(set(xi)-leader_ids,key=lambda i:(-exp[first][i][0],i)):
                response = cover(i)
                if response:
                    old,cuts = response
                    x['cover'] = dict(incoming=players[i]['player'], outgoing=old,
                                     first=sum(v>cut for v,cut in zip(base_scores,cuts)))
                    break
            if season:
                x['season_top_two'] = sum(len(row)<2 or v>row[1] for v,row in zip(base_scores,season))
                x['season_rank'] = round(1+sum(sum(z>=v for z in row) for v,row in zip(base_scores,season))/trials,2)
            x['bank_after'] = round(budget['bank']-cost(current,opening,current)/10,1)
        # Compare whole sequences by opening transfer count and price exposure.
        pressure = {p['player_id']: p.get('market_status') for p in read('market')['players']}
        def exposure_report(x):
            ids = details[id(x)][1]
            spare = round(budget['bank']*10) - cost(current,ids,current)
            threats = [players[i]['player'] for i in sorted(ids-current)
                       if pressure.get(i) == 'strong_rise_pressure']
            for i in sorted(current-ids):
                if pressure.get(i) != 'strong_fall_pressure':
                    continue
                buy = next((p.get('purchase_price') for p in budget['players'] if p['player_id']==i), None)
                if buy is None or price[i] <= round(buy*10) or (price[i]-round(buy*10)) % 2 == 0:
                    threats.append(players[i]['player'])
            return dict(moves=[m for t in x['moves'] if t['gw']==first for m in t['moves']],
                        points=x['points'], spare_tenths=spare,
                        opening_gain=round(sum(exp[first][i][0] for i in details[id(x)][0][0])
                                           - sum(exp[first][i][0] for i in lineup(current,first,'Bench Boost')),2),
                        later_moves=[t for t in x['moves'] if t['gw']!=first], pressure=threats,
                        stressed_tenths=spare-len(threats), after=x['after'],
                        schedule=[(p['gw'],p['chip']) for p in x['plan']])
        groups = {}
        for x in options:
            if not any(t['gw']==first and t['chip']=='Bench Boost' for t in x['plan']):
                continue
            row = exposure_report(x)
            key = (len(row['moves']), row['stressed_tenths'] >= 0, tuple(row['moves']) if len(row['moves']) == 1 else ())
            if key not in groups or adaptive_rank(x)>adaptive_rank(groups[key]):
                groups[key] = x
        shortlist = [exposure_report(groups[k]) for k in sorted(groups)]
        chosen = picks['Adaptive']
        opening_chip = next((p['chip'] for p in chosen['plan'] if p['gw']==first), None)
        comparison = None
        if opening_chip:
            lines,opening,hits = details[id(chosen)]
            scores = [v-hits for v in totals(lines)]
            def contrast(other):
                if not other:
                    return None
                alt,_,cost_hits = details[id(other)]
                delta = sorted(a-b+cost_hits for a,b in zip(scores,totals(alt)))
                return dict(points=other['points'], edge=round(chosen['points']-other['points'],2),
                            better=sum(v>0 for v in delta), tied=delta.count(0),
                            low=delta[trials//10], high=delta[9*trials//10],
                            moves=[move for m in other['moves'] if m['gw']==first for move in m['moves']],
                            schedule=[dict(gw=p['gw'],chip=p['chip']) for p in other['plan']])
            deferred = [x for x in options if not any(t['gw']==first for t in x['plan'])]
            comparison = dict(chip=opening_chip,
                price_review=exposure_report(chosen) if opening_chip=='Bench Boost' else None,
                boost_alternatives=shortlist,
                excluded_buys=[dict(player=players[i]['player'], news=players[i].get('news')) for i in sorted(excluded)],
                points=chosen['points'], bank=chosen['bank_after'],
                after=chosen['after'], trials=trials, through=weeks[-1], expiry=expiry,
                slack=len(eligible)-len(chips), remaining=chips,
                schedule=[dict(gw=p['gw'],chip=p['chip']) for p in chosen['plan']],
                moves=[move for m in chosen['moves'] if m['gw']==first for move in m['moves']],
                squad=[dict(id=i, name=players[i]['player'], club=players[i]['club'],
                            new=i not in current, price=players[i]['price']) for i in sorted(opening)],
                watch=[players[i]['player'] for i in sorted(opening)
                       if players[i].get('fpl_status')!='a' or players[i].get('availability')!=1],
                roll=contrast(picks.get('Bank transfers')),
                defer=contrast(max(deferred,key=adaptive_rank)) if deferred else None)
        return dict(chip_comparison=comparison, history_size=len(archive), audit=review, gap=gap, objective="adaptive", policy=policy,
                    observed_gw=latest['current_gw'], opponents=reports, trials=trials,count=len(options),rank=me['rank'],leader=leader['team_name'],picks=picks)

    return dict(source_utc=latest.get("generated_at_utc"),risk=compare(),next_gw=first, expiry=expiry, remaining=chips, slots=expiry-first+1-int(locked), locked_wildcard=locked,
                through=weeks[-1], action=ranked[0][0], gain=round(ranked[0][1][0][0], 1),
                starting_ft=start_ft, route_count=len(routes | boost_routes), boost_options=boost_options, rival=rival.get("team_name"),
                comparisons=[dict(action=a,gain=round(v[0][0],1),moves=v[2],plan=v[1],**exposure(v[3])) for a,v in ranked],
                plan=ranked[0][1][1], alternatives={a: round(v[0][0], 1) for a,v in ranked[1:]},
                next_rank_gap=target['total_points']-me['total_points'] if target else None)


if __name__ == '__main__':
    (DATA / 'chip_sequence_review.json').write_text(json.dumps(evaluate(), indent=2) + '\n')
