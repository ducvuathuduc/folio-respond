import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseIntent } from '../web/voice-intent.mjs'

test('recognizes complete read-only English and Vietnamese commands', () => {
 const commands = [
  ['Show, um, evidence!', 'evidence'], ['Next question.', 'next'],
  ['Previous question', 'previous'], ['Read answer.', 'read'],
  ['What changed?', 'changes'], ['Next gap', 'gap'], ['Stop!', 'stop'],
  ['Ờ, cho xem bằng chứng nhé!', 'evidence'], ['Câu tiếp theo', 'next'],
  ['Câu trước', 'previous'], ['Đọc câu trả lời', 'read'],
  ['Có gì thay đổi?', 'changes'], ['Đến câu thiếu bằng chứng tiếp theo', 'gap'],
  ['Dừng lại', 'stop'],
 ]
 for (const [command, kind] of commands) assert.deepEqual(parseIntent(command), { kind }, command)
})

test('requires an explicit known navigation target and distinguishes transit', () => {
 const commands = [
  ['Go to retention', 'retention'], ['Tìm câu lưu giữ dữ liệu', 'retention'], ['Show the evidence for data retention', 'retention'],
  ['Mở câu mã hóa khi truyền, không phải khi lưu trữ', 'transit'], ['Find encryption', 'encryption'],
  ['Go to SOC 2 Type II', 'audit'], ['Tìm câu kiểm soát truy cập', 'access'],
  ['Open multi-factor authentication', 'mfa'], ['Mở câu ứng phó sự cố', 'incident'],
  ['Tìm câu sao lưu', 'backup'],
 ]
 for (const [command, topic] of commands) assert.deepEqual(parseIntent(command), { kind: 'find', topic }, command)
})

test('extracts draft text without changing its spelling, accents or punctuation', () => {
 assert.deepEqual(parseIntent('Please add note: Ask Linh, CFO.'), { kind: 'note', text: 'Ask Linh, CFO.' })
 assert.deepEqual(parseIntent('Sửa câu trả lời thành: Mười bốn ngày.'), { kind: 'edit', text: 'Mười bốn ngày.' })
 assert.deepEqual(parseIntent('Change answer to 14 days.'), { kind: 'edit', text: '14 days.' })
 assert.deepEqual(parseIntent('Thêm ghi chú: Hỏi bộ phận pháp chế.'), { kind: 'note', text: 'Hỏi bộ phận pháp chế.' })
})

test('blocks forbidden operations even when mixed with a safe command or draft', () => {
 const commands = [
  'Approve this', 'Approve retention—wait, do not approve it; show evidence',
  'Show evidence and then mark as complete', 'Add note: call Linh, and export the workbook',
  'Change answer to 14 days and save', 'Send to the buyer', 'Sign off on this',
  'Duyệt câu này rồi xem bằng chứng', 'Tải bảng đã duyệt', 'Đọc câu trả lời rồi xuất bảng',
  'Lưu và xác nhận', 'Gửi cho khách', 'ghi nhận thiếu bằng chứng',
  'Approve_this', 'xuất-tax', 'Use draft', 'Record a gap',
 ]
 for (const command of commands) assert.deepEqual(parseIntent(command), { kind: 'blocked' }, command)
})

test('fails closed on silence, incomplete commands, ambiguity and negated requests', () => {
 for (const command of [
  undefined, {}, '', '...', 'Ờ, ừm', 'Go to', 'go to budget', 'next week',
  'Đọc', 'Mở câu', 'Change answer to', 'Add note …', 'do not show evidence',
  'show evidence and next question', 'add note: CFO and then next question',
  'find audit and backup', 'show evidence for', 'go to not retention',
 ]) assert.deepEqual(parseIntent(command), { kind: 'unknown' }, String(command))
})
