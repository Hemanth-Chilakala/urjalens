import sys
from pathlib import Path
import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "api"), str(ROOT / "engine")]


@pytest.fixture(scope="session")
def client(tmp_path_factory):
    from fastapi.testclient import TestClient
    from urjalens_api.main import create_app
    from urjalens_api.settings import Settings
    import os
    os.environ["DEMO_TODAY"] = "2026-11-02"
    directory = tmp_path_factory.mktemp("api-demo")
    settings = Settings(db_path=str(directory / "demo.db"), demo_today="2026-11-02", log_level="WARNING", ingest_api_key="", whatsapp_verify_token="test-verify", whatsapp_app_secret="", whatsapp_token="", whatsapp_phone_id="")
    with TestClient(create_app(settings)) as c:
        c.params = {"at": "2026-11-02T14:30:00+05:30"}
        yield c
