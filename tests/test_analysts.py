"""Analyst views from Finnhub: right company, right order, and never a made-up or foreign figure."""
import asyncio
from datetime import date, timedelta

import httpx

from quorum.analysts import Analysts
from quorum.config import Settings, from_env
from quorum.engine import Engine


def soon(days):
    return (date.today() + timedelta(days=days)).isoformat()


def service(symbol="COST", status=200, **change):
    calls = []
    answers = {
        "recommendation": [dict(symbol=symbol, period="2026-11-01", strongBuy=1, buy=2, hold=3, sell=0, strongSell=0),
                           dict(symbol=symbol, period="2026-12-01", strongBuy=13, buy=18, hold=16, sell=1, strongSell=2)],
        "stock/earnings": [dict(symbol=symbol, year=2027, quarter=1, actual=4.93, estimate=5.0521, period="2026-12-31"),
                           dict(symbol=symbol, year=2026, quarter=4, actual=6.6, estimate=None, period="2026-09-30")],
        "calendar": dict(earningsCalendar=[dict(symbol=symbol, date=soon(100)), dict(symbol=symbol, date=soon(9)),
                                           dict(symbol=symbol, date=soon(-3))])} | change

    def answer(request):
        calls.append(request)
        return httpx.Response(status, json=next(v for k, v in answers.items() if k in str(request.url)))
    return Analysts("secret-key", httpx.AsyncClient(transport=httpx.MockTransport(answer))), calls


def read(a, symbol="COST"):
    return asyncio.run(a.read(symbol))


def test_the_newest_ratings_are_added_up():
    found, note = read(service()[0])
    assert found["analysts"] == dict(buy=31, hold=16, sell=3, month="2026-12-01", before=[3, 3, 0], before_month="2026-11-01")
    assert note == ""


def test_the_next_report_is_the_nearest_one_still_ahead():
    assert read(service()[0])[0]["report"] == soon(9)


def test_a_quarter_without_both_figures_is_left_out():
    assert read(service()[0])[0]["earnings"] == [["Q1 2027", 4.93, 5.05]]


def test_profit_per_share_from_another_listing_is_not_shown():
    found, _ = read(service("2330.TW")[0], "TSM")            # Taiwan dollars, and a different kind of share
    assert "earnings" not in found and found["analysts"]["buy"] == 31


def test_the_key_stays_out_of_addresses_and_answers_are_kept():
    a, calls = service()
    async def twice():
        return await a.read("COST"), await a.read("COST")
    first, second = asyncio.run(twice())
    assert first == second and len(calls) == 3
    assert all("secret-key" not in str(c.url) and c.headers["X-Finnhub-Token"] == "secret-key" for c in calls)


def test_a_refusal_is_said_plainly_and_tried_again():
    a, calls = service(status=429)
    async def twice():
        return await a.read("COST"), await a.read("COST")
    (found, note), _ = asyncio.run(twice())
    assert found == {} and "secret-key" not in note and "analyst" in note.lower() and len(calls) == 6


def test_no_analysts_and_no_key_show_nothing():
    empty = service(recommendation=[], calendar=dict(earningsCalendar=[]), **{"stock/earnings": []})[0]
    assert read(empty) == ({}, "")
    assert asyncio.run(Analysts("").read("COST")) == ({}, "")


def test_the_page_gets_company_facts_and_analyst_views_together(tmp_path):
    e = Engine(Settings(data=tmp_path))
    asyncio.run(e.load())
    symbol = next(iter(e.rows))
    e.analysts = service(symbol)[0]
    page = asyncio.run(e.stock(symbol))
    assert page["facts"]["analysts"]["buy"] == 31 and page["facts"]["sector"]
    e.db.close()


def test_the_public_demo_does_not_read_the_key(monkeypatch):
    monkeypatch.setattr("quorum.config.load_env", lambda: None)
    monkeypatch.setenv("FINNHUB_API_KEY", "real")
    monkeypatch.delenv("QUORUM_PUBLIC", raising=False)
    assert from_env().finnhub_key == "real" and "real" not in repr(from_env())
    monkeypatch.setenv("QUORUM_PUBLIC", "1")
    assert from_env().finnhub_key == ""
