# ASUR airport details - directory extraction

Extracts the per-airport directory (shopping, dining, lounge, other services, ground
transport) from the client's translation workbook into one CSV per airport, and audits
the extraction so nothing can be lost silently.

Reads `data/asur.com.mx Master Copy_For Translation_25-Aug-2026.ods`, which is
committed here - every number this tool reports derives from it, so it travels with
the code rather than living in someone's Downloads folder.

**Zero dependencies** - the `.ods` zip is read with Node's built-in `zlib` and
`content.xml` with a small ODF-aware scanner. There is no `npm install` step.

## Requirements

- Node 18+ (uses `node:zlib`, ESM). Verified on Node 22.
- Python 3 for the optional cross-check verifier (stdlib only, nothing to install).

## Usage

Clone and run - nothing else:

```bash
git clone git@github.com:akshaykher243/asur-airports-details-import.git
cd asur-airports-details-import

node index.js                        # dry run - full statistics, writes nothing
node index.js --write                # writes out/<code>-directory.csv per airport
node test/safeguards.test.mjs        # 7 regression tests, no output files needed
python3 test/verify-csv-against-ods.py   # cross-checks out/ against the .ods
```

Paths resolve from the script's own location, so it behaves the same whatever
directory you run it from. `--ods <path>` points at a newer workbook and
`--out <dir>` at a different output folder.

## Output

`out/cun-directory.csv` … `out/vsa-directory.csv`, plus `out/all-airports-directory.csv`.

| Column | Source |
|---|---|
| `airport` | which sheet the row came from |
| `section` | the `HEADER`-marked block (SHOPPING, DINING, …) |
| `name_en` | the entry name row |
| `category_en` | `Category:` |
| `location_en` | `Location:` or `Locations:` (same field, two spellings) |
| `phone` | `Phone:`, plus `Direct:` where present, joined with ` \| ` |
| `email` | `Email:` |
| `website` | `Website:` |
| `hours` / `access` | `Hours:`, `Access:` / `Important:` (lounges and FBO only) |
| `legacyId` | `<CODE>-<source row>` - the only always-unique key |

### Column names are field paths, not labels

`@payloadcms/plugin-import-export` splits every CSV header on underscore
(`unflattenObject`), so a header is a **field path**, not a free-text label. Verified
against the real 3.85.1 package:

| Header | Becomes | Verdict |
|---|---|---|
| `airport` | `{ airport: "CUN" }` | correct |
| `name_en` | `{ name: { en: "ÁBITO" } }` | correct - `_<locale>` resolves against configured locale codes |
| `legacyId` | `{ legacyId: "CUN-30" }` | correct (camelCase survives) |
| ~~`airport_code`~~ | `{ airport: { code: "CUN" } }` | **wrong** - was renamed to `airport` |
| ~~`source_row`~~ | `{ source: { row: "30" } }` | **wrong** - was renamed to `legacyId` |

So: no underscores in a column name unless the trailing segment is a locale code.

The workbook's Spanish and Portuguese columns are **empty**, so no `_es` / `_pt`
columns are emitted. Emitting `name_es: ""` would make the plugin write an empty
string into the Spanish locale rather than leave it unset. `withLocaleColumns()` in
`src/csv.js` adds them once there is copy to put in them.

## Why the audit exists

Four ways this extraction loses data without erroring. All four are tested.

1. **A stray cell ends a section.** `AIRPORTS_>_MID` r75 carries a photographer credit
   in column A on the same row as the entry name `HACIENDA MONTEJO`. Treating "column A
   is non-empty" as structural drops that entry and the three after it - MID dining
   reads 1 instead of 5, with no error. Only the known structural markers end a section;
   anything else in column A is reported and the row is kept.
2. **Names and section headers look identical.** Both are ALL CAPS with no colon
   (`SHOPPING` vs `ÁBITO`). The only reliable discriminator is `HEADER` in column A.
   `SUBMENU` also lists section names as navigation labels, so the literal string
   `DINING` appears twice per sheet - only the `HEADER` one is a section.
3. **A repeated prefix overwrites.** `TERE CAZOLA` has two `Website:` lines. Both are
   kept, joined with ` | `, and flagged.
4. **Names are not unique.** MID has two `CONVENIENCE STORE` (different floors), CZM two
   `GRAB & GO`, HUX two `Hasta La Vista`. `(airport, section, name)` is **not** a safe
   idempotency key - use `source_row`, or `name + location`.

An unknown `Prefix:` or a field line with no preceding entry name is **fatal**: the run
fails and writes nothing rather than producing a plausible-looking short file.

## Current results

188 records from 1,626 scanned rows, 0 lost, 2 warnings, 3 duplicate names.

| Airport | Shopping | Dining | Lounge | Other | Ground | Total |
|---|---:|---:|---:|---:|---:|---:|
| CUN | 34 | 19 | 2 | 7 | 6 | 68 |
| CZM | 7 | 4 | 1 | 2 | 3 | 17 |
| HUX | 2 | 3 | 0 | 0 | 4 | 9 |
| MID | 6 | 5 | 1 | 5 | 0 | 17 |
| MTT | 1 | 1 | 1 | 0 | 3 | 6 |
| OAX | 8 | 3 | 0 | 9 | 3 | 23 |
| TAP | 2 | 1 | 0 | 1 | 2 | 6 |
| VER | 4 | 6 | 1 | 6 | 7 | 24 |
| VSA | 4 | 3 | 0 | 5 | 6 | 18 |
| **Total** | **68** | **45** | **6** | **35** | **34** | **188** |

Shopping + dining field coverage (n=113): category 99%, location 99%, phone 88%,
email 88%, website 63%.

## Known open items

- `AIRPORTS_>_CUN` r111-112 splits `JOYERÍA` / `FASHION 10&20` across two rows. Extracted
  as two records; if it is one shop the shopping total is 67, not 68.
- Ground transport reconciles to 34 here against 30 in an earlier manual pass. Not yet
  diagnosed - settle before importing that section.
- `Money Exchange` (CUN r385-390) is placeholder data (`123-4567`, "Next to gas station").
  Extracted as-is; drop it at import time.
- Websites are bare hostnames (`www.abito.com.mx`) with no scheme. Prepend `https://`
  before writing to a validated URL field.
- No images anywhere in the workbook - one binary, and it is a photo credit.

## Importing these CSVs

The column names are plugin-compatible (above), but three things unrelated to the CSVs
still block an import:

1. **No target collection exists.** There is no shopping/dining/directory model in the
   CMS yet, so there is nothing to import into. Field slugs must match these headers -
   `airport`, `section`, `name`, `category`, `location`, `phone`, `email`, `website`,
   `hours`, `access`, `legacyId` - with `name`/`category`/`location` marked
   `localized: true`.
2. **The plugin is not installed** (`@payloadcms/plugin-import-export` is absent from
   `asur-cms/package.json`) and adding it is a new production dependency.
3. **Its Jobs Queue would never drain.** Import runs as a queued job, but
   `asur-cms/src/jobs/index.ts:26` sets `autoRun` for the `cache` queue only.

The decided route is a seed script rather than the plugin, in which case these CSVs are
an intermediate artifact for review and the script reads them (or the `.ods`) directly.

Full research: `asur-cms/docs/ods-content-import-research.md`.
