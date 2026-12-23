"""Search must cope with an investor's everyday words and with very long reports."""
from quorum import rag
from quorum.rag import Doc, HybridIndex, chunk

FILLER = "The Company maintains offices and warehouses in several regions and reviews its leases every year. "


def index(*texts):
    out = HybridIndex()
    out.build([Doc("TEST", "filing", f"Part {i}", t, "2026-01-01", str(i)) for i, t in enumerate(texts)])
    return out


def first(ix, question, mode="keyword"):
    found = ix.search(question, "TEST", 6, mode)
    return found[0]["url"] if found else None


def test_everyday_words_find_the_words_reports_use():
    ix = index(FILLER, "The board authorized a share repurchase program of $5 billion.", "Net sales increased 4%.",
               "We had approximately 40,000 employees at year end.")
    assert first(ix, "How much stock will they buy back?") == "1"
    assert first(ix, "Did revenue rise?") == "2"
    assert first(ix, "How many workers are there?") == "3"


def test_the_exact_word_still_beats_a_similar_one():
    ix = index("Net sales were strong this quarter.", "Net revenue were strong this quarter.")
    assert first(ix, "revenue") == "1"


def test_the_end_of_a_very_long_report_can_be_found():
    text = FILLER * 6000 + "Advisory fees were $1.2 billion."
    assert "Advisory fees" in chunk(Doc("TEST", "filing", "10-K", text, "2026-01-01"))[-1].text


def test_reading_another_company_does_not_index_the_first_again(monkeypatch):
    a = Doc("AAA", "news", "One", "Sales rose at the first company.", "2026-01-01")
    b = Doc("BBB", "news", "Two", "Sales fell at the second company.", "2026-01-01")
    old = HybridIndex()
    old.build([a])
    seen, real = [], old.vectors.fit
    monkeypatch.setattr(old.vectors, "fit", lambda texts: seen.extend(texts) or real(texts))
    new = HybridIndex(previous=old)
    new.build([a, b])
    fresh = HybridIndex()
    fresh.build([a, b])
    assert len(seen) == 1 and "second" in seen[0]
    assert new.search("sales", "AAA") == fresh.search("sales", "AAA")


def test_the_second_reader_reorders_only_the_best_twenty():
    ix = index(*[f"Sales note number {i}." for i in range(40)])
    asked = []

    class Reader:
        def rerank(self, query, texts):
            asked.append(len(texts))
            return list(range(len(texts)))            # likes the last one best
    ix.vectors.judge = Reader()
    plain = HybridIndex(previous=None)
    plain.build([Doc("TEST", "filing", f"Part {i}", f"Sales note number {i}.", "2026-01-01", str(i)) for i in range(40)])
    before = [h["url"] for h in plain.search("sales note", "TEST", 20)]
    assert [h["url"] for h in ix.search("sales note", "TEST", 20)] == before[::-1]
    assert asked == [rag.REREAD]


def test_an_excerpt_keeps_to_whole_paragraphs():
    one, two = ("Sales rose in every region this year. " * 18).strip(), ("The board met four times to review pay. " * 18).strip()
    parts = [c.text for c in chunk(Doc("TEST", "filing", "10-K", f"{one}\nGovernance\n{two}", "2026-01-01"))]
    assert parts == [one, f"Governance {two}"]


def test_no_words_are_lost_when_a_paragraph_is_very_long():
    text = " ".join(f"w{i}" for i in range(1000))
    found = {w for c in chunk(Doc("TEST", "filing", "10-K", text, "2026-01-01")) for w in c.text.split()}
    assert found == set(text.split())


def test_a_word_on_every_page_does_not_steer_the_search():
    about = "Fizzco sells drinks. "
    ix = HybridIndex()
    ix.build([Doc("FIZZ", "filing", f"Part {i}", about * 3 + t, "2026-01-01", str(i)) for i, t in enumerate(
        ("Fizzco Fizzco Fizzco Fizzco.", FILLER, "It has 900 employees.", FILLER + "Fizzco."))]
        + [Doc("OTHR", "news", f"Other {i}", FILLER, "2026-01-01", f"o{i}") for i in range(20)])
    assert ix.search("How many employees does Fizzco have?", "FIZZ", 6)[0]["url"] == "2"


def test_search_still_works_if_the_second_reader_cannot_load(monkeypatch):
    def broken():
        raise RuntimeError("no internet")
    monkeypatch.setattr(rag, "Rereader", broken)
    ix = HybridIndex("fastembed")
    ix.build([Doc("TEST", "news", "One", "Sales rose.", "2026-01-01")])
    assert ix.search("sales", "TEST")
