
// Only these public, synthetic phrases have pre-rendered audio. No user text
// or digest of user text ever becomes a network request.
const clips=new Map([
 ['How is customer data encrypted at rest? Draft response. Customer data is encrypted at rest using AES-256.','da9b32a5e9d25a8a94badc59'],
 ['How long is customer data retained after account closure? Draft response. Customer data is deleted within 30 days after account closure.','5e2696022008ee73be893648'],
 ["Do you have a current SOC 2 Type II report? Evidence required. A provider's audit cannot substantiate the company's own audit.",'64866decf3f9c9f72ecad162']
])
export function sampleFile(text,demo,rate){
 const key=demo===true&&rate===1&&clips.get(text)
 return key?'/readback/'+key+'.wav':null
}

export async function playRendered(path,signal,onProgress){
 const context=new AudioContext()
 try{
  await context.resume()
  signal.throwIfAborted()
  const response=await fetch(path,{signal})
  if(!response.ok)throw Error('The sample audio is unavailable.')
  const buffer=await context.decodeAudioData(await response.arrayBuffer())
  signal.throwIfAborted()
  const node=context.createBufferSource()
  node.buffer=buffer
  node.connect(context.destination)
  onProgress('Playing pre-rendered Kokoro sample…')
  await new Promise((resolve,reject)=>{
   const cancel=()=>{node.stop();reject(signal.reason)}
   node.onended=()=>{signal.removeEventListener('abort',cancel);resolve()}
   signal.addEventListener('abort',cancel,{once:true})
   node.start()
  })
 }finally{await context.close().catch(()=>{})}
}
