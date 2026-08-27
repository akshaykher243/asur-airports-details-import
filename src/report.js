import { SECTIONS } from './classify.js'

const pad = (value, width) => String(value).padEnd(width)
const num = (value, width) => String(value).padStart(width)

export const sectionTable = (perAirport) => {
  const lines = []
  const head = ['AIRPORT', ...SECTIONS.map((s) => s.slice(0, 6)), 'TOTAL']
  lines.push(`  ${pad(head[0], 8)}${head.slice(1).map((h) => num(h, 9)).join('')}`)
  lines.push(`  ${'-'.repeat(8 + 9 * (SECTIONS.length + 1))}`)
  const totals = Object.fromEntries(SECTIONS.map((s) => [s, 0]))
  let grand = 0
  for (const [code, sections] of perAirport) {
    let rowTotal = 0
    const cells = SECTIONS.map((s) => {
      const n = sections.get(s).length
      totals[s] += n
      rowTotal += n
      return num(n, 9)
    })
    grand += rowTotal
    lines.push(`  ${pad(code, 8)}${cells.join('')}${num(rowTotal, 9)}`)
  }
  lines.push(`  ${'-'.repeat(8 + 9 * (SECTIONS.length + 1))}`)
  lines.push(`  ${pad('TOTAL', 8)}${SECTIONS.map((s) => num(totals[s], 9)).join('')}${num(grand, 9)}`)
  return { text: lines.join('\n'), totals, grand }
}

export const coverageTable = (records) => {
  const tracked = ['category_en', 'location_en', 'phone', 'email', 'website']
  const n = records.length || 1
  return tracked
    .map((field) => {
      const filled = records.filter((r) => r[field] !== '').length
      const pct = Math.round((filled * 100) / n)
      const bar = '#'.repeat(Math.round(pct / 5)).padEnd(20, '.')
      return `    ${pad(field, 13)} ${num(filled, 4)}/${records.length}  ${bar} ${num(pct, 3)}%`
    })
    .join('\n')
}
