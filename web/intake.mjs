import {done} from './state.mjs'
import {esc} from './ui.mjs'

const LIMIT = 5 * 1024 * 1024
const MAX_ROWS = 200
const SHEET = 'Questionnaire'
const QUESTION = /^(question(s| text)?|security question|control question|prompt|requirements?)$/i
const ANSWER = /^(answers?|responses?|vendor (answer|response)|supplier (answer|response)|company response)$/i

export function parseDelimited(input, delimiter) {
 const value = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
 if (value.length > LIMIT) throw Error('Use at most 5 MB of questionnaire text.')
 const rows = []
 let row = [], field = '', quoted = false, closed = false
 const endField = () => {
  row.push(field);field = '';closed = false
  if (row.length > 100) throw Error('Use at most 100 columns.')
 }
 const endRow = () => {
  endField()
  if (row.some(cell => cell.trim())) rows.push(row)
  if (rows.length > MAX_ROWS + 1) throw Error('Use at most 200 questions plus a header.')
  row = []
 }
 for (let i = 0; i < value.length; i++) {
  const char = value[i]
  if (quoted) {
   if (char !== '"') field += char
   else if (value[i + 1] === '"') {field += char;i++}
   else {quoted = false;closed = true}
  } else if (char === delimiter) endField()
  else if (char === '\n') endRow()
  else if (closed) throw Error('Unexpected text after a closing quote.')
  else if (char === '"' && !field) quoted = true
  else if (char === '"' && delimiter === ',') throw Error('Enclose CSV fields containing a quote in double quotes.')
  else field += char
 }
 if (quoted) throw Error('Close the quoted field before importing.')
 if (field || row.length || closed) endRow()
 return rows
}

export function portalReference(raw) {
 if (!raw?.trim()) return ''
 let url
 try {url = new URL(raw)} catch {}
 if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
  throw Error('Use a public-format HTTP or HTTPS address without credentials.')
 }
 return url.href
}

function mapRows(rows, requireHeader = false) {
 const [first = []] = rows
 const question = first.findIndex(cell => QUESTION.test(cell.trim()))
 const answer = first.findIndex(cell => ANSWER.test(cell.trim()))
 if (requireHeader && question < 0) return null
 if (question < 0 && rows.some(row => row.length > 2)) {
  throw Error('Add a Question header and an optional Response header for files with more than two columns.')
 }
 const header = question >= 0
 const mapped = rows.slice(header ? 1 : 0).map(row => [
  (row[header ? question : 0] || '').trim(),
  row[header ? answer : 1] || '',
 ]).filter(([q]) => q)
 if (!mapped.length) throw Error('Add at least one question.')
 if (mapped.length > MAX_ROWS) throw Error('Use at most 200 questions.')
 for (const row of mapped) for (const cell of row) {
  if (cell.length > 32767 || /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(cell)) {
   throw Error('Each cell needs valid text and at most 32,767 characters.')
  }
 }
 return mapped
}

function workbook(rows) {
 const zip = globalThis.fflate?.zipSync
 if (!zip) throw Error('The workbook library is unavailable.')
 const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
 const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
 const rel = 'http://schemas.openxmlformats.org/package/2006/relationships'
 const escape = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const data = [['Question','Response'],...rows].map((row,i) => {
  const place = i + 1
  const cells = row.map((value,j) => `<c r="${j ? 'B' : 'A'}${place}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`)
  return `<row r="${place}">${cells.join('')}</row>`
 }).join('')
 const parts = {
  '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  '_rels/.rels': `<Relationships xmlns="${rel}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<workbook xmlns="${sheetNs}" xmlns:r="${office}"><sheets><sheet name="${SHEET}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${rel}"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  'xl/worksheets/sheet1.xml': `<worksheet xmlns="${sheetNs}"><sheetData>${data}</sheetData></worksheet>`,
 }
 const encoder = new TextEncoder()
 const bytes = zip(Object.fromEntries(Object.entries(parts).map(([path, xml]) => [path, encoder.encode(xml)])), {level:1})
 if (bytes.length > LIMIT) throw Error('The converted workbook exceeds 5 MB.')
 let raw = ''
 for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i + 16384))
 return btoa(raw)
}

// Read only the canonical document part. Relationships, images, and other
// package members never enter the XML parser or the new workbook.
function wordPart(bytes) {
 const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
 const u16 = offset => view.getUint16(offset, true)
 const u32 = offset => view.getUint32(offset, true)
 const valid = condition => {if (!condition) throw Error('This Word file has an invalid or unsupported ZIP package.')}
 const decoder = new TextDecoder('utf-8', {fatal:true})
 let end = bytes.length - 22
 const min = Math.max(0, end - 65535)
 while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
 valid(end >= min && !u16(end + 4) && !u16(end + 6))
 const count = u16(end + 10), directory = u32(end + 16)
 valid(count > 0 && count <= 4096 && count === u16(end + 8) && directory + u32(end + 12) === end)
 let entry = directory, selected
 const names = new Set()
 for (let i = 0; i < count; i++) {
  valid(entry + 46 <= end && u32(entry) === 0x02014b50)
  const length = u16(entry + 28), flags = u16(entry + 8), method = u16(entry + 10)
  const next = entry + 46 + length + u16(entry + 30) + u16(entry + 32)
  const local = u32(entry + 42), compressed = u32(entry + 20), expanded = u32(entry + 24)
  valid(next <= end && length && !(flags & ~0x080e) && !u16(entry + 34) &&
   (method === 0 || method === 8) && local + 30 + length <= directory && u32(local) === 0x04034b50 &&
   flags === u16(local + 6) && method === u16(local + 8) && length === u16(local + 26))
  const data = local + 30 + length + u16(local + 28)
  valid(data + compressed <= directory && (method !== 0 || compressed === expanded))
  const name = decoder.decode(bytes.subarray(entry + 46, entry + 46 + length))
  const key = name.toLowerCase()
  valid(name === decoder.decode(bytes.subarray(local + 30, local + 30 + length)) &&
   !names.has(key) && !/[\\:\x00-\x1f]/.test(name) &&
   key.replace(/\/$/, '').split('/').every(part => part && part !== '..' && part !== '.'))
  names.add(key)
  if (name === 'word/document.xml') {
   valid(expanded > 0 && expanded <= LIMIT)
   selected = {payload:bytes.subarray(data, data + compressed), expanded, method}
  }
  entry = next
 }
 valid(entry === end && selected && names.has('[content_types].xml'))
 return selected
}

async function readWord(file) {
 const {payload,expanded,method} = wordPart(new Uint8Array(await file.arrayBuffer()))
 let xml = payload
 if (method === 8) {
  const reader = new Blob([payload]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  xml = new Uint8Array(expanded)
  let offset = 0
  try {
   while (true) {
    const {done,value} = await reader.read()
    if (done) break
    if (offset + value.length > expanded) throw Error('The Word document exceeds its declared size.')
    xml.set(value, offset)
    offset += value.length
   }
   if (offset !== expanded) throw Error('The Word document has an invalid size.')
  } catch (error) {
   await reader.cancel().catch(() => {})
   throw error
  }
 }
 const text = new TextDecoder('utf-8', {fatal:true}).decode(xml)
 if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error('Word document types and entity declarations are unsupported.')
 const doc = new DOMParser().parseFromString(text, 'application/xml')
 const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
 if (doc.documentElement.localName !== 'document' || doc.documentElement.namespaceURI !== ns ||
  doc.getElementsByTagNameNS('http://www.mozilla.org/newlayout/xml/parsererror.xml','parsererror').length) {
  throw Error('Choose a valid Word document.')
 }
 const children = (node, tag) => [...(node?.children ?? [])].filter(c => c.namespaceURI === ns && c.localName === tag)
 const body = children(doc.documentElement,'body')[0]
 const tables = children(body,'tbl').map(table => {
  const rows = children(table,'tr').map(row => children(row,'tc'))
  const value = cell => children(cell,'p').map(p => Array.from(
   p.getElementsByTagNameNS(ns,'*'), node => {
    if (node.localName === 't') return node.textContent
    if (node.localName === 'tab') return '\t'
    if (['br','cr'].includes(node.localName)) return '\n'
    return ''
   }).join('')).join('\n')
  if (!rows[0]?.some(cell => QUESTION.test(value(cell).trim()))) return null
  if (['tbl','gridSpan','vMerge','gridBefore','gridAfter','altChunk','drawing','object','del','ins'].some(tag =>
   [...table.getElementsByTagNameNS(ns,tag)].some(node => tag !== 'gridSpan' || node.getAttributeNS(ns,'val') !== '1'))) {
   throw Error('Use a plain Word questionnaire table without merged cells, nested content, or tracked edits.')
  }
  if (rows.some(row => row.length !== rows[0].length)) throw Error('The Word table needs the same columns on each row.')
  return mapRows(rows.map(row => row.map(value)),true)
 }).filter(Boolean)
 if (tables.length !== 1) throw Error('Choose a Word document with exactly one table headed Question.')
 return tables[0]
}

const modes = {
 paste:['Paste portal questions','Paste one question per line, or paste tab-separated questions and existing responses.'],
 csv:['Import a CSV export','Use Question and Response headers, or put the question first and the response second.'],
 docx:['Import a Word questionnaire','Select a .docx with a Question column and optional Response column in one table. Folio creates a new .xlsx for review and download.'],
}

export function uploadChoices() {
 return `<div class="intake-choices" aria-label="Other questionnaire sources">${Object.entries(modes).map(([mode,[label]]) =>
  `<button type="button" class="btn" data-intake="${mode}">${label}</button>`).join('')}</div>`
}

export async function intakeAction(name, _el, ctx) {
 if (!Object.hasOwn(modes, name)) return
 const {form,metadata,save,openBook,createBook,busy} = ctx
 const [title,description] = modes[name]
 const input = name === 'paste'
  ? '<label>Questions<textarea id="intake-source" name="questions" rows="8" required></textarea></label>'
  : `<label>${name === 'csv' ? 'CSV file' : 'Word file'}<input id="intake-source" type="file" accept=".${name}" required></label>`
 const address = name === 'docx' ? '' : '<label>Portal URL (optional)<input name="portal_url" type="url" maxlength="2048"></label><p>For your reference. Folio never opens this address. Leave out access tokens.</p>'
 form(title,`<p>${description}</p>${input}${address}`,'Preview questions', fields => busy('Reading questions…', async () => {
  const portal_url = portalReference(fields.portal_url)
  let rows, base = 'Portal questionnaire'
  if (name === 'paste') rows = mapRows(parseDelimited(fields.questions, '\t'))
  else {
   const file = document.querySelector('#intake-source').files[0]
   if (!file || !file.name.toLowerCase().endsWith('.'+name) || !file.size || file.size > LIMIT) {
    throw Error(`Choose a .${name} file of up to 5 MB.`)
   }
   base = file.name.slice(0, -name.length - 1)
   rows = name === 'docx' ? await readWord(file) : mapRows(parseDelimited(await file.text(), ','))
  }
  const preview = rows.slice(0, 12).map(([question,answer]) =>
   `<tr><td>${esc(question)}</td><td>${esc(answer)}</td></tr>`).join('')
  form('Preview questions', `<p>${rows.length} ${rows.length === 1 ? 'question' : 'questions'} found. Review and download a new .xlsx workbook.</p>
   ${portal_url ? `<p class="intake-reference">Portal reference <span>${esc(portal_url)}</span></p>` : ''}
   <div class="preview intake-preview"><table><caption>First ${Math.min(rows.length,12)} rows</caption><thead><tr><th>Question</th><th>Existing response</th></tr></thead><tbody>${preview}</tbody></table></div>
   ${metadata({title:base.slice(0,100),submitter:'Local user'})}`, 'Run autofill', async details => {
   if (!details.title.trim() || !details.customer.trim()) throw Error('Enter a questionnaire name and customer.')
   await busy('Reviewing evidence locally…', async () => {
    const filename = details.title.trim().replace(/[\\/:*?"<>|]/g, '_')+'.xlsx'
    const book = await createBook({...details,filename,data:workbook(rows),sheet:SHEET,question_col:'A',
     answer_col:'B',start_row:2,intake:name,portal_url})
    await save()
    openBook(book.id)
   })
  })
 }))
}

export function answerText(book) {
 if (!book?.completed || !book.rows.length || !book.rows.every(done)) {
  throw Error('Complete the questionnaire review before copying responses.')
 }
 const cell = value => {
  const safe = value.replace(/[\t\r\n]/g, ' ').trim()
  return /^[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/u.test(safe) ? "'"+safe : safe
 }
 return ['Question\tResponse',...book.rows.map(r => [cell(r.question),cell(r.answer)].join('\t'))].join('\n')
}

export async function copyAnswers(book) {
 const text = answerText(book)
 try {await navigator.clipboard.writeText(text)}
 catch {throw Error('Clipboard access is unavailable. Allow it in your browser and try again.')}
 return book.rows.length
}
