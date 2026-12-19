"""Meta WhatsApp test-number lab. See docs/META_LAB.md.

Usage (from the repo root):
  python scripts/meta_lab.py check                       # env presence/format, no network
  python scripts/meta_lab.py preflight --live [--waba-id ID]   # read-only Graph GETs
  python scripts/meta_lab.py simulate --scenarios        # signed webhook checks, mock Graph
  python scripts/meta_lab.py simulate                    # interactive signed-webhook chat
  python scripts/meta_lab.py sign --file body.json       # X-Hub-Signature-256 for a body

No command sends a WhatsApp message. ``simulate`` uses fake credentials and a
mock Graph transport; ``preflight`` refuses anything but HTTPS GET to Graph.
Exit codes: 0 ok, 1 a check failed, 2 usage / opt-in missing.
"""
from __future__ import annotations

import argparse
from datetime import date
import os
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
for extra in (ROOT / "engine", ROOT / "api"):
    if str(extra) not in sys.path:
        sys.path.insert(0, str(extra))

from urjalens_api import meta_lab as lab  # noqa: E402

HELP = """Type a message to send it as a signed webhook from the lab phone.
  /button <id>        tap an interactive reply button (e.g. /button menu)
  /template <payload> tap a template quick reply (e.g. /template brief)
  /receipt [s ...]    send delivery/read receipts (default: sent delivered read)
  /unsigned <text>    send without a signature (expect 401)
  /graph <mode>       mock Graph answer: ok | expired_token | not_allowed | timeout
  /scenarios          run every scenario
  /help, /quit"""


def _print_checks(checks) -> int:
    print(lab.format_checks(checks))
    return 1 if any(c.failed for c in checks) else 0


def cmd_check(args) -> int:
    print("Configuration (values are never printed):")
    return _print_checks(lab.config_checks(os.environ))


def cmd_preflight(args) -> int:
    if not args.live:
        print("Refusing: the preflight calls the real Graph API with WHATSAPP_TOKEN.\n"
              "It only sends GET requests (no message is sent). Re-run with --live to opt in.", file=sys.stderr)
        return 2
    checks = lab.live_preflight(os.environ, api_version=args.api_version, waba_id=args.waba_id, timeout=args.timeout)
    checks.insert(0, lab.version_check(args.api_version, date.today()))
    return _print_checks(checks)


def cmd_sign(args) -> int:
    secret = lab.LAB_APP_SECRET if args.lab_secret else os.environ.get("WHATSAPP_APP_SECRET", "")
    if not secret:
        print("WHATSAPP_APP_SECRET is not set (or pass --lab-secret)", file=sys.stderr)
        return 2
    raw = sys.stdin.buffer.read() if args.file == "-" else Path(args.file).read_bytes()
    print(lab.sign(raw, secret))
    return 0


def _show(delivery) -> None:
    print(f"<- webhook {delivery.status_code} {delivery.ack if delivery.ack is not None else ''}".rstrip())
    for reply in delivery.replies:
        print("bot> " + reply.replace("\n", "\n     "))
    for line in delivery.logs:
        print("log: " + line)


def interactive(session, stdin=None) -> int:
    stdin = stdin or sys.stdin
    print(HELP)
    for line in stdin:
        line = line.strip()
        if not line:
            continue
        command, _, rest = line.partition(" ")
        rest = rest.strip()
        try:
            if command in ("/quit", "/exit"):
                break
            if command == "/help":
                print(HELP)
            elif command == "/button" and rest:
                _show(session.tap_button(rest))
            elif command == "/template" and rest:
                _show(session.tap_template(rest))
            elif command == "/receipt":
                _show(session.receipt(rest.split() or ("sent", "delivered", "read")))
            elif command == "/unsigned" and rest:
                _show(session.post(lab.text_payload(rest), signature=None))
            elif command == "/graph" and rest in lab.GRAPH_MODES:
                session.recorder.mode = rest
                print(f"mock Graph mode: {rest}")
            elif command == "/scenarios":
                _print_checks(lab.run_scenarios(session))
            elif command.startswith("/"):
                print("unknown or incomplete command; /help")
            else:
                _show(session.send_text(line))
        except Exception as exc:  # keep the session alive
            print(f"error: {type(exc).__name__}: {exc}")
    return 0


def cmd_simulate(args) -> int:
    context = tempfile.TemporaryDirectory(prefix="meta-lab-") if not args.workdir else None
    workdir = args.workdir or context.name
    try:
        print(f"Building the demo app in {workdir} (first build can take a while)...", file=sys.stderr)
        with lab.MetaLab(workdir, demo_today=args.demo_today, demo_at=args.demo_at, graph_mode=args.graph_mode) as session:
            if args.scenarios or args.only:
                return _print_checks(lab.run_scenarios(session, args.only))
            return interactive(session)
    finally:
        if context is not None:
            context.cleanup()


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="meta_lab", description=__doc__.split("\n")[0])
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("check", help="report WhatsApp settings (presence and format only)").set_defaults(run=cmd_check)
    pre = sub.add_parser("preflight", help="read-only Graph API calls with the configured token")
    pre.add_argument("--live", action="store_true", help="opt in to real Graph API GET requests")
    pre.add_argument("--waba-id", help="WhatsApp Business Account ID: also check the webhook app subscription")
    pre.add_argument("--api-version", default=lab.EFFECTIVE_GRAPH_VERSION, help="Graph version (default: the adapter's)")
    pre.add_argument("--timeout", type=float, default=10.0)
    pre.set_defaults(run=cmd_preflight)
    sim = sub.add_parser("simulate", help="in-process signed webhooks with a mock Graph transport")
    sim.add_argument("--scenarios", action="store_true", help="run every scenario and exit")
    sim.add_argument("--only", nargs="+", choices=lab.SCENARIOS, help="run selected scenarios and exit")
    sim.add_argument("--graph-mode", default="ok", choices=lab.GRAPH_MODES)
    sim.add_argument("--workdir", help="keep the lab database and engine cache here (default: a temp dir)")
    sim.add_argument("--demo-today", default=os.getenv("DEMO_TODAY") or None)
    sim.add_argument("--demo-at", default=os.getenv("DEMO_AT") or None)
    sim.set_defaults(run=cmd_simulate)
    sig = sub.add_parser("sign", help="print X-Hub-Signature-256 for a raw body (file or - for stdin)")
    sig.add_argument("--file", required=True)
    sig.add_argument("--lab-secret", action="store_true", help="sign with the lab's fake secret instead of WHATSAPP_APP_SECRET")
    sig.set_defaults(run=cmd_sign)
    return p


def main(argv=None) -> int:
    args = parser().parse_args(argv)
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())
