import inspect
import json

import pytest

import export_public as e
from test_facts import TODAY, apple, filed_like_apple, filing

ABOUT = {"sic": "3571", "exchanges": ["Nasdaq"], "filings": {"recent": {
    "form": ["4", "8-K", "10-Q", "10-Q", "10-Q", "10-K"], "filingDate": ["2026-12-0%d" % d for d in range(1, 7)],
    "accessionNumber": ["0000000001-26-00000%d" % d for d in range(1, 7)], "primaryDocument": ["a.htm"] * 6}}}


def test_a_company_is_shown_with_filed_figures_and_links_to_its_reports():
    got = e.company("AAA-B", "TEST WIDGETS CORP /NEW", 1, apple(), ABOUT, TODAY)
    assert (got["symbol"], got["name"], got["chart"], got["group"]) == ("AAA.B", "Test Widgets Corp", "NASDAQ:AAA.B", "Technology")
    assert (got["sales"], got["growth"], got["margin"], got["profit"]) == (398, 20, 25, 99.5)
    assert [r[0] for r in got["reports"]] == ["8-K", "10-Q", "10-Q", "10-K"]
    assert got["reports"][0][2] == "https://www.sec.gov/Archives/edgar/data/1/000000000126000002/a.htm"


def test_nothing_on_the_site_depends_on_a_price():
    got = e.company("AAA", "A", 1, apple(), ABOUT, TODAY)
    assert not {"price", "value", "pe", "day", "low", "high"} & set(got)
    assert "from_env().key" not in inspect.getsource(e) and "finnhub_key" not in inspect.getsource(e)


def test_a_company_without_a_full_year_of_sales_is_left_out():
    assert e.company("AAA", "A", 1, filing(), ABOUT, TODAY) is None


def test_figures_under_two_sec_numbers_are_joined():
    whole = apple()
    rows = {t: b["units"]["USD"] for t, b in whole["facts"]["us-gaap"].items()}
    old = filing(**{t: [r for r in v if r["end"] < "2026-01-01"] for t, v in rows.items()})
    new = filing(**{t: [r for r in v if r["end"] >= "2026-01-01"] for t, v in rows.items()})
    assert e.company("AAA", "A", 1, new, ABOUT, TODAY) is None
    assert e.company("AAA", "A", 1, e.joined(new, old), ABOUT, TODAY)["sales"] == 398


def test_partial_sales_figures_are_left_out():
    bank = {**ABOUT, "sic": "6021"}                 # a bank's customer contracts are only its fees
    assert e.company("AAA", "A", 1, apple(), bank, TODAY) is None
    sales = [100e9, 80e9, 80e9, 90e9, 110e9, 90e9, 90e9, 108e9]
    too_rich = apple(NetIncomeLoss=filed_like_apple([s * 1.5 for s in sales]))
    assert e.company("AAA", "A", 1, too_rich, ABOUT, TODAY) is None


@pytest.mark.parametrize("symbol, title, name", [("PNR", "PENTAIR plc", "Pentair Plc"), ("VMC", "Vulcan Materials CO", "Vulcan Materials Co"),
                                                 ("PG", "PROCTER & GAMBLE Co", "Procter & Gamble Co"), ("BAC", "BANK OF AMERICA CORP /DE/", "Bank of America Corp"),
                                                 ("T", "AT&T INC.", "AT&T Inc."), ("ABBV", "AbbVie Inc.", "AbbVie Inc.")])
def test_company_names_read_normally(symbol, title, name):
    assert e.name_of(symbol, title) == name


def test_saved_files_hold_no_keys_or_contact():
    from quorum.config import from_env
    s, files = from_env(), list(e.OUT.rglob("*.json"))
    assert files
    for path in files:
        text = path.read_text(encoding="utf-8")
        json.loads(text)
        assert not any(k and k in text for k in (s.key, s.secret, s.finnhub_key, s.gemini_key, s.sec_contact))
