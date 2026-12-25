"""Company facts from the SEC's free structured data: sales, profit and share counts, each with its date.

Companies label the same figure in different ways and leave some out. When a figure can't be trusted
it is left empty, because a missing number is better than a wrong one.
"""
from datetime import date

# Widest meaning first. The first label that is up to date wins.
SALES = ("Revenues", "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerExcludingAssessedTax",
         "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet")
INCOME = ("NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic")
COMMON = INCOME[::-1]           # profit left for ordinary shares, after preferred dividends
DILUTED, COVER = "WeightedAverageNumberOfDilutedSharesOutstanding", "EntityCommonStockSharesOutstanding"
FORMS = {"10-K", "10-Q", "10-K/A", "10-Q/A", "10-KT", "10-QT"}
QUARTER, FRESH = range(75, 126), 200        # days. Some shops use 12- and 17-week quarters


def _day(text):
    return date.fromisoformat(text)


def _rows(part, tag, unit):
    """Figures from company reports, keeping the latest filed version of each period."""
    best = {}
    for r in part.get(tag, {}).get("units", {}).get(unit, []):
        key = (r.get("start"), r["end"])
        if r.get("form") in FORMS and (key not in best or r["filed"] >= best[key]["filed"]):
            best[key] = r
    return best


def _quarters(rows):
    """One figure per quarter, oldest first. The fourth is usually missing, so it is the year minus nine months."""
    out, by_start = {}, {}
    for (start, end), r in rows.items():
        if start:
            by_start.setdefault(start, []).append(r)
    for start, group in by_start.items():
        group.sort(key=lambda r: r["end"])
        for a, b in zip(group, group[1:]):
            if (_day(b["end"]) - _day(a["end"])).days in QUARTER:
                out[b["end"]] = dict(b, start=a["end"], val=b["val"] - a["val"])
    for (start, end), r in rows.items():
        if start and (_day(end) - _day(start)).days in QUARTER:
            out[end] = r
    return [out[end] for end in sorted(out)]


def _pick(gaap, tags):
    """The most up-to-date label, and its quarters."""
    found = [(tag, _quarters(_rows(gaap, tag, "USD"))) for tag in tags]
    found = [(tag, q) for tag, q in found if q]
    return max(found, key=lambda x: x[1][-1]["end"], default=(None, []))        # ties go to the first


def _partial(gaap, tag):
    """True if a wider label gave a different total the last time both were reported."""
    mine = _rows(gaap, tag, "USD")
    for wider in SALES[:SALES.index(tag)]:
        theirs = _rows(gaap, wider, "USD")
        both = [k for k in mine if k in theirs]
        if both:
            last = max(both, key=lambda k: k[1])
            if abs(theirs[last]["val"] - mine[last]["val"]) > .01 * abs(theirs[last]["val"]):
                return True
    return False


def _year(quarters):
    """The last four quarters added up, if they follow each other."""
    last = quarters[-4:]
    if len(last) < 4 or any(not -1 <= (_day(b["start"]) - _day(a["end"])).days <= 5 for a, b in zip(last, last[1:])):
        return None
    return sum(q["val"] for q in last)


def _shares(raw, today, latest):
    """(count, date). Old counts are ignored, and so are counts that cover only one class of share."""
    recent = lambda rows: max((r for r in rows.values() if (today - _day(r["end"])).days <= FRESH),
                              key=lambda r: (r["end"], r["filed"]), default=None)
    cover = recent(_rows(raw["facts"].get("dei", {}), COVER, "shares"))
    average = recent({k: r for k, r in _rows(raw["facts"].get("us-gaap", {}), DILUTED, "shares").items()
                      if k[0] and (_day(k[1]) - _day(k[0])).days in QUARTER}) \
        or recent(_rows(raw["facts"].get("us-gaap", {}), DILUTED, "shares"))
    pick = cover
    if average and (not cover or not .5 < cover["val"] / max(average["val"], 1) < 2):
        pick = average
    return (pick["val"], pick["end"]) if pick and pick["val"] > 0 else (None, None)


def read(raw, today=None):
    """What one company last reported, or None if there is nothing recent."""
    today, gaap = today or date.today(), raw.get("facts", {}).get("us-gaap", {})
    tag, sales = _pick(gaap, SALES)
    _, income = _pick(gaap, INCOME)
    fresh = lambda q: q if q and (today - _day(q[-1]["end"])).days <= FRESH else []
    sales, income, common = fresh(sales), fresh(income), fresh(_pick(gaap, COMMON)[1])
    if sales and _partial(gaap, tag):
        sales = []
    if not sales and not income:
        return None
    newest = (sales or income)[-1]
    out = dict(growth=None, margin=None, earned=_year(common) if common else None, quarters=[])
    if income and income[-1]["end"] == newest["end"]:
        out["net_income"] = _year(income)
    out["revenue"] = _year(sales)
    debt = _rows(gaap, "LongTermDebtNoncurrent", "USD").get((None, newest["end"]))
    if debt and debt["accn"] == newest["accn"]:
        out["noncurrent_debt"] = debt["val"]
    if sales:
        end = _day(newest["end"])
        before = [q for q in sales if 350 <= (end - _day(q["end"])).days <= 380]
        if before and before[-1]["val"] > 0:
            out["growth"] = round((newest["val"] / before[-1]["val"] - 1) * 100, 1)
        year, profit = _year(sales), _year(income) if income else None
        if year and year > 0 and profit is not None and income[-1]["end"] == newest["end"]:
            out["margin"] = round(profit / year * 100, 1)
        if year:
            out["quarters"] = [[_day(q["end"]).strftime("%b %Y"), round(q["val"] / 1e9, 4), None] for q in sales[-4:]]
    if sales:
        by_end = {row["end"]: row for row in income}
        out["financial_history"] = [
            dict(period=row["end"], revenue=row["val"],
                 income=by_end.get(row["end"], {}).get("val"),
                 url=f"https://www.sec.gov/Archives/edgar/data/{int(raw.get('cik') or 0)}/{row['accn'].replace('-', '')}/")
            for row in sales[-8:]]
    out["shares"], shares_at = _shares(raw, today, newest)
    link = f"https://www.sec.gov/Archives/edgar/data/{int(raw.get('cik') or 0)}/{newest['accn'].replace('-', '')}/"
    out["source"] = dict(form=newest["form"], filed=newest["filed"], period=newest["end"], shares_at=shares_at, url=link)
    return out


def show(found, price):
    """Adds what depends on today's price, in the shape the stock page reads. Money is in billions."""
    if not found:
        return {}
    out = {k: v for k, v in found.items() if k not in ("shares", "earned") and v != []}
    shares, earned = found["shares"], found["earned"]
    out["value"] = round(shares * price / 1e9, 4) if shares else None
    out["loss"] = earned is not None and earned <= 0
    out["pe"] = round(shares * price / earned, 1) if shares and earned and earned > 0 else None
    return out
