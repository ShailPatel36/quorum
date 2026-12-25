"""Where prices, news and filings come from: Alpaca and the SEC, or an invented sample market.

Everything here only reads. Practice orders are placed in trading.py.
"""
import asyncio
import re
import time
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser

import httpx
import numpy as np

from . import facts
from .rag import Doc

DATA, TRADING = "https://data.alpaca.markets", "https://paper-api.alpaca.markets"
NOT_COMPANIES = re.compile(r"\b(ETFs?|ETNs?|ETPs?|Funds?|Warrants?|Units?|Rights?|Preferred|Notes?|Debentures?)\b"
                           r"|ProShares|iShares|Direxion|Invesco QQQ", re.I)
COINS = ("BTC", "ETH", "SOL")
SHARE_WORDS = re.compile(r"[\s,]*\(?\b(?:(?:American|Global) Deposit[ao]ry|ADS\b|(?:Exchangeable |Common )?Subordinate Voting Shares|New York Registry Shares|(?:Voting |Non-Voting |Subordinate |Limited |Registered )*"
                         r"(?:Common|Ordinary|Capital) (?:Stock|Shares?|Units?))\b.*$", re.I | re.S)


def clean_name(symbol, name):
    """"Apple Inc. Common Stock" becomes "Apple Inc.". Share classes stay, because some companies list two."""
    short = SHARE_WORDS.sub("", re.sub(r"\s*\((?:The|Delaware|DE|NEW)\)", "", name, flags=re.I)).strip(" ,-") or name
    short, kind = re.match(r"(.*?)((?: Class [A-Z])?)$", short, re.S).groups()
    if short.isupper() and len(short) > 5:
        small = {"INC", "CO", "THE", "AND", "OF", "LTD", "PLC", "NEW", "OIL", "GAS", "ONE", "AIR", "FOR"}
        short = re.sub(r"[A-Z][A-Z']*", lambda m: m[0].capitalize() if len(m[0]) > 3 and m[0] != symbol or m[0] in small else m[0], short)
    return short + kind


class PageText(HTMLParser):
    """Readable text from a filing, without scripts or hidden data."""
    SKIP = {"script", "style", "ix:header", "head"}
    BREAK = {"p", "div", "tr", "br", "li", "h1", "h2", "h3", "h4", "table"}

    def __init__(self):
        super().__init__()
        self.out, self.depth = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.depth += 1
        elif tag in self.BREAK:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.depth:
            self.depth -= 1

    def handle_data(self, data):
        if not self.depth:
            self.out.append(data)


def plain(html):
    parser = PageText()
    parser.feed(html)
    text = re.sub(r"[ \t\xa0]+", " ", "".join(parser.out))
    return re.sub(r"\s*\n\s*", "\n", text).strip()


def sections(text):
    """Split a filing at its Item headings, so risk factors never mix with results."""
    marks = list(re.finditer(r"(?mi)^\s*(item\s+\d+[a-c]?(?:\.\d+)?)[.:\s]+([^\n]{0,90})", text))
    if not marks:
        return [("", text)]
    out = [("", text[:marks[0].start()])]
    for i, m in enumerate(marks):
        end = marks[i + 1].start() if i + 1 < len(marks) else len(text)
        out.append((f"{m[1].title()} {m[2].strip(' .')}".strip(), text[m.end():end]))
    return [(name, body) for name, body in out if len(body.split()) >= 40]   # drops the contents page


def same_story(headline):
    return re.sub(r"[^a-z0-9]+", " ", headline.lower()).strip()


class Alpaca:
    sample = False

    def __init__(self, settings, client=None):
        self.s = settings
        self.http = client or httpx.AsyncClient(timeout=40)
        self.headers = {"APCA-API-KEY-ID": settings.key, "APCA-API-SECRET-KEY": settings.secret}
        self.ciks, self.next_call, self.reports = None, {}, {}
        self.stories, self.story_locks = {}, {}
        self.split_list, self.splits_at = [], None

    async def _get(self, url, params=None, headers=None, gap=.32):
        provider = "sec" if headers else "alpaca"
        if provider == "sec":
            gap = .2
        for attempt in range(5):
            now = time.monotonic()
            slot = max(self.next_call.get(provider, 0), now)
            self.next_call[provider] = slot + gap
            if slot > now:
                await asyncio.sleep(slot - now)
            try:
                r = await self.http.get(url, params=params, headers=headers or self.headers)
            except httpx.TransportError:
                if attempt == 4:
                    raise
                await asyncio.sleep(2 ** attempt)
                continue
            if r.status_code == 429 or r.status_code >= 500:
                await asyncio.sleep(2 ** attempt * 2)
                continue
            if r.status_code in (401, 403):
                raise RuntimeError("Alpaca or the SEC refused the request. Check the keys and contact in .env")
            r.raise_for_status()
            return r
        raise RuntimeError("The data service is busy. Try again in a few minutes")

    async def companies(self):
        rows = (await self._get(f"{TRADING}/v2/assets", {"status": "active", "asset_class": "us_equity"})).json()
        return {a["symbol"]: clean_name(a["symbol"], a["name"]) for a in rows
                if a.get("tradable") and a.get("exchange") in ("NYSE", "NASDAQ", "AMEX")
                and re.fullmatch(r"[A-Z]{1,5}(\.[A-Z])?", a["symbol"])
                and not NOT_COMPANIES.search(a.get("name") or "")}

    async def history(self, symbols, start, progress=lambda done: None):
        """Weekly closes and dollars traded: (weeks, closes, dollars), one column per symbol."""
        monday = date.today() - timedelta(days=date.today().weekday())
        symbols, found, batch = list(symbols), {}, 100
        for i in range(0, len(symbols), batch):
            token = None
            while True:
                params = {"symbols": ",".join(symbols[i:i + batch]), "timeframe": "1Week", "start": start.isoformat(),
                          "end": (monday - timedelta(days=1)).isoformat(), "limit": 10000, "adjustment": "all",
                          "feed": "sip"}
                if token:
                    params["page_token"] = token
                page = (await self._get(f"{DATA}/v2/stocks/bars", params)).json()
                for symbol, bars in (page.get("bars") or {}).items():
                    for b in bars:
                        found.setdefault(b["t"][:10], {})[symbol] = (b["c"], b.get("vw", b["c"]) * b["v"])
                token = page.get("next_page_token")
                if not token:
                    break
            progress(min(1, (i + batch) / len(symbols)))
        weeks, column = sorted(found), {s: n for n, s in enumerate(symbols)}
        closes = np.full((len(weeks), len(symbols)), np.nan, np.float32)
        dollars = closes.copy()
        for w, week in enumerate(weeks):
            for s, (c, d) in found[week].items():
                closes[w, column[s]], dollars[w, column[s]] = c, d
        return weeks, closes, dollars

    async def quotes(self, symbols):
        """The latest trade on the configured feed; IEX is available on the free plan."""
        out, symbols, splits = {}, list(symbols), {}
        for symbol, day, change in await self.splits():
            splits.setdefault(symbol, []).append((day, change))
        for i in range(0, len(symbols), 300):
            r = (await self._get(f"{DATA}/v2/stocks/snapshots",
                                 {"symbols": ",".join(symbols[i:i + 300]), "feed": self.s.quote_feed})).json()
            for symbol, s in (r.get("snapshots") or r).items():
                trade, before = (s or {}).get("latestTrade"), (s or {}).get("prevDailyBar")
                if trade and trade.get("p") and trade.get("t"):
                    close = before.get("c") if before else None
                    # A thinly traded symbol can have no trade since the prior bar.
                    if close and (not before.get("t") or trade["t"][:10] <= before["t"][:10]):
                        close = None
                    for day, change in splits.get(symbol, ()) if close else ():
                        if before["t"][:10] < day <= trade["t"][:10]:
                            close *= change
                    out[symbol] = dict(price=trade["p"], at=trade["t"], day=trade["p"] / close - 1 if close else None)
        return out

    async def splits(self):
        """Share splits and merges of the last ten days, read once an hour: (symbol, first day, price change)."""
        if self.splits_at is None or time.monotonic() - self.splits_at > 3600:
            found, token = [], None
            try:
                while True:
                    params = {"types": "forward_split,reverse_split", "limit": 1000, "end": date.today().isoformat(),
                              "start": (date.today() - timedelta(days=10)).isoformat(), **({"page_token": token} if token else {})}
                    page = (await self._get(f"{DATA}/v1/corporate-actions", params)).json()
                    for kind in (page.get("corporate_actions") or {}).values():
                        found += [(a["symbol"], a["ex_date"], a["old_rate"] / a["new_rate"]) for a in kind if a.get("new_rate") and a.get("old_rate")]
                    token = page.get("next_page_token")
                    if not token:
                        break
                self.split_list = found
            except (httpx.HTTPError, RuntimeError):
                pass            # prices matter more, so keep the last list and try again in an hour
            self.splits_at = time.monotonic()
        return self.split_list

    async def coins(self):
        r = (await self._get(f"{DATA}/v1beta3/crypto/us/snapshots", {"symbols": ",".join(f"{c}/USD" for c in COINS)})).json()
        out = {}
        for pair, s in (r.get("snapshots") or {}).items():
            trade, before = s.get("latestTrade"), s.get("prevDailyBar")
            if trade and trade.get("p"):
                out[pair.split("/")[0]] = dict(price=trade["p"], at=trade["t"], day=trade["p"] / before["c"] - 1 if before and before.get("c") else None)
        return out

    async def is_open(self):
        return bool((await self._get(f"{TRADING}/v2/clock")).json()["is_open"])

    async def headlines(self, symbol):
        async with self.story_locks.setdefault(symbol, asyncio.Lock()):
            cached = self.stories.get(symbol)
            if cached and time.monotonic() - cached[0] < 300:
                return cached[1]
            docs = await self._news(symbol)
            self.stories.pop(symbol, None)
            self.stories[symbol] = time.monotonic(), docs
            if len(self.stories) > 40:
                self.stories.pop(next(iter(self.stories)))
            return docs

    async def documents(self, symbol):
        async def filings():
            if not self.s.sec_contact:
                return [], "Add SEC_CONTACT to .env to include company filings"
            try:
                return await self._filings(symbol), ""
            except (httpx.HTTPError, RuntimeError, KeyError, ValueError):
                return [], "Company filings could not be read just now"

        news, (reports, problem) = await asyncio.gather(self.headlines(symbol), filings())
        return news + reports, problem

    async def _news(self, symbol):
        since = (datetime.now(timezone.utc) - timedelta(days=60)).isoformat(timespec="seconds")
        r = (await self._get(f"{DATA}/v1beta1/news", {"symbols": symbol, "start": since, "limit": 50,
                                                    "include_content": "true"})).json()
        docs, seen = [], set()
        for n in r.get("news", []):
            story = same_story(n["headline"])
            if story in seen:
                continue
            seen.add(story)
            text = plain(n.get("content") or "") or n.get("summary") or n["headline"]
            docs.append(Doc(symbol, "news", n["headline"], text, n["created_at"], n.get("url") or ""))
        return docs

    async def _cik(self, symbol, me):
        """The SEC's number for a company."""
        if self.ciks is None:
            r = (await self._get("https://www.sec.gov/files/company_tickers.json", headers=me)).json()
            self.ciks = {x["ticker"].replace("-", "."): int(x["cik_str"]) for x in r.values()}
        return self.ciks.get(symbol)

    async def facts(self, symbol, price):
        """(facts, note): sales, profit and value from the company's own reports. Read again after 12 hours."""
        if not self.s.sec_contact:
            return {}, "Add SEC_CONTACT to .env to see sales and profit"
        kept = self.reports.get(symbol)
        if not kept or time.monotonic() - kept[0] > 12 * 3600:
            me = {"User-Agent": f"Quorum {self.s.sec_contact}"}
            try:
                cik = await self._cik(symbol, me)
                if not cik:
                    return {}, "The SEC has no company reports for this ticker"
                page = await self._get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json", headers=me)
                found = await asyncio.to_thread(lambda: facts.read(page.json()))
                about = (await self._get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json", headers=me)).json()
            except (httpx.HTTPError, RuntimeError, KeyError, ValueError):
                return {}, "Company facts could not be read just now"
            if found:
                recent = about.get("filings", {}).get("recent", {})
                activity = []
                for form, day, number, name in zip(*(recent.get(k, []) for k in
                        ("form", "filingDate", "accessionNumber", "primaryDocument"))):
                    if form not in {"4", "4/A", "8-K", "10-Q", "10-K", "SC 13G", "SC 13D", "SCHEDULE 13D", "SCHEDULE 13G"} or not name:
                        continue
                    link = f"https://www.sec.gov/Archives/edgar/data/{cik}/{number.replace('-', '')}/{name}"
                    activity.append(dict(form=form, date=day, url=link))
                    if len(activity) == 12:
                        break
                found["activity"] = activity
            if found and about.get("sicDescription"):
                found["sector"] = about["sicDescription"]
            self.reports[symbol] = kept = (time.monotonic(), found)
        return facts.show(kept[1], price), "" if kept[1] else "This company has no recent US figures at the SEC"

    async def _filings(self, symbol):
        me = {"User-Agent": f"Quorum {self.s.sec_contact}"}
        cik = await self._cik(symbol, me)
        if not cik:
            return []
        recent = (await self._get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json", headers=me)
                  ).json()["filings"]["recent"]
        requests, left = [], {"10-K": 1, "10-Q": 1, "8-K": 3}
        for form, day, number, name in zip(recent["form"], recent["filingDate"], recent["accessionNumber"],
                                           recent["primaryDocument"]):
            if not left.get(form) or not name:
                continue
            left[form] -= 1
            url = f"https://www.sec.gov/Archives/edgar/data/{cik}/{number.replace('-', '')}/{name}"
            requests.append((url, form, day))

        async def fetch(url, form, day):
            page = await self._get(url, headers=me)
            parts = await asyncio.to_thread(lambda: sections(plain(page.text)))
            return [Doc(symbol, "filing", f"{form} {day}" + (f", {part}" if part else ""), body, day, url)
                    for part, body in parts]

        groups = await asyncio.gather(*(fetch(*args) for args in requests))
        return [doc for group in groups for doc in group]


FIRST = ("Helix Nimbus Orchard Solace Bridgeway Larkspur Granite Cobalt Meridian Juniper Harrow Tidewater Copperfield "
         "Ashgrove Wexford Palisade Marlowe Fenwick Thistle Redfern Calder Ivorybrook Stanmoor Quillon Oakhurst").split()
SECTOR = {
    "Semiconductors": ("chips", "data-centre chips", "Foundry capacity"), "Cloud": ("subscriptions", "cloud software", "Data-centre power"),
    "Foods": ("packaged meals", "snacks", "Wheat and sugar prices"), "Energy": ("solar projects", "battery storage", "Permit delays"),
    "Freight": ("truckloads", "parcel delivery", "Diesel costs"), "Medical": ("implants", "surgical tools", "Hospital budgets"),
}


class Sample:
    """Invented companies with made-up prices. A mild trend is built in on purpose, so the
    model has something to find. Real markets give no such promise."""
    sample = True

    def __init__(self, seed=7):
        self.rng = np.random.default_rng(seed)
        self.names, self.kind = {}, {}
        for i, first in enumerate(FIRST):
            for j, sector in enumerate(SECTOR):
                symbol = "Z" + first[:2].upper() + sector[0] + "ABCDEFGH"[(i + j) % 8]
                while symbol in self.names:
                    symbol = symbol[:-1] + chr(ord(symbol[-1]) + 1)
                self.names[symbol], self.kind[symbol] = f"{first} {sector}", sector

    async def companies(self):
        return dict(self.names)

    async def history(self, symbols, start, progress=lambda done: None):
        symbols, rng = list(symbols), np.random.default_rng(11)
        n, weeks = len(symbols), 420
        market = rng.normal(.0012, .02, weeks)
        beta, own = rng.uniform(.5, 1.6, n), rng.uniform(.018, .055, n)
        trend, moves = np.zeros(n), np.zeros((weeks, n))
        for w in range(weeks):
            trend = .97 * trend + rng.normal(0, .0021, n)
            moves[w] = beta * market[w] + trend + own * rng.standard_t(5, n) / 1.29
        logs = np.log(rng.uniform(25, 160, n)) + np.cumsum(moves, 0) - moves.sum(0) * .5
        closes = np.exp(logs)
        dollars = rng.lognormal(18.2, 1, n) * rng.lognormal(0, .25, (weeks, n))
        monday = date.today() - timedelta(days=date.today().weekday())
        self.last = dict(zip(symbols, closes[-1]))
        progress(1)
        return ([(monday - timedelta(weeks=weeks - w)).isoformat() for w in range(weeks)],
                closes.astype(np.float32), dollars.astype(np.float32))

    async def quotes(self, symbols):
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        if not hasattr(self, "day"):
            self.day = {s: float(self.rng.normal(0, .012)) for s in self.last}
        for s in self.day:
            self.day[s] += float(self.rng.normal(0, .0006))
        return {s: dict(price=float(self.last[s] * (1 + self.day[s])), day=self.day[s], at=now)
                for s in symbols if s in self.last}

    async def is_open(self):
        return True

    async def documents(self, symbol):
        pick = np.random.default_rng(sum(ord(c) * 31 ** i for i, c in enumerate(symbol)))
        name, sector = self.names[symbol], self.kind[symbol]
        what, new, worry = SECTOR[sector]
        good = pick.random() < .55
        sales, change, share = pick.uniform(.4, 6.5), pick.uniform(4, 24), int(pick.integers(18, 42))
        ago = lambda d: (date.today() - timedelta(days=d)).isoformat()
        up = "rose" if good else "fell"
        D = lambda kind, title, text, d: Doc(symbol, kind, title, text, ago(d))
        return [
            D("filing", "10-Q, Item 2 Results", f"Revenue {up} {change:.1f}% from a year earlier to ${sales:.1f}B. "
              f"Sales of {new} led the change. Gross margin was {pick.uniform(28, 61):.1f}%. The company "
              f"{'raised' if good else 'lowered'} its outlook for the full year.", 48),
            D("filing", "10-Q, Item 1A Risk Factors", f"One customer made up {share}% of revenue. Losing that customer, or "
              f"a cut in its spending, would hurt our results. {worry} could also raise our costs, and we may not "
              "be able to pass those costs on.", 48),
            D("filing", "10-Q, Item 1 Cash and debt", f"The company held ${pick.uniform(.2, 2.4):.1f}B in cash and owed "
              f"${pick.uniform(.1, 3.1):.1f}B in long-term debt, with nothing due before 2028.", 48),
            D("news", f"{name} says orders for {new} are " + ("climbing" if good else "being pushed back"),
              (f"Buyers are placing bigger orders for {what} and signing longer contracts, the chief executive of {name} said. "
               "Factories are running close to full." if good else
               f"Several buyers of {what} have asked {name} to delay deliveries into next year. Managers "
               "described shoppers and businesses as cautious, and said warehouses are fuller than planned."), int(pick.integers(3, 14))),
            D("news", f"Rival cuts prices, putting pressure on {name}", f"A competitor lowered prices on {new} this week. "
              f"{name} said it would not match the cuts across the board, but some investors expect thinner profits.", int(pick.integers(9, 30))),
        ], ""

    async def facts(self, symbol, price):
        """Company facts and analyst views to match documents(). Real analyst views still need a data service."""
        return self._facts(symbol), ""

    def _facts(self, symbol):
        pick = np.random.default_rng(sum(ord(c) * 31 ** i for i, c in enumerate(symbol)))
        what, new, worry = SECTOR[self.kind[symbol]]
        good = pick.random() < .55
        sales, change, share = pick.uniform(.4, 6.5), pick.uniform(4, 24), int(pick.integers(18, 42))
        more, price = np.random.default_rng(sum(map(ord, symbol)) * 7), float(self.last[symbol])
        total, lean = int(more.integers(9, 31)), more.uniform(.42, .72) if good else more.uniform(.15, .42)
        buy = round(total * lean)
        sell = round((total - buy) * more.uniform(.08, .25) if good else (total - buy) * more.uniform(.3, .5))
        middle = price * (more.uniform(1.04, 1.18) if good else more.uniform(.94, 1.07))
        step, quarters = (1 if good else -1) * change / 400, []
        for i, q in enumerate(("Q4", "Q1", "Q2", "Q3")):
            made = sales * (1 - step * (3 - i))
            quarters.append([q, round(made, 2), round(made * more.uniform(.95, 1.04), 2)])
        news = f"{self.names[symbol]} says orders"
        return dict(
            sector=self.kind[symbol], value=round(sales * 4 * more.uniform(2.2, 9), 1), pe=int(more.integers(11, 48)),
            growth=round(change if good else -change, 1), margin=int(more.integers(6, 34)),
            report=(date.today() + timedelta(days=int(more.integers(12, 75)))).isoformat(), quarters=quarters,
            analysts=dict(buy=buy, hold=total - buy - sell, sell=sell, low=round(price * more.uniform(.68, .88)),
                          average=round(middle), high=round(middle * more.uniform(1.12, 1.35))),
            bull=([["Orders for " + new + " are climbing, on longer contracts.", "News"],
                   [f"Sales rose {change:.0f}% in a year and the outlook went up.", "10-Q, Results"]] if good else
                  [["It isn't matching its rival's price cuts, so margins may hold.", "News"]])
            + [["It has cash in the bank and no debt due before 2028.", "10-Q, Cash and debt"]],
            bear=[[f"One customer makes up {share}% of revenue.", "10-Q, Risk Factors"],
                  ["A rival lowered its prices this month.", "News"]]
            + ([[worry + " could raise its costs.", "10-Q, Risk Factors"]] if good else
               [[f"Sales fell {change:.0f}% in a year and the outlook was cut.", "10-Q, Results"]]))

    @staticmethod
    def tone(title):
        if "climbing" in title:
            return "good"
        return "bad" if any(w in title for w in ("pushed back", "Rival", "Risk")) else None
