// RFC 4180. Location values contain commas ("T2: Departures Lounges A & B; T3: ...")
// and a few carry quotes, so every field is quoted unconditionally - cheaper to read
// than a conditional rule, and immune to a value gaining a comma later.
const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`

// Column names are field PATHS for @payloadcms/plugin-import-export, which splits
// every header on underscore (unflattenObject). So `airport_code` would become
// { airport: { code } } and `source_row` { source: { row } } - both wrong. Single
// segment names, or camelCase, are required. The one intentional exception is the
// `_<locale>` suffix, which the plugin resolves against configured locale codes:
// `name_en` correctly becomes { name: { en: ... } } on a localized field.
export const COLUMNS = [
  'airport', 'section', 'name_en', 'category_en', 'location_en',
  'phone', 'email', 'website', 'hours', 'access', 'legacyId',
]

// The CMS `section` field is a select whose values are slugs, not the workbook's
// display headings - "SHOPPING" is rejected, "shopping" is accepted.
const SECTION_VALUES = {
  SHOPPING: 'shopping',
  DINING: 'dining',
  LOUNGE: 'lounge',
  'OTHER SERVICES': 'other-services',
  'GROUND TRANSPORT': 'ground-transport',
}

// The workbook writes websites as bare hostnames ("www.abito.com.mx"). The CMS
// `website` field validates as an absolute URL, so a scheme is added here rather
// than letting all 104 rows fail validation on import.
//
// Two listings carry two URLs in one cell - OAX GO MÉXICO ("www.gomexico.travel /
// www.gomexico.org") and MID TERE CAZOLA (two separate Website: lines). The field
// holds one URL, so the first is kept and the rest are reported by
// `extraWebsites` rather than silently concatenated into a value that fails
// validation. Splitting only on a whitespace-padded separator, so a URL path is
// never cut in half.
const splitUrls = (value) =>
  String(value ?? '').split(/\s+[|/]\s+/).map((v) => v.trim()).filter(Boolean)

const toAbsoluteUrl = (value) =>
  /^https?:\/\//i.test(value) ? value : `https://${value}`

export const websiteParts = (raw) => {
  const [first, ...rest] = splitUrls(raw)
  return { website: first ? toAbsoluteUrl(first) : '', extraWebsites: rest }
}

// Location and Locations are the same field spelled two ways (the plural is used on
// CUN for shops in more than one terminal). They collapse to one column.
export const toRecord = (entry) => ({
  airport: entry.airport,
  section: SECTION_VALUES[entry.section] ?? entry.section,
  name_en: entry.name,
  category_en: entry.fields.Category ?? '',
  location_en: entry.fields.Locations ?? entry.fields.Location ?? '',
  phone: [entry.fields.Phone, entry.fields.Direct].filter(Boolean).join(' | '),
  email: entry.fields.Email ?? '',
  website: websiteParts(entry.fields.Website).website,
  hours: entry.fields.Hours ?? '',
  access: [entry.fields.Access, entry.fields.Important].filter(Boolean).join(' | '),
  // The source row number is the only always-unique key: (airport, section, name)
  // collides on three real records (two CONVENIENCE STORE at MID, etc).
  legacyId: `${entry.airport}-${entry.line}`,
})

// The workbook's Spanish and Portuguese columns are empty. Emitting `name_es: ''`
// would make the plugin write an empty string into the Spanish locale rather than
// leave it unset, so the locale columns are opt-in and only appear once there is
// copy to put in them.
export const withLocaleColumns = (locales) => [
  ...COLUMNS,
  ...locales.flatMap((l) => [`name_${l}`, `category_${l}`, `location_${l}`]),
]

export const toCsv = (records) =>
  [COLUMNS.join(','), ...records.map((r) => COLUMNS.map((c) => quote(r[c])).join(','))].join('\n') + '\n'
