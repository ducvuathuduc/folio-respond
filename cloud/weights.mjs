const cache=new Map()
let manifest
const progress=new Map()
function show(key,n){
 progress.set(key,n)
 if(typeof window==='undefined')return
 const rank=key==='ranker'||key==='tokenizer'
 const keys=rank?['ranker','tokenizer']:['encoder','decoder','flan-tokenizer']
 const bytes=keys.reduce((total,k)=>total+(progress.get(k)||0),0)
 const label=rank?'Loading MiniLM':'Loading FLAN-T5'
 const total=keys.reduce((sum,k)=>sum+manifest[k].size,0)
 const detail=label+' on this device · '+Math.round(bytes/1e6)+' / '+Math.round(total/1e6)+' MB'
 window.dispatchEvent(new CustomEvent('folio-weights',{detail}))
}
async function get(url){
 for(let attempt=0;attempt<3;attempt++){
  try{
   const r=await fetch('/weights/'+url,{cache:attempt?'reload':'default'})
   if(r.ok)return r
  }catch{}
  await new Promise(resolve=>setTimeout(resolve,400*(attempt+1)))
 }
 throw Error('Model unavailable. Check your connection and retry.')
}
async function load(key){
 manifest??=await (await get('index.json')).json()
 const info=manifest[key]
 if(!info)throw Error('Unknown model component')
 let received=0
 show(key,received)
 const chunks=await Promise.all(info.parts.map(async p=>{
   const chunk=new Uint8Array(await (await get(p)).arrayBuffer())
   received+=chunk.length
   show(key,received)
   return chunk
 }))
 const bytes=new Uint8Array(info.size)
 let offset=0
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
 if([...digest].map(v=>v.toString(16).padStart(2,'0')).join('')!==info.sha)throw Error('Model verification failed. Reload to try again.')
 return bytes
}
export function weights(key){
 if(!cache.has(key))cache.set(key,load(key).catch(e=>{cache.delete(key);throw e}))
 return cache.get(key)
}
