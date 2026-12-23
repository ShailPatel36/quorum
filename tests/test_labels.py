import asyncio

import pytest

from quorum import cases, judge, risk_agent
from quorum.research import readable, unlabelled
from test_judge import POINTS, ready, reply, stand_in, verdict


def test_labels_are_not_figures_but_invented_ones_still_are():
    assert unlabelled("P1 outweighs P2, up 12%.", POINTS).split() == ["outweighs", ",", "up", "12%."]
    assert "P9" in unlabelled("P9 wins", POINTS)


@pytest.mark.parametrize("reason, why", [("P1 outweighs P2.", ""), ("P1 (12%) outweighs P2.", ""), ("P1 outweighs P9.", "number"), ("P1 adds 1 point, P2 takes 2.", "number")])
def test_the_judge_and_risk_agent_may_name_points(reason, why):
    for got in (judge.problem(verdict(reason=reason), POINTS),
                risk_agent.problem(risk_agent.Decision(size="half", reason=reason, uses=["P1", "P2"]), POINTS)):
        assert why in got and bool(got) == bool(why)


def test_the_bull_and_bear_may_name_claims():
    claims = {"C1": dict(claim="Sales rose.", quote="sales rose this year")}
    assert cases.problem(cases.Point(text="As C1 shows, sales rose.", uses=["C1"]), claims) == ""
    assert "number" in cases.problem(cases.Point(text="Sales rose 1%.", uses=["C1"]), claims)


def test_readers_see_words_instead_of_labels():
    names = {"P1": "bull point 1", "P2": "bear point 1"}
    assert readable("P1 beats P2 (P1, P2). Yes [P2].", names) == "Bull point 1 beats bear point 1. Yes."


def test_a_verdict_that_names_points_moves_the_odds(tmp_path):
    e, symbol = ready(tmp_path, stand_in([], judge=lambda: reply(verdict(reason="P1 outweighs P2.").model_dump())))
    got = asyncio.run(e.judge_cases(symbol))["run"]["verdict"]
    assert got["before"] != got["after"] and got["note"] == ""
    assert got["reason"] in ("Bull point 1 outweighs bear point 1.", "Bear point 1 outweighs bull point 1.")
