"""Tes worker.js lewat runner lokal (local/serve.mjs: Node 22.13+, D1 = node:sqlite). Tanpa Cloudflare, tanpa REDACTED_PRIVATE_VALUE.

Jalankan dari folder dashboard:  python -B tests/test_worker_local.py
Menguji kontrak ingest (201/200/409/400/401/413) dan perbaikan bug 2026-10-17 (lihat CHANGELOG-ERIL.md).
Catatan: ini BUKAN bukti perilaku Cloudflare/D1 asli (lihat bagian "Risiko" di CHANGELOG-ERIL.md).
"""

import json
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVE = ROOT / "local" / "serve.mjs"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


@unittest.skipUnless(shutil.which("node"), "Node.js tidak ada")
class WorkerLocal(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="aurora-worker-"))
        cls.port = free_port()
        cls.base = f"http://127.0.0.1:{cls.port}"
        vars_file = cls.tmp / ".dev.vars"
        cls.proc = subprocess.Popen(["node", str(SERVE), "--cloud-dir", str(ROOT), "--db", str(cls.tmp / "d1.sqlite3"),
                                     "--port", str(cls.port), "--vars", str(vars_file), "--reset"],
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        for _ in range(100):
            try:
                urllib.request.urlopen(cls.base + "/health", timeout=1).read()
                break
            except OSError:
                time.sleep(0.1)
        else:
            cls.proc.kill()
            raise RuntimeError(cls.proc.stdout.read())
        cls.vars = dict(l.split("=", 1) for l in vars_file.read_text().split())

    @classmethod
    def tearDownClass(cls):
        cls.proc.kill()
        cls.proc.wait(timeout=10)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def post(self, path, body, headers=None, raw=False):
        data = body if raw else json.dumps(body).encode()
        h = {"Content-Type": "application/json", "Authorization": "Bearer " + self.vars["INGEST_TOKEN"]}
        h.update(headers or {})
        req = urllib.request.Request(self.base + path, data=data, method="POST", headers=h)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            txt = e.read()
            try:
                return e.code, json.loads(txt)
            except ValueError:
                return e.code, {"raw": txt.decode("utf-8", "replace")}

    def msg(self, mid, **kw):
        m = {"schema_version": "0.1", "origin_node_id": "TES-01", "message_id": mid, "ts": int(time.time() * 1000),
             "source_type": "physical", "values": {"lux_ambient": 12.5}}
        m.update(kw)
        return m

    # --- kontrak yang sudah ada (tidak boleh berubah)
    def test_contract_stored_duplicate_conflict(self):
        m = self.msg("k-1")
        self.assertEqual(self.post("/api/telemetry", m), (201, {"status": "stored", "message_id": "k-1"}))
        self.assertEqual(self.post("/api/telemetry", m)[0], 200)
        m2 = dict(m, values={"lux_ambient": 99})
        self.assertEqual(self.post("/api/telemetry", m2)[0], 409)

    def test_contract_auth_and_invalid(self):
        self.assertEqual(self.post("/api/telemetry", self.msg("a-1"), {"Authorization": "Bearer salah"})[0], 401)
        self.assertEqual(self.post("/api/telemetry", self.msg("n-1", values={"x": None}))[0], 400)
        big = self.msg("b-1", link={"pad": "x" * 70000})
        self.assertIn(self.post("/api/telemetry", big)[0], (400, 413))

    # --- perbaikan bug
    def test_ts_far_future_rejected(self):
        code, body = self.post("/api/telemetry", self.msg("f-1", ts=9007199254740991))
        self.assertEqual(code, 400)
        self.assertIn("masa depan", body["detail"])

    def test_ts_slightly_future_ok(self):
        self.assertEqual(self.post("/api/telemetry", self.msg("f-2", ts=int(time.time() * 1000) + 3_600_000))[0], 201)

    def test_deep_link_rejected_with_400(self):
        base = json.dumps(self.msg("d-1"))[:-1]                  # tanpa "}" penutup
        raw = (base + ', "link": ' + '{"a":' * 9000 + '1' + '}' * 9000 + '}').encode()
        code, body = self.post("/api/telemetry", raw, raw=True)
        self.assertEqual(code, 400, body)
        shallow = {"a": {"b": {"c": 1}}}
        self.assertEqual(self.post("/api/telemetry", self.msg("d-2", link=shallow))[0], 201)

    def login(self, password, content_type="application/x-www-form-urlencoded", raw=None):
        data = raw if raw is not None else urllib.parse.urlencode({"password": password, "next": "/"}).encode()
        req = urllib.request.Request(self.base + "/login", data=data, method="POST",
                                     headers={"Origin": self.base, "Content-Type": content_type})
        try:
            r = urllib.request.build_opener(NoRedirect).open(req, timeout=10)
            return r.status
        except urllib.error.HTTPError as e:
            return e.code

    def test_login_bad_content_type_is_400_not_500(self):
        self.assertEqual(self.login("x", content_type="application/json", raw=b'{"password":"x"}'), 400)

    def test_login_lockout_resets_after_expiry(self):
        import sqlite3
        for _ in range(5):
            self.assertEqual(self.login("salah"), 401)
        self.assertEqual(self.login(self.vars["OPERATOR_PASSWORD"]), 401)  # masih diblokir: halaman login + pesan blokir
        db = sqlite3.connect(self.tmp / "d1.sqlite3")
        db.execute("UPDATE login_attempts SET blocked_until_ms=?", (int(time.time() * 1000) - 1,))
        db.commit()
        db.close()
        self.assertEqual(self.login("salah"), 401)                          # satu salah setelah blokir habis
        self.assertEqual(self.login(self.vars["OPERATOR_PASSWORD"]), 303)   # tidak langsung diblokir ulang

    def test_export_survives_extreme_but_valid_ts(self):
        self.assertEqual(self.post("/api/telemetry", self.msg("e-1", origin_node_id="TES-EXP", ts=1))[0], 201)
        code = self.login(self.vars["OPERATOR_PASSWORD"])
        self.assertIn(code, (200, 303))


if __name__ == "__main__":
    unittest.main(verbosity=1)
