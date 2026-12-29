"""Pre-deadline bench order, shared appearances and legal FPL substitutions."""
from itertools import combinations
from datetime import datetime, timezone
from short_term_risk import stamp
from simulation_engine import sample_points
from captaincy_model import ranked_candidates


def scenario(player, gw):
    review = player.get('short_term_review') or {}
    row = review.get('rotation_by_gw', {}).get(str(gw))
    if row and review.get('sources'):
        until = stamp(review.get('valid_until_utc'))
        if until and datetime.now(timezone.utc) < until:
            return row
    return {}


def rotation_factor(player, gw):
    # Relative to the observed mix already embedded in points per appearance.
    row = scenario(player, gw)
    if not row:
        return 1.
    role = player.get('minutes_review') or {}
    typical = role.get('substitute_estimate', 0) / max(.01, 1-role.get('no_appearance_estimate', 0))
    return min(1., (1-.7*row['cameo_if_playing']) / max(.3, 1-.7*typical))


def profiles(players, gws, exp):
    result = {}
    for gw in gws:
        result[gw] = {}
        for pid, player in players.items():
            mean, cv = exp[gw].get(pid, (0, .8))
            role = player.get('minutes_review') or {}
            row = scenario(player, gw)
            games = sum(f.get('gw') == gw for f in player.get('fixtures', []))
            miss = role.get('no_appearance_estimate', 0) ** max(1, games)
            cap = (player.get('availability_by_gw') or {}).get(str(gw), 1)
            review = player.get('short_term_review') or {}
            if review and not row:
                until = stamp(review.get('valid_until_utc'))
                if not until or until <= datetime.now(timezone.utc):
                    cap = 1
            play = max(0., min(1-miss, player.get('availability', 1), cap)) if mean else 0
            cameo = row.get('cameo_if_playing', 0)
            # Preserve the calibrated unconditional mean, including fitness discounts.
            full = mean / (play * (1-.7*cameo)) if play else 0
            result[gw][pid] = play, cameo, full, cv
    return result


def draw(rng, table):
    scores = {}
    for pid, (play, cameo, full, cv) in table.items():
        u = rng.random()
        if u < play:
            scores[pid] = sample_points(rng, full * (.3 if u < play*cameo else 1), cv)
    return scores


class Lineup:
    def __init__(self, squad, xi, cap, gw, exp):
        self.xi, self.cap = xi, cap
        self.pos = {int(p['player_id']): p['position'] for p in squad}
        from selection_quality import priority
        players = {int(p['player_id']):p for p in squad}
        self.bench = sorted((i for i in self.pos if i not in xi),
                            key=lambda i: -priority(players[i],exp[gw]))
        ranked = ranked_candidates(squad, xi, gw, exp[gw])
        self.vice = next((p['player_id'] for p in ranked if p['player_id'] != cap), 0)
        self.cache = {}
        self.cover = 0.

    def __getitem__(self, index):
        return (self.xi, self.cap)[index]

    def replacements(self, missing, available):
        key = missing, available
        if key in self.cache:
            return self.cache[key]
        # Replace the most absences possible, then respect bench priority.
        for k in range(min(len(missing), len(available)), 0, -1):
            for incoming in combinations(available, k):
                for outgoing in combinations(missing, k):
                    positions = [self.pos[i] for i in self.xi if i not in outgoing]
                    positions.extend(self.pos[i] for i in incoming)
                    if (positions.count('GKP') == 1 and 3 <= positions.count('DEF') <= 5
                            and 2 <= positions.count('MID') <= 5 and 1 <= positions.count('FWD') <= 3):
                        self.cache[key] = incoming
                        return incoming
        self.cache[key] = ()
        return ()

    def score(self, points):
        missing = tuple(i for i in self.xi if i not in points)
        bonus = points.get(self.cap, points.get(self.vice, 0))
        cover = 0.
        if missing:
            subs = self.replacements(missing, tuple(i for i in self.bench if i in points))
            cover = sum(points[i] for i in subs)
            self.cover += cover
        return sum(points.get(i, 0) for i in self.xi) + bonus + cover
