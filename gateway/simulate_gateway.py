"""Stream deterministic current-minute twin samples through the real ingest API."""
import argparse
from datetime import date
import os
from pathlib import Path
import sys
import time
import httpx
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
from urjalens.config import DEFAULT
from urjalens.twin import generate


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://localhost:7860")
    parser.add_argument("--key", default=os.getenv("INGEST_API_KEY"))
    parser.add_argument("--speed", type=float, default=60, help="Seconds between current-minute samples (default 60)")
    parser.add_argument("--from", dest="start", help="Aware ISO start; catch up without posting future minutes")
    args = parser.parse_args(argv)
    if not args.key or args.speed <= 0:
        parser.error("Provide --key / INGEST_API_KEY and a positive --speed")
    endpoint = args.url.rstrip("/") + ("/ingest" if args.url.rstrip("/").endswith("/api") else "/api/ingest")
    day = date.fromisoformat(os.environ["DEMO_TODAY"]) if os.getenv("DEMO_TODAY") else pd.Timestamp.now(tz=DEFAULT.plant.timezone).date()
    ds = generate(DEFAULT, end_date=day)
    ts = pd.Timestamp(args.start) if args.start else pd.Timestamp.now(tz=DEFAULT.plant.timezone).floor("min")
    if ts.tzinfo is None or ts != ts.floor("min") or not ds.readings.index[0] <= ts <= ds.readings.index[-1]:
        parser.error("--from must be a minute-aligned aware ISO timestamp in the twin range")
    try:
        with httpx.Client(timeout=15) as client:
            while True:
                now = pd.Timestamp.now(tz=DEFAULT.plant.timezone).floor("min")
                if now.date() != day and not os.getenv("DEMO_TODAY"):
                    day = now.date()
                    ds = generate(DEFAULT, end_date=day)
                if ts <= now and ts in ds.readings.index:
                    sample = ds.readings.loc[ts]
                    if sample.isna().any():
                        print(f"{ts.isoformat()} meter gap; no reading transmitted", flush=True)
                        ts += pd.Timedelta(minutes=1)
                        time.sleep(args.speed)
                        continue
                    row = {"ts": ts.isoformat(), **sample.to_dict()}
                    try:
                        response = client.post(endpoint, headers={"X-Api-Key": args.key}, json={"gateway_id": "twin-gateway", "readings": [row]})
                        response.raise_for_status()
                        print(f"{ts.isoformat()} accepted={response.json()['accepted']}", flush=True)
                        ts += pd.Timedelta(minutes=1)
                    except httpx.HTTPError as exc:
                        print(f"Delivery failed ({type(exc).__name__}); retrying same minute", file=sys.stderr)
                time.sleep(args.speed)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
