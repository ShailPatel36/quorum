"""Compares one agent with several, on invented companies. It uses your Gemini key. Run: python -m proof.agents 6

Both start from the same checked claims. Several: bull, bear, then judge. One: a single question that does it all. The
sample news is written as good or bad on purpose, so we know which way a fair reading should lean. This can't show whether
either one beats the market: only new forecasts can, and Track record keeps that score.
"""
import asyncio
import dataclasses
import json
import sys
import tempfile
import time
from pathlib import Path

from quorum.config import from_env
from quorum.engine import Engine
from quorum.gemini import ModelProblem
from quorum.judge import RULES, Verdict
from quorum.research import numbers, unlabelled

ONE = RULES.replace("You judge a debate about one stock.", "You weigh the evidence about one stock, for and against.").replace(
    "from each side that has any", "good and bad").replace("points", "claims")


GAP = 5         # seconds between questions, to stay under the free limit for each minute


def pace(models):
    """Makes all the companies share one queue for Gemini."""
    lock, last = asyncio.Lock(), [0.0]

    def slow(model, ask):
        async def wait(*a):
            async with lock:
                await asyncio.sleep(max(0, last[0] + GAP - time.monotonic()))
                last[0] = time.monotonic()
            started = time.monotonic()
            try:
                return await ask(*a)
            finally:
                model.busy += time.monotonic() - started        # leaves out time in the queue
        return wait
    for model in models:
        model.busy, model.ask = 0.0, slow(model, model.ask)


async def company(engine, symbol, gate):
    out = dict(symbol=symbol, good=None, several=None, one=None, problem="")
    async with gate:
        try:
            await engine.research(symbol)
            _, docs, _ = await engine.read(symbol)
            out["good"] = any("climbing" in d.title for d in docs)
            claims = {f"C{i}": c for i, c in enumerate(engine.agents(symbol)["run"]["claims"], 1)}
            out["claims"] = len(claims)
            model = engine.researcher.model
            before = model.busy
            await engine.build_cases(symbol)
            await engine.judge_cases(symbol)
            took = model.busy - before
            read, written, cost = engine.db.execute("SELECT SUM(tokens_read), SUM(tokens_written), SUM(cost) FROM runs WHERE agent IN ('bull','bear','judge')").fetchone()
            v = json.loads(engine.db.execute("SELECT record FROM runs WHERE agent='judge'").fetchone()[0])
            lean = (v["answer"] or {}).get("six_months", {}).get("direction")
            out["several"] = dict(lean=lean, passed=not v["error"], why=v["error"], said=(v["answer"] or {}).get("reason"), uses=(v["answer"] or {}).get("uses"), points={k: p["text"] for k, p in v["points"].items()},
                                  odds=v["before"], tokens=read + written, cost=cost, seconds=round(took, 1))
            given = dict(odds_of_a_higher_price=dict(one_month=f"{v['before']['1m']:.0%}", six_months=f"{v['before']['6m']:.0%}"),
                         claims=[dict(id=i, claim=c["claim"], quote=c["quote"]) for i, c in claims.items()])
            before = model.busy
            a, read, written = await engine.researcher.model.ask(ONE, f"Company: {engine.names[symbol]}\nAs JSON:\n" + json.dumps(given, ensure_ascii=False), Verdict)
            backing = " ; ".join(f"{claims[u]['claim']} ; {claims[u]['quote']}" for u in a.uses if u in claims)
            why = "" if a.uses and all(u in claims for u in a.uses) else "It cited nothing, or a claim that does not exist"
            why = why or ("" if numbers(unlabelled(a.reason, claims)) <= numbers(backing) else "It used a number that is not in the claims it cites")
            out["one"] = dict(lean=a.six_months.direction, passed=not why, why=why, tokens=read + written,
                              cost=engine.researcher.model.cost(read, written), seconds=round(model.busy - before, 1))
        except ModelProblem as e:
            out["problem"] = str(e)
    return out


async def main(count):
    settings = dataclasses.replace(from_env(), key="", secret="")          # always the invented companies
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        engines = []
        for i in range(count):
            (Path(folder) / str(i)).mkdir()
            engines.append(Engine(dataclasses.replace(settings, data=Path(folder) / str(i))))
        await asyncio.gather(*[e.load() for e in engines])
        symbols, gate = sorted(engines[0].rows)[::max(1, len(engines[0].rows) // count)][:count], asyncio.Semaphore(3)
        pace([e.researcher.model for e in engines])
        rows = await asyncio.gather(*[company(e, s, gate) for e, s in zip(engines, symbols)])
        for e in engines:
            e.db.close()
    print(json.dumps(rows, indent=1))
    done = [r for r in rows if r["one"] and r["several"]]
    for kind in ("several", "one"):
        got = [(r["good"], r[kind]) for r in done]
        right = sum(g["lean"] == ("up" if good else "down") for good, g in got)
        print(f"{kind:8} passed checks {sum(g['passed'] for _, g in got)}/{len(got)}, leaned the expected way {right}/{len(got)}, "
              f"no lean {sum(g['lean'] == 'none' for _, g in got)}, tokens {sum(g['tokens'] for _, g in got) // max(1, len(got))}, "
              f"seconds {sum(g['seconds'] for _, g in got) / max(1, len(got)):.1f}, paid-tier cost ${sum(g['cost'] or 0 for _, g in got) / max(1, len(got)):.4f} each")


if __name__ == "__main__":
    asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 6))
