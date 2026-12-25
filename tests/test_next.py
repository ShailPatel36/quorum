import os

import pytest
from fastapi.testclient import TestClient

from quorum.app import create
from quorum.backtest import simulate
from quorum.config import Settings
from quorum.engine import Engine


def test_simulation_lag_cost_and_no_future_leakage():
    p = [100.] * 30 + [200., 220., 242., 266.2]
    result = simulate(list(range(len(p))), p, 4, "average", 1000, 10)
    assert result["path"][2][1] == 1000
    assert result["trades"] == 1 and result["costs"] == 1
    assert result["path"][-1][1] == pytest.approx(1208.79)
    assert result["invested"] == 2
    p[-1] = 50.
    changed = simulate(list(range(len(p))), p, 4, "average", 1000, 10)
    assert changed["path"][:-1] == result["path"][:-1]
    assert changed["drawdown"] < -.7
    with pytest.raises(ValueError):
        simulate([], [], 52, "momentum", 1000, 0)


def test_accounts(tmp_path):
    import secrets
    settings = Settings(data=tmp_path, database_url=os.getenv("QUORUM_TEST_DATABASE_URL",""))
    engine = Engine(settings)
    app = create(engine)
    headers = {"X-Quorum":"journal"}
    def client():
        return TestClient(app,base_url="http://localhost",headers=headers)
    a,b = client(),client()
    path = "/api/account/journal"
    user = dict(username="a"+secrets.token_hex(6),password=secrets.token_urlsafe(20))
    try:
        assert a.get(path).status_code==401
        invalid=a.post("/api/account/register",json={**user,"password":"too-short"})
        assert invalid.status_code==422 and "too-short" not in invalid.text
        assert a.post("/api/account/register",json=user,headers={"origin":"https://outside.test"}).status_code==403
        assert a.post("/api/account/register",json=user).status_code==200
        assert b.post("/api/account/register",json=user).status_code==409
        assert b.post("/api/account/register",json={**user,"username":"b"+secrets.token_hex(6)}).status_code==200
        entry=dict(symbol="MSFT",price=123,note="Quarterly update")
        assert a.put(path,json=entry).status_code==409
        assert a.put(path,json=entry,headers={"x-quorum-user":user["username"]}).status_code==200
        r=a.get(path)
        assert "no-store" in r.headers["cache-control"]
        item=r.json()["entries"][0]
        assert item["note"]==entry["note"] and not b.get(path).json()["entries"]
        assert b.delete(path+"/"+item["id"]).status_code==404
        old=a.cookies.get("quorum_session")
        assert a.delete("/api/account/session").status_code==200
        assert a.get(path,headers={"cookie":"quorum_session="+old}).status_code==401
        assert a.post("/api/account/login",json=user).status_code==200
        assert a.delete(path+"/"+item["id"]).status_code==200
        assert a.get(path).json()["entries"]==[]
        assert a.get("/api/health").json()["requests"]>0
    finally:
        engine.db.close()
        a.close()
        b.close()



def test_backtest_route_and_comparisons(tmp_path):
    import asyncio
    engine = Engine(Settings(data=tmp_path))
    try:
        asyncio.run(engine.load())
        api=TestClient(create(engine),base_url="http://localhost")
        ticker=next(iter(engine.rows))
        path="/api/backtest/"+ticker
        assert api.get(path+"?span=10").status_code==400
        assert api.get(path+"?capital=-1").status_code==422
        assert api.get(path+"?fee_bps=9999").status_code==422
        assert api.get(path+"?rule=unknown").status_code==422
        assert len(api.get(path+"?rule=momentum").json()["path"])==53
        for card in api.get("/api/state").json()["cards"].values():
            assert set(card["comparisons"])=={"model","flat","drift"}
            assert sum(r["dates"] for r in card["regimes"].values())==card["dates"]
            assert card["wins"]<=card["dates"]
    finally:
        engine.db.close()
