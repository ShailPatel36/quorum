"""What people read on the pages: company names, news summaries and coin prices."""
import asyncio

import httpx
import pytest
from fastapi.testclient import TestClient

from quorum.app import create
from quorum.config import Settings
from quorum.engine import Engine, brief
from quorum.market import NOT_COMPANIES, Alpaca, clean_name


@pytest.mark.parametrize("symbol, long, short", [
    ("AAPL", "Apple Inc. Common Stock", "Apple Inc."),
    ("NVDA", "NVIDIA Corporation Common Stock", "NVIDIA Corporation"),
    ("GOOGL", "Alphabet Inc. Class A Common Stock", "Alphabet Inc. Class A"),
    ("LLYVK", "Liberty Live Holdings, Inc. Series C Liberty Live Group Common Stock", "Liberty Live Holdings, Inc. Series C Liberty Live Group"),
    ("BABA", "Alibaba Group Holding Limited American Depositary Shares, each represents eight Ordinary Shares", "Alibaba Group Holding Limited"),
    ("SHEL", "Shell plc American Depositary Shares (Each represents two Ordinary shares)", "Shell plc"),
    ("NIO", "NIO Inc. American depositary shares, each representing one Class A ordinary share", "NIO Inc."),
    ("DHC", "Diversified Healthcare Trust Common Shares of Beneficial Interest", "Diversified Healthcare Trust"),
    ("CTO", "Community Healthcare Trust Incorporated Common Stock, $0.01 par value per share", "Community Healthcare Trust Incorporated"),
    ("UNH", "UNITEDHEALTH GROUP INCORPORATED (Delaware)", "Unitedhealth Group Incorporated"),
    ("BRK.B", "BERKSHIRE HATHAWAY Class B", "Berkshire Hathaway Class B"),
    ("CVS", "CVS HEALTH CORPORATION", "CVS Health Corporation"),
    ("TJX", "TJX Companies, Inc. (The)", "TJX Companies, Inc."),
    ("IBM", "International Business Machines Corporation", "International Business Machines Corporation"),
    ("VISA", "Common Stock", "Common Stock"),
    ("SHOP", "Shopify Inc. Class A subordinate voting shares", "Shopify Inc. Class A"),
    ("PUK", "Prudential Plc ADS (REP 2 ORD Shares)", "Prudential Plc"),
])
def test_names_lose_the_legal_words(symbol, long, short):
    assert clean_name(symbol, long) == short


def test_an_index_fund_is_not_a_company():
    assert NOT_COMPANIES.search("Invesco QQQ Trust, Series 1")
    assert not NOT_COMPANIES.search("Northern Trust Corporation Common Stock")


def test_a_summary_never_stops_inside_a_word():
    assert brief("Short text.", 40) == "Short text."
    cut = brief("The company plans to expand its warehouses next year.", 30)
    assert cut == "The company plans to expand…" and len(cut) <= 30


def coins(status=200):
    calls = []

    def answer(request):
        calls.append(request)
        return httpx.Response(status, json=dict(snapshots={
            "BTC/USD": dict(latestTrade=dict(p=47070.1, t="2026-12-23T23:33:02.0Z"), prevDailyBar=dict(c=47000.0)),
            "ETH/USD": dict(latestTrade=dict(p=1522.93, t="2026-12-23T23:28:38.2Z"), prevDailyBar=None)}))
    return Alpaca(Settings(key="PKx", secret="y"), httpx.AsyncClient(transport=httpx.MockTransport(answer))), calls


def test_coin_prices_are_real_and_kept_for_a_minute(tmp_path):
    market, calls = coins()
    e = Engine(Settings(data=tmp_path), market=market)

    async def twice():
        return await e.coins(), await e.coins()
    first, second = asyncio.run(twice())
    assert first == second and len(calls) == 1
    assert first["BTC"]["price"] == 47070.1 and first["BTC"]["day"] == pytest.approx(.00149, abs=1e-5)
    assert first["ETH"]["day"] is None and "SOL" not in first
    e.db.close()


def test_missing_coin_prices_are_an_error_not_a_guess(tmp_path):
    e = Engine(Settings(data=tmp_path), market=coins(404)[0])
    web = TestClient(create(e), base_url="http://localhost")
    assert web.get("/api/coins").status_code == 502
    e.db.close()


def test_the_sample_market_has_no_live_coins(tmp_path):
    e = Engine(Settings(data=tmp_path))
    assert asyncio.run(e.coins()) == {}
    e.db.close()
