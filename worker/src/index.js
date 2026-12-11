// Wdrożenie: każdy push zmieniający worker/** uruchamia workflow „Serwer (Cloudflare Worker)”.
// Cloudflare Worker konwertera: logowanie hasłem, zapis pracy w KV, AI (Gemini) z kluczem po stronie serwera.
//
// Sekrety (wrangler secret / GitHub Actions): APP_USER, APP_PASSWORD, GEMINI_API_KEY, opcjonalnie SESSION_SECRET
// Zmienne (wrangler.toml): ALLOWED_ORIGINS, GEMINI_MODEL, AI_DAILY_LIMIT
// KV: STORE
//
// API (wszystko poza /login wymaga nagłówka Authorization: Bearer <token>):
//   POST   /login            {user, password}      → {token, expires, user}
//   GET    /me                                      → {ok, user, ai:{used,limit}}
//   GET    /books                                   → [{key, size, updated}]
//   GET    /books/:key                              → bajty (gzip JSON śpiewnika, tak jak zapisała strona)
//   PUT    /books/:key       bajty                  → {ok, updated}
//   DELETE /books/:key                              → {ok}
//   POST   /ai               {title,num,pres,raw}   → {title, number, chunks:[{name,text}]}
//   POST   /triage           {book, items:[…]}      → {items:[{id, kind, action, target, dupOf, reason}]}
//   POST   /split            {title,num,pres,raw}   → {songs:[{title, number, chunks}]}

const enc = new TextEncoder();
const TOKEN_DAYS = 30;
const MAX_BOOK_BYTES = 24 * 1024 * 1024;

export default {
  async fetch(req, env) {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(req, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      const status = e.status || 500;
      return json({ error: status === 500 ? 'Błąd serwera' : e.message }, status, cors);
    }
  },
};

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const ok = allowed.includes('*') || allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : (allowed[0] || ''),
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
const fail = (status, message) => Object.assign(new Error(message), { status });

async function route(req, env) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (!env.APP_PASSWORD) throw fail(500, 'Brak sekretu APP_PASSWORD');

  if (path === '/login' && req.method === 'POST') return login(req, env);
  if (path === '/' && req.method === 'GET') return json({ name: 'visiobible-konwerter', ok: true });

  await auth(req, env);

  if (path === '/me') return json({ ok: true, user: env.APP_USER || '', ai: await aiUsage(env) });
  if (path === '/books' && req.method === 'GET') {
    const list = await env.STORE.list({ prefix: 'book:' });
    return json(list.keys.map(k => ({ key: decodeURIComponent(k.name.slice(5)), ...(k.metadata || {}) })));
  }
  const m = path.match(/^\/books\/(.+)$/);
  if (m) {
    const key = 'book:' + encodeURIComponent(decodeURIComponent(m[1]));
    if (req.method === 'GET') {
      const v = await env.STORE.get(key, 'arrayBuffer');
      if (!v) throw fail(404, 'Nie ma takiego śpiewnika');
      return new Response(v, { headers: { 'Content-Type': 'application/octet-stream' } });
    }
    if (req.method === 'PUT') {
      const body = await req.arrayBuffer();
      if (body.byteLength > MAX_BOOK_BYTES) throw fail(413, 'Śpiewnik jest za duży do zapisania');
      const updated = new Date().toISOString();
      await env.STORE.put(key, body, { metadata: { size: body.byteLength, updated } });
      return json({ ok: true, updated });
    }
    if (req.method === 'DELETE') { await env.STORE.delete(key); return json({ ok: true }); }
  }
  if (path === '/ai' && req.method === 'POST') return ai(req, env);
  if (path === '/triage' && req.method === 'POST') return triage(req, env);
  if (path === '/split' && req.method === 'POST') return split(req, env);
  throw fail(404, 'Nie znaleziono');
}

/* ---------- logowanie ---------- */
async function hmac(secret, data) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const secretOf = env => env.SESSION_SECRET || ('vb|' + env.APP_PASSWORD);

async function safeEqual(a, b) {
  // porównanie skrótów – stały czas niezależnie od długości
  const [x, y] = await Promise.all([a, b].map(s => crypto.subtle.digest('SHA-256', enc.encode(String(s)))));
  const X = new Uint8Array(x), Y = new Uint8Array(y); let d = 0;
  for (let i = 0; i < X.length; i++) d |= X[i] ^ Y[i];
  return d === 0;
}

async function login(req, env) {
  const ip = req.headers.get('CF-Connecting-IP') || 'x';
  const lockKey = 'fail:' + ip;
  const fails = +(await env.STORE.get(lockKey)) || 0;
  if (fails >= 10) throw fail(429, 'Za dużo nieudanych prób. Spróbuj za godzinę.');
  let body = {};
  try { body = await req.json(); } catch { /* puste */ }
  const userOk = !env.APP_USER || String(body.user || '').trim().toLowerCase() === env.APP_USER.trim().toLowerCase();
  const passOk = await safeEqual(body.password || '', env.APP_PASSWORD);
  if (!userOk || !passOk) {
    await env.STORE.put(lockKey, String(fails + 1), { expirationTtl: 3600 });
    throw fail(401, 'Nieprawidłowy użytkownik lub hasło');
  }
  const exp = Date.now() + TOKEN_DAYS * 864e5;
  const payload = 'v1.' + exp;
  return json({ token: payload + '.' + await hmac(secretOf(env), payload), expires: exp, user: env.APP_USER || '' });
}

async function auth(req, env) {
  const t = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const [v, exp, sig] = t.split('.');
  if (v !== 'v1' || !exp || !sig || +exp < Date.now()) throw fail(401, 'Zaloguj się ponownie');
  if (!(await safeEqual(sig, await hmac(secretOf(env), v + '.' + exp)))) throw fail(401, 'Zaloguj się ponownie');
}

/* ---------- AI ---------- */
const today = () => new Date().toISOString().slice(0, 10);
async function aiUsage(env) {
  return { used: +(await env.STORE.get('ai:' + today())) || 0, limit: +env.AI_DAILY_LIMIT || 500 };
}

const PROMPT = `Jesteś ekspertem od przygotowywania pieśni chrześcijańskich do wyświetlania na rzutniku (program VisioBible).
Dostajesz pieśń w formacie OpenSong. Zwróć WYŁĄCZNIE JSON: {"title":string,"number":string,"chunks":[{"name":string,"text":string}]}.
Zasady:
- "chunks" to części w kolejności wyświetlania (refren powtarzaj tyle razy, ile jest śpiewany). Kolejność z pola presentation ma pierwszeństwo; jeśli go brak, ułóż: zwrotka, refren, zwrotka, refren…
- Nazwy części tylko z listy: "Zwrotka 1", "Zwrotka 2"…, "Refren" (albo "Refren 1", "Refren 2", gdy jest kilka różnych), "Most", "Solo", "Wejście", "Zakończenie".
- Usuń akordy (wiersze zaczynające się kropką), komentarze, znaczniki [..] i etykiety typu "Ref.:". Zachowaj oznaczenia powtórzeń typu "/ ... / x2".
- Podziel tekst na wersy tak, jak się je śpiewa (zwykle 3–8 słów; nowy wers zwykle zaczyna się wielką literą). Wersy rozdzielaj znakiem \\n. Nie zmieniaj słów ani pisowni.
- Jeśli tytuł zawiera numer pieśni, przenieś go do "number", a tytuł zostaw bez numeru. "number" zawiera same cyfry albo jest pusty.`;

async function gemini(env, text) {
  if (!env.GEMINI_API_KEY) throw fail(503, 'Na serwerze nie ustawiono klucza Gemini');
  const use = await aiUsage(env);
  if (use.used >= use.limit) throw fail(429, `Wyczerpano dzienny limit AI (${use.limit})`);
  const model = env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } }),
  });
  await env.STORE.put('ai:' + today(), String(use.used + 1), { expirationTtl: 3 * 86400 });
  if (!r.ok) throw fail(502, 'Gemini: ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  const out = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
  try { return JSON.parse(out.replace(/^```(json)?\s*|\s*```$/g, '')); } catch { throw fail(502, 'Gemini zwrócił nieczytelną odpowiedź'); }
}
const cleanChunks = cs => (Array.isArray(cs) ? cs : []).map(c => ({ name: String(c.name || 'Zwrotka'), text: String(c.text || '').replace(/\r/g, '').trim() })).filter(c => c.text);

const TRIAGE = `Porządkujesz śpiewnik kościoła zaimportowany z programu OpenSong. Trafiły do niego także rzeczy, które nie są pieśniami.
Dla KAŻDEJ pozycji z listy zwróć ocenę. Zwróć WYŁĄCZNIE JSON: {"items":[{"id":string,"kind":string,"action":string,"dupOf":string,"reason":string}]}.
kind – jedno z: "piesn", "ogloszenie" (informacje, zaproszenia, plan nabożeństwa, powitanie), "odliczanie" (timer, slajd startowy/końcowy), "czytanie" (fragment Biblii, werset), "modlitwa" (modlitwa, liturgia, wyznanie wiary), "smiec" (test, pusty, przypadkowy tekst).
action – jedno z:
 "zostaw" – poprawna pieśń, nic nie trzeba robić,
 "przenies" – to nie jest pieśń (ogłoszenie, odliczanie, czytanie, modlitwa) – przenieść do osobnego śpiewnika „Inne”,
 "usun" – śmieć/test/pusta pozycja bez wartości,
 "duplikat" – ta sama pieśń co inna pozycja z listy (wpisz jej id w "dupOf"); oznacz jako duplikat gorszą wersję (krótszą, z błędami, z dopiskiem typu "v2", "stara"), lepszą zostaw,
 "podziel" – w jednej pozycji jest kilka różnych pieśni,
 "popraw" – pieśń, ale tekst/układ wygląda na zepsuty (wszystko w jednym bloku, pomieszane części, brak podziału na wersy).
reason – krótkie uzasadnienie po polsku (do 15 słów). Dla "zostaw" reason może być pusty.
Bądź ostrożny: krótka pieśń (2–4 wersy, np. „Maranatha”) to nadal pieśń. Pieśni z wersetów Biblii śpiewane przez zbór to pieśni, nie czytania.`;

async function triage(req, env) {
  const b = await req.json();
  const items = (b.items || []).slice(0, 150).map(i => ({ id: String(i.id), title: String(i.title || '').slice(0, 120), num: String(i.num || ''), parts: +i.parts || 0, chars: +i.chars || 0, head: String(i.head || '').slice(0, 300) }));
  if (!items.length) return json({ items: [] });
  const o = await gemini(env, `${TRIAGE}\nŚpiewnik: ${String(b.book || '').slice(0, 100)}\nPozycje (JSON):\n${JSON.stringify(items)}`);
  const ids = new Set(items.map(i => i.id));
  const KINDS = ['piesn', 'ogloszenie', 'odliczanie', 'czytanie', 'modlitwa', 'smiec'], ACTS = ['zostaw', 'przenies', 'usun', 'duplikat', 'podziel', 'popraw'];
  const raw = Array.isArray(o) ? o : (o.items || o.pozycje || o.results || Object.values(o).find(Array.isArray) || []);
  return json({ returned: raw.length, items: raw.filter(x => x && ids.has(String(x.id))).map(x => ({
    id: String(x.id), kind: KINDS.includes(x.kind) ? x.kind : 'piesn', action: ACTS.includes(x.action) ? x.action : 'zostaw',
    dupOf: ids.has(String(x.dupOf)) && String(x.dupOf) !== String(x.id) ? String(x.dupOf) : '', reason: String(x.reason || '').slice(0, 200),
  })) });
}

async function split(req, env) {
  const s = await req.json();
  const o = await gemini(env, `${PROMPT.replace(/Zwróć WYŁĄCZNIE JSON:[^\n]*\n/, '')}
- W tym tekście jest KILKA RÓŻNYCH pieśni. Rozdziel je. Zwróć WYŁĄCZNIE JSON: {"songs":[{"title":string,"number":string,"chunks":[{"name":string,"text":string}]}]} – każda pieśń z własnym tytułem (zwykle pierwszy wers) i częściami.
Tytuł: ${s.title || ''}\npresentation: ${s.pres || '(brak)'}\nTekst:\n${String(s.raw || '').slice(0, 20000)}`);
  const songs = (o.songs || []).map(x => ({ title: String(x.title || '').trim(), number: /^\d*$/.test(String(x.number ?? '')) ? String(x.number ?? '') : '', chunks: cleanChunks(x.chunks) })).filter(x => x.title && x.chunks.length);
  if (!songs.length) throw fail(502, 'Gemini nie rozdzielił pieśni');
  return json({ songs });
}

async function ai(req, env) {
  const s = await req.json();
  const biRule = s.bi ? `\n- Jeśli pieśń ma tekst polski i angielski, każda część zawiera oba języki: najpierw wersy polskie, potem ${s.sep === 'line' ? 'wiersz "――――――――"' : 'jedna pusta linia'}, potem wersy angielskie tej samej części.` : '';
  const text = `${PROMPT}${biRule}\nTytuł: ${s.title || ''}\nNumer: ${s.num || ''}\npresentation: ${s.pres || '(brak)'}\nTekst:\n${String(s.raw || '').slice(0, 20000)}`;
  const o = await gemini(env, text);
  if (!Array.isArray(o.chunks) || !o.chunks.length) throw fail(502, 'Gemini nie zwrócił części pieśni');
  return json({
    title: String(o.title || s.title || '').trim(),
    number: /^\d*$/.test(String(o.number ?? '')) ? String(o.number ?? '') : '',
    chunks: cleanChunks(o.chunks),
  });
}
