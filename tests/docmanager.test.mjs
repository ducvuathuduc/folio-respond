import test from 'node:test'
import assert from 'node:assert/strict'
import {docValues,sameDocument,withDocHistory,documentStatus,documents,docAction} from '../web/docmanager.mjs'

const old={id:'policy',title:'Retention policy',text:'Keep for 30 days',scope:'company',entity:'Example',revision:1}

test('document metadata preserves legacy defaults and normalizes tags',()=>{
 assert.equal(sameDocument(old,{...old,...docValues({docAllowAttachment:'on'})}),true)
 assert.deepEqual(docValues({docFolder:'  Compliance  ',docTags:'Audit, SOC 2, audit, , PDF',docNdaRequired:'on',docReminderDays:'7'}),{
  folder:'Compliance',tags:['Audit','SOC 2','PDF'],ndaRequired:true,allowAttachment:false,reminderDays:7
 })
 assert.equal(docValues({docReminderDays:'0'}).reminderDays,0)
})

test('expiry is inclusive and reminders are independent of the 30 day filter',()=>{
 assert.equal(documentStatus(old,'2026-12-18'),'active')
 assert.equal(documentStatus({...old,expires:'2026-12-17'},'2026-12-18'),'expired')
 assert.equal(documentStatus({...old,expires:'2026-12-18'},'2026-12-18'),'soon')
 assert.equal(documentStatus({...old,expires:'2027-01-17'},'2026-12-18'),'soon')
 assert.equal(documentStatus({...old,expires:'2027-01-18'},'2026-12-18'),'active')
})

test('revision snapshots preserve previous values and linked row IDs',()=>{
 const draft={sourceId:old.id}
 const db={books:[{id:'book',rows:[{row:6,draft},{row:7}]}]}
 const next=withDocHistory(old,{...old,text:'Keep for 14 days'},db)
 assert.equal(next.text,'Keep for 14 days')
 assert.equal(next.versions[0].text,'Keep for 30 days')
 assert.deepEqual(next.lastImpact,[{book:'book',row:6}])
 assert.equal(withDocHistory({...next,revision:2},{...next,text:'Keep for 7 days'},db).versions[1].text,old.text)
 assert.equal(old.versions,undefined)
})

test('list combines folder, query and valid-through filters and escapes excerpts',()=>{
 const db={sources:[{...old,folder:'Compliance',tags:['customer'],text:'Keep <script> for 30 days',expires:'2027-01-03'},
  {...old,id:'other',folder:'Legal',tags:['customer'],expires:'2027-01-03'}]}
 const ui={q:'customer',docFolder:'Compliance',docFrom:'2027-01-01',docTo:'2027-01-31',tab:'active',docToday:'2026-12-18'}
 const html=documents(db,ui)
 assert.match(html,/data-edit-source="policy"/)
 assert.doesNotMatch(html,/data-edit-source="other"|<script>/)
 assert.match(html,/Keep &lt;script&gt; for 30 days/)
 assert.doesNotMatch(documents(db,{...ui,docTo:'2027-01-02'}),/data-edit-source=/)
})

test('impact links open the correct workbook row and comparisons offer historical text',async()=>{
 const calls=[]
 const source=withDocHistory(old,{...old,text:'Keep for 14 days'},{books:[{id:'book',rows:[{row:6,draft:{sourceId:old.id}}]}]})
 const ctx={db:{sources:[{...source,revision:2}],books:[{id:'book',title:'Questionnaire',rows:[{row:6,question:'Retention?',draft:{}}]}]},
  form:(...args)=>calls.push(args),openBook:(...args)=>calls.push(args)}
 await docAction('impact',{dataset:{id:old.id}},ctx)
 assert.match(calls.pop()[1],/data-doc="row" data-id="book" data-row="6"/)
 await docAction('row',{dataset:{id:'book',row:'6'}},ctx)
 assert.deepEqual(calls.pop(),['book',6])
 await docAction('compare',{dataset:{id:'policy',revision:'1'}},ctx)
 const [,compare]=calls.pop()
 assert.match(compare,/Keep for 30 days/)
 assert.match(compare,/Keep for 14 days/)
})
