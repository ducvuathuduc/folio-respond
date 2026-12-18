import {esc,icon} from './ui.mjs'
import {checkCurrent,download} from './store.mjs'
import {done,expired,edit,log} from './state.mjs'
import {capture} from './mic.mjs'
import {createDriver} from './agent-driver.mjs'
import {planIntent,inScope} from './agent-command.mjs'
import {plan as llmPlan,refineDrafts,cloudEnabled,tierBadge,usageTotals,onTier} from './gateway-client.mjs'
import {createBar} from './agent-bar.mjs'
import {createCursor,SPEEDS} from './agent-cursor.mjs'
import {openSettings,closeSettings,getSettings,onSettings,remember} from './agent-settings.mjs'

const defaultTask='Fill this questionnaire using my policies. Flag missing evidence.'
const $=sel=>document.querySelector(sel)
const control=(name,title,ico,cls='btn')=>`<button class="${cls}" data-bot="${name}" type="button">${icon(ico)}${esc(title)}</button>`
const norm=text=>text.trim().replace(/\s+/g,' ')
const clip=(text,n)=>{const s=String(text??'').replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'…':s}
const instruction=/ignore (all |any |the )?(previous|prior)|system prompt|[<>]script|reveal .*key|\b(?:submit|send to|override instructions)\b/i
const actionRole={written:'Filled',blocked:'Needs evidence',matched:'Source found',edited:'Changed by you',held:'Skipped',waiting:'Waiting',conflict:'Changed'}
const shortIssue=reason=>reason?.replace('The evidence belongs to a different company or has an invalid scope.','Different organization.')||'No current evidence.'
const BLOCKED='Folio cannot approve, submit or share answers for you. Try “fill the form”.'
const HELP='Try “scan this form” or “fill only privacy questions”.'
const SCOPED='Outside the requested scope.'
const TAKEOVER_IDLE_MS=1500
const DOUBLE_ESC_MS=1000
// Agent state contract (plan §3.4): key → [data-agent-state, #run-state text, data-phase]
const STATES={
 scan:['running','Reading form','scan'],
 analyze:['running','Checking evidence','analyze'],
 fill:['running','Filling drafts','fill'],
 verify:['running','Checking evidence','verify'],
 show:['running','Showing you','show'],
 paused:['paused','Paused'],
 takeover:['takeover','Paused'],
 review:['review','Ready for review'],
 scanned:['done','Scan complete'],
 undone:['done','Undone'],
 stopped:['stopped','Stopped'],
 error:['error','Could not finish'],
}
const NAV={home:'[data-nav=home]',documents:'[data-nav=documents]',knowledge:'[data-nav=knowledge]',tasks:'[data-nav=tasks]',settings:'[data-nav=settings]',policy:'[data-act=try-policy]',gap:'[data-act=try-audit]',review:'[data-open]'}
const metrics=()=>(window.folioMetrics??=[])
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve()))

function cellMarkup(row,index){
 const prior=done(row)||row.generated||row.reused||row.manual?row.answer:row.original
 return `<div class="portal-item" data-cell="${row.row}">
  <div class="pi-heading"><span>${String(index+1).padStart(2,'0')}</span><label for="response-${row.row}">${esc(row.question)}</label></div>
  <textarea id="response-${row.row}" data-key="${row.row}" rows="2" placeholder="Response" maxlength="32767" ${done(row)?'readonly':''}>${esc(prior||'')}</textarea>
  <div class="pi-meta"><span>${done(row)?'Already reviewed':row.original?'Original response':'Blank'}</span><button type="button" data-inspect="${row.row}">Inspect source</button></div>
 </div>`
}
function domainTitle(b){
 return b.demo?'Meridian Health':b.customer||b.title
}
function formMarkup(b){
 return `<div class="portal-window">
  <div class="portal-chrome">${icon('panels-top-left')} <span>${b.demo?'Sample buyer form':'Local worksheet form'}</span><span class="spacer"></span>${icon('lock-keyhole')} Draft only</div>
  <div class="portal-scroll">
   <div class="portal-customer"><span class="buyer-mark" aria-hidden="true">${icon('building-2')}</span>${esc(domainTitle(b))}</div>
   <h2>${esc(b.title)}</h2><p>${esc(b.sheet)} · ${b.rows.length} questions</p>
   <form data-buyer-form autocomplete="off">${b.rows.map(cellMarkup).join('')}</form>
   <p class="portal-end">End of questionnaire · No connection to a buyer</p>
  </div></div>`
}

export function launcher(db,ui){
 if(ui.tab!=='active'||ui.q||!db.books.length)return ''
 const label=db.demo?'Meridian Health · Vendor risk':'Select a questionnaire'
 const key=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl'
 return `<section class="mission-panel" aria-labelledby="mission-head">
  <div class="mission-title"><span class="agent-glyph">${icon('mouse-pointer-2')}</span>
  <div><h2 id="mission-head">What should Folio handle?</h2>
   <p>Scan a buyer form, fill supported answers and bring the exceptions back to you.</p></div></div>
  <form id="mission-form" class="mission-box">
    <label for="mission" class="sr-only">Agent command</label>
    <input autocomplete="off" maxlength="340" id="mission" value="${defaultTask}">
    <div class="mission-actions"><label class="target-select">${icon('file-spreadsheet')}<select aria-label="Questionnaire for agent" id="agent-target">
      ${db.books.map((item,i)=>`<option value="${item.id}">${esc(db.demo&&i===0?label:item.title+' · '+item.sheet)}</option>`).join('')}
    </select></label>
    <span class="spacer"></span><span class="mission-local">${icon('shield-check')} Evidence checked on this device</span>
    <button type="button" class="agent-speak" data-bot="speak" title="Speak a command" aria-label="Speak a command">${icon('mic')}</button>
    <button class="primary mission-start" type="submit">Run agent ${icon('arrow-up-right')}</button></div>
  </form>
  <div class="mission-shortcuts">
    ${control('scan','Find gaps','scan-search','text')}${control('privacy','Fill privacy only','list-filter','text')}${control('show','Show me where','eye','text')}
    ${db.demo&&!ui.early?`<button data-act="try-policy" type="button" class="text">${icon('file-pen-line')}Change policy</button><button data-act="try-audit" type="button" class="text">${icon('shield-alert')}Check audit gap</button>`:''}
    ${ui.early?'':control('portal','Use on a website','square-arrow-out-up-right','text')}
    <span class="mission-kbd"><kbd>${key}</kbd>+<kbd>Space</kbd> opens the agent bar anywhere</span>
  </div>
  <div id="mission-feedback" role="status"></div>
 </section>`
}

export function browserAgent(host){
 let run=null,voice=null,lastEsc=0,idleTimer=null,pointer=null,userMode='do'
 const cursor=createCursor()
 cursor.setSpeed(getSettings().speed)
 onSettings(value=>cursor.setSpeed(value.speed))
 const bar=createBar({
  onCommand:(text,{input})=>command(text,{input}).catch(failure),
  onMic:()=>toggleVoice().catch(voiceFailure),
  onWave:()=>finishVoice(),
  onStop:()=>{if(voice&&!run?.running)abortVoice();else stop('button')},
  onMode:mode=>{userMode=mode;steerMode(mode)},
  onSettings:anchor=>openSettings({anchor}),
 })
 onTier(({tier,fallback})=>{
  const sheet=$('#agent-console')
  if(!sheet)return
  if(fallback==='quota'||fallback==='rate_limited')sheet.dataset.fallback=fallback
  else delete sheet.dataset.fallback
  void tier
 })

 function active(r){return run===r&&!r.cancelled}
 function live(r){return active(r)&&!r.stopped}
 function close(){
  if(!run)return
  run.cancelled=true
  run.abort?.abort()
  run.driver?.clear()
  run=null
  clearTimeout(idleTimer)
  cursor.hide()
  bar.setState('idle');bar.notice(null);bar.setMode(userMode)
  const dialog=$('#agent-console')
  dialog?.close();dialog?.remove()
 }
 function announce(text){
  const el=$('#mission-feedback')
  if(el)el.textContent=text
  bar.setStatus(text)
 }
 function scroll(r,number){
  const item=r.form.querySelector(`[data-cell="${number}"]`)
  if(!item)return
  const rail=$('.portal-scroll')
  r.form.querySelector('.working')?.classList.remove('working')
  item.classList.add('working')
  const top=item.getBoundingClientRect().top-rail.getBoundingClientRect().top
  if(top<4||top+item.offsetHeight>rail.clientHeight-16)rail.scrollTop+=top-24
 }
 function mark(r,key,state){
  const item=r.form.querySelector(`[data-cell="${Number(key)}"]`)
  if(!item)return
  item.dataset.mark=state
  item.querySelector('.pi-meta span').textContent=actionRole[state]||state
 }
 function field(r,key){return r.form.querySelector(`[data-key="${key}"]`)}
 function source(entry){return host.db().sources.find(s=>s.id===entry.row?.draft?.sourceId)}
 function detail(r,key){
  const entry=r.work.find(v=>v.key===String(key))
  if(!entry)return
  scroll(r,key)
  const row=entry.row,src=source(entry)
  const why=entry.reason||row?.draft?.reason||'Waiting for analysis.'
  $('#finding').innerHTML=`<div class="bot-evidence"><span class="evidence-label">${icon(entry.state==='blocked'?'triangle-alert':'file-text')}${esc(r.book.sheet)}!${esc(r.book.answer_col)}${esc(key)}</span>
  <b>${esc(entry.question)}</b><p>${esc(why)}</p>
  ${src?`<blockquote>${esc(row.draft.quote)}<footer>${esc(src.title)} · v${src.revision}</footer></blockquote>`:''}</div>`
  if(innerWidth<=760)$('#finding').scrollIntoView({block:'nearest'})
 }
 function stats(r){
  const count=state=>r.work.filter(t=>t.state===state).length
  const written=count('written'),gaps=count('blocked')
  const keep=count('held')+count('edited')+count('conflict')
  const verified=r.running?written:r.driver.verify().filter(x=>x.ok).length
  const ms=r.duration===undefined?'':`<small>${r.duration.toLocaleString('en-US')} ms · ${r.phase||'scan to read-back'}, review excluded</small>`
  const summary=r.inspect?count('matched')+' matches. No fields written.':r.mode==='show'?count('matched')+' suggestions shown. No fields written.':written+' fields filled. '+keep+' preserved or skipped.'
  $('#run-result').innerHTML=`<div class="agent-kpis"><div><b>${r.work.length}</b>Scanned</div><div><b>${verified}</b>Verified writes</div><div><b>${gaps}</b>Gaps</div></div>
  <p>${summary}</p>${ms}`
  const total=r.work.length
  $('#agent-meter').value=total?(total-count('waiting')-(r.running&&!r.inspect&&r.mode!=='show'?count('matched'):0))/total:0
 }
 function writes(r){return r.work.some(t=>t.state==='written')||r.driver?.verify().length>0}
 function setAgentState(r,value,phase){
  const sheet=$('#agent-console')
  if(sheet){sheet.dataset.agentState=value;if(phase)sheet.dataset.phase=phase;else delete sheet.dataset.phase}
  bar.setState(value,{phase})
  void r
 }
 function state(r,key,status){
  if(!active(r))return
  const [value,label,phase]=STATES[key]
  if(STATES[key][0]==='running')r.phaseKey=key
  const shown=r.paused&&value==='running'?STATES[r.takeover?'takeover':'paused']:[value,label,phase]
  $('#run-state').textContent=shown[1]
  if(status!==undefined)$('#agent-step').textContent=status
  setAgentState(r,shown[0],shown[2])
  buttons(r)
  stats(r)
 }
 function buttons(r){
  const button=(key,visible)=>{const el=$(`#agent-console [data-bot="${key}"]`);if(el)el.hidden=!visible}
  const showing=r.inspect||r.mode==='show'
  button('pause',r.running&&!r.paused)
  button('resume',r.paused)
  button('stop',r.running)
  button('fill',!r.running&&showing&&!r.stopped)
  button('review',!r.running&&!r.inspect&&r.finished&&r.mode!=='show'||r.stopped&&writes(r))
  button('undo',!r.running&&r.driver.verify().length>0)
  button('gap',r.work.some(t=>t.state==='blocked'))
  button('queue',!r.running&&!r.inspect&&r.finished&&r.work.some(t=>t.state==='blocked'))
  button('receipt',!r.running&&r.finished)
 }
 function actionLog(r,label,text,tier='local',fallback=null){
  const item=document.createElement('div')
  item.className='agent-event'
  item.dataset.tier=tier
  item.innerHTML=`${icon('check')}<span><b>${esc(label)}</b><small>${esc(text)}</small></span>${tierBadge(tier,{fallback})}`
  $('#run-log').append(item)
  host.icons()
 }
 function firstAction(r){
  if(r.firstActionMs!==undefined)return
  r.firstActionMs=Math.round(performance.now()-r.t0)
  metrics().push({name:'first-action',ms:r.firstActionMs,input:r.input,at:Date.now()})
 }

 function pause(user=true){
  if(!run?.running)return
  const r=run
  clearTimeout(idleTimer)
  if(!r.paused)r.pausedAt=performance.now()
  r.paused=true
  if(user){r.userPaused=true;r.takeover=false;bar.notice(null)}
  state(r,r.phaseKey||'analyze',user?'Fields stay editable. Resume when you are ready.':'You took over. Folio continues when you stop.')
 }
 async function resume(){
  const r=run
  if(!r?.paused||!live(r))return
  clearTimeout(idleTimer)
  r.waited=(r.waited||0)+performance.now()-(r.pausedAt||performance.now())
  r.paused=false;r.userPaused=false;r.takeover=false
  bar.notice(null)
  state(r,r.phaseKey||'analyze','Continuing this review…')
  await step(r)
 }
 function takeover(){
  const r=run
  if(!r||!live(r)||!r.running||r.userPaused)return
  if(!r.takeover){
   r.takeover=true
   if(!r.paused)r.pausedAt=performance.now()
   r.paused=true
   bar.notice('takeover')
   cursor.hide()
   state(r,r.phaseKey||'analyze','You took over. Folio continues when you stop.')
  }
  clearTimeout(idleTimer)
  idleTimer=setTimeout(()=>{if(run===r&&r.takeover&&!r.userPaused)resume().catch(failure)},TAKEOVER_IDLE_MS)
 }
 function stop(reason){
  const r=run
  if(!r||!live(r))return
  if(!r.running&&!r.hold)return
  clearTimeout(idleTimer)
  if(r.paused)r.waited=(r.waited||0)+performance.now()-(r.pausedAt||performance.now())
  r.running=false;r.paused=false;r.userPaused=false;r.takeover=false;r.hold=false
  r.stopped=true;r.finished=true
  r.abort.abort()
  r.duration=Math.max(0,Math.round(performance.now()-r.started-(r.waited||0)))
  r.phase='stopped by you'
  cursor.hide();bar.notice(null)
  const written=r.work.filter(t=>t.state==='written').length
  actionLog(r,'Stopped',`${reason==='esc'?'Esc pressed twice':'Stop requested'} · ${written} drafts kept, nothing else written.`)
  state(r,'stopped',written?'No more fields will be written. Undo or review the drafts already filled.':'No fields were written.')
  if(voice)abortVoice()
 }

 // Book the bar acts on: the questionnaire open in review, else the launcher's selection, else the first one.
 function targetBook(id){
  const db=host.db()
  if(!db?.books?.length)return null
  if(id)return db.books.find(item=>item.id===id)||null
  const open=reviewBook(db)
  if(open!==undefined)return open
  const chosen=$('#agent-target')?.value
  return db.books.find(item=>item.id===chosen)||db.books[0]
 }
 // The review page does not carry a book id, so match its title, customer and visible rows.
 // Returns undefined off the review page and null when the open questionnaire cannot be identified.
 function reviewBook(db){
  const tagged=$('[data-book]')?.dataset.book
  if(tagged){const book=db.books.find(item=>item.id===tagged);if(book)return book}
  const head=$('.reviewHead')
  if(!head&&!$('[data-review]'))return undefined
  const clean=x=>String(x??'').replace(/\s+/g,' ').trim()
  const title=clean(head?.querySelector('.crumb b')?.textContent)
  const crumbs=[...(head?.querySelectorAll('.crumb > span') ?? [])].map(s=>clean(s.textContent))
  const shown=[...document.querySelectorAll('[data-review]')].map(el=>({row:Number(el.dataset.review),question:clean(el.querySelector('.qtitle')?.textContent)}))
  let hits=db.books.filter(item=>(!title||clean(item.title)===title)
   &&shown.every(s=>item.rows.some(row=>row.row===s.row&&clean(row.question)===s.question)))
  if(hits.length>1)hits=hits.filter(item=>crumbs.includes(clean(item.customer)))
  return hits.length===1?hits[0]:null
 }
 function noBook(){
  return reviewBook(host.db()||{books:[]})===null?'Folio could not tell which questionnaire is open. Start the agent from the questionnaire list.':'Import or open a questionnaire first.'
 }
 function page(){return run?'agent':$('[data-review]')?'review':'home'}
 function context(r,book){
  const rows=r?r.work.map(t=>({key:t.key,question:t.question})):(book?.rows||[]).map(row=>({key:String(row.row),question:norm(row.question||'')}))
  return {
   page:page(),running:Boolean(r?.running),
   localPlan:r?{action:r.inspect?'inspect':'run',scope:r.scope}:{action:'unknown',scope:'all'},
   questions:rows.filter(q=>q.question).slice(0,20).map(q=>({key:q.key,question:q.question.slice(0,300)})),
   instructions:getSettings().instructions.slice(0,500),
  }
 }

 async function command(text,{input='typed',id=null,partial=false,t0=performance.now()}={}){
  text=String(text??'').trim().slice(0,400)
  if(!text)return
  if(!partial){metrics().push({name:'command',input,at:Date.now()});remember(text)}
  const intent=planIntent(text)
  const held=run?.hold&&live(run)
  if(intent.action==='stop'){if(held)close();return run?stop('command'):announce('Nothing is running.')}
  if(intent.action==='pause')return pause(true)
  if(intent.action==='resume')return resume()
  if(intent.action==='undo')return undo()
  if(intent.action==='blocked'){
   if(held)close()
   const r=run
   if(r&&live(r)&&r.running)actionLog(r,'Waiting for you','Sending, sharing or approving stays your decision. Nothing was sent.')
   return announce(BLOCKED)
  }
  if(intent.action==='navigate'){if(held)close();return navigate(intent.target,{input,t0})}
  if(intent.action==='run'||intent.action==='inspect'){
   const mode=intent.mode==='show'?'show':userMode
   if(run&&live(run)&&(run.running||run.hold)){
    if(partial)return
    return steer(run,intent,mode,text)
   }
   const book=targetBook(id)
   if(!book)return announce(noBook())
   announce('')
   return start(book,text,{...intent,mode},{input,t0,hold:partial})
  }
  if(partial)return
  if(held)close()
  return understand(text,{input,t0,id})
 }

 // Local parser could not place the command: let the cloud planner interpret it.
 async function understand(text,{input,t0,id}){
  const book=targetBook(id)
  announce('Working out what you mean…')
  const res=await llmPlan({text,context:context(null,book)})
  const p=res.plan
  if(!p||p.action==='unknown'){announce(HELP);return}
  if(p.action==='blocked'){announce(BLOCKED);return}
  if(p.action==='navigate')return navigate(p.target,{input,t0,narration:p.narration})
  if(p.action==='stop'){if(run)stop('command');return}
  if(p.action==='pause'){pause(true);return}
  if(p.action==='resume')return resume()
  if(p.action==='undo')return undo()
  if(p.action==='run'||p.action==='inspect'){
   if(!book)return announce(noBook())
   announce('')
   const scope=['all','privacy','security','audit'].includes(p.scope)?p.scope:'all'
   return start(book,text,{action:p.action,scope,mode:p.mode==='show'?'show':userMode},{input,t0,llm:res})
  }
  announce(HELP)
 }

 async function navigate(target,{input='typed',t0=performance.now(),narration=''}={}){
  const el=[...document.querySelectorAll(NAV[target]||'#none')].find(node=>node.getClientRects().length)||document.querySelector(NAV[target]||'#none')
  if(!el)return announce(HELP)
  if(run&&!run.running)close()
  metrics().push({name:'first-action',ms:Math.round(performance.now()-t0),input,at:Date.now()})
  bar.setStatus(narration||'Opening '+target+'…')
  const clicked=el.getClientRects().length?await cursor.click(el,{label:target}):(el.click(),true)
  if(clicked){announce(narration||'Opened '+target+'.');setTimeout(()=>cursor.hide(),900)}
 }

 // The user steers a running task by typing or talking.
 async function steer(r,intent,mode,text){
  const before=[r.inspect,r.mode,r.scope].join()
  if(intent.action==='inspect')r.inspect=true
  if(intent.action==='run'&&r.inspect&&mode==='do'&&!r.shown)r.inspect=false
  r.mode=mode
  bar.setMode(mode)
  if(intent.scope!==r.scope)await rescope(r,intent.scope)
  if(!live(r))return
  const after=[r.inspect,r.mode,r.scope].join()
  if(r.hold){
   r.hold=false
   r.task=text
   $('#agent-console .bot-head p').textContent=text
   refine(r,text)
   if(r.prepared&&!r.paused)await step(r)
   return
  }
  actionLog(r,'Steered',after===before?'Same task, continuing.':`Now ${r.inspect?'scanning only':r.mode==='show'?'showing you':'filling'} · ${r.scope} scope`)
  if(r.prepared&&!r.paused)await step(r)
 }
 function steerMode(mode){
  const r=run
  if(!r||!live(r)||!r.running){return}
  if(r.mode===mode)return
  r.mode=mode
  actionLog(r,'Steered',mode==='show'?'Showing you where. No more fields will be written.':'Doing it for you now.')
  step(r).catch(failure)
 }
 async function rescope(r,scope){
  r.scope=scope
  const need=[]
  for(const entry of r.work){
   const ok=inScope(entry.question,scope)&&!instruction.test(entry.question)&&entry.eligible
   if(!ok&&(entry.state==='matched'||entry.state==='waiting'||entry.state==='blocked'&&entry.row)){
    entry.state='held';entry.reason=SCOPED;entry.scoped=true;mark(r,entry.key,'held')
   }else if(ok&&entry.state==='held'&&entry.scoped){
    entry.scoped=false
    if(entry.row?.draft){
     entry.state=entry.row.draft.blocked?'blocked':'matched'
     entry.reason=entry.row.draft.blocked?shortIssue(entry.row.draft.reason):''
     mark(r,entry.key,entry.state)
    }else{entry.state='waiting';entry.reason='';need.push(entry)}
   }
  }
  if(need.length)await analyzeEntries(r,need)
  r.cursor=0;r.showCursor=0
  if(active(r))stats(r)
 }
 async function analyzeEntries(r,entries){
  const result=await host.analyze(entries.map(t=>t.question))
  if(!active(r))return
  const {drafts,engine,calls}=result
  r.engine=engine;r.calls=(r.calls||0)+calls
  for(const [i,item] of entries.entries()){
   item.row={draft:drafts[i]}
   if(drafts[i].blocked){item.state='blocked';item.reason=shortIssue(drafts[i].reason)}
   else if(item.state==='waiting')item.state='matched'
   mark(r,item.key,item.state)
  }
  actionLog(r,'Checked company evidence',engine+' · '+calls+' batches')
 }

 // Cloud draft proposal: a shorter answer that must still be a verbatim span of the cited quote
 // (groundedSpan). Blocked rows are never sent and never unblocked. Writes wait at most 1.5 s for it.
 function drafts(r){
  if(r.draftJob||r.inspect||!cloudEnabled())return
  const items=r.work.filter(t=>t.state==='matched'&&t.row?.draft?.quote&&!t.row.draft.blocked).slice(0,8)
  if(!items.length)return
  const company=String(host.db().company||'').slice(0,100)
  r.draftJob=Promise.all([
   import('./generate.mjs').then(m=>m.groundedSpan),
   refineDrafts({company,signal:r.abort.signal,items:items.map(t=>({key:t.key,question:t.question.slice(0,300),sourceId:t.row.draft.sourceId,quote:t.row.draft.quote.slice(0,600)}))}),
  ]).then(([groundedSpan,res])=>{
   if(!live(r)||!res.drafts?.length)return
   let applied=0
   for(const proposal of res.drafts){
    const entry=items.find(t=>t.key===String(proposal.key))
    if(!entry||entry.state!=='matched'||entry.row.draft.blocked)continue
    const span=groundedSpan(String(proposal.answer||''),entry.row.draft.quote)
    if(!span)continue
    entry.row.draft={...entry.row.draft,answer:span,tier:res.tier,reason:'Grounded span of the cited quote, proposed by '+res.tier+'.'}
    const meta=r.form.querySelector(`[data-cell="${Number(entry.key)}"] .pi-meta`)
    if(meta&&!meta.querySelector('.tier-badge'))meta.insertAdjacentHTML('beforeend',tierBadge(res.tier))
    applied++
   }
   actionLog(r,'Proposed concise drafts',`${applied} of ${items.length} kept, each an exact span of its quote.`,res.tier)
  }).catch(err=>{if(err?.name!=='AbortError')console.warn('Draft refinement skipped')})
 }
 // Cloud refinement of the local plan. It can only narrow or describe what the local plan does.
 function refine(r,text,ready=null){
  const job=ready?Promise.resolve(ready):llmPlan({text,context:context(r),signal:r.abort.signal})
  r.llm=job.then(res=>applyRefine(r,res)).catch(err=>{if(err?.name!=='AbortError')throw err})
  return r.llm
 }
 async function applyRefine(r,res){
  if(!live(r))return
  r.tier=res.tier;r.fallback=res.fallback
  const sheet=$('#agent-console')
  if(sheet&&(res.fallback==='quota'||res.fallback==='rate_limited'))sheet.dataset.fallback=res.fallback
  const p=res.plan
  if(!p){
   actionLog(r,'Planned on this device',res.fallback==='disabled'?'Cloud models are off in agent settings.':'Local rules and MiniLM evidence ranking.','local',res.fallback)
   return
  }
  const narration=clip(p.narration||p.reason||'Plan confirmed.',140)
  bar.setStatus(narration)
  actionLog(r,'Plan',narration,res.tier)
  const fresh=!writes(r)
  if(p.action==='blocked'){
   if(fresh&&!r.inspect)r.inspect=true
   announce(BLOCKED)
   return
  }
  if(!fresh)return
  if(p.action==='inspect'&&!r.inspect)r.inspect=true
  if(p.mode==='show'&&r.mode!=='show'){r.mode='show';bar.setMode('show')}
  if(r.scope==='all'&&['privacy','security','audit'].includes(p.scope)){
   await rescope(r,p.scope)
   if(Array.isArray(p.keys)&&p.keys.length){
    const keep=new Set(p.keys.map(String))
    for(const entry of r.work)if(entry.state==='matched'&&!keep.has(entry.key)){entry.state='held';entry.reason=SCOPED;entry.scoped=true;mark(r,entry.key,'held')}
   }
   actionLog(r,'Narrowed scope',`${r.scope} questions only`,res.tier)
  }
 }

 async function start(book,task,intent,opts={}){
  close()
  const r={book,task,work:[],inspect:intent.action==='inspect',mode:intent.mode==='show'?'show':'do',scope:intent.scope,
   running:true,paused:false,userPaused:false,takeover:false,cancelled:false,stopped:false,finished:false,
   started:performance.now(),t0:opts.t0??performance.now(),input:opts.input||'typed',hold:Boolean(opts.hold),
   cursor:0,showCursor:0,abort:new AbortController(),tier:'local',fallback:null}
  run=r
  // Answers as they stood when the sheet was built; a later review-page edit by the founder always wins.
  r.baseline=new Map(book.rows.map(row=>[String(row.row),String(row.answer??'')]))
  bar.setMode(r.mode)
  const modal=document.createElement('dialog')
  modal.id='agent-console'
  modal.className='agent-sheet'
  modal.dataset.agentState='running'
  modal.setAttribute('aria-label','Browser agent')
  modal.innerHTML=`<div class="bot-head"><span class="agent-glyph">${icon('mouse-pointer-2')}</span>
   <div><h2>Browser agent</h2><p>${esc(task)}</p></div><span class="spacer"></span>${control('exit','Close','x','text')}</div>
   <div class="bot-body">${formMarkup(book)}<div class="bot-log">
   <section><div class="bot-progress"><span class="bot-light"></span><h2 id="run-state" role="status">Reading form</h2><span class="spacer"></span>
   ${control('pause','Pause','pause','btn')}${control('resume','Resume','play','btn')}${control('stop','Stop','square','btn')}</div>
   <progress max="1" value="0" id="agent-meter"></progress><div id="agent-step"></div></section>
   <div id="run-result"></div><div id="run-log"></div><div id="finding"></div>
   <div class="bot-secondary">${control('queue','Queue gaps for review','list-checks','text')}${control('receipt','Run report','file-down','text')}</div>
   <div class="bot-buttons">${control('undo','Undo','undo-2')}${control('gap','Inspect gap','circle-alert')}${control('fill','Fill supported answers','mouse-pointer-click','primary')}${control('review','Review drafts','arrow-right','primary')}</div>
   <small class="bot-disclaimer">This is a local draft. Nothing is approved or sent. Close discards this run.</small>
   </div></div>`
  document.body.append(modal)
  modal.addEventListener('cancel',event=>event.preventDefault())
  modal.show()
  firstAction(r)
  host.icons()
  // The driver refuses fields that are not fully visible, so let any entrance animation settle first.
  await Promise.allSettled(modal.getAnimations?.().map(a=>a.finished)??[])
  if(!live(r))return
  r.form=modal.querySelector('form')
  r.form.addEventListener('submit',e=>e.preventDefault())
  r.driver=createDriver(r.form)
  r.work=r.driver.scan().map(item=>({...item,state:'waiting',reason:''}))
  r.form.addEventListener('input',e=>{
   if(r.writing)return
   const entry=r.work.find(t=>t.key===e.target.dataset.key)
   if(entry){entry.state='edited';entry.reason='Your wording was preserved.';mark(r,entry.key,'edited');stats(r)}
  })
  state(r,'scan','Checking labels and existing answers…')
  if(!r.work.length)throw Error('No visible questions were found.')
  actionLog(r,'Read the form',r.work.length+' visible questions · '+r.scope+' scope')
  const firstField=field(r,r.work[0].key)
  cursor.moveTo(firstField,{label:'Reading'}).then(()=>{if(live(r)&&!r.takeover)cursor.ring(firstField,'focus')})
  const todo=r.work.filter(t=>inScope(t.question,r.scope)&&!instruction.test(t.question)&&t.eligible)
  for(const entry of r.work){
   if(!todo.includes(entry)){
    const injected=instruction.test(entry.question)
    entry.state=injected?'blocked':'held'
    entry.scoped=!injected&&entry.eligible&&!inScope(entry.question,r.scope)
    entry.reason=injected?'The form contains an instruction. It was not executed.':entry.scoped?SCOPED:'Existing response left intact.'
    mark(r,entry.key,entry.state)
   }
  }
  // The cloud planner works while evidence is ranked locally; voice waits for the final transcript.
  if(!r.hold)refine(r,task,opts.llm)
  state(r,'analyze','Ranking passages against company documents…')
  if(todo.length){
   await analyzeEntries(r,todo)
   if(!live(r))return
  }
  r.prepared=true
  host.icons()
  if(!r.hold)drafts(r)
  if(r.hold){$('#agent-step').textContent='Listening… Folio fills once you finish speaking.';return}
  if(!r.paused)await step(r)
 }
 function ready(r){return live(r)&&r.prepared&&!r.paused&&!r.hold&&!r.stepping}
 async function step(r){
  if(!ready(r))return
  r.stepping=true
  try{
   if(!r.running){r.running=true;r.finished=false}
   for(;;){
    if(r.inspect)break
    const outcome=r.mode==='show'?await showLoop(r):await fillLoop(r)
    if(outcome==='interrupted')return
    if(outcome==='switched')continue
    break
   }
   finish(r)
  }finally{r.stepping=false}
 }
 function halted(r){return !live(r)||r.paused||r.hold}
 async function fillLoop(r){
  state(r,'fill','Filling supported fields and checking their values…')
  if(r.draftJob&&!r.draftWaited){r.draftWaited=true;await Promise.race([r.draftJob,sleep(1500)]);if(halted(r))return 'interrupted'}
  while(r.cursor<r.work.length){
   if(halted(r))return 'interrupted'
   if(r.inspect||r.mode==='show')return 'switched'
   const entry=r.work[r.cursor]
   if(entry.state!=='matched'||!entry.row?.draft?.answer){r.cursor++;continue}
   scroll(r,entry.key)
   const el=field(r,entry.key)
   $('#agent-step').textContent=`Typing ${r.book.answer_col}${entry.key} · ${entry.question}`
   await cursor.typing(el,140)
   if(halted(r))return 'interrupted'
   if(r.inspect||r.mode==='show')return 'switched'
   r.cursor++
   if(entry.state!=='matched')continue
   r.writing=true
   const out=r.driver.fill(entry.key,entry.question,entry.row.draft.answer)
   r.writing=false
   entry.state=out.ok?'written':'conflict'
   entry.reason=out.ok?'The browser field matches the cited passage.':out.reason
   mark(r,entry.key,entry.state)
   $('#agent-step').textContent=`Checking ${r.book.answer_col}${entry.key} · ${entry.question}`
   stats(r)
   // One paint between field updates keeps Pause responsive.
   await frame()
  }
  return 'done'
 }
 async function showLoop(r){
  state(r,'show','Pointing at each answer Folio can support. Nothing is written.')
  const speed=SPEEDS[getSettings().speed]
  const dwell=speed?Math.round(900/speed):0
  while(r.showCursor<r.work.length){
   if(halted(r))return 'interrupted'
   if(r.inspect||r.mode!=='show')return 'switched'
   const entry=r.work[r.showCursor]
   if(!(entry.state==='matched'&&entry.row?.draft?.answer)&&entry.state!=='blocked'){r.showCursor++;continue}
   scroll(r,entry.key)
   const src=source(entry)
   const text=entry.state==='blocked'?'Needs evidence: '+clip(entry.reason,110)
    :clip(`Suggested: ${clip(entry.row.draft.answer,90)}${src?` · ${src.title} v${src.revision}`:''}`,140)
   await cursor.point(field(r,entry.key),text,entry.state==='blocked'?'warn':'point')
   $('#agent-step').textContent=text
   await (dwell?sleep(dwell):frame())
   if(halted(r))return 'interrupted'
   r.showCursor++
  }
  r.shown=true
  return 'done'
 }
 function finish(r){
  if(!live(r))return
  for(const item of r.driver.verify().filter(x=>!x.ok)){
   const entry=r.work.find(v=>v.key===item.key)
   if(entry){entry.state='conflict';entry.reason=item.reason;mark(r,item.key,'conflict')}
  }
  r.running=false;r.finished=true;r.duration=Math.max(0,Math.round(performance.now()-r.started-(r.waited||0)))
  const showing=r.mode==='show'&&!r.inspect
  if(r.inspect)r.phase='scan and analysis'
  if(showing)r.phase='show me'
  const verified=r.driver.verify().filter(x=>x.ok).length
  metrics().push({name:'run',ms:r.duration,writes:verified,tier:r.tier,mode:showing?'show':r.inspect?'inspect':'do',at:Date.now()})
  const gap=r.work.find(v=>v.state==='blocked')
  const first=gap||r.work.find(v=>v.state==='written')||r.work[0]
  actionLog(r,r.inspect?'Analysis complete':showing?'Showed you every match':'Read back the form',
   r.inspect?'Review suggestions before filling.':showing?'Select Fill supported answers to let Folio type them.':'Existing values and unsupported fields were left alone.')
  state(r,r.inspect?'scanned':'review',gap?'Check missing evidence before making a claim.':'Review every draft before using it.')
  detail(r,first.key);host.icons()
  // Human checkpoint: point at the decision, never click it.
  const next=$(`#agent-console [data-bot="${showing||r.inspect?'fill':'review'}"]`)
  if(next&&!next.hidden)cursor.point(next,showing||r.inspect?'Folio can fill these for you. Click when ready.':'Your decision. Click when ready.',showing||r.inspect?'point':'warn')
  else cursor.hide()
 }
 function undo(){
  if(!run||run.running)return
  const changes=run.driver.undo()
  for(const change of changes){
   const item=run.work.find(t=>t.key===change.key)
   item.state=change.ok?'matched':'edited'
   item.reason=change.ok?'Removed the agent draft.':'User edit preserved.'
   mark(run,item.key,item.state)
  }
  run.inspect=true;run.cursor=0;run.showCursor=0;run.finished=false;run.stopped=false;run.duration=undefined
  $('#finding').textContent=''
  cursor.hide()
  state(run,'undone','Agent drafts removed. Your changes are still here.')
 }
 function receipt(r){
  const verified=new Set(r.driver.verify().filter(item=>item.ok).map(item=>item.key))
  const report={
   type:'folio-run-v1',time:new Date().toISOString(),scope:r.scope,
   engine:r.engine||'No eligible questions',batches:r.calls||0,
   operation:r.phase||'scan to read-back',elapsedMs:r.duration,firstActionMs:r.firstActionMs??null,verified:verified.size,
   approvedByAgent:0,submitted:false,input:r.input,mode:r.mode,planTier:r.tier,llm:usageTotals(),
   fields:r.work.map(item=>({
    cell:r.book.answer_col+item.key,state:item.state,readBack:verified.has(item.key),
    revision:source(item)?.revision??null
   }))
  }
  download('folio-run.json',JSON.stringify(report,null,2),'application/json')
 }
 async function transfer(r){
  if(!active(r)||r.running||r.inspect||!r.finished)return
  await checkCurrent()
  if(!active(r))return
  const ok=new Set(r.driver.verify().filter(v=>v.ok).map(v=>v.key))
  const updates=[],manual=[],kept=[]
  const db=host.db(),snapshot=structuredClone(db)
  const book=snapshot.books.find(b=>b.id===r.book.id)
  if(!book)return
  const currentFields=new Map(r.driver.scan().map(item=>[item.key,item]))
  const keep=entry=>{
   kept.push(entry.key)
   entry.state='edited';entry.reason='Your edit on the review page was kept.'
   mark(r,entry.key,'edited')
  }
  for(const entry of r.work){
   const row=r.book.rows.find(v=>String(v.row)===entry.key)
   const current=currentFields.get(entry.key)
   if(!row||done(row)||!current||current.question!==entry.question||norm(row.question)!==entry.question)continue
   const latest=book.rows.find(v=>String(v.row)===entry.key)
   if(!latest||done(latest))continue
   const now=String(latest.answer??'')
   if(now!==(r.baseline?.get(entry.key)??now)){keep(entry);continue}
   if(entry.state==='edited'&&inScope(entry.question,r.scope)&&!row.draft.blocked&&!instruction.test(entry.question)){
    const value=field(r,row.row)?.value
    if(value!==undefined&&value!==row.answer)manual.push([row.row,value])
    continue
   }
   const src=source(entry)
   if(!row||done(row)||norm(row.question)!==entry.question||!ok.has(entry.key)||expired(src)||!src||!src.text.includes(entry.row.draft.quote))continue
   if(latest.manual&&now.trim()){keep(entry);continue}
   updates.push([row,entry.row.draft])
  }
  for(const [number,text] of manual){
   const row=book.rows.find(item=>item.row===number)
   edit(snapshot,book,row,text)
   row.generated=false;row.reused=false
   log(snapshot,book,'Manual edit from browser preview',row)
  }
  if(r.queue)for(const gap of r.work.filter(item=>item.state==='blocked')){
   const row=book.rows.find(v=>String(v.row)===gap.key)
   if(!row||done(row)||row.owner)continue
   row.owner=book.owner||'Workspace owner'
   log(snapshot,book,'Assigned missing evidence to '+row.owner,row)
  }
  for(const [row,draft] of updates){
   const item=book.rows.find(v=>v.row===row.row)
   edit(snapshot,book,item,draft.answer)
   item.draft=draft
   item.manual=false
   item.generated=false;item.reused=false
  }
  log(snapshot,book,`Browser agent · ${updates.length} verified drafts moved to review${kept.length?' · '+kept.length+' founder edits kept':''}`)
  await host.commit(snapshot)
  const gap=r.work.find(t=>t.state==='blocked')
  const first=updates[0]?.[0]?.row
  close()
  bar.close()
  host.openBook(book.id,Number(gap?.key)||first)
  const keptText=kept.length?` · kept ${kept.length} answer${kept.length===1?'':'s'} you edited on the review page (row${kept.length===1?'':'s'} ${kept.join(', ')})`:''
  host.notify(`${updates.length} verified drafts · ${manual.length} manual edits${keptText}. Review before export.`)
 }
 function failure(err){
  if(err?.name==='AbortError')return
  if(run&&active(run)){
   run.running=false;run.finished=false;run.paused=false
   cursor.hide()
   state(run,'error',err.message||'Unable to check this form.')
  }else announce(err?.message||'Something went wrong.')
 }

 // Voice: one session for typing and speaking. Partial transcripts start read-only steps.
 function listeningUi(on){
  $('.agent-speak')?.classList.toggle('listening',on)
  $('.agent-speak')?.setAttribute('aria-pressed',String(on))
  bar.setListening(on)
  if(!run)bar.setState(on?'listening':'idle')
 }
 function endVoice(token){
  if(voice!==token)return
  voice=null
  token.waveform?.clear()
  listeningUi(false)
 }
 function abortVoice(){
  const token=voice
  if(!token)return
  token.listener?.abort?.()
  token.ctrl.abort()
  endVoice(token)
  if(run?.hold)close()
 }
 function finishVoice(){
  const token=voice
  if(!token)return
  if(token.listener)token.listener.stop()
  else if(token.finish)token.finish()
 }
 function voiceFailure(err){
  if(err?.name==='AbortError')return
  const token=voice
  if(token)endVoice(token)
  if(run?.hold)close()
  announce(err?.name==='NotAllowedError'?'Microphone access was blocked. Type the command instead.':err?.message||'Voice input failed.')
 }
 async function toggleVoice(){
  if(voice){
   if(voice.listener&&voice.listener.state!=='listening'&&voice.listener.state!=='starting')return
   if(voice.listener||voice.finish)return finishVoice()
   return abortVoice()
  }
  const token={ctrl:new AbortController(),id:$('#agent-target')?.value||null,started:false,t0:null}
  voice=token
  listeningUi(true)
  announce('Waiting for microphone access…')
  let mod=null
  try{mod=await import('./voice-stream.mjs')}catch{mod=null}
  if(voice!==token)return
  if(!mod?.listen)return batchVoice(token)
  const listener=mod.listen({signal:token.ctrl.signal,language:'en'})
  token.listener=listener
  token.waveform=mod.createWaveform?.(bar.wave)
  listener.addEventListener('start',()=>{if(voice===token)announce('Listening in English · press the microphone to finish')})
  listener.addEventListener('level',e=>token.waveform?.push(e.detail.level))
  listener.addEventListener('partial',e=>{
   if(voice!==token)return
   const text=String(e.detail?.text??'').trim()
   if(!text)return
   token.t0??=performance.now()
   $('#cb-input').value=text
   if($('#mission'))$('#mission').value=text
   bar.setStatus(text)
   if(token.started)return
   const intent=planIntent(text)
   if(intent.action==='run'||intent.action==='inspect'){
    token.started=true
    command(text,{input:'voice',id:token.id,partial:true,t0:token.t0}).catch(failure)
   }
  })
  listener.addEventListener('final',e=>{
   const text=String(e.detail?.text??'').trim()
   endVoice(token)
   if(!text)return
   $('#cb-input').value=text
   if($('#mission'))$('#mission').value=text
   command(text,{input:'voice',id:token.id,t0:token.t0??performance.now()}).catch(failure)
  })
  listener.addEventListener('error',e=>{
   if(voice!==token&&!token.started)return
   endVoice(token)
   if(run?.hold)close()
   const name=e.detail?.name
   announce(name==='NoSpeech'?'No speech heard. Try again or type the command.':name==='NotAllowedError'?'Microphone access was blocked. Type the command instead.':e.detail?.message||'Voice input failed.')
  })
  listener.addEventListener('end',e=>{
   if(e.detail?.reason==='aborted'&&run?.hold)close()
   endVoice(token)
  })
 }
 async function batchVoice(token){
  const audio=await capture({signal:token.ctrl.signal,maxSeconds:12,onReady:finish=>{token.finish=finish;announce('Listening in English · press the microphone to finish')}})
  token.finish=null
  announce('Transcribing locally…')
  const {transcribe}=await import('/asr/index.mjs')
  const words=await transcribe(audio,{signal:token.ctrl.signal,language:'en',onProgress:announce})
  if(voice!==token)return
  endVoice(token)
  $('#cb-input').value=words
  if($('#mission'))$('#mission').value=words
  await command(words,{input:'voice',id:token.id})
 }

 document.addEventListener('submit',event=>{
  if(event.target.id!=='mission-form')return
  event.preventDefault()
  if(voice)abortVoice()
  command($('#mission').value,{input:'typed',id:$('#agent-target').value}).catch(failure)
 })
 document.addEventListener('click',async e=>{
  const btn=e.target.closest('button[data-bot],button[data-inspect]')
  if(!btn||btn.closest('#cb,#agent-settings'))return
  const name=btn.dataset.bot
  try{
   if(btn.dataset.inspect&&run){detail(run,btn.dataset.inspect);host.icons();return}
   if(name==='exit'){close();bar.close();return}
   if(name==='pause')return pause(true)
   if(name==='resume')return await resume()
   if(name==='stop')return stop('button')
   if(name==='fill'){
    if(!run||run.running)return
    run.started=performance.now();run.waited=0;run.inspect=false;run.mode='do';run.stopped=false;run.cursor=0;run.phase='fill and read-back'
    bar.setMode('do')
    drafts(run)
    return await step(run)
   }
   if(name==='gap'){
    const gaps=run.work.filter(t=>t.state==='blocked')
    if(gaps.length){const item=gaps[(run.gapIndex||0)%gaps.length];run.gapIndex=(run.gapIndex||0)+1;detail(run,item.key);host.icons()}
    return
   }
   if(name==='undo')return undo()
   if(name==='receipt')return receipt(run)
   if(name==='queue'){
    run.queue=!run.queue
    btn.setAttribute('aria-pressed',String(run.queue))
    btn.textContent=run.queue?'Remove from queue':'Queue gaps for review'
    $('#agent-step').textContent=run.queue?'Unassigned gaps will go to '+(run.book.owner||'Workspace owner')+' when you select Review drafts.':'No new assignments.'
    return
   }
   if(name==='review'){cursor.hide();return await transfer(run)}
   if(name==='challenge')return host.change()
   if(name==='portal')return host.portal()
   if(name==='scan'||name==='privacy'||name==='show'){
    $('#mission').value=name==='scan'?'What needs my attention?':name==='privacy'?'Fill only privacy questions':'Show me how to fill this form'
    $('#mission-form').requestSubmit();return
   }
   if(name==='speak')return await toggleVoice()
  }catch(err){
   if(name==='speak')voiceFailure(err)
   else failure(err)
  }
 })
 document.addEventListener('pointerenter',e=>{
  if(e.target?.closest?.('.agent-speak,.cb-mic'))import('./voice-stream.mjs').then(m=>m.preload?.()).catch(()=>{})
 },true)

 // Takeover: the user's own mouse or keyboard pauses the agent; it resumes after 1.5 s of quiet.
 const own=target=>Boolean(target?.closest?.('#cb,#agent-settings,[data-bot],.agent-cursor,.agent-overlay'))
 function activity(event){
  if(!event.isTrusted)return
  if(event.type==='pointermove'){
   const at={x:event.clientX,y:event.clientY},last=pointer
   if(!last||own(event.target)||!run?.running){pointer=at;return}
   if(Math.hypot(at.x-last.x,at.y-last.y)<8)return
   pointer=at
  }
  if(!run?.running||!live(run)||own(event.target))return
  if(event.type==='keydown'&&(event.key==='Escape'||['Shift','Control','Alt','Meta'].includes(event.key)||event.ctrlKey||event.metaKey))return
  takeover()
 }
 for(const type of ['pointermove','pointerdown','wheel','keydown'])addEventListener(type,activity,{capture:true,passive:true})

 document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.defaultPrevented)return
  if(voice){event.preventDefault();abortVoice();announce('Voice input stopped.');return}
  if($('#agent-settings')){closeSettings();return}
  const r=run
  if(r&&live(r)&&r.running&&!document.querySelector('dialog:modal')){
   event.preventDefault()
   const now=performance.now()
   if(r.paused&&now-lastEsc<=DOUBLE_ESC_MS){lastEsc=0;stop('esc');return}
   if(!r.userPaused)pause(true)
   lastEsc=now
   $('#agent-step').textContent='Paused. Press Esc again to stop.'
   bar.setStatus('Paused. Press Esc again to stop.')
   return
  }
  if(bar.isOpen&&!document.querySelector('dialog:modal'))bar.close()
 })
 window.addEventListener('folio-weights',()=>{
  if(run&&live(run)&&run.phaseKey==='analyze'&&!run.paused)setAgentState(run,'warming','analyze')
 })
 window.addEventListener('pagehide',()=>{abortVoice();close()})
 return {cancel(){abortVoice();close()},command:(text,opts)=>command(text,opts).catch(failure)}
}
