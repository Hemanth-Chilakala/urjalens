"""One-process demo API, background IST rollover and optional bundled SPA."""
import asyncio
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timedelta, timezone
import importlib
import json
import logging
import mimetypes
import threading
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.datastructures import State
from .settings import APP_VERSION, Settings
from .routes import live as live_rooms
from .routes.common import SESSION_HEADER, SessionError

log = logging.getLogger(__name__)
# Assumption: the largest legitimate body is a 2,000-row ingest batch (about 0.7 MB).
MAX_BODY_BYTES = 2 * 1024 * 1024
_IST = timezone(timedelta(hours=5, minutes=30))
# Kept at module scope so tests can monkeypatch ``main.DemoState`` without forcing
# heavy scientific imports at module import time.
DemoState = None
_API_ROUTE_MODULES = (
    "health", "plant", "overview", "timeseries", "heats", "actions",
    "schedule", "mv", "carbon", "renewables", "impact", "validation",
    "ingest", "whatsapp", "demo",
)
_STATIC_SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; font-src 'self'; connect-src 'self'; "
        "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    ),
}
_EXTRA_MIME_TYPES = {
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".svg": "image/svg+xml",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
}


def _demo_state_cls():
    if DemoState is not None:
        return DemoState
    from .demo import DemoState as cls
    return cls


class _AppState(State):
    """Transparently waits for background startup if synchronous callers access ``app.state.demo``."""

    def __getattr__(self, key):
        if key == "demo" and "demo" not in self._state:
            done = self._state.get("_boot_done")
            if done is not None:
                done.wait()
                if "demo" in self._state:
                    return self._state["demo"]
                err = self._state.get("boot_error")
                if err is not None:
                    raise RuntimeError(f"DemoState startup failed: {err}") from err
        return super().__getattr__(key)


def _accepted_encodings(header: str) -> set[str]:
    accepted = set()
    for part in header.split(","):
        item = part.strip()
        if not item:
            continue
        name, *params = [p.strip().lower() for p in item.split(";")]
        q = 1.0
        for param in params:
            if param.startswith("q="):
                try:
                    q = float(param[2:])
                except ValueError:
                    q = 0.0
        if q > 0:
            accepted.add(name)
    return accepted


def _media_type(path) -> str | None:
    ext = path.suffix.lower()
    if ext in _EXTRA_MIME_TYPES:
        return _EXTRA_MIME_TYPES[ext]
    return mimetypes.guess_type(path.name)[0]


def _cache_control(rel: str) -> str:
    if rel.startswith("assets/"):
        return "public, max-age=31536000, immutable"
    if rel in ("index.html", "sw.js"):
        return "no-cache"
    return "public, max-age=3600"


async def rebuild_for_date(app, current):
    """Build without holding the request lock; publish one complete snapshot."""
    old = app.state.demo
    replacement = await asyncio.to_thread(_demo_state_cls(), old.settings, current)
    replacement.webhook_lock = app.state.request_lock
    async with app.state.request_lock:
        app.state.demo = replacement
        # Every request holds the request lock, and webhook tasks resolve the
        # current snapshot under it, so nothing still uses the old one.
        if old.store is not replacement.store:
            old.close()
    log.info("Atomically switched demo to %s", current)


async def rollover(app):
    while True:
        await asyncio.sleep(30)
        s = app.state.demo
        if s.frozen_at is not None:
            continue  # Frozen demo clock: nothing moves.
        current = datetime.now(_IST).date()
        if not s.settings.demo_today and current != s.today:
            try:
                await rebuild_for_date(app, current)
            except Exception:
                log.exception("Midnight rebuild failed; serving previous snapshot")
        else:
            # Idempotent gateway replay, preserving any ingested override.
            now = s.now()
            async with app.state.request_lock:
                if not s.closed:
                    await asyncio.to_thread(s.store.append_readings, [{"ts": now.isoformat(), **s.dataset.readings.loc[now].to_dict()}])


class BodyLimit:
    """Reject request bodies above ``limit`` bytes (declared or streamed) with 413."""

    class TooLarge(Exception):
        pass

    def __init__(self, app, limit=MAX_BODY_BYTES):
        self.app, self.limit = app, limit

    async def _reject(self, send):
        body = json.dumps({"detail": f"Request body larger than {self.limit} bytes", "error": "payload_too_large"}).encode()
        await send({"type": "http.response.start", "status": 413, "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
        await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        declared = dict(scope.get("headers") or []).get(b"content-length")
        if declared is not None and declared.isdigit() and int(declared) > self.limit:
            return await self._reject(send)
        received, started = 0, False

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.limit:
                    raise BodyLimit.TooLarge
            return message

        async def tracking_send(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)
        try:
            await self.app(scope, limited_receive, tracking_send)
        except BodyLimit.TooLarge:
            if not started:
                await self._reject(send)


class ReadinessGate:
    """Hold data API requests until background startup finishes; serve shell and liveness at once."""

    def __init__(self, app, fastapi_app):
        self.app, self.fastapi_app = app, fastapi_app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            path = scope.get("path", "")
            is_api = path == "/api" or path.startswith("/api/")
            is_always_ready = path == "/api/health/live" or path == "/api/live" or path.startswith("/api/live/")
            if is_api and not is_always_ready:
                ready = getattr(self.fastapi_app.state, "ready_event", None)
                if ready is not None and not ready.is_set():
                    await ready.wait()
                if getattr(self.fastapi_app.state, "boot_error", None) is not None:
                    body = json.dumps({
                        "detail": "Service unavailable: demo state failed to initialize",
                        "error": "startup_failed",
                    }).encode()
                    await send({
                        "type": "http.response.start",
                        "status": 503,
                        "headers": [
                            (b"content-type", b"application/json"),
                            (b"content-length", str(len(body)).encode()),
                            (b"retry-after", b"5"),
                        ],
                    })
                    await send({"type": "http.response.body", "body": body})
                    return
        await self.app(scope, receive, send)


def create_app(settings: Settings | None = None):
    settings = settings or Settings()
    logging.basicConfig(level=settings.log_level.upper())
    catch_all_route = None

    def _register_api_routers(app, modules):
        if app.state._routers_loaded:
            return
        # Insert API routes ahead of the SPA catch-all route atomically on the event loop.
        if catch_all_route is not None and catch_all_route in app.router.routes:
            app.router.routes.remove(catch_all_route)
        try:
            for module in modules:
                app.include_router(module.router, prefix="/api", tags=[module.__name__.rsplit(".", 1)[-1]])
        finally:
            if catch_all_route is not None and catch_all_route not in app.router.routes:
                app.router.routes.append(catch_all_route)
        app.openapi_schema = None
        app.state._routers_loaded = True

    @asynccontextmanager
    async def lifespan(app):
        app.state.settings = settings
        app.state.request_lock = asyncio.Lock()
        app.state.ready_event = asyncio.Event()
        app.state._boot_done = threading.Event()
        app.state.boot_error = None
        app.state._routers_loaded = False

        created = []
        rollover_task = None
        warmup_task = None

        def _load_modules_and_demo():
            modules = [importlib.import_module(f"{__package__}.routes.{name}") for name in _API_ROUTE_MODULES]
            state = _demo_state_cls()(settings)
            created.append(state)
            return modules, state

        async def _boot():
            nonlocal rollover_task, warmup_task
            try:
                modules, state = await asyncio.to_thread(_load_modules_and_demo)
                state.webhook_lock = app.state.request_lock
                _register_api_routers(app, modules)
                app.state.demo = state
                rollover_task = asyncio.create_task(rollover(app))
                if settings.sensitivity_warmup and state.sensitivity(compute=False) is None:
                    # Outside the request lock; GET /api/schedule/sensitivity waits on the same run.
                    warmup_task = asyncio.create_task(asyncio.to_thread(state.sensitivity))
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                log.exception("Background DemoState startup failed")
                app.state.boot_error = exc
            finally:
                app.state.ready_event.set()
                app.state._boot_done.set()

        boot_task = asyncio.create_task(_boot())
        try:
            yield
        finally:
            if not boot_task.done():
                boot_task.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await boot_task
            if rollover_task is not None:
                rollover_task.cancel()
                with suppress(asyncio.CancelledError):
                    await rollover_task
            if warmup_task is not None:
                with suppress(Exception):
                    await warmup_task
            demo_state = app.state._state.get("demo")
            if demo_state is not None:
                demo_state.close()
            elif created:
                created[0].close()

    app = FastAPI(title="UrjaLens API", version=APP_VERSION, docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None, lifespan=lifespan)
    app.state = _AppState()

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        from .jsonsafe import jsonsafe
        return JSONResponse({"detail": jsonsafe(jsonable_encoder(exc.errors()))}, status_code=422)

    @app.exception_handler(SessionError)
    async def session_error(request, exc):
        return JSONResponse({"detail": exc.message, "error": exc.code, "header": SESSION_HEADER, "issue": "POST /api/demo/session"},
                            status_code=401, headers={"WWW-Authenticate": f'Session header="{SESSION_HEADER}"'})

    @app.get("/api/health/live", include_in_schema=True, tags=["health"])
    def live():
        # Liveness only: no request lock, no solver, no snapshot access.
        return {"status": "ok"}

    app.add_middleware(ReadinessGate, fastapi_app=app)
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    if settings.environment.lower() == "development":
        app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"], allow_methods=["GET", "POST"], allow_headers=["Content-Type", "X-Api-Key", SESSION_HEADER])
    app.add_middleware(BodyLimit, limit=MAX_BODY_BYTES)
    app.include_router(live_rooms.router, prefix="/api", tags=[live_rooms.__name__.rsplit(".", 1)[-1]])

    @app.api_route("/UrjaLens_Demo.mp4", methods=["GET", "HEAD"], include_in_schema=False)
    def demo_video():
        path = settings.web_dist / "UrjaLens_Demo.mp4"
        if not path.is_file():
            raise HTTPException(404, "Demo video unavailable")
        # Keep byte offsets stable for browser range requests and seeking.
        return FileResponse(path, media_type="video/mp4", headers={
            "Content-Encoding": "identity", "Cache-Control": "public, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        })

    @app.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def static(request: Request, path: str):
        if path == "api" or path.startswith("api/"):
            raise HTTPException(404, "API endpoint not found")
        root = settings.web_dist.resolve()
        target = (root / path).resolve()
        if not target.is_relative_to(root):
            raise HTTPException(404)
        if not target.is_file():
            target = root / "index.html"
        if not target.is_file():
            raise HTTPException(404, "Build web/dist to serve the dashboard")
        rel = target.relative_to(root).as_posix()
        headers = {**_STATIC_SECURITY_HEADERS, "Cache-Control": _cache_control(rel)}
        serve_path = target
        media_type = _media_type(target)
        if target.suffix.lower() not in (".br", ".gz"):
            br_path = target.with_name(target.name + ".br")
            gz_path = target.with_name(target.name + ".gz")
            has_br, has_gz = br_path.is_file(), gz_path.is_file()
            if has_br or has_gz:
                headers["Vary"] = "Accept-Encoding"
                accepted = _accepted_encodings(request.headers.get("accept-encoding", ""))
                if "br" in accepted and has_br:
                    serve_path = br_path
                    headers["Content-Encoding"] = "br"
                elif "gzip" in accepted and has_gz:
                    serve_path = gz_path
                    headers["Content-Encoding"] = "gzip"
        return FileResponse(serve_path, media_type=media_type, headers=headers)

    catch_all_route = app.router.routes[-1]
    return app


app = create_app()
