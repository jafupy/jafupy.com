export async function setupPwa(production) {
  const root = document.documentElement;
  // Installation is handled by the browser, without adding terminal chrome.
  window.addEventListener('keydown', () => {
    void navigator.storage?.persist?.().catch(() => {});
  }, { once: true });
  if (!production || !('serviceWorker' in navigator)) {
    root.dataset.offline = production ? 'unavailable' : 'development';
    return;
  }
  root.dataset.offline = 'downloading';
  navigator.serviceWorker.addEventListener('message', event => {
    if (['TTY_OFFLINE_READY', 'TTY_OFFLINE_STATUS'].includes(event.data?.type)) {
      root.dataset.offline = event.data.offlineReady ? 'ready' : 'downloading';
    }
  });
  try {
    const registration = await navigator.serviceWorker.register('/tty/sw.js', {
      scope: '/tty/', updateViaCache: 'none',
    });
    function observeInstallation() {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'redundant') root.dataset.offline = 'error';
      });
    }
    observeInstallation();
    registration.addEventListener('updatefound', observeInstallation);
    const ready = await navigator.serviceWorker.ready;
    ready.active?.postMessage({ type: 'TTY_GET_STATUS' });
  } catch (error) {
    root.dataset.offline = 'error';
    console.error('TTY offline setup failed:', error);
  }
}
