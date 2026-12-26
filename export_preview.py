"""Writes site/public/preview.json, a saved copy of the sample data for showing the site without its server."""
import asyncio
import json
import tempfile
import shutil
import argparse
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


async def pages(target):
    """Prepare a GitHub Pages checkout without copying local server data."""
    web = ROOT / "web"
    if not (target / "markets.html").exists():
        if not (target / "companies.json").exists():
            raise ValueError("Use the gh-pages checkout with the company explorer")
        shutil.copyfile(target / "index.html", target / "markets.html")
    with tempfile.TemporaryDirectory() as directory:
        sample = Path(directory) / "preview.json"
        await main(sample)
        data = json.loads(sample.read_text(encoding="utf8"))
    if not data["state"]["sample"] or data["state"]["chat"] or data["state"]["paper"]:
        raise ValueError("Only the sample workspace can be published")
    data["state"].update(public=True, accounts=False)
    (target / "preview.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf8")
    for filename in ("favicon.svg", "font-LICENSE.txt", "theme.css", "navigation.js", "manifest.webmanifest"):
        shutil.copyfile(web / filename, target / filename)
    for asset in (web / "assets").iterdir():
        if asset.suffix in {".js", ".css", ".woff2"}:
            shutil.copyfile(asset, target / "assets" / asset.name)
    html = (web / "index.html").read_text(encoding="utf8").replace("<html ", "<html data-pages ")
    (target / "index.html").write_text(html, encoding="utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--pages", type=Path, help="Existing GitHub Pages worktree")
    args = parser.parse_args()
    asyncio.run(pages(args.pages) if args.pages else main(ROOT / "site" / "public" / "preview.json"))
