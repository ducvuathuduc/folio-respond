export const maximumFileSize = 4 * 1024 * 1024

export function expiryTime(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(value)
  if (!match) return NaN
  const day = Date.parse(match[1])
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== match[1]) return NaN
  return match[0] === match[1] ? day + 86_400_000 : Date.parse(value)
}

export function expiryStatus(value, now = Date.now()) {
  if (value === '') return 'unspecified'
  const end = expiryTime(value)
  if (!Number.isFinite(end)) return 'invalid'
  return now >= end ? 'expired' : 'current'
}

function cleanString(value, optional = false) {
  if (optional && (value === undefined || value === null)) return ''
  if (typeof value !== 'string' || (!optional && !value.trim())) throw new Error('Expected text.')
  return value.trim()
}

export function parseLibrary(text) {
  if (typeof text !== 'string' || text.length > maximumFileSize) {
    throw new Error('Choose a Folio JSON file up to 4 MB.')
  }
  let raw
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('This file is not valid JSON.')
  }
  if (raw?.format !== 'folio-approved-v1' || !Array.isArray(raw.answers)) {
    throw new Error('Choose an approved answers JSON export from Folio.')
  }
  if (typeof raw.company !== 'string' || !raw.company.trim()) {
    throw new Error('This export is missing its company name.')
  }
  const answers = raw.answers.map((entry, index) => {
    try {
      const expires = cleanString(entry.expires, true)
      if (expiryStatus(expires) === 'invalid') throw new Error('Invalid expiry.')
      const revision = Number.isFinite(entry.revision) ? String(entry.revision) : cleanString(entry.revision)
      return {
        question: cleanString(entry.question),
        answer: cleanString(entry.answer),
        sourceTitle: cleanString(entry.sourceTitle),
        revision,
        expires,
        segment: cleanString(entry.segment, true),
      }
    } catch {
      throw new Error(`Answer ${index + 1} is missing required text, provenance, or a valid expiry date.`)
    }
  })
  return { format: raw.format, company: raw.company.trim(), answers }
}

function normalized(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
}

export function findAnswers(answers, query, segment) {
  const terms = normalized(query).match(/[\p{L}\p{N}]+/gu) ?? []
  return answers.filter(entry => {
    if (segment && entry.segment !== segment) return false
    const haystack = normalized([entry.question, entry.answer, entry.sourceTitle, entry.segment].join(' '))
    return terms.every(term => haystack.includes(term))
  })
}

function questionKey(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().replace(/\s*\*$/, '').replace(/\s*\?$/, '').trim()
}

export function matchPortalAnswers(fields, answers, segment, now = Date.now()) {
  const indexedAnswers = new Map()
  for (const entry of answers) {
    if (segment && entry.segment && entry.segment !== segment) continue
    const key = questionKey(entry.question)
    const bucket = indexedAnswers.get(key) ?? []
    bucket.push(entry)
    indexedAnswers.set(key, bucket)
  }
  const labelCounts = new Map()
  for (const field of fields) {
    const key = questionKey(field.label)
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1)
  }
  const matches = []
  for (const field of fields) {
    const key = questionKey(field.label)
    if (!key || field.occupied || labelCounts.get(key) !== 1) continue
    const candidates = indexedAnswers.get(key)
    if (candidates?.length !== 1) continue
    const [entry] = candidates
    if (entry.expires && expiryStatus(entry.expires, now) !== 'current') continue
    if (!field.multiline && /[\r\n]/.test(entry.answer)) continue
    if (field.maxLength >= 0 && entry.answer.length > field.maxLength) continue
    matches.push({ ...field, entry })
  }
  return matches
}
