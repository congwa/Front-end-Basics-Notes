"""Loopback gateway for public totals and owner-only reading details."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import http.client
import json
import os
from pathlib import Path
import sqlite3
import threading
import time
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen
from uuid import UUID

import jwt

import collector
import report

ROOT = Path(__file__).resolve().parent
CATALOG = Path('/opt/sub2-notes/current/article-catalog.json')
DB = ROOT / 'data/analytics.sqlite'
ASSETS = {'/': ('index.html', 'text/html'), '/app.js': ('app.js', 'text/javascript'),
          '/style.css': ('style.css', 'text/css')}
PERIODS = {'today', 'yesterday', '7d', '30d'}


class Access:
    def __init__(self, issuer, audience, email):
        self.issuer = issuer
        self.audience = audience
        self.email = email.casefold()
        self.lock = threading.Lock()
        self.keys = {}
        self.fetched = float('-inf')

    def authorized(self, token):
        if not token or not self.audience or not self.email:
            return False
        try:
            header = jwt.get_unverified_header(token)
            kid = header.get('kid')
            if not isinstance(kid, str) or header.get('alg') != 'RS256':
                return False
            with self.lock:
                age = time.monotonic() - self.fetched
                if age > 3600 or (kid not in self.keys and age > 60):
                    with urlopen(self.issuer + '/cdn-cgi/access/certs', timeout=4) as response:
                        jwks = jwt.PyJWKSet.from_dict(json.load(response))
                    self.keys = {k.key_id: k.key for k in jwks.keys if k.key_type == 'RSA'}
                    self.fetched = time.monotonic()
                key = self.keys[kid]
            claims = jwt.decode(token, key, algorithms=['RS256'], issuer=self.issuer,
                                audience=self.audience, options={'require': ['exp', 'iat', 'email']})
            return claims['email'].casefold() == self.email
        except (jwt.PyJWTError, OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
            return False


class Reports:
    def __init__(self, site):
        self.site = site
        self.cache = {}
        self.lock = threading.Lock()

    def load(self, period, *, private=False):
        # One DB snapshot, two separate payloads. Public requests always get
        # the allowlisted projection, including after a private cache warmup.
        with self.lock:
            catalog = CATALOG.resolve(strict=True)
            previous, expiry, public_body, private_body = self.cache.get(period, (None, 0, None, None))
            if catalog != previous or time.monotonic() >= expiry:
                result = report.build(DB, catalog, self.site, period)
                public_body = json.dumps(report.public_report(result), ensure_ascii=False, separators=(',', ':')).encode()
                private_body = json.dumps(result, ensure_ascii=False, separators=(',', ':')).encode()
                self.cache[period] = (catalog, time.monotonic() + 15, public_body, private_body)
            return private_body if private else public_body


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Do not log URLs, assertions or client addresses.

    def respond(self, status, body=b'', mime='text/plain'):
        self.send_response(status)
        self.send_header('Content-Type', mime + '; charset=utf-8')
        self.send_header('Cache-Control', 'private, no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if body and self.command != 'HEAD':
            self.wfile.write(body)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if self.headers.get('Host') != 'stats.sub2.org':
            return self.respond(404)
        url = urlsplit(self.path)
        private = url.path.startswith('/private/')
        path = url.path
        if private:
            if not self.server.access.authorized(self.headers.get('Cf-Access-Jwt-Assertion')):
                return self.respond(403)
            path = path.removeprefix('/private')
        try:
            if path in ASSETS:
                name, mime = ASSETS[path]
                return self.respond(200, (ROOT / 'ui' / name).read_bytes(), mime)
            if path == '/api/report':
                period = parse_qs(url.query).get('period', ['7d'])[0]
                if period not in PERIODS:
                    return self.respond(400)
                return self.respond(200, self.server.reports.load(period, private=private), 'application/json')
        except (OSError, sqlite3.Error, ValueError, KeyError):
            return self.respond(503)
        return self.respond(404)

    def do_POST(self):
        if self.headers.get('Host') != 'sub2.org' or self.path not in ('/api/collect', '/bot'):
            return self.respond(404)
        if self.headers.get('DNT') == '1' or self.headers.get('Sec-GPC') == '1':
            return self.respond(204)
        try:
            agent = self.headers.get('User-Agent', '')
            bot = collector.BOT.search(agent)
            paths = collector.articles(CATALOG.resolve(strict=True))
            if self.path == '/bot':
                path = self.headers.get('X-Page')
                if not bot or (path not in paths and path not in report.PAGES):
                    return self.respond(204)
                record = {'path': path}
                agent = bot.group(0)
            else:
                if self.headers.get('Origin') != 'https://sub2.org':
                    return self.respond(403)
                if self.headers.get_content_type() != 'application/json':
                    return self.respond(415)
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 4096:
                    return self.respond(413)
                record = collector.payload(json.loads(self.rfile.read(length)), paths)
                if bot:  # Already counted by the HTML request mirror.
                    return self.respond(204)
            status = collector.collect(record, self.server.site, self.headers['X-Real-IP'], agent)
        except (ValueError, TypeError, KeyError, AttributeError, RecursionError, OverflowError):
            return self.respond(400)
        except (OSError, http.client.HTTPException):
            return self.respond(503)
        return self.respond(status)


class Gateway(ThreadingHTTPServer):
    slots = threading.BoundedSemaphore(10)

    def process_request(self, request, address):
        request.settimeout(12)
        if not self.slots.acquire(False):
            self.shutdown_request(request)
            return
        super().process_request(request, address)

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()


if __name__ == '__main__':
    with Gateway(('127.0.0.1', 19482), Handler) as server:
        server.site = str(UUID(os.environ['SITE_ID']))
        server.access = Access(os.environ['ACCESS_ISSUER'], os.environ['ACCESS_AUD'], os.environ['ACCESS_EMAIL'])
        server.reports = Reports(server.site)
        server.serve_forever()
