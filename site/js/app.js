import { convert, bookOf, sortSongs, CODES, REPEAT_STYLES, normRepeats, bookChecks } from './convert.js';
import { buildVbm, vbmName } from './vbm.js';
import { api } from './api.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const State = { books: [], sel: null, stop: false, online: false, cur: null };
const curBook = () => State.books.find(b => b.key === State.cur) || null;
const bookOfSong = new WeakMap();
let uid = 0;

const opts = () => ({ num: $('oNum').checked, order: $('oOrder').checked, split: $('oSplit').checked,
  max: +$('oMax').value || 50, long: +$('oLong').value || 70, noAuthor: $('oNoAuthor').checked, sort: $('oSort').value,
  bi: $('oBi').checked, sep: $('oSep').value, fillC: $('oFillC').checked, expand: $('oExpand').checked,
  rep: $('oRep').checked, repStyle: $('oRepStyle').value, repCustom: $('oRepCustom').value });
const status = s => s.skip ? 'e' : s.accepted ? 'ok' : s.warns.length ? 'w' : 'ok';

function mkSong(f, o) {
  const c = convert(f, o); if (!c) return null;
  return { id: ++uid, path: f.path, file: f.name, src: f.text, accepted: false, edited: false, ...c };
}
function link(book) { for (const s of book.songs) { s.id = s.id || ++uid; bookOfSong.set(s, book); } return book; }

/* ---------- zapis ---------- */
const dirty = new Set(); let saveTimer = null, saving = false;
function setSave(text, cls = '') { const e = $('saveState'); e.textContent = text; e.className = 'save ' + cls; }
function markDirty(book) {
  if (!book) return;
  dirty.add(book);
  if (!State.online) { setSave('Praca nie jest zapisywana – zaloguj się', 'dirty'); return; }
  setSave('Niezapisane zmiany…', 'dirty');
  clearTimeout(saveTimer); saveTimer = setTimeout(flush, 2500);
}
const serial = b => ({ key: b.key, name: b.name, short: b.short, on: b.on, removed: b.removed || [],
  songs: b.songs.map(({ id, ...s }) => s) });
async function flush() {
  if (saving || !State.online) return;
  saving = true;
  try {
    while (dirty.size) {
      const b = dirty.values().next().value; dirty.delete(b);
      setSave(`Zapisuję „${b.name}”…`, 'dirty');
      try { await api.save(b.key, serial(b)); }
      catch (e) { dirty.add(b); setSave('Nie zapisano: ' + e.message, 'bad'); clearTimeout(saveTimer); saveTimer = setTimeout(flush, 15000); return; }
    }
    setSave('Zapisano ' + new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }), 'ok');
  } finally { saving = false; }
}
window.addEventListener('beforeunload', e => { if (dirty.size && State.online) { flush(); e.preventDefault(); e.returnValue = ''; } });

/* ---------- logowanie ---------- */
function showLogin(show) {
  $('login').classList.toggle('hidden', !show);
  if (!show && typeof maybeHelp === 'function') setTimeout(maybeHelp);
  if (show) {
    $('lApiBox').classList.toggle('hidden', !!window.VB_CONFIG?.api);
    $('lApi').value = api.base; $('lUser').value = api.user;
    (!api.base ? $('lApi') : $('lUser').value ? $('lPass') : $('lUser')).focus();
  }
}
function setOnline(on) {
  State.online = on;
  $('bAuth').textContent = on ? `Wyloguj${api.user ? ' (' + api.user + ')' : ''}` : 'Zaloguj';
  if (!on) setSave(State.books.length ? 'Praca nie jest zapisywana – zaloguj się' : '', 'dirty');
}
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('lErr').textContent = ''; $('lGo').disabled = true;
  try {
    if (!window.VB_CONFIG?.api) api.base = $('lApi').value;
    await api.login($('lUser').value.trim(), $('lPass').value);
    $('lPass').value = ''; showLogin(false); await start();
  } catch (err) { $('lErr').textContent = err.message; }
  finally { $('lGo').disabled = false; }
});
$('lLocal').addEventListener('click', () => { showLogin(false); setOnline(false); });
$('bAuth').addEventListener('click', async () => {
  if (State.online) { await flush(); api.logout(); setOnline(false); return; }
  showLogin(true);
});
window.addEventListener('vb-logout', () => { setOnline(false); showLogin(true); $('lErr').textContent = 'Sesja wygasła – zaloguj się ponownie.'; });

async function start() {
  if (!api.base || !api.token) { setOnline(false); showLogin(true); return; }
  setOnline(true); setSave('Wczytuję zapisaną pracę…'); setTimeout(maybeHelp);
  try {
    const list = await api.list();
    const books = [];
    for (const it of list) { setSave(`Wczytuję „${it.key}”…`); books.push(link(await api.load(it.key))); }
    if (books.length) { State.books = books; refresh(); let last = null; try { last = localStorage.getItem('vbCur'); } catch { /* brak */ } if (location.hash === '#spiewnik' && books.some(b => b.key === last)) openBook(last); }
    setSave(books.length ? `Wczytano ${books.length} śpiewników` : 'Połączono – brak zapisanej pracy', 'ok');
  } catch (e) { setSave('Błąd: ' + e.message, 'bad'); }
}

/* ---------- wczytywanie plików ---------- */
const SKIP = /\.(pdf|jpe?g|png|gif|bmp|mp3|mp4|txt|docx?|zip|ini|db)$/i;
async function ingest(entries) {
  const bar = $('loadBar'); bar.classList.remove('hidden');
  const files = []; let i = 0;
  for (const e of entries) {
    if (++i % 50 === 0) { bar.firstElementChild.style.width = (i / entries.length * 100) + '%'; await new Promise(r => setTimeout(r)); }
    if (SKIP.test(e.path) || /(^|\/)\./.test(e.path)) continue;
    let text; try { text = await e.read(); } catch { continue; }
    if (!/<song[\s>]/.test(text.slice(0, 4000))) continue;
    files.push({ path: e.path, name: e.path.split('/').pop(), book: bookOf(e.path), text });
  }
  bar.classList.add('hidden');
  const o = opts(); const groups = new Map();
  for (const f of files) (groups.get(f.book) || groups.set(f.book, []).get(f.book)).push(f);
  let kept = 0, skippedDel = 0;
  for (const [key, fs] of groups) {
    let book = State.books.find(b => b.key === key);
    const old = new Map(book ? book.songs.filter(s => s.accepted || s.edited).map(s => [s.path, s]) : []);
    const removed = new Set(book?.removed || []);
    const songs = [];
    for (const f of fs) {
      if (removed.has(f.path)) { skippedDel++; continue; }
      const prev = old.get(f.path);
      if (prev) { songs.push(prev); kept++; continue; }
      const s = mkSong(f, o); if (s) songs.push(s);
    }
    if (!book) { book = { key, name: key, short: key.length > 16 ? key.split(' ')[0] : key, on: true, songs }; State.books.push(book); }
    else book.songs = songs;
    link(book); markDirty(book);
  }
  if (groups.size === 1) openBook([...groups.keys()][0]); else showTab('sBooks');
  $('loadInfo').textContent = `Wczytano ${files.length} pieśni w ${groups.size} śpiewnikach z ${entries.length} plików.` + (kept ? ` Zachowano ${kept} wcześniej zaakceptowanych lub poprawionych.` : '') + (skippedDel ? ` Pominięto ${skippedDel} wcześniej usuniętych.` : '');
  refresh();
}
function recalc() {
  const o = opts();
  for (const b of State.books) {
    b.songs = b.songs.map(s => {
      if (s.accepted || s.edited) return s;
      const n = mkSong({ path: s.path, name: s.file, text: s.src }, o);
      return n ? Object.assign(n, { id: s.id }) : s;
    });
    link(b); markDirty(b);
  }
  refresh();
}
function dupTitles() { for (const b of State.books) bookChecks(b.songs); }
function refresh() {
  dupTitles();
  renderBooks(); renderFilters(); renderList(); renderDetail(); renderTabs();
}

/* ---------- karty: Śpiewniki / otwarty śpiewnik ---------- */
function showTab(id, push = true) {
  if (id === 'sWork' && !curBook()) id = 'sBooks';
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', b.dataset.tab === id);
  for (const s of document.querySelectorAll('.tab')) s.classList.toggle('on', s.id === id);
  const h = id === 'sWork' ? '#spiewnik' : '#spiewniki';
  if (push && location.hash !== h) history.replaceState(null, '', h);
}
function openBook(key) {
  State.cur = key; State.sel = null;
  try { localStorage.setItem('vbCur', key); } catch { /* brak */ }
  const bk = State.books.find(b => b.key === key);
  $('fState').value = bk && bk.songs.some(s => status(s) === 'w') ? 'todo' : 'all'; $('fCode').value = ''; $('fText').value = '';
  renderFilters(); renderList(); renderDetail(); renderTabs(); showTab('sWork');
}
function renderTabs() {
  const b = curBook();
  const todo = b ? b.songs.filter(s => status(s) === 'w').length : 0;
  $('cBooks').textContent = State.books.length || '';
  $('cBooks').classList.add('ok');
  const t = document.querySelector('#tabs [data-tab=sWork]');
  t.disabled = !b;
  $('tWorkName').textContent = b ? b.name : 'Śpiewnik';
  $('workTitle').textContent = b ? b.name : '';
  $('cWork').textContent = b ? (todo || '✓') : '';
  $('cWork').classList.toggle('ok', !!b && !todo);
  $('booksBox').classList.toggle('hidden', !State.books.length);
  const cur = document.querySelector('.tab.on');
  if (!cur || (cur.id === 'sWork' && !b)) showTab('sBooks');
}
$('tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b && !b.disabled) showTab(b.dataset.tab); });
window.addEventListener('hashchange', () => showTab(location.hash === '#spiewnik' ? 'sWork' : 'sBooks', false));
$('bBack').addEventListener('click', () => showTab('sBooks'));
$('bOpts').addEventListener('click', () => $('dlgOpts').showModal());
$('bHelp').addEventListener('click', () => $('dlgHelp').showModal());
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => { if (e.target === d) d.close(); });

/* ---------- śpiewniki ---------- */
function renderBooks() {
  const rows = State.books.map((b, i) => {
    const w = b.songs.filter(s => status(s) === 'w').length, sk = b.songs.filter(s => s.skip).length;
    return `<tr><td><input type="checkbox" data-on="${i}" ${b.on ? 'checked' : ''} aria-label="Uwzględnij"></td>
      <td><input data-name="${i}" value="${esc(b.name)}" style="width:100%" aria-label="Nazwa"></td>
      <td><input data-short="${i}" value="${esc(b.short)}" style="width:140px" aria-label="Krótka nazwa"></td>
      <td class="n">${b.songs.length - sk}</td>
      <td>${w ? `<span class="tag t-w">${w} do akceptacji</span>` : '<span class="tag t-ok">gotowe</span>'}${sk ? ` <span class="tag t-e">${sk} pustych</span>` : ''}</td>
      <td class="n"><button class="pri" data-open="${i}">Otwórz</button> <button data-dl="${i}">Pobierz .vbm</button> <button data-rm="${i}" title="Usuń śpiewnik">✕</button></td></tr>`;
  }).join('');
  $('tBooks').innerHTML = `<thead><tr><th></th><th>Nazwa śpiewnika</th><th>Krótka nazwa</th><th class="n">Pieśni</th><th>Stan</th><th></th></tr></thead><tbody>${rows}</tbody>`;
  const tot = State.books.filter(b => b.on).reduce((a, b) => a + b.songs.filter(s => status(s) === 'w').length, 0);
  renderTabs();
  $('allInfo').textContent = tot ? `Uwaga: ${tot} pieśni wciąż czeka na akceptację (zostaną zapisane w obecnej postaci).` : 'Wszystko zaakceptowane.';
}
$('tBooks').addEventListener('input', e => {
  const t = e.target, d = t.dataset;
  if (d.name !== undefined) { State.books[d.name].name = t.value; markDirty(State.books[d.name]); }
  if (d.short !== undefined) { State.books[d.short].short = t.value; markDirty(State.books[d.short]); }
  if (d.on !== undefined) { State.books[d.on].on = t.checked; markDirty(State.books[d.on]); renderBooks(); }
});
$('tBooks').addEventListener('change', e => { if (e.target.dataset.name !== undefined) renderTabs(); });
$('tBooks').addEventListener('click', async e => {
  const d = e.target.dataset;
  if (d.open !== undefined) { openBook(State.books[d.open].key); return; }
  if (d.dl !== undefined) { const b = State.books[d.dl]; save(new Blob([await buildVbm(b, sortSongs(b.songs, opts().sort))]), vbmName(b.name)); }
  if (d.rm !== undefined) {
    const b = State.books[d.rm];
    if (!confirm(`Usunąć śpiewnik „${b.name}” razem z akceptacjami i poprawkami? Tego nie da się cofnąć.`)) return;
    State.books.splice(+d.rm, 1); dirty.delete(b);
    if (State.sel && bookOfSong.get(State.sel) === b) State.sel = null;
    if (State.cur === b.key) State.cur = null;
    if (State.online) { try { await api.remove(b.key); } catch (err) { setSave('Nie usunięto z serwera: ' + err.message, 'bad'); } }
    refresh();
  }
});

/* ---------- lista ---------- */
function renderFilters() {
  const codes = new Map(); const cb = curBook();
  for (const s of cb ? cb.songs : []) for (const w of s.warns) codes.set(w.code, (codes.get(w.code) || 0) + 1);
  const fc = $('fCode').value;
  $('fCode').innerHTML = '<option value="">każdy typ ostrzeżenia</option>' + [...codes].map(([c, n]) => `<option value="${c}">${esc(CODES[c] || c)} (${n})</option>`).join('');
  $('fCode').value = codes.has(fc) ? fc : '';
}
function visible() {
  const b = curBook(); if (!b) return [];
  const st = $('fState').value, code = $('fCode').value, q = $('fText').value.trim().toLowerCase();
  return b.songs.filter(s => {
    if (q && !s.title.toLowerCase().includes(q) && !s.num.startsWith(q)) return false;
    if (code && !s.warns.some(w => w.code === code)) return false;
    if (st === 'todo') return status(s) === 'w';
    if (st === 'warn') return s.warns.length > 0;
    if (st === 'ok') return status(s) === 'ok';
    if (st === 'edited') return s.edited;
    return true;
  });
}
function renderList() {
  const v = visible();
  $('listInfo').textContent = `${v.length} pieśni na liście`;
  $('list').innerHTML = v.slice(0, 1500).map(s => `<div class="it${State.sel === s ? ' sel' : ''}" data-id="${s.id}"><span class="dot d-${s.skip ? 'e' : s.edited && !s.accepted ? 'a' : status(s) === 'w' ? 'w' : 'ok'}"></span><span class="tt">${s.num ? esc(s.num) + '. ' : ''}${esc(s.title)}</span>${s.warns.length && !s.accepted ? `<span class="tag t-w">${s.warns.length}</span>` : ''}</div>`).join('')
    + (v.length > 1500 ? '<div class="it mut">… zawęź wyszukiwanie</div>' : '')
    + (!v.length ? `<div class="it mut">${$('fState').value === 'todo' ? 'Nic nie czeka na akceptację ✓ – wybierz „wszystkie”, żeby przejrzeć pieśni.' : 'Brak pieśni dla tego filtra.'}</div>` : '');
}
['fState', 'fCode'].forEach(id => $(id).addEventListener('change', renderList));
$('fText').addEventListener('input', renderList);
const byId = id => { for (const b of State.books) for (const s of b.songs) if (s.id == id) return s; };
$('list').addEventListener('click', e => { const it = e.target.closest('.it[data-id]'); if (!it) return; State.sel = byId(it.dataset.id); renderList(); renderDetail(); });
$('bAcceptVis').addEventListener('click', () => {
  for (const s of visible()) if (!s.skip && !s.accepted) { s.accepted = true; markDirty(bookOfSong.get(s)); }
  renderList(); renderBooks(); renderDetail();
});

function removeSongs(list) {
  const b = curBook(); if (!b || !list.length) return;
  const del = new Set(list);
  b.removed = [...new Set([...(b.removed || []), ...list.map(s => s.path)])];
  b.songs = b.songs.filter(s => !del.has(s));
  if (del.has(State.sel)) State.sel = null;
  markDirty(b); dupTitles(); renderFilters(); renderList(); renderBooks(); renderDetail();
}
const INNE = 'Inne';
function bookFor(name) {
  let b = State.books.find(x => x.key === name || x.name === name);
  if (!b) { b = { key: name, name: name === INNE ? 'Ogłoszenia i inne' : name, short: name === INNE ? 'Inne' : name.slice(0, 16), on: true, songs: [], removed: [] }; State.books.push(b); }
  return b;
}
function moveSongs(list, target) {
  const from = curBook(); if (!from || !list.length) return;
  const to = bookFor(target); if (to === from) return;
  const mv = new Set(list);
  from.removed = [...new Set([...(from.removed || []), ...list.map(s => s.path)])];
  from.songs = from.songs.filter(s => !mv.has(s));
  for (const s of list) { s.warns = s.warns.filter(w => !w.code.startsWith('ai-')); if (s.ai) s.ai.done = true; s.accepted = true; to.songs.push(s); bookOfSong.set(s, to); }
  if (mv.has(State.sel)) State.sel = null;
  markDirty(from); markDirty(to); refresh();
}
async function splitSong(s) {
  const b = bookOfSong.get(s); const o = await api.split(s); const op = opts();
  const news = o.songs.map((x, i) => ({ id: ++uid, path: `${s.path}#${i + 1}`, file: s.file, src: s.src, title: x.title, num: x.number || '', author: s.author,
    chunks: op.rep ? x.chunks.map(c => ({ ...c, text: normRepeats(c.text.split('\n'), op.repStyle, op.repCustom).join('\n') })) : x.chunks,
    warns: [{ code: 'ai', msg: `Wydzielone przez AI z pozycji „${s.title}” – sprawdź` }], raw: s.raw, pres: '', skip: false, accepted: false, edited: true }));
  const i = b.songs.indexOf(s);
  b.songs.splice(i, 1, ...news); b.removed = [...new Set([...(b.removed || []), s.path])];
  for (const n of news) bookOfSong.set(n, b);
  if (State.sel === s) State.sel = news[0];
  markDirty(b);
}
const AI_ACT = { przenies: 'przenieść do śpiewnika „Ogłoszenia i inne”', usun: 'usunąć', duplikat: 'usunąć jako duplikat', podziel: 'rozdzielić na osobne pieśni', popraw: 'poprawić układ (AI)' };
const KIND = { piesn: 'pieśń', ogloszenie: 'ogłoszenie', odliczanie: 'odliczanie / slajd', czytanie: 'czytanie', modlitwa: 'modlitwa / liturgia', smiec: 'śmieć / test' };
const pendingAi = s => s.ai && s.ai.action !== 'zostaw' && !s.ai.done && !s.ai.dismissed;
async function applyAi(s) {
  const a = s.ai.action;
  if (a === 'przenies') moveSongs([s], INNE);
  else if (a === 'usun' || a === 'duplikat') removeSongs([s]);
  else if (a === 'popraw') { await aiFix(s); s.ai.done = true; s.warns = s.warns.filter(w => !w.code.startsWith('ai-')); }
  else if (a === 'podziel') { await splitSong(s); }
}
async function runTriage() {
  const b = curBook(); if (!b) return;
  if (!State.online) { $('aiInfo').textContent = 'Zaloguj się, aby używać AI.'; return; }
  const norm = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const list = b.songs.slice().sort((x, y) => norm(x.title).localeCompare(norm(y.title)));   // podobne tytuły w jednej partii
  const batches = []; for (let i = 0; i < list.length; i += 100) batches.push(list.slice(i, i + 100));
  if (!confirm(`AI przejrzy ${list.length} pozycji w śpiewniku „${b.name}” (${batches.length} wywołań AI). Propozycje trafią do akceptacji – nic nie zmieni się samo. Kontynuować?`)) return;
  State.stop = false; $('bAiStop').classList.remove('hidden'); $('bTriage').disabled = true;
  const byId = new Map(list.map(s => [String(s.id), s])); let n = 0, found = 0, rated = 0; const kinds = {};
  try {
    for (const batch of batches) {
      if (State.stop) break;
      $('aiInfo').textContent = `Porządkowanie: partia ${n + 1}/${batches.length}…`;
      const items = batch.map(s => ({ id: String(s.id), title: s.title, num: s.num, parts: s.chunks.length, chars: s.chunks.reduce((a, c) => a + c.text.length, 0),
        head: s.chunks.map(c => c.text).join(' / ').slice(0, 300) }));
      const r = await api.triage(b.name, items);
      for (const x of r.items) {
        const s = byId.get(x.id); if (!s) continue;
        rated++; kinds[x.kind] = (kinds[x.kind] || 0) + 1;
        s.warns = s.warns.filter(w => !w.code.startsWith('ai-'));
        s.ai = { kind: x.kind, action: x.action, reason: x.reason, dupOf: x.dupOf ? byId.get(x.dupOf)?.title || '' : '' };
        if (x.action !== 'zostaw') {
          found++; s.accepted = false;
          s.warns.push({ code: 'ai-' + x.action, msg: `AI: ${KIND[x.kind] || x.kind} – proponuje ${AI_ACT[x.action]}${s.ai.dupOf ? ` (duplikat „${s.ai.dupOf}”)` : ''}${x.reason ? ': ' + x.reason : ''}` });
        }
      }
      n++; markDirty(b); renderFilters(); renderList();
    }
    const kt = Object.entries(kinds).map(([k, c]) => `${KIND[k] || k}: ${c}`).join(', ');
    $('aiInfo').textContent = rated === 0
      ? `Porządkowanie: AI nie zwróciło ocen dla żadnej z ${list.length} pozycji – spróbuj ponownie albo zmień model AI.`
      : `Porządkowanie: AI oceniło ${rated} z ${list.length} pozycji (${kt}). Propozycji zmian: ${found}${found ? ' – wybierz w filtrze typ „AI: …”, żeby je przejrzeć' : ' – śpiewnik wygląda na czysty'}.`;
  } catch (e) { $('aiInfo').textContent = 'Porządkowanie przerwane: ' + e.message; }
  finally { $('bAiStop').classList.add('hidden'); $('bTriage').disabled = false; refresh(); }
}
$('bTriage').addEventListener('click', runTriage);
$('bAiApply').addEventListener('click', async () => {
  const v = visible().filter(pendingAi); if (!v.length) { $('aiInfo').textContent = 'Na liście nie ma propozycji AI do wykonania.'; return; }
  const cnt = {}; for (const s of v) cnt[s.ai.action] = (cnt[s.ai.action] || 0) + 1;
  if (!confirm('Wykonać propozycje AI?\n' + Object.entries(cnt).map(([a, n]) => `• ${AI_ACT[a]}: ${n}`).join('\n'))) return;
  let done = 0, err = 0;
  for (const s of v) { try { await applyAi(s); done++; } catch { err++; } $('aiInfo').textContent = `Wykonuję propozycje AI: ${done + err}/${v.length}`; }
  $('aiInfo').textContent = `Wykonano ${done} propozycji AI${err ? `, błędy: ${err}` : ''}.`;
  refresh();
});

$('bDelVis').addEventListener('click', () => {
  const v = visible(); if (!v.length) return;
  if (confirm(`Usunąć ${v.length} pieśni widocznych na liście? Nie trafią do pliku .vbm i nie wrócą przy ponownym wczytaniu.`)) removeSongs(v);
});

/* ---------- szczegóły pieśni ---------- */
const NAME_LIST = ['Zwrotka 1', 'Zwrotka 2', 'Zwrotka 3', 'Zwrotka 4', 'Refren', 'Most', 'Solo', 'Wejście', 'Zakończenie'];
function renderDetail() {
  const s = State.sel, d = $('detail');
  if (!s || !bookOfSong.get(s) || !State.books.includes(bookOfSong.get(s))) { d.innerHTML = 'Wybierz pieśń z listy.'; d.className = 'mut'; return; }
  d.className = '';
  d.innerHTML = `
  <div class="row" style="margin-bottom:8px">
    <input id="eNum" value="${esc(s.num)}" placeholder="nr" style="width:70px" aria-label="Numer w wydaniu">
    <input id="eTitle" value="${esc(s.title)}" style="flex:1" aria-label="Tytuł">
    <input id="eAuth" value="${esc(s.author)}" placeholder="autor / źródło" style="width:180px" aria-label="Autor">
  </div>
  ${pendingAi(s) ? `<div class="aibox"><b>Propozycja AI:</b> ${esc(KIND[s.ai.kind] || s.ai.kind)} – ${esc(AI_ACT[s.ai.action])}${s.ai.dupOf ? ` (duplikat „${esc(s.ai.dupOf)}”)` : ''}${s.ai.reason ? `<br><span class="mut">${esc(s.ai.reason)}</span>` : ''}
    <div class="row" style="margin-top:6px"><button class="pri" id="eAiDo">Wykonaj</button><button id="eAiNo">Odrzuć propozycję</button></div></div>` : ''}
  ${s.warns.length ? `<div class="warnbox"><b>Ostrzeżenia</b><ul style="margin:4px 0 0;padding-left:18px">${s.warns.map(w => `<li>${esc(w.msg)}</li>`).join('')}</ul></div>` : ''}
  <div class="row" style="margin:8px 0">
    <button class="ok" id="eAcc">${s.accepted ? '✓ Zaakceptowano' : 'Zaakceptuj'}</button>
    <button id="eNext">Zaakceptuj i następna</button>
    <button id="eAi" ${State.online ? '' : 'disabled title="Zaloguj się, aby używać AI"'}>Popraw z AI</button>
    <button id="eReset">Przywróć automatyczny</button>
    <select id="eMove" aria-label="Przenieś do śpiewnika"><option value="">Przenieś do…</option>${State.books.filter(b => b !== bookOfSong.get(s)).map(b => `<option value="${esc(b.key)}">${esc(b.name)}</option>`).join('')}<option value="__new">＋ nowy śpiewnik…</option></select>
    <button id="eDel" class="bad">Usuń pieśń</button>
  </div>
  <div class="two">
    <div><div class="mut">Oryginał OpenSong · ${esc(s.file)}${s.pres ? ` · kolejność: <b>${esc(s.pres)}</b>` : ' · brak kolejności'}</div><pre class="raw">${esc(s.raw)}</pre></div>
    <div>
      <div class="mut">Części w VisioBible (w kolejności wyświetlania)</div>
      <div>${s.chunks.map((c, i) => `<div class="chunk"><div class="row" style="margin-bottom:6px">
        <input data-cn="${i}" value="${esc(c.name)}" list="names" aria-label="Nazwa części">
        <button data-up="${i}" title="W górę">↑</button><button data-down="${i}" title="W dół">↓</button><button data-dup="${i}" title="Powtórz">⧉</button><button data-del="${i}" title="Usuń">✕</button></div>
        <textarea data-ct="${i}" rows="${Math.min(12, c.text.split('\n').length + 1)}" aria-label="Tekst części">${esc(c.text)}</textarea></div>`).join('')}</div>
      <button id="eAdd">+ Dodaj część</button>
      <div class="mut" style="margin:12px 0 6px">Podgląd slajdów</div>
      <div class="slides">${s.chunks.map(c => `<div><div class="slide">${esc(c.text)}</div><div class="cap">${esc(c.name)}</div></div>`).join('')}</div>
    </div>
  </div>
  <datalist id="names">${NAME_LIST.map(n => `<option value="${n}">`).join('')}</datalist>`;
}
function edited(s) { s.edited = true; s.accepted = false; markDirty(bookOfSong.get(s)); }
$('detail').addEventListener('input', e => {
  const s = State.sel, t = e.target; if (!s) return;
  if (t.id === 'eNum') s.num = t.value.replace(/\D/g, '');
  else if (t.id === 'eTitle') s.title = t.value;
  else if (t.id === 'eAuth') s.author = t.value;
  else if (t.dataset.cn !== undefined) s.chunks[t.dataset.cn].name = t.value;
  else if (t.dataset.ct !== undefined) s.chunks[t.dataset.ct].text = t.value;
  else return;
  edited(s);
  const acc = $('eAcc'); if (acc) acc.textContent = 'Zaakceptuj';
});
function alertDetail(msg) { $('detail').insertAdjacentHTML('afterbegin', `<div class="warnbox" style="border-color:#7a2c2c;background:#2a1414">${esc(msg)}</div>`); }
$('detail').addEventListener('change', e => {
  if (e.target.id === 'eMove' && e.target.value) {
    let target = e.target.value;
    if (target === '__new') { target = (prompt('Nazwa nowego śpiewnika:') || '').trim(); if (!target) { e.target.value = ''; return; } }
    moveSongs([State.sel], target); return;
  } if (e.target.dataset.ct !== undefined || e.target.dataset.cn !== undefined || e.target.id === 'eTitle') renderList(); });
$('detail').addEventListener('click', async e => {
  const s = State.sel, t = e.target; if (!s || t.tagName !== 'BUTTON') return;
  const c = s.chunks, b = bookOfSong.get(s);
  const mv = (i, j) => { if (j >= 0 && j < c.length) [c[i], c[j]] = [c[j], c[i]]; };
  if (t.id === 'eAiNo') { s.ai.dismissed = true; s.warns = s.warns.filter(w => !w.code.startsWith('ai-')); markDirty(b); renderList(); renderBooks(); renderDetail(); return; }
  if (t.id === 'eAiDo') { t.disabled = true; t.textContent = 'Wykonuję…'; try { await applyAi(s); } catch (err) { alertDetail(err.message); return; } refresh(); return; }
  if (t.id === 'eDel') { if (confirm(`Usunąć pieśń „${s.title}”? Nie trafi do pliku .vbm i nie wróci przy ponownym wczytaniu.`)) removeSongs([s]); return; }
  if (t.id === 'eAcc' || t.id === 'eNext') {
    s.accepted = true; markDirty(b);
    if (t.id === 'eNext') { const v = visible(); const i = v.indexOf(s); State.sel = v.find((x, k) => k > i && status(x) === 'w') || v.find(x => status(x) === 'w' && x !== s) || null; }
    renderList(); renderBooks(); renderDetail(); return;
  }
  if (t.id === 'eReset') {
    const n = mkSong({ path: s.path, name: s.file, text: s.src }, opts());
    if (n) { const id = s.id; Object.assign(s, n, { id }); markDirty(b); }
    renderList(); renderBooks(); renderDetail(); return;
  }
  if (t.id === 'eAi') {
    t.disabled = true; t.textContent = 'AI pracuje…';
    try { await aiFix(s); } catch (err) { $('detail').insertAdjacentHTML('afterbegin', `<div class="warnbox" style="border-color:#7a2c2c;background:#2a1414">${esc(err.message)}</div>`); t.disabled = false; t.textContent = 'Popraw z AI'; return; }
    renderList(); renderBooks(); renderFilters(); renderDetail(); return;
  }
  if (t.id === 'eAdd') c.push({ name: 'Zwrotka', text: '' });
  else if (t.dataset.up !== undefined) mv(+t.dataset.up, +t.dataset.up - 1);
  else if (t.dataset.down !== undefined) mv(+t.dataset.down, +t.dataset.down + 1);
  else if (t.dataset.dup !== undefined) c.splice(+t.dataset.dup + 1, 0, { ...c[+t.dataset.dup] });
  else if (t.dataset.del !== undefined) c.splice(+t.dataset.del, 1);
  else return;
  edited(s); renderList(); renderDetail();
});

/* ---------- AI ---------- */
async function aiFix(s) {
  if (!State.online) throw new Error('Zaloguj się, aby używać AI.');
  const op = opts();
  const o = await api.ai(s, op);
  s.chunks = op.rep ? o.chunks.map(c => ({ ...c, text: normRepeats(c.text.split('\n'), op.repStyle, op.repCustom).join('\n') })) : o.chunks; if (o.title) s.title = o.title; if (o.number !== undefined) s.num = o.number;
  s.warns = s.warns.filter(w => w.code !== 'ai').concat({ code: 'ai', msg: 'Układ przygotował asystent AI – sprawdź przed akceptacją' });
  edited(s);
}
$('bAiBatch').addEventListener('click', async () => {
  if (!State.online) { $('aiInfo').textContent = 'Zaloguj się, aby używać AI.'; return; }
  const v = visible().filter(s => !s.skip); if (!v.length) return;
  if (!confirm(`Poprawić z AI ${v.length} pieśni? Każda to jedno wywołanie Gemini.`)) return;
  State.stop = false; $('bAiStop').classList.remove('hidden'); $('bAiBatch').disabled = true;
  let n = 0, err = 0, last = '';
  for (const s of v) {
    if (State.stop) break;
    $('aiInfo').textContent = `AI: ${n + 1}/${v.length} – ${s.title}`;
    try { await aiFix(s); } catch (e) { err++; last = e.message; if (/limit|klucz|Zaloguj/i.test(e.message)) break; }
    n++; if (n % 5 === 0) renderList();
  }
  $('bAiStop').classList.add('hidden'); $('bAiBatch').disabled = false;
  $('aiInfo').textContent = `AI poprawiło ${n - err} pieśni${err ? `, błędy: ${err} (${last})` : ''}. Znajdziesz je w filtrze „poprawione ręcznie”.`;
  renderFilters(); renderList(); renderBooks(); renderDetail();
});
$('bAiStop').addEventListener('click', () => { State.stop = true; });

/* ---------- pobieranie ---------- */
function save(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
$('bAll').addEventListener('click', async () => {
  const z = new JSZip();
  for (const b of State.books.filter(b => b.on)) z.file(vbmName(b.name), await buildVbm(b, sortSongs(b.songs, opts().sort)));
  save(await z.generateAsync({ type: 'blob' }), 'spiewniki VisioBible.zip');
});

/* ---------- wejścia plików ---------- */
const fromFiles = list => [...list].map(f => ({ path: f.webkitRelativePath || f.name, read: () => f.text() }));
$('inDir').addEventListener('change', async e => { await ingest(fromFiles(e.target.files)); e.target.value = ''; });
$('inFiles').addEventListener('change', async e => { await ingest(fromFiles(e.target.files)); e.target.value = ''; });
async function fromZip(file) {
  const z = await JSZip.loadAsync(file); const out = [];
  z.forEach((p, en) => { if (!en.dir) out.push({ path: p, read: () => en.async('string') }); });
  return out;
}
$('inZip').addEventListener('change', async e => { if (e.target.files[0]) await ingest(await fromZip(e.target.files[0])); e.target.value = ''; });
const dz = $('drop');
dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('on'); });
dz.addEventListener('dragleave', () => dz.classList.remove('on'));
async function walk(entry, path, out) {
  if (entry.isFile) { out.push({ path: path + entry.name, read: () => new Promise((res, rej) => entry.file(f => f.text().then(res, rej), rej)) }); return; }
  const rd = entry.createReader(); let batch;
  do { batch = await new Promise((res, rej) => rd.readEntries(res, rej)); for (const en of batch) await walk(en, path + entry.name + '/', out); } while (batch.length);
}
dz.addEventListener('drop', async e => {
  e.preventDefault(); dz.classList.remove('on');
  const files = [...e.dataTransfer.files];
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) { ingest(await fromZip(files[0])); return; }
  const items = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  const out = []; for (const it of items) await walk(it, '', out);
  ingest(out);
});
// wzór powtórzeń – lista, podgląd, zapamiętanie wyboru
$('oRepStyle').innerHTML = Object.entries(REPEAT_STYLES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
try { const r = JSON.parse(localStorage.getItem('vbRep') || 'null'); if (r) { $('oRep').checked = r.on; $('oRepStyle').value = r.style; $('oRepCustom').value = r.custom; } } catch { /* brak */ }
function repPreview() {
  $('oRepCustom').classList.toggle('hidden', $('oRepStyle').value !== 'custom');
  $('repPrev').textContent = $('oRep').checked ? normRepeats(['/: Jezus Chrystus moim', 'Panem jest Alleluja :/'], $('oRepStyle').value, $('oRepCustom').value).join(' ⏎ ') : 'bez zmian (jak w OpenSongu)';
  try { localStorage.setItem('vbRep', JSON.stringify({ on: $('oRep').checked, style: $('oRepStyle').value, custom: $('oRepCustom').value })); } catch { /* brak */ }
}
['oRep', 'oRepStyle', 'oRepCustom'].forEach(id => $(id).addEventListener('input', repPreview));
repPreview();
['oNum', 'oExpand', 'oOrder', 'oFillC', 'oSplit', 'oMax', 'oLong', 'oNoAuthor', 'oBi', 'oSep', 'oRep', 'oRepStyle', 'oRepCustom'].forEach(id => $(id).addEventListener('change', () => { if (State.books.length) recalc(); }));
$('oSort').addEventListener('change', renderBooks);
$('bRecalc').addEventListener('click', () => { if (State.books.length) recalc(); });

// pierwsza wizyta → instrukcja
let firstVisit = false;
try { firstVisit = !localStorage.getItem('vbHelpSeen'); localStorage.setItem('vbHelpSeen', '1'); } catch { /* brak */ }
showTab('sBooks', false);
renderTabs();
let helpPending = firstVisit;
function maybeHelp() { if (helpPending && $('login').classList.contains('hidden')) { helpPending = false; $('dlgHelp').showModal(); } }

start();
