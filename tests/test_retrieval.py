from quorum.rag import Doc, HybridIndex


def test_duplicate_passages_and_mode_isolation(monkeypatch):
    index = HybridIndex()
    index.build([Doc("A", "news", f"Report {n}", text, "2026-01-01") for n, text in enumerate([
        "Revenue rose 12 percent.", "Revenue rose 12 percent.", "Revenue fell 12 percent."])])
    trace = {}
    results = index.search("revenue", "A", trace=trace)
    assert len(results) == 2
    assert trace["duplicates"] == 1
    monkeypatch.setattr(index, "_dense", None)
    assert index.search("revenue", "A", mode="keyword")
