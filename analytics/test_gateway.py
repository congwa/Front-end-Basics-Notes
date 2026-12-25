"""Exercise the HTTP boundary with temporary keys, without production credentials."""
import http.client
from io import BytesIO
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from cryptography.hazmat.primitives.asymmetric import rsa
import jwt

import collector
from deploy.backup import backup
import server


class GatewayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.catalog = Path(self.tmp.name) / 'article-catalog.json'
        self.catalog.write_text('[{"slug":"docs/example","title":"测试标题"}]')
        self.gateway = server.Gateway(('127.0.0.1', 0), server.Handler)
        self.gateway.site = str(uuid4())
        self.gateway.access = server.Access('https://access.example', 'test-app', 'reader@example.org')
        self.gateway.reports = Mock()
        self.gateway.reports.load.return_value = b'{"summary":{}}'
        runner = threading.Thread(target=self.gateway.serve_forever, args=(0.01,), daemon=True)
        runner.start()
        self.addCleanup(self.gateway.server_close)
        self.addCleanup(self.gateway.shutdown)
        self.override = patch.object(server, 'CATALOG', self.catalog)
        self.override.start()
        self.addCleanup(self.override.stop)
        self.pv = dict(path='/docs/example/', page_id=str(uuid4()), sample_time=int(time.time()),
                       sample_seq=1, duration_sec=0, scroll_depth=5, record_kind='pageview')

    def request(self, path='/api/collect', data=None, host='sub2.org', **headers):
        conn = http.client.HTTPConnection(*self.gateway.server_address, timeout=2)
        try:
            base = {'Host': host, 'Origin': 'https://sub2.org', 'Content-Type': 'application/json',
                    'X-Real-IP': '192.0.2.20', 'User-Agent': 'Mozilla/5.0'}
            conn.request('POST' if data else 'GET', path, json.dumps(data) if data else None, base | headers)
            res = conn.getresponse()
            res.read()
            return res.status
        finally:
            conn.close()

    def test_only_verified_owner_has_access(self):
        now = int(time.time())
        claims = dict(iss='https://access.example', aud=['test-app'], exp=now + 300,
                      iat=now, email='reader@example.org')
        jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.key.public_key()))
        jwks = {'keys': [dict(jwk, kid='test')]}
        def stats(token, path='/api/report'):
            return self.request('/private' + path, host='stats.sub2.org', **{'Cf-Access-Jwt-Assertion': token})
        with patch.object(server, 'urlopen', return_value=BytesIO(json.dumps(jwks).encode())) as get:
            valid = jwt.encode(claims, self.key, algorithm='RS256', headers={'kid': 'test'})
            self.assertEqual(stats(valid), 200)
            self.assertEqual(stats(valid, '/'), 200)
            self.assertEqual(stats(valid, '/api/report?period=unknown'), 400)
            self.assertEqual(stats(valid, '/data/analytics.sqlite'), 404)
            self.assertEqual(self.request('/api/report'), 404)
            for change in (dict(email='other@example.org'), dict(iss='wrong'), dict(aud=['other']),
                           dict(exp=now - 5), dict(iat=now + 300)):
                bad = jwt.encode(claims | change, self.key, algorithm='RS256', headers={'kid': 'test'})
                self.assertEqual(stats(bad), 403)
            self.assertEqual(stats(''), 403)
            self.assertEqual(stats(valid[:-10] + 'incorrect'), 403)
            get.assert_called_once()
            self.gateway.reports.load.assert_called_once_with('7d', private=True)

    def test_public_endpoints_never_require_or_elevate_credentials(self):
        host = 'stats.sub2.org'
        for path in ('/', '/app.js', '/style.css'):
            self.assertEqual(self.request(path, host=host), 200)
            self.assertEqual(self.request('/private' + path, host=host), 403)
        self.assertEqual(self.request('/api/report?period=bad', host=host), 400)
        self.assertEqual(self.request('/api/report?private=1&period=today', host=host,
                                      **{'Cf-Access-Jwt-Assertion': 'irrelevant'}), 200)
        self.gateway.reports.load.assert_called_once_with('today', private=False)
        for path in ('/data/analytics.sqlite', '/nano.env', '/api/report/private', '/api/collect'):
            self.assertEqual(self.request(path, host=host), 404)

    def test_cache_separates_audiences_in_both_orders(self):
        with patch('report.build', return_value={'searches': ['personal']}) as build, \
             patch('report.public_report', return_value={'summary': {}}):
            for first in (True, False):
                reports = server.Reports(self.gateway.site)
                for private in (first, not first, first):
                    body = reports.load('7d', private=private)
                    self.assertEqual(b'personal' in body, private)
            self.assertEqual(build.call_count, 2)

    @patch.object(collector, 'collect', return_value=204)
    def test_collection_boundaries(self, collect):
        self.assertEqual(self.request(data=self.pv, DNT='1'), 204)
        self.assertEqual(self.request(data=self.pv, **{'Sec-GPC': '1'}), 204)
        self.assertEqual(self.request(data=self.pv, Origin='https://external.example'), 403)
        self.assertEqual(self.request(data=self.pv, host='stats.sub2.org'), 404)
        for item in (dict(path='/?token=secret'), dict(sample_seq=2), dict(scroll_depth=101),
                     dict(sample_time=int(time.time()) - 8 * 86400), dict(event_name='unknown')):
            self.assertEqual(self.request(data=self.pv | item), 400)
        collect.assert_not_called()
        self.assertEqual(self.request(data=dict(self.pv, site_id='injected', user_agent='x',
                                               referrer='https://github.com/secret?q=private')), 204)
        record, site, ip, agent = collect.call_args.args
        self.assertEqual(record, dict(self.pv, referrer='https://github.com', screen_size=''))
        self.assertEqual((site, ip, agent), (self.gateway.site, '192.0.2.20', 'Mozilla/5.0'))
        collect.side_effect = ConnectionError()
        self.assertEqual(self.request(data=self.pv), 503)

    def test_clicks_and_queries(self):
        props = dict(ts=str(int(time.time())), event_id=str(uuid4()))
        click = dict(event_name='article_click', path='/', props=dict(props, source='home', target='/docs/example/'))
        paths = collector.articles(self.catalog)
        self.assertEqual(collector.payload(click, paths)['props'], click['props'])
        click['props']['target'] += '?private'
        with self.assertRaises(ValueError):
            collector.payload(click, paths)
        self.assertEqual(collector.keyword(' Redis  锁 '), 'redis 锁')
        for text in ('reader@example.org', '138 0000 0000', 'api-key', '192.0.2.20', 'token', '密码'):
            self.assertEqual(collector.keyword(text), '[redacted]')
        self.assertEqual(collector.source('http://192.0.2.1'), '')

    def test_rotating_backup(self):
        target = Path(self.tmp.name) / 'archive'
        target.mkdir()
        for name in ('users.sqlite', 'analytics.sqlite'):
            db = sqlite3.connect(Path(self.tmp.name) / name)
            self.addCleanup(db.close)
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE demo AS SELECT 12 AS n')
        for _ in range(8):
            backup(target.parent, target)
        snapshots = sorted(target.iterdir())
        self.assertEqual(len(snapshots), 7)
        for name in ('users.sqlite', 'analytics.sqlite'):
            restored = sqlite3.connect(snapshots[-1] / name)
            self.addCleanup(restored.close)
            self.assertEqual(restored.execute('SELECT n FROM demo').fetchone(), (12,))
