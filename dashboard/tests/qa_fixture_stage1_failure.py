"""Serve the dashboard with one successful API read followed by failures for UI QA."""

import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PAGE = Path(__file__).resolve().parents[1] / "public" / "index.html"
requests = 0


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        global requests
        if self.path == "/":
            data = PAGE.read_bytes()
            code, content_type = 200, "text/html; charset=utf-8"
        elif self.path.startswith("/api/dashboard"):
            requests += 1
            if requests == 1:
                now = int(time.time() * 1000)
                item = {"origin_node_id": "AURORA-PJUTS-02", "message_id": "failure-test-1", "ts": now, "received_at_ms": now, "source_type": "simulated", "values": {"lux_lamp": 777, "anomaly_detected": False}, "link": None}
                data = json.dumps({"latest": {"AURORA-PJUTS-01": {"measurement": None, "last_received_at_ms": None}, "AURORA-PJUTS-02": {"measurement": item, "last_received_at_ms": now}}, "history": [item], "history_has_more": False, "anomalies": [], "anomalies_has_more": False}).encode()
                code = 200
            else:
                data, code = b'{"status":"temporarily_unavailable"}', 503
            content_type = "application/json"
        else:
            data, code, content_type = b"", 404, "text/plain"
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
print(server.server_port, flush=True)
server.serve_forever()
