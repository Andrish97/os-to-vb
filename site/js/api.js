// Komunikacja z Workerem: logowanie, zapis śpiewników (gzip JSON), AI.
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* brak */ } },
};

export const api = {
  get base() { return (LS.get('vbApi') || window.VB_CONFIG?.api || '').replace(/\/+$/, ''); },
  set base(v) { LS.set('vbApi', v ? v.trim() : null); },
  get token() {
    const t = LS.get('vbToken'); const exp = +LS.get('vbTokenExp') || 0;
    return t && exp > Date.now() ? t : null;
  },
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
  async login(password) {
    const r = await this.req('/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
    const j = await r.json();
    LS.set('vbToken', j.token); LS.set('vbTokenExp', String(j.expires));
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
  async ai(song) {
    const r = await this.req('/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: song.title, num: song.num, pres: song.pres, raw: song.raw }) });
    return r.json();
  },
};
