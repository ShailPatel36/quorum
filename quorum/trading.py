"""Practice trades in Alpaca's paper account: fake money at market prices.

Code builds a plan, a person approves it, and every limit is checked twice: when the plan is made, and again just before
it is sent. The address of the paper account is fixed here, so this file cannot reach an account with real money.
"""
import asyncio
import json
import math
import re
from datetime import datetime, timedelta, timezone

import httpx

from . import risk

HOST = "https://paper-api.alpaca.markets"
LOWEST_ODDS = .55                   # the judge's one-month odds must be at least this for a plan
PLAN_LASTS = timedelta(minutes=15)


class TradeProblem(RuntimeError):
    """A trade can't go ahead. The message is safe to show on the page."""


class Unsure(RuntimeError):
    """The order may or may not have reached Alpaca."""


def cents(price):
    return round(price, 2 if price >= 1 else 4)


def text(price):
    return f"{price:.4f}".rstrip("0").rstrip(".")


def age(iso):
    """Seconds since a time from Alpaca, which can have more decimals than Python reads."""
    then = datetime.fromisoformat(re.sub(r"(\.\d+)?(Z|\+00:00)$", "", iso)).replace(tzinfo=timezone.utc)
    seconds = (datetime.now(timezone.utc) - then).total_seconds()
    return 0 if -5 < seconds < 0 else seconds           # two clocks are never exactly equal


class Paper:
    def __init__(self, settings, client=None, pause=.5):
        self.http, self.pause = client or httpx.AsyncClient(timeout=20), pause
        self.headers = {"APCA-API-KEY-ID": settings.key, "APCA-API-SECRET-KEY": settings.secret}

    async def _call(self, method, path, **more):
        r = await self.http.request(method, HOST + path, headers=self.headers, **more)
        if r.status_code in (401, 403) and method == "GET":
            raise TradeProblem("Alpaca refused the keys. Check that they are paper keys in .env")
        return r

    async def _get(self, path, **params):
        r = await self._call("GET", path, params=params)
        r.raise_for_status()
        return r.json()

    async def account(self):
        a = await self._get("/v2/account")
        return dict(equity=float(a["equity"]), cash=float(a["cash"]), day_start=float(a["last_equity"]),
                    blocked=a.get("status") != "ACTIVE" or bool(a.get("trading_blocked") or a.get("account_blocked")))

    async def positions(self):
        return [dict(symbol=p["symbol"], qty=float(p["qty"]), value=float(p["market_value"]), gain=float(p["unrealized_pl"] or 0),
                     paid=float(p["avg_entry_price"])) for p in await self._get("/v2/positions")]

    async def orders(self):
        """Orders still waiting. The value is None when it can't be known."""
        out = []
        for o in await self._get("/v2/orders", status="open", limit=500, nested="false"):
            left = float(o.get("qty") or 0) - float(o.get("filled_qty") or 0)
            price = o.get("limit_price")
            value = float(o["notional"]) if o.get("notional") else left * float(price) if price else None
            out.append(dict(id=o["id"], symbol=o["symbol"], side=o["side"], qty=left, value=value, status=o["status"]))
        return out

    async def is_open(self):
        return bool((await self._get("/v2/clock"))["is_open"])

    async def buy(self, order, ref):
        """Sends one buy with its stop-loss and target attached. It is never sent a second time."""
        body = dict(symbol=order["symbol"], qty=str(order["qty"]), side="buy", type="limit", limit_price=text(order["limit_price"]),
                    time_in_force="gtc", order_class="bracket", client_order_id=ref,     # gtc, or the stop would end with the day
                    take_profit={"limit_price": text(order["target_price"])}, stop_loss={"stop_price": text(order["stop_price"])})
        try:
            r = await self._call("POST", "/v2/orders", json=body)
        except httpx.TransportError:
            r = None
        if r is not None and r.status_code < 300:
            return r.json()
        if r is not None and r.status_code < 500:
            raise TradeProblem(f"Alpaca refused the order: {self._why(r)}")
        await asyncio.sleep(self.pause)
        try:
            return await self._get("/v2/orders:by_client_order_id", client_order_id=ref)
        except (httpx.HTTPError, TradeProblem) as e:
            raise Unsure from e

    @staticmethod
    def _why(r):
        try:
            return str(r.json()["message"])[:200]
        except (ValueError, KeyError, TypeError):
            return "no reason was given"

    async def cancel(self, order_id):
        r = await self._call("DELETE", f"/v2/orders/{order_id}")
        if r.status_code not in (200, 204, 404, 422):           # 404 and 422: it has already finished
            raise TradeProblem("Alpaca could not cancel an order. Check your Alpaca account")

    async def close(self, symbol):
        """Cancels a stock's waiting orders, because they hold its shares, then sells all of it."""
        for _ in range(10):
            waiting = [o for o in await self.orders() if o["symbol"] == symbol]
            if not waiting:
                break
            for o in waiting:
                await self.cancel(o["id"])
            await asyncio.sleep(self.pause)
        else:
            raise TradeProblem("Its waiting orders did not cancel in time. Check your Alpaca account, then try again")
        r = await self._call("DELETE", f"/v2/positions/{symbol}")
        if r.status_code >= 300:
            raise TradeProblem(f"The stop-loss was cancelled but the sale did not go through: {self._why(r)}. "
                               "Sell it in your Alpaca account")


class Desk:
    def __init__(self, db, limits, broker, quotes):
        """`broker` is None without Alpaca keys: plans can be read then, but not sent."""
        self.db, self.limits, self.broker, self.quotes, self.lock = db, limits, broker, quotes, asyncio.Lock()
        db.execute("CREATE TABLE IF NOT EXISTS plans(id INTEGER PRIMARY KEY, at TEXT, symbol TEXT, plan TEXT, status TEXT, "
                   "sent_at TEXT, note TEXT)")
        db.execute("CREATE TABLE IF NOT EXISTS switches(name TEXT PRIMARY KEY, on_ INTEGER)")

    @property
    def halted(self):
        row = self.db.execute("SELECT on_ FROM switches WHERE name='halted'").fetchone()
        return bool(row and row[0])

    def _switch(self, on):
        self.db.execute("INSERT OR REPLACE INTO switches VALUES('halted', ?)", (int(on),))

    def _today(self):
        """Orders sent today, and any that may have been."""
        return self.db.execute("SELECT COUNT(*) FROM plans WHERE status IN ('sending','sent','unsure') AND sent_at >= ?",
                               (datetime.now(timezone.utc).date().isoformat(),)).fetchone()[0]

    async def _now(self, symbol):
        """The account, holdings, waiting orders, market and price, all read fresh."""
        quote = (await self.quotes([symbol])).get(symbol)
        if self.broker is None:
            account = dict(equity=100_000.0, cash=100_000.0, day_start=100_000.0, blocked=False)
            return account, [], [], True, quote
        account, positions, orders, is_open = await asyncio.gather(
            self.broker.account(), self.broker.positions(), self.broker.orders(), self.broker.is_open())
        # A waiting buy of unknown size counts as endless, so nothing else can be bought beside it.
        orders = [dict(o, value=math.inf if o["value"] is None else o["value"]) for o in orders]
        return account, positions, orders, is_open, quote

    def _check(self, order, state, covered):
        account, positions, orders, is_open, quote = state
        return risk.check(order, account, positions, orders, self.limits, halted=self.halted, trades_today=self._today(),
                          market_open=is_open, quote_age=age(quote["at"]), watchlist=covered)

    async def plan(self, symbol, *, odds, swing, factor, covered):
        """Builds a trade and lists every reason against it. Only a plan with none is saved, and nothing is sent."""
        state = await self._now(symbol)
        account, positions, orders, _, quote = state
        if not quote:
            return dict(id=None, order=None, why=["There is no recent price for this stock"], note="")
        # Twice a usual week's move, so everyday noise rarely sets off the stop.
        stop = risk.clamp(2 * swing, *risk.STOP_RANGE)
        price, limit = quote["price"], cents(quote["price"] * 1.002)
        held = sum(p["value"] for p in positions if p["symbol"] == symbol)
        reserved = sum(o["value"] for o in orders if o["side"] == "buy")
        free = dict(account, cash=max(0, account["cash"] - reserved))
        qty = risk.size(limit / 1.002, stop, free, held, self.limits, factor)
        order = dict(symbol=symbol, side="buy", qty=qty, limit_price=limit, stop_price=cents(price * (1 - stop)),
                     target_price=cents(price * (1 + risk.clamp(2 * stop, *risk.TARGET_RANGE))))
        why = []
        if factor <= 0:
            why.append("The risk agent stopped this trade")
        if odds < LOWEST_ODDS:
            why.append(f"The odds of a rise in one month are {odds:.0%}, and a trade needs at least {LOWEST_ODDS:.0%}")
        if factor > 0:
            why += self._check(order, state, covered)
        out = dict(id=None, order=order if qty else None, why=why, note="", cost=round(qty * limit, 2),
                   most_loss=round(qty * (limit - order["stop_price"]), 2))
        if self.broker is None:
            out["note"] = "This uses a pretend $100,000 account. Add Alpaca paper keys to .env to send practice trades."
        elif not why:
            out["id"] = self.db.execute("INSERT INTO plans(at, symbol, plan, status, note) VALUES(?,?,?,'planned','')", (
                datetime.now(timezone.utc).isoformat(), symbol, json.dumps(order))).lastrowid
        return out

    def _need_broker(self):
        if self.broker is None:
            raise TradeProblem("Add Alpaca paper keys to .env to send practice trades")

    async def send(self, plan_id, covered):
        """Sends a plan someone approved, after checking every limit again with fresh numbers."""
        self._need_broker()
        async with self.lock:
            row = self.db.execute("SELECT at, symbol, plan, status FROM plans WHERE id=?", (plan_id,)).fetchone()
            if not row:
                raise TradeProblem("Could not find that plan")
            if row[3] != "planned":
                raise TradeProblem("That plan was already used. Make a new one")
            if datetime.now(timezone.utc) - datetime.fromisoformat(row[0]) > PLAN_LASTS:
                raise TradeProblem("That plan is too old. Make a new one")
            order = json.loads(row[2])
            state = await self._now(row[1])
            if not state[4]:
                raise TradeProblem("There is no recent price for this stock")
            why = self._check(order, state, covered)
            if not order["stop_price"] < state[4]["price"] <= order["limit_price"]:
                why.append("The price has moved since the plan was made. Make a new one")
            if why:
                raise TradeProblem(". ".join(why))
            # Saved before it is sent, so a crash or a second click can never send it twice.
            self._mark(plan_id, "sending", sent=True)
            try:
                await self.broker.buy(order, f"quorum-{plan_id}-{row[0][:19]}")
            except TradeProblem as e:
                self._mark(plan_id, "refused", str(e))
                raise
            except Exception as e:
                self._mark(plan_id, "unsure", type(e).__name__)
                raise TradeProblem("Alpaca did not confirm the order. Check your Alpaca account before trying again") from e
            self._mark(plan_id, "sent")
            return dict(status="sent", order=order)

    def _mark(self, plan_id, status, note="", sent=False):
        self.db.execute("UPDATE plans SET status=?, note=? WHERE id=?", (status, note, plan_id))
        if sent:
            self.db.execute("UPDATE plans SET sent_at=? WHERE id=?", (datetime.now(timezone.utc).isoformat(), plan_id))

    async def sell(self, symbol):
        """Sells all of one holding. No loss limit or stop button can block this."""
        self._need_broker()
        async with self.lock:
            account, positions, is_open = await asyncio.gather(self.broker.account(), self.broker.positions(), self.broker.is_open())
            why = risk.check(dict(symbol=symbol, side="sell"), account, positions, [], self.limits, halted=False, trades_today=0,
                             market_open=is_open, quote_age=0, watchlist=())
            if why:
                raise TradeProblem(". ".join(why))
            await self.broker.close(symbol)

    async def stop(self):
        """Blocks every new buy and cancels waiting ones. Stop-losses stay in place."""
        self._need_broker()
        self._switch(True)              # first, so nothing new can slip in while orders are cancelled
        async with self.lock:
            for o in await self.broker.orders():
                if o["side"] == "buy":
                    await self.broker.cancel(o["id"])

    def resume(self):
        self._switch(False)

    async def show(self):
        """What the My money page reads."""
        if self.broker is None:
            return dict(ready=False)
        account, positions, orders, is_open = await asyncio.gather(
            self.broker.account(), self.broker.positions(), self.broker.orders(), self.broker.is_open())
        return dict(ready=True, halted=self.halted, open=is_open, account=account, positions=positions, orders=orders,
                    used=self._today(), most=self.limits.max_trades_per_day)
