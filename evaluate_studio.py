"""Small offline retrieval regression suite. One target passage per question."""
import asyncio
import math
import statistics
import time

from quorum.market import Sample
from quorum.rag import HybridIndex

CASES = [
    ("What was the gross margin?", "Gross margin"),
    ("How did sales change?", "year earlier"),
    ("What was management's guidance?", "outlook"),
    ("How concentrated is the customer base?", "One customer"),
    ("Could rising costs hurt results?", "raise our costs"),
    ("What are the long-term debt obligations?", "long-term debt"),
    ("How much liquidity is available in cash?", "held $"),
    ("When must borrowings be repaid?", "due before"),
    ("Did a competitor reduce prices?", "A competitor"),
    ("What could squeeze profits?", "thinner profits"),
]


async def main():
    market = Sample()
    symbol = next(iter(market.names))
    docs, _ = await market.documents(symbol)
    index = HybridIndex()
    index.build(docs)
    print(f"{symbol} | {len(index.chunks)} sample passages | {len(CASES)} questions")
    for mode in ("keyword", "vector", "hybrid"):
        ranks, elapsed = [], []
        for question, expected in CASES:
            assert sum(expected in c.text for c in index.chunks) == 1
            start = time.perf_counter()
            hits = index.search(question, symbol, limit=5, mode=mode)
            elapsed.append(1000 * (time.perf_counter() - start))
            rank = next((i for i, h in enumerate(hits, 1) if expected in h["text"]), 0)
            ranks.append(rank)
        mrr = statistics.mean(1/r if r else 0 for r in ranks)
        recall = statistics.mean(0 < r <= 3 for r in ranks)
        ndcg = statistics.mean(1/math.log2(1+r) if r else 0 for r in ranks)
        p95 = sorted(elapsed)[math.ceil(.95*len(elapsed))-1]
        print(f"{mode:8}  nDCG@5 {ndcg:.3f}  p95 {p95:.2f}ms  MRR@5 {mrr:.3f}   Recall@3 {recall:.1%}   median {statistics.median(elapsed):.2f} ms")


if __name__ == "__main__":
    asyncio.run(main())
