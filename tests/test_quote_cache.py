import asyncio
import os
import uuid
import pytest

pytest.importorskip("redis")
from quorum.quote_cache import QuoteCache


def test_cache_fallback(monkeypatch):
    from redis.exceptions import ConnectionError
    cache = QuoteCache("redis://localhost", "sample", 10)

    async def offline(*args):
        raise ConnectionError()

    monkeypatch.setattr(cache.client, "get", offline)
    assert asyncio.run(cache.fetch(["A"], lambda _: asyncio.sleep(0, result={"A": 42}))) == {"A": 42}
    assert cache.failures == 1


@pytest.mark.skipif(not os.getenv("TEST_REDIS_URL"), reason="requires disposable Redis")
def test_shared_snapshot():
    async def run():
        cache = QuoteCache(os.environ["TEST_REDIS_URL"], uuid.uuid4().hex, 15)
        calls = []

        async def load(symbols):
            calls.append(1)
            return {"A": {"price": 42}}

        async with cache.client.pubsub() as sub:
            await sub.subscribe(cache.prefix + ":updates")
            await sub.get_message(timeout=3)
            results = await asyncio.gather(*(cache.fetch(["A"], load) for _ in range(3)))
            assert results[0] == results[2] and len(calls) == 1
            assert (await sub.get_message(timeout=3))["data"] == cache.key(["A"])
        await cache.client.aclose()
    asyncio.run(run())
