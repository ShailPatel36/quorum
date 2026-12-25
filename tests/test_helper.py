import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from quorum.app import create
from quorum.config import Settings
from quorum.engine import Engine
from quorum.gemini import Gemini, ModelProblem
from test_judge import reply

LOOK = dict(company="", lookups=[], search="", side="none", amount=0, unit="shares")


def helper(tmp_path, look, answer=None, calls=None, **more):
    calls = calls if calls is not None else []

    def play(request):
        body = json.loads(request.content)
        calls.append(body)
        if "lookups" in body["response_format"]["schema"]["properties"]:
            return reply({**LOOK, **look})
        given = json.loads(body["input"].split("JSON:\n", 1)[1])
        return reply(answer(given) if callable(answer) else answer)
    model = Gemini("very-secret", "gemini-helium", httpx.AsyncClient(transport=httpx.MockTransport(play)), pause=0)
    e = Engine(Settings(data=tmp_path, **more), model=model)
    asyncio.run(e.load())
    return e, calls


def first(e):
    s = next(iter(e.rows))
    return s, e.names[s]


def test_it_answers_from_what_code_looked_up(tmp_path):
    def answer(given):
        f = next(g for g in given["evidence"] if g["what"] == "Forecast")
        return dict(found=True, answer="The odds are in the forecast.", uses=[f["id"]])
    e, calls = helper(tmp_path, dict(lookups=["forecast"]), answer)
    s, name = first(e)
    calls.clear()
    got = asyncio.run(e.ask("Will it rise?", s))
    assert got["text"] == "The odds are in the forecast." and got["checked"] == ["Forecast"] and got["symbol"] == s
    assert len(calls) == 2 and all(c["store"] is False for c in calls)


@pytest.mark.parametrize("bad", [dict(found=True, answer="It will hit $987,654.", uses=["E1"]),
                                 dict(found=True, answer="Trust me.", uses=[]),
                                 dict(found=True, answer="Trust me.", uses=["E99"]),
                                 dict(found=False, answer="I would guess yes.", uses=[])])
def test_an_answer_without_evidence_is_never_shown(tmp_path, bad):
    e, _ = helper(tmp_path, dict(lookups=["words"]), bad)
    got = asyncio.run(e.ask("What is a margin?", ""))
    assert "couldn’t find" in got["text"] and got["checked"] == []


def test_every_lookup_works(tmp_path):
    every = ["forecast", "facts", "analysts", "search", "agents", "track_record", "words", "app"]
    e, calls = helper(tmp_path, {}, lambda g: dict(found=True, answer="Yes.", uses=[g["evidence"][0]["id"]]))
    s, name = first(e)
    e.helper.desk.model.http = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: (calls.append(json.loads(r.content)), reply(
        dict(LOOK, company=name, lookups=every, search="debt") if "lookups" in calls[-1]["response_format"]["schema"]["properties"]
        else dict(found=True, answer="Yes.", uses=["E1"])))[1]))
    got = asyncio.run(e.ask(f"Tell me about {name}", ""))
    given = json.loads(calls[-1]["input"].split("JSON:\n", 1)[1])["evidence"]
    assert {"Forecast", "Company facts", "Analyst views", "Forecast Accuracy", "Word list", "How the app works"} <= {g["what"] for g in given}
    assert any(g["what"] in ("News", "Company report") for g in given)
    assert got["symbol"] == s and got["checked"]


@pytest.mark.parametrize("question, look, order", [
    ("Buy 10 of {n}", dict(side="buy", amount=10), dict(side="buy", amount=10, unit="shares")),
    ("Sell $250 of {n}", dict(side="sell", amount=250, unit="dollars"), dict(side="sell", amount=250, unit="dollars")),
    ("Buy some {n}", dict(side="buy", amount=500), None),       # the model made up the amount
    ("Is {n} risky at 10?", dict(side="buy", amount=10), None),      # nobody asked to buy
    ("Buy 0 of {n}", dict(side="buy", amount=0), None),
])
def test_it_only_fills_in_orders_you_asked_for(tmp_path, question, look, order):
    calls = []
    e, _ = helper(tmp_path, look, dict(found=False, answer="", uses=[]), calls)
    s, name = first(e)
    got = asyncio.run(e.ask(question.format(n=name), s))
    assert got["order"] == order
    if order:
        assert len(calls) == 1 and "Only you can place it" in got["text"]


def test_it_finds_companies_by_name_or_ticker(tmp_path):
    e, _ = helper(tmp_path, {}, {})
    s, name = first(e)
    assert e.helper.find(name.upper()) == s and e.helper.find(s.lower()) == s
    assert e.helper.find("Nothing Like This") is None and e.helper.find("") is None and e.helper.find("a") is None


def test_an_unknown_company_costs_one_question(tmp_path):
    calls = []
    e, _ = helper(tmp_path, dict(company="Tesla", lookups=["forecast"]), {}, calls)
    assert "Tesla" in asyncio.run(e.ask("Is Tesla risky?", ""))["text"] and len(calls) == 1


def test_the_daily_limit(tmp_path):
    e, _ = helper(tmp_path, dict(lookups=["words"]), dict(found=True, answer="Yes.", uses=["E1"]), chat_per_day=1)
    asyncio.run(e.ask("What is a bull?", ""))
    with pytest.raises(ModelProblem, match="limit"):
        asyncio.run(e.ask("What is a bull?", ""))


def test_the_address(tmp_path):
    e, _ = helper(tmp_path, dict(lookups=["words"]), dict(found=True, answer="Yes.", uses=["E1"]))
    with TestClient(create(e), base_url="http://localhost") as web:
        assert web.post("/api/ask", json=dict(question="What is a bull?")).json()["text"] == "Yes."
        assert web.post("/api/ask", json=dict(question="x" * 301)).status_code == 422
        assert web.post("/api/ask", json=dict(question="hi"), headers=dict(origin="https://evil.example")).status_code == 403


def test_the_chatbot_has_its_own_model_so_it_cannot_use_up_the_agents_limit(tmp_path):
    e = Engine(Settings(data=tmp_path, gemini_key="k", gemini_model="big", chat_model="small"))
    assert e.researcher.model.model == "big" and e.helper.model.model == "small"


def test_runs_are_saved_under_the_model_that_answered(tmp_path):
    e, _ = helper(tmp_path, dict(lookups=["words"]), dict(found=True, answer="Yes.", uses=["E1"]))
    e.helper.model.model = "small"
    e.researcher.model = None
    asyncio.run(e.ask("What is a bull?", ""))
    assert e.db.execute("SELECT model, tokens_read FROM runs WHERE agent='helper'").fetchone() == ("small", 200)


@pytest.mark.parametrize("said, shown", [("It is a ratio [E1].", "It is a ratio."), ("Yes (E1, E2). Also [E1][E2] no.", "Yes. Also no."), ("It rose, see E1.", "It rose, see E1.")])
def test_source_tags_are_not_shown(tmp_path, said, shown):
    e, _ = helper(tmp_path, dict(lookups=["words", "app"]), dict(found=True, answer=said, uses=["E1", "E2"]))
    assert asyncio.run(e.ask("What is a ratio?", ""))["text"] == shown


def test_a_slow_model_gives_way_to_the_built_in_helper(tmp_path):
    e = Engine(Settings(data=tmp_path, gemini_key="k"))
    assert e.helper.model.patience <= 15 < e.researcher.model.patience


def test_analyst_views_without_price_targets_are_described():
    from quorum.helper import views
    text = views(dict(analysts=dict(buy=31, hold=16, sell=3, month="2026-12-01"), earnings=[["Q1 2027", 4.93, 5.05]]))
    assert "31 say buy" in text and "$4.93" in text and "$5.05" in text and "guesses" not in text
    assert "lowest $80" in views(dict(analysts=dict(buy=1, hold=1, sell=1, low=80, average=100, high=120)))
