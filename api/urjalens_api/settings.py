from dataclasses import dataclass, field
from pathlib import Path
import os
import secrets

ROOT = Path(os.getenv("URJALENS_ROOT", str(Path(__file__).resolve().parents[2])))
APP_VERSION = "0.2.0"
# Used when SESSION_SECRET is unset: tokens then stop verifying when the process
# restarts (for example a Cloud Run instance scaling to zero).
_PROCESS_SESSION_SECRET = secrets.token_hex(32)


def _flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in ("1", "true", "yes", "on")


def _db_path() -> str:
    explicit = os.getenv("DB_PATH")
    if explicit:
        return explicit
    return str(Path(os.getenv("DATA_DIR", "./data")) / "urjalens_demo.db")


@dataclass
class Settings:
    # DB_PATH wins; otherwise DATA_DIR/urjalens_demo.db. Engine caches sit beside it.
    db_path: str = field(default_factory=_db_path)
    port: int = field(default_factory=lambda: int(os.getenv("PORT", "7860")))
    ingest_api_key: str = field(default_factory=lambda: os.getenv("INGEST_API_KEY", ""))
    whatsapp_token: str = field(default_factory=lambda: os.getenv("WHATSAPP_TOKEN", ""))
    whatsapp_phone_id: str = field(default_factory=lambda: os.getenv("WHATSAPP_PHONE_ID", ""))
    whatsapp_verify_token: str = field(default_factory=lambda: os.getenv("WHATSAPP_VERIFY_TOKEN", ""))
    whatsapp_app_secret: str = field(default_factory=lambda: os.getenv("WHATSAPP_APP_SECRET", ""))
    demo_today: str | None = field(default_factory=lambda: os.getenv("DEMO_TODAY") or None)
    # Frozen demo clock (ISO 8601 with offset). Wins over DEMO_TODAY.
    demo_at: str | None = field(default_factory=lambda: os.getenv("DEMO_AT") or None)
    # Public host: ingest and the WhatsApp webhook are off; heat logs are previews.
    public_demo: bool = field(default_factory=lambda: _flag("PUBLIC_DEMO"))
    # Operator mode: bot heat logs are written to the plant log (never on a public demo).
    heat_log_writes: bool = field(default_factory=lambda: _flag("HEAT_LOG_WRITES"))
    session_secret: str = field(default_factory=lambda: os.getenv("SESSION_SECRET", ""))
    log_level: str = field(default_factory=lambda: os.getenv("LOG_LEVEL", "INFO"))
    environment: str = field(default_factory=lambda: os.getenv("ENVIRONMENT", "development"))
    # Provenance of gateway ingest: the demo simulator posts twin rows, so "simulated".
    ingest_provenance: str = field(default_factory=lambda: os.getenv("INGEST_PROVENANCE", "simulated"))
    # Compute the scheduler sensitivity table (about 17 s) in a background thread at
    # startup when the store has no copy (the prebuild bakes one). Off by default.
    sensitivity_warmup: bool = field(default_factory=lambda: _flag("SENSITIVITY_WARMUP"))
    web_dist: Path = field(default_factory=lambda: ROOT / "web" / "dist")

    def session_key_bytes(self) -> bytes:
        return (self.session_secret or _PROCESS_SESSION_SECRET).encode("utf-8")

    @property
    def heat_log_commits(self) -> bool:
        """True only in operator mode; a public demo always previews."""
        return bool(self.heat_log_writes) and not self.public_demo

    def __getattr__(self, name):
        # The bot integration also accepts conventional uppercase env names.
        if name.isupper() and name.lower() in self.__dataclass_fields__:
            return getattr(self, name.lower())
        raise AttributeError(name)
