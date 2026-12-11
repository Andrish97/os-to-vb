// Konwersja pieśni OpenSong (XML) na części VisioBible.
// Bez zależności od przeglądarki: parser XML przekazuje się w `env.parseXml` (domyślnie DOMParser).

export const NAMES = { V: 'Zwrotka', C: 'Refren', B: 'Most', P: 'Solo', T: 'Zakończenie', E: 'Zakończenie', I: 'Wejście' };
export const CODES = {
  tag: 'Nietypowy znacznik części', order: 'Kolejność ułożona automatycznie', miss: 'Brak części z kolejności',
  unused: 'Część pominięta w kolejności', split: 'Automatyczny podział wersów', notag: 'Tekst bez znacznika',
  multi: 'Wiele zwrotek w jednej części', dup: 'Powtórzony znacznik', empty: 'Pusta pieśń', dupt: 'Powtórzony tytuł',
  numx: 'Różne numery', ai: 'Poprawione przez AI',
};
export const DEFAULTS = { num: true, order: true, split: true, max: 50, long: 70, noAuthor: false, sort: 'num' };

export function normTag(raw) {
  const t = raw.trim();
  const m = t.match(/^([A-Za-z]*)\s*(\d*)(?:\s*\/\s*(\d+))?$/);
  if (!m || (!m[1] && !m[2])) return null;
  let L = m[1].toUpperCase(), warn = null;
  const n = m[2] ? String(+m[2]) : '';
  if (L === 'REF' || L === 'R') L = 'C';
  else if (L.length > 1) { warn = `[${t}] → przyjęto „${L.slice(-1)}${n}”`; L = L.slice(-1); if (L === 'R') L = 'C'; }
  if (L === '') L = 'V';
  if (!NAMES[L]) { warn = `[${t}] → nieznany typ, przyjęto zwrotkę`; L = 'V'; }
  const part = m[3] && +m[3] > 1 ? '/' + (+m[3]) : '';
  return { key: L + n + part, L, n, warn };
}

function splitLong(p, max) {
  const out = [];
  while (p.length > max) {
    const mid = p.length / 2; let best = -1, bd = 1e9;
    for (const m of p.matchAll(/[,;:!?] /g)) { const d = Math.abs(m.index + 1 - mid); if (d < bd) { bd = d; best = m.index + 1; } }
    if (best < 0 || bd > p.length * 0.3) { bd = 1e9; for (const m of p.matchAll(/ /g)) { const d = Math.abs(m.index - mid); if (d < bd) { bd = d; best = m.index; } } }
    if (best <= 0 || best >= p.length - 1) break;
    out.push(p.slice(0, best).trim()); p = p.slice(best).trim();
  }
  out.push(p);
  return out;
}

// Inteligentny podział wersów: długie linijki dzielone po interpunkcji przed wielką literą,
// tekst łamany w środku zdań sklejany i dzielony od nowa, za krótkie kawałki doklejane.
export function smartLines(lines, o) {
  let src = lines.filter(l => l.trim());
  const longN = src.filter(l => l.length > o.long * 0.85).length;
  if (src.length > 1 && longN / src.length >= 0.5) src = [src.join(' ').replace(/\s+/g, ' ')];
  const single = src.length === 1;
  let changed = src.length !== lines.filter(l => l.trim()).length;
  const res = [];
  for (const line of src) {
    if (line.length > o.long || (line.length > o.max && (single || /[,.;:!?]\s+[\p{Lu}„"(]/u.test(line)))) {
      let parts = line.split(/(?<=[,.;:!?])\s+(?=[\p{Lu}„"(\/])/u);
      const m = [];
      for (const p of parts) { if (m.length && (p.length < 10 || m[m.length - 1].length < 10)) m[m.length - 1] += ' ' + p; else m.push(p); }
      parts = m.flatMap(p => p.length > o.long ? splitLong(p, Math.max(o.max, Math.round(o.long * 0.6))) : [p]);
      if (parts.length > 1) changed = true;
      res.push(...parts);
    } else res.push(line);
  }
  return { lines: res, changed };
}

const child = (root, name) => { for (const c of Array.from(root.childNodes)) if (c.nodeName === name) return c.textContent || ''; return ''; };
const defaultParse = text => new DOMParser().parseFromString(text, 'application/xml');

// file: { path, name, text }  →  pieśń albo null, jeśli to nie jest plik pieśni OpenSong
export function convert(file, o = DEFAULTS, env = {}) {
  const W = []; const warn = (code, msg) => W.push({ code, msg });
  let doc;
  try { doc = (env.parseXml || defaultParse)(file.text.replace(/^﻿/, '').trimStart()); } catch { return null; }
  const root = doc && doc.documentElement;
  if (!root || root.nodeName !== 'song' || doc.getElementsByTagName('parsererror').length) return null;
  const get = n => child(root, n);

  let title = get('title').trim() || file.name.replace(/\.xml$/i, '');
  let num = ''; const hn = get('hymn_number').trim();
  if (/^\d+$/.test(hn)) num = String(+hn);
  if (o.num) {
    let m = title.match(/^(\d{1,4})\s*[.)\-–]\s*(.+)$/) || title.match(/^(\d{1,4})\s+(\D.*)$/);
    let tn = null;
    if (m) { tn = m[1]; title = m[2].trim(); }
    else {
      m = title.match(/^(.*\S)\s+(\d{1,4})$/);
      if (m && !/(psalm|ps\.?|rozdz\.?|rozdział|cz\.?|część|nr)$/i.test(m[1])) { tn = m[2]; title = m[1].trim(); }
    }
    if (tn !== null) {
      if (num && num !== String(+tn)) warn('numx', `Numer w tytule (${+tn}) różni się od numeru pieśni (${num})`);
      if (!num) num = String(+tn);
    }
  }
  const author = o.noAuthor ? '' : (get('author').trim() || get('copyright').trim());
  const ly = get('lyrics').replace(/\r/g, '');
  const pres = get('presentation').trim();

  // sekcje
  const secs = []; let cur = null;
  for (const raw of ly.split('\n')) {
    const tm = raw.match(/^\s*\[([^\]\n]{0,12})\]\s*(.*)$/);
    if (tm) {
      const t = normTag(tm[1]);
      if (t) {
        if (t.warn) warn('tag', t.warn);
        let key = t.key;
        if (secs.some(s => s.key === key)) {
          let k = 2; while (secs.some(s => s.key === key + '#' + k)) k++;
          key = key + '#' + k; warn('dup', `Znacznik [${tm[1]}] występuje kilka razy`);
        }
        cur = { key, L: t.L, n: t.n, raw: [] }; secs.push(cur);
        if (tm[2].trim()) cur.raw.push(' ' + tm[2].trim());
        continue;
      }
    }
    if (raw.startsWith('.') || raw.startsWith(';')) continue;           // akordy, komentarze
    if (!cur) {
      if (!raw.trim()) continue;
      cur = { key: 'V1', L: 'V', n: '1', raw: [] }; secs.push(cur);
      if (/^\s*\[[^\]]{0,12}\]/m.test(ly)) warn('notag', 'Tekst przed pierwszym znacznikiem – przyjęto Zwrotka 1');
    }
    cur.raw.push(raw);
  }
  // kilka zwrotek w jednej części (format OpenSong: cyfra w pierwszej kolumnie)
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    const digs = new Set(s.raw.map(r => (r.match(/^([1-9])(?![\d.)])/) || [])[1]).filter(Boolean));
    if (digs.size >= 2) {
      const parts = [...digs].sort().map(d => ({
        key: s.L + d, L: s.L, n: d,
        raw: s.raw.map(r => r.match(/^[1-9](?![\d.)])/) ? (r[0] === d ? ' ' + r.slice(1).replace(/^\s/, '') : null) : r).filter(r => r !== null),
      }));
      secs.splice(i, 1, ...parts); i += parts.length - 1;
      warn('multi', `Część [${s.key}] zawiera ${digs.size} zwrotki – rozdzielono`);
    }
  }
  // tekst: | nowa linia, || nowy slajd, etykiety „Ref.:” precz
  let didSplit = false;
  for (const s of secs) {
    const pages = [[]];
    for (const r of s.raw) {
      const l = (r.startsWith(' ') ? r.slice(1) : r).replace(/_/g, '').replace(/\s+$/, '')
        .replace(/^\s*(ref(ren)?\.?\s*:|ref\.)\s*/i, '')
        .replace(/([a-ząćęłńóśźż][.!?])(?=\p{Lu})/gu, '$1 ');
      l.split('||').forEach((g, gi) => {
        if (gi > 0) pages.push([]);
        for (const x of g.split('|')) { const y = x.trim(); if (y) pages[pages.length - 1].push(y); }
      });
    }
    s.pages = pages.filter(p => p.length).map(p => {
      if (!o.split) return p;
      const r = smartLines(p, o); if (r.changed) didSplit = true; return r.lines;
    });
  }
  if (didSplit) warn('split', 'Długie wersy podzielono automatycznie – sprawdź podział');
  const live = secs.filter(s => s.pages.length);

  const cnt = {};
  for (const s of live) (cnt[s.L] = cnt[s.L] || new Set()).add(s.n);
  const nameOf = s => s.L === 'V' ? (s.n ? `Zwrotka ${s.n}` : 'Zwrotka') : (cnt[s.L].size > 1 && s.n ? `${NAMES[s.L]} ${s.n}` : NAMES[s.L]);

  // kolejność
  let order = [];
  if (pres) {
    const miss = [];
    for (const tok of pres.split(/[\s,]+/).filter(Boolean)) {
      const t = normTag(tok);
      let s = t && live.find(x => x.key === t.key);
      if (!s && t) s = live.find(x => x.L === t.L && x.n === t.n && !x.key.includes('/'))
        || (!t.n && live.find(x => x.L === t.L))
        || (t.n && live.find(x => x.n === t.n && x.L === 'V' && !x.key.includes('/')));
      if (s) order.push(s); else { order.push({ miss: tok }); miss.push(tok); }
    }
    const map = new Map();
    for (const tok of new Set(miss)) {
      const t = normTag(tok);
      const used = new Set(map.values());
      const u = t && live.find(x => x.L === t.L && !order.includes(x) && !used.has(x));
      if (u) { map.set(tok, u); warn('miss', `Kolejność zawiera „${tok}” – brak takiej części, użyto „${nameOf(u)}”`); }
      else warn('miss', `Kolejność zawiera „${tok}”, a takiej części nie ma – pominięto`);
    }
    order = order.map(x => x.miss ? map.get(x.miss) : x).filter(Boolean);
    for (const s of live) if (!order.includes(s)) warn('unused', `${nameOf(s)} nie występuje w kolejności – pominięta`);
  }
  if (!order.length) {
    const chs = live.filter(s => s.L === 'C');
    if (o.order && chs.length === 1 && live.some(s => s.L === 'V')) {
      const ch = chs[0]; let seenV = false;
      for (const s of live) {
        if (s === ch) { if (!seenV) order.push(s); continue; }
        order.push(s);
        if (s.L === 'V') { seenV = true; order.push(ch); }
      }
      if (pres || live.length > 1) warn('order', 'Brak kolejności – ułożono: zwrotka, refren, zwrotka, refren…');
    } else {
      order = live.slice();
      if (pres && live.length > 1) warn('order', 'Kolejność nieczytelna – użyto kolejności z tekstu');
    }
  }
  const chunks = [];
  for (const s of order) for (const p of s.pages) chunks.push({ name: nameOf(s), text: p.join('\n') });
  if (!chunks.length) warn('empty', 'Pieśń nie ma tekstu – zostanie pominięta');
  return { title, num, author, chunks, warns: W, raw: ly, pres, skip: !chunks.length };
}

// Śpiewnik = podfolder w „Songs”; pliki luzem → „Pieśni luźne”
export function bookOf(path) {
  const parts = path.split('/').filter(Boolean); parts.pop();
  const i = parts.findIndex(p => p.toLowerCase() === 'songs');
  const b = i >= 0 ? parts[i + 1] : parts[parts.length - 1];
  return b ? b.replace(/_(\d+)_/g, '($1)').replace(/_/g, ' ').replace(/\s+/g, ' ').trim() : 'Pieśni luźne';
}

export function sortSongs(songs, mode) {
  const a = songs.filter(s => !s.skip);
  if (mode === 'num') a.sort((x, y) => (x.num === '' ? 1e9 : +x.num) - (y.num === '' ? 1e9 : +y.num) || x.title.localeCompare(y.title, 'pl'));
  else if (mode === 'title') a.sort((x, y) => x.title.localeCompare(y.title, 'pl'));
  return a;
}
