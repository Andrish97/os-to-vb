// Komunikacja z Workerem: logowanie, zapis śpiewników (gzip JSON), AI.
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* brak */ } },
};

export const api = {
  get base() { return (window.VB_CONFIG?.api || LS.get('vbApi') || '').replace(/\/+$/, ''); },
  set base(v) { LS.set('vbApi', v ? v.trim() : null); },
  get token() {
    const t = LS.get('vbToken'); const exp = +LS.get('vbTokenExp') || 0;
    return t && exp > Date.now() ? t : null;
  },
  get user() { return LS.get('vbUser') || ''; },
  logout() { LS.set('vbToken', null); LS.set('vbTokenExp', null); },

  async req(path, opt = {}) {
    if (!this.base) throw new Error('Brak adresu serwera');
    const headers = { ...(opt.headers || {}) };
    if (this.token) headers.Authorization = 'Bearer ' + this.token;
    let r;
    try { r = await fetch(this.base + path, { ...opt, headers }); }
    catch { throw new Error('Brak połączenia z serwerem'); }
    if (r.status === 401 && path !== '/login') { this.logout(); window.dispatchEvent(new Event('vb-logout')); }
    if (!r.ok) {
      let msg = r.status + '';
      try { msg = (await r.json()).error || msg; } catch { /* nie JSON */ }
      throw new Error(msg);
    }
    return r;
  },
  async login(user, password) {
    const r = await this.req('/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password }) });
    const j = await r.json();
    LS.set('vbToken', j.token); LS.set('vbTokenExp', String(j.expires)); LS.set('vbUser', j.user || user);
  },
  async me() { return (await this.req('/me')).json(); },
  async list() { return (await this.req('/books')).json(); },
  async load(key) {
    const r = await this.req('/books/' + encodeURIComponent(key));
    const txt = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text();
    return JSON.parse(txt);
  },
  async save(key, obj) {
    const gz = await new Response(new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    return (await this.req('/books/' + encodeURIComponent(key), { method: 'PUT', body: gz })).json();
  },
  async remove(key) { await this.req('/books/' + encodeURIComponent(key), { method: 'DELETE' }); },
  async triage(book, items) {
    const r = await this.req('/triage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ book, items }) });
    return r.json();
  },
  async split(song) {
    const r = await this.req('/split', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: song.title, num: song.num, pres: song.pres, raw: song.raw }) });
    return r.json();
  },
  async ai(song, o = {}) {
    const r = await this.req('/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: song.title, num: song.num, pres: song.pres, raw: song.raw, bi: !!o.bi, sep: o.sep === 'line' ? 'line' : 'blank' }) });
    return r.json();
  },
};
