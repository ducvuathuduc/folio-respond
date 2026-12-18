"""Cache only speech for exact public fixture text. Render via the real local Kokoro worker."""
from base64 import b64decode
import hashlib
from pathlib import Path
import wave
from playwright.sync_api import sync_playwright

output = Path(__file__).resolve().parents[2] / 'web' / 'readback'
output.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser=p.chromium.launch()
    tab=browser.new_page()
    tab.goto('http://127.0.0.1:8765')
    tab.locator('[data-open]').first.wait_for(timeout=30000)
    tab.evaluate("""async () => {
      const {script}=await import('/voice-policy.mjs')
      const fixture=await (await fetch('/api/sample')).json()
      const mapping={data:fixture.data,sheet:'Security',question_col:'B',answer_col:'C',start_row:2}
      const post=async (url,data)=>(await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})).json()
      const rows=await post('/api/rows',mapping)
      const {drafts}=await post('/api/draft',{questions:rows.map(r=>r.question),company:fixture.company,sources:fixture.sources})
      window.phrases=[0,1,3].map(i=>script('read',{...rows[i],draft:drafts[i],answer:drafts[i].answer},fixture.sources[i]))
      window.model=new Worker('/tts/worker.mjs',{type:'module'})
    }""")
    for phrase in tab.evaluate('phrases'):
        blocks=tab.evaluate("""async text=>{
          const {chunks}=await import('/tts/text.mjs')
          const parts=[]
          for(const part of chunks(text)){
            const wave=await new Promise((resolve,reject)=>{
              model.onmessage=({data})=>{if(data.error)reject(Error(data.error));else if(data.samples)resolve(data)}
              model.onerror=()=>reject(Error('Kokoro worker failed'))
              model.postMessage({text:part,rate:1})
            })
            const pcm=new Int16Array(wave.samples.length)
            for(let i=0;i<pcm.length;i++)pcm[i]=Math.round(Math.max(-1,Math.min(1,wave.samples[i]))*32767)
            let binary=''
            const bytes=new Uint8Array(pcm.buffer)
            for(let i=0;i<bytes.length;i+=65536)binary+=String.fromCharCode(...bytes.subarray(i,i+65536))
            parts.push(btoa(binary))
          }
          return parts
        }""",phrase)
        name=hashlib.sha256(phrase.encode('utf8')).hexdigest()[:24]+'.wav'
        with wave.open(str(output/name),'wb') as f:
            f.setparams((1,2,24000,0,'NONE','not compressed'))
            f.writeframes((b'\0\0'*4800).join(b64decode(chunk) for chunk in blocks))
        print(name,phrase,flush=True)
    browser.close()
