"""Weekly, single-asset historical simulations. Never submits orders."""
import math
from typing import Literal

from fastapi import HTTPException, Query


def simulate(weeks, prices, span, rule, capital, fee_bps):
    lookback = 20 if rule == "average" else 13
    start = len(prices) - 1 - span
    # Close i-1 supplies the signal. Fill at close i and earn i to i+1.
    if start < lookback + 1 or not all(math.isfinite(x) and x > 0 for x in prices[start-lookback-1:]):
        raise ValueError("Not enough uninterrupted weekly history. Try a shorter period.")
    fee = fee_bps / 10000
    equity = benchmark = peak = capital
    held = False
    trades = invested = 0
    drawdown = cost = 0.
    path = [[weeks[start], capital, capital]]
    for i in range(start, len(prices)-1):
        previous = prices[i-1]
        signal = (previous > sum(prices[i-20:i])/20 if rule == "average"
                  else previous > prices[i-14])
        if signal != held:
            trades += 1
            cost += equity * fee
            equity *= 1-fee
            held = signal
        change = prices[i+1] / prices[i]
        if held:
            invested += 1
            equity *= change
        benchmark *= change * (1-fee if i == start else 1)
        peak = max(peak,equity)
        drawdown = min(drawdown,equity/peak-1)
        path.append([weeks[i+1],round(equity,2),round(benchmark,2)])
    return dict(path=path, drawdown=drawdown, trades=trades, invested=invested,
                costs=round(cost,2), strategy=equity/capital-1, hold=benchmark/capital-1)


def mount_backtest(app, engine, known):
    @app.get("/api/backtest/{symbol}")
    async def backtest(symbol: str, span: int = 52, rule: Literal["average","momentum"] = "average",
                       capital: float = Query(1000, ge=1, le=10000000, allow_inf_nan=False),
                       fee_bps: int = Query(10, ge=0, le=200)):
        if span not in (26,52,104,260):
            raise HTTPException(400,"Choose 26, 52, 104 or 260 weeks.")
        symbol = known(symbol)
        column = engine.symbols.index(symbol)
        try:
            return simulate(engine.weeks, engine.closes[:,column].tolist(), span, rule, capital, fee_bps)
        except ValueError as e:
            raise HTTPException(422,str(e)) from e
