import json
import tempfile
import unittest
from pathlib import Path

from league_strategy import history, tail


class LeagueStrategyTests(unittest.TestCase):
    def test_tail_is_paired_and_no_future_weeks_after_final(self):
        rows = [({'gw_points': 50}, [{'gw_points': i}, {'gw_points': i+5}]) for i in range(10)]
        sims = tail(rows, 20, 100, 2)
        self.assertEqual(sims, tail(rows, 20, 100, 2))
        self.assertTrue(all(a == b for a,b in sims))
        self.assertGreater(len({a for a,b in sims}), 1)
        self.assertEqual(tail(rows[:7], 20, 100, 2), [])
        self.assertEqual(tail([], 38, 1, 2), [[0,0]])

    def test_profile_excludes_rebuilds_and_unfinished_weeks(self):
        current = dict(league={'id':1}, me={'entry_id':10}, rivals=[{'entry_id':11}], current_gw=4)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for week,chip in enumerate(['wildcard','freehit',None,None],1):
                folder = root / 'history' / f'gw{week}'
                folder.mkdir(parents=True)
                snap = dict(current, current_gw=week, me=dict(entry_id=10,gw_points=50),
                            rivals=[dict(entry_id=11, active_chip=chip, event_transfers=4,
                                         event_transfers_cost=4, gw_points=53)])
                (folder/'league_snapshot.json').write_text(json.dumps(snap))
            archive,profiles,audit = history(current,root)
            self.assertEqual(len(archive),3)
            self.assertEqual(profiles[11]['sample'],1)
            self.assertEqual(profiles[11]['hits'],1)
            self.assertEqual(audit['matches'],0)


if __name__ == '__main__':
    unittest.main()
