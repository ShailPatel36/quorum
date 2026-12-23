import asyncio
import json
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from quorum.app import create
from quorum.config import Settings
from quorum.engine import Engine
from quorum.gemini import Gemini, ModelProblem
from quorum.research import BAD_NEWS, Claim, numbers, problem, subject

SOURCE = {"S1": dict(title="10-Q, Cash", kind="filing", published="2026-11-01", url="",
                     text="The company owed $4.2B in long-term debt. One customer made up 34% of its revenue.")}


def claim(**change):
    return Claim(**{**dict(claim="It owes $4.2 billion.", source="S1", quote="owed $4.2B in long-term debt", leaning="bad"), **change})


@pytest.mark.parametrize("change, why", [
    ({}, ""),
    (dict(claim="One customer is 34 percent of sales.", quote="One customer made up  34% of its revenue."), ""),
    (dict(source="S9"), "never retrieved"),
    (dict(quote="owed $9.9B in long-term debt"), "quote"),
    (dict(quote="debt"), "quote"),
    (dict(claim="It owes $4.2 million."), "number"),
    (dict(claim="It owes $4.2 billion, up 12%."), "number"),
    (dict(claim=" "), "empty"),
])
def test_claims_are_checked_by_code(change, why):
    got = problem(claim(**change), SOURCE)
    assert why in got and bool(got) == bool(why)


def test_numbers_keep_their_units():
    assert numbers("$1,200.50 and 5% of 3bn") == {(1200.5, ""), (5, "%"), (3, "b")}


def test_searches_leave_out_the_company_itself():
    assert subject("Ashgrove Cloud ZASCG debt", "Ashgrove Cloud", "ZASCG") == "debt"
    assert subject("Ashgrove's cloud demand", "Ashgrove Cloud", "ZASCG") == "cloud demand"
    assert subject("Ford F fleet orders", "Ford Motor Company", "F") == "fleet orders"


def reply(answer, status="completed"):
    return httpx.Response(200, json=dict(status=status, usage=dict(total_input_tokens=1000, total_output_tokens=100, total_thought_tokens=100),
                                         steps=[dict(type="thought"), dict(type="model_output", content=[dict(type="text", text=json.dumps(answer))])]))


def stand_in(calls, searches=None, read=None):
    """Plays the part of Gemini. `read` turns the sources it was sent into claims."""
    def answer(request):
        body = json.loads(request.content)
        calls.append((request, body))
        if "searches" in body["response_format"]["schema"]["properties"]:
            return reply(dict(searches=searches if searches is not None else [dict(query="customer revenue", looking_for="neutral"), dict(query="rival prices", looking_for="bad")]))
        sources = json.loads(body["input"].split("JSON:\n", 1)[1])
        return reply(dict(claims=(read or honest)(sources)))
    return Gemini("very-secret", "gemini-helium", httpx.AsyncClient(transport=httpx.MockTransport(answer)), pause=0)


def honest(sources):
    s = next(s for s in sources if "customer made up" in s["text"])
    good = dict(claim="It leans on one large customer.", source=s["id"], quote="Losing that customer, or a cut in its spending, would hurt our results", leaning="bad")
    return [good, good, dict(good, claim="Sales will triple.", quote="Sales will triple next year"), dict(good, claim="It owes $999B.")]


def engine(tmp_path, model, **more):
    e = Engine(Settings(data=tmp_path, **more), model=model)
    asyncio.run(e.load())
    return e, next(iter(e.rows))


def test_a_full_run_keeps_only_what_holds_up(tmp_path):
    calls = []
    e, symbol = engine(tmp_path, stand_in(calls))
    got = asyncio.run(e.research(symbol))["run"]
    assert [c["claim"] for c in got["claims"]] == ["It leans on one large customer."]
    assert got["dropped"] == 3 and got["status"] == "ok" and got["claims"][0]["title"].startswith("10-Q")
    status, read, written, cost, record = e.db.execute("SELECT status, tokens_read, tokens_written, cost, record FROM runs").fetchone()
    assert (status, read, written, cost) == ("ok", 2000, 400, .006)
    saved = json.loads(record)
    assert saved["sources"] and len(saved["answer"]) == 4 and {d["why"] for d in saved["dropped"]} == {
        "It repeats an earlier claim", "The quote is not in the source", "It used a number that is not in the source"}
    for request, body in calls:
        assert request.headers["x-goog-api-key"] == "very-secret" and "very-secret" not in str(request.url) + json.dumps(body)
        assert body["store"] is False
    assert "very-secret" not in record


@pytest.mark.parametrize("searches", [[], [dict(query=f"great news {i}", looking_for="good") for i in range(9)]])
def test_bad_news_is_always_searched_for(tmp_path, searches):
    e, symbol = engine(tmp_path, stand_in([], searches))
    ran = asyncio.run(e.research(symbol))["run"]["searches"]
    assert ran[0] == dict(query=BAD_NEWS, looking_for="bad") and len(ran) <= 6


def test_only_this_company_is_ever_sent(tmp_path):
    calls = []
    e, symbol = engine(tmp_path, stand_in(calls))
    other = list(e.rows)[1]
    asyncio.run(e.read(other))
    asyncio.run(e.research(symbol))
    assert e.names[symbol] in calls[1][1]["input"] and e.names[other] not in calls[1][1]["input"]


def test_no_evidence_is_reported_as_thin(tmp_path):
    e, symbol = engine(tmp_path, stand_in([], read=lambda sources: []))
    got = asyncio.run(e.research(symbol))["run"]
    assert got["status"] == "thin" and got["claims"] == []


@pytest.mark.parametrize("answer, words", [
    (httpx.Response(429), "limit"), (httpx.Response(400), "refused"), (httpx.Response(503), "overloaded"),
    (httpx.Response(200, text="oops"), "could not be read"), (reply(dict(wrong=1)), "shape"),
    (reply({}, "incomplete"), "did not finish"), (httpx.Response(200, json=dict(status="completed", steps=[])), "shape")])
def test_model_failures_are_clear_and_saved(tmp_path, answer, words):
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: answer))
    e, symbol = engine(tmp_path, Gemini("very-secret", "gemini-helium", client, pause=0))
    with pytest.raises(ModelProblem, match=words):
        asyncio.run(e.research(symbol))
    assert e.db.execute("SELECT status FROM runs").fetchall() == [("failed",)]
    assert e.researcher.latest(symbol) == dict(ready=True, run=None)


def test_the_daily_limit_and_a_missing_key(tmp_path):
    calls = []
    e, symbol = engine(tmp_path, stand_in(calls), research_per_day=1)
    asyncio.run(e.research(symbol))
    with pytest.raises(ModelProblem, match="limit of 1"):
        asyncio.run(e.research(symbol))
    assert len(calls) == 2
    off, symbol = engine(tmp_path, None)
    with pytest.raises(ModelProblem, match="GEMINI_API_KEY"):
        asyncio.run(off.research(symbol))


def test_the_web_address_refuses_other_sites(tmp_path):
    calls = []
    with TestClient(create(Engine(Settings(data=tmp_path), model=stand_in(calls))), base_url="http://localhost") as web:
        for _ in range(100):
            if web.get("/api/state").json()["forecast"]:
                break
            time.sleep(.1)
        at = "/api/research/" + web.get("/api/stocks").json()[0]["symbol"]
        assert web.get(at).json() == dict(ready=True, run=None)
        for origin in ("https://evil.example", "null"):
            assert web.post(at, headers=dict(origin=origin)).status_code == 403
        assert not calls                                          # looking, or a hostile page, never spends quota
        assert web.post(at, headers=dict(origin="http://localhost:8000")).json()["run"]["claims"]
        assert web.get(at).json()["run"]["claims"]
        assert web.post("/api/research/NOPE").status_code == 404
