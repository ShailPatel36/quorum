"""A range from almost nothing to several times the price says nothing, so it is not shown as a forecast."""
import asyncio

import pytest

from quorum.config import Settings
from quorum.engine import WILD, Engine
from quorum.forecast import HORIZONS
from quorum.gemini import ModelProblem


@pytest.fixture
def engine(tmp_path):
    e = Engine(Settings(data=tmp_path))
    asyncio.run(e.load())
    yield e
    e.db.close()


def test_only_very_wide_ranges_are_marked(engine):
    calm, edge, wild = list(engine.rows)[:3]
    engine.rows[edge]["6m"]["high"] = WILD
    engine.rows[wild]["6m"]["high"] = WILD + .01
    marked = {r["symbol"]: r["wild"] for r in engine.table()}
    assert (marked[calm], marked[edge], marked[wild]) == (False, False, True)


def test_the_judge_and_the_trade_plan_refuse_it(engine):
    symbol = next(iter(engine.rows))
    engine.rows[symbol]["6m"]["high"] = 20
    for job in (engine.judge_cases, engine.plan):
        with pytest.raises(ModelProblem, match="unstable"):
            asyncio.run(job(symbol))


def test_its_forecasts_are_still_saved_and_scored(engine):
    symbol = next(iter(engine.rows))
    engine.rows[symbol]["6m"]["high"] = 20
    saved = engine.db.execute("SELECT count(*) FROM forecasts WHERE symbol=?", (symbol,)).fetchone()[0]
    assert saved == len(HORIZONS) and engine.live_score()["6m"]["saved"] == len(engine.rows)
