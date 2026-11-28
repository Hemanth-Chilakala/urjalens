"""One-process demo API, background IST rollover and optional bundled SPA."""
import asyncio
from contextlib import asynccontextmanager, suppress
import logging
from pathlib import Path
import pandas as pd
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from .demo import DemoState, TZ
from .settings import Settings
from .jsonsafe import jsonsafe
from .routes import actions, carbon, demo, health, heats, impact, ingest, mv, overview, plant, renewables, schedule, timeseries, validation, whatsapp

log = logging.getLogger(__name__)


async def rebuild_for_date(app, current):
    """Build without holding the request lock; publish one complete snapshot."""
    old = app.state.demo
    replacement = await asyncio.to_thread(DemoState, old.settings, current)
    replacement.webhook_lock = app.state.request_lock
    async with app.state.request_lock:
        app.state.demo = replacement
        app.state.retired.append(old)
    log.info("Atomically switched demo to %s", current)


async def rollover(app):
    while True:
        await asyncio.sleep(30)
        s = app.state.demo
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
                await asyncio.to_thread(s.store.append_readings, [{"ts": now.isoformat(), **s.dataset.readings.loc[now].to_dict()}])


def create_app(settings: Settings | None = None):
    settings = settings or Settings()
    logging.basicConfig(level=settings.log_level.upper())

    @asynccontextmanager
    async def lifespan(app):
        app.state.settings = settings
        app.state.request_lock = asyncio.Lock()
        app.state.retired = []
        app.state.demo = await asyncio.to_thread(DemoState, settings)
        app.state.demo.webhook_lock = app.state.request_lock
        task = asyncio.create_task(rollover(app))
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
            for state in [app.state.demo, *app.state.retired]:
                state.store.close()

    app = FastAPI(title="UrjaLens API", version="0.2.0", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None, lifespan=lifespan)
    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        return JSONResponse({"detail": jsonsafe(jsonable_encoder(exc.errors()))}, status_code=422)
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    if settings.environment.lower() == "development":
        app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"], allow_methods=["GET", "POST"], allow_headers=["Content-Type", "X-Api-Key", "X-Demo-Session"])
    for module in (health, plant, overview, timeseries, heats, actions, schedule, mv, carbon, renewables, impact, validation, ingest, whatsapp, demo):
        app.include_router(module.router, prefix="/api", tags=[module.__name__.rsplit(".", 1)[-1]])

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
