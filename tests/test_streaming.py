import asyncio
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI

from quorum.streaming import TradeHub, candles, mount_market


class MarketStreamTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.settings = SimpleNamespace(quote_feed="iex", key="test", secret="test", public=False,
                                        hosts=("localhost",))
        self.bar = dict(t="2026-02-13T15:00:00Z", o=10, h=13, l=9, c=11, v=135)

    def test_latest_eastern_session_and_invalid_bars(self):
        late = dict(self.bar, t="2026-02-14T00:00:00Z")
        previous = dict(self.bar, t="2026-02-12T15:00:00Z")
        result = candles([late, previous, self.bar, dict(late, l=20), {}], "1D")
        self.assertEqual([row[0] for row in result], [self.bar["t"], late["t"]])
        self.assertEqual(len(candles([previous, self.bar], "5D")), 2)

    async def test_range_validation_feed_and_cache(self):
        get = AsyncMock(return_value=httpx.Response(200, json={"bars": [self.bar]}))
        market = SimpleNamespace(sample=False, _get=get)
        app = FastAPI()
        mount_market(app, SimpleNamespace(market=market, s=self.settings, rows={"AAPL": {}}))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as api:
            self.assertEqual((await api.get("/api/bars/AAPL?span=no")).status_code, 400)
            self.assertEqual((await api.get("/api/bars/NO")).status_code, 404)
            for _ in range(2):
                result = (await api.get("/api/bars/AAPL")).json()
                self.assertEqual(result["bars"][0][4], 11)
                self.assertEqual(result["interval"], "5Min")
            get.assert_awaited_once()
            self.assertEqual(get.await_args.args[1]["feed"], "iex")

    async def test_one_subscription_for_two_clients_and_filtered_trade(self):
        hub = TradeHub(self.settings)
        first, second = asyncio.Queue(), asyncio.Queue()
        hub.clients["AAPL"] = {first, second}
        frames = asyncio.Queue()
        frames.put_nowait('[{"T":"success","msg":"authenticated"}]')
        frames.put_nowait('[{"T":"subscription","trades":["AAPL"]},{"T":"t","S":"AAPL","p":11,"t":"2026-02-13T15:00:00Z","extra":123}]')
        socket = AsyncMock()
        socket.recv.side_effect = frames.get
        with patch("quorum.streaming.connect") as connect:
            connect.return_value.__aenter__.return_value = socket
            task = asyncio.create_task(hub.run())
            try:
                for queue in (first, second):
                    self.assertEqual(await asyncio.wait_for(queue.get(), 2), {"type": "connected"})
                    self.assertEqual(await asyncio.wait_for(queue.get(), 2),
                                     {"type": "trade", "price": 11, "at": self.bar["t"]})
                connect.assert_called_once()
                self.assertEqual(json.loads(socket.send.await_args.args[0]), {"action": "subscribe", "trades": ["AAPL"]})
            finally:
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task
