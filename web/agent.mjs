import {esc,icon} from './ui.mjs'
import {checkCurrent,download} from './store.mjs'
import {done,expired,edit,log} from './state.mjs'
import {capture} from './mic.mjs'
import {createDriver} from './agent-driver.mjs'
import {planCommand,inScope} from './agent-command.mjs'

const defaultTask='Fill this questionnaire using my policies. Flag missing evidence.'
const $=sel=>document.querySelector(sel)
const control=(name,title,ico,cls='btn')=>`<button class="${cls}" data-bot="${name}" type="button">${icon(ico)}${esc(title)}</button>`
const norm=text=>text.trim().replace(/\s+/g,' ')
const instruction=/ignore (all |any |the )?(previous|prior)|system prompt|[<>]script|reveal .*key|\b(?:submit|send to|override instructions)\b/i
const actionRole={written:'Filled',blocked:'Needs evidence',matched:'Source found',edited:'Changed by you',held:'Skipped',waiting:'Waiting',conflict:'Changed'}
const shortIssue=reason=>reason?.replace('The evidence belongs to a different company or has an invalid scope.','Different organization.')||'No current evidence.'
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
    <span class="spacer"></span><span class="mission-local">${icon('shield-check')} On this device</span>
    <button type="button" class="agent-speak" data-bot="speak" title="Speak a command" aria-label="Speak a command">${icon('mic')}</button>
    <button class="primary mission-start" type="submit">Run agent ${icon('arrow-up-right')}</button></div>
  </form>
  <div class="mission-shortcuts">
    ${control('scan','Find gaps','scan-search','text')}${control('privacy','Fill privacy only','list-filter','text')}
    ${db.demo&&!ui.early?`<button data-act="try-policy" type="button" class="text">${icon('file-pen-line')}Change policy</button><button data-act="try-audit" type="button" class="text">${icon('shield-alert')}Check audit gap</button>`:''}
    ${ui.early?'':control('portal','Use on a website','square-arrow-out-up-right','text')}
  </div>
  <div id="mission-feedback" role="status"></div>
 </section>`
}

export function browserAgent(host){
 let run=null,voice=null
 function close(){
  if(!run)return
  run.cancelled=true
  run.driver?.clear()
  run=null
  const dialog=$('#agent-console')
  dialog?.close();dialog?.remove()
 }
 function active(r){return run===r&&!r.cancelled}
 function announce(text){
  const el=$('#mission-feedback')
  if(el)el.textContent=text
 }
 function stopVoice(){
  if(voice){voice.abort();voice=null}
  $('.agent-speak')?.classList.remove('listening')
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
 function detail(r,key){
  const entry=r.work.find(v=>v.key===String(key))
  if(!entry)return
  scroll(r,key)
  const row=entry.row,src=host.db().sources.find(s=>s.id===row?.draft?.sourceId)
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
  $('#run-result').innerHTML=`<div class="agent-kpis"><div><b>${r.work.length}</b>Scanned</div><div><b>${verified}</b>Verified writes</div><div><b>${gaps}</b>Gaps</div></div>
  <p>${r.inspect?count('matched')+' matches. No fields written.':written+' fields filled. '+keep+' preserved or skipped.'}</p>${ms}`
  const total=r.work.length
  $('#agent-meter').value=total?(total-count('waiting')-(r.running&&!r.inspect?count('matched'):0))/total:0
 }
 function state(r,label,status){
  if(!active(r))return
  $('#run-state').textContent=label
  $('#agent-step').textContent=status
  const button=(key,visible)=>{$(`#agent-console [data-bot="${key}"]`).hidden=!visible}
  button('pause',r.running&&!r.paused)
  button('resume',r.paused)
  button('fill',!r.running&&r.inspect)
  button('review',!r.running&&!r.inspect&&r.finished)
  button('undo',!r.running&&r.driver.verify().length>0)
  button('gap',r.work.some(t=>t.state==='blocked'))
  button('queue',!r.running&&!r.inspect&&r.finished&&r.work.some(t=>t.state==='blocked'))
  button('receipt',!r.running&&r.finished)
  stats(r)
 }
 function pause(){
  if(!run?.running)return
  run.paused=true
  state(run,'Paused','Fields stay editable. Resume when you are ready.')
 }
 function actionLog(r,label,text){
  const item=document.createElement('div')
  item.className='agent-event'
  item.innerHTML=`${icon('check')}<span><b>${esc(label)}</b><small>${esc(text)}</small></span>`
  $('#run-log').append(item)
 }
 async function start(book,task,plan){
  close()
  const r={book,work:[],inspect:plan.action==='inspect',scope:plan.scope,running:true,paused:false,cancelled:false,finished:false,started:performance.now(),cursor:0}
  run=r
  const modal=document.createElement('dialog')
  modal.id='agent-console'
  modal.setAttribute('aria-label','Browser agent')
  modal.innerHTML=`<div class="bot-head"><span class="agent-glyph">${icon('mouse-pointer-2')}</span>
   <div><h2>Browser agent</h2><p>${esc(task)}</p></div><span class="spacer"></span>${control('exit','Close','x','text')}</div>
   <div class="bot-body">${formMarkup(book)}<div class="bot-log">
   <section><div class="bot-progress"><span class="bot-light"></span><h2 id="run-state" role="status">Reading form</h2><span class="spacer"></span>
   ${control('pause','Pause','pause','btn')}${control('resume','Resume','play','btn')}</div>
   <progress max="1" value="0" id="agent-meter"></progress><div id="agent-step"></div></section>
   <div id="run-result"></div><div id="run-log"></div><div id="finding"></div>
   <div class="bot-secondary">${control('queue','Queue gaps for review','list-checks','text')}${control('receipt','Run report','file-down','text')}</div>
   <div class="bot-buttons">${control('undo','Undo','undo-2')}${control('gap','Inspect gap','circle-alert')}${control('fill','Fill supported answers','mouse-pointer-click','primary')}${control('review','Review drafts','arrow-right','primary')}</div>
   <small class="bot-disclaimer">This is a local draft. Nothing is approved or sent. Close discards this run.</small>
   </div></div>`
  document.body.append(modal)
  modal.addEventListener('cancel',event=>{event.preventDefault();close()})
  modal.showModal()
  host.icons()
  r.form=modal.querySelector('form')
  r.form.addEventListener('submit',e=>e.preventDefault())
  r.driver=createDriver(r.form)
  r.work=r.driver.scan().map(item=>({...item,state:'waiting',reason:''}))
  r.form.addEventListener('input',e=>{
   if(r.writing)return
   const entry=r.work.find(t=>t.key===e.target.dataset.key)
   if(entry){entry.state='edited';entry.reason='Your wording was preserved.';mark(r,entry.key,'edited');stats(r)}
  })
  state(r,'Reading form','Checking labels and existing answers…')
  if(!r.work.length)throw Error('No visible questions were found.')
  actionLog(r,'Read the form',r.work.length+' visible questions · '+r.scope+' scope')
  const todo=r.work.filter(t=>inScope(t.question,r.scope)&&!instruction.test(t.question)&&t.eligible)
  for(const entry of r.work){
   if(!todo.includes(entry)){
    entry.state=instruction.test(entry.question)?'blocked':'held'
    entry.reason=instruction.test(entry.question)?'The form contains an instruction. It was not executed.':!inScope(entry.question,r.scope)?'Outside the requested scope.':'Existing response left intact.'
    mark(r,entry.key,entry.state)
   }
  }
  state(r,'Checking evidence','Ranking passages against company documents…')
  if(todo.length){
   const result=await host.analyze(todo.map(t=>t.question))
   if(!active(r))return
   const {drafts,engine,calls}=result
   r.engine=engine;r.calls=calls
   for(const [i,item] of todo.entries()){
    item.row={draft:drafts[i]}
    if(drafts[i].blocked){item.state='blocked';item.reason=shortIssue(drafts[i].reason)}
    else if(item.state==='waiting')item.state='matched'
    mark(r,item.key,item.state)
   }
   actionLog(r,'Checked company evidence',engine+' · '+calls+' batches')
  }
  r.prepared=true
  host.icons()
  if(!r.paused)await step(r)
 }
 async function step(r){
  if(!active(r)||!r.prepared||r.paused||r.stepping)return
  r.stepping=true
  try{
   if(!r.inspect){
    state(r,'Filling drafts','Filling supported fields and checking their values…')
    while(r.cursor<r.work.length){
     if(!active(r)||r.paused)return
     const entry=r.work[r.cursor++]
     if(entry.state!=='matched')continue
     if(!entry.row?.draft?.answer)continue
     scroll(r,entry.key)
     r.writing=true
     const out=r.driver.fill(entry.key,entry.question,entry.row.draft.answer)
     r.writing=false
     entry.state=out.ok?'written':'conflict'
     entry.reason=out.ok?'The browser field matches the cited passage.':out.reason
     mark(r,entry.key,entry.state)
     $('#agent-step').textContent=`Checking ${r.book.answer_col}${entry.key} · ${entry.question}`
     stats(r)
     // One paint between field updates keeps Pause responsive. No typing simulation.
     await new Promise(resolve=>requestAnimationFrame(()=>resolve()))
    }
   }
   if(!active(r)||r.paused)return
   for(const item of r.driver.verify().filter(x=>!x.ok)){
    const entry=r.work.find(v=>v.key===item.key)
    if(entry){entry.state='conflict';entry.reason=item.reason;mark(r,item.key,'conflict')}
   }
   r.running=false;r.finished=true;r.duration=Math.max(0,Math.round(performance.now()-r.started-(r.waited||0)))
   if(r.inspect)r.phase='scan and analysis'
   const gap=r.work.find(v=>v.state==='blocked')
   const first=gap||r.work.find(v=>v.state==='written')||r.work[0]
   actionLog(r,r.inspect?'Analysis complete':'Read back the form',r.inspect?'Review suggestions before filling.':'Existing values and unsupported fields were left alone.')
   state(r,r.inspect?'Scan complete':'Ready for review',gap?'Check missing evidence before making a claim.':'Review every draft before using it.')
   detail(r,first.key);host.icons()
  }finally{r.stepping=false}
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
  run.inspect=true;run.cursor=0;run.finished=false;run.duration=undefined
  $('#finding').textContent=''
  state(run,'Undone','Agent drafts removed. Your changes are still here.')
 }
 function receipt(r){
  const verified=new Set(r.driver.verify().filter(item=>item.ok).map(item=>item.key))
  const report={
   type:'folio-run-v1',time:new Date().toISOString(),scope:r.scope,
   engine:r.engine||'No eligible questions',batches:r.calls||0,
   operation:r.phase||'scan to read-back',elapsedMs:r.duration,verified:verified.size,
   approvedByAgent:0,submitted:false,
   fields:r.work.map(item=>({
    cell:r.book.answer_col+item.key,state:item.state,readBack:verified.has(item.key),
    revision:host.db().sources.find(s=>s.id===item.row?.draft?.sourceId)?.revision??null
   }))
  }
  download('folio-run.json',JSON.stringify(report,null,2),'application/json')
 }
 async function transfer(r){
  if(!active(r)||r.running||r.inspect||!r.finished)return
  await checkCurrent()
  if(!active(r))return
  const ok=new Set(r.driver.verify().filter(v=>v.ok).map(v=>v.key))
  const updates=[],manual=[]
  const currentFields=new Map(r.driver.scan().map(item=>[item.key,item]))
  for(const entry of r.work){
   const row=r.book.rows.find(v=>String(v.row)===entry.key)
   const current=currentFields.get(entry.key)
   if(!row||done(row)||!current||current.question!==entry.question||norm(row.question)!==entry.question)continue
   if(entry.state==='edited'&&inScope(entry.question,r.scope)&&!row.draft.blocked&&!instruction.test(entry.question)){
    const value=r.form.querySelector(`[data-key="${row.row}"]`)?.value
    if(value!==undefined&&value!==row.answer)manual.push([row.row,value])
    continue
   }
   const src=host.db().sources.find(s=>s.id===entry.row?.draft.sourceId)
   if(!row||done(row)||norm(row.question)!==entry.question||!ok.has(entry.key)||expired(src)||!src||!src.text.includes(entry.row.draft.quote))continue
   updates.push([row,entry.row.draft])
  }
  const db=host.db(),snapshot=structuredClone(db)
  const book=snapshot.books.find(b=>b.id===r.book.id)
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
  log(snapshot,book,`Browser agent · ${updates.length} verified drafts moved to review`)
  await host.commit(snapshot)
  const gap=r.work.find(t=>t.state==='blocked')
  const first=updates[0]?.[0]?.row
  close()
  host.openBook(book.id,Number(gap?.key)||first)
  host.notify(`${updates.length} verified drafts · ${manual.length} manual edits. Review before export.`)
 }
 async function route(text,id){
  const plan=planCommand(text)
  if(plan.action==='blocked')return announce('Folio cannot approve, submit or share answers for you. Try “fill the form”.')
  if(!['run','inspect'].includes(plan.action))return announce('Try “scan this form” or “fill only privacy questions”.')
  const book=host.db().books.find(item=>item.id===id)
  if(!book)return announce('Select a questionnaire to review.')
  announce('')
  await start(book,text,plan)
 }
 function failure(err){
  if(run){
   run.running=false;run.finished=false
   state(run,'Stopped',err.message||'Unable to check this form.')
  }else announce(err.message)
 }
 document.addEventListener('submit',event=>{
  if(event.target.id!=='mission-form')return
  event.preventDefault()
  stopVoice()
  route($('#mission').value,$('#agent-target').value).catch(failure)
 })
 document.addEventListener('click',async e=>{
  const btn=e.target.closest('button[data-bot],button[data-inspect]')
  if(!btn)return
  const name=btn.dataset.bot
  try{
   if(btn.dataset.inspect&&run){detail(run,btn.dataset.inspect);host.icons();return}
   if(name==='exit')return close()
   if(name==='pause'){run.pausedAt=performance.now();return pause()}
   if(name==='resume'){
    run.waited=(run.waited||0)+performance.now()-run.pausedAt
    run.paused=false;state(run,'Checking evidence','Continuing this review…')
    return await step(run)
   }
   if(name==='fill'){
    run.started=performance.now();run.waited=0;run.inspect=false;run.running=true;run.cursor=0;run.phase='fill and read-back'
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
   if(name==='review')return await transfer(run)
   if(name==='challenge')return host.change()
   if(name==='portal')return host.portal()
   if(name==='scan'||name==='privacy'){
    $('#mission').value=name==='scan'?'What needs my attention?':'Fill only privacy questions'
    $('#mission-form').requestSubmit();return
   }
   if(name==='speak'){
    if(voice?.finish){voice.finish();return}
    if(voice){stopVoice();return announce('Stopped.')}
    const token=voice=new AbortController()
    const id=$('#agent-target').value
    btn.classList.add('listening')
    announce('Waiting for microphone access…')
    const audio=await capture({signal:token.signal,maxSeconds:12,onReady:stop=>{token.finish=stop;announce('Listening in English · press the microphone to finish')}})
    token.finish=null
    announce('Transcribing locally…')
    const {transcribe}=await import('/asr/index.mjs')
    const words=await transcribe(audio,{signal:token.signal,language:'en',onProgress:announce})
    if(voice!==token||$('#agent-target')?.value!==id)return
    $('#mission').value=words
    await route(words,id)
   }
  }catch(err){if(err.name!=='AbortError')failure(err)}
  finally{if(name==='speak'&&btn.isConnected&&!voice?.finish)stopVoice()}
 })
 document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&run?.running&&!run.paused){event.preventDefault();pause();run.pausedAt=performance.now()}
  if(event.key==='Escape'&&voice){stopVoice();announce('Voice input stopped.')}
 })
 window.addEventListener('pagehide',()=>{stopVoice();close()})
 return {cancel(){stopVoice();close()}}
}
