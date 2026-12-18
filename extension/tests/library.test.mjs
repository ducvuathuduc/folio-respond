import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parseLibrary, findAnswers, expiryStatus, matchPortalAnswers } from '../library.mjs'

const sample = {
  format: 'folio-approved-v1',
  company: 'Acme',
  answers: [
    { question: 'Do you encrypt backups?', answer: 'Yes, with AES-256.', sourceTitle: 'Security policy', revision: 7, expires: '2031-06-30', segment: 'Cloud' },
    { question: 'Do you encrypt traffic?', answer: 'Yes, with TLS.', sourceTitle: 'Network policy', revision: '2', expires: '', segment: 'Enterprise' },
  ],
}

test('imports the approved format with provenance and drops unknown fields', () => {
  const body = JSON.stringify({ ...sample, answers: [{ ...sample.answers[0], unused: 'do not retain' }] })
  const library = parseLibrary(body)
  assert.equal(library.company, 'Acme')
  assert.deepEqual(library.answers, [{ ...sample.answers[0], revision: '7' }])
})

test('rejects invalid imports, empty provenance and impossible calendar dates', () => {
  const invalid = [
    'broken json', '{}', JSON.stringify({ ...sample, company: ' ' }),
    JSON.stringify({ ...sample, answers: [{ ...sample.answers[0], sourceTitle: '' }] }),
    JSON.stringify({ ...sample, answers: [{ ...sample.answers[0], expires: '2031-02-30' }] }),
    JSON.stringify({ ...sample, answers: [{ ...sample.answers[0], expires: '2031-02-30T01:00:00Z' }] }),
  ]
  for (const input of invalid) assert.throws(() => parseLibrary(input))
})

test('matches normalized question, answer, and provenance terms and narrows by segment', () => {
  const entries = parseLibrary(JSON.stringify(sample)).answers
  assert.deepEqual(findAnswers(entries, 'BACKUPS policy', '').map(entry => entry.answer), ['Yes, with AES-256.'])
  assert.deepEqual(findAnswers(entries, 'encrypt', 'Enterprise').map(entry => entry.answer), ['Yes, with TLS.'])
  assert.deepEqual(findAnswers(entries, 'unknown', ''), [])
})

test('allows a date through its last UTC millisecond and blocks invalid or expired dates', () => {
  assert.equal(expiryStatus('2031-06-30', Date.parse('2031-06-30T23:59:59.999Z')), 'current')
  assert.equal(expiryStatus('2031-06-30', Date.parse('2031-07-01T00:00:00Z')), 'expired')
  assert.equal(expiryStatus('2031-06-30T12:00:00+07:00', Date.parse('2031-06-30T05:00:00Z')), 'expired')
  assert.equal(expiryStatus('2031-02-30'), 'invalid')
  assert.equal(expiryStatus(''), 'unspecified')
})

test('manifest grants only user-invoked tab access and local storage', async () => {
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url)))
  assert.equal(manifest.manifest_version, 3)
  assert.deepEqual(manifest.permissions.toSorted(), ['activeTab', 'scripting', 'storage'])
  assert.equal(manifest.host_permissions, undefined)
  assert.equal(manifest.optional_host_permissions, undefined)
  assert.equal(manifest.content_scripts, undefined)
  assert.equal(manifest.background, undefined)
})

test('bulk matching requires a unique complete question and compatible field', () => {
  const entries = parseLibrary(JSON.stringify(sample)).answers
  const fields = [
    { id: 1, label: '  DO   YOU encrypt backups ? *', maxLength: -1, multiline: true },
    { id: 2, label: 'Encrypt traffic', maxLength: -1, multiline: true },
    { id: 3, label: entries[1].question, maxLength: 4, multiline: false },
  ]
  assert.deepEqual(matchPortalAnswers(fields, entries, '', 0).map(item => item.id), [1])
  assert.equal(matchPortalAnswers(fields, entries, 'Enterprise', 0).length, 0)
  assert.equal(matchPortalAnswers(fields, entries, '', Date.parse('2032-01-01')).length, 0)
  assert.equal(matchPortalAnswers(fields, [...entries, { ...entries[0], segment: 'Other' }], '', 0).length, 0)
  assert.equal(matchPortalAnswers(fields, [...entries, { ...entries[0], answer: 'Different' }], 'Cloud', 0).length, 0)
  assert.equal(matchPortalAnswers([fields[0], { ...fields[0], id: 4 }], entries, '', 0).length, 0)
  assert.equal(matchPortalAnswers(fields, [...entries, { ...entries[0], segment: '' }], 'Cloud', 0).length, 0)
})
