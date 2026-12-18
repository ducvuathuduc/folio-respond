import {ready,done,expired} from './state.mjs'
import {tierBadge,tierLabel} from './gateway-client.mjs'
export const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const icon=name=>`<i data-lucide="${name}" aria-hidden="true"></i>`
export const btn=(act,label,i='',cls='btn')=>`<button type="button" class="${cls}" data-act="${act}">${i?icon(i):''}${label}</button>`
export const tiny=(act,label,i)=>`<button type="button" title="${label}" aria-label="${label}" class="tiny" data-act="${act}">${icon(i)}</button>`
export const stamp=d=>d?new Date(d).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'—'
export const field=(label,name,v='',attr='')=>`<label>${label}<input name="${name}" value="${esc(v)}" ${attr}></label>`
export const pages={
 home:['Questionnaires','panels-top-left'],knowledge:['Knowledge Base','brain'],profile:['Security Profile','database'],documents:['Documents','file-text'],trust:['Trust Pages','shield-check'],rooms:['Data Rooms','archive'],analytics:['Analytics','chart-no-axes-column'],customers:['Customers','building-2'],uploads:['Uploads','folder-open'],activity:['Activity log','history'],settings:['Settings','settings'],help:['Help and support','circle-help']
}
const logo='<img src="/mark.svg" class="logo" alt="Folio">'
pages.tasks=['Review tasks','list-checks']
export function side(db,page){
 const nav=k=>`<button data-nav="${k}" class="nav ${(page==='review'?'home':page)===k?'current':''}" title="${pages[k][0]}" aria-label="${pages[k][0]}">${icon(pages[k][1])}<span>${pages[k][0]}</span></button>`
 return `<aside class="sidebar"><div class="org">${tiny('toggle','Toggle navigation','panel-left-close')}<button class="orgname" data-nav="settings"><span>${esc(db.company)}</span>${icon('chevron-down')}</button></div>
 <div class="sidenav"><div class="brand">${logo}<strong>Folio Respond</strong></div>${Object.keys(pages).slice(0,8).map(nav).join('')}</div>
 <div class="footnav">${['tasks','uploads','activity','settings','help'].map(nav).join('')}</div></aside>`
}
export function tasks(db,ui){
 const rows=db.books.flatMap(book=>book.rows.filter(row=>row.owner&&done(row)===(ui.tab==='completed')&&matches(ui.q,row.owner,row.question,book.customer,book.title)).map(row=>({row,book})))
 return `<div class="homebar">${tabs([['active','Open'],['completed','Completed']],ui.tab)}${search('Search review tasks',ui.q)}</div>
 <div class="groups"><h2>Assigned questions (${rows.length})</h2><div class="sheet">${rows.map(({book,row})=>`<button class="docrow" data-task="${row.row}" data-id="${book.id}">${icon(done(row)?'circle-check':'circle')}<span><strong>${esc(row.question)}</strong><small>${esc(book.title)} · ${esc(book.customer)} · ${esc(book.answer_col)}${row.row}</small></span><span><strong>${esc(row.owner)}</strong><small>${esc(book.due||'No due date')}</small></span>${icon('chevron-right')}</button>`).join('')||'<div class="empty">No matching assignments. Choose Assign on a questionnaire to track a review here.</div>'}</div></div>`
}
export function progress(b){
 const total=b.rows.length||1
 const approved=b.rows.filter(done).length
 const pending=b.rows.filter(r=>!done(r)&&r.answer).length
 return `<span class="meter" title="${approved} reviewed, ${pending} drafted, ${total-approved-pending} unanswered" aria-label="${approved} of ${total} reviewed"><i style="width:${100*approved/total}%"></i><b style="width:${100*pending/total}%"></b></span>`
}
export const search=(what,q,id='search')=>`<div class="search">${icon('search')}<input type="search" id="${id}" aria-label="${what}" placeholder="${what}…" value="${esc(q)}"></div>`
export function tabs(items,tab){
 return `<div class="tabs">${items.map(([k,v])=>`<button class="${tab===k?'on':''}" data-tab="${k}">${v}</button>`).join('')}</div>`
}
const initials=s=>s?`<span class="avatar" title="${esc(s)}">${esc(s.split(/\s+/).map(x=>x[0]).join('').slice(0,2).toUpperCase())}</span>`:'—'
const matches=(q,...texts)=>texts.join(' ').toLowerCase().includes(q.toLowerCase())
const tag=t=>t?`<small class="tag">${esc(t)}</small>`:''
export function home(db,ui){
 const {tab,q}=ui
 const list=db.books.filter(b=>matches(q,b.title,b.customer,b.owner,b.segment,b.filename)&&
 (tab==='completed'?b.completed:tab==='changes'?b.rows.some(r=>r.status==='stale'):!b.completed))
 function row(b){
  let changed=b.rows.filter(r=>r.status==='stale').length
  let due=b.due?new Date(b.due+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'}):''
  const today=new Date().toDateString()===new Date(b.updated).toDateString()
  return `<button class="gridrow line" data-open="${b.id}">
   <span class="titlecell"><span class="fileicon">${b.demo?logo:icon('file-spreadsheet')}</span>
   <span><strong>${esc(b.title)}</strong><span class="subline">${changed?`<small class="red">${changed} changed</small>`:''}${due?`<small class="red">Due ${due}</small>`:''}${tag(b.segment)}${b.demo?tag('Sample'):''}</span></span></span>
   <span class="statuscell">${progress(b)}<small>${b.rows.filter(done).length} of ${b.rows.length} reviewed</small></span><span>${esc(b.customer)}</span><span>${initials(b.owner)}</span><span>${initials(b.submitter)}</span><span>${today?'Today':stamp(b.updated)}</span></button>`
 }
 function group(title,arr){
  if(!arr.length)return ''
  return `<details class="group" open><summary class="gridrow"><span>${icon('chevron-up')}${title} (${arr.length})</span><span>Status</span><span>Customer</span><span>Owner</span><span>Submitter</span><span>Last updated</span></summary>
   <div class="sheet">${arr.map(row).join('')}</div></details>`
 }
 return `<div class="homebar">${tabs([['active','Active'],['completed','Completed'],['changes','Needs re-review']],tab)}
 <div class="actions">${list.length?`<button class="btn voice-trigger" data-voice="quick" data-id="${list[0].id}" title="Start voice review on the first visible questionnaire">${icon('audio-lines')} Voice review</button>`:''}${search('Search for a questionnaire',q)}<span class="vr"></span>${btn('new','New questionnaire','plus','primary')}</div></div>
 <div class="groups">
 ${group(tab==='completed'?'Completed':'Complete and share',list.filter(b=>ready(db,b)))}${group(tab==='changes'?'Evidence changed':'Ready to review',list.filter(b=>!ready(db,b)))}
 ${list.length?'':!db.books.length?`<div class="empty empty-start">${icon('file-spreadsheet')}<h2>No questionnaires yet</h2><p>Import a buyer’s Excel questionnaire. Folio drafts each answer from your own documents, cites the passage, and waits for your approval.</p><div class="actions">${btn('new','New questionnaire','plus','primary')}<button type="button" class="btn" data-nav="documents">${icon('file-text')}Add documents first</button></div></div>`:`<div class="empty">${icon('inbox')}<h2>${q?'No matching questionnaires':tab==='completed'?'No completed questionnaires':tab==='changes'?'No changes to review':'No active questionnaires'}</h2>${tab==='active'&&!q?btn('new','New questionnaire','plus','primary'):''}</div>`}</div>`
}
export function docs(db,ui){
 const filtered=db.sources.filter(s=>matches(ui.q,s.title,s.text,s.entity)&&(ui.tab==='expired'?expired(s):!expired(s)))
 return `<div class="homebar">${tabs([['active','Active'],['expired','Expired']],ui.tab)}
 <div class="actions">${search('Search documents',ui.q)}${btn('source','Add document','plus','primary')}</div></div>
 <div class="groups"><h2>Evidence documents (${filtered.length})</h2><div class="sheet">${filtered.map(s=>`<button class="docrow" data-edit-source="${s.id}"><span class="fileicon">${icon('file-text')}</span><span><strong>${esc(s.title)}</strong><small>${esc(s.text.slice(0,220))}</small></span><span>${esc(s.entity)}<small>${s.scope==='provider'?'Provider':'Company'} · v${s.revision}</small></span>${icon('chevron-right')}</button>`).join('')||'<p class="empty">No documents found.</p>'}</div></div>`
}
export function knowledge(db,ui){
 const items=db.memory.filter(m=>matches(ui.q,m.question,m.answer,m.segment))
 return `<div class="homebar"><h2>Approved answers (${items.length})</h2><div class="actions">${search('Search knowledge base',ui.q)}${btn('pair','Add reference','plus','primary')}</div></div>
 <div class="groups"><div class="sheet">${items.map(m=>`<div class="kbrow"><div><strong>${esc(m.question)}</strong><p>${esc(m.answer)}</p><small>${esc(db.sources.find(s=>s.id===m.sourceId)?.title)} · v${m.revision} · ${esc(m.segment||'All products')} · ${stamp(m.date)}</small></div><button class="btn" data-forget="${db.memory.indexOf(m)}">Remove</button></div>`).join('')||'<p class="empty">Approved responses will appear here for your next questionnaire.</p>'}</div></div>`
}
export function history(db,ui){
 return `<div class="homebar"><h2>${pages[ui.page][0]}</h2>${search('Search history',ui.q)}</div><div class="groups"><div class="sheet">${db.events.filter(e=>matches(ui.q,e.text,e.title)&&(ui.page!=='uploads'||/imported|added/i.test(e.text))).map(e=>`<div class="kbrow"><span>${esc(e.text)}<small>${esc(e.title)}${e.row?' · Row '+e.row:''}</small></span><small>${stamp(e.time)}</small></div>`).join('')||'<p class="empty">No activity found.</p>'}</div></div>`
}
export function settings(db){
 const tiers=[['groq','Planning, narration and draft shortening, first choice. Free tier, 100 requests a day.'],['workers-ai','Same roles when Groq is busy or out of quota. Capped inside the free daily allocation.'],['local','Evidence ranking, drafting checks, speech. Always available, nothing leaves this browser.']]
 return `<div class="groups narrow"><h2>Workspace settings</h2><div class="sheet pad">
 <p><strong>${esc(db.company)}</strong> ${db.demo?tag('Sample workspace'):''}</p><p>Folio stores files, responses and evidence in this browser, on this computer. Only use documents you have permission to process.</p>
 <p>Last drafting engine · ${esc(db.engine||'No run yet')}</p>
 ${btn('backup','Export review history','download')}
 <hr><h3>Models</h3><p>Every draft quotes your own documents. Cloud models plan and narrate the agent's steps and may shorten a draft to an exact span of the cited passage. Folio sends them the command, the question text and one cited excerpt per draft, never whole files. The evidence checks still decide what can be answered.</p>
 <div class="models">${tiers.map(([tier,role])=>`<div data-model="${tier}"><span><strong>${esc(tierLabel(tier))}</strong><small>${esc(role)}</small></span>${tierBadge(tier)}</div>`).join('')}</div>
 <small data-model-status>Checking today's cloud allowance…</small>
 <hr><h3>Start over</h3><p>Replace this local workspace, including all files and review history. Download anything you need first.</p><div class="actions">${btn('blank','New workspace','plus')}${btn('reset','Restore samples','rotate-ccw')}</div></div></div>`
}
export function help(){
 return `<div class="groups narrow"><h2>Folio help</h2><div class="sheet pad"><h3>Review your first questionnaire</h3><p>Open a sample under Questionnaires. Inspect the proposed answer and its evidence. Edit the wording or assign a question for follow-up. Approval is your decision.</p><p>For missing evidence, add a company document or record an explicit gap. After every response is reviewed, download the workbook. Folio never sends it.</p><h3>Use your own files</h3><p>Start a new workspace in Settings to remove demo data. Add documents, then import a regular .xlsx with one question and one text answer per row. Choose the sheet and columns before running autofill.</p><h3>What changes after review?</h3><p>Edit a cited document under Documents. Linked answers return to review, including in completed files. Files already downloaded remain unchanged. Compare the previous quote with the new one before approving again.</p><p>Assignments, comments, rooms and pages stay on this machine. There are no email notifications, remote sharing or team accounts.</p></div></div>`
}
