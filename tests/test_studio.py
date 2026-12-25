import asyncio
import tempfile
import unittest
from pathlib import Path

import httpx

from quorum.app import create
from quorum.brief import Answer, Point, checked
from quorum.config import Settings
from quorum.engine import Engine
from quorum.gemini import ModelProblem
from quorum.rag import Doc, HybridIndex


class SearchTests(unittest.TestCase):
    def test_scope_and_fusion(self):
        index = HybridIndex()
        index.build([Doc(s, k, "Results", "Sales and revenue grew.", "2021-01-01")
                     for s in ("A", "B") for k in ("filing", "news")])
        trace = {}
        hits = index.search("revenue", "A", kind="filing", trace=trace, weight=1)
        self.assertEqual(trace["chunks"], 1)
        self.assertEqual(trace["overlap"], 1)
        self.assertEqual(hits[0]["symbol"], "A")
        self.assertAlmostEqual(hits[0]["score"], 2/61, places=5)
        self.assertFalse(index.search("revenue", "A", before="2021-01-01"))

    def test_incorrect_references_quotes_and_units(self):
        text = "Gross margin was 30%."
        good = Point(source=1, quote=text, claim=text)
        answer = Answer(points=[good.model_copy(update={key: value}) for key, value in
                                [('source', 2), ('quote', 'Revenue rose 30%.'), ('claim', 'Margin was 30 million.')]])
        self.assertEqual(list(checked(answer, [dict(text=text)])), [])


class FakeModel:
    model = "stub"
    broken = False

    def cost(self, *args):
        return 0

    async def ask(self, rules, text, shape):
        import json
        if self.broken:
            raise ModelProblem("Model unavailable.")
        quote = json.loads(text)["evidence"][0]["text"]
        return Answer(points=[Point(source=1, quote=quote, claim=quote)]), 10, 5


class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.model = FakeModel()
        self.engine = Engine(Settings(data=Path(folder.name)), model=self.model)
        self.addCleanup(self.engine.db.close)
        self.symbol = next(iter(self.engine.market.names))
        self.engine.rows[self.symbol] = {}
        self.params = dict(q="revenue and gross margin", symbol=self.symbol)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=create(self.engine)),
                                        base_url="http://localhost", trust_env=False)
        self.addAsyncCleanup(self.client.aclose)

    async def test_stock_cache_across_encodings(self):
        self.engine.rows[self.symbol] = {"6m": {"high": .2}}
        self.engine._base_rows = [dict(symbol=self.symbol, base=50, name="x" * 3000)]
        for encoding in ["gzip", "identity", "gzip"]:
            response = await self.client.get("/api/stocks", headers={"Accept-Encoding": encoding})
            self.assertEqual(response.headers.get("content-encoding", "identity"), encoding)
            self.assertEqual(response.json()[0]["price"], 50)
        self.engine._base_rows = [dict(symbol=self.symbol, base=80)]
        self.assertEqual((await self.client.get("/api/stocks")).json()[0]["price"], 80)

    async def test_concurrent_research_isolated_by_ticker(self):
        other = next(s for s in self.engine.market.names if s != self.symbol)
        original = self.engine.market.documents
        gate = asyncio.Event()
        calls = []

        async def documents(symbol):
            calls.append(symbol)
            if symbol == self.symbol:
                await gate.wait()
            return await original(symbol)

        self.engine.market.documents = documents
        pending = asyncio.gather(self.engine.read(self.symbol), self.engine.read(self.symbol))
        try:
            _, docs, _ = await asyncio.wait_for(self.engine.read(other), 3)
            self.assertTrue(docs and all(d.symbol == other for d in docs))
        finally:
            gate.set()
            first, second = await pending
        self.assertIs(first[0], second[0])
        self.assertEqual(calls.count(self.symbol), 1)

    async def test_modes(self):
        for mode in ("keyword", "hybrid", "vector"):
            params = dict(self.params, mode=mode, kind="filing", limit=2)
            response = await self.client.get("/api/brief", params=params)
            data = response.json()
            self.assertTrue(data["points"])
            self.assertLessEqual(len(data["hits"]), 2)
            for point in data["points"]:
                hit = data["hits"][point["source"]-1]
                self.assertIn(point["quote"], hit["text"])
                self.assertEqual(hit["kind"], "filing")

    async def test_generated_and_fallback(self):
        for broken in (False, True):
            self.model.broken = broken
            data = (await self.client.post("/api/brief", json=self.params)).json()
            self.assertEqual(data["generated"], not broken)
            self.assertTrue(data["points"])
            self.assertEqual("warning" in data, broken)

    async def test_document_isolation(self):
        payload = dict(self.params, title="Notes", text="Gross margin was 53%. " * 120)
        data = (await self.client.post("/api/document", json=payload)).json()
        self.assertGreater(data["trace"]["chunks"], 1)
        self.assertIn("53%", data["points"][0]["claim"])
        self.assertEqual(self.engine.index.chunks, [])
        self.assertFalse(self.engine.db.execute("SELECT * FROM runs").fetchall())

    async def test_invalid_requests(self):
        for change in [dict(q=" "),dict(limit=11),dict(weight=0),dict(kind="other"),dict(symbol="UNKNOWN")]:
            r = await self.client.get("/api/brief", params=self.params | change)
            self.assertIn(r.status_code, (400,404,422))
        denied = await self.client.post("/api/brief", json=self.params, headers={"origin":"https://other.invalid"})
        self.assertEqual(denied.status_code, 403)

    async def test_public(self):
        self.engine.s = Settings(public=True)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=create(self.engine)),
                                     base_url="http://localhost", trust_env=False) as public:
            self.assertEqual((await public.post("/api/document", json={})).status_code, 403)
            self.assertEqual((await public.get("/api/brief", params=self.params)).status_code, 200)
