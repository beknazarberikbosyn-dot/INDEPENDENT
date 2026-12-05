#!/usr/bin/env python3
"""Local test of the ElevenLabs microphone, without Supabase.

    python3 tools/stt_dev_server.py

It asks for the ElevenLabs key (the input is hidden; the key stays in memory, it is never written
to a file), serves the site at http://localhost:8000 and does the job of the Supabase function
«transcribe»: the recorded phrase goes to ElevenLabs Scribe, the text comes back to the page.
Every phrase is printed here: language, text, seconds.

The key can also come from the environment: ELEVENLABS_API_KEY=... python3 tools/stt_dev_server.py
Stop: Ctrl + C.
"""
import getpass
import http.server
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
import uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get("PORT", "8000"))
MODEL = os.environ.get("STT_MODEL", "scribe_v2")
UPSTREAM = os.environ.get("STT_UPSTREAM", "https://api.elevenlabs.io/v1/speech-to-text")
MAX_BYTES = 3_000_000

# the same key terms as the Supabase function
_ts = open(os.path.join(ROOT, "supabase", "functions", "transcribe", "index.ts"), encoding="utf-8").read()
KEYTERMS = re.findall(r'"([^"]+)"', _ts[_ts.index("const KEYTERMS = ["):_ts.index("].slice(")])[:95]


def multipart(fields, file_name, file_type, file_bytes):
    b = "----ind2" + uuid.uuid4().hex
    out = bytearray()
    for k, v in fields:
        out += f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    out += (f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{file_name}"\r\n'
            f"Content-Type: {file_type}\r\n\r\n").encode()
    out += file_bytes + f"\r\n--{b}--\r\n".encode()
    return bytes(out), "multipart/form-data; boundary=" + b


def scribe(key, audio, ctype, extras):
    ext = "m4a" if ("mp4" in ctype or "aac" in ctype) else "ogg" if "ogg" in ctype else "wav" if "wav" in ctype else "webm"
    fields = [("model_id", MODEL)]
    if extras:
        fields.append(("no_verbatim", "true"))
        fields += [("keyterms", k) for k in KEYTERMS]
    body, ct = multipart(fields, "speech." + ext, ctype, audio)
    req = urllib.request.Request(UPSTREAM, data=body, method="POST",
                                 headers={"xi-api-key": key, "Content-Type": ct})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


class Handler(http.server.SimpleHTTPRequestHandler):
    key = ""

    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def reply(self, code, ctype, body):
        b = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path.split("?")[0] == "/supabase-config.js":
            # the real settings, plus: recognition through this server
            real = open(os.path.join(ROOT, "supabase-config.js"), encoding="utf-8").read()
            extra = ('\nwindow.IND_SUPABASE = Object.assign({}, window.IND_SUPABASE, '
                     '{ sttUrl: "/functions/v1/transcribe", stt: "always" });\n')
            return self.reply(200, "application/javascript; charset=utf-8", real + extra)
        return super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/functions/v1/transcribe":
            return self.reply(404, "text/plain", "not found")
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BYTES:
            return self.reply(413, "application/json", '{"error":"too_large"}')
        audio = self.rfile.read(n)
        ctype = (self.headers.get("Content-Type") or "audio/webm").split(";")[0].strip()
        t0 = time.time()
        code, raw = scribe(self.key, audio, ctype, True)
        if code in (400, 422):
            print(f"  ElevenLabs не принял ключевые слова ({code}): {raw[:300].decode(errors='replace')}")
            print("  повторяю без них")
            code, raw = scribe(self.key, audio, ctype, False)
        secs = time.time() - t0
        if code != 200:
            msg = raw[:400].decode(errors="replace")
            print(f"✗ ошибка ElevenLabs {code} ({secs:.1f} с): {msg}")
            if code == 401:
                print("  Похоже, неверный ключ или у ключа нет доступа к Speech to Text.")
            return self.reply(429 if code == 429 else 502, "application/json",
                              json.dumps({"error": "limit" if code == 429 else "stt_failed"}))
        j = json.loads(raw)
        text = str(j.get("text") or "").strip()
        lang = str(j.get("language_code") or "")
        prob = j.get("language_probability")
        p = f", уверенность {prob:.0%}" if isinstance(prob, (int, float)) else ""
        print(f"✓ [{lang}{p}] «{text}»  — {len(audio) // 1024} КБ, {secs:.1f} с")
        return self.reply(200, "application/json; charset=utf-8",
                          json.dumps({"text": text, "lang": lang}, ensure_ascii=False))


def main():
    key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
    if not key:
        print("Вставьте ключ ElevenLabs и нажмите Enter (символы не видны — так и задумано):")
        key = getpass.getpass("> ").strip()
    if not key:
        sys.exit("Ключ не введён.")
    Handler.key = key
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"\nГотово. Откройте в Chrome: http://localhost:{PORT}")
    print("Нажмите микрофон и говорите — распознанные фразы будут появляться здесь.")
    print("Остановить: Ctrl + C\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nОстановлено.")


if __name__ == "__main__":
    main()
