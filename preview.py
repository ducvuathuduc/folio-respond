"""Loopback static preview of the exact Pages artifact."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import mimetypes

if __name__ == '__main__':
    mimetypes.add_type('text/javascript','.mjs')
    mimetypes.add_type('application/wasm','.wasm')
    os.chdir(Path(__file__).parent/'artifacts/site')
    class Preview(SimpleHTTPRequestHandler):
        def end_headers(self):
            self.send_header('Content-Security-Policy',Path('_headers').read_text().split('Content-Security-Policy: ')[1].splitlines()[0])
            self.send_header('Cache-Control','no-store')
            super().end_headers()
    ThreadingHTTPServer(('127.0.0.1',8777),Preview).serve_forever()
