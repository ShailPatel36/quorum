import asyncio
from datetime import date, timedelta

import httpx
import pytest

from quorum import facts
from quorum.config import Settings
from quorum.engine import Engine
from quorum.market import Alpaca

TODAY = date(2026, 12, 22)
ENDS = ["2024-09-28", "2024-12-28", "2025-03-29", "2025-06-28", "2025-09-27", "2025-12-27", "2026-03-28", "2026-06-27", "2026-09-26"]
SALES, INCOME = "RevenueFromContractWithCustomerExcludingAssessedTax", "NetIncomeLoss"


def row(start, end, val, form="10-Q", filed=None):
    filed = filed or (date.fromisoformat(end) + timedelta(days=35)).isoformat()
    return dict(start=start, end=end, val=val, form=form, filed=filed, accn="0000000001-26-000001")


def after(end):
    return (date.fromisoformat(end) + timedelta(days=1)).isoformat()


def filed_like_apple(values):
    """Three quarters a year, with running totals, then only a full-year figure: no fourth quarter."""
    rows = []
    for year in (0, 4):
        first = after(ENDS[year])
        for q in range(4):
            end, total = ENDS[year + q + 1], sum(values[year:year + q + 1])
            if q < 3:
                rows.append(row(after(ENDS[year + q]), end, values[year + q]))
            if q:
                rows.append(row(first, end, total, "10-K" if q == 3 else "10-Q"))
    return rows


def filing(shares=1_000_000_000, shares_at="2026-10-23", **tags):
    f = {"us-gaap": {t: {"units": {"USD": r}} for t, r in tags.items()}, "dei": {}}
    if shares:
        f["dei"]["EntityCommonStockSharesOutstanding"] = {"units": {"shares": [
            dict(end=shares_at, val=shares, form="10-K", filed=shares_at, accn="x")]}}
    return {"cik": 1, "facts": f}


def apple(**more):
    sales = [100e9, 80e9, 80e9, 90e9, 110e9, 90e9, 90e9, 108e9]
    return filing(**{SALES: filed_like_apple(sales), INCOME: filed_like_apple([s / 4 for s in sales]), **more})


def test_the_missing_fourth_quarter_is_worked_out():
    got = facts.show(facts.read(apple(), TODAY), 100)
    assert [q[:2] for q in got["quarters"]] == [["Dec 2025", 110], ["Mar 2026", 90], ["Jun 2026", 90], ["Sep 2026", 108]]
    assert all(q[2] is None for q in got["quarters"])                    # the SEC has no analyst estimates
    assert got["growth"] == 20 and got["margin"] == 25
    assert got["value"] == 100 and got["pe"] == pytest.approx(100 / 99.5, abs=.1)
    assert got["source"]["form"] == "10-K" and got["source"]["period"] == "2026-09-26"
    assert got["source"]["shares_at"] == "2026-10-23"


def test_a_corrected_figure_replaces_the_first_one():
    raw = apple()
    raw["facts"]["us-gaap"][SALES]["units"]["USD"].append(row(after(ENDS[7]), ENDS[8], 120e9, "10-Q/A", "2026-12-01"))
    assert facts.show(facts.read(raw, TODAY), 100)["quarters"][-1][1] == 120


def test_an_old_share_count_is_never_used():
    raw = apple()
    raw["facts"]["dei"] = filing(shares_at="2011-02-14")["facts"]["dei"]
    got = facts.show(facts.read(raw, TODAY), 100)
    assert got["value"] is None and got["pe"] is None and got["margin"] == 25
    raw["facts"]["us-gaap"][facts.DILUTED] = {"units": {"shares": [row(after(ENDS[7]), ENDS[8], 2e9)]}}
    assert facts.show(facts.read(raw, TODAY), 100)["value"] == 200       # recent average count instead


def test_a_count_of_only_one_share_class_is_refused():
    raw = apple()
    raw["facts"]["us-gaap"][facts.DILUTED] = {"units": {"shares": [row(after(ENDS[7]), ENDS[8], 5e9)]}}
    assert facts.show(facts.read(raw, TODAY), 100)["value"] == 500


def test_sales_that_leave_out_part_of_the_business_are_hidden():
    whole = [row(after(ENDS[0]), ENDS[4], 400e9, "10-K")]                # the full total was 400, the narrow tag says 350
    got = facts.show(facts.read(apple(Revenues=whole), TODAY), 100)
    assert "quarters" not in got and got["growth"] is None and got["margin"] is None and got["pe"]


def test_losses_have_no_price_to_earnings():
    sales = [100e9] * 8
    got = facts.show(facts.read(filing(**{SALES: filed_like_apple(sales), INCOME: filed_like_apple([-5e9] * 8)}), TODAY), 100)
    assert got["pe"] is None and got["loss"] is True and got["margin"] == -5


def test_old_or_empty_filings_show_nothing():
    assert facts.read(apple(), date(2028, 1, 1)) is None
    assert facts.read({"facts": {}}, TODAY) is None
    assert facts.show(None, 100) == {}


def service(tmp_path, status=200, contact="Test test@example.com"):
    calls = []

    def answer(request):
        calls.append((request.method, request.url.host, request.headers.get("APCA-API-KEY-ID")))
        path = request.url.path
        if status != 200:
            return httpx.Response(status)
        if path.endswith("company_tickers.json"):
            return httpx.Response(200, json={"0": dict(ticker="AAA", cik_str=1)})
        if "companyfacts" in path:
            return httpx.Response(200, json=recent())
        if "submissions" in path:
            return httpx.Response(200, json=dict(sicDescription="Electronic Computers"))
        return httpx.Response(404)

    s = Settings(key="k", secret="s", sec_contact=contact, data=tmp_path)
    return Alpaca(s, httpx.AsyncClient(transport=httpx.MockTransport(answer))), calls


def recent():
    """The same filing moved so that it is always recent, whatever day the tests run."""
    raw, move = apple(), date.today() - TODAY
    for part in raw["facts"].values():
        for tag in part.values():
            for rows in tag["units"].values():
                for r in rows:
                    for k in ("start", "end", "filed"):
                        if k in r:
                            r[k] = (date.fromisoformat(r[k]) + move).isoformat()
    return raw


def test_the_market_reads_facts_once_and_keeps_keys_from_the_sec(tmp_path):
    m, calls = service(tmp_path)

    async def go():
        first, note = await m.facts("AAA", 100)
        assert first["sector"] == "Electronic Computers" and first["value"] == 100 and note == ""
        before = len(calls)
        again, _ = await m.facts("AAA", 200)
        assert again["value"] == 200 and len(calls) == before           # new price, same filing
        assert await m.facts("ZZZ", 1) == ({}, "The SEC has no company reports for this ticker")
    asyncio.run(go())
    assert {c[0] for c in calls} == {"GET"} and all(c[2] is None for c in calls)


def test_a_failing_sec_never_breaks_the_stock_page(tmp_path):
    for m, _ in (service(tmp_path, 403), service(tmp_path, contact="")):
        got, note = asyncio.run(m.facts("AAA", 100))
        assert got == {} and note


def test_the_sample_market_still_has_facts(tmp_path):
    async def go():
        e = Engine(Settings(data=tmp_path))
        await e.load()
        d = await e.stock(e.table()[0]["symbol"])
        assert d["facts"]["bull"] and d["facts"]["analysts"] and d["note"] == ""
    asyncio.run(go())
