/**
 * Registers the service worker that makes the hosted build installable and usable offline.
 * Only in production builds: the dev server has no sw.js and must never serve cached files.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((error: unknown) => {
      console.warn('Service worker registration failed', error);
    });
  });
}
