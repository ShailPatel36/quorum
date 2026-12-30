"""Loads the market, forecasts every stock, keeps the search index and scores past forecasts."""
import asyncio
import hashlib
import logging
import math
import sqlite3
from zipfile import BadZipFile
from datetime import date, datetime, timedelta, timezone

import numpy as np

from . import forecast
from .analysts import Analysts
from .cases import Cases
from .gemini import Gemini, ModelProblem
from .helper import Helper
from .judge import Judge
from .market import Alpaca, Sample
from .rag import HybridIndex
from .research import Researcher
from .risk_agent import FACTOR, RiskAgent
from .trading import Desk, Paper, age

log = logging.getLogger("quorum")
WILD = 3.0                     # a six-month range reaching past +300% is too wide to call a forecast
OLDEST_QUOTE = 7 * 86400      # seconds; past this the last weekly close is the better price


def brief(text, most=420):
    """The start of a text, cut between words."""
    return text if len(text) <= most else text[:most].rsplit(None, 1)[0].rstrip(" ,;:") + "…"


class Engine:
    def __init__(self, settings, market=None, model=None):
        self.s = settings
        self.market = market or (Sample() if settings.sample else Alpaca(settings))
        self.analysts = Analysts("" if self.market.sample else settings.finnhub_key)      # sample tickers are invented
        self.quote_cache = None
        if settings.redis_url:
            from .quote_cache import QuoteCache
            feed = "sample" if self.market.sample else settings.quote_feed
            self.quote_cache = QuoteCache(settings.redis_url, feed, settings.quote_refresh_seconds)
        self.floor = settings.min_weekly_dollars
        self.names, self.symbols, self.rows, self.cards, self.quotes = {}, [], {}, {}, {}
        self.weeks, self.closes, self.dollars = [], None, None
        self.sources, self.source_locks = {}, {}
        self.coin_prices, self.coins_at = {}, None
        self.vector_store = None
        if settings.vector_url:
            from .vector_store import VectorStore
            self.vector_store = VectorStore(settings.vector_url, settings.embeddings)
        self.index = HybridIndex(settings.embeddings)
        self.status, self.done, self.error, self.open, self.quoted = "Starting", 0.0, "", None, None
        settings.data.mkdir(exist_ok=True)
        name = "sample" if self.market.sample else "market"
        self.cache = settings.data / f"{name}.npz"
        self.db = sqlite3.connect(settings.data / f"{name}.db", isolation_level=None, check_same_thread=False)
        self.db.execute("CREATE TABLE IF NOT EXISTS forecasts(week TEXT, symbol TEXT, horizon TEXT, low REAL, mid REAL, "
                        "high REAL, up REAL, method TEXT, PRIMARY KEY(week, symbol, horizon))")
        chat = model
        if model is None and settings.gemini_key:
            model = Gemini(settings.gemini_key, settings.gemini_model)
            chat = Gemini(settings.gemini_key, settings.chat_model, patience=15)      # then the built-in helper answers
        self.researcher = Researcher(model, self.db, settings.research_per_day)
        self.cases, self.judge, self.risk = Cases(self.researcher), Judge(self.researcher), RiskAgent(self.researcher)
        self.helper = Helper(self, self.researcher, chat)
        self.desk = Desk(self.db, settings.limits, None if settings.sample else Paper(settings), self.market.quotes)

    # Loading -----------------------------------------------------------------------------------
    async def load(self):
        await self._load_history()
        await self.refresh_quotes()

    async def _load_history(self):
        self.status, self.done, self.error = "Finding every US company", 0.0, ""
        names = await self.market.companies()
        symbols = sorted(names)
        self.status = "Reading years of prices"
        if hasattr(self.market, "splits"):
            await self.market.splits()
        kept = None if self.market.sample else await asyncio.to_thread(self._cached)
        if kept:
            symbols, got = kept
        else:
            start = date.today() - timedelta(days=int(365.25 * self.s.history_years))
            got = await self.market.history(symbols, start, lambda d: setattr(self, "done", d * .8))
            if not self.market.sample and len(got[0]) >= 80:
                await asyncio.to_thread(self._save, symbols, got)
        weeks, closes, dollars = got
        if len(weeks) < 80:
            raise RuntimeError("Not enough price history came back to make forecasts")
        self.status = "Testing the forecasts against the past"
        rows, cards = await asyncio.to_thread(self._forecast, symbols, closes, dollars)
        rows = {s: r for s, r in rows.items() if s in names}      # drops companies that have stopped trading
        self.names, self.symbols, self.weeks, self.closes, self.dollars = names, symbols, weeks, closes, dollars
        self.rows, self.cards = rows, cards
        self._remember()
        self._base_rows = self._build_rows()
        self.quotes, self.quoted, self.open = {}, None, None
        self.status, self.done = "Ready", 1.0

    def _stamp(self):
        return f"{date.today() - timedelta(days=date.today().weekday())}|{self.s.history_years}"   # new each week

    def resized(self):
        """Companies that split or merged their shares after the saved history was read, and what that did to the price."""
        try:
            read = date.fromtimestamp(self.cache.stat().st_mtime).isoformat()
        except OSError:
            return []
        return sorted((s, change) for s, day, change in getattr(self.market, "split_list", ()) if read < day <= date.today().isoformat())

    def _cached(self):
        try:
            with np.load(self.cache, allow_pickle=False) as f:
                if str(f["stamp"]) == self._stamp():
                    symbols, closes = f["symbols"].tolist(), f["closes"].copy()
                    for s, change in self.resized():
                        if s in symbols:
                            closes[:, symbols.index(s)] *= change
                    return symbols, (f["weeks"].tolist(), closes, f["dollars"])
        except (OSError, KeyError, ValueError, BadZipFile, EOFError):
            pass
        return None

    def _save(self, symbols, got):
        # An interrupted download or write must not replace a usable cache.
        pending = self.cache.with_suffix(".pending.npz")
        np.savez_compressed(pending, stamp=self._stamp(), symbols=np.array(symbols), weeks=np.array(got[0]),
                            closes=got[1], dollars=got[2])
        pending.replace(self.cache)

    def _forecast(self, symbols, closes, dollars):
        with np.errstate(divide="ignore", invalid="ignore"):
            logs = np.log(closes)
        rows, cards = {}, {}
        for h, weeks in forecast.HORIZONS.items():
            fit, card = forecast.train(logs, dollars, weeks, self.floor)
            cards[h] = card
            for c, f in forecast.predict(fit, card["method"], logs, dollars, weeks, self.floor).items():
                rows.setdefault(symbols[c], {})[h] = f
        return {s: r for s, r in rows.items() if len(r) == len(forecast.HORIZONS)}, cards

    async def refresh_quotes(self):
        symbols = self.rows if self.market.sample else list(dict.fromkeys([*self.rows, "SPY", "QQQ", "DIA"]))
        if self.quote_cache:
            quotes = await self.quote_cache.fetch(symbols, self.market.quotes)
        else:
            quotes = await self.market.quotes(symbols)
        if self.rows and not self.rows.keys() & quotes.keys():
            raise RuntimeError("No trades returned by the market feed")
        # Some stocks almost never trade on IEX, so their latest trade there can be years old.
        self.quotes = {s: q for s, q in {**self.quotes, **quotes}.items() if 0 <= age(q["at"]) <= OLDEST_QUOTE}
        self.quoted = datetime.now(timezone.utc).isoformat(timespec="seconds")
        try:
            self.open = await self.market.is_open()
        except Exception:
            self.open = None
            log.warning("Market clock unavailable", exc_info=True)

    async def coins(self):
        """Live coin prices, at most a minute old. The sample market has none."""
        if self.market.sample:
            return {}
        now = datetime.now(timezone.utc)
        if not self.coins_at or now - self.coins_at > timedelta(seconds=60):
            self.coin_prices, self.coins_at = await self.market.coins(), now
        return self.coin_prices

    async def run(self):
        """Keeps going while the app is open: prices on the configured interval, forecasts each new week."""
        loaded = None
        while True:
            try:
                monday = date.today() - timedelta(days=date.today().weekday())
                if loaded != (monday, self.resized()):
                    await self._load_history()
                    loaded = monday, self.resized()
                await self.refresh_quotes()
                self.error = ""
            except Exception as e:      # shown on the page; the next round tries again
                log.exception("Update failed")
                self.error = str(e) if isinstance(e, RuntimeError) else "The market data could not be updated"
            await asyncio.sleep(60 if self.market.sample else self.s.quote_refresh_seconds)

    # Live scorecard ----------------------------------------------------------------------------
    def _remember(self):
        week = self.weeks[-1]
        self.db.execute("BEGIN")
        self.db.executemany("INSERT OR IGNORE INTO forecasts VALUES(?,?,?,?,?,?,?,?)", [
            (week, s, h, f["low"], f["mid"], f["high"], f["up"], self.cards[h]["method"])
            for s, r in self.rows.items() for h, f in r.items()])
        self.db.execute("COMMIT")

    def live_score(self):
        """How forecasts saved by this app turned out, measured on adjusted prices so splits do not matter."""
        out, at, col = {}, {w: i for i, w in enumerate(self.weeks)}, {s: i for i, s in enumerate(self.symbols)}
        for h, weeks in forecast.HORIZONS.items():
            saved, inside, due, errors = 0, 0, 0, []
            for week, symbol, low, mid, high in self.db.execute(
                    "SELECT week,symbol,low,mid,high FROM forecasts WHERE horizon=?", (h,)):
                saved += 1
                i, c = at.get(week), col.get(symbol)
                if i is None or c is None or i + weeks >= len(self.weeks):
                    continue
                change = float(self.closes[i + weeks, c] / self.closes[i, c] - 1)
                if math.isfinite(change):
                    due += 1
                    inside += low <= change <= high
                    errors.append(abs(change - mid))
            out[h] = dict(saved=saved, due=due, median_error=round(float(np.median(errors))*100, 2) if errors else None,
                          inside_pct=round(inside / due * 100, 1) if due else None)
        return out

    def outcome(self, week, symbol, horizon):
        """1 if the price was higher when the forecast's date arrived, 0 if not, None if it's too soon."""
        if week not in self.weeks or symbol not in self.symbols:
            return None
        i, c = self.weeks.index(week), self.symbols.index(symbol)
        end = i + forecast.HORIZONS[horizon]
        if end >= len(self.weeks):
            return None
        change = float(self.closes[end, c] / self.closes[i, c])
        return int(change > 1) if math.isfinite(change) else None

    def judge_score(self):
        return self.judge.score(self.outcome)

    # What the pages show ------------------------------------------------------------------------
    def state(self):
        benchmarks = {k: self.quotes[k] for k in ("SPY", "QQQ", "DIA")
                      if k in self.quotes and age(self.quotes[k]["at"]) <= OLDEST_QUOTE}
        return dict(benchmarks=benchmarks, sample=self.market.sample, status=self.status, done=round(self.done, 3), error=self.error,
                    open=self.open, quoted=self.quoted, data_source="sample" if self.market.sample else "alpaca",
                    data_feed=None if self.market.sample else self.s.quote_feed, refresh_seconds=self.s.quote_refresh_seconds, week=self.weeks[-1] if self.weeks else None,
                    found=len(self.names), forecast=len(self.rows), cards=self.cards,
                    live=self.live_score() if self.rows else {}, judge=self.judge_score() if self.rows else {}, filings=self.market.sample or bool(self.s.sec_contact),
                    chat=self.helper.model is not None, paper=self.desk.broker is not None, public=self.s.public)

    def _build_rows(self):
        """Weekly history, turnover and forecasts stay fixed between model runs."""
        col = {s: i for i, s in enumerate(self.symbols)}
        out = []
        for s, r in self.rows.items():
            last = float(self.closes[-1, col[s]])
            line = self.closes[-26:, col[s]]
            item = dict(symbol=s, name=self.names[s], line=[round(float(c), 2) for c in line if math.isfinite(c)],
                        sector=getattr(self.market, "kind", {}).get(s), base=round(last, 2))
            for h, f in r.items():
                item[h] = [round(last * (1 + f["low"]), 2), round(last * (1 + f["mid"]), 2),
                           round(last * (1 + f["high"]), 2), round(f["up"], 3), round(f["score"], 4)]
            out.append(item)
            item["traded"] = float(np.nanmedian(self.dollars[-13:, col[s]]))
        # With no proven opinion on single stocks, list the most traded first instead of a made-up ranking.
        opinion = self.cards["1m"]["method"] == "model"
        return sorted(out, key=lambda x: -x["1m"][4] if opinion else -x["traded"])

    def table(self, symbol=None):
        out = []
        for row in getattr(self, "_base_rows", ()):
            if symbol and row["symbol"] != symbol:
                continue
            q = self.quotes.get(row["symbol"], {})
            seconds = age(q["at"]) if q else math.inf
            if seconds > OLDEST_QUOTE:
                q = {}
            out.append(dict(row, wild=self.wild(row["symbol"]), price=round(q.get("price", row["base"]), 2), day=q.get("day"),
                            price_at=q.get("at"), price_stale=not self.market.sample and seconds > 900,
                            price_source="sample" if self.market.sample else ("alpaca" if q else "weekly_close")))
        return out

    async def stock(self, symbol):
        result = self.stock_history(symbol)
        price = self.quotes.get(symbol, {}).get("price", result["history"][-1][1])
        (facts, note), (views, missing) = await asyncio.gather(self._facts(symbol, price), self.analysts.read(symbol))
        result.update(facts={**facts, **views}, note=". ".join(n for n in (note, missing) if n))
        return result

    def stock_history(self, symbol):
        i = self.symbols.index(symbol)
        path = [(w, round(float(c), 2)) for w, c in zip(self.weeks[-78:], self.closes[-78:, i]) if math.isfinite(c)]
        year = self.closes[-52:, i]
        moves = np.diff(np.log(year))
        base = float(self.closes[-1, i])
        diagnostics = {h: dict(record=f.get("record"), drivers=f.get("drivers", []), middle=[round(base * (1 + f[k]), 2) for k in ("q25", "q75")])
                       for h, f in self.rows[symbol].items() if "q25" in f}
        for item in diagnostics.values():
            r = item["record"]
            if r:
                item["record"] = dict(r, replay=[[self.weeks[t], p, v] for t, p, v in r["replay"]])
        return dict(symbol=symbol, name=self.names[symbol], history=path, diagnostics=diagnostics,
                    facts={}, note="Loading company financials...", low=round(float(np.nanmin(year)), 2),
                    high=round(float(np.nanmax(year)), 2), swing=round(float(np.nanstd(moves)) * 100, 1))

    async def _facts(self, symbol, price):
        try:                                      # a slow SEC must not hold back the chart
            return await asyncio.wait_for(self.market.facts(symbol, price), 12)
        except asyncio.TimeoutError:
            return {}, "Company facts are taking too long. Try again in a minute"

    async def news(self, symbol, headlines=False):
        _, docs, note = await self.read(symbol, headlines, build=False)
        tone = getattr(self.market, "tone", lambda title: None)
        items = [dict(title=d.title, kind=d.kind, text=brief(d.text), published=d.published, url=d.url, tone=tone(d.title))
                 for d in docs if not headlines or d.kind == "news"]
        return dict(items=sorted(items, key=lambda x: x["published"], reverse=True)[:40], note=note)

    async def read(self, symbol, headlines=False, build=True):
        """Share concurrent reads of one company without blocking unrelated tickers."""
        key = symbol, headlines
        async with self.source_locks.setdefault(key, asyncio.Lock()):
            stamp, index, docs, note = self.sources.get(key, (None, None, None, None))
            now = datetime.now(timezone.utc)
            if not stamp or now - stamp >= timedelta(minutes=5 if headlines else 30):
                if headlines and hasattr(self.market, "headlines"):
                    docs, note = await self.market.headlines(symbol), ""
                else:
                    docs, note = await self.market.documents(symbol)
                stamp, index = now, None
            if build and index is None:
                index = HybridIndex(self.s.embeddings, self.index, store=self.vector_store)
                await asyncio.to_thread(index.build, docs)
            self.sources.pop(key, None)
            self.sources[key] = stamp, index, docs, note
            if len(self.sources) > 40:
                self.sources.pop(next(iter(self.sources)))
            return index, docs, note

    async def search(self, query, symbol, mode):
        index, docs, note = await self.read(symbol)
        results = await asyncio.to_thread(index.search, query, symbol, 6, mode)
        return dict(results=results, sources=len(docs), note=note)

    async def research(self, symbol):
        """Runs the research agent. It is given this company's name and documents, and nothing else."""
        async def find(query):
            return (await self.search(query, symbol, "hybrid"))["results"]
        await self.researcher.run(symbol, self.names[symbol], find)
        return self.agents(symbol)

    async def build_cases(self, symbol):
        """Runs the bull and bear agents on the last research run."""
        await self.cases.run(symbol, self.names[symbol])
        return self.agents(symbol)

    def wild(self, symbol):
        """True if the price swings so much that the range says nothing. The forecast is still saved and scored."""
        return self.rows[symbol]["6m"]["high"] > WILD

    def _steady(self, symbol):
        if self.wild(symbol):
            raise ModelProblem("This stock is too unstable to forecast, so there are no odds to judge or trade on")

    async def judge_cases(self, symbol):
        """Runs the judge agent. It nudges the model's odds, which are kept as they were."""
        self._steady(symbol)
        odds = {h: f["up"] for h, f in self.rows[symbol].items()}
        await self.judge.run(symbol, self.names[symbol], lambda: self.cases.latest(symbol)["run"], self.weeks[-1], odds)
        return self.agents(symbol)

    async def check_risk(self, symbol):
        """Runs the risk agent, which can shrink or stop a trade but never make one bigger."""
        await self.risk.run(symbol, self.names[symbol], lambda: self.agents(symbol)["run"], self.weeks[-1], self.swing(symbol))
        return self.agents(symbol)

    async def plan(self, symbol):
        """A practice trade built by ordinary code from the judge's odds and the risk agent's size. Sends nothing."""
        self._steady(symbol)
        run = self.agents(symbol)["run"]
        if not run or not run.get("verdict") or not run.get("risk"):
            raise ModelProblem("A practice trade needs the judge and the risk agent first")
        return await self.desk.plan(symbol, odds=run["verdict"]["after"]["1m"], swing=self.swing(symbol),
                                    factor=FACTOR[run["risk"]["size"]], covered=self.rows)

    async def ask(self, question, about):
        return await self.helper.run(question, about)

    def swing(self, symbol):
        """The usual size of a week's move, as a fraction."""
        year = self.closes[-52:, self.symbols.index(symbol)]
        return float(np.nanstd(np.diff(np.log(year))))

    def agents(self, symbol):
        """Everything the agents last found for one stock."""
        out = self.cases.latest(symbol)
        if out["run"]:
            out["run"]["verdict"] = self.judge.latest(out["run"]["id"], self.weeks[-1]) if out["run"]["cases"] else None
            out["run"]["risk"] = self.risk.latest(out["run"]["id"], self.weeks[-1]) if out["run"]["verdict"] else None
        return out
