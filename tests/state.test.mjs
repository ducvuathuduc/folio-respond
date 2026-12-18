import test from 'node:test'
import assert from 'node:assert/strict'
import * as s from '../web/state.mjs'
const source = {id:'a',revision:1,text:'Held for 30 days.',scope:'company',entity:'Atlas',expires:''}
function init() {
 const r = {row:2,question:'How long?',answer:'',draft:{sourceId:'a',answer:source.text,quote:source.text,blocked:false,reason:'policy'}}
 const db = {company:'Atlas',sources:[source,{...source,id:'b'}],books:[],memory:[],events:[]}
 const book = {id:'f',title:'Demo',rows:[r,{...r,row:3,question:'Other?',draft:{...r.draft,sourceId:'b'}}]}
 db.books.push(book)
 return {r,book,db}
}
test('edit revokes review and exact memory',()=>{
 const {db,book,r}=init()
 assert.equal(typeof s.decide,'function')
 s.decide(db,book,r,'approved','Custom approved text')
 assert.equal(s.recall(db,r),'Custom approved text')
 s.edit(db,book,r,'Changed')
 assert.equal(r.status,'pending')
 assert.equal(s.recall(db,r),'')
 assert.equal(s.ready(db,book),false)
})
test('revision only opens linked rows across workbooks, keeping old proof',()=>{
 const {db,book,r}=init()
 db.books.push(structuredClone({...book,id:'g'}))
 for(const b of db.books)for (const item of b.rows)s.decide(db,b,item,'approved',item.draft.answer)
 assert.ok(s.ready(db,book))
 s.revise(db,{...source,text:'Held for 14 days.'})
 for(const b of db.books){
  assert.equal(b.rows[0].status,'stale')
  assert.equal(b.rows[0].previous.quote,source.text)
  assert.equal(b.rows[1].status,'approved')
 }
 assert.equal(s.recall(db,r),'')
 assert.ok(!s.ready(db,book))
})
test('blocked assertion cannot be approved, explicit gap can be recorded',()=>{
 const {db,book,r}=init()
 r.draft.blocked=true
 assert.throws(()=>s.decide(db,book,r,'approved','Yes'))
 s.decide(db,book,r,'gap','')
 assert.equal(r.status,'gap')
 assert.ok(r.answer.includes('verified'))
 assert.equal(s.recall(db,r),'')
})
test('new evidence invalidates gaps, old expiry cannot remain approved',()=>{
 const {db,book,r}=init()
 s.decide(db,book,r,'gap','')
 s.decide(db,book,book.rows[1],'approved','Answer')
 s.revise(db,{...source,id:'c'})
 assert.equal(r.status,'stale')
 assert.equal(book.rows[1].status,'approved')
 db.sources.find(s=>s.id==='b').expires='2000-01-01'
 s.expire(db)
 assert.equal(book.rows[1].status,'stale')
})


test('editing retention must not reopen a separately acknowledged audit gap',()=>{
 const {db,book,r}=init()
 s.decide(db,book,r,'gap','')
 s.revise(db,{...db.sources[1],text:'14 days'})
 assert.equal(r.status,'gap')
})
test('imported text is preserved while approval remains blocked',()=>{
 assert.equal(typeof s.initialAnswer,'function')
 assert.equal(s.initialAnswer('Existing', {blocked:true,answer:''},''),'Existing')
})
