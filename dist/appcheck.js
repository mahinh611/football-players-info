// Turnstile as the Firebase App Check provider
import { initializeAppCheck, CustomProvider, getToken } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-app-check.js';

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

const log = (...a) => console.log('[appcheck]', ...a);

async function turnstileToken() {
  log('loading Turnstile');
  await loadTurnstile();
  log('Turnstile loaded, rendering widget');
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
        callback: token => { log('Turnstile solved'); resolve(token); },
        'error-callback': code => reject(new Error('Turnstile error ' + code))
      });
      setTimeout(() => reject(new Error('Turnstile gave no answer in 30s')), 30000);
    });
  } finally {
    if (id !== undefined) window.turnstile.remove(id);
    box.remove();
  }
}

export function startAppCheck(app) {
  log('started');
  const appCheck = initializeAppCheck(app, {
    provider: new CustomProvider({
      getToken: async () => {
        log('Firebase asked for a token');
        try {
          const token = await turnstileToken();
          const res = await fetch('/api/appcheck', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token })
          });
          log('server answered', res.status);
          if (!res.ok) throw new Error('App Check failed: ' + res.status);
          return await res.json();   // { token, expireTimeMillis }
        } catch (e) {
          console.error('[appcheck]', e.message);
          throw e;
        }
      }
    }),
    isTokenAutoRefreshEnabled: true
  });

  // ask for a token right away instead of waiting for Firebase
  getToken(appCheck)
    .then(() => log('token OK'))
    .catch(e => console.error('[appcheck] no token:', e.code, e.message));
}
