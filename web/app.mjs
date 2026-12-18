import {api,openStorage,store,download,encode,bookFile,checkCurrent} from './store.mjs'
import {log,decide,revise,expire,ready,done,edit,recall,initialAnswer} from './state.mjs'
import {esc,icon,btn,tiny,field,side,home,docs,knowledge,settings,history,help,pages,stamp} from './ui.mjs'
import {review,visible,drawer} from './review.mjs'
import {extras,action} from './extras.mjs'
import {tasks} from './ui.mjs'
import {createVoice} from './voice.mjs'
import {binding,canUse} from './voice-policy.mjs'
import {documents,docFields,docValues,docAction,withDocHistory,sameDocument} from './docmanager.mjs'
import {library,libraryAction} from './library.mjs'
import {handoffButtons,handoffAction} from './handoff.mjs'
import {uploadChoices,intakeAction,copyAnswers} from './intake.mjs'
import {releasable,extensionPacket,attachments} from './disclosure.mjs'
import {browserAgent,launcher} from './agent.mjs'
import {status as cloudStatus,cloudEnabled} from './gateway-client.mjs'

const $=s=>document.querySelector(s)
const app=$('#app'),modal=$('#modal'),toast=$('#toast')
const uuid=()=>crypto.randomUUID()
const fresh=()=>({page:'home',tab:'active',q:'',kbq:'',selected:new Set(),filter:'all',drawer:true})
let u=fresh(),db,b,toastTimer,delay,submit,activeFile,locked=false
let firstRun
const ctx=()=>({db,ui:u,save,render,openBook,notify,escape:esc,icon,form,close,persist,log,sourceDialog,updateSource,validateLibrary,metadata,createBook,busy})
const agent=browserAgent({
 db:()=>db, icons,openBook,notify,
 analyze:async questions=>{
  if(firstRun)await firstRun
  await checkCurrent()
  const sources=db.sources.map(({id,title,text,scope,entity,expires,revision})=>({id,title,text,scope,entity,expires,revision}))
  return api('draft',{questions,sources,company:db.company})
 },
 async commit(snapshot){
  await store(snapshot)
  db=snapshot
 },
 change:()=>act('try-policy'),
 portal:()=>form('Work on a buyer website',`<p>The browser demo only edits a local copy. For an actual portal, first review your responses and use <b>Knowledge Base → Portal extension</b> to export eligible answers.</p>
 <p>Install <a target="_blank" rel="noopener noreferrer" href="https://github.com/ducvuathuduc/folio-respond/tree/main/extension">Folio for Portals</a>, import the file and open the buyer’s page. Scan its labels, review each match, then confirm before filling. A buyer website may save edits automatically.</p>
 <p>For public static forms, the <a target="_blank" rel="noopener noreferrer" href="https://github.com/ducvuathuduc/folio-respond/tree/main/automation">Playwright runner</a> can stage answers offline. You decide what to submit.</p>`,'Open knowledge base',()=>navigate('knowledge'))
})
const voice=createVoice({
 icons,
 get(){
  const row=current()
  return {book:b,row,src:db?.sources.find(s=>s.id===row?.draft.sourceId),rows:b?visible(b,u):[]}
 },
 quick(){openBook($('[data-voice="quick"]').dataset.id)},
 focus(id,evidence){
  u.active=id;u.drawer=evidence||innerWidth>900;u.kbq=''
  render()
  $(`[data-review="${id}"]`)?.scrollIntoView({block:'start'})
 },
 async apply(suggestion){
  await checkCurrent()
  const row=current()
  const source=db.sources.find(s=>s.id===row?.draft.sourceId)
  if(!row||binding(b,row,source)!==suggestion.token||expire(db))throw Error('Evidence changed. Please check the row again.')
  if(suggestion.kind==='note'){
   row.notes=[row.notes,suggestion.text].filter(Boolean).join('\n')
   log(db,b,'Added an internal note from voice review',row)
  }else if(suggestion.kind==='edit'&&canUse(row,suggestion.text)){
   edit(db,b,row,suggestion.text)
   log(db,b,'Applied a voice draft for review',row)
  }else throw Error('Review the current evidence again.')
  await persist()
 }
})
function notify(message){
 clearTimeout(toastTimer);toast.textContent=message;toast.classList.add('show')
 toastTimer=setTimeout(()=>toast.classList.remove('show'),4300)
}
async function save(){clearTimeout(delay);delay=null;await store(db)}
function debounce(){clearTimeout(delay);delay=setTimeout(()=>save().catch(e=>notify(e.message)),250)}
window.addEventListener('folio-weights',e=>{
 if(locked)$('#busy span').textContent=e.detail
 if($('#welcome-status'))$('#welcome-status').textContent=e.detail
 if($('#agent-step')&&$('#run-state')?.textContent==='Checking evidence')$('#agent-step').textContent=e.detail
})
function icons(){window.lucide.createIcons({attrs:{'stroke-width':1.8}})}
function close(){if(modal.open)modal.close()}
function form(title,body,label,handler){
 voice.invalidate()
 close()
 modal.innerHTML=`<form><header><h2>${esc(title)}</h2>${tiny('close','Close dialog','x')}</header><div class="dialogbody">${body}</div>
 <div role="alert" id="problem"></div>${label?`<footer>${btn('close','Cancel')}<button type="submit" class="primary">${esc(label)}</button></footer>`:''}</form>`
 submit=handler
 modal.showModal();icons()
}
function report(e){
 if(e.message?.includes('another tab')){
  form('Workspace out of date','<p>'+esc(e.message)+'</p>','Reload',()=>location.reload())
  return
 }
 if(modal.open)$('#problem').textContent=e.message
 else notify(e.message)
}
async function busy(label,fn){
 if(locked)return
 locked=true;$('#busy span').textContent=label
 if($('#welcome-status'))$('#welcome-status').textContent=label
 else $('#busy').hidden=false
 try{return await fn()}finally{$('#busy').hidden=true;locked=false}
}
modal.addEventListener('submit',async e=>{
 e.preventDefault()
 if(locked||!submit)return
 try{await submit(Object.fromEntries(new FormData(e.target)))}catch(err){report(err)}
})
function navigate(page){
 agent.cancel()
 voice.end()
 close();b=null;u={...fresh(),page};render(false)
}
function openBook(id,row){
 agent.cancel()
 voice.end()
 b=db.books.find(v=>v.id===id)
 if(!b)return navigate('home')
 close();u={...fresh(),page:'review',drawer:innerWidth>900,active:b.rows[0].row};render(false)
 if(row&&b.rows.some(r=>r.row===Number(row)))focusRow(Number(row))
}
async function modelStatus(){
 const line=$('[data-model-status]')
 if(!line)return
 const value=await cloudStatus().catch(()=>null)
 if(!line.isConnected)return
 if(!cloudEnabled()){line.textContent='Cloud models are off in agent settings. Everything runs on this device.';return}
 if(!value){line.textContent='Cloud allowance unavailable here. On-device models stay available.';return}
 const g=value.tiers?.groq,w=value.tiers?.['workers-ai']
 line.textContent=`Today: Groq ${g?.available?(g.remaining??'?')+' requests left':'unavailable'} · Workers AI ${w?.available?(w.neuronsLeft??'?')+' Neurons left':'unavailable'} · on-device always on.`
}
function render(preserve=true){
 const pos=preserve?$('.review-scroll')?.scrollTop||$('.content')?.scrollTop:0
 if(b&&voice.isOpen()){
  const rows=visible(b,u)
  if(!rows.length)voice.end()
  else if(!rows.some(row=>row.row===u.active)){u.active=rows[0].row;u.kbq=''}
 }
 let content
 switch(u.page){
  case 'home':content=launcher(db,u)+home(db,u);break
  case 'documents':content=documents(db,u);break
  case 'knowledge':content=library(db,u);break
  case 'tasks':content=tasks(db,u)+handoffButtons(db,u);break
  case 'settings':content=settings(db);break
  case 'help':content=help();break
  case 'activity':case 'uploads':content=history(db,u);break
  case 'review':content=review(db,b,u);break
  default:content=extras(u.page,ctx())
 }
 const title=pages[u.page]?.[0]||b.title
 document.title=title+' · Folio'
 app.className=(u.page==='review'&&!u.expand||u.collapsed?'compact ':'')+(u.expand?'expanded':'')
 app.innerHTML=side(db,u.page)+`<main id="main">${b?content:`<header class="top">${tiny('toggle','Show navigation','menu')}<b>${esc(title)}</b>${db.engine?.includes('fallback')?'<span class="red">Lexical fallback · check model installation</span>':''}</header><div class="content">${content}</div>`}</main>`
 icons()
 app.dataset.state=db.books.length?'ready':'empty'
 if(u.page==='settings')modelStatus()
 const el=$('.review-scroll')||$('.content')
 if(el)el.scrollTop=pos||0
 voice.sync()
}
async function runDraft(book,rows,sources=db.sources,initial=false,target=db){
 if(!rows.length)return
 const evidence=sources.map(({id,title,scope,text,entity,revision,expires})=>({id,title,scope,text,entity,revision,expires}))
 const res=await api('draft',{questions:rows.map(r=>r.question),sources:evidence,company:target.company})
 target.engine=res.engine;book.engine=res.engine;book.calls=(book.calls||0)+res.calls
 rows.forEach((r,i)=>{
   r.draft=res.drafts[i]
   const memory=recall(target,r,book.segment)
   r.reused=!!memory
   if(initial)r.original=r.answer
   r.answer=initialAnswer(initial?r.answer:'',r.draft,memory)
   r.status=r.previous?'stale':'pending'
   r.generated=false
 })
 log(target,book,`${res.engine} · ${rows.length} questions · ${res.calls} inference batches`)
}
async function createBook(fields,target=db){
 const book={id:uuid(),owner:'',segment:'',submitter:'Local user',...fields}
 book.rows=await api('rows',bookFile(book))
 if(!book.rows.length)throw Error('No question rows found. Check the selected columns.')
 await runDraft(book,book.rows,target.sources,true,target)
 target.books.unshift(book)
 log(target,book,'Imported '+book.filename)
 return book
}
function workspace(company,demo=false){
 return {company,demo,sources:[],books:[],memory:[],events:[]}
}
async function demo(early=false){
 const samples=await Promise.all([0,1,2].map(x=>api('sample?variant='+x)))
 db=workspace(samples[0].company,true);db.sources=samples[0].sources
 db.books=await Promise.all(samples.map(async s=>{
  const book={id:uuid(),title:s.title,customer:s.customer,data:s.data,filename:s.title+'.xlsx',sheet:'Security',question_col:'B',answer_col:'C',start_row:2,demo:true,owner:'Alex Morgan',submitter:'Sam Lee',segment:'Platform'}
  book.rows=await api('rows',bookFile(book))
  return book
 }))
 if(early){
  app.innerHTML=`<section class="first-run"><div class="welcome-brand"><img src="/mark.svg" width="28" height="28" alt="">Folio Respond</div>${launcher(db,{tab:'active',q:'',early:true})}<div class="warm-footer"><span>3 sample files · 16 questions</span><span id="welcome-status">Preparing local evidence…</span></div></section>`
  icons()
 }
 for(const book of db.books){
   await runDraft(book,book.rows,db.sources,true)
   log(db,book,'Imported '+book.filename)
 }
 await save()
}
const metadata=(v={})=>`<div class="twocol">${field('Questionnaire name','title',v.title,'required maxlength=100')+field('Customer','customer',v.customer,'required maxlength=100')+field('Owner','owner',v.owner,'maxlength=80')+field('Segment','segment',v.segment,'maxlength=80')+field('Due date','due',v.due,'type=date')+field('Submitter','submitter',v.submitter,'maxlength=80')}</div>`
function startUpload(){
 if(db.demo)return form('Import into a clean workspace',field('Your company','company','','required maxlength=100')+'<p>To avoid using fictional evidence, this replaces the sample workspace and its local edits. You can restore samples later from Settings.</p>','Start workspace',async f=>{
  if(!f.company.trim())throw Error('Enter your company name.')
  db=workspace(f.company.trim());await save();navigate('home');startUpload()
 })
 form('New questionnaire',`${uploadChoices()}<label class="upload">${icon('file-spreadsheet')}Select an Excel workbook<input id="xlsx" type="file" accept=".xlsx" required></label><p>One worksheet per review. Up to 200 questions and 5 MB per workbook.</p>
 ${db.demo?'<p class="warning">Sample workspace · Use Settings to start a separate company before working with private files.</p>':''}`,'Preview workbook',async()=>{
  const file=$('#xlsx').files[0]
  if(!/\.xlsx$/i.test(file.name))throw Error('Choose an .xlsx workbook.')
  await busy('Reading workbook…',async()=>{
   const data=await encode(file)
   const sheets=await api('inspect',{data})
   activeFile={data,sheets,filename:file.name}
   mapping()
  })
 })
}
function sheetPreview(s){
 return `<div class="threecol">${field('Question column','question_col',s.question_col,'pattern="[A-Za-z]{1,3}" required')+field('Answer column','answer_col',s.answer_col,'pattern="[A-Za-z]{1,3}" required')+field('First question row','start_row',s.start_row,'type=number min=1 required')}</div><div class="preview"><table>${s.preview.map((row,i)=>`<tr><th>${i+1}</th>${row.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`
}
function mapping(){
 const {data,sheets,filename}=activeFile
 form('Map questionnaire',metadata({title:filename.replace(/\.xlsx$/i,''),submitter:'Local user'})+`<label>Worksheet<select id="sheet" name="sheet">${sheets.map(s=>`<option>${esc(s.name)}</option>`).join('')}</select></label>${sheets.length>1?btn('multi-setup','Review multiple worksheets','sheets'):''}<div id="map">${sheetPreview(sheets[0])}</div>`,'Run autofill',async f=>{
  await busy('Reviewing evidence locally…',async()=>{
   const book=await createBook({...f,start_row:Number(f.start_row),data,filename})
   activeFile=null;await save();openBook(book.id)
  })
 })
 $('#sheet').onchange=e=>$('#map').innerHTML=sheetPreview(sheets[e.target.selectedIndex])
}
async function updateSource(source,remove=false){
 await busy('Checking linked answers…',async()=>{
  const original=db
  db=structuredClone(original)
  let count
  try{
   const next=remove?source:withDocHistory(db.sources.find(s=>s.id===source.id),source,db)
   count=revise(db,next,remove)
   Object.assign(db.events[0],{documentId:source.id,documentRevision:remove?undefined:db.sources.find(s=>s.id===source.id)?.revision})
   validateLibrary()
   for(const book of db.books){
    const rows=book.rows.filter(r=>r.status==='stale'&&!r.draft.quote)
    if(rows.length)await runDraft(book,rows)
   }
   await save()
  }catch(error){db=original;throw error}
  if(b)b=db.books.find(book=>book.id===b.id)
  close();render()
  notify(`${count} response${count===1?'':'s'} reopened for review`)
 })
}
function validateLibrary(){
 if(db.sources.reduce((n,s)=>n+s.text.length,0)>200000)throw Error('Evidence must contain at most 200,000 characters in total.')
 if(db.sources.reduce((n,s)=>n+s.text.split(/\r?\n+|(?<=[.!?])\s+(?=[A-Z0-9#*-])/).length,0)>1500)throw Error('Evidence must contain at most 1,500 passages in total.')
}
function sourceDialog(s){
 const old=s||{entity:db.company}
 form(s?'Edit document':'Add document',`<div class="twocol">${field('Document title','title',old.title,'required maxlength=180')}
 ${field('Valid through','expires',old.expires,'type=date')}
 <label>Document scope<select name="scope"><option value="company">Company</option><option value="provider" ${old.scope==='provider'?'selected':''}>Service provider</option></select></label>
 ${field('Entity named in document','entity',old.entity,'required maxlength=180')}</div>
 <label>Import text from PDF, TXT or Markdown<input type="file" id="evidence" accept=".txt,.md,.pdf"></label>
 <label>Source text<textarea name="text" rows="7" required maxlength="200000">${esc(old.text)}</textarea></label>
 ${docFields(old)}
 ${s?`<p>Version ${s.revision} · Changes reopen linked responses in all questionnaires.</p>${btn('delete-source','Remove document','trash-2','text red')}`:''}`,'Save document',async f=>{
   if(!f.text.trim()||!f.title.trim())throw Error('A title and source text are required.')
   const {docFolder,docTags,docNdaRequired,docAllowAttachment,docReminderDays,...base}=f
   const next={...base,...docValues(f),id:s?.id||uuid()}
   if(s&&sameDocument(s,next))return close()
   if(!s&&db.sources.length>=100)throw Error('This workspace supports 100 documents.')
   await updateSource(next)
 })
 if(s)$('#modal [data-act="delete-source"]').onclick=()=>form('Remove document?',`<p>Remove ${esc(s.title)} and reopen linked responses?</p>`,'Remove',()=>updateSource(s,true))
 $('#evidence').onchange=async e=>{
  try{
   const file=e.target.files[0]
   if(!file)return
   if(file.size>5242880)throw Error('Choose a file under 5 MB.')
   const t=await busy('Reading evidence…',async()=>/\.pdf$/i.test(file.name)?(await api('pdf',{data:await encode(file)})).text:await file.text())
   if(t.length>200000)throw Error('Choose an excerpt under 200,000 characters.')
   $('#modal textarea').value=t
   $('#modal [name=title]').value=file.name
  }catch(err){report(err)}
 }
}
function complete(){
 if(expire(db)){save();render()}
 const count=b.rows.filter(r=>!done(r)).length
 if(!ready(db,b))return form('Review required',`<p>Review all responses before you download. ${count} still need attention.</p>`,'Show remaining',()=>{u.filter='pending';u.q='';u.assignee='';close();render(false)})
 const grouped=b.groupId?db.books.filter(item=>item.groupId===b.groupId):[]
 const other=grouped.find(item=>!ready(db,item))
 form('Complete questionnaire',`<div class="successcheck">${icon('circle-check')}</div><h3>Questionnaire files</h3><div class="sheet pad">${icon('file-spreadsheet')} ${esc(b.filename)}</div><p>${b.rows.length} reviewed · ${b.rows.filter(r=>r.status==='gap').length} recorded gaps. Nothing will be sent to the buyer.</p>
 ${attachments(db,b).length?`<div><p>${attachments(db,b).map(s=>esc(s.title)+' · v'+s.revision).join('<br>')}</p>${btn('attachments','Download evidence text','download')}</div>`:''}
 ${b.rows.some(r=>r.attachments?.some(a=>!attachments(db,b).some(s=>s.id===a.id&&s.revision===a.revision)))?'<p class="warning">Some attachments changed, expired or became restricted. They are excluded from this download. Review links before sharing.</p>':''}
 ${b.groupId?`<p>${grouped.filter(item=>ready(db,item)).length} of ${b.groupSize} worksheets reviewed.</p><div class="actions">${other?`<button type="button" class="primary" data-open="${other.id}">Review ${esc(other.sheet)}</button>`:btn('multi-export','Download all reviewed sheets','download','primary')}</div>`:''}
 <div class="actions">${b.completed?btn('copy-answers','Copy answers','copy'):btn('finish','Mark as complete')}${b.groupId?'':btn('export',b.completed?'Download again':'Download and mark as complete','download','primary')}</div>`)
}
async function finish(file){
 await checkCurrent()
 if(!ready(db,b))throw Error('Resolve remaining questions first.')
 if(file){
  const blob=await api('export',{...bookFile(b),reviews:b.rows.map(({row,status,answer})=>({row,status,answer}))},true)
  download(b.title+' - Reviewed.xlsx',blob)
 }
 b.completed=true;log(db,b,file?'Downloaded reviewed workbook':'Marked complete')
 await save();close();render();notify('Questionnaire completed')
}
function current(){return b?.rows.find(r=>r.row===u.active)}
function selected(){return b.rows.filter(r=>u.selected.has(r.row))}
function checkRow(r){
 if(done(r))throw Error('Reopen the response before changing its evidence.')
}
function focusRow(id,scroll=true){
 u.active=id;u.kbq='';u.drawer=true
 render()
 if(scroll)document.querySelector(`[data-review="${id}"]`)?.scrollIntoView({block:'nearest'})
}
async function persist(message){
 await save();close();render();if(message)notify(message)
}
function rowForm(title,body,ok,fn){
 form(title,body,ok,async f=>{await fn(f);await persist()})
}
async function act(name,el){
 const r=current()
 switch(name){
 case 'close':return close()
 case 'toggle':if(b||innerWidth<=900)u.expand=!u.expand;else u.collapsed=!u.collapsed;return render()
 case 'new':return startUpload()
 case 'hide-guide':db.hideGuide=true;return persist('Restore the samples in Settings to bring the guide back.')
 case 'try-audit':{
  const book=db.books.find(item=>item.demo&&item.rows.some(row=>/soc\s*2/i.test(row.question)))
  if(!book)throw Error('Restore the samples in Settings to inspect this example.')
  const item=book.rows.find(row=>/soc\s*2/i.test(row.question))
  const y=book.id
  openBook(y,item.row)
  $('.drawer')?.scrollTo(0,0)
  return
 }
 case 'try-policy':{
  const source=db.sources.find(s=>s.id==='sample-2')
  if(!db.demo||!source||!/(\d+) days?\b/i.test(source.text))return notify('Open Documents to edit your own retention wording.')
  const original=source.text.match(/(\d+) days?\b/i)[1]
  const links=db.books.flatMap(book=>book.rows.filter(row=>row.draft.sourceId===source.id)
   .map(row=>({id:book.id,row:row.row,title:book.title,cell:book.sheet+'!'+book.answer_col+row.row})))
  return form('Change the retention policy',`<p>${esc(source.text)}</p>
   ${field('New retention period in days','days',original==='14'?'45':'14','type=number min=1 max=3650 step=1 required')}
   <p>Saving this fictional policy will reopen its linked responses. You decide which answers to approve.</p>`,'Save and check impact',async f=>{
    const days=Number(f.days)
    if(!Number.isInteger(days)||days===Number(original)||days<1||days>3650)throw Error('Enter a different number from 1 to 3650.')
    const text=source.text.replace(/\d+ days?\b/i,days+(days===1?' day':' days'))
    const started=performance.now()
    await updateSource({...source,text})
    const affected=links.filter(link=>db.books.find(book=>book.id===link.id)?.rows.some(row=>row.row===link.row&&row.status==='stale'))
    const elapsed=Math.max(1,Math.round(performance.now()-started))
    form('Review the affected answers',`<div class="warning"><strong>${esc(original)} days → ${days} ${days===1?'day':'days'}</strong><p>${esc(text)}</p></div>
     <p>${affected.length} of ${db.books.reduce((n,item)=>n+item.rows.length,0)} answers directly cited the previous policy. Recheck each one before exporting.</p>
     <small data-impact-ms="${elapsed}">Evidence refresh · ${elapsed.toLocaleString('en-US')} ms on this device · human review excluded</small>
     <div class="impact">${affected.map(a=>`<button type="button" data-jump="${esc(a.id)}" data-row="${a.row}"><b>${esc(a.title)}</b>${esc(a.cell)} ${icon('arrow-up-right')}</button>`).join('')}</div>`)
   })
 }
 case 'multi-setup':{
  const editor=$('#modal form')
  if(!editor.reportValidity())return
  const {multiSetup}=await import('./multisheet.mjs')
  return multiSetup(activeFile,Object.fromEntries(new FormData(editor)),ctx())
 }
 case 'multi-export':return busy('Combining reviewed sheets…',async()=>{
  const {combined}=await import('./multisheet.mjs')
  await checkCurrent()
  const blob=await combined(db,b)
  await checkCurrent()
  const original=db
  db=structuredClone(original)
  try{
   for(const item of db.books.filter(v=>v.groupId===b.groupId)){
    item.completed=true
    log(db,item,'Completed multi-sheet review')
   }
   await save()
  }catch(error){db=original;throw error}
  b=db.books.find(item=>item.id===b.id)
  download((b.groupTitle||b.title)+' - Reviewed.xlsx',blob)
  close();render();notify('All linked sheets exported')
 })
 case 'source':return sourceDialog()
 case 'extension':{
  const pack=extensionPacket(db)
  return form('Folio for Portals',`<p>Use this reference file with the <a href="https://github.com/ducvuathuduc/folio-respond/tree/main/extension" target="_blank" rel="noopener noreferrer">browser extension</a>. All ${pack.answers.length} listed answers will be readable to anyone with the file. Review them for customer details first.</p>
   <div class="share-preview">${pack.answers.map(a=>`<p><strong>${esc(a.question)}</strong><br>${esc(a.answer)}<br><small>${esc(a.sourceTitle)} · v${a.revision}</small></p>`).join('')||'No eligible answers. Approve a response backed by a current, shareable source first.'}</div>
   <small>Expired, superseded, internal and NDA-restricted documents are excluded. No form is submitted.</small>`,pack.answers.length?'Download approved answers':'',async()=>{
    await checkCurrent()
    const latest=extensionPacket(db)
    if(JSON.stringify(pack)!==JSON.stringify(latest))throw Error('The library has changed. Review it again.')
    download('Folio-approved.json',JSON.stringify(pack,null,2),'application/json')
    close()
   })
 }
 case 'attach':{
  const choices=db.sources.filter(s=>releasable(s,true))
  const links=r.attachments||[]
  return rowForm('Attach supporting evidence',`<p>Choose which source text can accompany this response for ${esc(b.customer)}. Only selected revisions can appear in the separate evidence download.</p>
   <div class="share-preview">${choices.map(s=>`<label class="pick"><input type="checkbox" name="attachment" value="${esc(s.id)}" ${links.some(a=>a.id===s.id&&a.revision===s.revision)?'checked':''}><span>${esc(s.title)} · v${s.revision}${s.ndaRequired?' · NDA required':''}<small>${esc(s.entity)}</small></span></label>`).join('')||'No shareable documents.'}</div>
   ${choices.some(s=>s.ndaRequired)?'<label class="pick"><input type="checkbox" name="nda"> I verified the NDA for this recipient and these documents.</label>':''}`,'Save attachments',f=>{
    const ids=new FormData($('#modal form')).getAll('attachment')
    const selected=choices.filter(s=>ids.includes(s.id))
    if(!selected.every(s=>releasable(s,f.nda==='on')))throw Error('Confirm NDA coverage before attaching restricted documents.')
    if(selected.some(s=>s.ndaRequired))b.ndaConfirmed=true
    r.attachments=selected.map(s=>({id:s.id,revision:s.revision}))
    log(db,b,'Updated attachments · '+selected.length,r)
   })
 }
 case 'attachments':{
  await checkCurrent()
  const docs=attachments(db,b)
  if(!ready(db,b)||!docs.length)throw Error('Check evidence and complete review before downloading attachments.')
  const content=docs.map(s=>s.title+' · v'+s.revision+'\n'+s.text).join('\n\n')
  return download(b.title+' - Evidence.txt',content)
 }
 case 'reset':case 'blank':
  return form('Replace workspace?',(name==='blank'?field('Company name','company','','required maxlength=100'):'')+'<p>All current files, sources, comments and decisions in this browser will be replaced. This cannot be undone.</p>','Replace workspace',async f=>{
   if(name==='blank'&&!f.company.trim())throw Error('Enter your company name.')
   await busy('Preparing workspace…',async()=>{
    if(name==='blank'){db=workspace(f.company.trim());await save()}else await demo()
    navigate('home')
   })
  })
 case 'pair':return rowForm('Add a reference',field('Question','question','','required')+field('Answer','answer','','required maxlength=1200')+field('Source name','title','','required'),'Save approved reference',async f=>{
   if(db.sources.length>=100)throw Error('Document limit reached.')
   const id=uuid()
   db.sources.unshift({id,title:f.title,text:f.answer,entity:db.company,scope:'company',expires:'',revision:1})
   try{validateLibrary()}catch(error){db.sources.shift();throw error}
   db.memory.unshift({q:f.question.trim().toLowerCase().replace(/\s+/g,' '),...f,quote:f.answer,sourceId:id,revision:1,segment:'',date:new Date().toISOString()})
   log(db,null,'Added reference · '+f.title)
  })
 case 'backup':return download('Folio-review-history.json',JSON.stringify({events:db.events,books:db.books.map(({title,rows,sheet,answer_col,engine,calls})=>({title,rows,sheet,answer_col,engine,calls}))},null,2),'application/json')
 case 'metadata':return rowForm('Edit questionnaire',metadata(b),'Save',f=>{
  if(b.customer!==f.customer){b.ndaConfirmed=false;for(const row of b.rows)row.attachments=[]}
  Object.assign(b,f);log(db,b,'Edited questionnaire details')
 })
 case 'find':u.find=!u.find;u.q='';render();return $('#search')?.focus()
 case 'filter':return rowForm('Filter questions',`<label>Status<select name="filter">${Object.entries({all:'All questions',pending:'Needs approval',approved:'Approved',blocked:'Unanswered',gap:'Gaps',stale:'Evidence changed'}).map(([k,t])=>`<option value="${k}" ${u.filter===k?'selected':''}>${t}</option>`).join('')}</select></label>
 <label>Assignee<select name="assignee"><option value="">Anyone</option>${[...new Set(b.rows.map(v=>v.owner).filter(Boolean))].map(o=>`<option ${o===u.assignee?'selected':''}>${esc(o)}</option>`).join('')}</select></label>`,'Apply',f=>{Object.assign(u,f);u.selected.clear()})
 case 'clear-filters':u.filter='all';u.q='';u.assignee='';return render(false)
 case 'close-drawer':u.drawer=false;return render()
 case 'suggestions':return focusRow(r.row,false)
 case 'original':return download(b.filename,Uint8Array.from(atob(b.data),c=>c.charCodeAt(0)),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
 case 'complete':return complete()
 case 'copy-answers':{
  await checkCurrent()
  if(!ready(db,b))throw Error('Review the current evidence first.')
  const count=await copyAnswers(b)
  close();return notify(`Copied ${count} answers`)
 }
 case 'export':case 'finish':return busy('Preparing reviewed workbook…',()=>finish(name==='export'))
 case 'approve':decide(db,b,r,'approved',r.answer);u.selected.delete(r.row);return persist('Response approved')
 case 'gap':return form('Record missing evidence?',`<p>This row will say “Not verified. Further evidence is required.” It will stay out of future approved answers.</p>${btn('confirm-gap','Record gap','check','primary')}`)
 case 'confirm-gap':decide(db,b,r,'gap','');return persist('Gap recorded')
 case 'undo':edit(db,b,r,'');r.answer=r.draft.answer;return persist()
 case 'clear':edit(db,b,r,'');return persist()
 case 'assign':case 'bulk-assign':
  return rowForm('Assign for follow-up',field('Owner','owner',name==='assign'?r.owner:'','maxlength=80')+'<p>Tracked in this workspace only. No notification will be sent.</p>','Save assignment',f=>{
   for(const item of name==='assign'?[r]:selected()){item.owner=f.owner;log(db,b,f.owner?'Assigned to '+f.owner:'Removed assignment',item)}
   u.selected.clear()
  })
 case 'comment':return rowForm('Comments',`${(r.comments||[]).map(c=>`<p>${esc(c.text)}<small>${stamp(c.time)}</small></p>`).join('')}<label>Internal comment<textarea name="comment" required rows="4"></textarea></label>`,'Add comment',f=>{(r.comments??=[]).push({time:new Date().toISOString(),text:f.comment});log(db,b,'Comment added',r)})
 case 'more':return form('Question history',db.events.filter(e=>e.book===b.id&&e.row===r.row).map(e=>`<p>${esc(e.text)} · ${stamp(e.time)}</p>`).join('')||'<p>No changes yet.</p>')
 case 'select-all':u.selected=new Set(el.checked?visible(b,u).map(v=>v.row):[]);return render()
 case 'bulk-approve':{
  const valid=selected().filter(v=>!done(v)&&!v.draft.blocked&&v.answer.trim()&&!v.previous)
  for(const item of valid)decide(db,b,item,'approved',item.answer)
  u.selected.clear();return persist(`${valid.length} approved. Gaps and changes require individual review.`)
 }
 case 'up':case 'down':{
  const items=visible(b,u),i=items.indexOf(r)
  if(items.length)focusRow(items[(i+(name==='up'?-1:1)+items.length)%items.length].row)
  return
 }
 case 'rerun':case 'autofill':{
  const items=name==='rerun'?[r]:b.rows.filter(v=>!done(v))
  if(name==='rerun')checkRow(r)
  return busy('Checking current evidence…',async()=>{
   await runDraft(b,items);await persist(`${items.length} drafts refreshed`)
  })
 }
 case 'generate':{
  checkRow(r)
  if(r.draft.blocked)throw Error('Add evidence to generate an answer.')
  return busy('Generating locally…',async()=>{
   const result=await api('generate',{question:r.question,quote:r.draft.quote})
   form('Review generated answer',`<p>${esc(result.engine)}</p><h3>Evidence</h3><p>${esc(r.draft.quote)}</p><h3>Draft</h3><p>${esc(result.text)}</p>`,'Use draft',async()=>{
    edit(db,b,r,result.text);r.generated=true;log(db,b,'Generated with '+result.engine,r);await persist()
   })
  })
 }
 }
}
document.addEventListener('click',async e=>{
 const el=e.target.closest('button,[data-act],a[data-nav]')
 if(!el||locked||el.dataset.voice)return
 const d=el.dataset
 try{
  const article=el.closest('[data-review]')
  if(article)u.active=+article.dataset.review
  if(voice.isOpen()&&d.act)voice.invalidate()
  if(d.x)return await action(d.x,el,ctx())
  if(d.library)return await libraryAction(d.library,el,ctx())
  if(d.handoff)return await handoffAction(d.handoff,el,ctx())
  if(d.doc)return await docAction(d.doc,el,ctx())
  if(d.intake)return await intakeAction(d.intake,el,ctx())
  if(d.nav)return navigate(d.nav)
  if(d.task){openBook(d.id);u.active=Number(d.task);render(false);$(`[data-review="${u.active}"]`)?.scrollIntoView({block:'center'});return}
  if(d.tab){u.tab=d.tab;u.q='';return render(false)}
  if(d.open)return openBook(d.open)
  if(d.jump)return openBook(d.jump,Number(d.row))
  if(d.editSource)return sourceDialog(db.sources.find(s=>s.id===d.editSource))
  if(d.forget!==undefined){
   const m=db.memory[+d.forget]
   return rowForm('Remove approved answer?',`<p>${esc(m.question)}</p><p>The underlying document stays in Documents.</p>`,'Remove',()=>{db.memory.splice(+d.forget,1);log(db,null,'Removed saved answer')})
  }
  if(d.use){
   const r=current();checkRow(r)
   return await busy('Checking source…',async()=>{
    const src=db.sources.find(s=>s.id===d.use)
    const test={...r}
    await runDraft(b,[test],[src])
    if(test.draft.blocked)throw Error(test.draft.reason)
    Object.assign(r,test);await persist('Evidence updated')
   })
  }
  if(d.act)await act(d.act,el)
 }catch(err){report(err)}
})
document.addEventListener('input',e=>{
 const el=e.target
 if(el.id==='search'||el.id==='kbsearch'){
  const field=el.id==='search'?'q':'kbq'
  u[field]=el.value
  const pos=el.selectionStart;render(false)
  const next=$('#'+el.id);next?.focus();if(next&&pos!==null)next.setSelectionRange(pos,pos)
 }else if(el.hasAttribute('data-select')){
  const id=+el.dataset.select
  if(el.checked)u.selected.add(id);else u.selected.delete(id)
  render()
 }else if(el.closest('[data-review]')){
  const r=b.rows.find(r=>r.row===+el.closest('[data-review]').dataset.review)
  if(el.hasAttribute('data-answer')){
    const prev=done(r);edit(db,b,r,el.value);r.reused=false
    if(prev){const pos=el.selectionStart;render();const next=$(`[data-review="${r.row}"] [data-answer]`);next.focus();next.setSelectionRange(pos,pos)}
  }else if(el.hasAttribute('data-notes'))r.notes=el.value
  voice.sync()
  debounce()
 }
})
document.addEventListener('focusin',e=>{
 const article=e.target.closest('[data-review]')
 if(!b||!article||+article.dataset.review===u.active)return
 u.active=+article.dataset.review;u.kbq=''
 voice.sync()
 if($('.drawer')){$('.drawer').outerHTML=drawer(db,b,current(),u);icons()}
})
window.addEventListener('pagehide',()=>{if(db&&delay)save().catch(report)})
document.addEventListener('keydown',e=>{
 if(!b||locked||e.defaultPrevented||!e.altKey||e.ctrlKey||e.metaKey||document.querySelector('dialog[open]'))return
 const name={ArrowDown:'down',ArrowUp:'up',KeyF:'find',KeyV:'voice',KeyA:'assign',KeyC:'comment'}[e.code]
 if(!name)return
 e.preventDefault()
 if(name==='voice')return $('[data-voice=open]')?.click()
 act(name).catch(report)
})
matchMedia('(max-width:900px)').addEventListener('change',event=>{
 if(b&&voice.isOpen()){u.drawer=!event.matches;render()}
})
async function start(){
 try{
  db=await openStorage()
  if(!db){
   firstRun=busy('Preparing sample questionnaires…',()=>demo(true))
   try{await firstRun}finally{firstRun=null}
  }
  if(expire(db))await save()
  const entry=$('#mission')?.value,focus=document.activeElement?.id==='mission',target=$('#agent-target')?.value
  render()
  if(entry!==undefined&&$('#mission')){
    $('#mission').value=entry
    $('#agent-target').value=target
    if(focus)$('#mission').focus()
  }
 }catch(e){app.dataset.state='error';app.innerHTML=`<div class="empty">${icon('circle-alert')}<h2>Could not open Folio</h2><p>${esc(e.message)}</p><a class="btn" href="/">Reload</a></div>`;icons();console.error(e)}
}
start()
