"""The web server. It listens on this computer only, unless it runs as a public demo with no keys."""
import asyncio
import time
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import ROOT, from_env
from .engine import Engine
from .gemini import ModelProblem
from .trading import TradeProblem

PER_MINUTE = 120            # requests for data from one visitor, in the public demo
SAFE = {"Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-cache"}


class Rate:
    """Counts requests per visitor in one-minute blocks."""
    def __init__(self, limit, most=10_000):
        self.limit, self.most, self.seen, self.minute = limit, most, {}, None

    def ok(self, who, now):
        if int(now // 60) != self.minute:
            self.minute, self.seen = int(now // 60), {}
        if who not in self.seen and len(self.seen) >= self.most:
            return False
        self.seen[who] = self.seen.get(who, 0) + 1
        return self.seen[who] <= self.limit


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=300)
    symbol: str = Field("", max_length=10)       # the stock the last answer was about


def create(engine):
    here, public, rate = engine.s.hosts, engine.s.public, Rate(PER_MINUTE)

    @asynccontextmanager
    async def life(app):
        task = asyncio.create_task(engine.run())
        yield
        task.cancel()

    app = FastAPI(lifespan=life, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def guard(request: Request, call_next):
        # Refusing other host names stops a hostile web page from reading this app through your browser.
        if request.url.hostname not in here:
            return JSONResponse({"detail": "Open Quorum at http://localhost"}, 403)
        # Browsers name the page that sends a POST, so another site can't use up the model's free limit.
        origin = request.headers.get("origin")
        if request.method != "GET" and origin and urlsplit(origin).hostname not in here:
            return JSONResponse({"detail": "This request came from another site"}, 403)
        if public and request.method not in ("GET", "HEAD"):
            return JSONResponse({"detail": "The public demo is for looking only"}, 403)
        if public and request.url.path.startswith("/api/") and not rate.ok(request.client.host if request.client else "", time.monotonic()):
            return JSONResponse({"detail": "Too many requests. Wait a minute"}, 429)
        response = await call_next(request)
        response.headers.update(SAFE)
        return response

    def known(symbol):
        symbol = symbol.upper()
        if symbol not in engine.rows:
            raise HTTPException(404, "There is no forecast for that ticker")
        return symbol

    @app.get("/api/state")
    async def state():
        return engine.state()

    @app.get("/api/stocks")
    async def stocks():
        return engine.table()

    @app.get("/api/coins")
    async def coins():
        try:
            return await engine.coins()
        except (httpx.HTTPError, RuntimeError):
            raise HTTPException(502, "Coin prices could not be read just now")

    @app.get("/api/stock/{symbol}")
    async def stock(symbol: str):
        return await engine.stock(known(symbol))

    @app.get("/api/news/{symbol}")
    async def news(symbol: str):
        try:
            return await engine.news(known(symbol))
        except (httpx.HTTPError, RuntimeError):
            raise HTTPException(502, "The news service did not answer. Try again in a minute")

    @app.get("/api/search")
    async def search(q: str, symbol: str, mode: str = "hybrid"):
        if mode not in ("hybrid", "keyword", "vector") or not 1 <= len(q.strip()) <= 300:
            raise HTTPException(400, "Type a question of up to 300 characters")
        try:
            return await engine.search(q, known(symbol), mode)
        except (httpx.HTTPError, RuntimeError):
            raise HTTPException(502, "The news service did not answer. Try again in a minute")

    @app.get("/api/research/{symbol}")
    async def last_research(symbol: str):
        return engine.agents(known(symbol))

    async def agents(job):
        try:
            return await job
        except ModelProblem as e:
            raise HTTPException(503, str(e))
        except (httpx.HTTPError, RuntimeError):
            raise HTTPException(502, "The news service did not answer. Try again in a minute")

    @app.post("/api/research/{symbol}")
    async def research(symbol: str):
        return await agents(engine.research(known(symbol)))

    @app.post("/api/cases/{symbol}")
    async def cases(symbol: str):
        return await agents(engine.build_cases(known(symbol)))

    @app.post("/api/judge/{symbol}")
    async def judge(symbol: str):
        return await agents(engine.judge_cases(known(symbol)))

    @app.post("/api/risk/{symbol}")
    async def risk(symbol: str):
        return await agents(engine.check_risk(known(symbol)))

    @app.post("/api/ask")
    async def ask(q: Question):
        return await agents(engine.ask(q.question, q.symbol if q.symbol in engine.rows else ""))

    # Practice trading. Nothing is sent to Alpaca's paper account until someone presses the button for that plan.
    async def trading(job):
        try:
            return await job
        except (ModelProblem, TradeProblem) as e:
            raise HTTPException(409, str(e))
        except (httpx.HTTPError, RuntimeError):
            raise HTTPException(502, "Alpaca did not answer. Try again in a minute")

    @app.post("/api/plan/{symbol}")
    async def plan(symbol: str):
        return await trading(engine.plan(known(symbol)))

    @app.get("/api/paper")
    async def paper():
        return await trading(engine.desk.show())

    @app.post("/api/paper/send/{plan_id}")
    async def send(plan_id: int):
        return await trading(engine.desk.send(plan_id, engine.rows))

    @app.post("/api/paper/sell/{symbol}")
    async def sell(symbol: str):
        await trading(engine.desk.sell(symbol.upper()))
        return await trading(engine.desk.show())

    @app.post("/api/paper/stop")
    async def stop():
        await trading(engine.desk.stop())
        return await trading(engine.desk.show())

    @app.post("/api/paper/resume")
    async def resume():
        engine.desk.resume()
        return await trading(engine.desk.show())

    app.mount("/", StaticFiles(directory=ROOT / "web", html=True))
    return app


def main():
    import uvicorn
    settings = from_env()
    print(f"\n  Quorum is starting. Open http://localhost:{settings.port} in your browser.\n")
    # Only the keyless public demo may listen beyond this computer. Its container is reached through Caddy alone, so the
    # visitor's address that Caddy passes on can be trusted there.
    uvicorn.run(create(Engine(settings)), host="0.0.0.0" if settings.public else "127.0.0.1", port=settings.port,
                log_level="warning", proxy_headers=settings.public, forwarded_allow_ips="*" if settings.public else None)
