import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { AIRPORTS, SECTIONS, extractAirport, findDuplicateKeys } from './src/classify.js'
import { COLUMNS, toCsv, toRecord, websiteParts } from './src/csv.js'
import { readArchiveMember } from './src/ods-reader.js'
import { coverageTable, sectionTable } from './src/report.js'
import { cellAt, parseSheets } from './src/sheet-parser.js'

// Resolved from this file, not the process cwd, so the tool runs the same from a
// fresh clone regardless of where it is invoked from. The workbook is committed
// alongside the code because every number the tool reports is derived from it -
// without it, nothing here is reproducible.
const DEFAULT_ODS = join(
  dirname(fileURLToPath(import.meta.url)),
  'data',
  'asur.com.mx Master Copy_For Translation_25-Aug-2026.ods',
)

const parseArgs = (argv) => {
  const args = { write: false, ods: DEFAULT_ODS, out: join(dirname(fileURLToPath(import.meta.url)), 'out') }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--write') args.write = true
    else if (argv[i] === '--ods') args.ods = argv[++i]
    else if (argv[i] === '--out') args.out = resolve(argv[++i])
    else throw new Error(`Unknown argument: ${argv[i]}`)
  }
  return args
}

const rule = (char = '=') => console.log(char.repeat(78))

const main = () => {
  const args = parseArgs(process.argv.slice(2))
  rule()
  console.log('  ASUR airport details - directory extraction')
  console.log(`  Source : ${args.ods}`)
  console.log(`  Mode   : ${args.write ? 'WRITE (CSV files will be created)' : 'DRY RUN (no files written)'}`)
  rule()

  if (!existsSync(args.ods)) {
    console.error(`\n  Source workbook not found:\n    ${args.ods}\n`)
    console.error('  Pass a different one with --ods <path>.\n')
    process.exitCode = 1
    return
  }

  const xml = readArchiveMember(args.ods, 'content.xml').toString('utf8')
  const sheets = parseSheets(xml)

  const issues = []
  const perAirport = new Map()
  let rowsScanned = 0

  for (const code of AIRPORTS) {
    const sheetName = `AIRPORTS_>_${code}`
    const rows = sheets.get(sheetName)
    if (!rows) throw new Error(`Sheet ${sheetName} missing from workbook`)
    rowsScanned += rows.length
    perAirport.set(code, extractAirport(rows, code, issues))
  }

  // ---- per-airport detail -------------------------------------------------
  console.log('\n  PER-AIRPORT EXTRACTION\n')
  const csvByAirport = new Map()
  for (const [code, sections] of perAirport) {
    const entries = SECTIONS.flatMap((s) => sections.get(s))
    const records = entries.map(toRecord)
    csvByAirport.set(code, records)
    for (const e of entries) {
      const { extraWebsites } = websiteParts(e.fields.Website)
      for (const extra of extraWebsites) {
        issues.push({
          kind: 'multiple-websites', airport: code, line: e.line,
          detail: `${e.name}: kept the first, dropped "${extra}"`,
        })
      }
    }
    const breakdown = SECTIONS.filter((s) => sections.get(s).length)
      .map((s) => `${s.toLowerCase()} ${sections.get(s).length}`)
      .join(', ')
    console.log(`  ${code}  ${String(records.length).padStart(3)} records   ${breakdown || '(none)'}`)
    const empty = SECTIONS.filter((s) => !sections.get(s).length)
    if (empty.length) console.log(`       empty sections: ${empty.join(', ')}`)
  }

  // ---- ledger -------------------------------------------------------------
  console.log('\n  LEDGER - entries per airport per section\n')
  const { text, grand } = sectionTable(perAirport)
  console.log(text)

  // ---- field coverage -----------------------------------------------------
  const shoppingDining = [...csvByAirport.values()]
    .flat()
    .filter((r) => r.section === 'SHOPPING' || r.section === 'DINING')
  console.log(`\n  FIELD COVERAGE - shopping + dining (n=${shoppingDining.length})\n`)
  console.log(coverageTable(shoppingDining))

  // ---- completeness audit -------------------------------------------------
  console.log('\n  COMPLETENESS AUDIT\n')
  const duplicates = []
  for (const [, sections] of perAirport) duplicates.push(...findDuplicateKeys(sections))

  const fatal = issues.filter((i) => i.fatal)
  const warnings = issues.filter((i) => !i.fatal)

  console.log(`    rows scanned across 9 airport sheets : ${rowsScanned}`)
  console.log(`    directory records extracted          : ${grand}`)
  console.log(`    rows lost / unclassified             : ${fatal.length}`)
  console.log(`    warnings (kept, but flagged)         : ${warnings.length}`)
  console.log(`    duplicate (airport,section,name)     : ${duplicates.length}`)

  if (warnings.length) {
    console.log('\n    WARNINGS')
    for (const w of warnings) console.log(`      [${w.kind}] ${w.airport} r${w.line}: ${w.detail}`)
  }
  if (duplicates.length) {
    console.log('\n    DUPLICATE KEYS (disambiguated by legacyId)')
    for (const d of duplicates) console.log(`      ${d.key}  rows ${d.first} and ${d.second}`)
  }
  if (fatal.length) {
    console.log('\n    FATAL - these rows could not be classified:')
    for (const f of fatal) console.log(`      [${f.kind}] ${f.airport} r${f.line}: ${f.detail}`)
  }

  // ---- write or dry-run ---------------------------------------------------
  console.log('')
  rule('-')
  if (fatal.length) {
    console.log(`  RESULT: FAILED - ${fatal.length} row(s) unclassified. Nothing written.`)
    rule('-')
    process.exitCode = 1
    return
  }

  if (args.write) {
    mkdirSync(args.out, { recursive: true })
    for (const [code, records] of csvByAirport) {
      const file = join(args.out, `${code.toLowerCase()}-directory.csv`)
      writeFileSync(file, toCsv(records), 'utf8')
      console.log(`  wrote ${file}  (${records.length} rows)`)
    }
    const all = [...csvByAirport.values()].flat()
    const combined = join(args.out, 'all-airports-directory.csv')
    writeFileSync(combined, toCsv(all), 'utf8')
    console.log(`  wrote ${combined}  (${all.length} rows)`)
    console.log(`\n  RESULT: OK - ${grand} records across ${csvByAirport.size} airports, 0 rows lost.`)
  } else {
    console.log('  DRY RUN - no files written. Would have created:')
    for (const [code, records] of csvByAirport) {
      console.log(`    out/${code.toLowerCase()}-directory.csv          ${String(records.length).padStart(3)} rows`)
    }
    console.log(`    out/all-airports-directory.csv       ${String(grand).padStart(3)} rows`)
    console.log(`\n  Columns (${COLUMNS.length}): ${COLUMNS.join(', ')}`)
    console.log(`\n  RESULT: OK - ${grand} records across ${csvByAirport.size} airports, 0 rows lost.`)
    console.log('  Re-run with --write to create the files.')
  }
  rule('-')
}

main()
