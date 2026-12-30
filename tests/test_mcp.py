import asyncio
import pytest

pytest.importorskip("mcp")
from quorum import mcp_server as bridge


def test_read_only(monkeypatch):
    async def fake(path, **params):
        return {"stock": {"symbol": "ABC", "price": 42}, "state": {"sample": True}}
    monkeypatch.setattr(bridge, "read", fake)
    tools = asyncio.run(bridge.server.list_tools())
    assert {tool.name for tool in tools} == {"market_status", "stock_snapshot", "company_news", "search_sources"}
    assert asyncio.run(bridge.stock_snapshot("abc"))["sample"]
    with pytest.raises(ValueError):
        asyncio.run(bridge.stock_snapshot("xyz"))
