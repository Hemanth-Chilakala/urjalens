"""Round-1 hourly heat-scheduling dynamic programme (verbatim port of
``prototype/urjalens_sim.py::schedule_heats``).

Kept as the reference solution: the MILP scheduler must agree with it on the
single-power-supply hourly case, and the annual model uses it to reproduce the
Round-1 numbers.
"""

from __future__ import annotations

from typing import Callable


def schedule_heats_dp(n_heats: int, cost_of_hour: Callable[[int], float], s0: float,
                      buffer_max: float, start: int, end: int) -> list[int]:
    """Dynamic programme over (hour, heats poured so far).

    Moulds are produced at a steady rate during the shift. A heat can only be
    poured if a mould set is ready, and ready moulds cannot exceed floor-space
    buffer. The furnace does at most one heat per hour. Returns the list of
    start hours that minimises energy cost.
    """
    hours = list(range(start, end))
    rate = n_heats / len(hours)                 # mould sets produced per hour
    INF = float("inf")
    best = {0: (0.0, [])}
    for i, h in enumerate(hours):
        moulds_available = s0 + rate * i        # made before this hour starts
        nxt = {}
        for done, (cost, path) in best.items():
            for pour in (0, 1):
                d = done + pour
                if d > n_heats or d > moulds_available + 1e-9:
                    continue
                stock_end = s0 + rate * (i + 1) - d
                if stock_end > buffer_max + 1e-9:
                    continue
                c = cost + (cost_of_hour(h) if pour else 0.0)
                if c < nxt.get(d, (INF,))[0]:
                    nxt[d] = (c, path + ([h] if pour else []))
        best = nxt
    if n_heats not in best:
        raise ValueError("No feasible schedule under mould constraints")
    return best[n_heats][1]
