"""A share split or merge changes the price of one share, not what the company is worth."""
import asyncio
import os
from datetime import date, datetime, timedelta

import httpx
import numpy as np
import pytest

from quorum.config import Settings
from quorum.engine import Engine
from quorum.market import Alpaca

TODAY = date.today()
ago = lambda n: (TODAY - timedelta(days=n)).isoformat()


def market(actions=200):
    calls = []

    def answer(request):
        calls.append(request.url.path)
        if "corporate-actions" in request.url.path:
            return httpx.Response(actions, json=dict(corporate_actions=dict(
                reverse_splits=[dict(symbol="MERGE", ex_date=ago(0), new_rate=1, old_rate=10), dict(symbol="GONE", ex_date=ago(5), new_rate=1, old_rate=4),
                                dict(symbol="SOON", ex_date=ago(-2), new_rate=1, old_rate=4)],
                forward_splits=[dict(symbol="SPLIT", ex_date=ago(0), new_rate=4, old_rate=1)]), next_page_token=None))
        shot = lambda price, before: dict(latestTrade=dict(p=price, t=ago(0) + "T18:00:00Z"), prevDailyBar=dict(c=before, t=ago(1) + "T05:00:00Z"))
        return httpx.Response(200, json=dict(MERGE=shot(1.65, .15), SPLIT=shot(26, 100), GONE=shot(11, 10), SOON=shot(11, 10)))
    return Alpaca(Settings(key="PKx", secret="y"), httpx.AsyncClient(transport=httpx.MockTransport(answer))), calls


def test_todays_change_ignores_a_split():
    m, calls = market()

    async def twice():
        await m.quotes(["MERGE"])
        return await m.quotes(["MERGE"])
    got = asyncio.run(twice())
    assert got["MERGE"]["day"] == pytest.approx(.1) and got["SPLIT"]["day"] == pytest.approx(.04)
    assert got["GONE"]["day"] == got["SOON"]["day"] == pytest.approx(.1)
    assert sum("corporate-actions" in c for c in calls) == 1


def test_prices_still_load_when_splits_cannot_be_read():
    got = asyncio.run(market(404)[0].quotes(["GONE"]))
    assert got["GONE"]["day"] == pytest.approx(.1)


def test_saved_history_is_put_on_todays_share_count(tmp_path):
    m = market()[0]
    e = Engine(Settings(data=tmp_path), market=m)
    asyncio.run(m.splits())
    names = ["MERGE", "GONE", "SOON", "SPLIT"]
    closes = np.full((2, 4), 8, np.float32)
    e._save(names, (["a", "b"], closes, closes))
    old = (datetime.now() - timedelta(days=1)).timestamp()
    os.utime(e.cache, (old, old))
    got = e._cached()[1][1]
    assert got[0].tolist() == [80, 8, 8, 2]
    assert e._cached()[1][2][0].tolist() == [8, 8, 8, 8]
    assert dict(e.resized()) == {"MERGE": 10, "SPLIT": .25}
    e.db.close()
