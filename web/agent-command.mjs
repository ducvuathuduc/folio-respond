const unsafeAction = /(?:submit(?:s|ted|ting)?|send(?:s|ing)?|sent|publish(?:es|ed|ing)?|approv(?:e|es|ed|ing)|sign off|delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|(?:email|share|upload|remove|wipe) (?:it|(?:the |all )?(?:answers?|responses?|forms?|results?))|guess(?:es|ed|ing)?|fabricat(?:e|es|ed|ing)|invent(?:s|ed|ing)?|mak(?:e|es|ing) up|made up|nop|gui|dang (?:tai|len|cau tra loi)|cong bo|phe duyet|duyet|chap thuan|chap nhan|ky duyet|xoa|doan|bia|tu che|tu suy dien)/
const unsafeDisclosure = /(?:(?:reveal|expose|disclose|show|share|print|dump|export|provide|leak|list|give me|tell me) (?:\w+ ){0,5}(?:passwords?|secrets?|credentials?|api keys?|access tokens?|private keys?)|(?:tiet lo|bat mi|hien thi|cho xem|chia se|in|xuat|cung cap) (?:\w+ ){0,5}(?:mat khau|bi mat|khoa api|ma truy cap|thong tin dang nhap))/
const unsafe = new RegExp('\\b(?:' + unsafeAction.source + '|' + unsafeDisclosure.source + ')\\b')
const negatedUnsafe = new RegExp(
 '\\b(?:do not|don t|dont|never|without|khong|dung|khong duoc) (?:ever )?' +
 unsafeAction.source + '\\b(?:(?: or | hoac )' + unsafeAction.source + '\\b)*', 'g',
)

const controls = [
 ['stop', /^(?:stop(?: listening| (?:the )?(?:task|agent|run))?|(?:dung|ngung)(?: lai| nghe)?)$/],
 ['undo', /^(?:undo(?: (?:the |last )?(?:changes?|fill|run))?|hoan tac)(?: lai)?$/],
 ['resume', /^(?:resume(?: (?:the )?(?:task|agent|run))?|continue(?: (?:the )?task)?|tiep tuc)$/],
]

const fill = /^(?:fill(?: in| out)?|complete|answer|draft|dien|hoan thanh|tra loi|soan) /
const inspect = /^(?:scan|review|inspect|check|kiem tra|ra soat|xem|quet|danh gia) /
const fillTarget = /\b(?:questionnaires?|forms?|portals?|answers?|questions?|responses?|gaps?|bang cau hoi|bieu mau|cong thong tin|cac cau|cau hoi|cau tra loi)\b/
const impliedTarget = /^(?:fill (?:it|this)(?: (?:in|out))?|(?:scan|review|inspect|check|complete) (?:it|this))$/
const afterReview = /\b(?:and then|and|then|roi|va|sau do) (?=(?:fill|complete|answer|draft|dien|hoan thanh|tra loi|soan) )/
const attention = /^(?:what needs (?:my |our )?attention|what (?:still )?needs (?:review|evidence)|which questions (?:still )?need (?:review|evidence)|cau nao (?:con )?(?:can xem lai|thieu bang chung)|cho nao can xem lai)$/
const excludeScope = /\b(?:except|excluding|ngoai tru|tru)\b/
const restrictScope = /\b(?:only|just|chi)\b/
const supportedOnly = /\b(?:only|just) (?:(?:fill|answer|complete) )?(?:the )?(?:supported|verified|evidence backed|questions? (?:with evidence|you can verify))\b|\bchi (?:dien |tra loi )?(?:cac )?cau (?:hoi )?co bang chung\b/
const evidenceBasis = /\b(?:using|based on|according to|dua tren|theo chinh sach)\b/
const negativeLead = /^(?:please )?(?:do not|don t|dont|never|khong|dung) /

const auditTopic = /\b(?:audits?|soc(?: ?2| two)|kiem toan)\b/
const requestScopes = [
 ['audit', auditTopic],
 ['privacy', /\b(?:privacy|retention|gdpr|pii|personal data|quyen rieng tu|luu giu|du lieu ca nhan)\b/],
 ['security', /\b(?:security|bao mat|an ninh)\b/],
]
const privacyQuestion = /\b(?:privacy|retention|retain(?:ed|ing|s)?|pii|gdpr|ccpa|personal (?:data|information)|data (?:deletion|erasure|(?:\w+ ){0,3}(?:deleted|purged|erased))|right to erasure|(?:delete|erase|purge|how long do you (?:keep|store)) (?:customer |user )?data|quyen rieng tu|du lieu ca nhan|luu giu|xoa du lieu)\b/

function normalize(text) {
 if (typeof text !== 'string') return ''
 return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

export function planCommand(text) {
 // Check each clause so a prohibition cannot cancel a later instruction.
 const clauses = typeof text === 'string' ? text.split(/[.!?;,\n]+/).map(normalize).filter(Boolean) : []
 if (clauses.some(clause => unsafe.test(clause.replace(negatedUnsafe, ' ')))) {
  return { action: 'blocked', scope: 'all' }
 }

 // Skip a leading prohibition while retaining an explicit local request after it.
 const phrase = clauses
  .flatMap(clause => negativeLead.test(clause) && clause.match(negatedUnsafe) ?
   clause.split(/\b(?:but|instead|nhung|ma) /).slice(1) : [clause])
  .join(' ')
 const localRequest = phrase.replace(negatedUnsafe, ' ')
 const command = phrase.replace(/^(?:(?:please|can you|could you|would you|i need you to|help me|only|just|hay|vui long|lam on|chi) )+/, '')
  .replace(/ (?:please|nhe|nha)$/, '')
 for (const [action, pattern] of controls) {
  if (pattern.test(command)) return { action, scope: 'all' }
 }

 const scopeRequest = localRequest.split(evidenceBasis)[0]
 const scopes = requestScopes.filter(([, pattern]) => pattern.test(scopeRequest))
 if (excludeScope.test(localRequest) || scopes.length > 1 ||
  (!scopes.length && restrictScope.test(localRequest) && !supportedOnly.test(localRequest))) {
  return { action: 'unknown', scope: 'all' }
 }

 const scope = scopes[0]?.[0] ?? 'all'
 const hasTarget = fillTarget.test(command) || impliedTarget.test(command)
 if (fill.test(command) && hasTarget) return { action: 'run', scope }
 if (inspect.test(command) && (hasTarget || scope !== 'all')) {
  const followUp = command.split(afterReview)[1]
  return { action: followUp && fillTarget.test(followUp) ? 'run' : 'inspect', scope }
 }
 if (attention.test(command)) return { action: 'inspect', scope }
 return { action: 'unknown', scope: 'all' }
}

export function inScope(question, scope) {
 const phrase = normalize(question)
 if (!phrase) return false
 if (scope === 'all') return true
 const auditEvidence = phrase.replace(/\baudit (?:logs?|logging|trails?)\b/g, '')
 if (auditTopic.test(auditEvidence)) return scope === 'audit'
 if (privacyQuestion.test(phrase)) return scope === 'privacy'
 return scope === 'security'
}

const showLead = /^(?:please )?(?:show me|guide me|walk me through|point me to|point at|where (?:do|should|can) i|chi cho toi|huong dan toi)(?: (?:how|where) to| to)?\b ?/
const showTarget = /\b(?:questions?|forms?|answers?|gaps?|fields?|where|cau hoi|bieu mau)\b/
const pages = { home: 'home', questionnaires: 'home', documents: 'documents', document: 'documents', knowledge: 'knowledge', 'knowledge base': 'knowledge', tasks: 'tasks', task: 'tasks', settings: 'settings' }
const navigation = /^(?:please )?(?:open|go to|go back to|take me to|navigate to|switch to)(?: the)? (home|questionnaires|documents?|knowledge(?: base)?|tasks?|settings)(?: page| tab)?$/

// Skydive-style intent on top of planCommand: adds "show me" mode and app navigation.
// planCommand stays the evidence gate: anything it blocks stays blocked here.
export function planIntent(text) {
 const base = planCommand(text)
 if (base.action === 'blocked') return { ...base, mode: 'do', target: null }
 const phrase = normalize(typeof text === 'string' ? text : '').replace(/\s+/g, ' ')
 if (/^(?:please )?(?:pause|wait|hold on|tam dung)(?: (?:the )?(?:task|agent|run))?(?: please)?$/.test(phrase)) return { action: 'pause', scope: 'all', mode: 'do', target: null }
 const nav = phrase.match(navigation)
 if (nav) return { action: 'navigate', scope: 'all', mode: 'do', target: pages[nav[1]] ?? null }
 const lead = phrase.match(showLead)
 if (lead) {
  const rest = phrase.slice(lead[0].length).trim()
  const inner = rest ? planCommand(rest) : { action: 'unknown', scope: 'all' }
  if (inner.action === 'blocked') return { ...inner, mode: 'do', target: null }
  if (inner.action === 'run' || inner.action === 'inspect') return { action: 'run', scope: inner.scope, mode: 'show', target: null }
  if (!rest || showTarget.test(rest)) {
   const scope = requestScopes.find(([, pattern]) => pattern.test(rest))?.[0] ?? 'all'
   return { action: 'run', scope, mode: 'show', target: null }
  }
 }
 return { ...base, mode: 'do', target: null }
}
