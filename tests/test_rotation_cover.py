import unittest
from rotation_cover import Lineup, profiles, draw, rotation_factor
from unittest.mock import Mock


class CoverTests(unittest.TestCase):
    def setUp(self):
        roles = ['GKP'] + ['DEF']*3 + ['MID']*4 + ['FWD']*3 + ['MID','DEF','DEF','GKP']
        squad = [dict(player_id=i, position=r, fixtures=[]) for i,r in enumerate(roles,1)]
        self.side = Lineup(squad, list(range(1,12)), 11, 1, {1:{i:(16-i,.6) for i in range(1,16)}})
        self.points = {i:1 for i in range(1,16)}

    def test_cameo_and_played_zero(self):
        for score in [0,1]:
            self.points[11] = score
            self.assertEqual(self.side.score(self.points), 10+2*score)
            self.assertEqual(self.side.cover, 0)

    def test_vice_and_sub(self):
        del self.points[11]
        self.points[self.side.vice] = 4
        self.points[12] = 3
        self.assertEqual(self.side.score(self.points), 20)

    def test_formation_and_multiple_misses(self):
        self.assertEqual(self.side.replacements((2,), (12,13)), (13,))
        self.assertEqual(self.side.replacements((2,11), (12,13)), (12,13))
        self.assertEqual(self.side.replacements((1,), (12,15)), (15,))
        self.assertEqual(self.side.replacements((1,), (12,)), ())

    def test_no_double_discount(self):
        table = profiles({1:dict(availability=.75)}, [1], {1:{1:(3,.6)}})[1]
        self.assertEqual(table[1][2],4)
        self.assertEqual(draw(Mock(random=lambda:.8),table),{})

    def test_expiry(self):
        player = {'short_term_review': {'rotation_by_gw':{'1':{'cameo_if_playing':.5}},
                  'sources':['club'], 'valid_until_utc':'2020-01-01T00:00:00Z'}}
        self.assertEqual(rotation_factor(player,1),1)

    def test_past_rotation_does_not_block_next_deadline(self):
        from short_term_risk import build
        report = build({'next_gw':18,'squad':[{'player_id':411}]}, {'players':[]},
                       {'players':[{'player_id':411,'next_gw':17,'rotation_by_gw':{'17':{}}}]})
        self.assertEqual(report['expired_reviews'], [])
