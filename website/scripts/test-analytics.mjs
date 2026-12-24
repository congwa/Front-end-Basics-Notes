// Run after the Astro build. Exercise the actual browser bundle with a clock we
// can advance through backgrounding and idle periods without waiting on CI.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';

const assets = new URL('../dist/_astro/', import.meta.url);
const bundle = (await readdir(assets)).find(name => name.startsWith('Header.') && name.endsWith('.js'));
assert.ok(bundle, 'Build website before running analytics tests');
const code = await readFile(new URL(bundle, assets), 'utf8');

function page({ online = true, status = 204, dnt = '0', gpc = false } = {}) {
  let ms = 0;
  let top = 0;
  let heartbeat;
  let retry;
  const sent = [];
  const window = new EventTarget();
  const navigator = { onLine: online, doNotTrack: dnt, globalPrivacyControl: gpc, userAgent: 'test' };
  const article = Object.assign(new EventTarget(), {
    dataset: { note: 'backend/web-security' }, querySelectorAll: () => [],
    getBoundingClientRect: () => ({ height: 8000, top }),
  });
  const document = Object.assign(new EventTarget(), {
    referrer: 'https://example.org/from?code=private',
    querySelector: q => q === 'article[data-note]' ? article : null,
    getElementById: () => null, hasFocus: () => true, hidden: false,
  });
  class Storage {
    getItem(key) { return this[key] ?? null; }
    removeItem(key) { delete this[key]; }
    setItem(key, data) { this[key] = data; }
  }
  const localStorage = new Storage();
  window.setTimeout = fn => { retry = fn; return 1; };
  runInNewContext(code, {
    window, document, navigator, localStorage, AbortController, URL, crypto,
    location: new URL('https://sub2.org/backend/web-security/?secret=123#secret'),
    screen: { width: 1440, height: 900 }, innerHeight: 800,
    matchMedia: () => ({ matches: false }), MutationObserver: class { disconnect() {} },
    performance: { now: () => ms }, Date: { now: () => 1800000000000 + ms },
    setInterval: fn => { heartbeat = fn; return 1; }, clearInterval() {}, clearTimeout() {},
    fetch: async (endpoint, options) => {
      sent.push({ endpoint, options, body: JSON.parse(options.body) });
      return { status };
    },
  });
  return {
    sent, localStorage, fire: name => window.dispatchEvent(new Event(name)),
    scroll: y => { top = -y; window.dispatchEvent(new Event('scroll')); },
    advance: async seconds => { ms += seconds * 1000; heartbeat(); await setImmediate(); },
    retry: async () => { await setImmediate(); status = 204; retry?.(); await setImmediate(); },
    connect: () => { navigator.onLine = true; window.dispatchEvent(new Event('online')); },
  };
}

test('one view per document, cumulative focused seconds, idle cutoff, body depth', async () => {
  const p = page();
  await p.advance(30);
  p.fire('blur');
  p.fire('pagehide');
  await p.advance(300);
  p.fire('pageshow');
  await p.advance(40);
  await p.advance(50);
  p.fire('keydown');
  await p.advance(10);
  p.scroll(6400);
  p.scroll(0);
  p.fire('pagehide');
  await setImmediate();
  const rows = p.sent.map(r => r.body);
  assert.deepEqual(rows.map(r => r.duration_sec), [0, 30, 70, 90, 100, 100]);
  assert.deepEqual(rows.map(r => r.sample_seq), [1, 2, 3, 4, 5, 6]);
  assert.equal(rows.at(-1).scroll_depth, 90);
  assert.equal(rows.filter(r => r.record_kind === 'pageview').length, 1);
  assert.equal(new Set(rows.map(r => r.page_id)).size, 1);
  assert.equal(new Set(rows.map(r => r.sample_time)).size, 1);
  assert.equal(rows[0].referrer, 'https://example.org');
  assert.equal(rows[0].path, '/backend/web-security/');
  assert.equal(p.sent[0].endpoint, '/api/collect');
  assert.equal(p.sent[0].options.credentials, 'omit');
  assert.equal(p.sent[0].options.referrerPolicy, 'no-referrer');
});

test('offline heartbeats collapse, page and event IDs survive reconnect', async () => {
  const p = page({ online: false });
  await p.advance(30);
  await p.advance(30);
  assert.equal(p.sent.length, 0);
  assert.equal(Object.keys(p.localStorage).length, 3);
  p.connect();
  for (let i = 0; i < 3; i++) await p.retry();
  assert.equal(Object.keys(p.localStorage).length, 0);
  assert.equal(p.sent.find(r => r.body.record_kind === 'engagement').body.duration_sec, 60);
  assert.ok(p.sent.find(r => r.body.event_name === 'offline_read').body.props.event_id);
});

test('privacy signals and opting out elsewhere suppress both collection and replay', () => {
  for (const opts of [{ dnt: '1' }, { gpc: true }]) assert.equal(page(opts).sent.length, 0);
  const p = page({ online: false });
  p.localStorage.setItem('gouge:opt-out', '1');
  p.fire('storage');
  p.connect();
  assert.deepEqual(Object.keys(p.localStorage), ['gouge:opt-out']);
  assert.equal(p.sent.length, 0);
});

test('retry transient failures with unchanged payload, drop rejected input', async () => {
  for (const status of [429, 502, 400, 422]) {
    const p = page({ status });
    await p.retry();
    assert.equal(p.sent.length, [429, 502].includes(status) ? 2 : 1);
    assert.deepEqual(p.sent[0].body, p.sent.at(-1).body);
    assert.equal(Object.keys(p.localStorage).length, 0);
  }
});

test('bounded offline queue expires old entries and leaves reading position untouched', async () => {
  const p = page({ online: false });
  p.localStorage.setItem('sub2:position:backend/web-security', 'saved');
  for (let i = 0; i < 125; i++) p.fire('appinstalled');
  assert.equal(Object.keys(p.localStorage).length, 121);
  await p.advance(8 * 86400);
  p.connect();
  await p.retry();
  assert.equal(p.sent.length, 0);
  assert.deepEqual(Object.keys(p.localStorage), ['sub2:position:backend/web-security']);
});
