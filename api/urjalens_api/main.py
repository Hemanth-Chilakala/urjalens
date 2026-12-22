"""One-process demo API, background IST rollover and optional bundled SPA."""
import asyncio
from contextlib import asynccontextmanager, suppress
import json
import logging
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from .demo import DemoState, TZ
from .settings import APP_VERSION, Settings
from .jsonsafe import jsonsafe
from .routes import actions, carbon, demo, health, heats, impact, ingest, mv, overview, plant, renewables, schedule, timeseries, validation, whatsapp
from .routes.common import SESSION_HEADER, SessionError

log = logging.getLogger(__name__)
# Assumption: the largest legitimate body is a 2,000-row ingest batch (about 0.7 MB).
MAX_BODY_BYTES = 2 * 1024 * 1024


async def rebuild_for_date(app, current):
    """Build without holding the request lock; publish one complete snapshot."""
    old = app.state.demo
    replacement = await asyncio.to_thread(DemoState, old.settings, current)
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
        current = pd.Timestamp.now(tz=TZ).date()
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


def create_app(settings: Settings | None = None):
    settings = settings or Settings()
    logging.basicConfig(level=settings.log_level.upper())

    @asynccontextmanager
    async def lifespan(app):
        app.state.settings = settings
        app.state.request_lock = asyncio.Lock()
        app.state.demo = await asyncio.to_thread(DemoState, settings)
        app.state.demo.webhook_lock = app.state.request_lock
        task = asyncio.create_task(rollover(app))
        warmup = None
        if settings.sensitivity_warmup and app.state.demo.sensitivity(compute=False) is None:
            # Outside the request lock; GET /api/schedule/sensitivity waits on the same run.
            warmup = asyncio.create_task(asyncio.to_thread(app.state.demo.sensitivity))
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
            if warmup is not None:
                with suppress(Exception):
                    await warmup
            app.state.demo.close()

    app = FastAPI(title="UrjaLens API", version=APP_VERSION, docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None, lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        return JSONResponse({"detail": jsonsafe(jsonable_encoder(exc.errors()))}, status_code=422)

    @app.exception_handler(SessionError)
    async def session_error(request, exc):
        return JSONResponse({"detail": exc.message, "error": exc.code, "header": SESSION_HEADER, "issue": "POST /api/demo/session"},
                            status_code=401, headers={"WWW-Authenticate": f'Session header="{SESSION_HEADER}"'})

    @app.get("/api/health/live", include_in_schema=True, tags=["health"])
    def live():
        # Liveness only: no request lock, no solver, no snapshot access.
        return {"status": "ok"}

    app.add_middleware(GZipMiddleware, minimum_size=1024)
    if settings.environment.lower() == "development":
        app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"], allow_methods=["GET", "POST"], allow_headers=["Content-Type", "X-Api-Key", SESSION_HEADER])
    app.add_middleware(BodyLimit, limit=MAX_BODY_BYTES)
    for module in (health, plant, overview, timeseries, heats, actions, schedule, mv, carbon, renewables, impact, validation, ingest, whatsapp, demo):
        app.include_router(module.router, prefix="/api", tags=[module.__name__.rsplit(".", 1)[-1]])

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

    @app.get("/{path:path}", include_in_schema=False)
    def static(path: str):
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
        return FileResponse(target, headers={"X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"})
    return app


app = create_app()
