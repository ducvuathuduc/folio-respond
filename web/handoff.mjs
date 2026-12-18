import {done, edit, expired, log} from './state.mjs'
import {checkCurrent, download} from './store.mjs'
import {esc, icon} from './ui.mjs'

const maxBytes=512*1024
const maxRows=50
const answerLimit=32767
const commentLimit=4000
const textEncoder=new TextEncoder()
const invalid=()=>Error('Invalid Folio review handoff file. Choose an original version 1 JSON file.')
const text=(value,max)=>typeof value==='string'&&value.length<=max
const required=(value,max)=>text(value,max)&&!!value.trim()
const keys=(value,expected)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===expected.length&&expected.every(key=>Object.hasOwn(value,key))
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)

export function readHandoff(input){
 if(typeof input!=='string')throw invalid()
 if(input.length>maxBytes||textEncoder.encode(input).length>maxBytes)throw Error('Choose a review handoff file of 512 KiB or smaller.')
 let value
 try{value=JSON.parse(input)}catch{throw invalid()}
 const request=value?.type==='folio-review-request'
 const response=value?.type==='folio-review-response'
 const expected=request?['type','v','id','book','reviewer','rows']:['type','v','id','rows']
 if((!request&&!response)||!keys(value,expected)||value.v!==1||!uuid(value.id)||!Array.isArray(value.rows)||value.rows.length<1||value.rows.length>maxRows)throw invalid()
 if(request&&(!required(value.book,500)||!required(value.reviewer,80)))throw invalid()
 const ids=new Set()
 for(const item of value.rows){
  const rowFields=request?['row','question','wording']:['row','comment','wording']
  if(!keys(item,rowFields)||!Number.isSafeInteger(item.row)||item.row<1||ids.has(item.row)||!text(item.wording,answerLimit))throw invalid()
  if(request?!required(item.question,answerLimit):!text(item.comment,commentLimit)||(!item.wording.trim()&&!item.comment.trim()))throw invalid()
  ids.add(item.row)
 }
 return value
}

function serialize(file){
 const json=JSON.stringify(file)
 readHandoff(json)
 return json
}

async function fingerprint(db,book,row){
 const source=db.sources.find(item=>item.id===row.draft?.sourceId)
 const bound=[book.id,book.title,book.customer,book.sheet,book.answer_col,row.row,row.question,row.answer,row.owner,row.status,row.reviewed,row.revision,row.draft,source?.id,source?.revision,expired(source)]
 const hash=await crypto.subtle.digest('SHA-256',textEncoder.encode(JSON.stringify(bound)))
 return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('')
}

export async function issueRequest(db,book,reviewer,rows){
 if(!rows.length||rows.length>maxRows)throw Error('Select 1–50 assigned rows per request.')
 if(!db.books.includes(book)||rows.some(row=>!book.rows.includes(row)||row.owner!==reviewer||done(row)))throw Error('The assignment changed. Create a new request from the task list.')
 const request={type:'folio-review-request',v:1,id:crypto.randomUUID(),book:book.title,reviewer,rows:rows.map(row=>({row:row.row,question:row.question,wording:row.answer||''}))}
 serialize(request)
 const fingerprints=await Promise.all(rows.map(async row=>[row.row,await fingerprint(db,book,row)]))
 return {request,record:{bookId:book.id,reviewer,rows:Object.fromEntries(fingerprints),applied:[]}}
}

export function makeResponse(request,rows){
 if(!rows.length||rows.every(item=>!item.comment.trim()&&!item.wording.trim()))throw Error('Write a suggestion or comment for at least one question.')
 if(rows.some(item=>!request.rows.some(row=>row.row===item.row)))throw Error('A response row is outside the request.')
 const response={type:'folio-review-response',v:1,id:request.id,rows}
 serialize(response)
 return response
}

export async function reviewResponse(db,response){
 const record=db.reviewHandoffs?.[response.id]
 if(!record)throw Error('This request was not created in this workspace.')
 const book=db.books.find(item=>item.id===record.bookId)
 if(!book)throw Error('The questionnaire for this request is no longer in this workspace.')
 if(response.rows.some(proposal=>!Object.hasOwn(record.rows,proposal.row)))throw Error('A response row is outside the original request.')
 const rows=await Promise.all(response.rows.map(async proposal=>{
  const row=book.rows.find(item=>item.row===proposal.row)
  let status='changed'
  if(record.applied.includes(proposal.row))status='applied'
  else if(row&&await fingerprint(db,book,row)===record.rows[proposal.row])status='ready'
  return {row,proposal,status}
 }))
 return {record,book,rows}
}

const draftAllowed=({row,proposal})=>!!proposal.wording.trim()&&!row.draft?.blocked&&!done(row)

export async function applyResponse(db,response,choices,save){
 const {record,book,rows}=await reviewResponse(db,response)
 const selected=rows.filter(item=>choices[item.proposal.row])
 if(!selected.length)throw Error('Choose at least one suggestion to apply.')
 for(const item of selected){
  if(item.status==='changed')throw Error(`Row ${item.proposal.row} changed. Create a new request for current wording.`)
  if(item.status==='applied')throw Error(`Row ${item.proposal.row} was already applied.`)
  if(choices[item.proposal.row]!=='comment'&&(choices[item.proposal.row]!=='draft'||!draftAllowed(item)))throw Error('This row can only accept an internal comment.')
 }
 const original={memory:db.memory,events:db.events.slice(),updated:book.updated,completed:book.completed,applied:record.applied.slice()}
 const originals=selected.map(({row})=>({...row}))
 try{
  for(const {row,proposal} of selected){
   const asDraft=choices[row.row]==='draft'
   if(asDraft){
    edit(db,book,row,proposal.wording.trim())
    row.reused=false
    row.generated=false
   }
   const notes=[proposal.comment.trim(),!asDraft&&proposal.wording.trim()?`Suggested wording\n${proposal.wording.trim()}`:''].filter(Boolean)
   if(notes.length)row.comments=[...(row.comments||[]),{time:new Date().toISOString(),text:`Review response for ${record.reviewer}\n${notes.join('\n\n')}`}]
   record.applied.push(row.row)
   log(db,book,asDraft?'Applied a reviewer draft for approval':'Added a review response as an internal comment',row)
  }
  await save()
 }catch(error){
  Object.assign(db,{memory:original.memory,events:original.events})
  for(const property of ['updated','completed']){
   if(original[property]===undefined)delete book[property];else book[property]=original[property]
  }
  record.applied=original.applied
  selected.forEach(({row},i)=>{
   for(const key of Object.keys(row))if(!Object.hasOwn(originals[i],key))delete row[key]
   Object.assign(row,originals[i])
  })
  throw error
 }
 return selected.length
}

const groups=db=>db.books.flatMap(book=>[...new Set(book.rows.filter(row=>row.owner&&!done(row)).map(row=>row.owner))].map(reviewer=>({book,reviewer})))
const button=(action,label,glyph,enabled=true)=>`<button type="button" class="btn" data-handoff="${action}" ${enabled?'':'disabled'}>${icon(glyph)} ${label}</button>`
const card=(row,body)=>`<div class="handoff-card"><strong>Row ${row.row} · ${esc(row.question)}</strong>${body}</div>`
const wording=value=>`<div><small>Proposed wording</small><p class="handoff-wording">${value?esc(value):'No wording yet'}</p></div>`
const saveFile=(file,kind)=>download(`Folio-review-${kind}-${file.id.slice(0,8)}.json`,serialize(file),'application/json')

export function handoffButtons(db){
 const canCreate=groups(db).length>0
 return `<section class="handoff-bar" aria-label="Review handoff">
 <div><strong>Review handoff</strong><p>${canCreate?'Exchange a review request or response as a file.':'Assign an open question to create a review request.'}</p></div>
 <div class="handoff-actions">${button('request','Create review request','file-up',canCreate)}${button('import','Import review file','file-down')}</div>
 </section>`
}

function once(handler){
 let busy=false
 return async fields=>{
  if(busy)return
  busy=true
  try{await handler(fields)}finally{busy=false}
 }
}

function requestDialog(ctx){
 const assignments=groups(ctx.db)
 if(!assignments.length)throw Error('Assign an open question to a reviewer first.')
 ctx.form('Create review request',`<label>Questionnaire and reviewer<select name="assignment" required>
 <option value="">Choose an assignment</option>${assignments.map(({book,reviewer},i)=>`<option value="${i}">${esc(book.title)} · ${esc(reviewer)}</option>`).join('')}</select></label>`, 'Preview request',fields=>{
  const {book,reviewer}=assignments[Number(fields.assignment)]||{}
  if(!book||!fields.assignment)throw Error('Choose an assignment.')
  const rows=book.rows.filter(row=>row.owner===reviewer&&!done(row))
  const preview=rows.map(row=>({...row,answer:row.answer||''}))
  ctx.form('Preview review request',`<p><b>${esc(book.title)}</b> · Assigned to ${esc(reviewer)}</p>
   <p class="handoff-warning">The selected questions and wording may contain sensitive information. The JSON file is readable by anyone who gets it. Share it only with the intended reviewer over a trusted channel.</p>
   <p>Select up to 50 rows. Source documents, evidence fields and internal comments stay in this workspace. Check whether the proposed wording itself quotes sensitive material.</p>
   ${preview.map(row=>card(row,`${wording(row.answer)}<label class="handoff-choice"><input type="checkbox" name="row-${row.row}"> Include row ${row.row}</label>`)).join('')}`, 'Download request',once(async values=>{
    const selected=rows.filter(row=>values[`row-${row.row}`]==='on')
    const selectedPreview=preview.filter(row=>values[`row-${row.row}`]==='on')
    if(selected.some((row,i)=>(row.answer||'')!==selectedPreview[i].answer||row.question!==selectedPreview[i].question))throw Error('The wording changed. Open a new preview before downloading.')
    await checkCurrent()
    const {request,record}=await issueRequest(ctx.db,book,reviewer,selected)
    const registry=ctx.db.reviewHandoffs??={}
    registry[request.id]=record
    try{await ctx.save()}catch(error){delete registry[request.id];throw error}
    saveFile(request,'request')
    ctx.close()
    ctx.notify('Review request downloaded. Share it with the intended reviewer.')
   }))
 })
}

function responseDialog(ctx,request){
 ctx.form('Respond to review request',`<p><b>${esc(request.book)}</b> · Assigned to ${esc(request.reviewer)}</p>
 <p class="handoff-warning">Your comments and suggested wording will be in a readable JSON file. Share it with the request sender over a trusted channel.</p>
 ${request.rows.map(row=>card(row,`${wording(row.wording)}
  <label>Suggested wording<textarea name="wording-${row.row}" rows="3" maxlength="${answerLimit}"></textarea></label>
  <label>Comment<textarea name="comment-${row.row}" rows="2" maxlength="${commentLimit}"></textarea></label>`)).join('')}`,'Download response',fields=>{
   const rows=request.rows.map(({row})=>({row,wording:fields[`wording-${row}`].trim(),comment:fields[`comment-${row}`].trim()})).filter(item=>item.wording||item.comment)
   saveFile(makeResponse(request,rows),'response')
   ctx.close()
   ctx.notify('Review response downloaded. Return it to the request sender.')
  })
}

async function reviewDialog(ctx,response){
 const {record,book,rows}=await reviewResponse(ctx.db,response)
 ctx.form('Review returned suggestions',`<p><b>${esc(book.title)}</b> · Assigned to ${esc(record.reviewer)}</p>
 <p class="handoff-warning">The file cannot verify the sender’s identity. Confirm who sent it before applying suggestions.</p>
 <p>Choose what to apply for each row. Applying a draft leaves it pending approval.</p>
 ${rows.map(item=>{
  const {row,proposal,status}=item
  const detail=proposal.wording?`<small>Suggested wording</small><p class="handoff-wording">${esc(proposal.wording)}</p>`:''
  const comment=proposal.comment?`<small>Reviewer comment</small><p class="handoff-wording">${esc(proposal.comment)}</p>`:''
  const action=status==='ready'?`<label>Action for row ${proposal.row}<select name="row-${proposal.row}">
   <option value="">Skip</option><option value="comment">Save as internal comment</option>${draftAllowed(item)?'<option value="draft">Use wording as a pending draft</option>':''}</select></label>`:
   `<strong>${status==='applied'?'Already applied':'Row or evidence changed. Create a new request for this row.'}</strong>`
  return card(row||{row:proposal.row,question:'Row no longer available'},detail+comment+action)
 }).join('')}`,rows.some(row=>row.status==='ready')?'Apply selected suggestions':'',once(async fields=>{
  const choices=Object.fromEntries(rows.map(({proposal})=>[proposal.row,fields[`row-${proposal.row}`]]))
  await checkCurrent()
  const count=await applyResponse(ctx.db,response,choices,ctx.save)
  ctx.close()
  ctx.render()
  ctx.notify(`${count} ${count===1?'suggestion':'suggestions'} applied for internal review.`)
 }))
}

export async function handoffAction(name,el,ctx){
 if(name==='request')return requestDialog(ctx)
 if(name==='import')ctx.form('Import review file','<label>Review request or response<input type="file" name="file" accept=".json,application/json" required></label><p>The file is read in this browser. Opening it leaves the workspace unchanged.</p>', 'Open review file',once(async ({file})=>{
  if(!file?.size)throw Error('Choose a Folio review request or response JSON file.')
  if(file.size>maxBytes)throw Error('Choose a review handoff file of 512 KiB or smaller.')
  const handoff=readHandoff(await file.text())
  if(handoff.type==='folio-review-request')responseDialog(ctx,handoff)
  else await reviewDialog(ctx,handoff)
 }))
}
