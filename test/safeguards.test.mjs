// Regression tests for the four ways this extraction can silently lose data.
// Run: node test/safeguards.test.mjs
import { extractAirport } from '../src/classify.js'

let failures = 0
const check = (label, condition, detail) => {
  console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`)
  if (!condition) failures++
}

const collect = (rows) => {
  const issues = []
  const sections = extractAirport(rows, 'TST', issues)
  return { sections, issues, fatal: issues.filter((i) => i.fatal) }
}

console.log('\nSafeguard regression tests\n')

// 1. An unrecognised "Prefix:" must stop the run, not be treated as a shop name.
{
  const { fatal } = collect([['HEADER', 'SHOPPING'], ['', 'SHOP A'], ['', 'Twitter: @foo']])
  check('unknown prefix is fatal', fatal[0]?.kind === 'unknown-prefix', fatal[0]?.kind)
}

// 2. A field line before any entry name means the entry was lost upstream.
{
  const { fatal } = collect([['HEADER', 'SHOPPING'], ['', 'Category: Orphan']])
  check('field before entry is fatal', fatal[0]?.kind === 'field-before-entry', fatal[0]?.kind)
}

// 3. A repeated prefix must warn and KEEP BOTH values (MID TERE CAZOLA has two
//    Website lines). A map that overwrites would drop the first silently.
{
  const { sections, issues, fatal } = collect([
    ['HEADER', 'SHOPPING'], ['', 'SHOP A'], ['', 'Category: X'], ['', 'Category: Y'],
  ])
  const value = sections.get('SHOPPING')[0].fields.Category
  check('repeated prefix warns, not fatal', fatal.length === 0 && issues.some((i) => i.kind === 'repeated-prefix'))
  check('repeated prefix keeps both values', value === 'X | Y', value)
}

// 4. MID r75 regression: a photographer credit in column A sits on the same row as
//    a real entry name. Treating column A as structural deleted 4 dining records.
{
  const { sections, issues } = collect([
    ['HEADER', 'DINING'], ['', 'CAFFE SHOP'], ['', 'Category: Cafe'], [''],
    ['MID_6200 - reneecasciaphotography', 'HACIENDA MONTEJO'], ['', 'Category: Restaurant'], [''],
    ['', 'JOHNNY ROCKETS'], ['', 'Category: Restaurant'], [''],
    ['', 'SNACK BAR'], ['', 'Category: Fast Food'], [''],
    ['', 'TERE CAZOLA'], ['', 'Category: Bakery'],
  ])
  const names = sections.get('DINING').map((e) => e.name)
  check('photo credit does not end the section', names.length === 5, names.join(', '))
  check('non-structural column A is reported', issues.some((i) => i.kind === 'non-structural-column-A'))
}

// 5. A real structural marker DOES end the section.
{
  const { sections } = collect([
    ['HEADER', 'DINING'], ['', 'CAFE'], ['SUBMENU', 'DIRECTORY'], ['', 'NOT A SHOP'],
  ])
  check('SUBMENU ends the section', sections.get('DINING').length === 1)
}

console.log(`\n${failures === 0 ? 'All safeguards hold.' : `${failures} FAILING`}\n`)
process.exitCode = failures ? 1 : 0
