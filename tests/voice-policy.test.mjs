import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as v from '../web/voice-policy.mjs'

const retention={row:3,question:'When is customer data deleted?',answer:'Data is deleted within 30 days.',draft:{quote:'Customer data is deleted within 30 days.',sourceId:'p'},status:'pending'}
const audit={row:4,question:'SOC 2 Type II?',answer:'',draft:{blocked:true,sourceId:'n',quote:'Vendor has a report.',reason:'This is provider evidence only.'},status:'pending'}
const rows=[{row:2,question:'How do you encrypt at rest?'},retention,audit]
const book={id:'one',answer_col:'C',rows}
const src={id:'p',title:'Retention policy',revision:2}
test('spoken edits bind to row, source and answer',()=>{
 assert.equal(typeof v.binding,'function')
 const token=v.binding(book,retention,src)
 assert.equal(token,v.binding(book,structuredClone(retention),src))
 for (const r of [audit,{...retention,answer:'14 days'},{...retention,status:'approved'}])
  assert.notEqual(token,v.binding(book,r,src))
 assert.notEqual(token,v.binding(book,retention,{...src,revision:3}))
 assert.notEqual(token,v.binding({...book,id:'other'},retention,src))
})
test('only a supported exact phrase can become an answer by voice',()=>{
 assert.equal(v.canUse(retention,'within 30 days'),true)
 for(const text of ['30','within 14 days','within fourteen days','30 weeks','not deleted within 30 days','']){
   assert.equal(v.canUse(retention,text),false,text)
 }
 assert.equal(v.canUse(audit,'Vendor has a report.'),false)
 assert.equal(v.canUse({...retention,draft:{quote:'Not within 30 days.'}},'within 30 days'),false)
})
test('voice navigation respects visible order, changed rows and gap state',()=>{
 assert.equal(v.target(rows,2,{kind:'find',topic:'retention'}).row,3)
 assert.equal(v.target(rows,3,{kind:'next'}).row,4)
 assert.equal(v.target(rows,2,{kind:'previous'}).row,4)
 assert.equal(v.target(rows,2,{kind:'gap'}).row,4)
 assert.equal(v.target([retention],3,{kind:'gap'}),undefined)
 assert.equal(v.target([{...audit,status:'gap'}],3,{kind:'gap'}),undefined)
 assert.equal(v.target([],3,{kind:'next'}),undefined)
 assert.equal(v.target([retention],3,{kind:'find',topic:'audit'}),undefined)
})
test('speaker distinguishes evidence, proposed responses, gaps and earlier text',()=>{
 assert.match(v.script('evidence',retention,src),/Retention policy.*30 days/)
 assert.match(v.script('read',audit),/provider evidence only/)
 assert.doesNotMatch(v.script('read',audit),/Vendor has a report/)
 assert.match(v.script('changes',{...retention,previous:{quote:'Old 90 days.'}},src),/90 days.*30 days/)
 assert.ok(v.script('read',{...retention,answer:'x'.repeat(5000)},src).length<800)
})

test('discard claims that remove a condition or exception',()=>{
 for (const [quote,text] of [
  ['We delete customer data within 30 days when retention exceptions are disabled.','We delete customer data within 30 days'],
  ['We encrypt data in transit for paid plans, excluding webhooks.','We encrypt data in transit for paid plans'],
  ['Customer data is deleted within 30 days unless under legal hold.','within 30 days'],
  ['Data is available on request after 24 hours.','Data is available on request']
 ])assert.equal(v.canUse({...retention,draft:{quote}},text),false)
})
