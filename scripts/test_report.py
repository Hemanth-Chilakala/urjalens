"""Run the engine, API and bot test suites and record the result for the Evidence page.

Usage (from the repo root):  python scripts/test_report.py
Writes docs/test_report.json, which the API serves at /api/validation -> tests.
The file is committed so the deployed image shows the result of a real run. It
records the git commit (and whether the working tree had uncommitted changes)
and the counts per suite.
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
# name -> (working directory, extra pytest arguments)
SUITES = {
    "engine": ("engine", []),
    "api": ("api", ["--ignore=tests/bot"]),
    "bot": ("api", ["tests/bot"]),
}


def run(name: str) -> dict:
    cwd, extra = SUITES[name]
    with tempfile.TemporaryDirectory() as tmp:
        xml = Path(tmp) / "junit.xml"
        cmd = [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", f"--basetemp={tmp}/bt", f"--junitxml={xml}", *extra]
        proc = subprocess.run(cmd, cwd=ROOT / cwd, capture_output=True, text=True)
        if not xml.exists():
            raise SystemExit(f"{name}: pytest produced no report\n{proc.stdout[-2000:]}\n{proc.stderr[-2000:]}")
        root = ET.parse(xml).getroot()
        nodes = [root] if root.tag == "testsuite" else root.findall("testsuite")
        total, failures, errors, skipped = (sum(int(n.get(k, 0)) for n in nodes) for k in ("tests", "failures", "errors", "skipped"))
        seconds = sum(float(n.get("time", 0)) for n in nodes)
        return dict(total=total, passed=total - failures - errors - skipped, failed=failures + errors, skipped=skipped,
                    seconds=round(seconds, 1), command=" ".join(["pytest", *extra]) + f"  (cwd {cwd}/)")


def git(*args: str) -> str | None:
    try:
        proc = subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.SubprocessError):
        return None
    return proc.stdout.strip() if proc.returncode == 0 else None


def source_revision() -> dict:
    """Commit, branch and dirty flag from git, or from .source_revision.json written by
    the copy step when the tree was synced without its .git directory."""
    commit = git("rev-parse", "--short", "HEAD")
    if commit:
        status = git("status", "--porcelain", "--untracked-files=no")
        return dict(commit=commit, branch=git("rev-parse", "--abbrev-ref", "HEAD"),
                    dirty=bool(status) if status is not None else None)
    try:
        data = json.loads((ROOT / ".source_revision.json").read_text(encoding="utf-8"))
        return dict(commit=data.get("commit"), branch=data.get("branch"), dirty=data.get("dirty"))
    except (OSError, ValueError):
        return dict(commit=None, branch=None, dirty=None)


def main() -> None:
    suites = {name: run(name) for name in SUITES}
    rev = source_revision()
    report = dict(passed=sum(s["passed"] for s in suites.values()), total=sum(s["total"] for s in suites.values()),
                  failed=sum(s["failed"] for s in suites.values()), run_at=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
                  python=sys.version.split()[0], base_commit=rev["commit"],
                  branch=rev["branch"], dirty=rev["dirty"],
                  label="Recorded internal test run", suites=suites)
    target = ROOT / "docs" / "test_report.json"
    target.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report))
    if report["failed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
