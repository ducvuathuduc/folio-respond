import {capture,normalizeAudio} from './mic.mjs'
import {listen as listenStream} from './voice-stream.mjs'
import {parseIntent} from './voice-intent.mjs'
import {binding,canUse,target,script} from './voice-policy.mjs'
import {esc,icon} from './ui.mjs'
import {configure} from './voice-provider.mjs'
import {sampleFile,playRendered} from './readback.mjs'

const $=selector=>document.querySelector(selector)
const label='On device'
const button=(action,name,symbol,cls='voice-btn')=>`<button type="button" class="${cls}" title="${esc(name)}" aria-label="${esc(name)}" data-voice="${action}">${icon(symbol)}<span>${esc(name)}</span></button>`
const slim=(act,name,sym)=>button(act,name,sym,'voice-btn v-icon')

export function createVoice(host){
 let enabled=false,job=null,provider=null,rate=1,reference='',recordStop=null,pending=null
 let heard='',message='',error=false,speaking=false,example='example'
 const examples={'example':'Next question','next-gap':'Next gap','what-changed':'What changed?'}
 let mode='read',help=false
 let loadedSpeaker
 const local={
  label,
  speak:async (text,opts)=>{
   loadedSpeaker??=await import('/tts/index.mjs')
   opts.signal.throwIfAborted()
   return loadedSpeaker.speak(text,opts)
  },
  transcribe:async(blob,opts)=>(await import('/asr/index.mjs')).transcribe(blob,opts)
 }
 const engine=()=>provider||local
 const now=()=>host.get()
 const stamp=()=>{const {book,row,src}=now();return row?binding(book,row,src):''}
 const matching=token=>enabled&&stamp()===token
 const subtitle=()=>provider?provider.label:'On device · English'
 function stop(){
  job?.abort();job=null;recordStop=null;speaking=false
 }
 function clear(){
  stop();pending=null;heard='';message='';error=false;mode='read'
 }
 function end(){
  clear();enabled=false;provider=null;reference='';help=false
  $('#voice-bar')?.remove()
  $('#voice-slot')?.classList.remove('live')
  const opener=$('[data-voice="open"]')
  if(opener)opener.setAttribute('aria-expanded','false')
  document.body.classList.remove('voice-mode')
 }
 function sync(){
  if(!enabled)return
  if(!now().row||!$('#voice-slot'))return end()
  if(reference!==stamp()){clear();reference=stamp()}
  render()
 }
 function open(){
  if(enabled)return end()
  if(!now().row)return
  enabled=true;reference=stamp()
  document.body.classList.add('voice-mode')
  // Download only a tiny loader on open. The model is loaded by Play.
  import('/tts/index.mjs').then(m=>{loadedSpeaker=m}).catch(()=>{})
  render()
 }
 function show(text,bad=false){
  message=text;error=bad
  const status=$('#voice-status')
  if(status){status.textContent=text;status.classList.toggle('voice-error',bad)}
 }
 function render(){
  const slot=$('#voice-slot')
  if(!enabled||!slot)return
  const {row,src,book}=now()
  const cell=esc(book.answer_col+row.row)
  const previous=$('#voice-command')?.value||''
  const active=document.activeElement?.dataset?.voice
  const focused=document.activeElement===$('#voice-command')
  const running=!!job
  const audioName=recordStop?'Finish recording':running?'Stop':'Speak'
  const indicator=recordStop?'square':running?'square':'mic'
  const body=mode==='changes'?script('changes',row,src):row.draft.blocked?
   script('read',row,src):mode==='evidence'?script('evidence',row,src):row.answer||'No response entered.'
  slot.classList.add('live')
  $('[data-voice="open"]')?.setAttribute('aria-expanded','true')
  slot.innerHTML=`<section id="voice-bar" aria-label="Voice review">
  <div class="voice-line">
   <div class="voice-caption">${icon('audio-lines')}<b>Voice review</b><small>${esc(subtitle())}</small></div>
   <span class="spacer"></span>
   ${configure?slim('configure','Voice provider','sliders-horizontal'):''}
   <label class="v-speed"><span>Speed</span><select id="voice-rate" aria-label="Speech speed">${[0.85,1,1.15,1.3].map(n=>`<option value="${n}" ${n===rate?'selected':''}>${n}×</option>`).join('')}</select></label>
   ${slim('help','Voice commands','circle-help')}
   ${button('end','End','x','voice-btn v-end')}
  </div>
  <div class="voice-focus">
   <div class="v-id">${cell}</div>
   <div class="v-copy">
    <b>${esc(row.question)}</b>
    <div class="v-passage" title="${esc(body)}">${esc(provider?script(mode,row,src):body)}</div>
   </div>
   ${slim('previous','Previous question','chevron-left')}${slim('next','Next question','chevron-right')}
  </div>
  <div class="voice-line voice-controls">
   ${button('mic',audioName,indicator,'voice-btn '+(running?'v-stop':'v-mic'))}
   ${button('play','Read aloud','volume-2')}
   ${button('evidence','Evidence','book-open')}
   ${button('gap','Next gap','circle-dashed')}
   ${button('changes','Changes','history')}
   <span class="spacer"></span>
   ${slim('upload','Open audio file','file-audio')}
   <input type="file" id="voice-file" accept=".wav,.m4a,.ogg,.webm,.mp3,audio/*" hidden>
  </div>
  <div class="voice-line voice-input"><form id="voice-form">
   <input id="voice-command" aria-label="Type a voice command" maxlength="600" placeholder="Try “go to retention” or “add note …”" autocomplete="off" value="${esc(previous)}">
   <button type="submit" title="Run command" aria-label="Run command">${icon('corner-down-left')}</button>
  </form>
  ${!provider?`<div class="v-samples"><select id="voice-example" aria-label="Example voice command">${Object.entries(examples).map(([key,title])=>`<option value="${key}" ${key===example?'selected':''}>${title}</option>`).join('')}</select>${button('sample','Try audio sample','play','voice-btn v-demo')}</div>`:''}
  </div>
  <div class="voice-statusline"><span class="voice-dot ${job?'v-running':''}"></span><span role="status" id="voice-status" class="${error?'voice-error':''}">${esc(message||'Ready · microphone off')}</span>
   ${recordStop?'<meter id="voice-level" aria-label="Microphone level" min="0" max="1" value="0"></meter>':''}
   <span id="spoken-word"></span>
  </div>
  ${heard?`<div class="v-transcript"><b>${esc(heard.from)} · </b>${esc(heard.text)}</div>`:''}
  ${pending?`<div class="v-preview"><strong>${pending.kind==='note'?'Note preview':'Answer preview'} · ${cell}</strong><p>${esc(pending.text)}</p>
    <div class="voice-line">${button('discard','Discard','x')}${button('apply',pending.kind==='note'?'Add note':'Use draft','check','voice-btn v-mic')}</div></div>`:''}
  ${help?`<div class="v-help"><b>Speak one command at a time</b>
  <p>“Next question” · “Show evidence” · “Next gap” · “What changed?” · “Go to encryption” · “Add note Check with IT” · “Change answer to …”</p>
  <p>${provider?'Playback sends the displayed passage to Cartesia. Recording and opening audio send the clip for transcription. Credits apply.':'Voice models download on demand. English speech is processed on this device. The microphone stops after 18 seconds. Typed commands also support Vietnamese.'}</p>
  <p>Approve or export on screen. Escape stops voice review.</p></div>`:''}
  </section>`
  host.icons()
  if(focused)$('#voice-command').focus({preventScroll:true})
  else if(active)slot.querySelector(`[data-voice="${active}"]`)?.focus({preventScroll:true})
 }
 function begin(text){
  stop();message=text;error=false;pending=null
  job=new AbortController()
  const token=stamp(),signal=job.signal
  const valid=()=>!signal.aborted&&matching(token)
  return {signal,valid,onProgress:msg=>{if(valid())show(msg)}}
 }
 function finish(turn,text,bad=false){
  if(!turn.valid())return
  stop();message=text;error=bad;render()
 }
 async function play(){
  const {row,src}=now()
  const passage=script(mode,row,src)
  const turn=begin('Preparing speech…')
  speaking=true;render()
  try{
   const clip=!provider&&sampleFile(passage,now().book.demo,rate)
   if(clip){
    try{
     await playRendered(clip,turn.signal,turn.onProgress)
     return finish(turn,'Playback finished · pre-rendered Kokoro sample')
    }catch{if(!turn.valid())return}
   }
   await engine().speak(passage,{rate,signal:turn.signal,onProgress:turn.onProgress,onWord:({word})=>{
    if(!turn.valid())return
    show('Playing speech…')
    if($('#spoken-word'))$('#spoken-word').textContent=word
   }})
   finish(turn,'Playback finished · microphone off')
  }catch(e){finish(turn,e.message||'Could not play this passage.',true)}
 }
 function prompt(kind,text){
  const {row}=now()
  if(!text||text.length>600)return show('Try a shorter command.',true)
  if(kind==='edit'&&!canUse(row,text))return show('This does not match the source. Check the evidence before editing.',true)
  pending={kind,text,token:stamp()}
  show('Review this suggestion on screen.');render()
 }
 async function command(text,from='Typed'){
  stop();pending=null
  heard={from,text};error=false;message=''
  const intent=parseIntent(text)
  render()
  if(['edit','note'].includes(intent.kind))return prompt(intent.kind,intent.text)
  if(intent.kind==='blocked')return show('Review, approve and export on screen only.',true)
  if(intent.kind==='unknown')return show('Try “next question”, “read answer” or “add note …”.',true)
  if(intent.kind==='stop')return show('Stopped · microphone off')
  return dispatch(intent)
 }
 async function dispatch(intent){
  stop();pending=null
  const {row,rows}=now()
  const kind=intent.kind
  if(kind==='read'){
   mode='read'
   if(provider){
    render()
    return show('Select Read aloud to send the visible passage to Cartesia.')
   }
   return play()
  }
  if(kind==='evidence'){
   mode='evidence';message='Source for this question';error=false
   host.focus(row.row,true);render();return
  }
  const match=kind==='changes'&&row.previous?row:target(rows,row.row,intent)
  if(!match){render();return show(kind==='gap'?'No unresolved gaps in this view.':kind==='changes'?'No changes waiting in this view.':'No matching question in this view.')}
  const transcript=heard
  host.focus(match.row,false)
  reference=stamp();heard=transcript
  mode=kind==='changes'?'changes':kind==='find'?'evidence':'read'
  message=kind==='changes'?'Compare the previous and current wording.':'Question selected · microphone off'
  error=false;render()
 }
 async function listen(type,blob){
  const turn=begin(type==='mic'?'Waiting for microphone permission…':'Preparing audio…')
  heard=''
  try{
   if(type==='mic'&&!provider){
    // On-device streaming: rolling Whisper partials show in the transcript; only the final text runs a command.
    const text=await new Promise((resolve,reject)=>{
     const listener=listenStream({signal:turn.signal,maxSeconds:18})
     listener.addEventListener('start',()=>{
      if(!turn.valid())return
      recordStop=()=>listener.stop();message='Listening · up to 18 seconds';render()
     })
     listener.addEventListener('level',({detail})=>{
      if(turn.valid()&&$('#voice-level'))$('#voice-level').value=Math.min(1,detail.level*5)
     })
     listener.addEventListener('partial',({detail})=>{
      if(!turn.valid())return
      heard={from:'Hearing',text:detail.text}
      const shown=$('.v-transcript')
      if(shown)shown.innerHTML=`<b>Hearing · </b>${esc(detail.text)}`
      else render()
     })
     listener.addEventListener('final',({detail})=>resolve(detail.text))
     listener.addEventListener('error',({detail})=>reject(Object.assign(Error(detail.message),{name:detail.name})))
     listener.addEventListener('end',({detail})=>{
      recordStop=null
      if(detail.reason==='aborted')reject(new DOMException('Microphone recording cancelled.','AbortError'))
     })
     render()
    })
    if(!turn.valid())return
    return await command(text,'Heard')
   }
   if(type==='mic'){
    const recording=capture({signal:turn.signal,maxSeconds:18,onLevel:l=>{
     if(turn.valid()&&$('#voice-level'))$('#voice-level').value=Math.min(1,l*5)
    },onReady:stopRecording=>{
     if(!turn.valid())return
     recordStop=stopRecording;message='Listening · up to 18 seconds';render()
    }})
    render();blob=await recording;recordStop=null
   }else if(type==='sample'){
    render()
    show('Playing a synthetic command…')
    const sampleName=example
    const response=await fetch('/asr/'+sampleName+'.wav',{signal:turn.signal})
    if(!response.ok)throw Error('The example recording could not load.')
    blob=await response.blob()
    if(!turn.valid())return
    const url=URL.createObjectURL(blob)
    const audio=new Audio(url)
    const halt=()=>audio.pause()
    try{
     await new Promise((resolve,reject)=>{
      const abort=()=>{halt();reject(new DOMException('Cancelled','AbortError'))}
      turn.signal.addEventListener('abort',abort,{once:true})
      audio.onended=resolve
      audio.onerror=()=>reject(Error('This browser could not play the example.'))
      audio.play().catch(reject)
     })
    }finally{halt();URL.revokeObjectURL(url)}
   }else{
    if(blob.size>8*1024*1024)throw Error('Choose a recording under 8 MB.')
    render();blob=await normalizeAudio(blob)
   }
   if(!turn.valid())return
   message='Transcribing…';render()
   const result=await engine().transcribe(blob,{signal:turn.signal,language:'en',onProgress:turn.onProgress,
    onTranscript:t=>{if(turn.valid()&&t.text)show('Hearing · '+t.text)}})
   if(!turn.valid())return
   if(!result?.trim())return finish(turn,'No speech detected. Try again.',true)
   await command(result,type==='sample'?'Sample':type==='mic'?'Heard':'Audio file')
  }catch(e){finish(turn,e.message||'Could not recognize this audio.',true)}
 }
 async function run(name){
  switch(name){
   case 'open':return open()
   case 'quick':host.quick();return open()
   case 'end':return end()
   case 'help':help=!help;return render()
   case 'configure':
    clear();render()
    try{provider=await configure();render()}catch(e){if(e.name!=='AbortError')show(e.message,true)}
    return
   case 'upload':stop();render();return $('#voice-file').click()
   case 'sample':return listen('sample')
   case 'mic':
    if(recordStop){recordStop();recordStop=null;return}
    if(job){clear();render();return}
    return listen('mic')
   case 'play':
    if(speaking){stop();message='Playback stopped';return render()}
    return play()
   case 'discard':pending=null;message='Discarded';return render()
   case 'apply':{
    const suggestion=pending
    if(!suggestion||!matching(suggestion.token))return show('The row changed. Please try again.',true)
    pending=null
    await host.apply(suggestion)
    reference=stamp();message=suggestion.kind==='note'?'Internal note added.':'Draft updated. Review before approval.'
    return render()
   }
   default:return dispatch({kind:name})
  }
 }
 const safe=promise=>promise.catch(err=>show(err.message||'Voice review failed.',true))
 document.addEventListener('click',event=>{
  const el=event.target.closest('[data-voice]')
  if(!el)return
  event.preventDefault()
  safe(run(el.dataset.voice))
 })
 document.addEventListener('submit',event=>{
  if(event.target.id!=='voice-form')return
  event.preventDefault()
  const input=$('#voice-command'),value=input.value.trim()
  input.value=''
  if(value)safe(command(value))
 })
 document.addEventListener('change',e=>{
  if(e.target.id==='voice-rate')rate=Number(e.target.value)
  if(e.target.id==='voice-example'&&Object.hasOwn(examples,e.target.value)){
   example=e.target.value;clear();render()
  }
  if(e.target.id==='voice-file'&&e.target.files[0])safe(listen('file',e.target.files[0]))
 })
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&enabled&&!document.querySelector('dialog[open]')){e.preventDefault();end()}
 })
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&enabled){clear();render()}})
 window.addEventListener('pagehide',end)
 return {sync,end,invalidate(){if(enabled){clear();render()}},isOpen:()=>enabled}
}
