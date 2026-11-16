"""Local-only slow API fixture for browser QA; does not use the cloud database."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import time

PAGE = Path(__file__).resolve().parents[1] / 'public' / 'index.html'


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/':
            data = PAGE.read_bytes()
            code, kind = 200, 'text/html; charset=utf-8'
        elif self.path.startswith('/api/nodes?'):
            time.sleep(12)
            data = json.dumps({'nodes': [], 'attention': [], 'summary': {}, 'areas': [], 'total': 0}).encode()
            code, kind = 200, 'application/json'
        else:
            data, code, kind = b'', 404, 'text/plain'
        try:
            self.send_response(code)
            self.send_header('Content-Type', kind)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except BrokenPipeError:
            pass

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
print(server.server_port, flush=True)
server.serve_forever()
