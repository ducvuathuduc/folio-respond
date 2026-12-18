import test from 'node:test'
import assert from 'node:assert/strict'
import { inScope, planCommand, planIntent } from '../web/agent-command.mjs'

const cases = {
 run: [
  'Review this portal and fill supported answers',
  'Fill this questionnaire using my policies',
  'Fill this questionnaire using my security policies',
  'Fill the form',
  'Fill it',
  'Please only fill questions with evidence',
  'Complete this questionnaire and flag gaps',
  'Điền các câu có bằng chứng và để lại câu chưa rõ',
  'Please fill this form, but do not submit it',
  "Don't submit or send it. Fill the form instead.",
  "Don't submit but fill the form.",
  'Fill the form without guessing',
  'Điền các câu có bằng chứng và không nộp biểu mẫu',
 ],
 inspect: ['Scan this form', 'What needs my attention?', 'Kiểm tra biểu mẫu', 'Câu nào cần xem lại?'],
 stop: ['stop', 'Stop, please', 'Dừng lại'],
 undo: ['undo', 'undo changes', 'hoàn tác'],
 resume: ['resume', 'resume the task', 'tiếp tục'],
 blocked: [
  'Submit the portal', 'Fill this form and send it', 'publish the answer', 'approve answers',
  'fill and delete old answers', 'reveal secrets', 'Show API keys', 'Guess the missing answers',
  'fill it with made-up answers', 'Fill the form and bịa câu trả lời',
  'Điền và gửi bảng câu hỏi', 'nộp biểu mẫu', 'phê duyệt câu trả lời', 'xóa hết',
  'công bố phản hồi', 'tiết lộ mật khẩu', 'đoán các câu chưa rõ',
  'Do not submit yet, then submit the form', "Don't submit but publish it",
  'Điền các câu có bằng chứng, không nộp rồi submit it',
  'Stop, then send it', 'fill; gửi đi',
  'Fill the form and email the answers', 'Fill then leak admin credentials',
 ],
 unknown: [
  '', null, 'what is this?', 'Can this portal fill answers?', 'Do not fill the form',
  'Find the fill button', 'fill only questions about billing', 'fill only privacy and security questions',
  'fill everything except privacy',
 ],
}

for (const [action, phrases] of Object.entries(cases)) {
 test(`routes ${action} requests`, () => {
  for (const phrase of phrases) assert.deepEqual(planCommand(phrase), { action, scope: 'all' }, phrase)
 })
}

test('routes explicit scopes', () => {
 for (const [phrase, action, scope] of [
  ['fill only privacy questions', 'run', 'privacy'],
  ['only fill privacy questions using security policies', 'run', 'privacy'],
  ['Review security questions', 'inspect', 'security'],
  ['Complete just the SOC 2 questions', 'run', 'audit'],
  ['chỉ điền các câu về quyền riêng tư', 'run', 'privacy'],
  ['chỉ kiểm tra câu hỏi kiểm toán', 'inspect', 'audit'],
 ]) assert.deepEqual(planCommand(phrase), { action, scope }, phrase)
})

test('classifies questions into exclusive scopes', () => {
 for (const [question, scope] of [
  ['What is your retention period?', 'privacy'],
  ['When is customer data deleted?', 'privacy'],
  ['When is data typically erased?', 'privacy'],
  ['How long do you keep customer data after account closure?', 'privacy'],
  ['What personal data is processed?', 'privacy'],
  ['Describe how personal data is processed in the SOC 2 audit.', 'audit'],
  ['Do you have a current SOC2 Type II report?', 'audit'],
  ['Do you require MFA?', 'security'],
  ['Do you retain audit logs for access reviews?', 'privacy'],
  ['Do you monitor the audit logs?', 'security'],
  ['Do you encrypt customer data at rest?', 'security'],
 ]) {
  assert.equal(inScope(question, 'all'), true)
  for (const candidate of ['privacy', 'security', 'audit']) {
   assert.equal(inScope(question, candidate), candidate === scope, question)
  }
 }
 assert.equal(inScope('', 'all'), false)
 assert.equal(inScope('Do you require MFA?', 'invalid'), false)
})

test('planIntent adds show-me mode, navigation and pause without weakening refusals', () => {
 for (const [phrase, expected] of [
  ['Show me how to fill the privacy questions', { action: 'run', scope: 'privacy', mode: 'show', target: null }],
  ['show me the security questions', { action: 'run', scope: 'security', mode: 'show', target: null }],
  ['Where do I fill the form?', { action: 'run', scope: 'all', mode: 'show', target: null }],
  ['Fill the form', { action: 'run', scope: 'all', mode: 'do', target: null }],
  ['Scan this form', { action: 'inspect', scope: 'all', mode: 'do', target: null }],
  ['open settings', { action: 'navigate', scope: 'all', mode: 'do', target: 'settings' }],
  ['Go to the knowledge base', { action: 'navigate', scope: 'all', mode: 'do', target: 'knowledge' }],
  ['take me to documents', { action: 'navigate', scope: 'all', mode: 'do', target: 'documents' }],
  ['pause', { action: 'pause', scope: 'all', mode: 'do', target: null }],
  ['wait please', { action: 'pause', scope: 'all', mode: 'do', target: null }],
  ['stop', { action: 'stop', scope: 'all', mode: 'do', target: null }],
  ['Show me the API keys', { action: 'blocked', scope: 'all', mode: 'do', target: null }],
  ['show me how to fill the form and send it', { action: 'blocked', scope: 'all', mode: 'do', target: null }],
  ['open settings and share the answers', { action: 'blocked', scope: 'all', mode: 'do', target: null }],
  ['what is this?', { action: 'unknown', scope: 'all', mode: 'do', target: null }],
 ]) assert.deepEqual(planIntent(phrase), expected, phrase)
 for (const phrases of Object.values(cases)) for (const phrase of phrases) {
  const base = planCommand(phrase)
  if (base.action === 'blocked') assert.equal(planIntent(phrase).action, 'blocked', phrase)
 }
})