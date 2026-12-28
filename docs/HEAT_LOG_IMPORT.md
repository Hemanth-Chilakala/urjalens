# Heat-log file: the bridge from a production system

The **Energy X-Ray** page reads a heat-log file beside the meter file and works out energy per tonne for each day. Any production or accounting system that can export a daily production summary to CSV can feed it. This is the column contract.

**Not tested with a live ERP.** We have tested the import with our own sample files only. No production system is named as supported.

## Columns

| Column (header) | Also accepted | Required | What goes in it |
|---|---|---|---|
| `date` | `day`, `iso_date` | Yes | One day. `2026-11-02`, `02/11/2026` or `02-11-2026` (day first) |
| `heats` | `heat_count`, `num_heats` | Yes | Number of heats melted that day, more than 0 |
| `liquid_tonnes` | `tonnes`, `liquid_t`, `charge_tonnes`, `tapped_tonnes` | Yes | Liquid metal tapped that day, in tonnes, more than 0 |
| `note` | `notes`, `grade`, `comment` | No | Free text shown beside the day. The first of these that exists is used |

- **Headers** are matched without case, and spaces or symbols count as `_`: `Liquid Tonnes` reads as `liquid_tonnes`.
- **Other columns are ignored**, so an export can keep its order numbers, grades and good-castings columns.
- **Separators:** comma, semicolon or tab, found from the header row. Quotes work as in normal CSV (`"FG260, SG500-7"`).
- **Numbers:** a comma inside a number is read as a thousands separator (`1,234.5`). Decimal commas are not read in this file.
- **One row per day.** The file is matched to the meter by date, so a day must appear once. If the export has one row per production order, add the orders up by day first. Two rows with the same date are both kept and would each be compared with the whole day's energy.
- **Rows that are skipped:** a date that cannot be read, heats or tonnes missing, zero or negative. If no row is left, the page says so.
- **Good castings** come from the yield set on the page (65% unless changed), not from the file.

## Sample

[samples/production_export_heat_log.csv](samples/production_export_heat_log.csv), shaped like a daily production summary exported from a production system. The import reads 7 days from it and ignores the order, grade and good-castings columns:

```csv
Date,Production orders,Grade,Heats,Liquid tonnes,Good castings (t),Note
02/11/2026,PO-2611-014; PO-2611-015,FG260,12,17.6,11.4,Normal grey iron production
03/11/2026,PO-2611-015; PO-2611-016,FG260,11,16.2,10.5,Mould line stop 07:25 to 08:20
04/11/2026,PO-2611-017,SG500-7,12,17.8,11.6,SG iron batch
05/11/2026,PO-2611-017; PO-2611-018,SG500-7,12,17.5,11.3,
06/11/2026,PO-2611-019,FG260,10,14.9,9.7,Short shift: power cut 14:00 to 15:30
07/11/2026,PO-2611-019; PO-2611-020,FG260,12,17.7,11.5,
09/11/2026,PO-2611-021,"FG260, SG500-7",13,19.1,12.4,Two grades
```

The sample is made up. The parser is `parseHeatLogCsv` in `web/src/xray/csv.ts`; the file stays in the browser.

## What it does not do yet

- No heat-by-heat import from a production system: the per-heat log comes from the supervisor's WhatsApp line (`H 7 SG 1450`) in a pilot.
- No automatic export or scheduled pull from any system. Someone downloads the file and drops it on the page.
- No write-back of any kind.
