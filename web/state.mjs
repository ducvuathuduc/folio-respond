
const key = q => q.trim().toLowerCase().replace(/\s+/g,' ')
export const done = r => ['approved','gap'].includes(r.status)
export const initialAnswer = (existing,draft,memory) => existing || (draft.blocked?'':memory||draft.answer)
export const expired = s => !!s?.expires && s.expires < new Date().toISOString().slice(0,10)
const sourceFor = (db,r) => db.sources.find(s=>s.id===r.draft?.sourceId)
export function log(db,book,text,row) {
 const time=new Date().toISOString()
 if(book)book.updated=time
 db.events.unshift({time,text,book:book?.id,title:book?.title,row:row?.row})
 db.events.length=Math.min(500,db.events.length)
}
export function ready(db,b){
 return !!b.rows.length && b.rows.every(r=>done(r) && (r.status==='gap'||(r.answer.trim()&&r.revision===sourceFor(db,r)?.revision&&!expired(sourceFor(db,r)))))
}
function forget(db,b,r){
 db.memory=db.memory.filter(m=>!(m.book===b.id&&m.row===r.row))
 b.completed=false
}
export function edit(db,b,r,value){
 if(r.answer===value)return
 if(done(r))log(db,b,'Edited response · approval removed',r)
 forget(db,b,r)
 r.answer=value
 r.manual=true
 r.status='pending'
}
export function decide(db,b,r,status,value){
 const src=sourceFor(db,r)
 if(status==='approved'){
  if(!value.trim()||r.draft?.blocked||!src||expired(src)||!r.draft.quote||!src.text.includes(r.draft.quote))throw Error('Choose a current supporting source before approval.')
 }else if(status!=='gap')throw Error('Invalid review action')
 forget(db,b,r)
 r.answer=status==='gap'?'Not verified. Further evidence is required.':value.trim()
 r.status=status
 r.revision=src?.revision
 r.reviewed=new Date().toISOString()
 delete r.previous
 if(status==='approved'){
  const q=key(r.question)
  db.memory=db.memory.filter(m=>m.q!==q||m.segment!==(b.segment||''))
  db.memory.unshift({q,question:r.question,answer:r.answer,sourceId:src.id,revision:src.revision,book:b.id,row:r.row,segment:b.segment||'',date:r.reviewed,quote:r.draft.quote})
 }
 log(db,b,status==='gap'?'Recorded missing evidence':'Approved response',r)
}
export function recall(db,r,segment=''){
 const src=sourceFor(db,r)
 if(!src||r.draft.blocked||expired(src))return ''
 return db.memory.find(m=>m.q===key(r.question)&&m.sourceId===src.id&&m.revision===src.revision&&m.segment===segment)?.answer||''
}
function stale(db,b,r){
 if(r.status!=='stale')r.previous={quote:r.draft?.quote,answer:r.answer}
 forget(db,b,r)
 r.status='stale'
 r.answer=''
 r.draft={...r.draft,blocked:true,answer:'',quote:'',reason:'Evidence changed. Run autofill again.'}
 log(db,b,'Source changed · review reopened',r)
}
export function revise(db,next,remove=false){
 const old=db.sources.find(s=>s.id===next.id)
 if(old)db.sources=db.sources.filter(s=>s.id!==old.id)
 if(!remove)db.sources.unshift({...next,revision:(old?.revision||0)+1})
 let count=0
 for(const b of db.books)for(const r of b.rows){
  if(r.draft?.sourceId===next.id||(!remove&&(!old||!r.draft?.sourceId)&&(r.status==='gap'||(r.draft?.blocked&&!done(r))))){
   stale(db,b,r)
   count++
  }
 }
 db.memory=db.memory.filter(m=>m.sourceId!==next.id)
 log(db,null,(remove?'Removed ':old?'Revised ':'Added ')+next.title+' · '+count+' affected')
 return count
}
export function expire(db){
 let changed=false
 for(const b of db.books)for(const r of b.rows)if(!r.draft?.blocked&&expired(sourceFor(db,r))){
  stale(db,b,r)
  changed=true
 }
 db.memory=db.memory.filter(m=>!expired(db.sources.find(s=>s.id===m.sourceId)))
 return changed
}
