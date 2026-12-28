FROM node:22-slim AS web-build
WORKDIR /source
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci
COPY docs/paired_holds.json docs/peak_holdout.json docs/peak_holdout_2.json docs/cluster_case.json ./docs/
COPY web ./web
RUN cd web && npm run build && node -e '\
  const fs = require("fs"), path = require("path"), zlib = require("zlib"); \
  const exts = new Set([".js", ".css", ".html", ".svg", ".json", ".webmanifest"]); \
  function walk(dir) { \
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) { \
      const p = path.join(dir, ent.name); \
      if (ent.isDirectory()) walk(p); \
      else if (exts.has(path.extname(p))) { \
        const raw = fs.readFileSync(p); \
        if (raw.length < 512) continue; \
        const gz = zlib.gzipSync(raw, { level: 9 }); \
        if (gz.length < raw.length) fs.writeFileSync(p + ".gz", gz); \
        const br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }); \
        if (br.length < raw.length) fs.writeFileSync(p + ".br", br); \
      } \
    } \
  } \
  walk("/source/web/dist"); \
'

FROM python:3.12-slim AS runtime
# DEMO_AT pins the frozen demo clock (e.g. 2026-11-28T20:05:00+05:30). When it is set
# at build time and PREBUILD_CACHE=1, the demo snapshot, sensitivity table and default
# overview payload are baked into the image, so a cold start loads them instead of
# rebuilding the twin or solving on first request.
# Without DEMO_AT (or with PREBUILD_CACHE=0) the image still works and builds on start.
ARG DEMO_AT=""
ARG PREBUILD_CACHE=1
ENV PYTHONUNBUFFERED=1 ENVIRONMENT=production URJALENS_ROOT=/app \
    DATA_DIR=/app/data DEMO_AT=${DEMO_AT}
WORKDIR /app
COPY engine /app/engine
COPY api /app/api
# Install engine+api, drop unused matplotlib stack and package test suites, then
# precompile all bytecode so cold starts never pay Python bytecode compilation cost.
RUN pip install --no-cache-dir ./engine ./api \
    && pip uninstall -y matplotlib fonttools kiwisolver contourpy cycler pyparsing \
    && rm -rf /app/engine /app/api \
        /usr/local/lib/python3.12/site-packages/pandas/tests \
        /usr/local/lib/python3.12/site-packages/numpy/*/tests \
        /usr/local/lib/python3.12/site-packages/scipy/*/tests \
        /usr/local/lib/python3.12/site-packages/scipy/*/*/tests \
    && python -m compileall -q -j 0 /usr/local/lib/python3.12/site-packages \
    && useradd --create-home --uid 1000 appuser \
    && mkdir -p /app/data && chown -R appuser:appuser /app/data
# Disable runtime .pyc writes only after build-time precompilation is complete.
ENV PYTHONDONTWRITEBYTECODE=1
COPY data/public /app/data/public
COPY docs/test_report.json /app/docs/test_report.json
COPY --from=web-build /source/web/dist /app/web/dist
USER appuser
RUN if [ -n "$DEMO_AT" ] && [ "$PREBUILD_CACHE" = "1" ]; then python -m urjalens_api.demo; else echo "Demo cache prebuild skipped"; fi
# Cloud Run sets PORT (8080); elsewhere the default is 7860.
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:'+os.getenv('PORT','7860')+'/api/health/live',timeout=4)"
CMD ["sh", "-c", "exec uvicorn urjalens_api.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
