// POST /api/appcheck : verify Turnstile, then return a Firebase App Check token.
// Secrets needed: TURNSTILE_SECRET_KEY, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
const PROJECT_NUMBER = '970731311996';
const APP_ID = '1:970731311996:web:ffbe48973c5ccea73a0af9';

const reply = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});

const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const encode = obj => b64url(new TextEncoder().encode(JSON.stringify(obj)));

async function signJwt(claims, pem) {
  const body = pem.replace(/\\n/g, '\n').replace(/-----[^-]+-----|\s|"/g, '');
  const der = Uint8Array.from(atob(body), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const data = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(data));
  return `${data}.${b64url(sig)}`;
}

export async function onRequestPost({ request, env }) {
  try {
    const { token } = await request.json();
    if (!token || !env.TURNSTILE_SECRET_KEY) return reply({ error: 'Rejected' }, 403);

    // 1. Verify Turnstile
    const form = new FormData();
    form.append('secret', env.TURNSTILE_SECRET_KEY);
    form.append('response', token);
    const check = await (await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',
      { method: 'POST', body: form })).json();
    if (!check.success || check.action !== 'appcheck' ||
        check.hostname !== new URL(request.url).hostname) {
      return reply({ error: 'Rejected' }, 403);
    }

    const email = env.FIREBASE_CLIENT_EMAIL;
    const now = Math.floor(Date.now() / 1000);

    // 2. Log in to Google as the service account
    const assertion = await signJwt({
      iss: email, scope: 'https://www.googleapis.com/auth/firebase',
      aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 300
    }, env.FIREBASE_PRIVATE_KEY);
    const auth = await (await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
    })).json();
    if (!auth.access_token) throw new Error('Google sign-in failed: ' + auth.error);

    // 3. Exchange a signed custom token for an App Check token
    const customToken = await signJwt({
      iss: email, sub: email, app_id: APP_ID,
      aud: 'https://firebaseappcheck.googleapis.com/google.firebase.appcheck.v1.TokenExchangeService',
      iat: now, exp: now + 300
    }, env.FIREBASE_PRIVATE_KEY);
    const res = await fetch(
      `https://firebaseappcheck.googleapis.com/v1/projects/${PROJECT_NUMBER}/apps/${APP_ID}:exchangeCustomToken`,
      { method: 'POST',
        headers: { Authorization: `Bearer ${auth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ customToken }) });
    const out = await res.json();
    if (!res.ok) throw new Error('Exchange failed: ' + out.error?.message);

    return reply({ token: out.token, expireTimeMillis: Date.now() + parseFloat(out.ttl) * 1000 });
  } catch (e) {
    console.error(e.message);
    return reply({ error: 'Server error' }, 500);
  }
}
