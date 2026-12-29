import unittest

from decision_synthesis import first_known, recorded_boost, hit_timing_gate


class DeadlineTests(unittest.TestCase):
    def test_explicit_zero(self):
        self.assertEqual(first_known(0, 4), 0)
        self.assertEqual(first_known(None, 0, 1), 0)

    def test_boost_expires(self):
        data = dict(next_gw=18, current_squad_transfers=[dict(event=18, chip='bboost')])
        self.assertTrue(recorded_boost(data))
        data['next_gw'] = 19
        self.assertFalse(recorded_boost(data))

    def test_no_wait_comparison(self):
        gate = hit_timing_gate([], 'Roll', 4, 4.5)
        self.assertFalse(gate['clear'])
        self.assertIsNone(gate['edge_vs_wait'])
