"""Reconstruct persistent rival squads from published gameweeks only."""
import json
from pathlib import Path


def rebase(latest, strategy, root=Path('data/history')):
    gw = latest['current_gw']
    if strategy.get('current_gw') != gw or strategy.get('planning_gw') != latest['next_gw']:
        raise ValueError('Waiting for aligned rival chip history')
    managers = {m['entry_id']: m for m in strategy['managers']}
    snapshots = {}
    for week in range(max(1, gw-3), gw):
        path = root / f'gw{week}' / 'league_snapshot.json'
        if path.exists():
            row = json.loads(path.read_text())
            if row.get('current_gw') == week and row.get('league', {}).get('id') == latest['league']['id']:
                snapshots[week] = {r['entry_id']: r for r in row['rivals']}
    snapshots[gw] = {r['entry_id']: r for r in latest['rivals']}
    adjusted, reports = [], []
    for r in latest['rivals']:
        eid = r['entry_id']
        manager = managers[eid]
        events = {x['gw']: x['chip'] for x in manager['chip_history'] if x['gw'] <= gw}
        weeks = []
        previous = None
        for week, rows in snapshots.items():
            item = rows.get(eid)
            if not item or len({p['player_id'] for p in item['picks']}) != 15:
                continue
            chip = events.get(week) or item.get('active_chip')
            temporary = chip in ('freehit', 'Free Hit')
            old = {p['player_id'] for p in previous['picks']} if previous else set()
            weeks.append(dict(gw=week, chip=chip, gap=item['gap_to_me'],
                              arrivals=[p['player'] for p in item['picks'] if p['player_id'] not in old] if old else None))
            if not temporary:
                previous = item
        if not weeks or weeks[-1]['gw'] != gw or not previous:
            raise ValueError('Waiting for published permanent rival squad')
        adjusted.append(dict(r, picks=previous['picks'], bank=previous.get('bank')))
        reports.append(dict(entry=eid, name=r['team_name'], rank=r['rank'], history=weeks[-3:],
                            remaining=manager['inventory']['remaining_this_half'],
                            restored=previous is not r))
    return dict(latest, rivals=adjusted), reports
