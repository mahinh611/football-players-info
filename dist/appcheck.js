// Turnstile as the Firebase App Check provider
import { initializeAppCheck, CustomProvider } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-app-check.js';

const SITE_KEY = '0x4AAAAAAEdl4V8hUX0FW16O';   // public Turnstile site key

function loadTurnstile() {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    if (!window.turnstile && !document.querySelector('script[src*="turnstile/v0/api.js"]')) {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      document.head.appendChild(s);
    }
    (function wait() {
      if (window.turnstile) return resolve();
      if (Date.now() - started > 15000) return reject(new Error('Turnstile did not load'));
      setTimeout(wait, 100);
    })();
  });
}

async function turnstileToken() {
  await loadTurnstile();
  // hidden unless Cloudflare needs the visitor to click
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:12px;bottom:90px;z-index:1000000';
  document.body.appendChild(box);
  let id;
  try {
    return await new Promise((resolve, reject) => {
      id = window.turnstile.render(box, {
        sitekey: SITE_KEY,
        action: 'appcheck',
        appearance: 'interaction-only',
        callback: resolve,
        'error-callback': () => reject(new Error('Turnstile failed'))
      });
    });
  } finally {
    if (id !== undefined) window.turnstile.remove(id);
    box.remove();
  }
}

export function startAppCheck(app) {
  initializeAppCheck(app, {
    provider: new CustomProvider({
      getToken: async () => {
        const res = await fetch('/api/appcheck', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: await turnstileToken() })
        });
        if (!res.ok) throw new Error('App Check failed: ' + res.status);
        return res.json();   // { token, expireTimeMillis }
      }
    }),
    isTokenAutoRefreshEnabled: true
  });
}
