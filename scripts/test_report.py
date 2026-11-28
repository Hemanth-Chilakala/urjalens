"""Run the engine and API test suites and record the result for the Evidence page.

Usage (from the repo root):  python scripts/test_report.py
Writes docs/test_report.json, which the API serves at /api/validation -> tests.
The file is committed so the deployed image shows the result of a real run.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]


def run(suite: str) -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        xml = Path(tmp) / "junit.xml"
        cmd = [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", f"--basetemp={tmp}/bt", f"--junitxml={xml}"]
        proc = subprocess.run(cmd, cwd=ROOT / suite, capture_output=True, text=True)
        if not xml.exists():
            raise SystemExit(f"{suite}: pytest produced no report\n{proc.stdout[-2000:]}\n{proc.stderr[-2000:]}")
        root = ET.parse(xml).getroot()
        node = root if root.tag == "testsuite" else root.find("testsuite")
        total, failures, errors, skipped = (int(node.get(k, 0)) for k in ("tests", "failures", "errors", "skipped"))
        return dict(total=total, passed=total - failures - errors - skipped, failed=failures + errors, skipped=skipped,
                    seconds=round(float(node.get("time", 0)), 1))


def main() -> None:
    suites = {name: run(name) for name in ("engine", "api")}
    try:
        commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip() or None
    except OSError:
        commit = None
    report = dict(passed=sum(s["passed"] for s in suites.values()), total=sum(s["total"] for s in suites.values()),
                  failed=sum(s["failed"] for s in suites.values()), run_at=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
                  python=sys.version.split()[0], base_commit=commit, suites=suites)
    target = ROOT / "docs" / "test_report.json"
    target.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report))
    if report["failed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
