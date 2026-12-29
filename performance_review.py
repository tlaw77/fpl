"""Pre-deadline forecasts and separate, post-match observations."""
from datetime import datetime, timezone
from itertools import combinations
from pathlib import Path
import json
import urllib.request


def stamp(s):
    return datetime.fromisoformat(s.replace('Z', '+00:00'))


def legal(rows):
    pos = [p['position'] for p in rows]
    return (len(rows) == 11 and pos.count('GKP') == 1 and
            3 <= pos.count('DEF') <= 5 and 2 <= pos.count('MID') <= 5
            and 1 <= pos.count('FWD') <= 3)


def freeze(d, p, chip=None):
    g = p['next_gw']
    if (g != d['next_gw'] or stamp(p['generated_at_utc']) >= stamp(d['next_deadline_utc'])
            or g != d['current_gw'] + 1):
        return None
    xi = p['xi_projection']
    bench = p['selection_rationale']
    if not legal(xi) or len({x['player_id'] for x in xi+bench}) != 15:
        return None
    players = {str(x['player_id']): x['expected_points'] for x in xi+bench}
    cap = p['captain']['player_id']
    if cap not in p['recommended_xi_ids']:
        return None
    picks = xi + (bench if chip == 'bboost' else [])
    expected = sum(x['expected_points'] for x in picks) + players[str(cap)] * (2 if chip == '3xc' else 1)
    edges = []
    for b in bench:
        valid = [x for x in xi if legal([y for y in xi if y != x]+[b])]
        if valid:
            x = min(valid, key=lambda a:a['expected_points'])
            edges.append([b['player'], x['player'], round(x['expected_points']-b['expected_points'],2),
                          (b.get('minutes_review') or {}).get('risk')])
    quality=p.get('selection_quality',{})
    return dict(quality=quality,scale={k:v['factor'] for k,v in quality.get('calibration',{}).items()},gw=g, at=p['generated_at_utc'], deadline=d['next_deadline_utc'], chip=chip,
                captain=p['captain']['player'], cap=cap, xi=p['recommended_xi_ids'],
                bench=p['bench_order_ids'], xp=players, expected=round(expected,2), edges=edges,
                moves=[[t.get('out_name'), t.get('in_name')] for t in d.get('current_squad_transfers') or []],
                declared=d.get('declared_transfer_overlay_status'), policy=p.get('captain_policy'))


def settle(d, forecast):
    s, me = d['squad'], d['me']
    if len({x['player_id'] for x in s}) != 15 or any(x.get('live_points') is None for x in s):
        return None
    cap = next((x for x in s if x['multiplier'] > 1), None)
    if not cap:
        return None
    hits = me['event_transfers_cost']
    gross = sum(x['multiplier']*x['live_points'] for x in s)
    if gross != me['gw_points']:
        return None
    mult = cap['multiplier']-1
    boost = me.get('active_chip') == 'bboost'
    best = ceiling = -1000
    for xi in ([s] if boost else combinations(s,11)):
        if not boost and not legal(xi):
            continue
        base = sum(x['live_points'] for x in xi)-hits
        if cap in xi:
            best = max(best, base+mult*cap['live_points'])
        ceiling = max(ceiling, base+mult*max(x['live_points'] for x in xi))
    if best < gross-hits:
        return None
    xp = forecast.get('xp',{})
    matched = set(xp) == {str(x['player_id']) for x in s}
    actual_xp = sum(x['multiplier']*xp[str(x['player_id'])] for x in s) if matched else None
    starters = {x['player_id'] for x in s if x['multiplier']}
    return dict(gw=d['current_gw'], actual=gross-hits, hits=hits, best=best, ceiling=ceiling,
                captain=cap['player'], bonus=mult*cap['live_points'], chip=me.get('active_chip'),
                avg=d['league'].get('average_live_calculated_points'), rank=me.get('rank'),
                matched=matched, scoringXP=round(actual_xp-hits,2) if matched else None,
                changed=[x['player'] for x in s if x['player_id'] in starters-set(forecast.get('xi',[]))],
                players=[[x['player_id'],x['player'],x['position'],x['live_points'],x['multiplier'],x['team_id']] for x in s])


def api(path):
    req = urllib.request.Request('https://fantasy.premierleague.com/api/'+path,
                                 headers={'User-Agent':'FPL-Decision-Centre/1.0'})
    with urllib.request.urlopen(req,timeout=6) as response:
        return json.load(response)


def update(d, p, old, declaration, history):
    report = old.get('performance') or json.loads(Path('performance_seed.json').read_text())
    weeks = report['weeks']
    g = d['current_gw']
    baseline=Path('rival_baseline.json')
    if baseline.exists():
        for key, rivals in json.loads(baseline.read_text()).items():
            if key in weeks:
                weeks[key].setdefault('rivals',rivals)
    conf = declaration.get('chip_confirmation') or {}
    chip = conf.get('chip') if conf.get('event') == p['next_gw'] else None
    f = freeze(d,p,chip)
    if f:
        target = weeks.setdefault(str(f['gw']),{})
        if not target.get('result') and f['at'] > target.get('forecast',{}).get('at',''):
            target['forecast'] = f
    for week in history.get('weeks',[]):
        if str(week['event']) in weeks:
            weeks[str(week['event'])]['transfers'] = [[t['element_out'],t['out_name'],t['element_in'],t['in_name']]
                                                       for t in week.get('transfers',[])]
    fixtures = d.get('current_gw_fixtures')
    if not fixtures or not all(x.get('finished') and x.get('event') == g for x in fixtures):
        return hydrate(report)
    row = weeks.setdefault(str(g),{})
    if d.get('rivals') and not row.get('rivals'):
        row['rivals'] = [[x['entry_id'],x['team_name'],x['gw_points']-(x.get('event_transfers_cost') or 0),
                          x.get('captain'),x.get('active_chip'),x.get('rank')] for x in d['rivals']
                         if x.get('gw_points') is not None]
    if not row.get('result') or not row.get('verified'):
        result = settle(d,row.get('forecast',{}))
        if result:
            row['result'] = result
    return hydrate(report)

def hydrate(report):
    """Fill up to three missing completed weeks per refresh, skipping weeks already checked."""
    remaining=3
    for key,row in sorted(report['weeks'].items(),reverse=True):
        if not row.get('result') or row.get('verified'):
            continue
        if remaining<=0:
            break
        remaining-=1
        try:
            matches = api(f'fixtures/?event={key}')
            if not matches or not all(m.get('finished') for m in matches):
                continue
            event = api(f'event/{key}/live/')
            scores = {str(x['id']):x['stats']['total_points'] for x in event['elements']}
            if all(scores.get(str(x[0])) == x[3] for x in row['result']['players']):
                row['scores'] = scores
                row['redTeams'] = sorted(set(row.get('redTeams',[])) | {m[k] for m in matches for stat in m['stats']
                                          if stat['identifier']=='red_cards' and (stat['h'] or stat['a'])
                                          for k in ('team_h','team_a')})
                row['verified'] = True
                row.pop('pending',None)
        except (OSError,ValueError,KeyError,TypeError):
            row['pending'] = True
            break
    return report
