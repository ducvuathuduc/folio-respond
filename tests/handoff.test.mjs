import test from 'node:test'
import assert from 'node:assert/strict'
import {issueRequest, readHandoff, makeResponse, reviewResponse, applyResponse} from '../web/handoff.mjs'

function fixture(){
 const draft={sourceId:'internal-source-id',quote:'PRIVATE SOURCE QUOTE',blocked:false}
 const row={row:5,question:'What is the process?',answer:'Proposed wording',owner:'Alex',status:'pending',draft,notes:'PRIVATE NOTE',comments:[{text:'PRIVATE COMMENT'}]}
 const second={...row,row:6,question:'Who reviews it?',comments:[]}
 const book={id:'internal-book-id',title:'Questionnaire',customer:'PRIVATE CUSTOMER',data:'PRIVATE XLSX',sheet:'Controls',rows:[row,second]}
 const db={books:[book],sources:[{id:draft.sourceId,revision:1,text:'PRIVATE SOURCE BODY'}],events:[],memory:[]}
 return {db,book,row,second}
}

test('request shares only selected rows and their intended wording',async()=>{
 const {db,book,row,second}=fixture()
 second.owner='Blair'
 await assert.rejects(issueRequest(db,book,'Alex',[row,second]),/assignment/i)
 const {request,record}=await issueRequest(db,book,'Alex',[row])
 assert.deepEqual(readHandoff(JSON.stringify(request)),request)
 assert.deepEqual(request.rows,[{row:5,question:'What is the process?',wording:'Proposed wording'}])
 assert.equal(request.reviewer,'Alex')
 assert.equal(record.bookId,book.id)
 assert.doesNotMatch(JSON.stringify(request),/PRIVATE|internal-/)
})

test('parser enforces bounded, strictly typed files and unique rows',async()=>{
 const {db,book,row}=fixture()
 const {request}=await issueRequest(db,book,'Alex',[row])
 for(const val of ['<html>',JSON.stringify({...request,v:2}),JSON.stringify({...request,rows:[request.rows[0],request.rows[0]]}),JSON.stringify({...request,rows:[{...request.rows[0],row:'5'}]}),JSON.stringify({...request,private:'bad'}),' '.repeat(524289)]){
  assert.throws(()=>readHandoff(val),/handoff|512/i)
 }
 assert.throws(()=>makeResponse(request,[{row:7,comment:'Out of scope',wording:''}]),/request/i)
 assert.throws(()=>makeResponse(request,[{row:5,comment:' ',wording:''}]),/suggestion/i)
})

test('response detects evidence drift and stores fresh rows only once',async()=>{
 const {db,book,row,second}=fixture()
 second.draft={...second.draft,sourceId:'other'}
 db.sources.push({id:'other',revision:1,text:'Second source'})
 const {request,record}=await issueRequest(db,book,'Alex',[row,second])
 const response=makeResponse(request,[{row:5,comment:'Please clarify',wording:''},{row:6,comment:'',wording:'Add this to the draft'}])
 await assert.rejects(reviewResponse(db,response),/request/i)
 db.reviewHandoffs={[request.id]:record}
 db.sources[1].revision++
 assert.deepEqual((await reviewResponse(db,response)).rows.map(r=>r.status),['ready','changed'])
 await assert.rejects(applyResponse(db,response,{6:'draft'},async()=>{}),/changed/i)
 await applyResponse(db,response,{5:'comment'},async()=>{})
 assert.equal(row.comments.length,2)
 assert.match(row.comments[1].text,/Please clarify/)
 assert.equal(row.answer,'Proposed wording')
 assert.equal(row.status,'pending')
 assert.equal((await reviewResponse(db,response)).rows[0].status,'applied')
 await assert.rejects(applyResponse(db,response,{5:'comment'},async()=>{}),/already applied/i)
})

test('draft application is explicit and rolled back if saving fails',async()=>{
 const {db,book,row}=fixture()
 const {request,record}=await issueRequest(db,book,'Alex',[row])
 db.reviewHandoffs={[request.id]:record}
 const response=makeResponse(request,[{row:5,comment:'Internal',wording:'New wording'}])
 await assert.rejects(applyResponse(db,response,{5:'draft'},async()=>{throw Error('disk full')}),/disk full/)
 assert.equal(row.answer,'Proposed wording')
 assert.deepEqual(db.events,[])
 await applyResponse(db,response,{5:'draft'},async()=>{})
 assert.equal(row.answer,'New wording')
 assert.equal(row.status,'pending')
 assert.equal(db.memory.length,0)
 assert.match(row.comments.at(-1).text,/Internal/)
})
