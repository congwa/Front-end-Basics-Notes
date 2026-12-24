// Each pending item owns a key so two tabs cannot overwrite each other's queue.
// A new cumulative engagement snapshot supersedes the previous one for its page.
const prefix = 'gouge:pending:';
const limit = 120;
const maxAge = 7 * 86400_000;
const keys = () => Object.keys(localStorage).filter(key => key.startsWith(prefix)).sort();

export function discardPending() {
  for (const key of keys()) localStorage.removeItem(key);
}

export function createQueue(signal: AbortSignal, allowed: () => boolean) {
  let timer: number | undefined;
  let delay = 1000;
  const sending = new Set<string>();
  const active = () => !signal.aborted && navigator.onLine && allowed();

  function pending() {
    const items = keys();
    const cutoff = Date.now() - maxAge;
    return items.filter((key, i) => {
      if (i >= items.length - limit && Number(key.split(':')[2]) >= cutoff) return true;
      localStorage.removeItem(key);
      return false;
    });
  }

  function retry(ms: number) {
    if (!active() || timer !== undefined) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      const key = pending().find(item => !sending.has(item));
      const data = key && localStorage.getItem(key);
      if (key && data) void send(key, data);
    }, ms);
  }

  async function send(key: string, body: string) {
    if (!active() || sending.has(key)) return;
    sending.add(key);
    try {
      const response = await fetch('/api/collect', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        redirect: 'error', keepalive: true, signal,
      });
      // Discard explicitly rejected payloads. A network error, rate limit or
      // service outage must leave the original sample ID and time untouched.
      if (![204, 400, 413, 422].includes(response.status)) throw new Error();
      if (localStorage.getItem(key) === body) localStorage.removeItem(key);
      delay = 1000;
      retry(300);
    } catch {
      retry(delay);
      delay = Math.min(delay * 2, 60_000);
    } finally {
      sending.delete(key);
    }
  }

  window.addEventListener('online', () => retry(0), { signal });
  window.addEventListener('pageshow', () => retry(1000), { signal });
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  retry(1000);

  return (id: string, payload: object) => {
    if (!allowed() || signal.aborted) return;
    const body = JSON.stringify(payload);
    const key = prefix + id;
    try {
      localStorage.setItem(key, body);
      pending();
    } catch { /* Full local storage still permits a direct POST. */ }
    void send(key, body);
  };
}
