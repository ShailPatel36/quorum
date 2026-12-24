"""Writes the data for the public site: real companies, from the SEC's free public records only.

It never asks Alpaca or Finnhub for anything, because their data may not be shown to the public.
Run `python export_public.py companies` and `python export_public.py search`. Both need SEC_CONTACT in .env.
"""
import asyncio
import json
import re
import sys
from datetime import date

import httpx

from quorum import facts
from quorum.config import ROOT, Settings, from_env
from quorum.market import Alpaca, clean_name
from quorum.rag import HybridIndex

OUT = ROOT / "site" / "open" / "public"
LOOK, SEARCHED, KEPT = 1000, 30, 5          # companies to read, companies with search, results for each question
ASKS = ["What are the main risks?", "Who are its competitors?", "How much debt does it have?", "Is demand slowing?",
        "How does it make money?", "Is it being sued?"]
NAMES = {"JPM": "JPMorgan Chase & Co.", "AMZN": "Amazon.com, Inc.", "KO": "Coca-Cola Co.", "GE": "GE Aerospace", "LRCX": "Lam Research Corp", "UNH": "UnitedHealth Group Inc", "NVDA": "NVIDIA Corp",
         "RNR": "RenaissanceRe Holdings Ltd", "PHM": "PulteGroup Inc", "OKE": "ONEOK Inc", "MTZ": "MasTec Inc", "AZO": "AutoZone Inc",
         "CASY": "Casey's General Stores Inc", "PCAR": "PACCAR Inc", "MCK": "McKesson Corp", "BMY": "Bristol-Myers Squibb Co", "XOM": "ExxonMobil Corp"}
BEFORE = {"XOM": 34088}         # companies whose older reports are under a previous SEC number
# The first range that holds the SEC's industry number wins.
GROUPS = [(2833, 2836, "Medicine"), (3841, 3851, "Medicine"), (8000, 8099, "Medicine"), (6324, 6324, "Medicine"), (5122, 5122, "Medicine"),
          (3570, 3579, "Technology"), (3660, 3679, "Technology"), (7370, 7379, "Technology"), (3820, 3829, "Technology"), (3559, 3559, "Technology"),
          (1300, 1389, "Energy"), (2900, 2999, "Energy"), (4900, 4999, "Power and water"), (6500, 6599, "Property"), (6798, 6798, "Property"),
          (6000, 6799, "Banks and insurance"), (5200, 5999, "Shops and restaurants"), (2000, 2199, "Food and household"), (2840, 2844, "Food and household"),
          (3711, 3716, "Cars"), (3720, 3769, "Planes and defense"), (4800, 4899, "Phone and media"), (7800, 7999, "Phone and media"), (2700, 2799, "Phone and media"),
          (4000, 4799, "Transport"), (1500, 1799, "Building"), (1000, 1499, "Materials"), (2400, 2699, "Materials"), (2800, 2899, "Materials"), (3200, 3399, "Materials"),
          (2200, 3999, "Manufacturing"), (5000, 5199, "Wholesale"), (7000, 8999, "Services")]
PLACES = {"Nasdaq": "NASDAQ", "NYSE": "NYSE", "CBOE": "CBOE"}


def name_of(symbol, title):
    """"COSTCO WHOLESALE CORP /NEW" becomes "Costco Wholesale Corp"."""
    title = re.sub(r"\s*[/\\][A-Z]{2,3}[/\\]?\s*$", "", title)
    letters = [c for c in title if c.isalpha()]
    if sum(c.isupper() for c in letters) > .6 * len(letters):       # "PROCTER & GAMBLE Co" is shouting too
        title = title.upper()
    return NAMES.get(symbol) or re.sub(r"(?<= )(Of|And|The|For)(?= )", lambda m: m[0].lower(),
                                       re.sub(r"(?<= )(CO|INC|CORP|TWO)\b", lambda m: m[0].capitalize(), clean_name(symbol, title)))


def group_of(sic):
    """The SEC's industry number as one of a few plain groups."""
    n = int(sic or 0)
    return next((g for low, high, g in GROUPS if low <= n <= high), "Other")


def reports(cik, about):
    """Links to the latest reports: one yearly, two quarterly and three announcements."""
    recent, left, out = about["filings"]["recent"], {"10-K": 1, "10-Q": 2, "8-K": 3}, []
    for form, day, number, page in zip(recent["form"], recent["filingDate"], recent["accessionNumber"], recent["primaryDocument"]):
        if left.get(form) and page:
            left[form] -= 1
            out.append([form, day, f"https://www.sec.gov/Archives/edgar/data/{cik}/{number.replace('-', '')}/{page}"])
    return out


def joined(new, old):
    """One company's figures from two SEC numbers."""
    facts_ = {}
    for raw in (old, new):
        for part, tags in raw["facts"].items():
            for tag, body in tags.items():
                for unit, rows in body["units"].items():
                    facts_.setdefault(part, {}).setdefault(tag, {"units": {}})["units"].setdefault(unit, []).extend(rows)
    return {**new, "facts": facts_}


def believable(found, raw, sic):
    """False when the sales figure is clearly only part of the total. A missing company is better than a wrong one."""
    if (found["margin"] or 0) > 100 or min(q[1] for q in found["quarters"]) <= 0:
        return False
    lender_or_landlord = 6000 <= int(sic or 0) <= 6199 or 6300 <= int(sic or 0) <= 6799
    tag = facts._pick(raw["facts"].get("us-gaap", {}), facts.SALES)[0]
    return not (lender_or_landlord and "ContractWithCustomer" in tag)      # leaves out interest, premiums and rent


def company(symbol, title, cik, raw, about, today=None):
    """One row for the site, or None without a full recent year of sales. Money is in billions."""
    found = facts.read(raw, today)
    if not found or not found["quarters"] or not believable(found, raw, about.get("sic")):
        return None
    sales, profit = sum(q[1] for q in found["quarters"]), found["earned"]
    if profit is None or found["margin"] is None or profit * found["margin"] < 0:      # the two measures disagree
        profit = None
    place = PLACES.get((about.get("exchanges") or [None])[0] or "")
    symbol = symbol.replace("-", ".")
    return dict(symbol=symbol, name=name_of(symbol, title), group=group_of(about.get("sic")),
                chart=f"{place}:{symbol}" if place else symbol, sales=round(sales, 4), growth=found["growth"],
                margin=found["margin"], profit=round(profit / 1e9, 4) if profit is not None else None,
                quarters=[q[:2] for q in found["quarters"]], source=found["source"], reports=reports(cik, about))


async def companies(contact):
    rows, turn, line = [], asyncio.Lock(), asyncio.Semaphore(8)
    async with httpx.AsyncClient(headers={"User-Agent": f"Quorum {contact}"}, timeout=40) as web:
        async def get(url):
            for attempt in range(4):
                async with turn:                     # the SEC allows ten requests a second
                    await asyncio.sleep(.12)
                try:
                    r = await web.get(url)
                except httpx.TransportError:
                    r = None
                if r is not None and r.status_code == 404:
                    return None
                if r is not None and r.status_code == 200:
                    return await asyncio.to_thread(r.json)
                await asyncio.sleep(2 ** attempt * 2)
            raise RuntimeError(f"The SEC did not answer for {url}")

        async def one(symbol, title, cik):
            async with line:
                raw = await get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json")
                if raw and symbol in BEFORE:
                    raw = joined(raw, await get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{BEFORE[symbol]:010d}.json"))
                if not raw or not await asyncio.to_thread(facts.read, raw):
                    return
                about = await get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json")
                row = company(symbol, title, cik, raw, about)
                if row:
                    rows.append(row)

        first = {}
        for x in (await get("https://www.sec.gov/files/company_tickers.json")).values():
            first.setdefault(int(x["cik_str"]), (x["ticker"], x["title"]))      # one ticker for each company
        await asyncio.gather(*(one(s, t, cik) for cik, (s, t) in list(first.items())[:LOOK]))
    rows.sort(key=lambda r: -r["sales"])
    save("companies.json", dict(read=date.today().isoformat(), companies=rows))
    print(len(rows), "companies")


async def searches(settings):
    """Real results from the app's own search, for a set of questions about well-known companies."""
    sec = Alpaca(Settings(sec_contact=settings.sec_contact))       # no Alpaca key: only its SEC reader is used
    listed = (await sec._get("https://www.sec.gov/files/company_tickers.json", headers={"User-Agent": f"Quorum {settings.sec_contact}"})).json()
    done, index = {}, None
    for x in listed.values():
        symbol = x["ticker"].replace("-", ".")
        if symbol in done or x["cik_str"] in done.values():
            continue
        docs = await sec._filings(symbol)
        if not any(d.title.startswith("10-K") for d in docs):      # foreign companies file other forms
            continue
        index = HybridIndex(settings.embeddings, index)
        await asyncio.to_thread(index.build, docs)
        hits, asked = {}, []
        for q in ASKS:
            row = {}
            for mode in ("keyword", "vector", "hybrid"):
                got = index.search(q, symbol, KEPT, mode)
                hits.update({h["id"]: {k: h[k] for k in ("title", "text", "published")} | dict(url=url_of(docs, h)) for h in got})
                row[mode] = [[h["id"], h["keyword_rank"], h["vector_rank"]] for h in got]
            asked.append(row)
        ids = {k: i for i, k in enumerate(hits)}
        save(f"search/{symbol}.json", dict(hits=list(hits.values()),
             asked=[{m: [[ids[a], *b] for a, *b in r] for m, r in row.items()} for row in asked]))
        done[symbol] = x["cik_str"]
        print(symbol, len(docs), flush=True)
        if len(done) == SEARCHED:
            break
    save("search/index.json", dict(asks=ASKS, companies=list(done)))


def url_of(docs, hit):
    return next((d.url for d in docs if d.title == hit["title"]), "")


def save(name, data):
    path = OUT / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    s = from_env()
    if not s.sec_contact:
        sys.exit("Add SEC_CONTACT to .env first")
    asyncio.run(searches(s) if sys.argv[1:] == ["search"] else companies(s.sec_contact))
