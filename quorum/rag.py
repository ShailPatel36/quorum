"""Hybrid search: BM25 keywords + dense vectors, joined by reciprocal rank fusion."""
import hashlib
import logging
import math
import re
from collections import Counter
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

log = logging.getLogger("quorum")
MODELS = Path(__file__).resolve().parent.parent / "data" / "models"

# Keeps tickers, 10-Q, $4.2B and 12.5% whole, so exact terms can match exactly.
TOKEN = re.compile(r"\$?\d[\d,]*(?:\.\d+)?(?:%|bn|[bmk])?(?![a-z0-9-])|[a-z0-9]+(?:-[a-z0-9]+)*", re.I)
STOP = set("a an and are as at be been by did do does for from had has have how i in into is it its "
           "of on or our that the their them they this to was we were what when which who why will with".split())


def stem(word):
    if word[0] in "$0123456789" or len(word) < 5 or "-" in word:
        return word
    for end, new in (("ies", "y"), ("ing", ""), ("ed", ""), ("es", ""), ("s", "")):
        if word.endswith(end) and len(word) - len(end) >= 4 and not word.endswith("ss"):
            return word[: -len(end)] + new
    return word


def tokens(text):
    return [stem(t) for t in (m.lower().replace(",", "") for m in TOKEN.findall(text)) if t not in STOP]


# People ask about "revenue" and "buying back stock"; reports say "net sales" and "repurchase".
ALIKE = """
sales sale revenue revenues
profit profits income earnings
buyback buybacks repurchase repurchased repurchases
employees employee employ employs workers people staff workforce headcount
rise rose increase increased increases grow grew growing growth higher
fall fell decrease decreased decreases decline declined drop dropped lower
spend spending expenditures capex investment
debt borrowings notes
tax taxes
lawsuit lawsuits litigation legal proceedings
outlook guidance expect expects forecast
"""
SIMILAR = .6            # what a similar word is worth next to the exact one
BUY_BACK = re.compile(r"\bb(?:uy|uys|uying|ought)(?: \w+){0,2} back\b", re.I)
COMMON = .4             # a word on more than this share of the pages is left out of the meaning search
REREAD = 20             # how many results the optional second reader looks at


def _alike():
    out = {}
    for line in ALIKE.strip().splitlines():
        group = {stem(w) for w in line.split()}
        for w in group:
            out.setdefault(w, set()).update(group)
    return out


ALIKE = _alike()


@dataclass
class Doc:
    symbol: str
    kind: str        # news, filing or transcript
    title: str
    text: str
    published: str   # ISO date or time
    url: str = ""


@dataclass
class Chunk:
    id: str
    symbol: str
    kind: str
    title: str
    text: str
    published: str
    url: str


def _pieces(text, size, overlap):
    """Whole paragraphs, joined up to `size` words. A heading starts a new piece with the text it introduces."""
    lines, out, now = [line.split() for line in text.split("\n") if line.strip()], [], []
    for n, words in enumerate(lines):
        after = lines[n + 1] if n + 1 < len(lines) else []
        heading = len(words) <= 12 and words[-1][-1] not in ".;,:" and len(after) >= 25
        if now and (len(now) + len(words) > size or heading and len(now) >= size // 3):
            out.append(now)
            now = []
        now = now + words
        while len(now) > size:                    # one very long paragraph: overlapping windows
            out.append(now[:size])
            now = now[size - overlap:]
    return [" ".join(p) for p in out + [now] if p]


def chunk(doc, size=170, overlap=35, most=3000):
    out = []
    for n, text in enumerate(_pieces(doc.text, size, overlap)[:most]):
        key = hashlib.sha256(f"{doc.symbol}|{doc.kind}|{doc.title}|{doc.url}|{n}|{text}".encode()).hexdigest()[:10]
        out.append(Chunk(key, doc.symbol, doc.kind, doc.title, text, doc.published, doc.url))
    return out


class WordVectors:
    """Meaning from 50,000 GloVe word vectors that ship with the app. No download, no key."""
    floor = .3

    def __init__(self):
        with np.load(Path(__file__).with_name("words.npz"), allow_pickle=False) as f:
            words, v = f["words"].tolist(), f["vectors"].astype(np.float32)
        v /= np.linalg.norm(v, axis=1, keepdims=True)
        # Words are stored from common to rare. Rare words say more, so they weigh more.
        often = 1 / (np.arange(len(words)) + 3) / 11
        self.weight = (.0004 / (.0004 + often)).astype(np.float32)
        self.v = v - (v[:3000] * often[:3000, None]).sum(0) / often[:3000].sum()
        self.at = {w: i for i, w in enumerate(words)}

    def fit(self, texts, size=45, step=30):
        """Several vectors for each text, one per short window, so one clear sentence isn't averaged away."""
        out = []
        for text in texts:
            words = text.split()
            out.append(np.stack([self.query(" ".join(words[i:i + size]))
                                 for i in range(0, max(1, len(words) - size + step), step)]))
        return out

    def query(self, text):
        ids = [self.at[w] for w in re.findall(r"[a-z]+(?:-[a-z]+)*", text.lower()) if w in self.at and w not in STOP]
        if not ids:
            return np.zeros(self.v.shape[1], np.float32)
        return unit((self.v[ids] * self.weight[ids, None]).sum(0)[None])[0].astype(np.float32)


def unit(m):
    n = np.linalg.norm(m, axis=1, keepdims=True)
    return m / np.where(n == 0, 1, n)


class Rereader(WordVectors):
    """Adds a small model that rereads the best results. Runs on this computer; downloads once, about 80 MB."""

    def __init__(self):
        from fastembed.rerank.cross_encoder import TextCrossEncoder
        super().__init__()
        self.judge = TextCrossEncoder("Xenova/ms-marco-MiniLM-L-6-v2", cache_dir=str(MODELS))


def _vectors(embeddings):
    if embeddings == "fastembed":
        try:
            return Rereader()
        except Exception as e:                     # not installed, or no internet for the first download
            log.warning("The second reader could not load, so search runs without it: %s", e)
    return WordVectors()


class HybridIndex:
    K1, B, RRF, MEANING = 1.4, 0.7, 60, .6         # MEANING: weight of the vectors next to the words

    def __init__(self, embeddings="local", previous=None, store=None):
        self.store = store
        # The models take a moment to load, so a rebuilt index reuses them.
        self.vectors = previous.vectors if previous else _vectors(embeddings)
        self.chunks, self.by_id = [], {}
        self.known = previous.known if previous else {}         # work already done, by chunk

    def build(self, docs):
        seen = {c.id: c for d in docs if d.text.strip() for c in chunk(d)}
        self.chunks, self.by_id = list(seen.values()), seen
        if not self.chunks:
            return
        texts = [f"{c.title}. {c.text}" for c in self.chunks]
        new = [i for i, c in enumerate(self.chunks) if c.id not in self.known]
        if self.store:
            new = list(range(len(texts)))
            self.keys, vectors = self.store.embed(texts, self.vectors.fit)
        else:
            vectors = self.vectors.fit([texts[i] for i in new]) if new else []
        known = {self.chunks[i].id: (Counter(tokens(texts[i])), v) for i, v in zip(new, vectors)}
        self.known = {c.id: known.get(c.id) or self.known[c.id] for c in self.chunks}
        self.tf = [self.known[c.id][0] for c in self.chunks]
        self.lengths = np.array([sum(t.values()) for t in self.tf], float)
        vectors = [self.known[c.id][1] for c in self.chunks]
        self.starts = np.cumsum([0] + [len(v) for v in vectors[:-1]])
        self.matrix = np.concatenate(vectors)

    def _bm25(self, query, allowed):
        average, out = self.lengths[allowed].mean() or 1, []
        words = {w: {w: 1.0, **{v: SIMILAR for v in ALIKE.get(w, ()) if v != w}}
                 for w in tokens(BUY_BACK.sub("buyback", query))}
        # Rarity is judged inside this company's own pages: its name is on all of them and says nothing.
        idf = {w: math.log(1 + (len(allowed) - c + .5) / (c + .5))
               for w, c in self._pages({w for g in words.values() for w in g}, allowed).items()}
        for i in allowed:
            score = 0.0
            for group in words.values():                # each asked word counts once, by its best match
                best = 0.0
                for w, worth in group.items():
                    f = self.tf[i].get(w, 0)
                    if f:
                        best = max(best, worth * idf[w] * f * (self.K1 + 1) / (
                            f + self.K1 * (1 - self.B + self.B * self.lengths[i] / average)))
                score += best
            if score:
                out.append((score, i))
        return [i for _, i in sorted(out, key=lambda x: (-x[0], x[1]))]

    def _pages(self, words, allowed):
        """{word: how many of the allowed chunks contain it}"""
        return {w: sum(w in self.tf[i] for i in allowed) for w in words}

    def _dense(self, query, allowed):
        said = {w: tokens(w) for w in query.split()}
        pages = self._pages({t for ts in said.values() for t in ts}, allowed)
        rare = [w for w, ts in said.items() if not ts or any(pages[t] <= COMMON * len(allowed) for t in ts)]
        # Each chunk is as close as its closest window.
        vector = self.vectors.query(" ".join(rare) or query)
        if self.store:
            matches = self.store.scores([self.keys[i] for i in allowed], vector)
            scores = {i: matches[self.keys[i]] for i in allowed}
        else:
            scores = np.maximum.reduceat(self.matrix @ vector, self.starts)
        return sorted((i for i in allowed if scores[i] > self.vectors.floor), key=lambda i: (-scores[i], i))

    def search(self, query, symbol=None, limit=6, mode="hybrid", before=None, *, kind=None,
               weight=None, trace=None):
        """mode is hybrid, keyword or vector. Returns dicts with the rank each side gave.

        before (an ISO date) hides anything published on or after it, so a test on a past date cannot peek ahead.
        """
        allowed = [i for i, c in enumerate(self.chunks)
                   if kind in (None, c.kind) and symbol in (None, c.symbol) and (before is None or c.published[:10] < before[:10])]
        if trace is not None:
            trace.update(chunks=len(allowed), keyword=0, vector=0, overlap=0, reranked=0)
        if not allowed or not query.strip():
            return []
        keyword = {} if mode == "vector" else {i: r for r, i in enumerate(self._bm25(query, allowed)[:50], 1)}
        vector = {} if mode == "keyword" else {i: r for r, i in enumerate(self._dense(query, allowed)[:50], 1)}
        if trace is not None:
            trace.update(keyword=len(keyword), vector=len(vector), overlap=len(keyword.keys() & vector.keys()))
        weight = self.MEANING if weight is None else weight
        use = {"keyword": [(keyword, 1)], "vector": [(vector, 1)]}.get(mode, [(keyword, 1), (vector, weight)])
        now, scored = datetime.now(timezone.utc), []
        for i in set().union(*(ranks for ranks, _ in use)):
            score = sum(worth / (self.RRF + ranks[i]) for ranks, worth in use if i in ranks)
            if mode == "hybrid":   # a gentle nudge toward fresh sources, at most 10%
                score *= 1 + .1 * math.exp(-age_days(self.chunks[i].published, now) / 30)
            scored.append((score, i))
        scored.sort(key=lambda x: (-x[0], x[1]))
        # Syndicated copies should not crowd unique evidence out of the reranker.
        if mode == "hybrid":
            unique = {}
            for score, i in scored:
                chunk = self.chunks[i]
                identity = (chunk.symbol, chunk.kind, " ".join(chunk.text.split()))
                unique.setdefault(identity, (score, i))
            if trace is not None:
                trace["duplicates"] = len(scored) - len(unique)
            scored = list(unique.values())
        judge = getattr(self.vectors, "judge", None)
        if judge and scored and mode == "hybrid":      # a second model rereads the best few and reorders them
            top = scored[:REREAD]
            if trace is not None:
                trace["reranked"] = len(top)
            marks = judge.rerank(query, [f"{self.chunks[i].title}. {self.chunks[i].text}" for _, i in top])
            scored = [pair for _, pair in sorted(zip(marks, top), key=lambda x: -x[0])]
        return [dict(asdict(self.chunks[i]), score=round(s, 5), keyword_rank=keyword.get(i),
                     vector_rank=vector.get(i)) for s, i in scored[:limit]]


def age_days(iso, now):
    try:
        then = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return 3650
    if then.tzinfo is None:
        then = then.replace(tzinfo=timezone.utc)
    return max(0, (now - then).total_seconds() / 86400)
