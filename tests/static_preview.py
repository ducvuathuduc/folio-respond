"""Run selected live browser tests under the production content security policy."""
import sys, threading, os, subprocess, mimetypes
from pathlib import Path
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler

root=Path(__file__).resolve().parents[1]
site=(root/os.environ.get('FOLIO_SITE','artifacts/site')).resolve()
mimetypes.add_type('text/javascript','.mjs')
mimetypes.add_type('application/wasm','.wasm')
class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs):
        super().__init__(*args,directory=str(site),**kwargs)
    def end_headers(self):
        self.send_header('Content-Security-Policy',(site/'_headers').read_text().split('Content-Security-Policy: ')[1].splitlines()[0])
        super().end_headers()
    def log_message(self,*args):
        pass
with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    env=dict(os.environ,FOLIO_URL=f'http://127.0.0.1:{server.server_port}')
    try:
        for test in sys.argv[1:] or ['browser','flows','guards','ancillary']:
            subprocess.run([sys.executable,str(root/'tests'/(test+'.py'))],env=env,check=True)
    finally:
        server.shutdown()
