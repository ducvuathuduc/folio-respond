// Deterministic stand-in for the upstream models (GATEWAY_FAKE=1). It returns model-like JSON text
// so the real sanitizers, budget and cache still run. No network call is made.
const SCOPE_WORDS = {
  privacy: /privacy|personal|retention|retain|gdpr|delet|data subject|customer data/i,
  security: /secur|encrypt|password|mfa|access|vulnerab|incident|backup/i,
  audit: /audit|soc ?2|iso|pen ?test|penetration|certif/i,
}
const TARGET_WORDS = [
  ['documents', /document/i], ['knowledge', /knowledge|library/i], ['tasks', /task/i],
  ['settings', /setting/i], ['review', /review/i], ['gap', /gap/i], ['policy', /polic/i], ['home', /home/i],
]

export function fakePlanText(body) {
  const text = body.text
  const questions = body.context?.questions || []
  let action = 'unknown'
  let target = null
  if (/\b(approve|submit|send|share|export)\b/i.test(text)) action = 'blocked'
  else if (/\bstop\b|\bcancel\b/i.test(text)) action = 'stop'
  else if (/\bpause\b|\bwait\b/i.test(text)) action = 'pause'
  else if (/\bresume\b|\bcontinue\b/i.test(text)) action = 'resume'
  else if (/\bundo\b|\brevert\b/i.test(text)) action = 'undo'
  else if (/\b(fill|answer|draft|complete|run)\b/i.test(text)) action = 'run'
  else if (/\b(scan|check|inspect|look|find)\b/i.test(text)) action = 'inspect'
  else if (/\b(go to|open|navigate|take me)\b/i.test(text)) {
    action = 'navigate'
    target = (TARGET_WORDS.find(([, re]) => re.test(text)) || [null])[0]
  }
  const scope = Object.keys(SCOPE_WORDS).find(name => new RegExp('\\b' + name + '\\b', 'i').test(text)) || 'all'
  const mode = /\bshow me\b|\bguide\b|\bwhere\b|\bpoint\b/i.test(text) ? 'show' : 'do'
  const keys = scope === 'all' ? [] : questions.filter(q => SCOPE_WORDS[scope].test(q.question)).map(q => String(q.key))
  const count = scope === 'all' ? questions.length : keys.length
  const label = scope === 'all' ? '' : scope + ' '
  const narration = {
    run: `${mode === 'show' ? 'Showing' : 'Filling'} ${count} ${label}question${count === 1 ? '' : 's'} from your sources.`,
    inspect: `Scanning ${count} ${label}question${count === 1 ? '' : 's'} without writing.`,
    navigate: `Opening ${target || 'the page'}.`,
    stop: 'Stopping the run.', pause: 'Pausing the run.', resume: 'Resuming the run.', undo: 'Undoing the last fill.',
    blocked: '', unknown: 'I did not understand that command.',
  }[action]
  const json = { action, scope, mode, target, keys, narration, reason: 'Deterministic test plan from command keywords.' }
  if (action === 'blocked') { json.narration = 'That step needs you.'; json.reason = 'Command asks for a human decision.' }
  return JSON.stringify(json)
}

export function fakeDraftText(body) {
  return JSON.stringify({
    drafts: body.items.map(item => ({
      key: String(item.key),
      answer: item.quote.trim().replace(/\.$/, ''),
      reason: 'Deterministic test draft: the quote itself.',
    })),
  })
}

export const fakeUsage = (messages, text) => ({
  input: Math.ceil(messages.reduce((n, m) => n + String(m.content).length, 0) / 4),
  output: Math.ceil(text.length / 4),
})
