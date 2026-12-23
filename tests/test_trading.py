import asyncio
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from quorum.config import Limits, Settings
from quorum.trading import HOST, Desk, Paper, TradeProblem
from quorum import risk


def now(**ago):
    return (datetime.now(timezone.utc) - timedelta(**ago)).isoformat()


class Alpaca:
    """Plays Alpaca's paper account."""
    def __init__(self):
        self.account = dict(status="ACTIVE", equity="100000", cash="60000", last_equity="100000", trading_blocked=False, account_blocked=False)
        self.positions, self.orders, self.sent, self.calls, self.fail = [], [], [], [], None
        self.quote, self.open = dict(price=100.0, at=now(seconds=20)), True
        self.known = {}

    def answer(self, request):
        path, method = request.url.path, request.method
        self.calls.append((method, str(request.url)))
        if path == "/v2/account":
            return httpx.Response(200, json=self.account)
        if path == "/v2/positions":
            return httpx.Response(200, json=self.positions)
        if path == "/v2/clock":
            return httpx.Response(200, json=dict(is_open=self.open))
        if path == "/v2/orders:by_client_order_id":
            ref = request.url.params["client_order_id"]
            return httpx.Response(200, json=self.known[ref]) if ref in self.known else httpx.Response(404, json={})
        if path == "/v2/orders" and method == "GET":
            return httpx.Response(200, json=self.orders)
        if path == "/v2/orders" and method == "POST":
            body = json.loads(request.content)
            self.sent.append(body)
            if self.fail == "refuse":
                return httpx.Response(403, json=dict(message="insufficient buying power"))
            if self.fail in ("lost", "arrived"):
                if self.fail == "arrived":
                    self.known[body["client_order_id"]] = dict(id="o1", status="new")
                raise httpx.ReadTimeout("slow")
            return httpx.Response(200, json=dict(id="o1", status="new"))
        if path.startswith("/v2/orders/") and method == "DELETE":
            self.orders = [o for o in self.orders if o["id"] != path.rsplit("/", 1)[1]]
            return httpx.Response(204)
        if path.startswith("/v2/positions/") and method == "DELETE":
            return httpx.Response(200, json=dict(id="o2", status="new"))
        return httpx.Response(500)

    async def quotes(self, symbols):
        return {s: self.quote for s in symbols} if self.quote else {}


def desk(tmp_path, alpaca=None, limits=Limits()):
    import sqlite3
    a = alpaca or Alpaca()
    paper = Paper(Settings(key="k", secret="topsecret"), httpx.AsyncClient(transport=httpx.MockTransport(a.answer)), pause=0)
    return a, Desk(sqlite3.connect(tmp_path / "t.db", isolation_level=None), limits, paper, a.quotes)


GOOD = dict(odds=.6, swing=.03, factor=1.0, covered={"AAA"})
plan = lambda d, **change: asyncio.run(d.plan("AAA", **{**GOOD, **change}))


def test_it_can_only_reach_the_paper_account():
    assert HOST == "https://paper-api.alpaca.markets"


def test_a_plan_sends_nothing_and_an_approved_one_sends_a_stop(tmp_path):
    a, d = desk(tmp_path)
    p = plan(d)
    assert p["why"] == [] and p["id"] and not a.sent
    o = p["order"]
    assert o["stop_price"] == 94 and o["target_price"] == 112 and o["qty"] == 19 and o["qty"] * o["limit_price"] <= 2000
    assert p["most_loss"] == pytest.approx(o["qty"] * (o["limit_price"] - 94), abs=.01)
    assert asyncio.run(d.send(p["id"], {"AAA"}))["status"] == "sent"
    body = a.sent[0]
    assert body["order_class"] == "bracket" and body["stop_loss"] == {"stop_price": "94"} and body["type"] == "limit"
    assert body["time_in_force"] == "gtc"                       # a day order would drop its stop at the close
    with pytest.raises(TradeProblem, match="already"):
        asyncio.run(d.send(p["id"], {"AAA"}))
    assert len(a.sent) == 1


def test_the_risk_agent_shrinks_or_stops(tmp_path):
    _, d = desk(tmp_path)
    assert plan(d, factor=.5)["order"]["qty"] == 9
    assert plan(d, factor=5)["order"]["qty"] == 19
    stopped = plan(d, factor=0)
    assert stopped["id"] is None and any("risk agent" in w for w in stopped["why"])
    assert any("55%" in w for w in plan(d, odds=.54)["why"])


def spoil(a, how):
    if how == "closed": a.open = False
    if how == "old price": a.quote = dict(price=100.0, at=now(hours=2))
    if how == "no price": a.quote = None
    if how == "future price": a.quote = dict(price=100.0, at=now(minutes=-10))
    if how == "loss": a.account["equity"] = "97900"
    if how == "blocked": a.account["trading_blocked"] = True
    if how == "inactive": a.account["status"] = "ACCOUNT_CLOSED"
    if how == "cash": a.account["cash"] = "50"
    if how == "held": a.positions = [dict(symbol="AAA", qty="99", market_value="9900", unrealized_pl="0", avg_entry_price="100")]
    if how == "full": a.positions = [dict(symbol="BBB", qty="499", market_value="49900", unrealized_pl="0", avg_entry_price="100")]
    if how == "short": a.positions = [dict(symbol="BBB", qty="-499", market_value="-49900", unrealized_pl="0", avg_entry_price="100")]
    if how == "waiting": a.orders = [dict(id="w", symbol="AAA", side="buy", qty="1", filled_qty="0", limit_price="100", status="new")]
    if how == "unknown order": a.orders = [dict(id="w", symbol="BBB", side="buy", qty="1", filled_qty="0", limit_price=None, status="new")]
    if how == "price up": a.quote = dict(price=101.0, at=now(seconds=1))
    if how == "price down": a.quote = dict(price=93.0, at=now(seconds=1))


HOWS = ["closed", "old price", "no price", "future price", "loss", "blocked", "inactive", "cash", "held", "full", "short", "waiting", "unknown order"]


@pytest.mark.parametrize("how", HOWS)
def test_no_plan_gets_past_a_limit(tmp_path, how):
    a, d = desk(tmp_path)
    spoil(a, how)
    p = plan(d)
    assert p["why"] and p["id"] is None


@pytest.mark.parametrize("how", HOWS + ["price up", "price down"])
def test_every_limit_is_checked_again_when_sending(tmp_path, how):
    a, d = desk(tmp_path)
    p = plan(d)
    spoil(a, how)
    with pytest.raises(TradeProblem):
        asyncio.run(d.send(p["id"], {"AAA"}))
    assert not a.sent


def test_other_ways_past_the_limits(tmp_path):
    a, d = desk(tmp_path)
    p = plan(d)
    with pytest.raises(TradeProblem, match="watchlist"):
        asyncio.run(d.send(p["id"], set()))
    with pytest.raises(TradeProblem, match="find"):
        asyncio.run(d.send(999, {"AAA"}))
    d.db.execute("UPDATE plans SET at=?", (now(minutes=20),))
    with pytest.raises(TradeProblem, match="too old"):
        asyncio.run(d.send(p["id"], {"AAA"}))
    p = plan(d)
    asyncio.run(d.stop())
    with pytest.raises(TradeProblem, match="stopped"):
        asyncio.run(d.send(p["id"], {"AAA"}))
    assert not a.sent


def test_two_clicks_send_one_order(tmp_path):
    a, d = desk(tmp_path)
    p = plan(d)

    async def both():
        return await asyncio.gather(*[d.send(p["id"], {"AAA"}) for _ in range(4)], return_exceptions=True)
    got = asyncio.run(both())
    assert len(a.sent) == 1 and sum(isinstance(g, TradeProblem) for g in got) == 3


def test_the_daily_count_includes_orders_that_may_have_arrived(tmp_path):
    a, d = desk(tmp_path, limits=Limits(max_trades_per_day=1))
    p, second = plan(d), plan(d)
    a.fail = "lost"
    with pytest.raises(TradeProblem, match="Check your Alpaca"):
        asyncio.run(d.send(p["id"], {"AAA"}))
    a.fail = None
    with pytest.raises(TradeProblem, match="trades a day"):
        asyncio.run(d.send(second["id"], {"AAA"}))
    assert len(a.sent) == 1                                     # never sent twice


def test_a_slow_answer_is_looked_up_and_a_refusal_is_shown(tmp_path):
    a, d = desk(tmp_path)
    a.fail = "arrived"
    assert asyncio.run(d.send(plan(d)["id"], {"AAA"}))["status"] == "sent" and len(a.sent) == 1
    a.fail = "refuse"
    with pytest.raises(TradeProblem, match="buying power"):
        asyncio.run(d.send(plan(d)["id"], {"AAA"}))


def test_stopping_cancels_buys_but_keeps_the_stops_and_lets_you_sell(tmp_path):
    a, d = desk(tmp_path)
    a.orders = [dict(id="b", symbol="BBB", side="buy", qty="1", filled_qty="0", limit_price="10", status="new"),
                dict(id="s", symbol="AAA", side="sell", qty="5", filled_qty="0", limit_price=None, status="held")]
    a.positions = [dict(symbol="AAA", qty="5", market_value="500", unrealized_pl="0", avg_entry_price="100")]
    a.account["equity"] = "90000"                               # a big loss must not trap you in a position
    asyncio.run(d.stop())
    assert [o["id"] for o in a.orders] == ["s"] and d.halted
    asyncio.run(d.sell("AAA"))
    assert a.calls[-1][0] == "DELETE" and a.calls[-1][1].endswith("/v2/positions/AAA") and not a.orders
    with pytest.raises(TradeProblem, match="hold no"):
        asyncio.run(d.sell("ZZZ"))
    d.resume()
    assert not d.halted


def test_sells_are_only_blocked_when_they_cannot_work():
    account = dict(equity=90_000, cash=0, day_start=100_000)
    held = [dict(symbol="AAA", qty=5, value=500)]
    run = lambda **k: risk.check(dict(symbol="AAA", side="sell"), account, held, [], Limits(),
                                 **{**dict(halted=True, trades_today=99, market_open=True, quote_age=9999, watchlist=set()), **k})
    assert run() == [] and run(market_open=False)


def test_without_keys_it_shows_a_plan_that_cannot_be_sent(tmp_path):
    from quorum.engine import Engine
    e = Engine(Settings(data=tmp_path))
    asyncio.run(e.load())
    p = asyncio.run(e.desk.plan("X", odds=.6, swing=.03, factor=1, covered={"X"}))
    assert p["id"] is None and p["note"] == "" or p["why"]
    symbol = next(iter(e.rows))
    p = asyncio.run(e.desk.plan(symbol, odds=.6, swing=.03, factor=1, covered=e.rows))
    assert p["order"]["qty"] > 0 and p["id"] is None and "Alpaca" in p["note"]
