import asyncio
import numpy as np
from quorum.jobs import forecast_job


def test_spawn_matches_thread():
    rng = np.random.default_rng(9)
    prices = np.exp(rng.normal(0, .02, (270, 10)).cumsum(0))
    args = (1e5, list("ABCDEFGHIJ"), prices, np.full_like(prices, 1e7))
    direct = asyncio.run(forecast_job(False, *args))
    spawned = asyncio.run(forecast_job(True, *args))
    assert direct[1] == spawned[1]
    assert direct[0].keys() == spawned[0].keys()
