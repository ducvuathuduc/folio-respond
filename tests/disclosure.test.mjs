import test from 'node:test'
import assert from 'node:assert/strict'
import {roomContents} from '../web/extras.mjs'
import * as rules from '../web/disclosure.mjs'
const db=()=>({
 company:'Orbit',
 sources:[{id:'1',title:'Retention',text:'Data is removed after 14 days.',revision:2},{id:'2',title:'Scope',text:'Confidential material.',ndaRequired:true,revision:3},{id:'3',title:'Private',text:'Private content.',allowAttachment:false,revision:1}],
 books:[{id:'form',expires:'2099-01-01',segment:'Core',rows:[]}],
 memory:[{question:'How long?',answer:'14 days',sourceId:'1',revision:2,book:'form',segment:'Core',quote:'secret label'},{question:'Secret?',answer:'Confidential',sourceId:'2',revision:3},{question:'Third?',answer:'Excluded',sourceId:'3',revision:1}]
})
test('room keeps NDA and private documents out until scoped consent',()=>{
 const room={title:'Files',customer:'Orbit',documents:['1','2','3']}
 assert.doesNotMatch(roomContents(db(),room),/Confidential|Private/)
 room.ndaConfirmed=true
 assert.match(roomContents(db(),room),/Confidential/)
 assert.doesNotMatch(roomContents(db(),room),/Private/)
 room.revisions={'1':1,'2':2,'3':1}
 assert.doesNotMatch(roomContents(db(),room),/14 days|Confidential/)
})
test('extension packet strips sensitive fields and excludes restricted or withdrawn responses',()=>{
 const d=db()
 assert.equal(typeof rules.extensionPacket,'function')
 const packet=rules.extensionPacket(d)
 assert.deepEqual(packet,{format:'folio-approved-v1',company:'Orbit',answers:[{question:'How long?',answer:'14 days',sourceTitle:'Retention',revision:2,expires:'2099-01-01',segment:'Core'}]})
 d.books[0].expires='2000-01-01'
 assert.equal(rules.extensionPacket(d).answers.length,0)
 d.books[0].expires=''
 d.sources[0].revision++
 assert.equal(rules.extensionPacket(d).answers.length,0)
})
test('attached evidence uses current revisions and blocks deleted or private content',()=>{
 const d=db()
 const b=d.books[0]
 b.rows.push({row:6,attachments:[{id:'1',revision:2},{id:'3',revision:1},{id:'missing',revision:1}]})
 assert.deepEqual(rules.attachments(d,b).map(a=>a.id),['1'])
 d.sources[0].revision=3
 assert.equal(rules.attachments(d,b).length,0)
})
