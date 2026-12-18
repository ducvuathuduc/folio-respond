
const topics={
 retention:/retention|retain|delet|erasure|purge/i,
 encryption:/at rest|aes.?256/i,
 transit:/in transit|tls/i,
 audit:/soc\s*2|audit report/i,
 access:/access (?:rights|review)|review.*access/i,
 mfa:/mfa|multi.factor|two.factor/i,
 backup:/backup|back up/i,
 incident:/incident|breach/i,
}

export function binding(book,row,src){
 return JSON.stringify([book.id,row.row,row.question,row.answer,row.status,row.notes,row.draft.sourceId,row.draft.quote,row.draft.blocked,src?.revision,src?.expires])
}

export function canUse(row,text){
 if(!text?.trim()||row.draft.blocked||!row.draft.quote)return false
 const normal=str=>str.toLowerCase().trim().replace(/\s+/g,' ').replace(/[.?!,;]+$/,'')
 const claim=normal(text), source=normal(row.draft.quote)
 if(!claim)return false
 if(source===claim)return true
 // A bare duration is safe only for this complete, unqualified template.
 // Other short extracts can silently drop an exception or change the subject.
 const duration=/^(?:customer )?data is deleted (within \d+ (?:days?|hours?))$/.exec(source)
 return Boolean(duration&&claim===duration[1]&&/delet|retention|retain/i.test(row.question))
}

export function target(rows,active,intent){
 const index=rows.findIndex(r=>r.row===active)
 if(!rows.length)return
 if(intent.kind==='next')return rows[(index+1)%rows.length]
 if(intent.kind==='previous')return rows[index<0?rows.length-1:(index+rows.length-1)%rows.length]
 const items=rows.slice(index+1).concat(rows.slice(0,index+1))
 if(intent.kind==='gap')return items.find(r=>r.draft?.blocked&&r.status!=='gap')
 if(intent.kind==='changes')return items.find(r=>r.previous)
 if(intent.kind==='find')return rows.find(r=>topics[intent.topic]?.test(r.question))
}

function clip(value,limit=210){
 const text=String(value||'').trim().replace(/\s+/g,' ')
 return text.length<=limit?text:text.slice(0,limit).replace(/\s+\S*$/,'')+'. See the full text on screen.'
}
export function script(mode,row,src){
 const question=clip(row.question,125)
 const reason=clip(row.draft.reason||'No supporting document was found.',140)
 if(mode==='changes'){
  if(!row.previous)return 'No earlier revision is waiting for review here.'
  const earlier=clip(row.previous.quote||row.previous.answer||'Missing evidence',175)
  return 'Evidence changed. Previous wording. '+earlier+' Current wording. '+(row.draft.blocked?reason:clip(row.draft.quote,175))
 }
 if(row.draft.blocked)return question+' '+(row.status==='gap'?'Recorded as unverified. ':'Evidence required. ')+reason
 if(mode==='evidence')return 'Source. '+clip(src?.title||'Untitled',65)+', version '+(src?.revision||1)+'. '+clip(row.draft.quote)
 return question+' '+(row.status==='approved'?'Approved response. ':'Draft response. ')+clip(row.answer||'No response entered.')
}
