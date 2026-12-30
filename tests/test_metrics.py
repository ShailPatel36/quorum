from fastapi.testclient import TestClient
from quorum.app import create
from quorum.config import Settings
from quorum.engine import Engine


def test_metrics(tmp_path):
    for public in (False, True):
        engine = Engine(Settings(data=tmp_path, public=public, accounts=False))
        try:
            client = TestClient(create(engine), base_url="http://localhost")
            client.get("/api/health?note=private")
            response = client.get("/metrics")
            if public:
                assert response.status_code == 404
            else:
                assert "quorum_response_seconds_count 1" in response.text
                assert "private" not in response.text
        finally:
            engine.db.close()
