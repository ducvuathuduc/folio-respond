import {api,bookFile} from './store.mjs'
import {ready} from './state.mjs'
import {esc,field} from './ui.mjs'

const MAX_SHEETS = 10
const GROUP_LIMIT = 20 * 1024 * 1024
const mappings = ['sheet','question_col','answer_col','start_row']

function checkSelection(active, selected) {
 if (selected.length < 2 || selected.length > MAX_SHEETS) {
  throw Error(`Select at least two worksheets and at most ${MAX_SHEETS}.`)
 }
 if (new Set(selected).size !== selected.length || selected.some(name => !active.sheets.some(s => s.name === name))) {
  throw Error('Select unique worksheets from the uploaded workbook.')
 }
 if (!active.data || active.data.length * selected.length > GROUP_LIMIT) {
  throw Error('The linked worksheet copies exceed 20 MiB. Select fewer sheets.')
 }
}

function normalizeMapping(mapping) {
 const question_col = String(mapping.question_col ?? '').trim().toUpperCase()
 const answer_col = String(mapping.answer_col ?? '').trim().toUpperCase()
 const start_row = Number(mapping.start_row)
 const column = value => /^[A-Z]{1,3}$/.test(value) && (value.length < 3 || value <= 'XFD')
 if (!column(question_col) || !column(answer_col) || question_col === answer_col ||
  !Number.isInteger(start_row) || start_row < 1 || start_row > 1048576) {
  throw Error(`Check the mapping for ${mapping.sheet}. Choose different columns A through XFD and a valid first row.`)
 }
 return {sheet:mapping.sheet,question_col,answer_col,start_row}
}

export async function createGroup(active, selected, fields, {db,createBook,save}) {
 checkSelection(active,selected.map(m => m.sheet))
 const normalized = selected.map(normalizeMapping)
 const {owner,segment,due,submitter} = fields
 const groupTitle = fields.title?.trim(), customer = fields.customer?.trim()
 if (!groupTitle || !customer) throw Error('Enter a questionnaire name and customer.')
 const groupId = crypto.randomUUID(), groupSize = normalized.length
 const original = {books:db.books,events:db.events,engine:db.engine}
 const hadEngine = Object.hasOwn(db,'engine')
 const target = {...db,books:[...db.books],events:[...db.events]}
 const books = []
 for (const [index, mapping] of normalized.entries()) {
  try {
   const title = groupTitle.slice(0, 97 - mapping.sheet.length).trimEnd() + ' · ' + mapping.sheet
   books.push(await createBook({title,customer,owner,segment,due,submitter, ...mapping,
    data:active.data,filename:active.filename,groupId,groupSize,groupTitle,
    groupIndex:index,groupMapping:mapping},target))
  } catch (error) {
   throw Error(`${mapping.sheet}: ${error.message}`)
  }
 }
 Object.assign(db,{books:target.books,events:target.events,engine:target.engine})
 try {await save()}
 catch (error) {
  Object.assign(db,original)
  if (!hadEngine) delete db.engine
  throw error
 }
 return books
}

function preview(sheet,index,values) {
 const fields = field('Question column',`q${index}`,values.question_col,'pattern="[A-Za-z]{1,3}" required')
  + field('Answer column',`a${index}`,values.answer_col,'pattern="[A-Za-z]{1,3}" required')
  + field('First question row',`r${index}`,values.start_row,'type="number" min="1" max="1048576" required')
 const rows = sheet.preview.map((cells,row) =>
  `<tr><th scope="row">${row + 1}</th>${cells.map(value => `<td>${esc(value)}</td>`).join('')}</tr>`).join('')
 return `<section aria-label="${esc(sheet.name)}"><h3>${esc(sheet.name)}</h3>
  <div class="threecol">${fields}</div>
  <div class="preview"><table aria-label="${esc(sheet.name)} preview"><tbody>${rows}</tbody></table></div></section>`
}

export async function multiSetup(active, fields, ctx) {
 if (!active?.sheets || active.sheets.length < 2) throw Error('This workbook has only one worksheet.')
 const {form,busy,openBook} = ctx
 const choices = active.sheets.map(({name},i) =>
  `<label><span><input type="checkbox" name="s${i}" ${name === fields.sheet ? 'checked' : ''}> ${esc(name)}</span></label>`).join('')
 form('Select worksheets', `<p>Select the worksheets to review for ${esc(fields.title)}. The responses can be downloaded together when all reviews are resolved.</p>${choices}`,
  'Map selected sheets', selected => {
   const sheets = active.sheets.filter((_,i) => selected[`s${i}`] === 'on')
   checkSelection(active,sheets.map(s => s.name))
   form('Map selected worksheets', sheets.map((s,i) => preview(s,i,s.name === fields.sheet ? fields : s)).join(''),
    'Run autofill', values => busy('Reviewing selected worksheets locally…', async () => {
     const selectedMappings = sheets.map(({name},i) => ({
      sheet:name,question_col:values[`q${i}`],answer_col:values[`a${i}`],start_row:values[`r${i}`],
     }))
     const books = await createGroup(active,selectedMappings,fields,ctx)
     openBook(books[0].id)
    }))
  })
}

function groupBooks(db,book) {
 if (!book?.groupId || !book.data || !Number.isInteger(book.groupSize) || book.groupSize < 2 ||
  book.groupSize > MAX_SHEETS) throw Error('Choose a linked worksheet review.')
 const group = db.books.filter(candidate => candidate.groupId === book.groupId)
  .sort((a,b) => a.groupIndex - b.groupIndex)
 if (!group.some(candidate => candidate.id === book.id) || group.length !== book.groupSize ||
  new Set(group.map(candidate => candidate.sheet)).size !== group.length ||
  group.some((candidate,i) => candidate.groupIndex !== i || candidate.groupSize !== book.groupSize ||
   candidate.data !== book.data || candidate.filename !== book.filename || candidate.groupTitle !== book.groupTitle ||
   mappings.some(key => candidate[key] !== candidate.groupMapping?.[key]))) {
  throw Error('The linked reviews have an incomplete group, mismatched input or changed mapping.')
 }
 for (const member of group) {
  const rows = member.rows
  if (!ready(db,member) || rows.some(row => !row.answer?.trim() ||
   row.status === 'approved' && !db.sources.some(source => source.id === row.draft?.sourceId))) {
   throw Error(`${member.sheet} still needs review before you can download the combined workbook.`)
  }
 }
 return group
}

async function base64(blob) {
 const bytes = new Uint8Array(await blob.arrayBuffer())
 let raw = ''
 for (let start = 0; start < bytes.length; start += 16384) {
  raw += String.fromCharCode(...bytes.subarray(start,start + 16384))
 }
 return btoa(raw)
}

export async function combined(db,book) {
 const group = groupBooks(db,book).map(member => ({
  mapping:bookFile(member),
  rows:member.rows.map(({row,question,status,answer}) => ({row,question,status,answer})),
 }))
 for (const {mapping,rows} of group) {
  const sourceRows = await api('rows',mapping)
  const byRow = new Map(rows.map(row => [row.row,row.question]))
  if (rows.length !== sourceRows.length || byRow.size !== rows.length ||
   sourceRows.some(r => byRow.get(r.row) !== r.question)) {
   throw Error(`Review rows for ${mapping.sheet} no longer match the original worksheet.`)
  }
 }
 let data = book.data, result
 for (const [index,{mapping,rows}] of group.entries()) {
  result = await api('export',{...mapping,data,reviews:rows.map(({row,status,answer}) => ({row,status,answer}))},true)
  if (index < group.length - 1) data = await base64(result)
 }
 return result
}
