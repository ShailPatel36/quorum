"""The web server. It listens on this computer only, unless it runs as a public demo with no keys."""
import asyncio
import time
from typing import Literal
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, FileResponse, Response
from starlette.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import ROOT, from_env
from .engine import Engine
from .metrics import Metrics
from .backtest import mount_backtest
from .accounts import mount_accounts
from .streaming import mount_market
from .gemini import ModelProblem
from .trading import TradeProblem
from .brief import brief, Query, DocumentQuery, local_document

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
        try:
            yield
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            if getattr(engine, "quote_cache", None):
                await engine.quote_cache.client.aclose()

    app = FastAPI(lifespan=life, docs_url=None, redoc_url=None, openapi_url=None)
    mount_market(app, engine)
    app.add_middleware(GZipMiddleware, minimum_size=2048, compresslevel=1)

    accounts = engine.s.accounts and (not public or bool(engine.s.database_url))
    logins, writes = Rate(10), Rate(40)
    metrics = Metrics()
    counters = {"requests": 0, "errors": 0, "slow": 0}

    @app.middleware("http")
    async def guard(request: Request, call_next):
        # Refusing other host names stops a hostile web page from reading this app through your browser.
        if request.url.hostname not in here:
            return JSONResponse({"detail": "Open Quorum at http://localhost"}, 403)
        # Browsers name the page that sends a POST, so another site can't use up the model's free limit.
        origin = request.headers.get("origin")
        if request.method != "GET" and origin and urlsplit(origin).hostname not in here:
            return JSONResponse({"detail": "This request came from another site"}, 403)
        private = accounts and request.url.path.startswith("/api/account/")
        if private and request.method not in ("GET", "HEAD"):
            length=request.headers.get("content-length","0" if request.method=="DELETE" else "")
            if not length.isdigit() or int(length) > (2100000 if request.url.path=="/api/account/workspace" else 16384):
                return JSONResponse({"detail":"Check the request size."},413)
            if request.headers.get("x-quorum") != "journal" or (origin and urlsplit(origin).netloc != request.url.netloc):
                return JSONResponse({"detail": "Open the journal in Quorum."}, 403)
            limiter = logins if request.method == "POST" else writes
            if not limiter.ok(request.client.host if request.client else "",time.monotonic()):
                return JSONResponse({"detail": "Too many requests. Try again in a minute."}, 429)
        if public and not private and request.method not in ("GET", "HEAD"):
            return JSONResponse({"detail": "The public demo is for looking only"}, 403)
        if public and request.url.path.startswith("/api/") and not rate.ok(request.client.host if request.client else "", time.monotonic()):
            return JSONResponse({"detail": "Too many requests. Wait a minute"}, 429)
        started = time.monotonic()
        counters["requests"] += 1
        try:
            response = await call_next(request)
        except Exception:
            counters["errors"] += 1
            raise
        elapsed = time.monotonic()-started
        metrics.observe(elapsed)
        counters["slow"] += int(elapsed > 2)
        counters["errors"] += int(response.status_code >= 500)
        response.headers.update(SAFE)
        response.headers["Server-Timing"] = f"app;dur={elapsed*1000:.1f}"
        if private:
            if response.status_code == 422:
                # FastAPI validation details may echo submitted passwords or private notes.
                response = JSONResponse({"detail": "Check the length and format of the fields."},422,headers=SAFE)
            response.headers["Cache-Control"] = "private, no-store"
        return response

    def known(symbol):
        symbol = symbol.upper()
        if symbol not in engine.rows:
            raise HTTPException(404, "There is no forecast for that ticker")
        return symbol

    mount_backtest(app, engine, known)
    if accounts:
        mount_accounts(app,engine.s)

    if not public:
        @app.get("/metrics")
        async def scrape():
            return Response(metrics.render(engine, counters), media_type="text/plain; version=0.0.4")

    @app.get("/api/health")
    async def health():
        return dict(ready=bool(engine.rows), degraded=bool(engine.error), **counters)

    @app.get("/api/state")
    async def state():
        return {**engine.state(), "accounts": accounts}

    table_lock = asyncio.Lock()
    cached = None

    @app.get("/api/stocks")
    async def stocks():
        nonlocal cached
        async with table_lock:
            rows, quotes = getattr(engine, "_base_rows", None), engine.quotes
            if not cached or cached[0] is not rows or cached[1] is not quotes or time.monotonic() >= cached[2]:
                response = await asyncio.to_thread(JSONResponse, engine.table())
                cached = rows, quotes, time.monotonic() + 15, response.body
            return Response(cached[3], media_type="application/json")

    @app.get("/api/desk")
    async def desk(symbol: str = "", directory: bool = False):
        state = {**engine.state(), "accounts": accounts}
        if not state["forecast"]:
            return {"state": state}
        ticker = symbol.upper()
        if ticker not in engine.rows:
            ticker = "AAPL" if "AAPL" in engine.rows else next(iter(engine.rows))
        result = dict(state=state, stock=engine.table(ticker)[0])
        if directory:
            result["companies"] = [dict(symbol=s, name=engine.names[s]) for s in engine.rows]
        return JSONResponse(result)

    @app.get("/api/coins")
    async def coins():
        try:
            return await engine.coins()
        except (httpx.HTTPError, RuntimeError):
            raise HTTPException(502, "Coin prices could not be read just now")

    @app.get("/api/stock/{symbol}")
    async def stock(symbol: str, history_only: bool = False):
        if history_only:
            return engine.stock_history(known(symbol))
        return await engine.stock(known(symbol))

    @app.get("/api/news/{symbol}")
    async def news(symbol: str, headlines: bool = False):
        try:
            return await engine.news(known(symbol), headlines)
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

    @app.get("/api/brief")
    async def extracts(symbol: str, q: str, mode: Literal["hybrid", "keyword", "vector"] = "hybrid",
                       kind: Literal["all", "filing", "news"] = "all", limit: int = 5, weight: float = .6):
        if not 1 <= len(q.strip()) <= 300 or not 1 <= limit <= 10 or not .1 <= weight <= 2:
            raise HTTPException(400, "Check question length, passage count and vector weight")
        return await run_brief(Query(symbol=known(symbol), q=q.strip(), mode=mode,
                                     kind=kind, limit=limit, weight=weight), False)

    @app.post("/api/document")
    async def document(query: DocumentQuery):
        query.symbol = known(query.symbol)
        return await asyncio.to_thread(local_document, engine.index, query)

    @app.post("/api/brief")
    async def generate(query: Query):
        query.symbol = known(query.symbol)
        return await run_brief(query, True)

    async def run_brief(query, generate):
        try:
            return await brief(engine, query, generate)
        except (httpx.HTTPError, RuntimeError):
            raise HTTPException(502, "Could not retrieve company sources. Please retry.")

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

    studio = ROOT / "quorum" / "studio"

    @app.get("/")
    async def home():
        return FileResponse(studio / "index.html")

    app.mount("/studio", StaticFiles(directory=studio))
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
