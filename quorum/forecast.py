"""Weekly stock forecasts with walk-forward selection and point-error diagnostics."""
from dataclasses import dataclass

import numpy as np

HORIZONS = {"1w": 1, "1m": 4, "3m": 13, "6m": 26}     # in weeks
QS = np.array([.1, .5, .9])
BANDS = [.1, .25, .5, .75, .9]
STEP, WARMUP, RIDGE = 4, 24, 0.02
NAMES = ["1-month trend", "3-month trend", "6-month trend", "12-month trend",
         "distance from high", "recent swings", "yearly swings", "trading volume"]


def _ranks(x):
    order = np.argsort(np.argsort(x, axis=0), axis=0).astype(np.float64)
    return order / max(1, len(x) - 1) - .5


def features(logc, dollars, t, min_dollars):
    """What was knowable at week t. Returns (columns that qualify, features, weekly volatility)."""
    if t < 52:
        return np.array([], int), np.empty((0, len(NAMES))), np.array([])
    window, traded = logc[t - 52:t + 1], dollars[t - 12:t + 1]
    ok = np.isfinite(window).all(0) & np.isfinite(traded).all(0)
    cols = np.flatnonzero(ok)
    typical = np.median(traded[:, cols], axis=0)
    keep = typical >= min_dollars
    cols, typical = cols[keep], typical[keep]
    w = window[:, cols].astype(np.float64)
    moves = np.diff(w, axis=0)
    v13, v52 = moves[-13:].std(0), moves.std(0)
    vol = np.sqrt(.5 * v13 ** 2 + .5 * v52 ** 2)
    live = vol > .002
    cols, w, v13, v52, vol, typical = cols[live], w[:, live], v13[live], v52[live], vol[live], typical[live]
    if len(cols) < 5:
        return np.array([], int), np.empty((0, len(NAMES))), np.array([])
    x = np.column_stack([w[-1] - w[-5], w[-1] - w[-14], w[-1] - w[-27], w[-5] - w[0],
                         w[-1] - w.max(0), v13, v52, typical])
    return cols, _ranks(x), vol


@dataclass
class Fit:
    beta: np.ndarray
    drift: float
    q: dict          # leftover error quantiles for each method
    spread: dict     # empirical residuals, for the odds of a rise
    record: dict | None = None

    def center(self, x, method):
        zero = np.zeros(len(x))
        return {"still": zero, "drift": zero + self.drift, "model": self.drift + x @ self.beta}[method]


def _fit(past):
    x = np.concatenate([p[1] for p in past])
    z = np.concatenate([p[2] for p in past])
    inside = np.concatenate([p[2] - p[2].mean() for p in past])   # each date counts relative to its own market
    n = len(z)
    beta = np.linalg.solve(x.T @ x / n + RIDGE * np.eye(x.shape[1]), x.T @ inside / n)
    fit = Fit(beta, float(np.mean([p[2].mean() for p in past])), {}, {})
    # Rank by trailing annual volatility using only the universe at each origin.
    # Separate residual distributions allow different downside and upside tails.
    left = z - fit.center(x, "model")
    bucket = _bucket(x)
    for group in range(5):
        values = left[bucket == group]
        if len(values) < 100:
            values = left
        fit.q[group] = np.quantile(values, BANDS)
        fit.spread[group] = np.sort(values)
    fit.q["still"] = np.quantile(z, BANDS)
    fit.spread["still"] = z
    return fit


def _bucket(x):
    return np.clip(((x[:, 6] + .5) * 5).astype(int), 0, 4)


def _pinball(actual, low, mid, high):
    total = 0
    for q, guess in zip(QS, (low, mid, high)):
        gap = actual - guess
        total = total + np.maximum(q * gap, (q - 1) * gap)
    return total / 3


def _quantiles(fit, x, scale, method):
    center = fit.center(x, method)
    if method == "model":
        q = np.stack([fit.q[i] for i in range(5)])[_bucket(x)]
        return tuple((center + offset) * scale for offset in q[:, [0, 2, 4]].T)
    lo, _, _, _, hi = fit.q["still"]
    return min(lo, 0) * scale, center * scale, max(hi, 0) * scale


def _middle_half(fit, x, scale, method):
    if method == "still":
        return fit.q["still"][1] * scale, fit.q["still"][3] * scale
    q = np.stack([fit.q[i] for i in range(5)])[_bucket(x)]
    center = fit.center(x, method)
    return (center + q[:, 1]) * scale, (center + q[:, 3]) * scale


def _select(scores, t, weeks):
    """Only completed out-of-sample comparisons can influence this decision."""
    known = [error for origin, error in scores if origin + weeks <= t]
    if len(known) < 8:
        return "still"
    # Avoid switching on a marginal win within normal date-to-date variation.
    errors = np.asarray(known)
    gains = errors[:, :2] - errors[:, 2:]
    margin = gains.std(axis=0, ddof=1) / np.sqrt(len(gains))
    return "model" if np.all(gains.mean(axis=0) > margin) else "still"


def _summary(actual, estimate):
    # Error measured in dollars per $100 starting value, including big misses.
    error = np.abs(np.exp(actual) - np.exp(estimate))
    return dict(tests=len(actual), median_error=round(float(np.median(error))*100, 2),
                within_5_pct=round(float(np.mean(error <= .05))*100, 1))


def train(logc, dollars, weeks, min_dollars):
    """Walk forward through history, then fit on everything. Returns (Fit, scorecard)."""
    total, rows = len(logc), []
    for t in range(52, total - weeks, STEP):
        cols, x, vol = features(logc, dollars, t, min_dollars)
        if not len(cols):
            continue
        y = (logc[t + weeks, cols] - logc[t, cols]).astype(np.float64)
        ok = np.isfinite(y)
        scale = vol[ok] * np.sqrt(weeks)
        if ok.sum() >= 5:
            rows.append((t, x[ok], np.clip(y[ok] / scale, -8, 8), y[ok], scale, cols[ok]))
    if len(rows) < WARMUP:
        raise ValueError("There is not enough price history to learn from")
    scores, results, central, paired = [], [], [], []
    for t, x, _, y, scale, cols in rows:
        past = [r[:3] for r in rows if r[0] + weeks <= t]
        if len(past) < WARMUP:
            continue
        fit = _fit(past)
        flat = _quantiles(fit, x, scale, "still")
        model = _quantiles(fit, x, scale, "model")
        chosen = _select(scores, t, weeks)
        low, point, high = model if chosen == "model" else flat
        q25, q75 = _middle_half(fit, x, scale, chosen)
        central.append((q25 <= y) & (y <= q75))
        errors = [np.abs(np.exp(y) - np.exp(m)).mean() for m in (flat[1], fit.drift * scale, model[1])]
        # Evaluate a fixed blend in price space. Keep it outside the live selector.
        blend = (1 + np.exp(model[1])) / 2
        paired.append((np.abs(np.exp(y) - np.exp(point)).mean(),
                       np.abs(np.exp(y) - blend).mean()))
        scores.append((t, errors))
        results.append((cols, y, point, (low <= y) & (y <= high), _pinball(y, low, point, high),
                        _pinball(y, *flat), _pinball(y, *model)))
    method = _select(scores, total - 1, weeks)
    fit = _fit([r[:3] for r in rows])
    fit.record = {}
    card = dict(method=method, dates=len(scores), forecasts=0, gain_pct=None, used_gain_pct=None,
                inside_pct=None, median_error=None, within_5_pct=None, mean_error=None, flat_error=None)
    if results:
        columns, actual, estimate, inside, loss, baseline, candidate = map(np.concatenate, zip(*results))
        card.update(_summary(actual, estimate))
        # Paired comparisons use the same eligible stocks at every completed date.
        errors = np.asarray([e for _, e in scores])
        card["comparisons"] = dict(zip(("flat","drift","model"), np.round(errors.mean(axis=0)*100,3).tolist()))
        card["wins"] = int((errors[:,2] < errors[:,:2].min(axis=1)).sum())
        misses = np.asarray(paired) * 100
        card["blend_test"] = {}
        for label, window in (("all", misses), ("recent", misses[-12:])):
            card["blend_test"][label] = dict(
                dates=len(window), selected=round(float(window[:, 0].mean()), 3),
                blend=round(float(window[:, 1].mean()), 3),
                wins=int((window[:, 1] < window[:, 0]).sum()))
        card["regimes"] = {}
        for label, positive in (("rising",True),("falling",False)):
            periods = [i for i,(t,_) in enumerate(scores) if
                       (float(np.nanmedian(logc[t]-logc[t-13])) >= 0) == positive]
            if periods:
                card["regimes"][label] = dict(dates=len(periods),
                    errors=np.round(errors[periods].mean(axis=0)*100,3).tolist())
        card["central_pct"] = round(float(np.concatenate(central).mean()) * 100, 1)
        card.update(forecasts=len(actual), inside_pct=round(float(inside.mean()) * 100, 1),
                    mean_error=round(float(np.abs(np.exp(actual)-np.exp(estimate)).mean())*100, 3),
                    flat_error=round(float(np.abs(np.expm1(actual)).mean())*100, 3))
        if baseline.sum() > 0:
            card.update(gain_pct=round(float(1-candidate.sum()/baseline.sum())*100, 2),
                        used_gain_pct=round(float(1-loss.sum()/baseline.sum())*100, 2))
        calls = estimate != 0
        card["calls"] = int(calls.sum())
        card["direction_pct"] = round(float((np.sign(actual[calls]) == np.sign(estimate[calls])).mean()) * 100, 1) if calls.any() else None
        origins = np.repeat([t for t, _ in scores], [len(row[0]) for row in results])
        order = np.argsort(columns, kind="stable")
        for group in np.split(order, np.flatnonzero(np.diff(columns[order])) + 1):
            if len(group) >= 12:
                c = int(columns[group[0]])
                record = _summary(actual[group], estimate[group])
                # Reconstruct only the last 12 completed tests, using the close at each origin.
                sample = group[-12:]
                start = logc[origins[sample], c].astype(float)
                prices = np.exp(start + estimate[sample])
                closes = np.exp(start + actual[sample])
                record["replay"] = [(int(origins[i]) + weeks, round(float(p), 2), round(float(v), 2))
                                    for i, p, v in zip(sample, prices, closes)]
                fit.record[c] = record
    return fit, card


def predict(fit, method, logc, dollars, weeks, min_dollars):
    """Forecast from the latest week. Returns are fractions: 0.05 means 5% up."""
    cols, x, vol = features(logc, dollars, len(logc) - 1, min_dollars)
    if not len(cols):
        return {}
    scale = vol * np.sqrt(weeks)
    low, mid, high = _quantiles(fit, x, scale, method)
    q25, q75 = _middle_half(fit, x, scale, method)
    center = fit.center(x, method)
    if method == "model":
        odds = np.empty(len(cols))
        buckets = _bucket(x)
        for group in range(5):
            mask = buckets == group
            spread = fit.spread[group]
            odds[mask] = 1 - np.searchsorted(spread, -center[mask], side="right") / len(spread)
    else:
        odds = np.full(len(cols), np.mean(fit.spread["still"] > 0))
    def drivers(i):
        if method != "model":
            return []
        impact = x[i]*fit.beta*scale[i]
        return [(NAMES[k],round(float(impact[k])*100,3)) for k in np.argsort(-np.abs(impact))[:3]]

    return {int(c): dict(drivers=drivers(i), low=float(np.expm1(l)), mid=float(np.expm1(m)), high=float(np.expm1(h)),
                         q25=float(np.expm1(a)), q75=float(np.expm1(b)),
                         up=float(o), score=float(o), record=(fit.record or {}).get(int(c)))
            for i,(c, l, m, h, o, a, b) in enumerate(zip(cols, low, mid, high, odds, q25, q75))}
