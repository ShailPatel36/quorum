import asyncio
import json

import httpx
import pytest

from quorum.config import Settings
from quorum.engine import Engine
from quorum.gemini import Gemini, ModelProblem
from quorum.judge import Lean, Verdict, move, problem

POINTS = {"P1": dict(side="bull", text="Sales rose 12%.", sources=[dict(quote="revenue rose 12%")]),
          "P2": dict(side="bear", text="One customer is large.", sources=[dict(quote="One customer made up 34% of revenue")])}
FLAT = dict(direction="none", strength="none")
UP = dict(direction="up", strength="clear")


def verdict(**change):
    return Verdict(**{**dict(one_month=FLAT, six_months=UP, reason="Growth of 12% outweighs one customer at 34%.", uses=["P1", "P2"]), **change})


@pytest.mark.parametrize("change, why", [
    ({}, ""),
    (dict(uses=["P1"]), "both sides"),
    (dict(uses=[]), "both sides"),
    (dict(uses=["P1", "P2", "P9"]), "does not exist"),
    (dict(reason="Shares could gain 50%."), "number"),
    (dict(reason=" "), "empty"),
    (dict(one_month=dict(direction="up", strength="none")), "disagree"),
    (dict(one_month=dict(direction="none", strength="strong")), "disagree"),
])
def test_verdicts_are_checked_by_code(change, why):
    got = problem(verdict(**change), POINTS)
    assert why in got and bool(got) == bool(why)


def test_it_cannot_lean_towards_a_side_with_no_case():
    only = {"P2": POINTS["P2"]}
    assert "no case" in problem(verdict(uses=["P2"], reason="Growth wins."), only)
    assert problem(verdict(uses=["P2"], reason="One customer is a risk.", six_months=dict(direction="down", strength="slight")), only) == ""


@pytest.mark.parametrize("odds", [0, .02, .05, .3, .5, .93, .95, .99, 1])
def test_the_odds_never_move_more_than_five_points(odds):
    for direction in ("up", "down", "none"):
        for strength in ("none", "slight", "clear", "strong"):
            after = move(odds, Lean(direction=direction, strength=strength))
            assert abs(after - odds) <= .05 + 1e-9 and 0 <= after <= 1
            assert after >= odds if direction == "up" else after <= odds if direction == "down" else after == odds
    assert move(.6, Lean(**UP)) == .63


def reply(answer):
    return httpx.Response(200, json=dict(status="completed", usage=dict(total_input_tokens=100, total_output_tokens=10),
                                         steps=[dict(type="model_output", content=[dict(type="text", text=json.dumps(answer))])]))


def stand_in(calls, judge=None, points=True):
    """Plays Gemini for all four agents. `judge` can replace the judge's answer."""
    def answer(request):
        body = json.loads(request.content)
        shape = body["response_format"]["schema"]["properties"]
        given = body["input"].split("JSON:\n", 1)[-1]
        if "searches" in shape:
            return reply(dict(searches=[dict(query="customer revenue", looking_for="bad")]))
        if "claims" in shape:
            s = next(s for s in json.loads(given) if "customer made up" in s["text"])
            quote = s["text"].split(".")[0]
            return reply(dict(claims=[dict(claim=quote + ".", source=s["id"], quote=quote, leaning="bad")]))
        if "points" in shape:
            side = "bear" if "against buying" in body["system_instruction"] else "bull"
            return reply(dict(points=[dict(text=f"The {side} point.", uses=["C1"])] if points else []))
        calls.append((body, json.loads(given)))
        return judge() if judge else reply(verdict(reason="The bull point is stronger.").model_dump())
    return Gemini("very-secret", "gemini-helium", httpx.AsyncClient(transport=httpx.MockTransport(answer)), pause=0)


def ready(tmp_path, model):
    e = Engine(Settings(data=tmp_path), model=model)

    async def go():
        await e.load()
        symbol = next(iter(e.rows))
        await e.research(symbol)
        await e.build_cases(symbol)
        return symbol
    return e, asyncio.run(go())


def test_the_judge_starts_from_the_model_and_changes_nothing_else(tmp_path):
    calls = []
    e, symbol = ready(tmp_path, stand_in(calls))
    row = e.rows[symbol]
    e.rows[symbol] = row = {h: dict(f, up=.6) for h, f in row.items()}
    table = e.table()
    got = asyncio.run(e.judge_cases(symbol))["run"]["verdict"]
    assert got["before"] == {"1m": .6, "6m": .6} and got["after"] == {"1m": .6, "6m": .63}
    assert {s["side"] for s in got["sources"]} == {"bull", "bear"}
    assert e.table() == table                                           # the forecast itself is untouched
    body, given = calls[0]
    assert given["odds_of_a_higher_price"] == {"one_month": "60%", "six_months": "60%"}
    assert body["store"] is False and "very-secret" not in json.dumps(body)
    asyncio.run(e.judge_cases(symbol))
    assert len(calls) == 1                                              # the same debate is never judged twice


@pytest.mark.parametrize("bad", [dict(uses=["P1"]), dict(reason="It will gain 50%.")])
def test_a_bad_verdict_leaves_the_odds_alone(tmp_path, bad):
    e, symbol = ready(tmp_path, stand_in([], judge=lambda: reply(verdict(**bad).model_dump())))
    got = asyncio.run(e.judge_cases(symbol))["run"]["verdict"]
    assert got["before"] == got["after"] and got["reason"] == "" and "failed the checks" in got["note"]
    assert e.judge.score(lambda *a: 1)["6m"]["saved"] == 0


def test_an_empty_debate_costs_nothing(tmp_path):
    calls = []
    e, symbol = ready(tmp_path, stand_in(calls, points=False))
    got = asyncio.run(e.judge_cases(symbol))["run"]["verdict"]
    assert got["before"] == got["after"] and "Neither side" in got["note"] and not calls


def test_old_verdicts_are_not_shown(tmp_path):
    e, symbol = ready(tmp_path, stand_in([]))
    asyncio.run(e.judge_cases(symbol))
    week = e.weeks[-1]
    e.weeks[-1] = "2099-01-01"                                          # a new forecast needs a new verdict
    assert e.agents(symbol)["run"]["verdict"] is None
    e.weeks[-1] = week
    assert e.agents(symbol)["run"]["verdict"]
    asyncio.run(e.research(symbol))
    assert e.agents(symbol)["run"]["verdict"] is None
    with pytest.raises(ModelProblem, match="both cases"):
        asyncio.run(e.judge_cases(symbol))


def test_the_score_counts_only_the_first_verdict_each_week(tmp_path):
    e, symbol = ready(tmp_path, stand_in([]))
    e.rows[symbol] = {h: dict(f, up=.6) for h, f in e.rows[symbol].items()}
    asyncio.run(e.judge_cases(symbol))
    e.db.execute("INSERT INTO runs(agent, symbol, status, record) SELECT agent, symbol, status, json_set(record, '$.after.6m', 0.99) "
                 "FROM runs WHERE agent='judge'")
    assert e.judge_score()["6m"] == dict(saved=1, due=0, gain_pct=None)  # too soon to know
    won, lost = e.judge.score(lambda *a: 1)["6m"], e.judge.score(lambda *a: 0)["6m"]
    assert won["due"] == 1 and won["gain_pct"] == pytest.approx((1 - .37 ** 2 / .4 ** 2) * 100, abs=.01) and lost["gain_pct"] < 0


def test_outcomes_wait_until_the_date_arrives(tmp_path):
    e, symbol = ready(tmp_path, stand_in([]))
    i = e.symbols.index(symbol)
    rose = int(e.closes[-1, i] > e.closes[-5, i])
    assert e.outcome(e.weeks[-5], symbol, "1m") == rose
    assert e.outcome(e.weeks[-4], symbol, "1m") is None and e.outcome("1999-01-01", symbol, "1m") is None
