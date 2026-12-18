const filler = new Set(['um', 'uh', 'erm', 'hmm', 'o', 'please'])
const politeEnd = new Set(['please', 'nhe', 'nha'])

const forbidden = /\b(?:approv(?:e|es|ed|ing|al|als)|accept(?:ed)?|authori[sz]e|confirm(?:ation)?|submit|send|email|publish|export|download|complete|commit|save|finish|sign off|use draft|record (?:a |the )?gap|duyet|phe duyet|chap thuan|chap nhan|xac nhan|dong y|ghi nhan|luu|nop|gui|xuat|tai (?:ve|bang|tep|file|xuong)|hoan tat|hoan thanh|ky duyet)\b/

const actions = new Map([
 ['next', /^(?:next(?: question| row)?|(?:cau|dong) tiep theo|sang cau tiep theo)$/],
 ['previous', /^(?:previous(?: question| row)?|(?:cau|dong) truoc|ve cau truoc)$/],
 ['evidence', /^(?:(?:show|open|read) (?:the )?(?:evidence|source)|(?:cho )?(?:xem|mo|doc) (?:bang chung|nguon)(?: hien tai)?)$/],
 ['read', /^(?:read (?:the )?(?:current )?(?:answer|response)|doc (?:cau )?tra loi(?: hien tai)?)$/],
 ['changes', /^(?:what changed|show (?:the )?changes|co gi thay doi|thay doi gi|xem thay doi)$/],
 ['gap', /^(?:(?:show |find |go to )?(?:the )?next gap|(?:di den |den |mo |tim )?cau thieu bang chung(?: tiep theo)?)$/],
 ['stop', /^(?:stop(?: listening)?|(?:dung|ngung)(?: lai| nghe)?)$/],
])

const topics = new Map([
 ['retention', /^(?:retention|data retention(?: policy)?|(?:chinh sach )?(?:luu giu|luu tru) du lieu|thoi han (?:luu giu|luu tru)(?: du lieu)?)$/],
 ['encryption', /^(?:encryption(?: at rest)?|ma hoa(?: khi luu tru)?)$/],
 ['transit', /^(?:transit|encryption in transit|ma hoa (?:khi|luc) truyen(?: du lieu)?(?: khong phai (?:khi|luc) luu tru)?)$/],
 ['audit', /^(?:audit|soc ?2(?: type (?:ii|2|two))?|kiem toan(?: doc lap)?)$/],
 ['access', /^(?:access(?: control)?|(?:kiem soat )?truy cap|phan quyen)$/],
 ['mfa', /^(?:mfa|multi factor authentication|xac thuc (?:da|hai|2) yeu to)$/],
 ['incident', /^(?:incident(?: response)?|(?:(?:ung pho|xu ly) )?su co)$/],
 ['backup', /^(?:backup(?:s)?|sao luu(?: du lieu)?)$/],
])

const findPrefix = /^(?:show (?:the )?evidence for (?:the )?|(?:go to|open|find|show) (?:the )?(?:question (?:about|on) )?|(?:di den|den|mo|tim|xem) (?:cau |bang chung (?:cho|ve) )?)(.+)$/
const drafts = new Map([
 ['note', /^(?:add (?:a )?note|them ghi chu)(?= |$)/],
 ['edit', /^(?:(?:change|edit) (?:the )?(?:answer|response) to|sua (?:cau )?tra loi thanh)(?= |$)/],
])
const nextCommand = /\b(?:and then|then|and|roi|sau do|va) (?:go to|next|previous|show|read|find|open|stop|add note|change answer|mo|tim|doc|xem|dung|them ghi chu|sua cau)\b/

function tokens(text) {
 return Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+/gu), match => {
  const [raw] = match
  const start = match.index
  const word = raw.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
  return { word, end: start + raw.length }
 })
}

export function parseIntent(text) {
 if (typeof text !== 'string') return { kind: 'unknown' }

 const words = tokens(text).filter(({ word }) => !filler.has(word))
 const phrase = words.map(({ word }) => word).join(' ')


 const commandWords = words.slice()
 while (politeEnd.has(commandWords.at(-1)?.word)) commandWords.pop()
 const command = commandWords.map(({ word }) => word).join(' ')
 for (const [kind, pattern] of actions) {
  if (pattern.test(command)) return { kind }
 }

 const target = command.match(findPrefix)?.[1]
 if (target) {
  for (const [topic, pattern] of topics) {
   if (pattern.test(target)) return { kind: 'find', topic }
  }
 }

 // “Confirm the policy” inside a dictated note is text, never a confirmation.
 const intentWords = phrase.replace(/^(add (?:a )?note) confirm (?=(the |with |whether ))/, '$1 ')
 if (forbidden.test(intentWords)) return { kind: 'blocked' }
 if (nextCommand.test(phrase)) return { kind: 'unknown' }

 for (const [kind, prefix] of drafts) {
  const intro = phrase.match(prefix)?.[0]
  if (!intro || intro === phrase) continue
  const end = words[intro.split(' ').length - 1].end
  return { kind, text: text.slice(end).replace(/^[\s,:;—–-]+/, '').trim() }
 }
 return { kind: 'unknown' }
}
