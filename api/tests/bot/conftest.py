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
    return FakeBotData()
