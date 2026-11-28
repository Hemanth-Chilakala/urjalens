"""Reproducible demo build, test evidence and headline report."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(os.getenv("URJALENS_ROOT", str(Path(__file__).resolve().parents[2])))


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python -m urjalens")
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("build-demo", help="Build the API's demo database and result cache")
    build.add_argument("--today")
    build.add_argument("--db")
    commands.add_parser("validate", help="Run engine/API pytest suites and save data/test_report.json")
    commands.add_parser("report", help="Print calculated Round-1, uncertainty and validation headlines")
    args = parser.parse_args(argv)
    # Supports a source checkout before installing the optional API package.
    sys.path.insert(0, str(ROOT / "api"))
    if args.command == "validate":
        return validate()
    from urjalens_api.demo import DemoState
    from urjalens_api.settings import Settings
    from urjalens_api.jsonsafe import jsonsafe
    settings = Settings()
    if getattr(args, "db", None):
        settings.db_path = args.db
    if getattr(args, "today", None):
        settings.demo_today = args.today
    state = DemoState(settings)
    try:
        if args.command == "build-demo":
            print(json.dumps(dict(db=state.settings.db_path, today=str(state.today), warm=state.warm, startup_ms=state.startup_ms), indent=2))
        else:
            result = dict(tn_ht=state.tn["summary"], tn_ht_conservative={k: v for k, v in state.tn["conservative"].items() if k != "measures"},
                round1=state.round1["summary"], conservative=state.round1["conservative"], monte_carlo={k: v for k, v in state.mc.items() if k not in ("histogram", "inputs")},
                mv_verified={k: v for k, v in state.verified.items() if k not in ("series", "model")}, detection=state.detection, detectives=state.detective_scores,
                uci=dict(dataset=state.uci["dataset"], mv={k: state.uci["mv"][k] for k in ("features", "n", "r2", "cv_rmse", "nmbe", "ashrae", "provenance", "note")}))
            print(json.dumps(jsonsafe(result), indent=2, ensure_ascii=True, allow_nan=False))
    finally:
        state.store.close()
    return 0


def validate():
    suites = {}
    env = dict(os.environ)
    env["DEMO_TODAY"] = "2026-11-02"
    env["PYTHONPATH"] = os.pathsep.join([str(ROOT / "api"), str(ROOT / "engine"), env.get("PYTHONPATH", "")])
    with tempfile.TemporaryDirectory(prefix="urjalens-validation-") as temp:
        for name in ("engine", "api"):
            xml = Path(temp) / f"{name}.xml"
            result = subprocess.run([sys.executable, "-m", "pytest", "-q", f"--junitxml={xml}", f"--basetemp={Path(temp) / name}"], cwd=ROOT / name, env=env)
            if xml.exists():
                tree = ET.parse(xml)
                nodes = tree.getroot().findall("testsuite")
                total = sum(int(n.get("tests", 0)) for n in nodes)
                failed = sum(int(n.get("failures", 0)) + int(n.get("errors", 0)) for n in nodes)
                skipped = sum(int(n.get("skipped", 0)) for n in nodes)
                suites[name] = dict(passed=total - failed - skipped, failed=failed, total=total, skipped=skipped, exit_code=result.returncode)
            else:
                suites[name] = dict(passed=0, failed=1, total=1, exit_code=result.returncode)
    report = dict(passed=sum(v["passed"] for v in suites.values()), failed=sum(v["failed"] for v in suites.values()), total=sum(v["total"] for v in suites.values()), run_at=datetime.now(timezone.utc).isoformat(), suites=suites)
    target = ROOT / "data" / "test_report.json"
    target.parent.mkdir(exist_ok=True)
    target.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return int(any(v["exit_code"] != 0 for v in suites.values()))
