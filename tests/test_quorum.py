import asyncio
from datetime import date, datetime, timedelta, timezone

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from quorum import forecast, risk
from quorum.app import create
from quorum.config import Limits, Settings
from quorum.engine import Engine
from quorum.market import Alpaca, plain, sections
from quorum.rag import Doc, HybridIndex


def market(trend, weeks=420, n=150, seed=3):
    rng = np.random.default_rng(seed)
    push, moves = np.zeros(n), np.zeros((weeks, n))
    for w in range(weeks):
        push = .97 * push + rng.normal(0, trend, n)
        moves[w] = push + rng.normal(0, .03, n)
    return (np.cumsum(moves, 0) + 4).astype("f4"), np.full((weeks, n), 1e8, "f4")


@pytest.mark.parametrize("weeks", [4, 26])
@pytest.mark.parametrize("seed", range(6))
def test_random_prices_give_no_opinion(weeks, seed):
    logc, dollars = market(0, seed=seed)
    _, card = forecast.train(logc, dollars, weeks, 1e6)
    assert card["method"] != "model"
    assert 74 < card["inside_pct"] < 86


def test_a_real_pattern_is_found():
    logc, dollars = market(.003)
    fit, card = forecast.train(logc, dollars, 4, 1e6)
    assert card["method"] == "model" and card["used_gain_pct"] > 1
    out = forecast.predict(fit, "model", logc, dollars, 4, 1e6)
    assert len(out) == 150
    assert all(f["low"] < f["mid"] < f["high"] and 0 <= f["up"] <= 1 for f in out.values())


def test_features_never_see_later_weeks():
    logc, dollars = market(.003)
    before = forecast.features(logc, dollars, 200, 1e6)
    logc[201:], dollars[201:] = 99, 1
    after = forecast.features(logc, dollars, 200, 1e6)
    for a, b in zip(before, after):
        np.testing.assert_array_equal(a, b)


def test_training_only_uses_outcomes_already_known(monkeypatch):
    logc, dollars = market(.003, weeks=260)
    # Row t is marked with its own week, so every fit can be checked against the date being tested.
    seen, real_fit, real_features = [], forecast._fit, forecast.features
    monkeypatch.setattr(forecast, "features", lambda l, d, t, m: seen.append(("test", t)) or real_features(l, d, t, m))
    lengths = []
    monkeypatch.setattr(forecast, "_fit", lambda past: lengths.append(max(p[0] for p in past)) or real_fit(past))
    forecast.train(logc, dollars, 26, 1e6)
    dates = [t for _, t in seen]
    tested = [t for t in dates if sum(d + 26 <= t for d in dates) >= forecast.WARMUP]
    assert len(tested) == len(lengths) - 1 and tested          # the last fit is the final one, on everything
    assert all(newest + 26 <= t for newest, t in zip(lengths, tested))


def test_hybrid_search():
    ix = HybridIndex()
    ix.build([Doc("AAA", "filing", "10-Q, Item 1A Risk Factors", "One customer made up 34% of revenue.", "2026-11-01"),
              Doc("AAA", "news", "Rival cuts prices", "A competitor lowered prices this week.", "2026-12-01"),
              Doc("AAA", "filing", "10-Q, Cash", "The company owed $4.2B in long-term debt.", "2026-11-01"),
              Doc("BBB", "news", "Rival cuts prices", "Another company entirely.", "2026-12-01")])
    top = lambda q, **k: ix.search(q, "AAA", **k)[0]["title"]
    assert "Risk" in top("Item 1A") and "Cash" in top("$4.2B") and "Risk" in top("34%")
    assert ix.search("competition", "AAA", mode="keyword") == []
    assert "Rival" in top("competition")
    assert {r["symbol"] for r in ix.search("rival prices", "AAA")} == {"AAA"}
    assert all(r["published"] < "2026-11-15" for r in ix.search("prices debt", "AAA", before="2026-11-15"))


def test_filings_split_by_section():
    long = "word " * 60
    page = f"<html><script>bad()</script><p>Item 1A. Risk Factors</p><p>Item 2. Results</p><p>Item 1A. Risk Factors</p><p>{long}</p><p>Item 2. Results</p><p>{long}</p></html>"
    parts = sections(plain(page))
    assert [p[0] for p in parts] == ["Item 1A Risk Factors", "Item 2 Results"] and "bad" not in str(parts)


def alpaca(tmp_path, calls):
    names = {f"A{chr(65 + i // 26)}{chr(65 + i % 26)}": f"Company {i}" for i in range(130)}
    rng = np.random.default_rng(5)
    monday = date.today() - timedelta(days=date.today().weekday())

    def answer(request):
        path, q = request.url.path, dict(request.url.params)
        calls.append((request.method, request.url.host, path))
        if path == "/v2/assets":
            extra = [dict(symbol="SPYX", name="Big Index ETF", exchange="NYSE", tradable=True),
                     dict(symbol="OTCX", name="Small Co", exchange="OTC", tradable=True)]
            return httpx.Response(200, json=[dict(symbol=s, name=n, exchange="NASDAQ", tradable=True) for s, n in names.items()] + extra)
        if path == "/v2/stocks/bars":
            wanted = q["symbols"].split(",")
            half = wanted[:50] if "page_token" not in q else wanted[50:]
            bars = {}
            for s in half:
                p = 50 * np.exp(np.cumsum(rng.normal(0, .03, 300)))
                bars[s] = [dict(t=f"{monday - timedelta(weeks=300 - i)}T05:00:00Z", c=float(c), vw=float(c), v=5e6) for i, c in enumerate(p)]
            return httpx.Response(200, json=dict(bars=bars, next_page_token="x" if "page_token" not in q and len(wanted) > 50 else None))
        if path == "/v2/stocks/snapshots":
            now = datetime.now(timezone.utc)
            return httpx.Response(200, json={s: dict(
                latestTrade=dict(p=51.0, t=now.isoformat()),
                prevDailyBar=dict(c=50.0, t=(now - timedelta(days=1)).isoformat()))
                for s in q["symbols"].split(",")})
        if path == "/v2/clock":
            return httpx.Response(200, json=dict(is_open=False))
        if path == "/v1beta1/news":
            story = dict(headline="Orders climb", content="<p>Orders <b>rose</b> this quarter.</p>", created_at="2026-12-20T10:00:00Z", url="https://example.com/a", summary="")
            return httpx.Response(200, json=dict(news=[story, dict(story, headline="Orders climb!")]))
        return httpx.Response(404)

    m = Alpaca(Settings(key="k", secret="topsecret", data=tmp_path), httpx.AsyncClient(transport=httpx.MockTransport(answer)))
    return m


def test_the_real_market_path_with_a_stand_in_service(tmp_path):
    calls = []

    async def go():
        m = alpaca(tmp_path, calls)
        e = Engine(m.s, m)
        await e.load()
        assert len(e.names) == 130 and len(e.rows) == 130
        row = e.table()[0]
        assert row["price"] == 51 and row["day"] == pytest.approx(.02)
        found = await e.search("orders", row["symbol"], "hybrid")
        assert found["sources"] == 1 and "SEC_CONTACT" in found["note"]       # the repeated story is dropped
        before = sum(c[2] == "/v2/stocks/bars" for c in calls)
        again = Engine(m.s, m)
        await again.load()
        assert sum(c[2] == "/v2/stocks/bars" for c in calls) == before        # the second start uses the saved file
        assert len(again.rows) == 130

    asyncio.run(go())
    assert {c[0] for c in calls} == {"GET"}                                   # it only ever reads


def test_web_server(tmp_path):
    with TestClient(create(Engine(Settings(data=tmp_path))), base_url="http://localhost") as web:
        for _ in range(100):
            state = web.get("/api/state").json()
            if state["forecast"]:
                break
            __import__("time").sleep(.1)
        first = web.get("/api/stocks").json()[0]["symbol"]
        assert web.get(f"/api/stock/{first}").json()["history"]
        assert web.get("/api/stock/NOPE").status_code == 404
        assert web.get("/api/search", params=dict(q="x" * 400, symbol=first)).status_code == 400
        assert web.get("/api/state", headers={"host": "evil.example"}).status_code == 403
        assert "Quorum" in web.get("/").text


def test_trading_limits_ready_for_the_paper_stage():
    account = dict(equity=100_000, cash=50_000, day_start=100_000)
    order = dict(symbol="AAA", side="buy", qty=10, limit_price=100.0, stop_price=94.0, target_price=112.0)
    ok = dict(halted=False, trades_today=0, market_open=True, quote_age=5, watchlist={"AAA"})
    run = lambda o=order, a=account, p=(), w=(), **k: risk.check(o, a, p, w, Limits(), **{**ok, **k})
    assert run() == []
    for bad in (run(halted=True), run(market_open=False), run(quote_age=9999), run(quote_age=-5), run(trades_today=5),
                run(a=dict(account, equity=97_900)), run(a=dict(account, cash=500)), run(dict(order, qty=30)),
                run(dict(order, stop_price=101.0)), run(p=[dict(symbol="AAA", qty=95, value=9500)]),
                run(dict(order, side="sell")), run(w=[dict(symbol="AAA", side="buy", value=100)])):
        assert bad
    assert risk.size(100, .06, account, 0, Limits()) == 19 and risk.size(100, .06, account, 0, Limits(), factor=5) == 19
