# Meta WhatsApp test-number lab

`scripts/meta_lab.py` (code in `api/urjalens_api/meta_lab.py`, tests in `api/tests/test_meta_lab.py`) prepares and rehearses a connection between the UrjaLens bot and a Meta WhatsApp Cloud API **test number**. It does not deploy anything. No command in it sends a WhatsApp message.

**Status.** The lab and its automated tests exist. No real phone test has been run: that needs the operator's own Meta app, test number and approval, and is described below as a manual procedure.

## Safety properties

| Command | Network | Credentials it reads | What it can change |
|---|---|---|---|
| `check` | none | `WHATSAPP_*`, `PUBLIC_DEMO`, `HEAT_LOG_WRITES` from the environment; prints presence, length and format only | nothing |
| `preflight --live` | HTTPS **GET** to `graph.facebook.com` only | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | nothing (a guard transport raises on any other method, scheme or host before a request leaves) |
| `simulate` | none | none: fixed fake lab credentials | a temporary lab database |
| `sign` | none | `WHATSAPP_APP_SECRET`, or the lab secret with `--lab-secret` | nothing |

- `simulate` builds the real FastAPI app in-process with explicit `Settings` (fake token, fake phone number ID, `PUBLIC_DEMO=0`, `HEAT_LOG_WRITES=0`), so real `WHATSAPP_*` values in the shell never reach it. The bot's outbound Graph client is swapped for an `httpx.MockTransport` that records each request.
- Without `--live`, `preflight` exits with code 2 and makes no request.
- Graph error output keeps the HTTP status, error code, subcode, type and `fbtrace_id`, and drops Meta's message text. Tokens and secrets are redacted from every detail line. The business phone number is masked to its last four digits.
- The public-demo guard is unchanged: with `PUBLIC_DEMO=1` both webhook routes return 403, and a scenario checks it.

## Commands (Linux, from the repository root)

```bash
python -m venv .venv && . .venv/bin/activate
pip install -e engine -e "api[dev]"

# Automated tests for the lab (builds one demo app; no network)
cd api && python -m pytest tests/test_meta_lab.py -q && cd ..

# Existing webhook and adapter tests, to confirm nothing regressed
cd api && python -m pytest tests/bot/test_webhook.py tests/test_api.py -k "webhook or bot_adapter" -q && cd ..

# 1. Configuration report (exit 1 if a setting would break the webhook)
python scripts/meta_lab.py check

# 2. Signed-webhook scenarios on the mock transport (exit 1 on any failure)
python scripts/meta_lab.py simulate --scenarios --demo-today 2026-11-02
python scripts/meta_lab.py simulate --only signed_text receipts graph_expired_token

# 3. Interactive simulation: type messages, tap buttons, send receipts
python scripts/meta_lab.py simulate --demo-today 2026-11-02 --workdir /tmp/meta-lab

# 4. Signature for a hand-written body, e.g. to curl a local server
python scripts/meta_lab.py sign --file body.json --lab-secret

# 5. Real, read-only Graph preflight (needs the operator's token; opt-in)
WHATSAPP_TOKEN=... WHATSAPP_PHONE_ID=... python scripts/meta_lab.py preflight --live --waba-id <WABA_ID>
```

The first `simulate` builds the digital twin (`api/README.md` records about 19 s for a cold `DemoState`). `--workdir` keeps the lab database and engine cache between runs.

### Scenarios

| Scenario | Expectation |
|---|---|
| `verify_ok`, `verify_bad` | `GET /api/whatsapp/webhook` echoes `hub.challenge` for the right verify token, 403 otherwise |
| `unsigned`, `bad_signature`, `tampered_body` | 401 and no Graph request |
| `signed_text` | 200 `{"status":"ok","duplicates":0}`; each Graph send is a POST to `https://graph.facebook.com/v21.0/<phone_id>/messages` with the bearer token, addressed to the sender; the message ID is marked done; the conversation is logged in the server-side `whatsapp` session |
| `retry_duplicate` | Meta's retry of the same message ID returns `duplicates: 1` and sends nothing |
| `interactive_reply`, `template_reply` | a `button_reply` tap and a template quick reply (`type: "button"`) reach the bot |
| `receipts` | `sent`/`delivered`/`read` status callbacks are acknowledged and never reach the bot |
| `invalid_json`, `oversized` | 422; 413 above 128 KiB |
| `graph_expired_token`, `graph_not_allowed`, `graph_timeout` | Graph 401 (code 190), 400 (code 131030) and a read timeout: the webhook still acknowledges 200, the failure is logged by status or exception type, and no credential appears in the logs |
| `no_app_secret` | 503: the webhook fails closed |
| `no_token` | handled, delivery skipped |
| `public_demo_guard` | GET and POST return 403 with `PUBLIC_DEMO=1` |

Interactive commands: plain text sends a signed text message; `/button <id>`, `/template <payload>`, `/receipt [statuses]`, `/unsigned <text>`, `/graph ok|expired_token|not_allowed|timeout`, `/scenarios`, `/quit`.

### Preflight checks

- `GET /{version}/{phone_id}?fields=display_phone_number,verified_name,quality_rating` shows that the token can read the test number.
- With `--waba-id`, `GET /{version}/{waba_id}/subscribed_apps` warns when no app is subscribed, because webhook events would then not arrive.
- Error hints cover codes 190 (expired or invalid token), 100 (wrong ID), 10/200 (missing permission), 4 and 80007 (rate limits), 131030 (recipient not on the test number's allowed list), 131047 (24-hour window closed) and 133010 (number not registered).

## Real test-number procedure (manual, needs the operator's approval)

Do these steps only with your own Meta developer account, on a machine you control, after deciding to message your own phone. The lab does not automate them.

1. In the Meta App Dashboard, add the WhatsApp product. Note the test number's **phone number ID**, the **WhatsApp Business Account ID** and a **temporary access token**, which expires after about 24 hours. Add your phone to the test number's allowed recipient list; sends to other numbers fail with code 131030.
2. Export `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_APP_SECRET` (App settings, Basic) and a `WHATSAPP_VERIFY_TOKEN` of your choice. Keep `PUBLIC_DEMO=0` and `HEAT_LOG_WRITES=0`. Do not commit these values.
3. Run `python scripts/meta_lab.py check`, then `python scripts/meta_lab.py preflight --live --waba-id <WABA_ID>`. Fix any `FAIL` line first.
4. Start the API locally (`uvicorn urjalens_api.main:app --app-dir api --port 7860` from the repository root) and expose it over HTTPS with a tunnel you trust. In the dashboard, set the callback URL to `https://<tunnel>/api/whatsapp/webhook` with the same verify token, and subscribe to the `messages` webhook field.
5. From your allowed phone, message the test number (for example `help`). This opens the 24-hour service window, so the bot's free-form replies can be delivered. Check the server log for `WhatsApp delivery failed` lines.
6. When done, stop the tunnel and server, remove the callback URL, and let the temporary token expire.

## Findings from reviewing the existing webhook

- **Graph version.** The adapter defaults to `v21.0`, and `Settings` has no `whatsapp_api_version` field and does not read `WHATSAPP_API_VERSION`, so production always calls `v21.0`. Meta's changelog lists v21.0 as expiring on **21 January 2027** ([Graph API versions](https://developers.facebook.com/docs/graph-api/changelog/versions)). `check` warns about this. The fix belongs in `settings.py` and the adapter default (for example v24.0 or later), which are outside this lab's scope.
- **Best-effort delivery.** A Graph failure is logged and the inbound message is still marked done, so Meta's webhook retry does not resend the reply. This matches the adapter's documented "no automatic retry" behaviour. A durable outbound queue is still missing.
- **Shared session.** All real webhook users share the server-side `whatsapp` session, and conversation state is keyed by phone number within it.
- The signature check (HMAC-SHA256 of the raw body with the app secret, constant-time compare, fail closed without a secret), the 128 KiB body limit, message-ID deduplication and the receipt filtering all behaved as intended in the scenarios.
