"""Tests the search on 50 questions with known answers. Run: python -m proof.search"""
import json
from pathlib import Path

from quorum.rag import Doc, HybridIndex

MODES = {"keyword": "Words only", "vector": "Meaning only", "hybrid": "Hybrid"}


def run(embeddings="local"):
    """{mode: {type: (found first, found in the top 3, questions)}} and the questions hybrid search missed."""
    data = json.loads(Path(__file__).with_name("search.json").read_text(encoding="utf-8"))
    # Every document gets the same date, so the small boost for new sources can't affect the result.
    docs = [Doc("TEST", d["kind"], d["title"], d["text"], "2026-01-01", d["id"]) for d in data["documents"]]
    index = HybridIndex(embeddings)
    index.build(docs)
    out, missed = {}, []
    for mode in MODES:
        for kind in ("exact", "meaning"):
            places = []
            for q in (q for q in data["questions"] if q["type"] == kind):
                got = [h["url"] for h in index.search(q["q"], "TEST", 6, mode)]
                places.append(got.index(q["answer"]) + 1 if q["answer"] in got else 99)
                if mode == "hybrid" and places[-1] > 3:
                    missed.append((q["q"], q["answer"], got[0] if got else None))
            out.setdefault(mode, {})[kind] = (sum(p == 1 for p in places), sum(p <= 3 for p in places), len(places))
    return out, missed


if __name__ == "__main__":
    import sys
    result, missed = run(*sys.argv[1:2])
    for mode, kinds in result.items():
        print(f"{MODES[mode]:14}", "  ".join(f"{k}: first {a}/{n}, top 3 {b}/{n}" for k, (a, b, n) in kinds.items()))
    print("Hybrid missed:", *missed, sep="\n  ")
