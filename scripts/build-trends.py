"""
Tendance des prix : probabilité qu'une carte perde (ou gagne) plus de 10 % de sa valeur
dans les 4 semaines, apprise sur l'historique TCGplayer (Rarebox, depuis février 2024).

1. Construit un panel hebdomadaire (une ligne = une carte/variante à une date).
2. Évalue le modèle sur 2026 en l'entraînant uniquement sur les données antérieures.
3. Réentraîne sur tout l'historique et note chaque carte à la date du dernier relevé.

Le calcul tourne côté serveur (job de nuit) : l'appli ne fait qu'afficher le résultat.

Usage : python3 scripts/build-trends.py build/data/<jeu> <jeu>     (jeu : pokemon, mtg, yugioh, onepiece)
Sortie : build/data/<jeu>/trends.json
"""
import json, sys, glob, os, datetime, warnings
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score, brier_score_loss

DATA = sys.argv[1] if len(sys.argv) > 1 else 'build/data/pokemon'
GAME = sys.argv[2] if len(sys.argv) > 2 else 'pokemon'
MAX_TRAIN = 1_500_000  # lignes d'apprentissage au plus (Magic en a beaucoup plus)
HORIZON = 28          # jours
THRESH = 0.10         # ±10 %
MIN_PRICE = 1.0       # USD : en dessous, le prix est surtout du bruit
STALE = 90            # un relevé reste valable 90 jours au plus
TEST_START = 20454    # 2026-01-01

FEATURES = ['log_price', 'r1w', 'r4w', 'r13w', 'vol8w', 'dd26w', 'du26w', 'log_age_w',
            'japanese', 'reverse', 'chase', 'common', 'market_r4w', 'market_r13w']

POKEMON_CHASE = {'Ultra Rare', 'Secret Rare', 'Illustration rare', 'Special illustration rare', 'Hyper rare',
         'Shiny Ultra Rare', 'Mega Hyper Rare', 'Character Rare', 'Character Super Rare', 'Shiny rare',
         'Shiny rare V', 'Shiny rare VMAX', 'Amazing Rare', 'Radiant Rare', 'Classic Collection',
         'Holo Rare VMAX', 'Holo Rare VSTAR', 'Holo Rare V', 'Rare Holo LV.X', 'Rare PRIME', 'LEGEND',
         'Triple Rare', 'Rare Shining', 'Gold Star', 'Crown', 'Black White Rare', 'Mega Attack Rare'}
# Rareté « recherchée », rareté commune, variante spéciale (reverse, foil, 1re édition) selon le jeu
RULES = {
    'pokemon': (lambda r: r in POKEMON_CHASE, lambda r: r in {'Common', 'Uncommon', 'None'}, lambda v: v == 'reverse'),
    'mtg': (lambda r: r in {'m', 's', 'b', 'mythic', 'special', 'bonus'}, lambda r: r in {'c', 'u', 'common', 'uncommon'}, lambda v: v in ('foil', 'etched')),
    'yugioh': (lambda r: any(k in (r or '') for k in ('Secret', 'Ultimate', 'Ghost', 'Starlight', 'Collector', 'Quarter Century', 'Prismatic', 'Platinum')),
               lambda r: (r or '').startswith(('Common', 'Short Print')), lambda v: v.startswith('1st')),
    'onepiece': (lambda r: r in {'SEC', 'SP', 'SP CARD', 'TR', 'SR', 'L'}, lambda r: r in {'C', 'UC'}, lambda v: v == 'foil'),
}
# Games whose history files are keyed by the card id itself (not by the number inside the set)
KEY_IS_ID = {'yugioh', 'onepiece'}
IS_CHASE, IS_COMMON, IS_SPECIAL = RULES[GAME]


def epoch_day(s):
    try:
        return (datetime.date.fromisoformat(s[:10]) - datetime.date(1970, 1, 1)).days
    except (TypeError, ValueError):
        return None


def decode(enc):
    return np.cumsum(np.array(enc['d'], dtype=np.int64)), np.array(enc['p'], dtype=np.float64) / 100.0


def price_at(days, prices, q):
    """Dernier prix connu à chaque date de q (NaN si aucun relevé dans les STALE jours)."""
    idx = np.searchsorted(days, q, side='right') - 1
    out = np.full(q.shape, np.nan)
    ok = idx >= 0
    i = idx[ok]
    out[ok] = np.where((q[ok] - days[i]) <= STALE, prices[i], np.nan)
    return out


def card_features(days, prices, R, release, flags):
    """Variables propres à la carte (sans le marché) pour chaque date de référence R."""
    p = np.stack([price_at(days, prices, R - 7 * k) for k in range(26)], axis=1)
    with np.errstate(divide='ignore', invalid='ignore'), warnings.catch_warnings():
        warnings.simplefilter('ignore', RuntimeWarning)
        lp = np.log(p)
        rets = lp[:, 0:8] - lp[:, 1:9]
        X = np.column_stack([
            lp[:, 0], lp[:, 0] - lp[:, 1], lp[:, 0] - lp[:, 4], lp[:, 0] - lp[:, 13],
            np.std(rets, axis=1),
            lp[:, 0] - np.log(np.nanmax(p, axis=1)),
            lp[:, 0] - np.log(np.nanmin(p, axis=1)),
            np.log1p(np.maximum(0, (R - release) / 7.0)),
            *[np.full(R.shape, float(f)) for f in flags],
        ])
    valid = np.all(np.isfinite(p[:, [0, 1, 4, 13]]), axis=1) & np.all(np.isfinite(rets), axis=1)
    return X, p[:, 0], valid


def main():
    sets = {s['id'].replace('/', '_'): s for s in json.load(open(os.path.join(DATA, 'sets.json')))}
    sets = {__import__('re').sub(r'[^\w.-]', '_', k): v for k, v in sets.items()}
    rarity = {}
    for lang in ('en', 'ja'):
        if not os.path.exists(os.path.join(DATA, f'catalog-{lang}.json')):
            continue
        for c in json.load(open(os.path.join(DATA, f'catalog-{lang}.json'))):
            rarity[c['i']] = c.get('r')

    rows, now_rows = [], []
    last_day = max(json.load(open(f))['u'] for f in glob.glob(os.path.join(DATA, 'history', '*.json')))
    n_series = 0
    for f in sorted(glob.glob(os.path.join(DATA, 'history', '*.json'))):
        h = json.load(open(f))
        set_id = os.path.basename(f)[:-5]
        s = sets.get(set_id)
        if not s:
            continue
        rel = epoch_day(s.get('d'))
        for local_id, variants in h['c'].items():
            r = rarity.get(local_id if GAME in KEY_IS_ID else f'{set_id}-{local_id}')
            for vt, enc in variants.items():
                days, prices = decode(enc)
                if len(days) < 6:
                    continue
                n_series += 1
                release = rel if rel is not None else int(days[0])
                flags = (s.get('rg') == 'ja', IS_SPECIAL(vt), IS_CHASE(r), IS_COMMON(r))
                cid = local_id if GAME in KEY_IS_ID else f'{set_id}-{local_id}'
                key = (cid, vt)
                # Historique d'apprentissage : une date par semaine, avec la cible à +28 jours
                start, end = int(days[0]) + 91, last_day - HORIZON
                if end > start:
                    R = np.arange(end, start - 1, -7, dtype=np.int64)[::-1]   # aligné sur le dernier relevé
                    X, p0, ok = card_features(days, prices, R, release, flags)
                    fut = price_at(days, prices, R + HORIZON)
                    keep = ok & np.isfinite(fut) & (p0 >= MIN_PRICE)
                    if keep.any():
                        rows.append((X[keep], R[keep], p0[keep], fut[keep]))
                # Situation actuelle, à noter
                Rn = np.array([last_day], dtype=np.int64)
                Xn, pn, okn = card_features(days, prices, Rn, release, flags)
                if okn[0] and pn[0] >= MIN_PRICE:
                    now_rows.append((key, Xn[0]))

    X = np.vstack([r[0] for r in rows]); R = np.concatenate([r[1] for r in rows])
    p0 = np.concatenate([r[2] for r in rows]); fut = np.concatenate([r[3] for r in rows])
    yd = (fut < p0 * (1 - THRESH)).astype(np.int8)
    yu = (fut > p0 * (1 + THRESH)).astype(np.int8)

    # Variables de marché : médiane des rendements 4 et 13 semaines de toutes les cartes à la même date
    market = {}
    for d in np.unique(R):
        m = R == d
        market[int(d)] = (float(np.median(X[m, 2])), float(np.median(X[m, 3])))
    Xn_all = np.array([x for _, x in now_rows])
    # Pour « maintenant », le marché se calcule sur les cartes notées à la date du dernier relevé
    market_now = (float(np.median(Xn_all[:, 2])), float(np.median(Xn_all[:, 3])))
    X = np.column_stack([X, [market[int(d)][0] for d in R], [market[int(d)][1] for d in R]])
    Xn_all = np.column_stack([Xn_all, np.full(len(Xn_all), market_now[0]), np.full(len(Xn_all), market_now[1])])
    print(f'{n_series} séries, {len(X):,} observations hebdomadaires (prix ≥ {MIN_PRICE} $), '
          f'{len(Xn_all):,} cartes notées au {datetime.date(1970,1,1)+datetime.timedelta(days=int(last_day))}')

    rng = np.random.default_rng(0)
    if len(X) > MAX_TRAIN * 1.3:
        keep = np.sort(rng.choice(len(X), size=int(MAX_TRAIN * 1.3), replace=False))
        X, R, yd, yu = X[keep], R[keep], yd[keep], yu[keep]
        print(f'  sous-échantillon de {len(X):,} lignes pour l\'apprentissage')
    train = (R + HORIZON) < TEST_START
    test = R >= TEST_START
    out = {'u': int(last_day), 'horizon_days': HORIZON, 'threshold': THRESH, 'min_price_usd': MIN_PRICE,
           'train_rows': int(train.sum()), 'test_rows': int(test.sum()), 'market_now': market_now, 'metrics': {}}
    probs_now = {}
    for name, y in (('down', yd), ('up', yu)):
        def model():
            return HistGradientBoostingClassifier(max_iter=300, learning_rate=0.06, max_leaf_nodes=31,
                                                  l2_regularization=1.0, random_state=0)
        gb = model().fit(X[train], y[train])
        pt = gb.predict_proba(X[test])[:, 1]
        mu, sd = X[train].mean(0), X[train].std(0) + 1e-9
        lr = LogisticRegression(max_iter=2000).fit((X[train] - mu) / sd, y[train])
        auc_lr = roc_auc_score(y[test], lr.predict_proba((X[test] - mu) / sd)[:, 1])
        base = float(y[train].mean())
        brier = brier_score_loss(y[test], pt)
        brier_ref = brier_score_loss(y[test], np.full(test.sum(), base))
        order = np.argsort(pt)
        calib = [[round(float(pt[b].mean()), 3), round(float(y[test][b].mean()), 3)] for b in np.array_split(order, 10)]
        top = order[-len(order) // 10:]
        met = {
            'base_rate_train': round(base, 4), 'base_rate_test': round(float(y[test].mean()), 4),
            'auc_test': round(float(roc_auc_score(y[test], pt)), 4), 'auc_test_logistic': round(float(auc_lr), 4),
            'brier_skill_vs_base_rate': round(float(1 - brier / brier_ref), 4),
            'top_decile_observed_rate': round(float(y[test][top].mean()), 4),
            'calibration_deciles': calib,
        }
        out['metrics'][name] = met
        print(f"\n[{name}] taux de base train {met['base_rate_train']:.3f} / test {met['base_rate_test']:.3f} | "
              f"AUC {met['auc_test']:.3f} (logistique {auc_lr:.3f}) | Brier skill {met['brier_skill_vs_base_rate']:+.3f} | "
              f"10 % les plus à risque : {met['top_decile_observed_rate']:.1%} observés")
        print('  calibration (prédit → observé) :', calib)
        # Modèle final : tout l'historique dont la cible est connue
        final = model().fit(X, y)
        probs_now[name] = final.predict_proba(Xn_all)[:, 1]

    # Raisons lisibles, tirées des variables (pas du modèle) pour rester honnête
    def reasons(x):
        r = []
        age_w = np.expm1(x[7])
        if age_w < 12: r.append('young')
        if x[6] > np.log(1.4): r.append('spike')
        elif x[6] < np.log(1.05): r.append('near_low')
        if x[5] > np.log(0.97) and x[6] > np.log(1.15): r.append('near_high')
        if x[2] < np.log(0.9): r.append('falling')
        elif x[2] > np.log(1.1): r.append('rising')
        if x[4] > 0.12: r.append('volatile')
        elif x[4] < 0.02: r.append('stable')
        return r

    # Quality gate: a model that predicts falls no better than the average rate would mislead people.
    # Its probabilities are not published (the app then says the trend is not reliable yet for this game).
    down = out['metrics']['down']
    if down['brier_skill_vs_base_rate'] < 0 or down['auc_test'] < 0.62:
        out['t'] = {}
        out['disabled'] = 'quality'
        json.dump(out, open(os.path.join(DATA, 'trends.json'), 'w'), separators=(',', ':'))
        print(f"\nModèle pas assez fiable pour {GAME} (AUC {down['auc_test']:.3f}, Brier skill {down['brier_skill_vs_base_rate']:+.3f}) : "
              'tendances non publiées.')
        return

    trends = {}
    for i, ((cid, vt), x) in enumerate(now_rows):
        trends.setdefault(cid, {})[vt] = [round(float(probs_now['down'][i]), 3), round(float(probs_now['up'][i]), 3),
                                          reasons(Xn_all[i]), round(float(Xn_all[i][2]), 4), round(float(Xn_all[i][3]), 4)]
    out['t'] = trends
    json.dump(out, open(os.path.join(DATA, 'trends.json'), 'w'), separators=(',', ':'))
    pd_ = probs_now['down']
    print(f'\ntrends.json : {len(trends)} cartes ; P(baisse) médiane {np.median(pd_):.3f}, '
          f'{(pd_ > 0.2).mean():.1%} des cartes au-dessus de 20 %')


if __name__ == '__main__':
    main()
