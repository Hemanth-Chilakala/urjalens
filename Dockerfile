FROM node:22-slim AS web-build
WORKDIR /source
COPY . .
RUN if [ -f web/package.json ]; then cd web && npm ci && npm run build; fi; mkdir -p /source/web/dist

FROM python:3.12-slim AS runtime
# DEMO_AT pins the frozen demo clock (e.g. 2026-11-28T20:05:00+05:30). When it is set
# at build time and PREBUILD_CACHE=1, the demo snapshot and engine cache are baked
# into the image, so a cold start loads them instead of rebuilding the twin.
# Without DEMO_AT (or with PREBUILD_CACHE=0) the image still works and builds on start.
ARG DEMO_AT=""
ARG PREBUILD_CACHE=1
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 ENVIRONMENT=production URJALENS_ROOT=/app \
    DATA_DIR=/app/data DEMO_AT=${DEMO_AT}
WORKDIR /app
COPY engine /app/engine
COPY api /app/api
COPY data/public /app/data/public
COPY docs/test_report.json /app/docs/test_report.json
RUN pip install --no-cache-dir ./engine ./api && useradd --create-home --uid 1000 appuser && mkdir -p /app/data && chown -R appuser:appuser /app/data
COPY --from=web-build /source/web/dist /app/web/dist
USER appuser
RUN if [ -n "$DEMO_AT" ] && [ "$PREBUILD_CACHE" = "1" ]; then python -m urjalens_api.demo; else echo "Demo cache prebuild skipped"; fi
# Cloud Run sets PORT (8080); elsewhere the default is 7860.
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:'+os.getenv('PORT','7860')+'/api/health/live',timeout=4)"
CMD ["sh", "-c", "exec uvicorn urjalens_api.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
