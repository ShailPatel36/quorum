"""Writes site/public/preview.json, a saved copy of the sample data for showing the site without its server."""
import asyncio
import json
import tempfile
from pathlib import Path

from quorum.config import ROOT, Settings
from quorum.engine import Engine

TRIES = ["competition", "Item 1A", "how much debt do they owe", "is demand slowing"]


async def main(out):
    with tempfile.TemporaryDirectory() as folder:
        e = Engine(Settings(data=Path(folder)))
        await e.load()
        stocks = e.table()
        names = [s["symbol"] for s in stocks]
        search = {f"{n}|{q}|{m}": (await e.search(q, n, m))["results"]
                  for n in names[:15] for q in TRIES for m in ("hybrid", "keyword", "vector")}
        data = dict(search=search, state=e.state(), stocks=stocks, stock={n: await e.stock(n) for n in names},
                    news={n: await e.news(n) for n in names})
        e.db.close()
    out.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    asyncio.run(main(ROOT / "site" / "public" / "preview.json"))
