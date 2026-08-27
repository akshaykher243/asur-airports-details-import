import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

// An .ods file is a ZIP archive whose content.xml holds the sheet data. Node has
// no zip reader, and this tool deliberately ships zero dependencies, so the
// central directory is walked by hand. Only the two compression methods LibreOffice
// and Excel Online actually emit are supported - stored (0) and deflate (8);
// anything else throws rather than returning silent garbage.
const EOCD_SIG = 0x06054b50
const CEN_SIG = 0x02014b50

const findEocd = (buf) => {
  // The EOCD sits at the end, after a comment field of up to 64 KB.
  const min = Math.max(0, buf.length - 66000)
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i
  }
  throw new Error('Not a ZIP archive: end-of-central-directory record not found')
}

const readEntry = (buf, offset) => {
  if (buf.readUInt32LE(offset) !== CEN_SIG) {
    throw new Error(`Corrupt central directory at offset ${offset}`)
  }
  const method = buf.readUInt16LE(offset + 10)
  const compressedSize = buf.readUInt32LE(offset + 20)
  const nameLen = buf.readUInt16LE(offset + 28)
  const extraLen = buf.readUInt16LE(offset + 30)
  const commentLen = buf.readUInt16LE(offset + 32)
  const localOffset = buf.readUInt32LE(offset + 42)
  const name = buf.toString('utf8', offset + 46, offset + 46 + nameLen)
  return {
    name,
    method,
    compressedSize,
    localOffset,
    next: offset + 46 + nameLen + extraLen + commentLen,
  }
}

const inflateEntry = (buf, entry) => {
  // The local header repeats the name/extra lengths, and its extra field can
  // differ in length from the central one - so the data offset must be read here.
  const nameLen = buf.readUInt16LE(entry.localOffset + 26)
  const extraLen = buf.readUInt16LE(entry.localOffset + 28)
  const start = entry.localOffset + 30 + nameLen + extraLen
  const raw = buf.subarray(start, start + entry.compressedSize)
  if (entry.method === 0) return raw
  if (entry.method === 8) return inflateRawSync(raw)
  throw new Error(`Unsupported zip compression method ${entry.method} for ${entry.name}`)
}

export const readArchiveMember = (odsPath, member) => {
  const buf = readFileSync(odsPath)
  const eocd = findEocd(buf)
  const count = buf.readUInt16LE(eocd + 10)
  let offset = buf.readUInt32LE(eocd + 16)
  for (let i = 0; i < count; i++) {
    const entry = readEntry(buf, offset)
    if (entry.name === member) return inflateEntry(buf, entry)
    offset = entry.next
  }
  throw new Error(`${member} not found in ${odsPath}`)
}
