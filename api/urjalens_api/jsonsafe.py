"""Convert engine values before either Pydantic or strict JSON sees them."""
from dataclasses import asdict, is_dataclass
from datetime import date, datetime
import math
import numpy as np
import pandas as pd


def jsonsafe(value):
    if value is None or value is pd.NA or value is pd.NaT:
        return None
    if is_dataclass(value):
        return jsonsafe(asdict(value))
    if isinstance(value, dict):
        return {str(k): jsonsafe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, np.ndarray, pd.Series, pd.Index)):
        return [jsonsafe(v) for v in value]
    if isinstance(value, pd.DataFrame):
        return jsonsafe(value.to_dict("records"))
    if isinstance(value, np.generic):
        return jsonsafe(value.item())
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, (datetime, date, pd.Timestamp)):
        return value.isoformat()
    return value


# Plain name -> number maps: never tagged, so a client can iterate their keys.
NUMERIC_MAPS = {"coef", "kwh_by_load", "monthly_max_kw", "monthly_max_kva", "count_by_severity",
                "vif", "by_phase", "by_reason", "by_check", "kwh_by_band", "band_multipliers", "multipliers",
                "shares", "ef_t_co2_per_t", "peak_starts"}
# Maps of name -> (name -> number), e.g. furnace kWh by band for the reference and optimised plans.
NESTED_NUMERIC_MAPS = {"furnace_kwh_by_band"}


def numeric_blocks(value, provenance, tag=True):
    """An additive tag on numeric objects, including nested engine diagnostics."""
    value = jsonsafe(value)
    if isinstance(value, list):
        return [numeric_blocks(v, provenance) for v in value]
    if isinstance(value, dict):
        source = value.get("provenance", provenance)
        result = {k: numeric_blocks(v, source, k not in NUMERIC_MAPS) if k not in NESTED_NUMERIC_MAPS
                  else {kk: numeric_blocks(vv, source, False) for kk, vv in v.items()} if isinstance(v, dict) else numeric_blocks(v, source)
                  for k, v in value.items()}
        if tag and any(isinstance(v, (int, float)) and not isinstance(v, bool) for v in value.values()):
            result.setdefault("provenance", source)
        return result
    return value
