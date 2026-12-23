"""Hybrid search: BM25 keywords + dense vectors, joined by reciprocal rank fusion."""
import hashlib
import math
import re
from collections import Counter
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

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


def chunk(doc, size=170, overlap=35, most=300):
    words, out = doc.text.split(), []
    for n, start in enumerate(range(0, max(1, len(words)), size - overlap)):
        if n >= most or (start and start + overlap >= len(words)):
            break
        text = " ".join(words[start:start + size])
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

    def fit(self, texts):
        return np.stack([self.query(t) for t in texts])

    def query(self, text):
        ids = [self.at[w] for w in re.findall(r"[a-z]+(?:-[a-z]+)*", text.lower()) if w in self.at and w not in STOP]
        if not ids:
            return np.zeros(self.v.shape[1], np.float32)
        return unit((self.v[ids] * self.weight[ids, None]).sum(0)[None])[0].astype(np.float32)


def unit(m):
    n = np.linalg.norm(m, axis=1, keepdims=True)
    return m / np.where(n == 0, 1, n)


class FastembedVectors:
    """Neural embeddings that run on this computer. Downloads two small models once."""
    floor = .3

    def __init__(self):
        from fastembed import TextEmbedding
        from fastembed.rerank.cross_encoder import TextCrossEncoder
        self.model = TextEmbedding("BAAI/bge-small-en-v1.5")
        self.judge = TextCrossEncoder("Xenova/ms-marco-MiniLM-L-6-v2")

    def fit(self, texts):
        return unit(np.array(list(self.model.embed(texts)), np.float32))

    def query(self, text):
        return unit(np.array(list(self.model.query_embed(text)), np.float32))[0]


class HybridIndex:
    K1, B, RRF = 1.4, 0.7, 60

    def __init__(self, embeddings="local", previous=None):
        # The models take a moment to load, so a rebuilt index reuses them.
        self.vectors = previous.vectors if previous else FastembedVectors() if embeddings == "fastembed" else WordVectors()
        self.chunks, self.by_id = [], {}

    def build(self, docs):
        seen = {c.id: c for d in docs if d.text.strip() for c in chunk(d)}
        self.chunks, self.by_id = list(seen.values()), seen
        if not self.chunks:
            return
        texts = [f"{c.title}. {c.text}" for c in self.chunks]
        self.tf = [Counter(tokens(t)) for t in texts]
        self.lengths = np.array([sum(t.values()) for t in self.tf], float)
        df = Counter(w for t in self.tf for w in t)
        n = len(self.tf)
        self.idf = {w: math.log(1 + (n - c + .5) / (c + .5)) for w, c in df.items()}
        self.matrix = self.vectors.fit(texts)

    def _bm25(self, query, allowed):
        average, out = self.lengths.mean() or 1, []
        words = set(tokens(query))
        for i in allowed:
            score = 0.0
            for w in words:
                f = self.tf[i].get(w, 0)
                if f:
                    score += self.idf[w] * f * (self.K1 + 1) / (
                        f + self.K1 * (1 - self.B + self.B * self.lengths[i] / average))
            if score:
                out.append((score, i))
        return [i for _, i in sorted(out, key=lambda x: (-x[0], x[1]))]

    def _dense(self, query, allowed):
        scores = self.matrix @ self.vectors.query(query)
        return sorted((i for i in allowed if scores[i] > self.vectors.floor), key=lambda i: (-scores[i], i))

    def search(self, query, symbol=None, limit=6, mode="hybrid", before=None):
        """mode is hybrid, keyword or vector. Returns dicts with the rank each side gave.

        before (an ISO date) hides anything published on or after it, so a test on a past date cannot peek ahead.
        """
        allowed = [i for i, c in enumerate(self.chunks)
                   if symbol in (None, c.symbol) and (before is None or c.published[:10] < before[:10])]
        if not allowed or not query.strip():
            return []
        keyword = {i: r for r, i in enumerate(self._bm25(query, allowed)[:50], 1)}
        vector = {i: r for r, i in enumerate(self._dense(query, allowed)[:50], 1)}
        use = {"keyword": [keyword], "vector": [vector]}.get(mode, [keyword, vector])
        now, scored = datetime.now(timezone.utc), []
        for i in set().union(*use):
            score = sum(1 / (self.RRF + ranks[i]) for ranks in use if i in ranks)
            if mode == "hybrid":   # a gentle nudge toward fresh sources, at most 10%
                score *= 1 + .1 * math.exp(-age_days(self.chunks[i].published, now) / 30)
            scored.append((score, i))
        scored.sort(key=lambda x: (-x[0], x[1]))
        judge = getattr(self.vectors, "judge", None)
        if judge and mode == "hybrid":      # a second model rereads the best 20 and reorders them
            top = scored[:20]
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
