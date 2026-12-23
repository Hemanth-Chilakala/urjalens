"""Run the engine, API (including bot), gateway and browser unit suites for Evidence.

Usage (from the repo root):  python scripts/test_report.py
Writes docs/test_report.json, which the API serves at /api/validation -> tests.
The file is committed so the deployed image shows the result of a real run. It
records the git commit (and whether the working tree had uncommitted changes)
and the counts per suite.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
# name -> (working directory, extra pytest arguments)
SUITES = {
    "engine": ("engine", []),
    "api": ("api", []),
    "gateway": (".", ["gateway/tests"]),
}


def parts(name: str) -> list[tuple[str, list[str]]]:
    """One pytest process per test file (each has its own temporary directory), so files run in parallel."""
    cwd, extra = SUITES[name]
    folder = ROOT / cwd / (extra[0] if extra else "tests")
    files = sorted(p for p in folder.rglob("test_*.py"))
    return [(name, [str(p.relative_to(ROOT / cwd))]) for p in files]


def merge(name: str, results: list[dict]) -> dict:
    cwd, extra = SUITES[name]
    out = {k: sum(r[k] for r in results) for k in ("total", "passed", "failed", "skipped")}
    # Added test time over the files, not wall time.
    return dict(**out, seconds=round(sum(r["seconds"] for r in results), 1), files=len(results),
                command=" ".join(["pytest", *extra]) + f"  (cwd {cwd}/, one process per file)")


def run(name: str, extra: list[str]) -> dict:
    cwd = SUITES[name][0]
    with tempfile.TemporaryDirectory() as tmp:
        xml = Path(tmp) / "junit.xml"
        cmd = [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", f"--basetemp={tmp}/bt", f"--junitxml={xml}", *extra]
        proc = subprocess.run(cmd, cwd=ROOT / cwd, capture_output=True, text=True)
        if proc.returncode or not xml.exists():
            raise SystemExit(f"{name}: pytest produced no report\n{proc.stdout[-2000:]}\n{proc.stderr[-2000:]}")
        root = ET.parse(xml).getroot()
        nodes = [root] if root.tag == "testsuite" else root.findall("testsuite")
        total, failures, errors, skipped = (sum(int(n.get(k, 0)) for n in nodes) for k in ("tests", "failures", "errors", "skipped"))
        seconds = sum(float(n.get("time", 0)) for n in nodes)
        return dict(total=total, passed=total - failures - errors - skipped, failed=failures + errors, skipped=skipped,
                    seconds=seconds)


def run_web() -> dict:
    web = ROOT / "web"
    tests = sorted(str(path.relative_to(web)) for pattern in
                   ("tests/*.ts", "src/*/*.test.mjs", "src/lab/lab.test.ts") for path in web.glob(pattern))
    proc = subprocess.run(["node", "--experimental-strip-types", "--test", "--test-reporter=tap", *tests],
                          cwd=web, capture_output=True, text=True, encoding="utf-8")
    stats = dict(re.findall(r"^# (tests|pass|fail|skipped|duration_ms) ([0-9.]+)", proc.stdout, re.M))
    if proc.returncode or not stats.get("tests") or int(stats["tests"]) == 0:
        failing = "\n".join(re.findall(r"^\s*not ok .*(?:\n(?!\s*(?:not )?ok ).*){0,20}", proc.stdout, re.M))
        raise SystemExit(f"Web tests failed\n{failing}\n{proc.stdout[-2000:]}\n{proc.stderr[-2000:]}")
    return dict(total=int(stats["tests"]), passed=int(stats["pass"]), failed=int(stats["fail"]),
                skipped=int(stats["skipped"]), seconds=round(float(stats["duration_ms"]) / 1000, 1),
                command="node --test tests/*.ts src/*/*.test.mjs src/lab/lab.test.ts (cwd web/)")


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
    from concurrent.futures import ThreadPoolExecutor
    # Suites use isolated temporary directories. Limit concurrency on small machines.
    workers = max(2, min(12, (os.cpu_count() or 4) * 3 // 4))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        web = pool.submit(run_web)
        pending = {name: [pool.submit(run, *part) for part in parts(name)] for name in SUITES}
        suites = {name: merge(name, [t.result() for t in tasks]) for name, tasks in pending.items()}
        suites["web"] = web.result()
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
