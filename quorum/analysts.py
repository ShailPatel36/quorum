"""Analyst ratings, profit against estimates, and the next report date, from Finnhub's free plan.

Price targets are not in the free plan, so they are not shown. Only the ticker is sent.
"""
import asyncio
import time
from datetime import date, timedelta

import httpx

HOST = "https://finnhub.io/api/v1"
KEEP = 12 * 3600            # seconds


class Analysts:
    def __init__(self, key, client=None):
        self.key, self.http, self.kept = key, client or httpx.AsyncClient(timeout=8), {}

    async def _get(self, path, **params):
        r = await self.http.get(f"{HOST}/{path}", params=params, headers={"X-Finnhub-Token": self.key})
        r.raise_for_status()
        return r.json()

    async def read(self, symbol):
        """(found, note). A part Finnhub has nothing for is left out."""
        if not self.key:
            return {}, ""
        kept = self.kept.get(symbol)
        if kept and time.monotonic() - kept[0] < KEEP:
            return kept[1], ""
        today = date.today()
        try:
            ratings, earnings, calendar = await asyncio.gather(
                self._get("stock/recommendation", symbol=symbol), self._get("stock/earnings", symbol=symbol),
                self._get("calendar/earnings", symbol=symbol, **{"from": today.isoformat(),
                                                                "to": (today + timedelta(days=120)).isoformat()}))
            found = {k: v for k, v in dict(analysts=_ratings(ratings), earnings=_earnings(earnings, symbol),
                                           report=_next(calendar, today)).items() if v}
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
            return {}, "Analyst views could not be read just now"
        self.kept[symbol] = (time.monotonic(), found)
        return found, ""


def _ratings(rows):
    months = sorted(rows, key=lambda r: r["period"])
    if not months:
        return None
    count = lambda r: [r["strongBuy"] + r["buy"], r["hold"], r["sell"] + r["strongSell"]]
    buy, hold, sell = count(months[-1])
    if not buy + hold + sell:
        return None
    out = dict(buy=buy, hold=hold, sell=sell, month=months[-1]["period"])
    if len(months) > 1:
        out.update(before=count(months[0]), before_month=months[0]["period"])
    return out


def _earnings(rows, symbol):
    """[[quarter, profit per share, estimate]], oldest first. Quarters are the company's own, which may not match the calendar.

    Finnhub sometimes answers for another listing of the company, whose shares or currency differ. Those are dropped.
    """
    rows = [r for r in rows if r["symbol"] == symbol and r["actual"] is not None and r["estimate"] is not None]
    rows.sort(key=lambda r: (r["year"], r["quarter"]))
    return [[f"Q{r['quarter']} {r['year']}", round(r["actual"], 2), round(r["estimate"], 2)] for r in rows[-4:]]


def _next(calendar, today):
    return min((r["date"] for r in calendar["earningsCalendar"] if r["date"] >= today.isoformat()), default=None)
