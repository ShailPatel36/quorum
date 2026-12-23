"""Tests the search on real filings, which it downloads. Needs the keys and SEC_CONTACT in .env. Run: python -m proof.filings blind"""
import asyncio
import json
import re
import sys
from pathlib import Path

from quorum.config import from_env
from quorum.market import Alpaca
from quorum.rag import HybridIndex


async def run(group, embeddings):
    questions = json.loads(Path(__file__).with_name("filings.json").read_text(encoding="utf-8"))[group]
    market, index, places = Alpaca(from_env()), HybridIndex(embeddings), []
    for symbol, asked in questions.items():
        docs, _ = await market.documents(symbol)
        index.build(docs)
        for question, answer in asked:
            found = [" ".join(h["text"].split()) for h in index.search(question, symbol, 20)]
            place = next((n for n, text in enumerate(found, 1) if re.search(answer, text, re.I | re.S)), 99)
            places.append(place)
            print(f"{symbol:5} {place:3}  {question}")
    print(f"{embeddings}: first {sum(p == 1 for p in places)}, top 3 {sum(p <= 3 for p in places)}, "
          f"top 6 {sum(p <= 6 for p in places)} of {len(places)}")


if __name__ == "__main__":
    asyncio.run(run((sys.argv[1:2] or ["blind"])[0], (sys.argv[2:3] or [from_env().embeddings])[0]))
