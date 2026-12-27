#!/usr/bin/env python3
"""A stand-in for the reader's helper, for testing the apps without touching the real library.

Serves a site folder and a COPY of a data folder. It never draws anything.
  mock_helper.py SITE_DIR DATA_DIR [PORT]
"""
import json, os, re, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

SITE, DATA, PORT = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 8897
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml',
         '.png': 'image/png', '.webmanifest': 'application/manifest+json'}
CSP = ("default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; "
       "img-src 'self' blob: data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def reply(self, status, kind, data, **more):
        self.send_response(status)
        for k, v in {'content-type': kind, 'content-length': str(len(data)), 'cache-control': 'no-store', **more}.items():
            self.send_header(k.replace('_', '-'), v)
        self.end_headers()
        self.wfile.write(data)

    def json(self, v):
        self.reply(200, 'application/json', json.dumps(v).encode())

    def go(self):
        u = urlparse(self.path)
        p, q, m = u.path, parse_qs(u.query), self.command
        body = self.rfile.read(int(self.headers.get('content-length') or 0))
        if m != 'GET' and self.headers.get('origin'):
            return self.reply(403, 'text/plain', b'origin')
        if p == '/api/engines':
            return self.json({'claude': 'ready', 'codex': 'ready', 'agy': 'ready'})
        if p == '/api/db':
            path = q['path'][0]
            if not re.fullmatch(r'[\w/-]+', path):
                return self.reply(400, 'text/plain', b'path')
            f = os.path.join(DATA, 'db', path)
            if m == 'PUT':
                os.makedirs(os.path.dirname(f), exist_ok=True)
                with open(f + '.json', 'wb') as o:
                    o.write(body)
                return self.json({})
            if m == 'DELETE':
                if os.path.exists(f + '.json'):
                    os.remove(f + '.json')
                return self.json({})
            if q.get('list'):
                names = sorted(n for n in (os.listdir(f) if os.path.isdir(f) else []) if n.endswith('.json'))
                return self.json([{'id': n[:-5], 'data': json.load(open(os.path.join(f, n)))} for n in names])
            return self.json({'data': json.load(open(f + '.json')) if os.path.exists(f + '.json') else None})
        if p == '/api/work':
            return self.json({})
        if p == '/api/series':
            return self.json({'version': 1, 'groups': [], 'unlinked': [], 'books': [], 'needsAiDetect': False})
        if p == '/api/series/detect' or p == '/api/chat':
            return self.reply(503, 'text/plain', b'Not available in mock helper')
        if p.startswith('/api/work/'):
            return self.json({} if m == 'POST' else {'now': int(time.time() * 1000), 'scenes': [], 'gone': [], 'painting': {}, 'mem': {}, 'parts': 0, 'drawn': 0, 'found': 0, 'scanned': 0})
        if p.startswith('/pics/') and re.fullmatch(r'/pics/[\w-]{36}\.jpg', p):
            f = os.path.join(DATA, p[1:])
            return self.reply(200, 'image/jpeg', open(f, 'rb').read()) if os.path.exists(f) else self.reply(404, 'text/plain', b'no')
        n = 'index.html' if p == '/' else p[1:]
        f = os.path.join(SITE, n)
        if m != 'GET' or not re.fullmatch(r'[\w.-]+', n) or not os.path.exists(f):
            return self.reply(404, 'text/plain', b'Not found')
        data = open(f, 'rb').read()
        if n == 'index.html':
            data = data.replace(b'<script src="art.js">', b'<script src="client.js"></script><script src="art.js">', 1)
            return self.reply(200, TYPES['.html'], data, content_security_policy=CSP)
        self.reply(200, TYPES.get(os.path.splitext(n)[1], 'application/octet-stream'), data)

    do_GET = do_PUT = do_POST = do_DELETE = go

    def log_message(self, *a):
        print(self.command, self.path, a[1] if len(a) > 1 else '', flush=True)


ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
