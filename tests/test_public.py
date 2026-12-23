import pytest
from fastapi.testclient import TestClient

from quorum import app
from quorum.config import Settings, from_env
from quorum.engine import Engine


@pytest.fixture
def env(monkeypatch):
    monkeypatch.setattr("quorum.config.load_env", lambda: None)
    for k in ("ALPACA_PAPER_KEY", "ALPACA_PAPER_SECRET", "GEMINI_API_KEY", "SEC_CONTACT"):
        monkeypatch.setenv(k, "real")
    for k in ("QUORUM_PUBLIC", "QUORUM_HOSTS"):
        monkeypatch.delenv(k, raising=False)
    return monkeypatch


def test_the_public_demo_never_reads_a_key(env):
    assert from_env().key == "real" and from_env().hosts == ("localhost", "127.0.0.1")
    env.setenv("QUORUM_PUBLIC", "1")
    env.setenv("QUORUM_HOSTS", "Demo.example, www.demo.example")
    s = from_env()
    assert s.sample and not (s.key or s.secret or s.gemini_key or s.sec_contact)
    assert s.hosts == ("localhost", "127.0.0.1", "demo.example", "www.demo.example")


def test_other_hosts_need_public_mode(env):
    env.setenv("QUORUM_HOSTS", "demo.example")
    assert from_env().hosts == ("localhost", "127.0.0.1")


def test_visitors_can_only_read_and_not_too_fast(tmp_path):
    e = Engine(Settings(data=tmp_path, public=True, hosts=("demo.example",)))
    with TestClient(app.create(e), base_url="http://demo.example") as web:
        assert web.get("/api/state").json()["public"] is True
        assert web.post("/api/paper/stop").status_code == 403
        assert web.get("/api/state", headers=dict(host="evil.example")).status_code == 403
        codes = [web.get("/api/state").status_code for _ in range(app.PER_MINUTE + 5)]
        assert codes[0] == 200 and codes[-1] == 429
        assert web.get("/").status_code == 200              # pages and pictures don't count


def test_the_limiter_forgets_and_stays_small():
    r = app.Rate(2, most=3)
    assert r.ok("a", 0) and r.ok("a", 1) and not r.ok("a", 2) and r.ok("b", 2)
    assert r.ok("a", 61)
    for i in range(50):
        r.ok(str(i), 62)
    assert len(r.seen) <= 3
