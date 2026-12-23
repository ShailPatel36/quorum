import asyncio
import json

import httpx
import pytest

from quorum.config import Settings
from quorum.engine import Engine
from quorum.gemini import Gemini, ModelProblem
from quorum.risk_agent import FACTOR, Decision, problem
from test_judge import POINTS, reply, stand_in as four_agents


def decision(**change):
    return Decision(**{**dict(size="half", reason="One customer at 34% is a big risk.", uses=["P2"]), **change})


@pytest.mark.parametrize("change, why", [
    ({}, ""),
    (dict(uses=[]), "no point"),
    (dict(uses=["P7"]), "does not exist"),
    (dict(reason=" "), "empty"),
    (dict(reason="It could fall 80%."), "number"),
])
def test_decisions_are_checked_by_code(change, why):
    got = problem(decision(**change), POINTS)
    assert why in got and bool(got) == bool(why)


def test_it_can_never_make_a_trade_bigger():
    assert set(FACTOR) == {"full", "half", "quarter", "stop"}
    assert max(FACTOR.values()) == 1 and min(FACTOR.values()) == 0


def with_risk(calls, risk=None, points=True):
    """The four agents from the judge's tests, plus a stand-in for the risk agent."""
    others = four_agents([], points=points)

    async def answer(request):
        body = json.loads(request.content)
        if "size" not in body["response_format"]["schema"]["properties"]:
            return await others.http.post("https://stand-in/", content=request.content)
        calls.append(body)
        return reply(risk or dict(size="half", reason="The bear point is a real risk.", uses=["P1", "P2"]))
    return Gemini("very-secret", "gemini-helium", httpx.AsyncClient(transport=httpx.MockTransport(answer)), pause=0)


def judged(tmp_path, model, **more):
    e = Engine(Settings(data=tmp_path, **more), model=model)

    async def go():
        await e.load()
        symbol = next(iter(e.rows))
        e.rows[symbol] = {h: dict(f, up=.6) for h, f in e.rows[symbol].items()}
        await e.research(symbol)
        await e.build_cases(symbol)
        await e.judge_cases(symbol)
        return symbol
    return e, asyncio.run(go())


def test_it_runs_once_and_is_sent_nothing_about_the_account(tmp_path):
    calls = []
    e, symbol = judged(tmp_path, with_risk(calls))
    assert e.agents(symbol)["run"]["risk"] is None
    got = asyncio.run(e.check_risk(symbol))["run"]["risk"]
    assert got["size"] == "half" and got["reason"]
    asyncio.run(e.check_risk(symbol))
    assert len(calls) == 1
    assert not any(w in calls[0]["input"].lower() for w in ("cash", "equity", "position", "holding"))


def test_a_bad_answer_means_no_trade(tmp_path):
    e, symbol = judged(tmp_path, with_risk([], dict(size="full", reason="It will gain 90%.", uses=["P1"])))
    got = asyncio.run(e.check_risk(symbol))["run"]["risk"]
    assert got["size"] == "stop" and "failed the checks" in got["note"]


def test_no_evidence_means_no_trade_and_no_question(tmp_path):
    calls = []
    e, symbol = judged(tmp_path, with_risk(calls, points=False))
    assert asyncio.run(e.check_risk(symbol))["run"]["risk"]["size"] == "stop" and not calls


def test_it_needs_a_verdict_first(tmp_path):
    e = Engine(Settings(data=tmp_path), model=with_risk([]))
    asyncio.run(e.load())
    with pytest.raises(ModelProblem, match="judge"):
        asyncio.run(e.check_risk(next(iter(e.rows))))
