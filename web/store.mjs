let connection,revision=0,pending
const stale=()=>Error('Workspace changed in another tab. Reload to see the latest review.')
const failed=()=>Error('Local storage failed. Free disk space before continuing.')
export async function openStorage(){
 connection=await new Promise((resolve,reject)=>{
   const request=indexedDB.open('FolioReview',2)
   let blocked=false
   request.onupgradeneeded=event=>{
     if(!event.oldVersion)request.result.createObjectStore('local')
     request.result.createObjectStore('spent')
   }
   request.onsuccess=()=>{
     const db=request.result
     if(blocked){db.close();return}
     db.onversionchange=()=>db.close()
     resolve(db)
   }
   request.onerror=()=>reject(request.error)
   request.onblocked=()=>{
     blocked=true
     reject(Error('Close other Folio tabs and reload to update local storage.'))
   }
 })
 return new Promise((resolve,reject)=>{
   const store=connection.transaction('local').objectStore('local')
   const version=store.get('revision')
   version.onsuccess=()=>{revision=version.result||0}
   const req=store.get('workspace')
   req.onsuccess=()=>resolve(req.result)
   req.onerror=()=>reject(req.error)
 })
}
function commit(value){
 return new Promise((resolve,reject)=>{
   const tx=connection.transaction(['local','spent'],'readwrite')
   const bucket=tx.objectStore('local')
   tx.oncomplete=()=>{revision++;resolve()}
   tx.onabort=()=>reject(tx.error?.name==='ConstraintError'?stale():failed())
   try{
     // Consume this revision once. A duplicate key aborts the entire write.
     // Queue every request before navigation can unload the current tab.
     tx.objectStore('spent').add(true,revision)
     bucket.put(value,'workspace')
     bucket.put(revision+1,'revision')
     tx.commit()
   }catch(error){
     tx.abort()
     reject(error)
   }
 })
}
export async function store(value){
 const snapshot=pending?structuredClone(value):value
 const write=pending?pending.then(()=>commit(snapshot)):commit(snapshot)
 pending=write
 try{await write}finally{if(pending===write)pending=undefined}
}
export async function checkCurrent(){
 await pending
 return new Promise((resolve,reject)=>{
   const version=connection.transaction('local').objectStore('local').get('revision')
   version.onerror=()=>reject(version.error)
   version.onsuccess=()=> (version.result||0)===revision?resolve():reject(stale())
 })
}
export async function api(name,body,file=false){
 const res=await fetch('/api/'+name,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
 if(!res.ok){
   const error=await res.json().catch(()=>({}))
   throw Error(typeof error.detail==='string'?error.detail:'Check the file, column mapping and input lengths.')
 }
 return file?res.blob():res.json()
}
export function download(name,data,type='text/plain'){
 const link=document.createElement('a')
 link.download=name.replace(/[\\/:*?"<>|]/g,'-')
 link.href=URL.createObjectURL(data instanceof Blob?data:new Blob([data],{type}))
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),15000)
}
export function encode(file){
 if(file.size>5*1024*1024)throw Error('Choose a file smaller than 5 MB.')
 return new Promise((resolve,reject)=>{
  const reader=new FileReader()
  reader.onload=()=>resolve(reader.result.split(',')[1])
  reader.onerror=()=>reject(reader.error)
  reader.readAsDataURL(file)
 })
}
export const bookFile=b=>({data:b.data,sheet:b.sheet,start_row:b.start_row,question_col:b.question_col,answer_col:b.answer_col})
