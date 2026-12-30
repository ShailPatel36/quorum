"""Forecast jobs receive only numeric history, symbols and the liquidity floor."""
import asyncio
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context

import numpy as np

from . import forecast


def calculate(floor, symbols, closes, dollars):
    with np.errstate(divide="ignore", invalid="ignore"):
        logs = np.log(closes)
    rows, cards = {}, {}
    for h, weeks in forecast.HORIZONS.items():
        fit, card = forecast.train(logs, dollars, weeks, floor)
        cards[h] = card
        for c, f in forecast.predict(fit, card["method"], logs, dollars, weeks, floor).items():
            rows.setdefault(symbols[c], {})[h] = f
    return {s: r for s, r in rows.items() if len(r) == len(forecast.HORIZONS)}, cards

async def forecast_job(isolate, *args):
    if not isolate:
        return await asyncio.to_thread(calculate, *args)
    # One short-lived worker per weekly recalculation. Never pickle the engine or its DB.
    pool = ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn"))
    try:
        return await asyncio.get_running_loop().run_in_executor(pool, calculate, *args)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
