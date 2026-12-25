import { createQueue, discardPending } from './analytics-queue';

const optOut = 'gouge:opt-out';
const article = document.querySelector<HTMLElement>('article[data-note]');
const sections: Record<string, string> = {
  '/': 'home', '/timeline/': 'timeline', '/topics/': 'topics',
  '/library/': 'library', '/offline/': 'offline',
};
// Never use an arbitrary request path (including 404s or offline fallbacks).
const path = article ? '/' + article.dataset.note + '/' : location.pathname;
const now = () => Math.floor(Date.now() / 1000);
const automated = navigator.webdriver || /bot\b|crawler|spider|headlesschrome/i.test(navigator.userAgent);

function privacySignal() {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const win = window as Window & { doNotTrack?: string };
  return nav.globalPrivacyControl || [nav.doNotTrack, win.doNotTrack].some(v => v === '1' || v === 'yes');
}

function allowed() {
  try { return !privacySignal() && !localStorage.getItem(optOut); }
  catch { return false; }
}

function referrer() {
  try {
    const url = new URL(document.referrer);
    if (url.origin !== location.origin && /^https?:$/.test(url.protocol)
      && !/^[\d.]+$|:/.test(url.hostname)) return url.origin;
  } catch { /* Direct visit. */ }
  return '';
}

function safeQuery(input: string) {
  const text = input.trim().toLowerCase().replace(/\s+/g, ' ');
  const sensitive = /^[0-9 +.-]+$|(?:\d[ .+-]*){7}|\d{5}|[a-z0-9]{18}|passw|token|secret|bearer|api[ -]?key|cookie|密码|密钥|手机|邮箱/i;
  return /^[\p{Script=Han}a-zA-Z0-9 +.#-]{2,24}$/u.test(text) && !sensitive.test(text)
    ? text : '[redacted]';
}

type EventName = 'search' | 'article_click' | 'pwa_open' | 'pwa_install' |
  'offline_read' | 'rss_click' | 'code_copy' | 'code_expand';
type Track = (name: EventName, props?: Record<string, string>) => void;

function searchTracking(track: Track, signal: AbortSignal) {
  const search = document.querySelector('site-search');
  if (!search) return;
  let timer: number;
  let last = '';
  function report() {
    const query = search!.querySelector<HTMLInputElement>('.pagefind-ui__search-input')?.value.trim();
    const message = search!.querySelector('.pagefind-ui__message')?.textContent || '';
    if (!query || query === last || !message.includes('“' + query + '”')) return;
    // Only final Pagefind result messages qualify. Ignore loading, errors and
    // outdated results while the reader is typing or composing Chinese text.
    const results = message.match(/共\s*(\d+)\s*条结果/)?.[1] ??
      (message.startsWith('没有找到') ? '0' : undefined);
    if (results === undefined) return;
    last = query;
    track('search', { query: safeQuery(query), results });
  }
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = window.setTimeout(report, 650);
  });
  observer.observe(search, { childList: true, characterData: true, subtree: true });
  search.addEventListener('input', event => {
    if (!(event.target as HTMLInputElement).value) last = '';
  }, { signal });
  search.addEventListener('close', () => { report(); last = ''; clearTimeout(timer); }, { signal, capture: true });
  signal.addEventListener('abort', () => { observer.disconnect(); clearTimeout(timer); }, { once: true });
  return report;
}

function interactions(track: Track, signal: AbortSignal) {
  const reportSearch = searchTracking(track, signal);
  function linkClick(event: MouseEvent) {
    if (event.button > 1 || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    if (!link || link.origin !== location.origin) return;
    const target = link.pathname;
    if (target === '/rss.xml') return track('rss_click');
    if (!/^\/(?:[a-z0-9-]+\/)+$/.test(target) || sections[target]) return;
    let source = sections[path] || 'article';
    if (link.closest('site-search')) {
      reportSearch?.();
      source = 'search';
    } else if (target === path) return;
    else if (link.closest('.sidebar')) source = 'sidebar';
    else if (link.closest('.pagination-links')) source = 'pagination';
    track('article_click', { source, target });
  }
  document.addEventListener('click', linkClick, { signal, capture: true });
  document.addEventListener('auxclick', linkClick, { signal, capture: true });
  window.addEventListener('appinstalled', () => track('pwa_install'), { signal });
  if (matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone) track('pwa_open');
  if (!article) return;
  if (!navigator.onLine) track('offline_read');
  article.addEventListener('toggle', event => {
    if (event.target instanceof HTMLDetailsElement && event.target.matches('.code-fold[open]')) track('code_expand');
  }, { signal, capture: true });
  // Expressive Code inserts .feedback only on success. Never read clipboard text.
  const copies = new MutationObserver(records => {
    for (const record of records) {
      if ([...record.addedNodes].some(node => node instanceof Element && node.matches('.feedback'))) track('code_copy');
    }
  });
  for (const copy of article.querySelectorAll('.expressive-code .copy')) {
    copies.observe(copy, { childList: true, subtree: true });
  }
  signal.addEventListener('abort', () => copies.disconnect(), { once: true });
}

function start(signal: AbortSignal) {
  const enqueue = createQueue(signal, allowed);
  const base = { path, referrer: referrer() };
  const page_id = crypto.randomUUID();
  const sample_time = now();
  let seq = 0;
  let elapsed = 0;
  let lastUpdate = performance.now();
  let lastInput = lastUpdate;
  let active = !document.hidden && document.hasFocus();
  let depth = 0;
  let signature = '';

  function measure() {
    if (!article || !active) return;
    const { top, height } = article.getBoundingClientRect();
    if (height > 0) depth = Math.max(depth, Math.min(100, Math.floor((innerHeight - top) * 100 / height)));
  }
  function tick() {
    const time = performance.now();
    if (active) elapsed += Math.max(0, Math.min(time, lastInput + 60_000) - lastUpdate);
    lastUpdate = time;
  }
  function snapshot() {
    tick();
    measure();
    const duration_sec = Math.min(86400, Math.floor(elapsed / 1000));
    const record_kind = seq ? 'engagement' : 'pageview';
    const next = duration_sec + '/' + depth;
    if (next === signature || (seq && !duration_sec)) return;
    signature = next;
    enqueue(sample_time * 1000 + ':' + page_id + ':' + (seq ? '2' : '1'), {
      ...base, page_id, sample_time, sample_seq: ++seq, record_kind, duration_sec, scroll_depth: depth,
      screen_size: screen.width + 'x' + screen.height,
    });
  }
  function pause() {
    if (active) snapshot();
    active = false;
  }
  function resume() {
    if (active || document.hidden || !document.hasFocus()) return;
    active = true;
    lastUpdate = lastInput = performance.now();
    measure();
  }
  function activity() {
    if (!active) return;
    tick();
    lastInput = lastUpdate;
  }
  const passive = { signal, passive: true };
  for (const name of ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel']) {
    window.addEventListener(name, activity, passive);
  }
  window.addEventListener('scroll', () => {
    activity();
    const previous = depth;
    measure();
    if (previous < 90 && depth >= 90) snapshot();
  }, passive);
  window.addEventListener('blur', pause, { signal });
  window.addEventListener('focus', resume, { signal });
  window.addEventListener('pagehide', pause, { signal });
  window.addEventListener('pageshow', resume, { signal });
  document.addEventListener('visibilitychange', () => document.hidden ? pause() : resume(), { signal });
  const timer = setInterval(() => { if (active) snapshot(); }, 30_000);
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  snapshot();
  interactions((event_name, props) => {
    const event_id = crypto.randomUUID();
    enqueue(Date.now() + ':' + event_id, {
      ...base, event_name, props: { ...props, event_id, ts: String(now()) }, duration_sec: 0, scroll_depth: 0,
    });
  }, signal);
}

const action = document.getElementById('privacy-action');
const status = document.getElementById('privacy-status');
let session: AbortController | undefined;
function sync() {
  const enabled = allowed();
  if (!enabled) {
    session?.abort();
    session = undefined;
    try { discardPending(); } catch { /* Site storage blocked. */ }
  }
  if (action && status) {
    action.hidden = !!privacySignal();
    status.textContent = privacySignal() ? '已遵循浏览器的隐私设置，不统计你的访问。'
      : enabled ? '当前浏览器已参与统计。' : '已排除当前浏览器的访问。';
    action.textContent = enabled ? '排除我的访问' : '恢复统计';
  }
  if (enabled && !session && !automated && import.meta.env.PROD && (article || sections[path])) {
    session = new AbortController();
    start(session.signal);
  }
}
action?.addEventListener('click', event => {
  event.preventDefault();
  try {
    if (allowed()) localStorage.setItem(optOut, '1');
    else localStorage.removeItem(optOut);
    sync();
  } catch {
    if (status) status.textContent = '浏览器禁止保存设置，访问已排除。';
  }
});
action?.addEventListener('keydown', event => {
  if (event.key === ' ') { event.preventDefault(); action.click(); }
});
window.addEventListener('storage', event => { if (!event.key || event.key === optOut) sync(); });
window.addEventListener('pageshow', sync);
sync();
