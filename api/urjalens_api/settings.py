from dataclasses import dataclass, field
from pathlib import Path
import os

ROOT = Path(os.getenv("URJALENS_ROOT", str(Path(__file__).resolve().parents[2])))


@dataclass
class Settings:
    db_path: str = field(default_factory=lambda: os.getenv("DB_PATH", "./data/urjalens_demo.db"))
    port: int = field(default_factory=lambda: int(os.getenv("PORT", "7860")))
    ingest_api_key: str = field(default_factory=lambda: os.getenv("INGEST_API_KEY", ""))
    whatsapp_token: str = field(default_factory=lambda: os.getenv("WHATSAPP_TOKEN", ""))
    whatsapp_phone_id: str = field(default_factory=lambda: os.getenv("WHATSAPP_PHONE_ID", ""))
    whatsapp_verify_token: str = field(default_factory=lambda: os.getenv("WHATSAPP_VERIFY_TOKEN", ""))
    whatsapp_app_secret: str = field(default_factory=lambda: os.getenv("WHATSAPP_APP_SECRET", ""))
    demo_today: str | None = field(default_factory=lambda: os.getenv("DEMO_TODAY") or None)
    log_level: str = field(default_factory=lambda: os.getenv("LOG_LEVEL", "INFO"))
    environment: str = field(default_factory=lambda: os.getenv("ENVIRONMENT", "development"))
    # Provenance of gateway ingest: the demo simulator posts twin rows, so "simulated".
    ingest_provenance: str = field(default_factory=lambda: os.getenv("INGEST_PROVENANCE", "simulated"))
    web_dist: Path = field(default_factory=lambda: ROOT / "web" / "dist")

    def __getattr__(self, name):
        # The bot integration also accepts conventional uppercase env names.
        if name.isupper() and name.lower() in self.__dataclass_fields__:
            return getattr(self, name.lower())
        raise AttributeError(name)
