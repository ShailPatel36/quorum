import asyncio
import os

import pytest

from quorum.market import Sample
from quorum.rag import HybridIndex
from quorum.vector_store import VectorStore


@pytest.mark.skipif(not os.getenv("TEST_VECTOR_URL"), reason="requires pgvector")
def test_vector_roundtrip():
    market = Sample()
    symbol = next(iter(market.names))
    docs, _ = asyncio.run(market.documents(symbol))
    local = HybridIndex()
    local.build(docs)
    store = VectorStore(os.environ["TEST_VECTOR_URL"], "local")
    index = HybridIndex(previous=local, store=store)
    index.build(docs)
    keys, _ = store.embed([c.title + ". " + c.text for c in index.chunks],
                          lambda _: pytest.fail("recomputed persisted embeddings"))
    assert keys == index.keys
    for mode in ("hybrid", "vector"):
        def results(source):
            return [r["id"] for r in source.search("how much debt", symbol, mode=mode)]
        assert results(index) == results(local)
