"""Create an attributed offline data extract from Zenodo 19180972 (CC BY 4.0).

Usage: python scripts/industrial_replay.py path/to/download.zip
Download from https://doi.org/10.5281/zenodo.19180972. No network needed here.
"""
import csv
import hashlib
import io
import json
import math
import sys
import zipfile
from datetime import datetime, timedelta
from pathlib import Path

# Digest in the publisher's metadata for the fixed version.
DIGEST = 'acc03fa5cb4b9c54a426440fffe49e74'
OUT = Path(__file__).resolve().parents[1] / 'web/src/industrial.json'


def extract(archive):
    with open(archive, 'rb') as handle:
        if hashlib.file_digest(handle, 'md5').hexdigest() != DIGEST:
            raise ValueError('Wrong archive or incomplete download. Check version and file size.')
    result = {}
    with zipfile.ZipFile(archive) as z:
        for asset in ('comp_a', 'comp_b'):
            start = datetime(2025, 1, 1)
            # Preserve missing windows explicitly. Never count phase rows alongside ALL.
            series = [None] * (365 * 96)
            seen = set()
            for name in z.namelist():
                if f'/data_csv/asset_id={asset}/' not in name or not name.endswith('.csv'):
                    continue
                with io.TextIOWrapper(z.open(name), encoding='utf-8-sig') as stream:
                    for r in csv.DictReader(stream):
                        if r['Phase'] != 'ALL':
                            continue
                        t = datetime.fromisoformat(r['window_start_utc']).replace(tzinfo=None)
                        if t.year != 2025:
                            continue
                        idx, rem = divmod((t - start) // timedelta(seconds=1), 900)
                        if rem or idx in seen or r['AssetId'] != asset:
                            raise ValueError((name, idx, t))
                        seen.add(idx)
                        kwh = float(r['Energy_kWh_15m'])
                        if r['IsReliableWindow'] == '1' and math.isfinite(kwh) and kwh >= 0:
                            series[idx] = round(kwh, 6)
            if not seen or not any(series):
                raise ValueError(f'No usable rows for {asset}')
            months = []
            for m in range(1, 13):
                a = datetime(2025, m, 1)
                b = datetime(2025 + (m == 12), m % 12 + 1, 1)
                values = series[(a-start).days*96:(b-start).days*96]
                days = [values[i:i+96] for i in range(0, len(values), 96)]
                usable = [d for d in days if None not in d]
                months.append(dict(month=m, expected=len(values), valid=len(values)-values.count(None),
                    days=len(usable), kwh=round(sum(map(sum, usable)), 3),
                    night=round(sum(sum(d[:20])+sum(d[88:]) for d in usable), 3),
                    peak=round(max((max(d)*4 for d in usable), default=0), 3)))
            # A fixed selection rule, independent of load magnitude and observed pattern.
            best = max(months, key=lambda m: (m['days'], m['valid']))
            pos = (datetime(2025, best['month'], 1)-start).days*96
            result[asset] = dict(observed=len(seen), valid=len(series)-series.count(None),
                months=months, sampleMonth=best['month'], sample=series[pos:pos+best['expected']])
    return dict(doi='10.5281/zenodo.19180972', license='CC BY 4.0',
        authors='C. Flynn, T. Murphy, J. Walsh and D. Riordan (2026)',
        transformation='2025 UTC, ALL phase only, non-negative reliable kWh rounded to 6 decimals. '
        'Totals include only complete 96-block days. Sample is earliest month with most complete days then most valid readings.',
        assets=result)


if __name__ == '__main__':
    data = extract(sys.argv[1])
    OUT.write_text(json.dumps(data, separators=(',', ':'), allow_nan=False)+'\n', encoding='utf8')
    for key, s in data['assets'].items():
        print(key, s['observed'], s['valid'], s['sampleMonth'], s['months'][s['sampleMonth']-1])
