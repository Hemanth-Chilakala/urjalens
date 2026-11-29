"""Bot-only tests can run before the API package or its routes exist."""
from pathlib import Path
import sys

import pytest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "api" / "urjalens_api"))
sys.path.insert(0, str(Path(__file__).parent))

from fake_data import FakeBotData


@pytest.fixture
def data():
    # Most flows model supervisors who already opted in (e.g. a signed
    # onboarding line), so their first message gets no opt-in confirmation.
    # Opt-in tests use FakeBotData() or fresh phones.
    return FakeBotData().opt_in("919876543210", "other", "123", "9191")
