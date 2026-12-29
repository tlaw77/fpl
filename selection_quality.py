"""Small decision tie-breaks. Never add utility bonuses to reported expected points."""
import json
import math
from functools import lru_cache
from pathlib import Path


def fit(weeks, gw):
    buckets = {k: [] for k in ('GKP','DEF','MID','FWD')}
    for key, w in sorted(weeks.items(), key=lambda item:int(item[0])):
        r, f = w.get('result',{}), w.get('forecast',{})
        if int(key)>=gw or not w.get('verified') or not r.get('matched'):
            continue
        for pos, bucket in buckets.items():
            errors = []
            for pid, _, role, pts, _, team in r['players']:
                if role != pos or team in w.get('redTeams',[]):
                    continue
                xp = f['xp'].get(str(pid))
                if xp is None or xp <= 0:
                    continue
                base = xp / f.get('scale',{}).get(pos,1)
                errors.append(max(-1,min(1,(pts-base)/max(3,base))))
            if errors:
                bucket.append(sum(errors)/len(errors))
    out = {}
    for pos, series in buckets.items():
        series = series[-12:]
        n = len(series)
        shift = sum(series)/(n+20) if n>=8 else 0
        out[pos] = dict(weeks=n, factor=round(1+max(-.03,min(.03,shift)),5))
    return out


@lru_cache(maxsize=40)
def calibration(gw):
    try:
        history=json.loads(Path('data/captaincy_review.json').read_text())
        return fit(history['performance']['weeks'],gw)
    except (OSError,ValueError,TypeError,KeyError,IndexError,ZeroDivisionError,AttributeError):
        return fit({},gw)


def tail(x,mean,cv):
    # Regularized upper incomplete gamma via series for the lower tail.
    if mean <= 0:
        return 0.
    k=max(.65,1/max(.01,cv*cv))
    z=x*k/mean
    if z> k+14*math.sqrt(k)+40:
        return 0.
    term=total=1/k
    for i in range(1,500):
        term*=z/(k+i)
        total+=term
        if term < total*1e-13:
            break
    return max(0.,min(1.,1-total*math.exp(k*math.log(z)-z-math.lgamma(k))))


def profile(p, mean, cv):
    minutes=p.get('minutes_review') or {}
    start=minutes.get('start_estimate') if minutes.get('status')=='observed' else None
    if start is not None:
        start=max(0,min(1,float(start)))
    high=tail(9.5,mean,cv)
    six=tail(5.5,mean,cv)
    low=1-tail(2.5,mean,cv)
    return dict(name=p.get('player'),pos=p.get('position'),club=p.get('club'),
                start=start, six=round(six,4), haul=round(high,4), low=round(low,4),
                attack=p.get('attacking_role_label'),xp=round(mean,2))


def choose(engine, squad, gw, exp, boost=False):
    means={k:v[0] for k,v in exp.items()}
    original,_=engine.best_xi(squad,means)
    ids=lambda rows:[int(p['player_id']) for p in rows]
    if len(original)!=11 or len(squad)!=15 or boost:
        return original
    # Compare legal near-ties only, limiting the total forecast concession.
    adjusted={}
    for p in squad:
        i=int(p['player_id'])
        mean,cv=exp.get(i,(0,1))
        q=profile(p,mean,cv)
        start=q['start'] if q['start'] is not None else .75
        attack=max(0,min(1,float(p.get('attacking_role_score') or 0)))
        adjusted[i]=mean+(.18*(start-.75)+.16*q['haul']-.12*q['low']+.04*attack if mean>0 else 0)
    # Discount shared clean-sheet exposure only for a second defender/keeper.
    def utility(rows):
        clubs=[p['club'] for p in rows if p.get('club') and p.get('position') in ('GKP','DEF')]
        return sum(adjusted[i] for i in ids(rows))-.08*(len(clubs)-len(set(clubs)))
    legal_shapes={(d,m,10-d-m) for d in range(3,6) for m in range(2,6) if 1<=10-d-m<=3}
    best=original
    base=sum(means.get(i,0) for i in ids(original))
    for p in squad:
        if p in original or means.get(int(p['player_id']),0)<=0:
            continue
        for old in original:
            trial=[a for a in original if a!=old]+[p]
            roles=[a['position'] for a in trial]
            if roles.count('GKP')!=1 or tuple(roles.count(k) for k in ('DEF','MID','FWD')) not in legal_shapes:
                continue
            if sum(means.get(i,0) for i in ids(trial))>=base-.15 and utility(trial)>utility(best)+1e-8:
                best=trial
    return best


@lru_cache(maxsize=40)
def boosted(gw):
    try:
        chip=json.loads(Path('data/declared_transfers.json').read_text()).get('chip_confirmation') or {}
        return chip.get('event')==gw and chip.get('chip')=='bboost'
    except (OSError,ValueError,AttributeError):
        return False


def priority(p, exp):
    mean,cv=exp.get(int(p['player_id']),(0,1))
    role=p.get('minutes_review') or {}
    if mean<=0 or role.get('status')!='observed':
        return mean
    cameo=float(role.get('substitute_estimate') or 0)
    return mean-.15*max(0,min(1,cameo))+.05*tail(9.5,mean,cv)
