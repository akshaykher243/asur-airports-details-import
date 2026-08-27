#!/usr/bin/env python3
"""Independent verification that the emitted CSVs contain every source cell.

Deliberately a second implementation in a different language: if the same code that
produced the CSVs also verified them, a parsing bug would pass its own check. This
reads the .ods from scratch with the Python stdlib and reconciles cell by cell.

Run: python3 test/verify-csv-against-ods.py
"""
import csv, re, sys, zipfile, xml.etree.ElementTree as ET
from collections import OrderedDict, defaultdict
from pathlib import Path

NS = {'table': 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
      'text': 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'}
ROOT = Path(__file__).resolve().parent.parent
ODS = ROOT / 'data' / 'asur.com.mx Master Copy_For Translation_25-Aug-2026.ods'
OUT = ROOT / 'out'
AIRPORTS = ['CUN', 'CZM', 'HUX', 'MID', 'MTT', 'OAX', 'TAP', 'VER', 'VSA']
SECTIONS = ['SHOPPING', 'DINING', 'LOUNGE', 'OTHER SERVICES', 'GROUND TRANSPORT']
PREFIXES = ['Category', 'Location', 'Locations', 'Phone', 'Email',
            'Website', 'Hours', 'Access', 'Direct', 'Important']
STRUCTURAL = {'HEADER', 'SUBMENU', 'PAGE TITLE', 'SUBHEAD', 'Subhead', 'Sub Subhead',
              'BODY COPY', 'Body Copy', 'LOCATION ICON', 'TELEPHONE ICON', 'EMAIL ICON',
              'ICON', 'CAPTCHA', 'BUTTON', 'BUTTON CONFIRMATION',
              'DESIGN/DEVELOPMENT NOTES (no translation needed)'}

# which CSV column each source prefix must land in
# The CMS `section` field is a select of slugs; the CSV carries those, not the
# workbook's display headings. Mapped here so the comparison stays meaningful.
SECTION_VALUES = {'SHOPPING': 'shopping', 'DINING': 'dining', 'LOUNGE': 'lounge',
                  'OTHER SERVICES': 'other-services', 'GROUND TRANSPORT': 'ground-transport'}

# Values the CSV deliberately does not carry, each needing a human decision before it
# can be resolved. Listed individually rather than pattern-matched, so a new drop
# fails the run instead of blending into a rule. See open question 8 in
# asur-cms/docs/ods-content-import-research.md.
KNOWN_AMBIGUITIES = {
    ('MID', 95, 'Website', 'www.meracorporation.com'):
        'TERE CAZOLA lists two websites; the CMS field holds one. Which is correct?',
    ('OAX', 119, 'Website', 'www.gomexico.org'):
        'GO MEXICO lists two websites; the CMS field holds one. Which is correct?',
}

PREFIX_TO_COL = {'Category': 'category_en', 'Location': 'location_en', 'Locations': 'location_en',
                 'Phone': 'phone', 'Email': 'email', 'Website': 'website',
                 'Hours': 'hours', 'Access': 'access', 'Direct': 'phone', 'Important': 'access'}


def cells(row):
    out = []
    for c in row.findall('table:table-cell', NS):
        rep = int(c.get('{%s}number-columns-repeated' % NS['table'], 1))
        val = "\n".join("".join(p.itertext()) for p in c.findall('text:p', NS))
        out += [val] * min(rep, 64)
    return out


def norm(s):
    return (s or '').replace('\xa0', ' ').strip()


def extract_source():
    root = ET.fromstring(zipfile.ZipFile(ODS).read('content.xml'))
    result = {}
    for t in root.iter('{%s}table' % NS['table']):
        code = t.get('{%s}name' % NS['table']).replace('AIRPORTS_>_', '')
        if code not in AIRPORTS:
            continue
        rows = [cells(r) for r in t.findall('.//table:table-row', NS)]
        entries, section, cur = [], None, None
        for i, r in enumerate(rows):
            a, b = norm(r[0] if len(r) > 0 else ''), norm(r[1] if len(r) > 1 else '')
            if a == 'HEADER':
                section = b if b in SECTIONS else None
                cur = None
                continue
            if a in STRUCTURAL or a.startswith('FORM FIELD - '):
                section, cur = None, None
                continue
            if section is None:
                continue
            if not b:
                cur = None
                continue
            key = b.split(':', 1)[0].strip() if ':' in b[:14] else None
            if key in PREFIXES:
                if cur is None:
                    print(f'  SOURCE ANOMALY {code} r{i+1}: field with no entry')
                    continue
                cur['fields'].append((key, b.split(':', 1)[1].strip()))
                continue
            cur = {'airport': code, 'section': section, 'name': b, 'row': i + 1, 'fields': []}
            entries.append(cur)
        result[code] = entries
    return result


def main():
    if not ODS.exists():
        sys.exit(f'source workbook not found: {ODS}')
    if not OUT.exists():
        sys.exit('out/ does not exist - run `node index.js --write` first')
    source = extract_source()
    problems = []
    ambiguities = []
    total_src = total_csv = total_fields = 0

    print('\nIndependent CSV <-> ODS reconciliation\n')
    print(f'  {"AIRPORT":8}{"ODS":>7}{"CSV":>7}{"FIELDS":>9}  STATUS')
    print('  ' + '-' * 46)

    for code in AIRPORTS:
        entries = source[code]
        path = OUT / f'{code.lower()}-directory.csv'
        if not path.exists():
            problems.append(f'{code}: {path.name} missing')
            continue
        with path.open(newline='', encoding='utf-8') as fh:
            rows = list(csv.DictReader(fh))

        by_row = {int(r['legacyId'].split('-')[1]): r for r in rows}
        total_src += len(entries)
        total_csv += len(rows)

        # 1. every source entry has exactly one CSV row, keyed by source_row
        for e in entries:
            r = by_row.get(e['row'])
            if r is None:
                problems.append(f"{code} r{e['row']}: source entry '{e['name']}' MISSING from CSV")
                continue
            if r['name_en'] != e['name']:
                problems.append(f"{code} r{e['row']}: name mismatch ODS='{e['name']}' CSV='{r['name_en']}'")
            if r['section'] != SECTION_VALUES[e['section']]:
                problems.append(
                    f"{code} r{e['row']}: section mismatch ODS='{e['section']}' CSV='{r['section']}'")
            # 2. every source field value appears in its mapped CSV column
            for key, val in e['fields']:
                total_fields += 1
                col = PREFIX_TO_COL[key]
                if key == 'Website':
                    # generator keeps the first of a multi-URL cell and adds https://
                    first = re.split(r'\s+[|/]\s+', val.strip())[0]
                    parts = re.split(r'\s+[|/]\s+', val.strip())
                    for part in (p for p in parts if p):
                        if part in r[col]:
                            continue
                        # The exact (airport, row, field, value) must be listed, so a new
                        # drop cannot pass as an already-accepted one.
                        known = KNOWN_AMBIGUITIES.get((code, e['row'], 'Website', part))
                        if known:
                            ambiguities.append(f"{code} r{e['row']} '{e['name']}': dropped '{part}' - {known}")
                        else:
                            problems.append(
                                f"{code} r{e['row']} '{e['name']}': Website '{part}' not in CSV '{r[col]}'")
                    continue
                if val not in r[col]:
                    problems.append(
                        f"{code} r{e['row']} '{e['name']}': {key}='{val}' not found in CSV column {col}='{r[col]}'")

        # 3. no CSV row without a source entry
        src_rows = {e['row'] for e in entries}
        for r in rows:
            if int(r['legacyId'].split('-')[1]) not in src_rows:
                problems.append(f"{code}: CSV row {r['legacyId'].split('-')[1]} '{r['name_en']}' has NO source entry")

        status = 'OK' if len(entries) == len(rows) else f'MISMATCH ({len(entries)} vs {len(rows)})'
        nfields = sum(len(e['fields']) for e in entries)
        print(f'  {code:8}{len(entries):>7}{len(rows):>7}{nfields:>9}  {status}')

    # 4. combined file equals the sum of the per-airport files
    combined = OUT / 'all-airports-directory.csv'
    with combined.open(newline='', encoding='utf-8') as fh:
        crows = list(csv.DictReader(fh))
    print('  ' + '-' * 46)
    print(f'  {"TOTAL":8}{total_src:>7}{total_csv:>7}{total_fields:>9}')
    print(f'\n  combined file rows: {len(crows)} (expected {total_csv})')
    if len(crows) != total_csv:
        problems.append(f'combined file has {len(crows)} rows, per-airport files total {total_csv}')

    per_airport_keys = defaultdict(int)
    for code in AIRPORTS:
        with (OUT / f'{code.lower()}-directory.csv').open(newline='', encoding='utf-8') as fh:
            for r in csv.DictReader(fh):
                per_airport_keys[(r['airport'], r['legacyId'].split('-')[1])] += 1
    for r in crows:
        per_airport_keys[(r['airport'], r['legacyId'].split('-')[1])] -= 1
    leftover = {k: v for k, v in per_airport_keys.items() if v != 0}
    if leftover:
        problems.append(f'combined file does not match per-airport files: {leftover}')

    print(f'\n  source entries : {total_src}')
    print(f'  CSV rows       : {total_csv}')
    print(f'  field values checked : {total_fields}')
    if ambiguities:
        print(f'\n  KNOWN AMBIGUITIES (deliberately dropped, need a client decision): {len(ambiguities)}')
        for a in ambiguities:
            print(f'    ! {a}')

    print(f'\n  DISCREPANCIES: {len(problems)}')
    for p in problems[:40]:
        print(f'    - {p}')
    if len(problems) > 40:
        print(f'    ... and {len(problems) - 40} more')

    if problems:
        print('\n  VERIFICATION FAILED\n')
        sys.exit(1)
    tail = f' ({len(ambiguities)} known ambiguities listed above)' if ambiguities else ''
    print(f'\n  VERIFIED: every source entry and every field value is present in the CSVs{tail}.\n')


main()
