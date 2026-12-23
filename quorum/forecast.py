"""The numbers model: a price range and the odds of a rise, for every stock at once.

Weekly prices go in. For each horizon it learns from past dates only, is tested on later dates
it has not seen, and has to beat two simpler guesses before its opinion on a stock is used:
  still  the price stays where it is
  drift  every stock rises at the same small average pace
If it cannot beat them, the forecast falls back to the simpler guess and says so.
"""
from dataclasses import dataclass

import numpy as np

HORIZONS = {"1m": 4, "6m": 26}     # in weeks
QS = np.array([.1, .5, .9])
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
    spread: dict     # a sample of leftover errors, for the odds of a rise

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
    for method in ("still", "drift", "model"):
        left = z - fit.center(x, method)
        fit.q[method] = np.quantile(left, QS)
        fit.spread[method] = np.sort(np.random.default_rng(0).choice(left, min(n, 20000), replace=False))
    return fit


def _pinball(actual, low, mid, high):
    total = 0
    for q, guess in zip(QS, (low, mid, high)):
        gap = actual - guess
        total = total + np.maximum(q * gap, (q - 1) * gap)
    return total / 3


def _quantiles(fit, x, scale, method):
    c, q = fit.center(x, method), fit.q[method]
    mid = np.zeros(len(x)) if method == "still" else c * scale
    return (c + q[0]) * scale, mid, (c + q[2]) * scale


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
            rows.append((t, x[ok], np.clip(y[ok] / scale, -8, 8), y[ok], scale))
    if len(rows) < WARMUP:
        raise ValueError("There is not enough price history to learn from")
    losses, inside, right, tested = [], [], [], 0
    for t, x, _, y, scale in rows:
        past = [r for r in rows if r[0] + weeks <= t]        # outcomes already known on that date
        if len(past) < WARMUP:
            continue
        fit = _fit([(r[0], r[1], r[2]) for r in past])
        loss = {}
        for m in ("still", "drift", "model"):
            low, mid, high = _quantiles(fit, x, scale, m)
            loss[m] = (_pinball(y, low, mid, high).mean(), np.abs(y - mid).mean(),
                       ((y >= low) & (y <= high)).mean())
        losses.append(loss)
        model = fit.center(x, "model")
        right.append(np.corrcoef(np.argsort(np.argsort(model)), np.argsort(np.argsort(y)))[0, 1])
        tested += len(y)

    def beats(a, b):
        gain = np.array([l[b][0] - l[a][0] for l in losses])
        if len(gain) < 8 or gain.mean() <= 0:
            return False
        # Six-month windows overlap, so count only the independent ones.
        separate = max(2, len(gain) * min(1, STEP / weeks))
        return bool(gain.mean() / (gain.std(ddof=1) / np.sqrt(separate) + 1e-12) > 1.64)

    method = "still"
    if losses and beats("drift", "still"):
        method = "drift"
    if losses and beats("model", "drift") and beats("model", "still"):
        method = "model"
    mean = lambda m, i: float(np.mean([l[m][i] for l in losses])) if losses else None
    card = dict(method=method, dates=len(losses), forecasts=tested,
                gain_pct=round((1 - mean("model", 0) / mean("still", 0)) * 100, 2) if losses else None,
                used_gain_pct=round((1 - mean(method, 0) / mean("still", 0)) * 100, 2) if losses else None,
                inside_pct=round(mean(method, 2) * 100, 1) if losses else None,
                rank_corr=round(float(np.mean(right)), 3) if losses else None)
    fit = _fit([(r[0], r[1], r[2]) for r in rows])
    return fit, card


def predict(fit, method, logc, dollars, weeks, min_dollars):
    """Forecast from the latest week. Returns are fractions: 0.05 means 5% up."""
    cols, x, vol = features(logc, dollars, len(logc) - 1, min_dollars)
    if not len(cols):
        return {}
    scale = vol * np.sqrt(weeks)
    low, mid, high = _quantiles(fit, x, scale, method)
    center, spread = fit.center(x, method), fit.spread[method]
    odds = 1 - np.searchsorted(spread, -center, side="right") / len(spread)
    return {int(c): dict(low=float(np.expm1(l)), mid=float(np.expm1(m)), high=float(np.expm1(h)),
                         up=float(o), score=float(s))
            for c, l, m, h, o, s in zip(cols, low, mid, high, odds, center)}
