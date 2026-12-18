
import {expired} from './state.mjs'

export function releasable(source,ndaConfirmed=false,day=new Date().toISOString().slice(0,10)){
 return !!source && source.allowAttachment!==false && (!source.ndaRequired||ndaConfirmed===true)
   && (!source.expires||source.expires>=day)
}

function scopedSources(db,links,nda){
 return db.sources.filter(source=>releasable(source,nda)
  &&links.some(link=>link.id===source.id&&link.revision===source.revision))
}

export function attachments(db,book){
 return scopedSources(db,book.rows.flatMap(row=>row.attachments||[]),book.ndaConfirmed)
}

export function extensionPacket(db){
 const answers=[]
 for(const item of db.memory){
  const source=db.sources.find(s=>s.id===item.sourceId)
  const book=db.books.find(b=>b.id===item.book)
  if(!releasable(source)||!source.title?.trim()||source.revision!==item.revision||expired(book))continue
  if(item.book&&!book)continue
  const expires=[source.expires,book?.expires].filter(Boolean).sort()[0]||''
  answers.push({question:item.question,answer:item.answer,sourceTitle:source.title,revision:source.revision,expires,segment:item.segment||''})
 }
 return {format:'folio-approved-v1',company:db.company,answers}
}
