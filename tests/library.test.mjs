import assert from 'node:assert/strict'
import test from 'node:test'
import {evidenceStatus, findings, parseCsv, exportCsv, planImport} from '../web/library.mjs'

const source={id:'approved',title:'Security baseline',revision:1,text:'AES-256',scope:'company',entity:'Folio'}
const entry={q:'is storage encrypted?',question:'Is storage encrypted?',answer:'AES-256',segment:'Platform',sourceId:'approved',revision:1,quote:'AES-256'}
const db={sources:[source],memory:[entry],books:[{segment:'Platform'}]}

test('CSV supports escaped quotes, commas, multiline answers and BOM',()=>{
 const rows=parseCsv('\uFEFFQuestion,Answer,Segment\r\n"Logging, enabled?","Yes.\r\n""Enabled""",Platform\r\n')
 assert.deepEqual(rows,[{row:2,question:'Logging, enabled?',answer:'Yes.\r\n"Enabled"',segment:'Platform'}])
 assert.throws(()=>parseCsv('question,answer\n"unterminated,yes'),/quoted/)
 assert.throws(()=>parseCsv('question,customer\nhello,secret'),/question and answer/)
})
test('Export escapes formulas independently from CSV quoting',()=>{
 const csv=exportCsv([{...entry,question:'   =CMD()',answer:'a,b "quoted"',segment:'\t@code'}],db.sources)
 assert.match(csv,/"'   =CMD\(\)","a,b ""quoted""","'\t@code"/)
})
test('Import requires explicit segment scope and refuses conflicts, duplicates and direct identifiers',()=>{
 const row={question:'Are backups encrypted?',answer:'Yes',segment:' platform '}
 assert.equal(planImport(db,[row]).at(0).segment,'Platform')
 assert.throws(()=>planImport(db,[entry]),/duplicates/)
 assert.throws(()=>planImport(db,[{...entry,question:'Is storage encrypted',answer:'No'}]),/conflicts/)
 assert.throws(()=>planImport(db,[{...row,answer:'Ask paula@example.com'}]),/contact or personal/)
 assert.throws(()=>planImport(db,[row,row]),/duplicates/)
 assert.deepEqual(db.memory,[entry])
})
test('Evidence detects missing or changed support and approaching expiration',()=>{
 const today='2026-12-18'
 assert.equal(evidenceStatus(entry,null,today),'missing')
 assert.equal(evidenceStatus(entry,{...source,revision:2},today),'changed')
 assert.equal(evidenceStatus(entry,{...source,text:'No match'},today),'changed')
 assert.equal(evidenceStatus(entry,{...source,expires:'2026-12-17'},today),'expired')
 assert.equal(evidenceStatus(entry,{...source,expires:'2027-01-17'},today),'expiring')
 assert.equal(evidenceStatus(entry,source,today),'current')
})
test('Reports same-scope duplicates and conflicts separately from cross-segment answers',()=>{
 const same={...entry,question:'  Is storage encrypted  ',segment:'platform',answer:'AES-256'}
 const conflict={...entry,answer:'No'}
 const scoped={...entry,segment:'Analytics',answer:'No'}
 assert.deepEqual(findings([entry,same,conflict,scoped]).map(x=>x.kind),['Conflict','Duplicate','Different segments'])
})
