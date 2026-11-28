FROM node:22-slim AS web-build
WORKDIR /source
COPY . .
RUN if [ -f web/package.json ]; then cd web && npm ci && npm run build; fi; mkdir -p /source/web/dist

FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 ENVIRONMENT=production DB_PATH=/app/data/urjalens_demo.db URJALENS_ROOT=/app
WORKDIR /app
COPY engine /app/engine
COPY api /app/api
COPY data/public /app/data/public
COPY docs/test_report.json /app/docs/test_report.json
RUN pip install --no-cache-dir ./engine ./api && useradd --create-home --uid 1000 appuser && mkdir -p /app/data && chown -R appuser:appuser /app/data
COPY --from=web-build /source/web/dist /app/web/dist
USER appuser
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:'+os.getenv('PORT','7860')+'/api/health',timeout=4)"
CMD ["sh", "-c", "exec uvicorn urjalens_api.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
