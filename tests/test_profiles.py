from pathlib import Path
import os
import secrets
import pytest
from fastapi.testclient import TestClient
from quorum.config import Settings
from quorum.app import create
from quorum.engine import Engine


@pytest.fixture
def clients(tmp_path: Path):
    engine=Engine(Settings(data=tmp_path, smtp_host="fake",smtp_from="quorum@example.test",
                           database_url=os.getenv("QUORUM_TEST_DATABASE_URL","")))
    app=create(engine)
    clients=[]
    for _ in range(2):
        user="u"+secrets.token_hex(8)
        client=TestClient(app,base_url="http://localhost/api/account/",headers={"X-Quorum":"journal","X-Quorum-User":user})
        login={"username":user,"password":secrets.token_urlsafe(20)}
        assert client.post("register",json=login).is_success
        clients.append((client,login))
    yield clients
    for client,_ in clients:
        client.close()
    engine.db.close()


def test_workspace(clients):
    (a,user),(b,_)=clients
    data={"wallet":{"cash":12345,"put":12345,"owned":{},"log":[]},"prefs":{"watch":["MSFT"],"newsKeywords":"earnings","newsHoldings":True,"compare":[],"rules":[]},"history":[]}
    sale={"text":"Sold Sample","at":"2026-01-02T12:00:00.000Z","detail":"1 share",
          "amount":4500,"symbol":"TEST","qty":1,"price":45,"realized":-500}
    data["wallet"]["log"]=[sale]
    body={"data":data,"revision":0}
    assert a.get("profile").json()["revision"]==0
    assert a.put("workspace",json=body,headers={"x-quorum-user":"other"}).status_code==409
    assert a.put("workspace",json=body).json()=={"revision":1}
    assert a.put("workspace",json=body).status_code==409
    assert b.get("profile").json()["revision"]==0
    assert a.get("profile").json()["data"]["prefs"]["watch"]==["MSFT"]
    assert a.get("profile").json()["data"]["wallet"]["log"]==[sale]
    assert a.get("profile").json()["data"]["prefs"]["newsKeywords"]=="earnings"
    body["revision"]=1
    assert a.put("workspace",json=body).json()=={"revision":2}
    assert a.put("workspace",json=body).status_code==409
    data["wallet"]["sources"]=[]
    assert a.put("workspace",json=body).status_code==422
    assert a.put("profile",json={"display":"Test User"}).is_success
    export=a.get("export").json()
    assert export["display"]=="Test User"
    assert export["workspaces"]["demo"]["wallet"]["cash"]==12345
    assert "password" not in str(export)
    assert a.request("DELETE","profile",json={"password":"not-the-password"}).status_code==403
    assert a.request("DELETE","profile",json={"password":user["password"]}).is_success
    assert a.get("profile").status_code==401
    assert a.post("login",json=user).status_code==401
    assert b.get("profile").is_success


def test_recovery_revokes_all_sessions(clients):
    (a,user),(b,_)=clients
    code=a.post("security/recovery",json={"password":user["password"]}).json()["code"]
    assert b.post("login",json=user).is_success
    reset={**user,"password":secrets.token_urlsafe(22),"code":code}
    assert a.post("security/reset",json=reset).is_success
    assert a.get("journal").status_code==b.get("journal").status_code==401
    assert a.post("security/reset",json=reset).status_code==400
    assert a.post("login",json=user).status_code==401
    assert a.post("login",json={"username":user["username"],"password":reset["password"]}).is_success


def test_verified_email(clients,monkeypatch):
    (a,user),_=clients
    sent=[]
    monkeypatch.setattr("quorum.profiles.send",lambda settings,address,code,purpose:sent.append((address,code,purpose)))
    assert a.post("security/email",json={"password":user["password"],"email":"owner@example.test"}).is_success
    assert not a.get("profile").json()["email"]
    assert a.post("security/verify",json={"code":sent[0][1]}).is_success
    assert a.get("profile").json()["email"]=="owner@example.test"
    assert a.post("security/request",json={"username":user["username"]}).is_success
    assert sent[-1][2]=="reset"
    assert a.post("security/reset",json={**user,"code":sent[-1][1]}).is_success
    assert a.get("profile").status_code==401
