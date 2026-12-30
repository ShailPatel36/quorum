"""Optional persistent embeddings for provider documents only."""
import hashlib
import json

import numpy as np
import psycopg


class VectorStore:
    def __init__(self, url, model):
        self.url = url
        self.model = "v1:" + model

    def connect(self):
        return psycopg.connect(self.url, connect_timeout=3, options="-c statement_timeout=10000")

    def embed(self, texts, fit):
        keys = [hashlib.sha256((self.model + text).encode()).hexdigest() for text in texts]
        with self.connect() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS quorum_vectors (
                digest text, part int, embedding vector NOT NULL, PRIMARY KEY(digest,part))""")
            rows = db.execute("""SELECT digest,embedding::text FROM quorum_vectors
                WHERE digest=ANY(%s) ORDER BY digest,part""", (keys,))
            found = {}
            for key, vector in rows:
                found.setdefault(key, []).append(json.loads(vector))
            missing = {k: t for k, t in zip(keys, texts) if k not in found}
            if missing:
                computed = fit(list(missing.values()))
                for key, matrix in zip(missing, computed):
                    found[key] = matrix.tolist()
                with db.cursor() as cursor:
                    cursor.executemany("""INSERT INTO quorum_vectors VALUES (%s,%s,%s::vector)
                        ON CONFLICT DO NOTHING""", ((k, i, json.dumps(v)) for k in missing
                                                    for i, v in enumerate(found[k])))
        return keys, [np.asarray(found[k], dtype=np.float32) for k in keys]

    def scores(self, keys, query):
        with self.connect() as db:
            return dict(db.execute("""SELECT digest, -min(embedding <#> %s::vector)
                FROM quorum_vectors WHERE digest=ANY(%s) GROUP BY digest""",
                (json.dumps(query.tolist()), keys)).fetchall())
