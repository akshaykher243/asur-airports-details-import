import { cellAt } from './sheet-parser.js'

export const AIRPORTS = ['CUN', 'CZM', 'HUX', 'MID', 'MTT', 'OAX', 'TAP', 'VER', 'VSA']
export const SECTIONS = ['SHOPPING', 'DINING', 'LOUNGE', 'OTHER SERVICES', 'GROUND TRANSPORT']

// Column B carries every directory field as a "Prefix: value" string. This list is
// the complete observed vocabulary; an unlisted prefix throws rather than being
// dropped, because a silently skipped prefix is indistinguishable from absent data.
export const FIELD_PREFIXES = [
  'Category', 'Location', 'Locations', 'Phone', 'Email',
  'Website', 'Hours', 'Access', 'Direct', 'Important',
]

// Column A marks page structure. Only these values end the current directory
// section. Anything else in column A is metadata sitting on an otherwise ordinary
// row - MID r75 carries a photographer credit alongside a real entry name, and
// treating "column A is non-empty" as structural silently deletes that entry and
// the three after it.
const STRUCTURAL = new Set([
  'HEADER', 'SUBMENU', 'PAGE TITLE', 'SUBHEAD', 'Subhead', 'Sub Subhead',
  'BODY COPY', 'Body Copy', 'LOCATION ICON', 'TELEPHONE ICON', 'EMAIL ICON',
  'ICON', 'CAPTCHA', 'BUTTON', 'BUTTON CONFIRMATION',
  'DESIGN/DEVELOPMENT NOTES (no translation needed)',
])

// The FBO reservation forms use a family of generated labels rather than a fixed set.
const isFormField = (value) => value.startsWith('FORM FIELD - ')

const splitPrefix = (text) => {
  const colon = text.indexOf(':')
  if (colon === -1) return null
  const key = text.slice(0, colon).trim()
  return FIELD_PREFIXES.includes(key) ? { key, value: text.slice(colon + 1).trim() } : null
}

// A prefix-looking string whose key is unknown. Distinguished from an entry name so
// that "Foo: bar" is reported as an unrecognised field rather than treated as a shop.
const looksLikeUnknownField = (text) => {
  const colon = text.indexOf(':')
  if (colon <= 0 || colon > 14) return false
  return /^[A-Z][A-Za-z ]{2,}$/.test(text.slice(0, colon).trim())
}

export const extractAirport = (rows, code, issues) => {
  const sections = new Map(SECTIONS.map((s) => [s, []]))
  let section = null
  let entry = null

  rows.forEach((row, index) => {
    const line = index + 1
    const colA = cellAt(row, 0)
    const colB = cellAt(row, 1)

    if (colA === 'HEADER') {
      section = SECTIONS.includes(colB) ? colB : null
      entry = null
      return
    }
    if (STRUCTURAL.has(colA) || isFormField(colA)) {
      section = null
      entry = null
      return
    }
    if (colA && !STRUCTURAL.has(colA) && !isFormField(colA)) {
      // Not structural - keep parsing this row, but surface it so an unfamiliar
      // marker can never quietly change how the sheet is read.
      issues.push({
        kind: 'non-structural-column-A',
        airport: code, line, detail: `${colA} (row kept, treated as metadata)`,
      })
    }
    if (!section) return
    if (!colB) {
      entry = null
      return
    }

    const field = splitPrefix(colB)
    if (field) {
      if (!entry) {
        issues.push({ kind: 'field-before-entry', airport: code, line, detail: colB, fatal: true })
        return
      }
      if (entry.fields[field.key] !== undefined) {
        issues.push({
          kind: 'repeated-prefix', airport: code, line,
          detail: `${entry.name}: ${field.key} already = "${entry.fields[field.key]}", also "${field.value}"`,
        })
        entry.fields[field.key] = `${entry.fields[field.key]} | ${field.value}`
        return
      }
      entry.fields[field.key] = field.value
      return
    }

    if (looksLikeUnknownField(colB)) {
      issues.push({ kind: 'unknown-prefix', airport: code, line, detail: colB, fatal: true })
      return
    }

    entry = { airport: code, section, name: colB, line, fields: {} }
    sections.get(section).push(entry)
  })

  return sections
}

// (airport, section, name) is not unique - MID has two CONVENIENCE STORE on
// different floors, CZM two GRAB & GO, HUX two Hasta La Vista. Location is the
// disambiguator; the source row number is the fallback that is always unique.
export const findDuplicateKeys = (sections) => {
  const seen = new Map()
  const duplicates = []
  for (const entries of sections.values()) {
    for (const entry of entries) {
      const key = `${entry.airport}|${entry.section}|${entry.name}`
      if (seen.has(key)) duplicates.push({ key, first: seen.get(key), second: entry.line })
      else seen.set(key, entry.line)
    }
  }
  return duplicates
}
