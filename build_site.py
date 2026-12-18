"""Build a strictly static site from an allowlist. No uploads, secrets or test output."""
import json
import hashlib
import shutil
from pathlib import Path
from sample import make_sample
import fetch_models

ROOT = Path(__file__).resolve().parent
DEP = ROOT/'artifacts/cloud-assets/node_modules'
MODELS = {
    'ranker': ROOT/'.models/model_quint8_avx2.onnx',
    'tokenizer': ROOT/'.models/tokenizer.json',
    'encoder': ROOT/'.models/generator/encoder_model_quantized.onnx',
    'decoder': ROOT/'.models/generator/decoder_model_quantized.onnx',
    'flan-tokenizer': ROOT/'.models/generator/tokenizer.json',
}
VENDOR = {
    'ort.wasm.min.js':'onnxruntime-web/dist/ort.wasm.min.js',
    'ort-wasm-simd-threaded.mjs':'onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
    'ort-wasm-simd-threaded.wasm':'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
    'fflate.js':'fflate/umd/index.js',
    'tokenizers.mjs':'@huggingface/tokenizers/dist/tokenizers.min.mjs',
    'pdf.min.mjs':'pdfjs-dist/build/pdf.min.mjs',
    'pdf.worker.min.mjs':'pdfjs-dist/build/pdf.worker.min.mjs',
    'FFLATE-LICENSE.txt':'fflate/LICENSE',
    'PDFJS-LICENSE.txt':'pdfjs-dist/LICENSE',
    'TOKENIZERS-LICENSE.txt':'@huggingface/tokenizers/LICENSE',
}
# Agent, voice-stream and design-token files land during the Skydive work; copy each one only once it exists.
OPTIONAL_WEB = ['agent-bar.mjs','agent-cursor.mjs','agent-settings.mjs','gateway-client.mjs','voice-stream.mjs','tokens.css']
BUYER = ['index.html','portal.js','portal.css']
def build(dest):
    fetch_models.browser_ranker()
    dest.mkdir(exist_ok=True,parents=True)
    for name in ['agent.mjs','agent-driver.mjs','agent-command.mjs','agent.css']:
        shutil.copyfile(ROOT/'web'/name,dest/name)
    shutil.copyfile(ROOT/'web/readback.mjs',dest/'readback.mjs')
    (dest/'readback').mkdir(exist_ok=True)
    for name in ('da9b32a5e9d25a8a94badc59','5e2696022008ee73be893648','64866decf3f9c9f72ecad162'):
        shutil.copyfile(ROOT/f'web/readback/{name}.wav',dest/f'readback/{name}.wav')
    for name in ['docmanager.mjs','docmanager.css','library.mjs','library.css','handoff.mjs','handoff.css','intake.mjs','intake.css','disclosure.mjs','multisheet.mjs']:
        shutil.copyfile(ROOT/'web'/name,dest/name)
    for component in ("tts", "asr"):
        path = ROOT / "artifacts" / component
        if not (path / "index.mjs").exists():
            raise FileNotFoundError(f"Build voice assets with uv run python voice/{component}/build.py first")
        shutil.copytree(path, dest/component, dirs_exist_ok=True)
    for name in ["voice.mjs","voice.css","voice-provider.mjs","voice-intent.mjs","voice-policy.mjs","mic.mjs"]:
        shutil.copyfile(ROOT/"web"/name,dest/name)
    for name in ['app.mjs','store.mjs','state.mjs','review.mjs','ui.mjs','extras.mjs','extras.css','style.css','inter.woff2','lucide.min.js','INTER-LICENSE.txt','LUCIDE-LICENSE.txt','mark.svg']:
        shutil.copyfile(ROOT/'web'/name,dest/name)
    for name in OPTIONAL_WEB:
        if (ROOT/'web'/name).exists():
            shutil.copyfile(ROOT/'web'/name,dest/name)
    if any((ROOT/'buyer'/name).exists() for name in BUYER):
        (dest/'buyer').mkdir(exist_ok=True)
        for name in BUYER:
            if (ROOT/'buyer'/name).exists():
                shutil.copyfile(ROOT/'buyer'/name,dest/'buyer'/name)
    for name in ['weights.mjs','client.mjs','rank.mjs','xlsx.mjs','generate.mjs','_headers','NOTICE.txt','APACHE-LICENSE.txt','ORT-LICENSE.txt']:
        if (ROOT/'cloud'/name).exists():
            shutil.copyfile(ROOT/'cloud'/name,dest/name)
    for name,src in VENDOR.items():
        shutil.copyfile(DEP/src,dest/name)
    html=(ROOT/'web/index.html').read_text(encoding='utf-8')
    html=html.replace('<script type="module"', '<script src="/ort.wasm.min.js" defer></script>\n<script type="module"')
    (dest/'index.html').write_text(html,encoding='utf-8')
    script=(ROOT/'web/store.mjs').read_text(encoding='utf-8')
    start=script.index('export async function api(')
    end=script.index('export function download',start)
    (dest/'store.mjs').write_text(script[:start]+"export {api} from './client.mjs'\n"+script[end:],encoding='utf-8')
    for i in range(3):
        (dest/f'sample-{i}.json').write_text(json.dumps(make_sample(i)),encoding='utf-8')
    folder=dest/'weights'
    folder.mkdir(exist_ok=True)
    manifest={}
    for key,source in MODELS.items():
        sha=hashlib.sha256(source.read_bytes()).hexdigest()
        parts=[]
        with source.open('rb') as f:
            while chunk:=f.read(16*1024*1024):
                part=f'{key}-{sha[:12]}-{len(parts)}.bin'
                path=folder/part
                if not path.exists() or path.read_bytes()!=chunk:
                    path.write_bytes(chunk)
                parts.append(part)
        manifest[key]=dict(size=source.stat().st_size,sha=sha,parts=parts)
    (folder/'index.json').write_text(json.dumps(manifest))
    print('Static bundle ready at',dest)

if __name__=='__main__':
    import sys
    fetch_models.main()
    build(Path(sys.argv[1]).resolve() if len(sys.argv)>1 else ROOT/'artifacts/site')
