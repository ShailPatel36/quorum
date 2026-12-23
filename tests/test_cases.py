import asyncio
import json
import time

import httpx
import pytest

from quorum.cases import Point, problem
from quorum.config import Settings
from quorum.engine import Engine
from quorum.gemini import Gemini, ModelProblem

CLAIMS = {"C1": dict(claim="Sales rose 12%.", quote="revenue rose 12% from a year earlier"),
          "C2": dict(claim="One customer is large.", quote="One customer made up 34% of revenue")}


@pytest.mark.parametrize("text, uses, why", [
    ("Sales are growing at 12 percent.", ["C1"], ""),
    ("Growth of 12% leans on one customer at 34%.", ["C1", "C2"], ""),
    ("Sales are growing.", [], "no source"),
    ("Sales are growing.", ["C1", "C7"], "does not exist"),
    ("One customer is 34% of sales.", ["C1"], "number"),          # true, but not in the claim it cites
    ("Shares could reach $500.", ["C1"], "number"),
    ("  ", ["C1"], "empty"),
])
def test_points_are_checked_by_code(text, uses, why):
    got = problem(Point(text=text, uses=uses), CLAIMS)
    assert why in got and bool(got) == bool(why)


def reply(answer):
    return httpx.Response(200, json=dict(status="completed", usage=dict(total_input_tokens=100, total_output_tokens=10),
                                         steps=[dict(type="model_output", content=[dict(type="text", text=json.dumps(answer))])]))


def stand_in(calls, bear=None, quotes=True):
    """Plays Gemini for all three agents. `bear` can replace the bear's answer."""
    def answer(request):
        body = json.loads(request.content)
        shape = body["response_format"]["schema"]["properties"]
        if "searches" in shape:
            return reply(dict(searches=[dict(query="customer revenue", looking_for="bad")]))
        if "claims" in shape:
            s = next(s for s in json.loads(body["input"].split("JSON:\n", 1)[1]) if "customer made up" in s["text"])
            quote = s["text"].split(".")[0] if quotes else "words that are not there at all"
            return reply(dict(claims=[dict(claim=quote + ".", source=s["id"], quote=quote, leaning="bad")]))
        side = "bear" if "against buying" in body["system_instruction"] else "bull"
        calls.append((side, body))
        if side == "bear" and bear:
            return bear()
        return reply(dict(points=[dict(text=f"The {side} point.", uses=["C1", "C1"]), dict(text="Shares will hit $999.", uses=["C1"])]))
    return Gemini("very-secret", "gemini-helium", httpx.AsyncClient(transport=httpx.MockTransport(answer)), pause=0)


def engine(tmp_path, model, **more):
    e = Engine(Settings(data=tmp_path, **more), model=model)
    asyncio.run(e.load())
    return e, next(iter(e.rows))


def test_both_sides_argue_from_the_same_claims(tmp_path):
    calls = []
    e, symbol = engine(tmp_path, stand_in(calls))
    assert asyncio.run(e.research(symbol))["run"]["cases"] is None
    cases = asyncio.run(e.build_cases(symbol))["run"]["cases"]
    for side in ("bull", "bear"):
        assert [p["text"] for p in cases[side]["points"]] == [f"The {side} point."] and cases[side]["dropped"] == 1
        assert len(cases[side]["points"][0]["sources"]) == 1 and "customer" in cases[side]["points"][0]["sources"][0]["quote"]
    sent = {side: body["input"] for side, body in calls}
    assert sent["bull"] == sent["bear"] and "point." not in sent["bull"]        # neither sees the other's answer
    assert all(body["store"] is False and "very-secret" not in json.dumps(body) for _, body in calls)
    assert [r[0] for r in e.db.execute("SELECT agent FROM runs ORDER BY id")][0] == "research"
    assert {r for r in e.db.execute("SELECT agent, status FROM runs")} == {("research", "ok"), ("bull", "ok"), ("bear", "ok")}


def test_one_side_is_never_shown_alone_and_a_retry_keeps_it(tmp_path):
    calls, broken = [], [True]
    good = lambda: reply(dict(points=[dict(text="The bear point.", uses=["C1"])]))
    e, symbol = engine(tmp_path, stand_in(calls, bear=lambda: httpx.Response(400) if broken[0] else good()))
    asyncio.run(e.research(symbol))
    with pytest.raises(ModelProblem):
        asyncio.run(e.build_cases(symbol))
    assert e.cases.latest(symbol)["run"]["cases"] is None
    broken[0] = False
    assert asyncio.run(e.build_cases(symbol))["run"]["cases"]["bear"]["points"]
    assert [side for side, _ in calls].count("bull") == 1


def test_new_research_retires_the_old_cases(tmp_path):
    e, symbol = engine(tmp_path, stand_in([]))
    asyncio.run(e.research(symbol))
    assert asyncio.run(e.build_cases(symbol))["run"]["cases"]
    assert asyncio.run(e.research(symbol))["run"]["cases"] is None


def test_nothing_is_argued_without_checked_claims(tmp_path):
    calls = []
    e, symbol = engine(tmp_path, stand_in(calls, quotes=False))
    with pytest.raises(ModelProblem, match="checked claims"):
        asyncio.run(e.build_cases(symbol))
    asyncio.run(e.research(symbol))                 # every claim fails the checks
    with pytest.raises(ModelProblem, match="checked claims"):
        asyncio.run(e.build_cases(symbol))
    assert not calls


def test_an_empty_case_is_an_honest_answer(tmp_path):
    e, symbol = engine(tmp_path, stand_in([], bear=lambda: reply(dict(points=[]))))
    asyncio.run(e.research(symbol))
    assert asyncio.run(e.build_cases(symbol))["run"]["cases"]["bear"] == dict(points=[], dropped=0)


def test_each_agent_has_its_own_daily_limit(tmp_path):
    e, symbol = engine(tmp_path, stand_in([]), research_per_day=1)
    asyncio.run(e.research(symbol))
    asyncio.run(e.build_cases(symbol))
    e.db.execute("UPDATE runs SET record=json_set(record, '$.research', 99) WHERE agent!='research'")
    with pytest.raises(ModelProblem, match="bull agent has reached its limit of 1"):
        asyncio.run(e.build_cases(symbol))


def test_an_overloaded_gemini_fails_fast_with_a_clear_message():
    tries = []

    def busy(request):
        tries.append(1)
        return httpx.Response(503, headers={"retry-after": "60"})
    g = Gemini("k", "gemini-helium", httpx.AsyncClient(transport=httpx.MockTransport(busy)))
    started = time.monotonic()
    with pytest.raises(ModelProblem, match="overloaded"):
        asyncio.run(g.ask("", "", Point))
    assert len(tries) == 1 and time.monotonic() - started < 2       # it asked for longer than we would wait
