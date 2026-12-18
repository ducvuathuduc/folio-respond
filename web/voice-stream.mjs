// Streaming speech input for the agent: local Whisper partials on the audio captured so far.
// Audio never leaves the browser. Contract: plan.md §3.3.
import {capture,toWav} from './mic.mjs'

const RATE=16000
const SPEECH=0.01
const MIN_SPEECH_MS=600
let asrModule

function loadAsr(){
  asrModule??=import('/asr/index.mjs').catch(error=>{asrModule=null;throw error})
  return asrModule
}

// Start loading the local Whisper weights without transcribing anything.
export function preload(){
  return loadAsr().then(asr=>asr.preload?.()).catch(()=>{})
}

// Whisper emits these for silence or noise; they are never a command. Whisper tiny.en also often
// hears the leading command verb "Fill" as a name or "feel"; no command starts with those words.
export function cleanTranscript(text){
  return String(text??'').replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g,' ').replace(/\s+/g,' ').trim()
    .replace(/^(?:phil|feel|fil|fill's)\b/i,'Fill')
}

function errorName(error){
  const message=String(error?.message??'')
  if(error?.name==='AbortError')return 'AbortError'
  if(/denied/i.test(message))return 'NotAllowedError'
  if(/No microphone/i.test(message))return 'NotFoundError'
  if(/No audible sound/i.test(message))return 'NoSpeech'
  if(/microphone button/i.test(message))return 'NoGesture'
  return 'MicError'
}

function metric(entry){
  const sink=globalThis.window?(window.folioMetrics??=[]):null
  sink?.push({...entry,at:Date.now()})
}

class Listener extends EventTarget{
  constructor(){super();this.state='starting'}
  stop(){}
  abort(){}
}

export function listen({signal,maxSeconds=18,partialEveryMs=1200,endSilenceMs=1500,language='en',_capture=capture,_transcribe=null,_idle=null}={}){
  const listener=new Listener()
  const control=new AbortController()
  const now=()=>globalThis.performance?.now?.()??Date.now()
  const emit=(type,detail={})=>listener.dispatchEvent(new CustomEvent(type,{detail}))
  const chunks=[]
  let length=0,speechMs=0,silenceMs=0,lastSpeechLength=0
  let startedAt=0,seq=0,lastText='',timer=null,stopCapture=null
  let stopReason=null,ended=false,finalized=false
  let inflight=null // {length,promise}
  let covering=null // text of a partial that already covers every speech sample
  let lastPartialLength=0,started=0,lastStart=0

  const transcriber=async()=>{
    if(_transcribe)return {transcribe:_transcribe,idle:_idle??(()=>Promise.resolve())}
    const asr=await loadAsr()
    return {transcribe:asr.transcribe,idle:asr.idle??(()=>Promise.resolve())}
  }
  const samples=()=>{
    const all=new Float32Array(length)
    let offset=0
    for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.length}
    return all
  }
  const end=reason=>{
    if(ended)return
    ended=true
    listener.state='done'
    clearInterval(timer)
    signal?.removeEventListener('abort',onAbort)
    emit('end',{reason})
  }
  const fail=(name,message)=>{
    if(ended)return
    emit('error',{name,message})
    end('error')
  }
  const finishCapture=reason=>{
    if(ended||listener.state!=='listening'&&listener.state!=='starting')return
    stopReason??=reason
    if(stopCapture)stopCapture()
  }

  // Runs every ≤200 ms. Starts a rolling partial when the recognizer is free and one is due:
  // the first once 400 ms of speech arrived, then every partialEveryMs, and once at the onset of
  // end-of-speech silence so that its transcript can usually be reused as the final one.
  function tick(){
    if(ended||listener.state!=='listening'||inflight||covering!=null||speechMs<200||length===lastPartialLength)return
    const first=!started&&speechMs>=400
    const endOfSpeech=speechMs>=MIN_SPEECH_MS&&silenceMs>=300
    if(first||endOfSpeech||now()-lastStart>=partialEveryMs)partial()
  }

  function partial(){
    const covered=length
    lastPartialLength=covered
    started++
    lastStart=now()
    const wav=toWav(samples(),RATE)
    const began=now()
    const promise=transcriber()
      .then(asr=>asr.transcribe(wav,{partial:true,language}))
      .then(result=>{
        if(result==null)return null
        const text=cleanTranscript(result)
        metric({name:'asr',partial:true,ms:Math.round(now()-began),audioMs:Math.round(covered/RATE*1000)})
        if(text&&covered>=lastSpeechLength+RATE*0.3)covering=text
        if(!ended&&text&&text!==lastText){
          lastText=text
          emit('partial',{text,seq:++seq,ms:Math.round(now()-startedAt)})
        }
        return text
      })
      .catch(()=>null)
      .finally(()=>{if(inflight?.promise===promise){inflight=null;tick()}})
    inflight={length:covered,promise}
  }

  async function final(wav){
    if(ended)return
    listener.state='transcribing'
    clearInterval(timer)
    const began=now()
    try{
      if(inflight)await inflight.promise
      let text=covering
      const reused=text!=null
      if(!reused){
        const asr=await transcriber()
        let result=null
        for(let attempt=0;result==null&&!ended&&attempt<600;attempt++){
          await asr.idle()
          if(ended)return
          result=await asr.transcribe(wav,{partial:true,language})
        }
        if(ended)return
        text=cleanTranscript(result)
      }
      if(ended)return
      // ms from the end of capture to the final transcript; reused means a partial already covered it.
      metric({name:'asr',partial:false,reused,ms:Math.round(now()-began),audioMs:Math.round(length/RATE*1000)})
      if(!text)return fail('NoSpeech','No speech was recognized. Try again closer to the microphone.')
      finalized=true
      emit('final',{text,ms:Math.round(now()-startedAt)})
      end(stopReason??'timeout')
    }catch(error){
      fail('ASRError',String(error?.message??'Local speech transcription failed.'))
    }
  }

  function onChunk(chunk){
    if(ended)return
    chunks.push(chunk)
    length+=chunk.length
    let squares=0
    for(const sample of chunk)squares+=sample*sample
    const rms=chunk.length?Math.sqrt(squares/chunk.length):0
    const ms=chunk.length/RATE*1000
    if(rms>=SPEECH){
      speechMs+=ms
      silenceMs=0
      lastSpeechLength=length
      covering=null
    }else if(speechMs>=MIN_SPEECH_MS){
      silenceMs+=ms
      if(silenceMs>=endSilenceMs)finishCapture('final')
    }
  }

  function onAbort(){listener.abort()}

  listener.stop=()=>{
    if(ended||listener.state==='transcribing')return
    finishCapture('stopped')
  }
  listener.abort=()=>{
    // After 'final' the capture is already released and 'end' follows with the real reason.
    if(ended||finalized)return
    control.abort()
    end('aborted')
  }

  if(signal?.aborted){
    queueMicrotask(()=>end('aborted'))
    return listener
  }
  signal?.addEventListener('abort',onAbort,{once:true})
  // Load the Whisper weights while the permission prompt and the first words happen.
  if(!_transcribe)void preload()
  let recording
  try{
    recording=_capture({signal:control.signal,maxSeconds,onChunk,
      onLevel:level=>{if(!ended)emit('level',{level:Math.max(0,Math.min(1,level))})},
      onReady:stop=>{
        if(ended)return stop()
        stopCapture=stop
        listener.state='listening'
        startedAt=now()
        lastStart=startedAt
        emit('start',{})
        timer=setInterval(tick,Math.min(partialEveryMs,200))
        if(stopReason)stop()
      }})
  }catch(error){
    recording=Promise.reject(error)
  }
  Promise.resolve(recording).then(wav=>final(wav),error=>{
    if(ended||error?.name==='AbortError')return end('aborted')
    const name=errorName(error)
    fail(name,name==='NoSpeech'?'No speech was heard. Try again closer to the microphone.':String(error?.message??'Microphone error.'))
  })
  return listener
}

// Level meter for the command bar. Static bars when the user prefers reduced motion.
export function createWaveform(canvas){
  const context=canvas?.getContext?.('2d')
  if(!context)return {push(){},clear(){},destroy(){}}
  const width=canvas.width||96,height=canvas.height||24
  const gap=1,bar=2,count=Math.max(1,Math.floor(width/(bar+gap)))
  const levels=new Array(count).fill(0)
  const query=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
  let reduced=!!query?.matches,frame=0,destroyed=false
  const raf=globalThis.requestAnimationFrame?.bind(globalThis)??(callback=>setTimeout(callback,16))
  const cancel=globalThis.cancelAnimationFrame?.bind(globalThis)??clearTimeout
  const colour=()=>{
    try{return getComputedStyle(canvas).color||'#2563eb'}catch{return '#2563eb'}
  }
  const scale=level=>Math.min(1,Math.sqrt(Math.max(0,level))*2.2)
  function draw(){
    frame=0
    if(destroyed)return
    context.clearRect(0,0,width,height)
    context.fillStyle=colour()
    for(let index=0;index<count;index++){
      const value=reduced?0.35+0.25*Math.abs(Math.sin(index*1.3)):scale(levels[index])
      const h=Math.max(2,Math.round(value*height))
      context.fillRect(index*(bar+gap),Math.round((height-h)/2),bar,h)
    }
  }
  const schedule=()=>{if(!frame&&!destroyed)frame=raf(draw)}
  const onChange=event=>{reduced=event.matches;schedule()}
  query?.addEventListener?.('change',onChange)
  draw()
  return {
    push(level){
      if(destroyed||reduced)return
      levels.shift()
      levels.push(Number(level)||0)
      schedule()
    },
    clear(){
      levels.fill(0)
      schedule()
    },
    destroy(){
      destroyed=true
      if(frame)cancel(frame)
      frame=0
      query?.removeEventListener?.('change',onChange)
      context.clearRect(0,0,width,height)
    },
  }
}
