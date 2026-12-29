import json
import unittest
from pathlib import Path
from unittest.mock import patch
import simulation_engine as s
import selection_quality as q
from performance_review import legal


class SelectionTests(unittest.TestCase):
    def test_tail(self):
        self.assertAlmostEqual(q.tail(4,4,1),.36787944117)
        self.assertEqual(q.tail(5,0,.7),0)
        self.assertGreater(q.tail(5.5,5,.7),q.tail(9.5,5,.7))

    def test_correction(self):
        weeks={str(g):dict(verified=True,result=dict(matched=True,players=[[1,'P','MID',12,1,7]]),
                           forecast=dict(xp={'1':4})) for g in range(1,10)}
        self.assertEqual(q.fit(weeks,8)['MID']['factor'],1)
        self.assertEqual(q.fit(weeks,9)['MID']['factor'],1.03)
        for w in weeks.values():
            w['redTeams']=[7]
        self.assertEqual(q.fit(weeks,10)['MID']['weeks'],0)

    def test_close_call(self):
        squad=[dict(player_id=i,position=pos,club=str(i),minutes_review=dict(status='observed',start_estimate=.95))
               for i,pos in enumerate(['GKP']*2+['DEF']*5+['MID']*5+['FWD']*3,1)]
        exp={p['player_id']:(5,.7) for p in squad}
        exp[1]=(5.05,.7)
        squad[0]['minutes_review']['start_estimate']=.15
        for boost,expected in [(False,2),(True,1)]:
            xi=q.choose(s,squad,18,exp,boost)
            self.assertTrue(legal(xi))
            self.assertIn(expected,[p['player_id'] for p in xi])
        exp[1]=(5.2,.7)
        self.assertIn(squad[0],q.choose(s,squad,18,exp))

    def test_bench(self):
        p=dict(player_id=1,minutes_review=dict(status='observed',substitute_estimate=.8))
        self.assertLess(q.priority(p,{1:(4,.7)}),4)
