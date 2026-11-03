"""Shared deterministic demo data for engine integration tests."""

import pytest

from urjalens.heats import detect_heats, match_heat_log
from urjalens.twin import generate


@pytest.fixture(scope="session")
def twin():
    return generate()


@pytest.fixture(scope="session")
def detected(twin):
    return match_heat_log(detect_heats(twin.readings.furnace, twin.cfg.plant.furnace_power_kw), twin.heat_log)
