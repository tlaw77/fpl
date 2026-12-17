"""Observed league behaviour and paired, neutral-skill season extensions."""
import json
import random
from collections import Counter
from pathlib import Path


def history(latest, data=Path('data')):
    ids = [r['entry_id'] for r in latest['rivals']]
    rows, review = [], []
    def read(path):
        return json.loads(path.read_text()) if path.exists() else {}
    decisions = read(data / 'decision_history.json').get('decisions', [])
    for gw in range(1, latest['current_gw']):
        root = data / 'history' / f'gw{gw}'
        snap = read(root / 'league_snapshot.json')
        if snap.get('league', {}).get('id') != latest['league']['id'] or snap.get('current_gw') != gw:
            continue
        me = snap['me']
        group = {r['entry_id']: r for r in snap.get('rivals', [])}
        if me.get('entry_id') != latest['me']['entry_id'] or not all(i in group for i in ids):
            continue
        if any(m.get('gw_points') is None for m in [me,*group.values()]):
            continue
        rows.append((me, [group[i] for i in ids]))
        outcomes = {p['player_id']: p['total_points'] for p in read(root/'player_outcomes.json').get('players', [])}
        if not outcomes:
            continue
        moves = []
        for t in decisions:
            if t['event'] != gw or not {t['element_in'],t['element_out']} <= outcomes.keys():
                continue
            moves.append(dict(route=t['out_name']+' → '+t['in_name'],
                              delta=outcomes[t['element_in']]-outcomes[t['element_out']],
                              matched=bool((t.get('recommendation_context') or {}).get('matched'))))
        squad = snap.get('squad', [])
        captain = next((p for p in squad if p.get('captain')), None)
        bench = [outcomes[p['player_id']] for p in squad if p.get('multiplier')==0 and p['player_id'] in outcomes]
        review.append(dict(gw=gw, moves=moves, hit=me.get('event_transfers_cost') or 0,
                           captain=me.get('captain'), points=outcomes.get(captain['player_id']) if captain else None,
                           bench=sum(bench) if bench else None))
    profiles = {}
    for j,eid in enumerate(ids):
        past = [group[j] for _,group in rows]
        ordinary = [r for r in past if r.get('active_chip') not in ('wildcard','freehit','Wildcard','Free Hit')
                    and r.get('event_transfers') is not None]
        captains = Counter(r['captain'] for r in past if r.get('captain'))
        active = sum(r['event_transfers']>0 for r in ordinary)
        profiles[eid] = dict(sample=len(ordinary), active=active,
            hits=sum((r.get('event_transfers_cost') or 0)>0 for r in ordinary),
            captain=captains.most_common(1)[0] if captains else None,
            move_rate=(active+2)/(len(ordinary)+4))
    matched = [m['delta'] for w in review for m in w['moves'] if m['matched']]
    return rows,profiles,dict(weeks=review[-3:],matches=len(matched),net=sum(matched))


def tail(rows, through, trials, count):
    if through == 38:
        return [[0]*count for _ in range(trials)]
    if len(rows)<8:
        return []
    def net(m):
        return m['gw_points']-(m.get('event_transfers_cost') or 0)
    # Resample whole league weeks together to retain correlated scores.
    diffs = [[net(r)-net(me) for r in group] for me,group in rows]
    means = [sum(col)/len(rows) for col in zip(*diffs)]
    rng = random.Random(f'league-tail:{through}')
    result = []
    for _ in range(trials):
        sample = rng.choices(diffs,k=38-through)
        result.append([sum(col)-(38-through)*mean for col,mean in zip(zip(*sample),means)])
    return result


def adaptive_policy(first, gap, trials, season_available):
    """Preference curve, not a calibrated probability. Gap is positive when trailing."""
    left = max(1, 39-first)
    pace = max(0, gap)/left
    # GW26 starts the run-in. Earlier, only a large deficit brings forward urgency.
    phase = min(1., max(0., (first-25)/13))
    chase = min(1., max(0., (pace-2)/4))
    weight = phase + (1-phase)*.4*chase if season_available else 0.
    policy = dict(weeks_left=left, pace=round(pace,2), win_weight=round(weight,4),
                  season_available=season_available, phase=round(phase,4))

    def rank(plan):
        # Shrink the flexibility bonus as remaining chances to spend disappear.
        future = min(1., (left-1)/5)
        bonus = future*(.4*plan['after'] + (.2*plan['end'] if left>6 else 0))
        points = plan['points'] + bonus
        win = 100*plan['season_first']/trials if season_available else 0
        value = (1-weight)*points + weight*win
        return (round(value,8), plan['points'], -plan['hits'], plan['after'])

    return policy, rank
