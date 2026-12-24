"""Whitelist the public telemetry protocol before sending to local Nanolytica."""
from functools import lru_cache
import http.client
import ipaddress
import json
from pathlib import Path
import re
import time
from urllib.parse import urlsplit
from uuid import UUID

from report import PAGES

EVENTS = {'article_click', 'search', 'rss_click', 'pwa_install', 'pwa_open',
          'offline_read', 'code_copy', 'code_expand'}
SOURCES = {'home', 'timeline', 'topics', 'library', 'search', 'sidebar',
           'pagination', 'article', 'offline'}
SENSITIVE = re.compile(r'^[0-9 +.-]+$|(?:\d[ .+-]*){7}|\d{5}|[a-z0-9]{18}|passw|token|secret|'
                       r'bearer|api[ -]?key|cookie|密码|密钥|手机|邮箱', re.I)
BOT = re.compile(r'googlebot|bingbot|yandex|baidu|duckduckbot|sogou|applebot|petalbot|'
                 r'gptbot|chatgpt-user|claudebot|anthropic|bytespider|perplexitybot|'
                 r'[a-z]{0,20}bot|crawl|spider|slurp|facebookexternalhit|headlesschrome', re.I)


@lru_cache(maxsize=2)
def articles(catalog):
    # The resolved filename changes on each atomic site deployment.
    return frozenset('/' + entry['slug'] + '/' for entry in json.loads(Path(catalog).read_bytes()))


def keyword(value):
    text = ' '.join(value.lower().split())
    if re.fullmatch(r'[\u3400-\u9fff a-z0-9+.#-]{2,24}', text) and not SENSITIVE.search(text):
        return text
    return '[redacted]'


def source(value):
    url = urlsplit(value)
    host = url.hostname or ''
    if (url.scheme in ('http', 'https') and host != 'sub2.org' and len(host) <= 253
            and re.fullmatch(r'(?:[a-z0-9-]+\.)+[a-z]{2,63}', host)):
        return url.scheme + '://' + host
    return ''


def sample_time(value):
    now = int(time.time())
    if type(value) is not int or not now - 7 * 86400 <= value <= now + 300:
        raise ValueError('Invalid timestamp')
    return value


def identifier(value):
    if not isinstance(value, str) or UUID(value).version != 4:
        raise ValueError('Invalid identifier')
    return str(UUID(value))


def payload(data, paths):
    path = data['path']
    if path not in paths and path not in PAGES:
        raise ValueError('Unknown page')
    result = dict(path=path, referrer=source(data.get('referrer', '')))
    if 'event_name' in data:
        event = data['event_name']
        if event not in EVENTS:
            raise ValueError('Unknown event')
        raw = data['props']
        props = dict(event_id=identifier(raw['event_id']), ts=str(sample_time(int(raw['ts']))))
        if event == 'article_click':
            if raw['target'] not in paths or raw['source'] not in SOURCES:
                raise ValueError('Invalid click')
            props.update(target=raw['target'], source=raw['source'])
        elif event == 'search':
            if not re.fullmatch(r'[0-9]{1,6}', raw['results']):
                raise ValueError('Invalid result count')
            props.update(query=keyword(raw['query']), results=str(int(raw['results'])))
        return dict(result, event_name=event, props=props)

    kind, seq = data['record_kind'], data['sample_seq']
    seconds, depth = data['duration_sec'], data['scroll_depth']
    if not (all(type(n) is int for n in (seconds, depth, seq)) and 0 <= depth <= 100 and (
            kind == 'pageview' and seconds == 0 and seq == 1 or
            kind == 'engagement' and 1 <= seconds <= 86400 and 2 <= seq <= 1000000)):
        raise ValueError('Invalid reading progress')
    screen = data.get('screen_size', '')
    if screen and not re.fullmatch(r'[0-9]{1,5}x[0-9]{1,5}', screen):
        raise ValueError('Invalid dimensions')
    return dict(result, page_id=identifier(data['page_id']), record_kind=kind, sample_seq=seq,
                sample_time=sample_time(data['sample_time']), duration_sec=seconds,
                scroll_depth=depth, screen_size=screen)


def collect(record, site, ip, agent):
    # Only the trusted local gateway supplies XFF. Go hashes it with the site salt.
    addr = str(ipaddress.ip_address(ip))
    body = json.dumps(dict(record, site_id=site, user_agent=agent[:512])).encode()
    upstream = http.client.HTTPConnection('127.0.0.1', 19481, timeout=2)
    try:
        upstream.request('POST', '/api/collect', body, {
            'Content-Type': 'application/json', 'X-Forwarded-For': addr,
        })
        return upstream.getresponse().status
    finally:
        upstream.close()
