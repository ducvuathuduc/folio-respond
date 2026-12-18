// Static deployment. Browser file bytes stay inside this tab and IndexedDB.
import {draft} from './rank.mjs'
import {generate} from './generate.mjs'
import {inspect,rows,exportBook} from './xlsx.mjs'

if(globalThis.ort){
 ort.env.wasm.numThreads=1
 ort.env.wasm.wasmPaths=new URL('/',location.href).href
}
async function pdf({data}){
 const lib=await import('./pdf.min.mjs')
 lib.GlobalWorkerOptions.workerSrc='/pdf.worker.min.mjs'
 const task=lib.getDocument({data:Uint8Array.from(atob(data),c=>c.charCodeAt(0)),isEvalSupported:false,useSystemFonts:false})
 try{
   const doc=await task.promise
   if(doc.numPages>100)throw Error('Choose a PDF with at most 100 pages.')
   const pages=[]
   let size=0
   for(let i=1;i<=doc.numPages;i++){
    const page=await doc.getPage(i)
    const text=(await page.getTextContent()).items.map(v=>v.str||'').join(' ').trim()
    size+=text.length
    if(size>200000)throw Error('Choose a PDF under 200,000 characters.')
    if(text)pages.push(text)
    page.cleanup()
   }
   if(!pages.length)throw Error('No selectable text. Paste evidence instead.')
   return {text:pages.join('\n\n')}
 }finally{await task.destroy()}
}
export async function api(name,body){
 const sample=/^sample(?:\?variant=([012]))?$/.exec(name)
 if(sample){
   const res=await fetch('/sample-'+(sample[1]||'0')+'.json')
   if(!res.ok)throw Error('Could not load sample workbook.')
   return res.json()
 }
 switch(name){
  case 'inspect':return inspect(body)
  case 'rows':return rows(body)
  case 'export':return exportBook(body)
  case 'draft':return draft(body)
  case 'generate':return generate(body)
  case 'pdf':return pdf(body)
  default:throw Error('Unsupported action.')
 }
}
