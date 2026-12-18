import {icon,esc,btn,tiny,progress,stamp,search} from './ui.mjs'
import {done,ready,expired} from './state.mjs'
import {tierBadge} from './gateway-client.mjs'
const CHIPS={approved:'Approved',gap:'Gap recorded',blocked:'Needs evidence',stale:'Evidence changed',pending:'Needs approval'}
function chip(r){
 const key=r.status==='approved'||r.status==='gap'?r.status:r.status==='stale'?'stale':r.draft.blocked?'blocked':'pending'
 return `<span class="chip" data-chip="${key}">${CHIPS[key]}</span>`
}
export function visible(b,u){
 return b.rows.filter(r=>(u.filter==='all'||(u.filter==='pending'?!done(r):u.filter==='blocked'?r.draft.blocked&&!done(r):r.status===u.filter))
 && (!u.assignee||r.owner===u.assignee)
 && (!u.q||[r.question,r.answer,r.owner,r.notes].join(' ').toLowerCase().includes(u.q.toLowerCase())))
}
export function header(db,b){
 return `<div class="reviewHead"><div class="crumb">
 <button data-nav="home">Questionnaires</button>${icon('chevron-right')}<span>${esc(b.customer)}</span>${icon('chevron-right')}<b>${esc(b.title)}</b><span class="spacer"></span><span class="saved">Saved locally</span>${btn('metadata','Edit','','text')}</div>
 ${progress(b)}</div>`
}
export function review(db,b,u){
 const shown=visible(b,u),n=b.rows.filter(done).length
 const row=b.rows.find(r=>r.row===u.active)||b.rows[0]
 const all=shown.length&&shown.every(r=>u.selected.has(r.row))
 return `<div class="workgrid ${u.drawer?'with-drawer':''}" data-book="${esc(b.id)}"><div class="workmain">
 ${header(db,b)}
 <div class="tools">
 <button type="button" class="btn voice-trigger" data-voice="open" aria-label="Voice review" aria-expanded="false">${icon('audio-lines')} Voice review</button>
 ${btn('original','Original file','download','text')}
 ${btn('autofill','Autofill','wand-sparkles','text')}
 ${btn('filter','Filter'+(u.filter==='all'&&!u.assignee?'':' •'),'list-filter','text')}
 ${btn('find','Search','search','text')}
 ${btn('complete',b.completed?'Download': 'Complete questionnaire','','btn green')}
 </div>
 ${u.find?`<div class="tools">${search('Find a question',u.q)}${tiny('find','Close search','x')}</div>`:''}
 <div id="voice-slot"></div>
 <div class="review-scroll"><div class="reviewpaper sheet">
 <div class="section-title"><h2>${esc(b.sheet)}</h2><small>${n} reviewed of ${b.rows.length}</small></div>
 ${shown.map(r=>question(r,b,u)).join('')||'<div class="empty">No matching questions. <button data-act="clear-filters" class="text green">Clear filters</button></div>'}</div></div>
 <div class="bulk"><label><input type="checkbox" data-act="select-all" ${all?'checked':''}>${u.selected.size?u.selected.size+' selected':'Select all'}</label>
 ${u.selected.size?btn('bulk-assign','Assign','user-plus','text')+btn('bulk-approve','Approve selected','check','primary'):tiny('up','Previous question','arrow-up')+'<span>'+ (b.rows.indexOf(row)+1)+' / '+b.rows.length+'</span>'+tiny('down','Next question','arrow-down')}</div>
 </div>${u.drawer?drawer(db,b,row,u):''}</div>`
}
function question(r,b,u){
 const status=r.status||'pending',blocked=r.draft.blocked
 return `<article data-review="${r.row}" data-status="${status}" class="question ${r.row===u.active?'focused':''}">
 <div class="question-top"><input type="checkbox" aria-label="Select row ${r.row}" data-select="${r.row}" ${u.selected.has(r.row)?'checked':''}><span title="${status}" class="dot ${done(r)?'ok':blocked?'none':'draft'}"></span>
 <button class="qtitle" data-act="suggestions">${esc(r.question)}</button>
 ${chip(r)}${tiny('suggestions','Search knowledge base','files')}${tiny('comment','Comments','messages-square')}</div>
 <div class="qbody">
 <div class="rowmeta">${esc(b.sheet)} · ${esc(b.answer_col)}${r.row}${r.owner?' · Assigned to '+esc(r.owner):''}${r.comments?.length?' · '+r.comments.length+' comments':''}</div>
 ${r.original?`<div class="warning">Imported answer · ${esc(r.original)}</div>`:''}
 ${r.previous?`<div class="warning"><b>Evidence changed</b><div>Previous · ${esc(r.previous.quote||r.previous.answer||'Unverified')}</div><div>Current · ${esc(r.draft.quote||'No current evidence')}</div></div>`:''}
 ${blocked&&!done(r)?`<div class="warning">${esc(r.draft.reason)}</div>`:''}
 <label>Answer<textarea data-answer rows="3" maxlength="32767" placeholder="Type an answer…" ${blocked?'readonly':''}>${esc(r.answer)}</textarea></label>
 <div class="answer-tools"><small>${r.reused?'From approved answers':done(r)?status==='gap'?'Recorded as unverified':'Approved':blocked?'Evidence required':r.generated?'AI rewrite · review before approval':'Autofilled by Folio'}${!blocked&&!done(r)&&r.draft.answer?tierBadge(r.draft.tier||'local'):''}</small>
 ${!blocked?btn('clear','Clear answer','','text green'):''}</div>
 <label>Notes / Comments <small>Internal</small><textarea data-notes rows="1" placeholder="Type a note…">${esc(r.notes)}</textarea></label>
 </div>
 <footer>${btn('attach',r.attachments?.length?r.attachments.length+' attachment'+(r.attachments.length===1?'':'s'):'Attach','paperclip','text')}${btn('assign','Assign','user-plus','text')}${btn('comment','Comment','message-square-plus','text')}${tiny('more','More actions','ellipsis')}<span class="spacer"></span>
 ${done(r)?btn('undo','Reopen','rotate-ccw','btn'):blocked?btn('gap','Record gap','circle-alert','btn')+btn('source','Add evidence','plus','primary'):btn('approve','Approve','check','primary')}</footer>
 </article>`
}
export function drawer(db,b,r,u){
 const src=db.sources.find(s=>s.id===r.draft.sourceId)
 const query=u.kbq.trim().toLowerCase()
 const docs=db.sources.filter(s=>!expired(s)&&(!query||(s.title+' '+s.text).toLowerCase().includes(query))).sort((a,c)=>Number(c===src)-Number(a===src))
 const pairs=db.memory.filter(m=>(m.question+' '+m.answer).toLowerCase().includes(query))
 return `<aside class="drawer"><div class="drawerTitle"><b>Search Knowledge Base</b>${tiny('close-drawer','Close suggestions','x')}</div>
 ${search('Search questions and documents',u.kbq,'kbsearch')}
 <div class="drawerscroll">
 <details open><summary>${icon('chevron-right')}${r.draft.blocked?'Closest evidence':'Autofilled answer'}</summary>
 <div class="suggestion">${src?`<button data-edit-source="${src.id}" class="source-link">${icon('file-text')}${esc(src.title)}${icon('square-arrow-out-up-right')}</button>
 <p>${esc(r.draft.quote||'No matching passage.')}</p><small>${esc(src.entity)} · v${src.revision}</small>`:'No matching evidence yet.'}
 <p class="explain">${esc(r.draft.reason)}</p>
 ${btn('rerun','Re-run answer','refresh-cw','text green')}</div></details>
 <details><summary>${icon('chevron-right')}Generate answer</summary><div class="suggestion">
 <p>Review the rewrite against the cited passage. It cannot approve or send a response.</p>
 ${r.draft.blocked?'Add supporting evidence first.':btn('generate','Generate from evidence','wand-sparkles','btn green')}</div></details>
 <div class="result-title"><b>Results (${docs.length+pairs.length})</b><small>${icon('arrow-down-up')} Most relevant</small></div>
 ${pairs.map(m=>`<div class="suggestion"><strong>${esc(m.question)}</strong><p>${esc(m.answer)}</p><small>Approved ${stamp(m.date)}</small></div>`).join('')}
 ${docs.map(s=>`<div class="suggestion"><button class="source-link" data-edit-source="${s.id}">${icon('file-text')}${esc(s.title)}${icon('square-arrow-out-up-right')}</button>
 <p>${esc(s.text.slice(0,320))}</p><div class="between"><small>${esc(s.entity)} · v${s.revision}</small><button class="text green" data-use="${s.id}">Check match</button></div></div>`).join('')}
 </div></aside>`
}
