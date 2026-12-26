import tempfile
import asyncio
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx

from quorum.config import Settings
from quorum.engine import Engine
from quorum.market import Alpaca


class QuoteApiTests(unittest.IsolatedAsyncioTestCase):
    def make_engine(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        engine = Engine(Settings(data=Path(folder.name)))
        self.addCleanup(engine.db.close)
        return engine

    async def test_initial_quote_failure_retries_without_retraining(self):
        engine = self.make_engine()
        self.assertEqual(engine.table(), [])
        engine._load_history = AsyncMock()
        engine.refresh_quotes = AsyncMock(side_effect=[RuntimeError("feed unavailable"), None])
        with patch("quorum.engine.asyncio.sleep", side_effect=[None, asyncio.CancelledError]), \
                self.assertLogs("quorum", level="ERROR"), self.assertRaises(asyncio.CancelledError):
            await engine.run()
        engine._load_history.assert_awaited_once()
        self.assertEqual(engine.refresh_quotes.await_count, 2)
        self.assertEqual(engine.error, "")

    async def test_clock_failure_preserves_quotes_and_empty_batch_does_not_advance_check(self):
        engine = self.make_engine()
        engine.open = False
        stamp = datetime.now(timezone.utc).isoformat()
        engine.rows = {"AAPL": {}}
        engine.market.quotes = AsyncMock(side_effect=[{"AAPL": dict(at=stamp, price=210)}, {}])
        observed = []

        async def unavailable():
            observed.append(engine.open)
            raise RuntimeError("clock unavailable")

        engine.market.is_open = unavailable
        with self.assertLogs("quorum", level="WARNING"):
            await engine.refresh_quotes()
        self.assertEqual(observed, [False])
        self.assertIsNone(engine.open)
        self.assertEqual(engine.quotes["AAPL"]["price"], 210)
        engine.quoted = "prior check"
        with self.assertRaisesRegex(RuntimeError, "No trades"):
            await engine.refresh_quotes()
        self.assertEqual(engine.quoted, "prior check")

    async def test_configured_feed_and_provider_timestamp(self):
        for feed in ('iex', 'sip'):
            stamp = datetime.now(timezone.utc).isoformat()
            def respond(request):
                self.assertEqual(request.url.params['feed'], feed)
                self.assertEqual(request.headers['APCA-API-KEY-ID'], 'test-key')
                before = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
                return httpx.Response(200, json={'AAPL': {'latestTrade': {'p': 201.25, 't': stamp},
                                                         'prevDailyBar': {'c': 200, 't': before}},
                                                 'THIN': {'latestTrade': {'p': 50, 't': before},
                                                          'prevDailyBar': {'c': 100, 't': stamp}}})
            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
                market = Alpaca(Settings(key='test-key', secret='test-secret', quote_feed=feed), client)
                market.splits = AsyncMock(return_value=[])
                quotes = await market.quotes(['AAPL', 'THIN'])
                self.assertIsNone(quotes['THIN']['day'])
                self.assertEqual(quotes['AAPL']['at'], stamp)
                self.assertEqual(quotes['AAPL']['price'], 201.25)
                self.assertAlmostEqual(quotes['AAPL']['day'], .00625)

    async def test_table_identifies_stale_and_fallback_prices(self):
        with tempfile.TemporaryDirectory() as folder:
            engine = Engine(Settings(data=Path(folder)))
            try:
                await engine.load()
                engine.market.sample = False
                symbol = next(iter(engine.rows))
                stamp = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
                engine.quotes[symbol] = dict(price=123.45, at=stamp, day=.01)
                row = next(r for r in engine.table() if r['symbol'] == symbol)
                self.assertEqual(row['price_source'], 'alpaca')
                self.assertTrue(row['price_stale'])
                self.assertEqual(row['price_at'], stamp)
                engine.quotes[symbol]["at"] = (datetime.now(timezone.utc) - timedelta(days=8)).isoformat()
                expired = next(r for r in engine.table() if r['symbol'] == symbol)
                self.assertEqual(expired['price'], expired['base'])
                self.assertIsNone(expired['day'])
                del engine.quotes[symbol]
                row = next(r for r in engine.table() if r['symbol'] == symbol)
                self.assertEqual(row['price_source'], 'weekly_close')
                self.assertIsNone(row['price_at'])
                self.assertTrue(row['price_stale'])
            finally:
                engine.db.close()

    def test_invalid_feed_and_polling_interval(self):
        with self.assertRaises(ValueError):
            Settings(quote_feed='unknown')
        with self.assertRaises(ValueError):
            Settings(quote_refresh_seconds=0)
