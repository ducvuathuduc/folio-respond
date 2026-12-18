import test from 'node:test'
import assert from 'node:assert/strict'
import {parseDelimited, portalReference, answerText} from '../web/intake.mjs'

test('CSV recognizes header data, escaped quotes, blank fields, and quoted line breaks', () => {
 assert.deepEqual(parseDelimited('\ufeffID,Question,Response\r\n1,"Do you support A, B?",\r\n2,"Explain ""MFA"".","Line 1\r\nLine 2"\r\n', ','), [
  ['ID','Question','Response'],['1','Do you support A, B?',''],['2','Explain "MFA".','Line 1\nLine 2'],
 ])
})

test('paste accepts plain questions and tab-separated cells', () => {
 assert.deepEqual(parseDelimited('Explain "MFA".\nDescribe DNS.\tExisting response\n', '\t'), [
  ['Explain "MFA".'],['Describe DNS.','Existing response'],
 ])
})

test('reject malformed quoting, excess rows, and unsafe references', () => {
 assert.throws(() => parseDelimited('"unclosed', ','), /quote/i)
 assert.throws(() => parseDelimited('Question\n'.repeat(202), '\t'), /200/)
 assert.throws(() => portalReference('javascript:alert(1)'), /http/i)
 assert.throws(() => portalReference('https://user:pass@portal.test'), /http/i)
 assert.equal(portalReference('https://portal.test/questionnaire'), 'https://portal.test/questionnaire')
})

test('clipboard payload requires completed review and neutralizes spreadsheet formulas', () => {
 const book = {intake:'paste', completed:true, rows:[
  {status:'approved', row:3, question:'Line\tbreak?', answer:'Confirmed'},
  {status:'gap', row:4, question:'=Question?', answer:'Not verified.'},
 ]}
 assert.equal(answerText(book), 'Question\tResponse\nLine break?\tConfirmed\n\'=Question?\tNot verified.')
 assert.throws(() => answerText({...book, completed:false}), /Complete/)
 assert.throws(() => answerText({...book, rows:[{...book.rows[0],status:'stale'}]}), /Complete/)
})
