"""One Alpaca trade connection shared by local stock pages, plus chart history."""
import asyncio
import json
import math
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx
from fastapi import HTTPException, WebSocket, WebSocketDisconnect
from websockets.asyncio.client import connect

from .market import DATA

EASTERN = ZoneInfo("America/New_York")
RANGES = {"1D": ("5Min", 8), "5D": ("30Min", 15), "1M": ("1Day", 31),
          "6M": ("1Day", 183), "1Y": ("1Day", 366), "5Y": ("1Week", 1827)}


def candles(rows, span):
    clean = {}
    for row in rows:
        try:
            stamp = datetime.fromisoformat(row["t"].replace("Z", "+00:00"))
            values = [float(row[k]) for k in "ohlcv"]
            o, h, low, c, v = values
            if not all(map(math.isfinite, values)) or not 0 < low <= min(o, c) <= max(o, c) <= h or v < 0:
                continue
            clean[stamp] = [row["t"], *values]
        except (KeyError, ValueError, TypeError, AttributeError, OverflowError):
            continue
    times = sorted(clean)
    if span in ("1D", "5D"):
        dates = {t: t.astimezone(EASTERN).date() for t in times}
        recent = sorted(set(dates.values()))[-int(span[0]):]
        times = [t for t in times if dates[t] in recent]
    return [clean[t] for t in times]


class TradeHub:
    def __init__(self, settings):
        self.settings = settings
        self.clients = {}
        self.runner = None
        self.active = set()

    def publish(self, symbol, event):
        for queue in self.clients.get(symbol, ()):
            if queue.full():
                queue.get_nowait()
            queue.put_nowait(event)

    async def run(self):
        delay = 2
        while self.clients:
            try:
                async with connect("wss://stream.data.alpaca.markets/v2/" + self.settings.quote_feed,
                                   open_timeout=8, close_timeout=2) as ws:
                    await ws.send(json.dumps(dict(action="auth", key=self.settings.key, secret=self.settings.secret)))
                    subscribed = set()
                    authenticated = False
                    deadline = time.monotonic() + 10
                    while self.clients:
                        if authenticated:
                            wanted = set(self.clients)
                            for action, symbols in (("unsubscribe", subscribed - wanted), ("subscribe", wanted - subscribed)):
                                if symbols:
                                    await ws.send(json.dumps(dict(action=action, trades=sorted(symbols))))
                            subscribed = wanted
                        elif time.monotonic() > deadline:
                            raise TimeoutError()
                        try:
                            records = json.loads(await asyncio.wait_for(ws.recv(), 1))
                        except asyncio.TimeoutError:
                            continue
                        for msg in records:
                            if msg["T"] == "error":
                                raise RuntimeError("Feed unavailable")
                            if msg.get("msg") == "authenticated":
                                authenticated = True
                            if msg["T"] == "subscription":
                                self.active = set(msg.get("trades", []))
                                delay = 2
                                for symbol in self.active:
                                    self.publish(symbol, {"type": "connected"})
                            if msg["T"] == "t" and msg["S"] in self.clients and 0 < msg["p"] < math.inf:
                                self.publish(msg["S"], {"type": "trade", "price": msg["p"], "at": msg["t"]})
            except Exception:
                # No provider messages or credentials cross into the browser.
                self.active.clear()
                for symbol in self.clients:
                    self.publish(symbol, {"type": "polling"})
                await asyncio.sleep(delay)
                delay = min(60, delay * 2)

    async def serve(self, socket, symbol):
        queue = asyncio.Queue(maxsize=8)
        self.clients.setdefault(symbol, set()).add(queue)
        if not self.runner or self.runner.done():
            self.runner = asyncio.create_task(self.run())
        if symbol in self.active:
            queue.put_nowait({"type": "connected"})
        try:
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), 10)
                except asyncio.TimeoutError:
                    event = {"type": "heartbeat"}
                await socket.send_json(event)
                await asyncio.sleep(.12)
        except (WebSocketDisconnect, OSError):
            pass
        finally:
            self.clients[symbol].discard(queue)
            if not self.clients[symbol]:
                del self.clients[symbol]
            if not self.clients:
                self.runner.cancel()
                self.runner = None
                self.active.clear()


def mount_market(app, engine):
    hub = TradeHub(engine.s)
    cache = {}

    @app.websocket("/api/stream/{symbol}")
    async def stream(socket: WebSocket, symbol: str):
        origin = urlsplit(socket.headers.get("origin", ""))
        if (engine.s.public or engine.market.sample or socket.url.hostname not in engine.s.hosts
                or origin.scheme != ("https" if socket.url.scheme == "wss" else "http")
                or origin.netloc != socket.url.netloc or symbol not in engine.rows
                or (symbol not in hub.clients and len(hub.clients) >= 30)):
            return await socket.close(code=1008)
        await socket.accept()
        await hub.serve(socket, symbol)

    @app.get("/api/bars/{symbol}")
    async def bars(symbol: str, span: str = "1D"):
        if engine.market.sample or engine.s.public or symbol not in engine.rows:
            raise HTTPException(404, "Chart history unavailable for this ticker")
        if span not in RANGES:
            raise HTTPException(400, "Invalid chart range")
        key = symbol, span
        expires, saved = cache.get(key, (0, None))
        if expires > time.monotonic():
            return saved
        interval, days = RANGES[span]
        start = datetime.now(timezone.utc) - timedelta(days=days)
        params = dict(timeframe=interval, start=start.isoformat(), feed=engine.s.quote_feed,
                      adjustment="split", limit=10000, sort="asc")
        try:
            response = await asyncio.wait_for(engine.market._get(f"{DATA}/v2/stocks/{symbol}/bars", params), 20)
            result = dict(interval=interval, bars=candles(response.json().get("bars") or [], span))
        except (httpx.HTTPError, RuntimeError, ValueError, asyncio.TimeoutError):
            raise HTTPException(503, "Price history is unavailable. Try again shortly.") from None
        if len(cache) >= 120:
            cache.pop(next(iter(cache)))
        cache[key] = time.monotonic() + 45, result
        return result
