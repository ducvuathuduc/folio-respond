import {esc,icon,btn,field,search,stamp} from './ui.mjs'
import {api,download,encode} from './store.mjs'

const limit=200
const normalize=value=>String(value??'').trim().replace(/\s+/g,' ').toLowerCase()
const questionKey=q=>normalize(q).replace(/[?.!]+$/,'').trim()
const statusText={current:'Current',expiring:'Expires within 30 days',expired:'Expired',missing:'Missing source',changed:'Source changed'}
const stale=status=>['expired','missing','changed'].includes(status)
const today=()=>new Date().toISOString().slice(0,10)
const blank=html=>'<div class="sheet empty">'+html+'</div>'

export function evidenceStatus(item,source,date=today()){
 if(!source)return 'missing'
 if(source.expires&&source.expires<date)return 'expired'
 if(item&&(item.revision!==source.revision||!item.quote||!source.text?.includes(item.quote)))return 'changed'
 const cutoff=new Date(Date.parse(date)+30*86400000).toISOString().slice(0,10)
 return source.expires&&source.expires<=cutoff?'expiring':'current'
}

function groupBy(items,key){
 const groups=new Map()
 for(const item of items){
  const name=key(item)
  if(!groups.has(name))groups.set(name,[])
  groups.get(name).push(item)
 }
 return groups
}

export function findings(items){
 const result=[]
 for(const group of groupBy(items,m=>questionKey(m.question)).values()){
  const scopes=groupBy(group,m=>normalize(m.segment))
  for(const matches of scopes.values()){
   const answers=groupBy(matches,m=>normalize(m.answer))
   if(answers.size>1)result.push({kind:'Conflict',items:matches})
   for(const same of answers.values())if(same.length>1)result.push({kind:'Duplicate',items:same})
  }
  if(scopes.size>1&&new Set(group.map(m=>normalize(m.answer))).size>1)result.push({kind:'Different segments',items:group})
 }
 return result
}

export function parseCsv(csv){
 const rows=[]
 let row=[],cell='',quoted=false,endQuote=false
 function endCell(){
  row.push(cell);cell='';endQuote=false
 }
 function endRow(){
  endCell()
  if(row.some(v=>v.trim()))rows.push(row)
  if(rows.length>limit+1)throw Error('Import up to 200 responses at a time.')
  row=[]
 }
 csv=csv.replace(/^\uFEFF/,'')
 if(csv.includes('\0'))throw Error('Choose a UTF-8 CSV file.')
 for(let i=0;i<csv.length;i++){
  const c=csv[i]
  if(quoted){
   if(c!=='"')cell+=c
   else if(csv[i+1]==='"'){cell+='"';i++}
   else{quoted=false;endQuote=true}
  }else if(c===',')endCell()
  else if(c==='\r'||c==='\n'){
   if(c==='\r'&&csv[i+1]==='\n')i++
   endRow()
  }else if(endQuote||(c==='"'&&cell.length))throw Error('Check quoted fields in the CSV.')
  else if(c==='"')quoted=true
  else cell+=c
 }
 if(quoted)throw Error('Check quoted fields in the CSV.')
 endRow()
 const headings=(rows.shift()||[]).map(normalize)
 const q=headings.indexOf('question'),a=headings.indexOf('answer'),s=headings.indexOf('segment')
 if(q<0||a<0||headings.lastIndexOf('question')!==q||headings.lastIndexOf('answer')!==a||
    (s>=0&&headings.lastIndexOf('segment')!==s))throw Error('Include unique question and answer headers and an optional segment header.')
 return rows.map((r,i)=>{
  if(r.length!==headings.length)throw Error('CSV record '+(i+2)+' does not match its header.')
  return {row:i+2,question:r[q],answer:r[a],segment:r[s]||''}
 })
}

function csvCell(value){
 let text=String(value??'')
 if(/^(?:[\s\u0000-\u001f\u200b-\u200f\ufeff]*[=+\-@＝＋－＠]|[\t\r\n])/u.test(text))text="'"+text
 return '"'+text.replaceAll('"','""')+'"'
}

export function exportCsv(items,sources){
 const titles=new Map(sources.map(s=>[s.id,s.title]))
 const rows=items.map(m=>[m.question,m.answer,m.segment,titles.get(m.sourceId),m.revision,m.date])
 return [['Question','Answer','Segment','Source','Revision','Approved'],...rows]
  .map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'
}

const contactPattern=/(?:[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}\b|\b\d{3}-\d{2}-\d{4}\b)/i
function segments(db){
 const grouped=new Map()
 for(const value of [...db.books.map(b=>b.segment),...db.memory.map(m=>m.segment)]){
  if(normalize(value)&&!grouped.has(normalize(value)))grouped.set(normalize(value),value.trim())
 }
 return grouped
}

export function planImport(db,rows){
 const scopeNames=segments(db)
 const seen=new Map()
 const mapKey=m=>JSON.stringify([questionKey(m.question),normalize(m.segment)])
 for(const item of db.memory){
  const key=mapKey(item)
  const answers=seen.get(key)||new Set()
  answers.add(normalize(item.answer));seen.set(key,answers)
 }
 return rows.map((raw,i)=>{
  const question=raw.question.trim(),answer=raw.answer.trim()
  const input=String(raw.segment??'').trim()
  const segment=scopeNames.get(normalize(input))||input
  if(segment)scopeNames.set(normalize(segment),segment)
  const row='Record '+(raw.row??i+1)
  if(!questionKey(question)||!answer)throw Error(row+' needs a question and answer.')
  if(question.length>1600||answer.length>1200||segment.length>80)throw Error(row+' exceeds the question, answer, or segment length limit.')
  if([question,answer,segment].some(v=>contactPattern.test(v)))throw Error(row+' contains a possible contact or personal identifier. Edit or deselect it.')
  const entry={q:normalize(question),question,answer,segment}
  const key=mapKey(entry),value=normalize(answer),existing=seen.get(key)
  if(existing)throw Error(row+(existing.has(value)?' duplicates':' conflicts with')+' another answer in this segment. Edit or deselect it.')
  seen.set(key,new Set([value]))
  return entry
 })
}

const topics=[
 ['Data protection',/encryp|crypto|key management|\baes\b|\btls\b/i],
 ['Access control',/authenticat|access|password|privilege|\bsso\b|\bmfa\b/i],
 ['Privacy and retention',/retention|delet|privacy|pii|gdpr|personal data/i],
 ['Incident response',/incident|breach|notification|escalat/i],
 ['Continuity and recovery',/backup|recover|restor|continuity|disaster|availability/i],
 ['Assurance and compliance',/\bsoc\b|\biso\b|assurance|compliance|audit|certif/i],
 ['Vendor management',/vendor|supplier|subprocessor|third.party|service provider/i],
 ['Vulnerability management',/vulnerab|penetration|patch|scans/i],
 ['Infrastructure',/hosting|cloud|network|architect|infrastructure/i]
]
const topic=m=>(topics.find(([,regex])=>regex.test(m.question))||topics.find(([,regex])=>regex.test(m.answer)))?.[0]||'Other'
const libBtn=(name,label,i='',attrs='')=>`<button type="button" class="btn" data-library="${name}" ${attrs}>${i?icon(i):''}${label}</button>`
const statusPill=status=>`<span class="library-status" data-evidence-state="${status}">${esc(statusText[status])}</span>`
const option=(value,label,selected)=>`<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(label)}</option>`
const statusMatches=(filter,status)=>!filter||(filter==='stale'?stale(status):filter===status)
const sourceTerms=source=>[source?.title,source?.entity,source?.scope,source?.text]
const searchMatches=(q,parts)=>normalize(q).split(' ').every(word=>normalize(parts.join(' ')).includes(word))

function visible(db,ui){
 const f=ui.libraryFilters||{}
 const sources=new Map(db.sources.map(s=>[s.id,s]))
 const records=db.memory.map((item,index)=>{
  const source=sources.get(item.sourceId)
  return {item,index,source,status:evidenceStatus(item,source),topic:topic(item)}
 })
 return {
  all:records,
  records:records.filter(({item,source,status,topic:label})=>
   (!f.segment||(normalize(item.segment)||'!general')===f.segment)&&(!f.topic||label===f.topic)&&
   (!f.document||item.sourceId===f.document)&&statusMatches(f.status,status)&&
   searchMatches(ui.q,[item.question,item.answer,item.segment,label,...sourceTerms(source)])),
  sources:db.sources.filter(s=>(!f.document||s.id===f.document)&&statusMatches(f.status,evidenceStatus(null,s))&&searchMatches(ui.q,sourceTerms(s)))
 }
}

function reference({item:m,source,index,status,topic:label}){
 return `<article class="kbrow library-row" data-library-reference><div><strong>${esc(m.question)}</strong><p>${esc(m.answer)}</p>
 <div class="library-meta"><span>${esc(label)}</span><span>${esc(m.segment||'General')}</span>${statusPill(status)}</div>
 <small>${source?`<button type="button" class="library-link" data-library="source" data-document="${esc(source.id)}">${esc(source.title)}</button>`:'Source unavailable'} · v${esc(m.revision)} · ${stamp(m.date)}</small></div>
 ${libBtn('remove','Remove','trash-2',`data-reference="${index}"`)}</article>`
}
const list=items=>`<div class="sheet library-results">${items.map(reference).join('')}</div>`

export function library(db,ui){
 const active=ui.libraryTab||'answers'
 const {all,records,sources}=visible(db,ui)
 const filters=Object.values(ui.libraryFilters||{}).filter(Boolean).length
 const counts={answers:all.length,evidence:db.sources.length}
 const tabs=[['answers','Saved Q&A'],['topics','Topics'],['issues','Duplicates and conflicts'],['evidence','Evidence']]
 const problems=active==='issues'?findings(all.map(r=>r.item)):[]
 const recordLookup=new Map(records.map(r=>[r.item,r]))
 let body
 if(active==='topics'){
  body=[...groupBy(records,r=>r.topic)].sort(([a],[b])=>a.localeCompare(b)).map(([label,items])=>
   `<details class="library-topic" open><summary>${esc(label)} <small>${items.length}</small></summary>${list(items)}</details>`).join('')
   ||blank('No matching references to group.')
 }else if(active==='issues'){
  body=problems.filter(p=>p.items.some(item=>recordLookup.has(item))).map(({kind,items})=>
   `<details class="library-topic" open><summary>${esc(kind)} · ${esc(items[0].question)}</summary>${list(items.map(item=>all.find(r=>r.item===item)))}</details>`).join('')
   ||blank('No duplicate or conflicting questions match these filters.')
 }else if(active==='evidence'){
  body=sources.length?`<div class="sheet library-results">${sources.map(s=>`<button type="button" class="docrow library-document" data-library="source" data-document="${esc(s.id)}">
    <span class="fileicon">${icon('file-text')}</span><span><strong>${esc(s.title)}</strong><small>${esc(s.entity)} · v${esc(s.revision)}${s.expires?' · Valid through '+esc(s.expires):''}</small></span>
    ${statusPill(evidenceStatus(null,s))}${icon('chevron-right')}</button>`).join('')}</div>`:blank('No evidence matches these filters.')
 }else{
  body=records.length?list(records):blank(all.length?'No references match these filters.':'Approve an answer during questionnaire review or add a reference here.')
 }
 return `<section class="library">
 <div class="homebar library-header"><h2>Knowledge library</h2><div class="actions">
 ${btn('extension','Portal extension','puzzle')}${libBtn('export','Export CSV','download')}${libBtn('import','Import responses','upload')}${btn('pair','Add reference','plus','primary')}</div></div>
 <div class="groups library-main"><div class="library-toolbar"><div class="tabs" role="group" aria-label="Library sections">
 ${tabs.map(([key,label])=>`<button type="button" class="${active===key?'on':''}" data-library="tab" data-library-tab="${key}" aria-pressed="${active===key}">${label}${key in counts?` <span class="library-count">${counts[key]}</span>`:''}</button>`).join('')}
 </div><div class="actions">${search('Search knowledge base',ui.q)}${libBtn('filter',filters?`Filters (${filters})`:'Filters','sliders-horizontal')}
 ${filters||ui.q?libBtn('clear','Clear filters'):''}</div></div>
 ${active==='answers'&&all.some(r=>stale(r.status))?'<div class="library-notice">'+libBtn('stale','Remove stale references','trash-2')+'</div>':''}
 ${active==='issues'?'<p class="library-hint">Checks compare questions with the same wording. Different answers across product segments may be intentional.</p>':''}
 ${body}</div></section>`
}
function filterDialog({db,ui,form,close,render}){
 const filters=ui.libraryFilters||{}
 const allSegments=option('','All segments',filters.segment)+option('!general','General',filters.segment)
 const allDocuments=option('','All documents',filters.document)
 const allTopics=option('','All topics',filters.topic)
 const allStatuses=option('','Any evidence status',filters.status)+option('stale','Stale or unavailable',filters.status)
 const topicFields=ui.libraryTab==='evidence'?'':`<label>Segment<select name="segment">${allSegments}
 ${[...segments(db)].map(([value,label])=>option(value,label,filters.segment)) .join('')}</select></label>
 <label>Topic<select name="topic">${allTopics}${[...topics.map(([label])=>label),'Other'].map(label=>option(label,label,filters.topic)).join('')}</select></label>`
 form('Filter knowledge library',`<div class="twocol">${topicFields}
 <label>Evidence document<select name="document">${allDocuments}
 ${db.sources.map(source=>option(source.id,source.title,filters.document)).join('')}</select></label>
 <label>Evidence status<select name="status">${allStatuses}
 ${Object.entries(statusText).map(([value,label])=>option(value,label,filters.status)).join('')}</select></label></div>`,'Apply filters',fields=>{
  ui.libraryFilters={...filters,...fields}
  close();render(false)
 })
}

function currentForm(){
 return document.querySelector('#modal form')
}

function previewWorkbook(sheets,data,ctx){
 if(!sheets.length)throw Error('The workbook has no available worksheets.')
 const preview=s=>`<div class="threecol">
 ${field('Question column','library_question',s.question_col,'pattern="[A-Za-z]{1,3}" required')}
 ${field('Answer column','library_answer',s.answer_col,'pattern="[A-Za-z]{1,3}" required')}
 ${field('First response row','library_start',s.start_row,'type=number min=1 required')}</div>
 <div class="preview"><table aria-label="Workbook preview"><tbody>${s.preview.map((row,i)=>`<tr><th scope="row">${i+1}</th>${row.map(value=>`<td>${esc(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
 ctx.form('Map prior responses',`<label>Worksheet<select name="library_sheet">${sheets.map((s,i)=>option(i,s.name,0)).join('')}</select></label>
 <div id="library-workbook-preview">${preview(sheets[0])}</div>`,'Review responses',fields=>withSubmit(async stillOpen=>{
  const sheet=sheets[Number(fields.library_sheet)]
  const rows=await api('rows',{data,sheet:sheet.name,start_row:Number(fields.library_start),
   question_col:fields.library_question,answer_col:fields.library_answer})
  if(stillOpen())reviewImport(rows,ctx)
 }))
 currentForm().elements.library_sheet.onchange=event=>{
  document.querySelector('#library-workbook-preview').innerHTML=preview(sheets[Number(event.target.value)])
 }
}

async function withSubmit(callback){
 const form=currentForm()
 if(form.dataset.libraryWorking)return
 const submit=form.querySelector('[type="submit"]')
 form.dataset.libraryWorking='true'
 if(submit)submit.disabled=true
 try{await callback(()=>form.isConnected&&form.closest('dialog').open)}finally{
  delete form.dataset.libraryWorking
  if(submit)submit.disabled=false
 }
}

function startImport(ctx){
 if(ctx.db.demo)return ctx.form('Import prior responses','<p>Use Settings to create a clean company workspace before importing your files.</p>')
 ctx.form('Import prior responses',`<label class="upload">${icon('file-spreadsheet')}Select an Excel or CSV file
 <input name="library_file" type="file" accept=".xlsx,.csv,text/csv" required></label>
 <p>Up to 200 responses and 5 MB per file. For CSV, include Question and Answer headers. Segment is optional.</p>`,'Preview file',fields=>withSubmit(async stillOpen=>{
  const file=fields.library_file
  if(!file?.size||file.size>5*1024*1024)throw Error('Choose a non-empty file no larger than 5 MB.')
  if(/\.csv$/i.test(file.name)){
   const contents=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
   if(stillOpen())reviewImport(parseCsv(contents),ctx)
  }else if(/\.xlsx$/i.test(file.name)){
   const data=await encode(file)
   const sheets=await api('inspect',{data})
   if(stillOpen())previewWorkbook(sheets,data,ctx)
  }else throw Error('Choose a regular .xlsx or .csv file.')
 }))
}

function reviewImport(rows,ctx){
 const items=rows.filter(r=>r.answer.trim())
 if(!items.length)throw Error('No answered questions found. Check the selected file or columns.')
 ctx.form('Review imported responses',`<p>${items.length} answered records. Select and review each response you want to reuse. Leave Segment blank for general questionnaires. Use a product name to restrict reuse to that segment.</p>
 <div class="library-import-list">${items.map((r,i)=>`<fieldset class="library-import-record"><legend>Record ${esc(r.row)}</legend>
  <label class="library-check"><input type="checkbox" name="library_select_${i}"> Approve this response for reuse</label>
  <label>Question<textarea name="library_q_${i}" rows="2" maxlength="1600">${esc(r.question)}</textarea></label>
  <label>Answer<textarea name="library_a_${i}" rows="3" maxlength="1200">${esc(r.answer)}</textarea></label>
  ${field('Segment','library_s_'+i,r.segment,'maxlength=80 placeholder="General"')}
  ${[r.question,r.answer,r.segment].some(v=>contactPattern.test(v??''))?'<p class="library-hint">Possible contact or personal identifier. Check this text before approving.</p>':''}
 </fieldset>`).join('')}</div>
 <div class="twocol">${field('Reference document title','library_title','Reviewed prior responses','required maxlength=180')}
 ${field('Valid through','library_expiry','','type=date')}</div>
 <label class="library-check"><input type="checkbox" name="library_confirm" required> I verified the selected responses are accurate for this company, contain no customer-specific or personal information, and may be reused across customers in the stated segments.</label>`,
 'Approve selected responses',fields=>withSubmit(async()=>{
  if(!fields.library_confirm)throw Error('Confirm cross-customer reuse for the selected references.')
  const selected=items.flatMap((r,i)=>fields['library_select_'+i]?[{row:r.row,question:fields['library_q_'+i],
   answer:fields['library_a_'+i],segment:fields['library_s_'+i]}]:[])
  if(!selected.length)throw Error('Select at least one reviewed response to approve.')
  const {db,log,validateLibrary,persist}=ctx
  const title=fields.library_title.trim()
  if(!title||contactPattern.test(title))throw Error('Enter a document title without contact or personal identifiers.')
  if(fields.library_expiry&&fields.library_expiry<today())throw Error('Choose a current or future evidence expiration date.')
  if(db.sources.length>=100)throw Error('Document limit reached.')
  const additions=planImport(db,selected)
  const id=crypto.randomUUID(),date=new Date().toISOString()
  const source={id,title,text:additions.map(item=>item.question+'\n'+item.answer).join('\n\n'),
   entity:db.company,scope:'company',expires:fields.library_expiry,revision:1}
  const previous={sources:db.sources,memory:db.memory,events:db.events}
  db.sources=[source,...db.sources]
  db.memory=[...additions.map(item=>({...item,quote:item.answer,sourceId:id,revision:1,date})),...db.memory]
  db.events=[...db.events]
  try{
   validateLibrary()
   log(db,null,'Imported and approved '+additions.length+' reusable responses')
   await persist('Approved '+additions.length+' references')
  }catch(error){Object.assign(db,previous);throw error}
 }))
}

function confirmRemoval(records,ctx,bulk){
 if(!records.length)return
 const {db,form,log,persist}=ctx
 const title=bulk?'Remove stale references?':'Remove approved answer?'
 const summary=bulk?`<p>Remove ${records.length} approved references with stale or unavailable evidence.</p>`
  :`<p>${esc(records[0].item.question)}</p>`
 form(title,summary+'<p>The underlying evidence stays in Documents.</p>','Remove',()=>withSubmit(async()=>{
  const chosen=new Set(records.map(record=>record.item))
  const previous={memory:db.memory,events:db.events}
  db.memory=db.memory.filter(m=>!chosen.has(m))
  db.events=[...db.events]
  try{
   log(db,null,bulk?'Removed '+records.length+' stale references':'Removed saved answer')
   await persist('Removed '+records.length+(records.length===1?' reference':' references'))
  }catch(error){Object.assign(db,previous);throw error}
 }))
}

export async function libraryAction(name,el,ctx){
 const {db,ui,render,notify,sourceDialog}=ctx
 switch(name){
 case 'tab':
  ui.libraryTab=el.dataset.libraryTab
  if(ui.libraryTab==='evidence'&&ui.libraryFilters){delete ui.libraryFilters.segment;delete ui.libraryFilters.topic}
  return render(false)
 case 'clear':ui.libraryFilters={};ui.q='';return render(false)
 case 'filter':return filterDialog(ctx)
 case 'source':{
  const source=db.sources.find(s=>s.id===el.dataset.document)
  return source?sourceDialog(source):notify('Evidence document is unavailable')
 }
 case 'import':return startImport(ctx)
 case 'export':{
  const items=visible(db,ui).records.filter(r=>!stale(r.status)).map(r=>r.item)
  if(!items.length)return notify('No matching references with current evidence to export')
  return download('Folio-approved-answers.csv','\uFEFF'+exportCsv(items,db.sources),'text/csv;charset=utf-8')
 }
 case 'remove':return confirmRemoval(visible(db,ui).all.filter(r=>r.index===Number(el.dataset.reference)),ctx,false)
 case 'stale':return confirmRemoval(visible(db,ui).all.filter(r=>stale(r.status)),ctx,true)
 }
}
