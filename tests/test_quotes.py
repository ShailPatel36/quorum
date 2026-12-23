"""A price from long ago must never be shown as today's."""
import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from quorum.engine import Engine


def ago(days):
    return (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S.123456789Z")


def refreshed(answers, held=None):
    async def quotes(symbols):
        return answers

    async def is_open():
        return False

    engine = object.__new__(Engine)
    engine.market, engine.rows, engine.quotes = SimpleNamespace(quotes=quotes, is_open=is_open), {}, held or {}
    asyncio.run(engine.refresh_quotes())
    return engine.quotes


def test_a_years_old_trade_is_not_used_as_the_price():
    got = refreshed({"BRK.A": dict(price=477207.28, at="2022-01-11T14:44:26.476441856Z", day=None),
                     "AAPL": dict(price=342.3, at=ago(0), day=.002)})
    assert set(got) == {"AAPL"}


def test_a_price_from_before_a_long_weekend_is_kept():
    assert "KO" in refreshed({"KO": dict(price=93.58, at=ago(4), day=.003)})


def test_a_price_that_grows_old_while_the_app_runs_is_dropped():
    assert refreshed({}, {"OLD": dict(price=5, at=ago(8), day=None)}) == {}
