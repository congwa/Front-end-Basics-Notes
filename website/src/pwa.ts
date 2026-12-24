// Keep the link usable in Safari and browsers that do not offer a native prompt.
interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let promptEvent: InstallEvent | undefined;
window.addEventListener('beforeinstallprompt', event => {
  if (!document.querySelector('a[data-install]')) return;
  event.preventDefault();
  promptEvent = event as InstallEvent;
});
window.addEventListener('appinstalled', () => {
  promptEvent = undefined;
  document.documentElement.dataset.installed = '';
});
for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-install]')) {
  link.addEventListener('click', async event => {
    if (!promptEvent || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const pending = promptEvent;
    promptEvent = undefined;
    try { await pending.prompt(); }
    catch { location.assign(link.href); }
  });
}

function syncConnection() {
  document.documentElement.toggleAttribute('data-offline', !navigator.onLine);
}
syncConnection();
window.addEventListener('online', syncConnection);
window.addEventListener('offline', syncConnection);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  const firstArticle = !sw.controller && document.querySelector('article[data-note]');
  sw.register('/sw.js', { updateViaCache: 'none' }).then(async registration => {
    if (firstArticle) (await sw.ready).active?.postMessage('save-first-article');
    // Refresh long-lived standalone windows on return, without reloading a reader.
    let checked = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && navigator.onLine && Date.now() - checked > 3600000) {
        checked = Date.now();
        registration.update().catch(() => {});
      }
    });
  }).catch(error => console.warn('离线阅读不可用', error));
}
