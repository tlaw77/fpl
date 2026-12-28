import json
import unittest
from pathlib import Path
from unittest.mock import patch
from performance_review import settle, freeze, hydrate
from captaincy_model import choose_captain

class Review(unittest.TestCase):
    def setUp(self):
        self.w = json.loads(Path('performance_seed.json').read_text())['weeks']

    def test_scoring(self):
        for k,w in self.w.items():
            if 'result' not in w:
                continue
            r = w['result']
            s = [dict(zip(('player_id','player','position','live_points','multiplier','team_id'),x)) for x in r['players']]
            d = dict(squad=s,current_gw=int(k),league={},me=dict(event_transfers_cost=0,gw_points=r['actual']))
            out = settle(d,w['forecast'])
            self.assertEqual((out['best'],out['ceiling']), (r['best'],r['ceiling']))
            for x in s:
                x['multiplier'] = max(1,x['multiplier'])
            d['me'].update(active_chip='bboost',gw_points=sum(x['multiplier']*x['live_points'] for x in s))
            boost = settle(d,w['forecast'])
            self.assertEqual(boost['best'],boost['actual'])

    def test_guard(self):
        squad = [dict(player_id=i,player=n,fixtures=[dict(gw=1)]) for i,n in [(411,'Haaland'),(1,'Other')]]
        def pick(m):
            return choose_captain(squad,[1,411],1,{1:(m,.7),411:(5,.7)})
        self.assertEqual(pick(5.1),411)
        self.assertEqual(pick(5.5),1)
        squad[0]['availability']=0
        self.assertEqual(pick(5.1),1)

    def test_deadline(self):
        t = '2026-12-29T18:00:00Z'
        self.assertIsNone(freeze(dict(next_gw=18,next_deadline_utc=t),dict(next_gw=18,generated_at_utc=t)))

    def test_card(self):
        w = self.w['16']
        event = {'elements':[dict(id=x[0],stats=dict(total_points=x[3])) for x in w['result']['players']]}
        with patch('performance_review.api',side_effect=[[dict(finished=True,team_h=3,team_a=8,stats=[dict(identifier='red_cards',h=[],a=[1])])],event]):
            hydrate({'weeks':{'16':w}})
        self.assertEqual(w['redTeams'],[3,4,8,17])
