import test from 'node:test'
import assert from 'node:assert/strict'
import {createGroup,combined} from '../web/multisheet.mjs'

const active = {data:'eHl6',filename:'Buyer.xlsx',sheets:[{name:'Access'},{name:'Retention'}]}
const maps = active.sheets.map(({name:sheet}) => ({sheet,question_col:'A',answer_col:'B',start_row:2}))
const metadata = {title:'Review',customer:'Buyer',owner:'Owner'}
const old = {id:'original',rows:[]}
const makeDb = () => ({company:'Company',books:[old],events:['old event'],sources:[],engine:'old engine'})
const draft = ({sheet}) => [{row:2,question:`Review ${sheet}`,answer:'Not verified.',status:'gap'}]
function stage(fields, target) {
 const book = {...fields,id:fields.sheet,rows:draft(fields)}
 target.books.unshift(book)
 target.events.unshift('new event')
 target.engine = 'new engine'
 return book
}

test('linked setup stages every workbook and saves once after all succeed', async () => {
 const db = makeDb()
 let saves = 0
 const books = await createGroup(active,maps,metadata,{
  db, async createBook(fields,target) {assert.deepEqual(db.books,[old]);return stage(fields,target)},
  async save() {saves++;assert.equal(db.books.length,3)},
 })
 assert.equal(saves,1)
 assert.equal(books[0].groupId, books[1].groupId)
 assert.deepEqual(books.map(book => [book.title,book.groupSize,book.groupMapping]), [
  ['Review · Access',2,maps[0]],['Review · Retention',2,maps[1]],
 ])
})

test('failure while staging or saving restores the same books, activity and engine', async () => {
 for (const failOn of ['Retention','save']) {
  const db = makeDb()
  let saves = 0
  await assert.rejects(createGroup(active,maps,metadata,{
   db,
   async createBook(fields,target) {
    if (fields.sheet === failOn) throw Error('sheet failure')
    return stage(fields,target)
   },
   async save() {saves++;throw Error('storage failure')},
  }), /failure/)
  assert.deepEqual(db,makeDb())
  assert.equal(saves, failOn === 'save' ? 1 : 0)
 }
})

test('invalid selections and mapping reject before any draft', async () => {
 const ctx = {db:makeDb(),createBook() {assert.fail('unexpected draft')}}
 await assert.rejects(createGroup(active,[maps[0]],metadata,ctx), /at least two/i)
 await assert.rejects(createGroup(active,[maps[0],maps[0]],metadata,ctx), /unique/i)
 await assert.rejects(createGroup(active,[maps[0],{...maps[1],answer_col:'XFE'}],metadata,ctx), /mapping/i)
 await assert.rejects(createGroup({...active,data:'A'.repeat(11 * 1024 * 1024)},maps,metadata,ctx), /20 MiB/i)
})

test('combined checks every original worksheet before applying answers in sequence', async t => {
 const db = makeDb()
 const books = await createGroup(active,maps,metadata,{db,createBook:stage,save() {}})
 const calls = []
 t.mock.method(globalThis,'fetch',async (url, options) => {
  const payload = JSON.parse(options.body)
  calls.push([url,payload.sheet,payload.data])
  if (url === '/api/rows') return Response.json(draft(payload))
  assert.deepEqual(payload.reviews,[{row:2,status:'gap',answer:'Not verified.'}])
  return new Response(payload.sheet)
 })
 const result = await combined(db,books[0])
 assert.equal(await result.text(),'Retention')
 assert.deepEqual(calls,[
  ['/api/rows','Access',active.data],['/api/rows','Retention',active.data],
  ['/api/export','Access',active.data],['/api/export','Retention',btoa('Access')],
 ])
 calls.length = 0
 books[1].rows[0].status = 'stale'
 await assert.rejects(combined(db,books[0]), /Retention.*review/i)
 assert.equal(calls.length,0)
 books[1].rows[0].status = 'gap'
 books[1].answer_col = 'C'
 await assert.rejects(combined(db,books[0]), /mapping/i)
 assert.equal(calls.length,0)
 books[1].answer_col = 'B'
 books[1].rows[0].question = 'Replaced question'
 await assert.rejects(combined(db,books[0]), /original worksheet/i)
 assert.equal(calls.filter(([url]) => url === '/api/export').length,0)
})
