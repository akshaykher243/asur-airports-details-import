// Minimal ODF-aware XML scanner. A general XML library is not needed: the shape
// consumed here is table:table > table:table-row > table:table-cell > text:p, and
// everything else is skipped. Written as a scanner rather than a regex sweep
// because cell text can nest arbitrarily deep (text:span, text:a for hyperlinks).

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

const decode = (s) =>
  s.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole
    }
    return ENTITIES[code] ?? whole
  })

const parseAttrs = (raw) => {
  const attrs = {}
  for (const m of raw.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) attrs[m[1]] = decode(m[2])
  return attrs
}

// A repeated run is how ODF encodes "this cell/row is identical N times". Excel
// Online emits runs in the tens of thousands to pad a sheet to its grid width, so
// runs are capped - past the last real value they are empty padding either way.
const REPEAT_CAP = 64

export const parseSheets = (xml) => {
  const sheets = new Map()
  let sheet = null
  let row = null
  let cell = null
  let para = null // text buffer for the text:p currently open
  let depthInCell = 0

  const tagRe = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g
  let match
  let cursor = 0

  while ((match = tagRe.exec(xml)) !== null) {
    const [whole, closing, name, attrRaw, selfClosing] = match

    // Text between the previous tag and this one belongs to the open paragraph.
    if (para !== null && match.index > cursor) {
      para.push(decode(xml.slice(cursor, match.index)))
    }
    cursor = tagRe.lastIndex

    if (closing) {
      if (name === 'table:table') {
        sheet = null
      } else if (name === 'table:table-row' && row) {
        sheet?.push(row)
        row = null
      } else if (name === 'table:table-cell' || name === 'table:covered-table-cell') {
        if (cell) {
          const value = cell.paras.join('\n')
          for (let i = 0; i < cell.repeat; i++) row?.push(value)
          cell = null
        }
      } else if (name === 'text:p' && para) {
        cell?.paras.push(para.join(''))
        para = null
      }
      continue
    }

    const attrs = attrRaw ? parseAttrs(attrRaw) : {}

    if (name === 'table:table') {
      sheet = []
      sheets.set(attrs['table:name'] ?? `sheet-${sheets.size}`, sheet)
    } else if (name === 'table:table-row') {
      row = []
      // Row repeats are trailing padding in this workbook; a repeated row is
      // emitted once so row numbers stay aligned with what a human sees.
      row.repeat = Math.min(Number(attrs['table:number-rows-repeated'] ?? 1), REPEAT_CAP)
    } else if (name === 'table:table-cell' || name === 'table:covered-table-cell') {
      cell = {
        paras: [],
        repeat: Math.min(Number(attrs['table:number-columns-repeated'] ?? 1), REPEAT_CAP),
      }
      if (selfClosing) {
        for (let i = 0; i < cell.repeat; i++) row?.push('')
        cell = null
      }
    } else if (name === 'text:p') {
      if (selfClosing) cell?.paras.push('')
      else para = []
    } else if (name === 'text:s' && para) {
      // <text:s/> encodes a run of literal spaces.
      para.push(' '.repeat(Number(attrs['text:c'] ?? 1)))
    } else if (name === 'text:tab' && para) {
      para.push('\t')
    }
  }

  return sheets
}

export const cellAt = (row, index) => (row[index] ?? '').replace(/ /g, ' ').trim()
