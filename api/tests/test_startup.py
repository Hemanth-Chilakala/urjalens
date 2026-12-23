"""Startup latency, non-blocking shell, 503 failure surfacing, static compression/caching and baked overview cache."""
import concurrent.futures
import gzip
import json
import subprocess
import sys
import threading
import time
import zlib

from fastapi.testclient import TestClient
import pytest

from urjalens_api.settings import Settings

DEMO_AT = "2026-11-28T20:05:00+05:30"


def _make_web_dist(tmp_path):
    dist = tmp_path / "web_dist"
    assets = dist / "assets"
    assets.mkdir(parents=True)
    html = "<!doctype html><html><body>UrjaLens Shell</body></html>" * 20
    js = "console.log('urjalens bundle');\n" * 100
    sw = "self.addEventListener('fetch', () => {});\n"
    demo_html = "<!doctype html><html><body>Demo</body></html>"
    (dist / "index.html").write_text(html, encoding="utf-8")
    (dist / "sw.js").write_text(sw, encoding="utf-8")
    (dist / "demo.html").write_text(demo_html, encoding="utf-8")
    (dist / "UrjaLens_Demo.mp4").write_bytes(b"\x00\x00\x00\x18ftypmp42")
    js_path = assets / "index-abc123.js"
    js_path.write_text(js, encoding="utf-8")
    raw_js = js_path.read_bytes()
    (assets / "index-abc123.js.gz").write_bytes(gzip.compress(raw_js, compresslevel=9))
    # Minimal valid-header brotli payload marker (test verifies exact bytes & header, not browser decode)
    (assets / "index-abc123.js.br").write_bytes(b"BR_COMPRESSED_PAYLOAD")
    return dist, raw_js


def test_main_import_stays_lightweight():
    """Importing urjalens_api.main must not eagerly load pandas, numpy, scipy, reportlab or matplotlib."""
    code = (
        "import json, sys, urjalens_api.main; "
        "heavy = [m for m in ('pandas', 'numpy', 'scipy', 'reportlab', 'matplotlib') if m in sys.modules]; "
        "print(json.dumps(heavy))"
    )
    out = subprocess.check_output([sys.executable, "-c", code], text=True).strip()
    assert json.loads(out) == [], f"Heavy modules imported eagerly: {out}"


def test_shell_serves_while_demo_builds_and_data_routes_wait(tmp_path, monkeypatch, client):
    import urjalens_api.main as main

    dist, raw_js = _make_web_dist(tmp_path)
    started = threading.Event()
    release = threading.Event()
    real_demo = client.app.state.demo

    class ProxyDemo:
        """Delegate to the session fixture's DemoState without closing its shared store."""

        def __getattr__(self, name):
            return getattr(real_demo, name)

        def close(self):
            pass

    def slow_builder(settings):
        started.set()
        assert release.wait(10), "barrier never released"
        return ProxyDemo()

    monkeypatch.setattr(main, "DemoState", slow_builder)
    settings = Settings(db_path=str(tmp_path / "unused.db"), demo_today="2026-11-02", web_dist=dist, log_level="WARNING")

    with TestClient(main.create_app(settings)) as c:
        assert started.wait(5), "background DemoState build did not start"

        # Shell, static files, demo.html, video and liveness must all answer immediately while DemoState is blocked.
        r_live = c.get("/api/health/live")
        assert r_live.status_code == 200 and r_live.json() == {"status": "ok"}

        r_root = c.get("/")
        assert r_root.status_code == 200 and "UrjaLens Shell" in r_root.text
        assert r_root.headers["cache-control"] == "no-cache"

        r_sw = c.get("/sw.js")
        assert r_sw.status_code == 200 and r_sw.headers["cache-control"] == "no-cache"

        r_demo = c.get("/demo.html")
        assert r_demo.status_code == 200 and "Demo" in r_demo.text

        r_vid = c.get("/UrjaLens_Demo.mp4")
        assert r_vid.status_code == 200 and r_vid.headers["content-type"] == "video/mp4"

        r_asset = c.get("/assets/index-abc123.js", headers={"Accept-Encoding": "identity"})
        assert r_asset.status_code == 200 and r_asset.content == raw_js
        assert r_asset.headers["cache-control"] == "public, max-age=31536000, immutable"

        # Data routes started during boot must wait (not return empty/404) and succeed once ready.
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f_health = pool.submit(c.get, "/api/health", params={"at": "2026-11-02T14:30:00+05:30"})
            f_overview = pool.submit(c.get, "/api/overview", params={"at": "2026-11-02T14:30:00+05:30"})
            time.sleep(0.15)
            assert not f_health.done(), "/api/health returned before DemoState was ready"
            assert not f_overview.done(), "/api/overview returned before DemoState was ready"
            release.set()
            res_health = f_health.result(timeout=15)
            res_overview = f_overview.result(timeout=15)

        assert res_health.status_code == 200
        assert res_health.json()["status"] == "ok" and res_health.json()["data_revision"] == real_demo.revision
        assert res_overview.status_code == 200
        assert len(res_overview.json()["kpis"]) == 5


def test_failed_boot_returns_503_and_keeps_shell_and_liveness_up(tmp_path, monkeypatch):
    import urjalens_api.main as main

    dist, _ = _make_web_dist(tmp_path)

    def broken_builder(settings):
        raise RuntimeError("simulated database failure")

    monkeypatch.setattr(main, "DemoState", broken_builder)
    settings = Settings(db_path=str(tmp_path / "broken.db"), demo_today="2026-11-02", web_dist=dist, log_level="WARNING")

    with TestClient(main.create_app(settings)) as c:
        assert c.get("/api/health/live").status_code == 200
        assert c.get("/").status_code == 200

        for method, path in (("GET", "/api/health"), ("GET", "/api/overview"), ("POST", "/api/demo/session")):
            resp = c.request(method, path)
            assert resp.status_code == 503, (path, resp.status_code, resp.text)
            body = resp.json()
            assert body["error"] == "startup_failed" and "detail" in body


def test_static_compression_negotiation_and_cache_headers(tmp_path, monkeypatch, client):
    import urjalens_api.main as main

    dist, raw_js = _make_web_dist(tmp_path)
    real_demo = client.app.state.demo

    class ProxyDemo:
        def __getattr__(self, name):
            return getattr(real_demo, name)

        def close(self):
            pass

    monkeypatch.setattr(main, "DemoState", lambda settings: ProxyDemo())
    settings = Settings(db_path=str(tmp_path / "unused2.db"), demo_today="2026-11-02", web_dist=dist, log_level="WARNING")

    with TestClient(main.create_app(settings)) as c:
        # Prefer brotli when accepted
        r_br = c.get("/assets/index-abc123.js", headers={"Accept-Encoding": "gzip, br"})
        assert r_br.status_code == 200
        assert r_br.headers["content-encoding"] == "br"
        assert "Accept-Encoding" in r_br.headers["vary"]
        assert "javascript" in r_br.headers["content-type"]
        assert r_br.headers["cache-control"] == "public, max-age=31536000, immutable"
        assert r_br.content == b"BR_COMPRESSED_PAYLOAD"

        # Fall back to pre-compressed gzip
        r_gz = c.get("/assets/index-abc123.js", headers={"Accept-Encoding": "gzip"})
        assert r_gz.status_code == 200
        assert r_gz.headers["content-encoding"] == "gzip"
        assert "Accept-Encoding" in r_gz.headers["vary"]
        assert r_gz.content == raw_js  # httpx auto-decompresses valid gzip

        # Respect identity (no compression) and q=0 parsing
        assert main._accepted_encodings("br;q=0, gzip;q=0") == set()
        r_id = c.get("/assets/index-abc123.js", headers={"Accept-Encoding": "identity"})
        assert r_id.status_code == 200
        assert "content-encoding" not in r_id.headers
        assert "Accept-Encoding" in r_id.headers["vary"]
        assert r_id.content == raw_js


def test_baked_overview_cache_parity_session_overlay_and_invalidation(tmp_path):
    from urjalens_api.demo import DemoState
    from urjalens_api.routes.common import safe
    from urjalens_api import services

    settings = Settings(db_path=str(tmp_path / "bake.db"), demo_at=DEMO_AT, demo_today=None, log_level="WARNING")
    first = DemoState(settings)
    try:
        now = first.now()
        unbaked = safe(services.overview(first, now))
        first.cache.clear()
        baked_meta = first.bake_overview(now)
        assert baked_meta["cache"] == "computed"
    finally:
        first.close()

    # Fresh warm process hydrates from the baked cache and matches byte-for-byte.
    warmed = DemoState(settings)
    try:
        now = warmed.now()
        assert warmed.warm is True
        assert warmed.hydrate_overview(now) is True
        hydrated = safe(services.overview(warmed, now))
        assert json.dumps(hydrated, sort_keys=True) == json.dumps(unbaked, sort_keys=True)

        # Session-local action mutations still reflect immediately on top of the baked payload.
        opp = next((a for a in hydrated["actions"] if a.get("kind") != "risk" and a["rs_per_month"] > 0), hydrated["actions"][0])
        action_id = opp["id"]
        sid = "demo-" + "a" * 24
        services.set_action(warmed, now, action_id, "done", "Shift lead", session=sid)
        with_done = safe(services.overview(warmed, now, session=sid))
        assert all(a["id"] != action_id for a in with_done["actions"])
        assert with_done["action_totals"]["open_cards"] < hydrated["action_totals"]["open_cards"]
        # Anonymous view stays unaffected.
        assert any(a["id"] == action_id for a in safe(services.overview(warmed, now))["actions"])

        # Changing revision or clock instant invalidates the baked cache (never served stale).
        warmed.cache.clear()
        saved_rev = warmed.revision
        warmed.revision = "r000000000000000"
        assert warmed.hydrate_overview(now) is False
        warmed.revision = saved_rev
        earlier = warmed.now("2026-11-28T18:00:00+05:30")
        assert warmed.hydrate_overview(earlier) is False
    finally:
        warmed.close()
