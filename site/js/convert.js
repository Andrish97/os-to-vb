// Konwersja pieśni OpenSong (XML) na części VisioBible.
// Bez zależności od przeglądarki: parser XML przekazuje się w `env.parseXml` (domyślnie DOMParser).

export const NAMES = { V: 'Zwrotka', C: 'Refren', B: 'Most', P: 'Solo', T: 'Zakończenie', E: 'Zakończenie', I: 'Wejście' };
export const CODES = {
  tag: 'Nietypowy znacznik części', order: 'Kolejność ułożona automatycznie', miss: 'Brak części z kolejności',
  unused: 'Część pominięta w kolejności', split: 'Automatyczny podział wersów', notag: 'Tekst bez znacznika',
  multi: 'Wiele zwrotek w jednej części', dup: 'Powtórzony znacznik', empty: 'Pusta pieśń', dupt: 'Powtórzony tytuł',
  numx: 'Różne numery', title: 'Tytuł z pierwszego wersu', numt: 'Liczba w tytule',
  nosong: 'Nie wygląda na pieśń', simt: 'Podobny tytuł', samet: 'Ten sam tekst co inna pieśń',
  'ai-przenies': 'AI: przenieść do „Inne”', 'ai-usun': 'AI: usunąć', 'ai-duplikat': 'AI: duplikat', 'ai-podziel': 'AI: kilka pieśni w jednej', 'ai-popraw': 'AI: zepsuty układ', ai: 'Poprawione przez AI', bi: 'Pieśń dwujęzyczna – sprawdź podział',
};
export const DEFAULTS = { num: true, order: true, split: true, max: 50, long: 70, noAuthor: false, sort: 'num', bi: true, sep: 'blank', fillC: true, expand: true, rep: true, repStyle: 'slash', repCustom: '/{tekst}/ x{n}' };
export const SEP_LINE = '――――――――';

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

/* ---------- języki (polski / angielski) ---------- */
const PL_WORDS = new Set('w z na nie się jest ty ci cię cie twój twoja twoje twa twe twym mój moja moje mym mnie nas nam że jak bóg boże pan panie panu jezus jezu jezusa dla od chcę chce chwała chwałę wielbię wielbić serce serca duch duchu święty życie zawsze wszystko jesteś tak już tylko tobie ciebie tobą przed oto wciąż tu dziś'.split(' '));
const EN_WORDS = new Set('the and you your my is are will of for with all lord god jesus love praise holy we our be it this that he his who what there sing heart grace how great name forever king worthy lift never always here now through only they she her them was were can'.split(' '));
export function langOf(line) {
  const t = line.toLowerCase();
  let pl = (t.match(/[ąęćłńóśźż]/g) || []).length * 2, en = 0;
  for (const w of t.match(/[\p{L}']+/gu) || []) { if (PL_WORDS.has(w)) pl++; if (EN_WORDS.has(w)) en++; }
  if (/\b(th|wh)[a-z]/.test(t)) en++;
  if (pl > en) return 'pl';
  if ((en >= 2 && pl === 0) || (en >= 3 && en > 2 * pl)) return 'en';
  return '?';
}
function stanzaLang(lines) {
  const c = { pl: 0, en: 0 };
  for (const l of lines) { const g = langOf(l); if (g !== '?') c[g]++; }
  if (c.pl && c.en && Math.min(c.pl, c.en) >= Math.max(1, (c.pl + c.en) * 0.25)) return 'mix';
  return c.pl > c.en ? 'pl' : c.en > c.pl ? 'en' : '?';
}
// Zwrotki jednej strony → strony z polskim u góry i angielskim pod separatorem
function bilingual(stanzas, o, fmt, warn, ctx) {
  const sep = o.sep === 'line' ? SEP_LINE : '';
  const join = (pl, en) => [...fmt(pl), sep, ...fmt(en)];
  const units = []; let interleaved = false;
  for (const st of stanzas) {
    const g = stanzaLang(st);
    if (g === 'mix') {
      const pl = [], en = []; let last = null; const lg = st.map(langOf);
      for (let i = 0; i < st.length; i++) {
        let x = lg[i] === '?' ? (last || lg.slice(i).find(v => v !== '?') || 'pl') : lg[i];
        (x === 'pl' ? pl : en).push(st[i]); last = x;
      }
      const switches = lg.filter(v => v !== '?').reduce((a, v, i, arr) => a + (i && v !== arr[i - 1] ? 1 : 0), 0);
      if (switches > 1) interleaved = true;
      units.push({ g: 'pair', pl, en });
    } else units.push({ g, lines: st });
  }
  // nieokreślone zwrotki (np. „Alleluja”) dziedziczą język poprzedniej
  units.forEach((u, i) => { if (u.g === '?') u.g = (units.slice(0, i).reverse().find(x => x.g === 'pl' || x.g === 'en') || units.slice(i).find(x => x.g === 'pl' || x.g === 'en') || { g: 'pl' }).g; });
  const pls = units.filter(u => u.g === 'pl'), ens = units.filter(u => u.g === 'en');
  const hasPair = units.some(u => u.g === 'pair');
  if (!hasPair && (!ens.length || !pls.length)) return [fmt(stanzas.flat())];   // jeden język – bez zmian
  ctx.paired = true;
  if (!ens.length || !pls.length) {
    if (interleaved) warn('bi', 'Języki przeplatały się wers po wersie – ułożono polski, potem angielski');
    return units.map(u => u.g === 'pair' ? join(u.pl, u.en) : fmt(u.lines));
  }
  const pages = [];
  const alt = units.every((u, i) => u.g === 'pair' || (u.g === 'pl' ? units[i + 1]?.g === 'en' : units[i - 1]?.g === 'pl'));
  if (alt) {
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.g === 'pair') pages.push(join(u.pl, u.en));
      else if (u.g === 'pl') { pages.push(join(u.lines, units[i + 1].lines)); i++; }
    }
  } else {
    const pairs = units.filter(u => u.g === 'pair').map(u => join(u.pl, u.en));
    const n = Math.max(pls.length, ens.length);
    for (let i = 0; i < n; i++) {
      if (pls[i] && ens[i]) pages.push(join(pls[i].lines, ens[i].lines));
      else pages.push(fmt((pls[i] || ens[i]).lines));
    }
    pages.unshift(...pairs);
    if (pls.length !== ens.length) warn('bi', `Polskich fragmentów jest ${pls.length}, angielskich ${ens.length} – sprawdź pary`);
  }
  if (interleaved) warn('bi', 'Języki przeplatały się wers po wersie – ułożono polski, potem angielski');
  return pages;
}

/* ---------- powtórzenia: użytkownik wybiera wzór, konwerter ujednolica ---------- */
export const REPEAT_STYLES = {
  slash: 'ukośniki: /tekst/ x2',
  colon: 'znak repetycji: /: tekst :/',
  bracket: 'nawiasy: [: tekst :]',
  paren: 'dopisek: tekst (x2)',
  expand: 'rozpisz – powtórz wersy',
  remove: 'usuń oznaczenia',
  custom: 'własny wzór',
};
// 1) wszystkie spotykane zapisy → postać kanoniczna „/tekst/ xN” (N może nie być)
function canonRepeats(t) {
  t = t.replace(/\[:\s*([\s\S]*?)\s*:\](?:\s*[x×]\s*(\d+))?/gi, (m, x, n) => `/${x}/ x${n || 2}`);
  t = t.replace(/\/\s*:\s*([\s\S]*?)\s*:\s*\/(?:\s*[x×]\s*(\d+)|\s*(\d+)\s*[x×](?![\p{L}]))?/giu, (m, x, n, n2) => `/${x}/ x${n || n2 || 2}`);
  t = t.replace(/^\/\s+(?=\S)/gm, '/');
  t = t.replace(/(\S)\s+\/(?=\s*(?:[x×]\s*\d|\d+\s*[x×]|$))/gimu, '$1/');
  t = t.replace(/\/\s*[x×]\s*(\d+)/gi, '/ x$1').replace(/\/\s*(\d+)\s*[x×](?![\p{L}])/giu, '/ x$1');
  t = t.replace(/(\S)\s+[x×]\s+(\d+)\b/gi, '$1 x$2').replace(/(\S)\s*[×]\s*(\d+)\b/g, '$1 x$2');
  let out = t.split('\n').map(l => l.replace(/\s+$/, ''));
  const bare = l => l.replace(/^\/|\/\s*x\d+$/g, '').replace(/[^\p{L}\d]+/gu, '').toLowerCase();
  // „/wers/ x2” i zaraz pod nim ten sam wers wypisany drugi raz → jeden
  return out.filter((l, i) => !(i > 0 && /^\/.*\/ x\d+$/.test(out[i - 1]) && bare(l) && bare(l) === bare(out[i - 1])));
}
// 2) postać kanoniczna → wybrany wzór
export function normRepeats(lines, style = 'slash', custom = '/{tekst}/ x{n}') {
  const L = canonRepeats(lines.join('\n'));
  if (style === 'slash') return L;
  const out = [];
  for (let i = 0; i < L.length; i++) {
    if (!L[i].startsWith('/')) { out.push(L[i]); continue; }
    // blok od linii zaczynającej się „/” do linii kończącej się „/” albo „/ xN”
    let j = i; while (j < L.length && !/\/( x\d+)?$/.test(j === i ? L[j].slice(1) : L[j])) j++;
    if (j >= L.length) { out.push(L[i]); continue; }
    const m = L[j].match(/\/( x(\d+))?$/);
    const n = m[2] ? +m[2] : 2;
    const block = L.slice(i, j + 1);
    block[0] = block[0].slice(1);
    block[block.length - 1] = block[block.length - 1].replace(/\/( x\d+)?$/, '').replace(/\s+$/, '');
    const last = block.length - 1;
    const cnt = k => k !== 2 ? ` x${k}` : '';
    if (style === 'expand') { for (let k = 0; k < n; k++) out.push(...block); }
    else if (style === 'remove') out.push(...block);
    else {
      let pre, post;
      if (style === 'colon') { pre = '/: '; post = ' :/' + cnt(n); }
      else if (style === 'bracket') { pre = '[: '; post = ' :]' + cnt(n); }
      else if (style === 'paren') { pre = ''; post = ` (x${n})`; }
      else {
        const tpl = custom.includes('{tekst}') ? custom : '/{tekst}/ x{n}';
        [pre, post] = tpl.replace(/\{n\}/g, n).split('{tekst}');
      }
      block[0] = pre + block[0]; block[last] = block[last] + post;
      out.push(...block);
    }
    i = j;
  }
  return out;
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
    let m = title.match(/^(\d{1,4})\s*[.,)\-–]\s*(.+)$/) || title.match(/^(\d{1,4})\s+(\D.*)$/);
    let tn = null;
    if (m) { tn = m[1]; title = m[2].trim(); }
    else if ((m = title.match(/^(\d{1,4})\.?$/))) { tn = m[1]; title = ''; }
    else {
      m = title.match(/^(.*\S)\s+(\d{1,4})$/);
      if (m && !/(^|\s)(psalm|ps\.?|rozdz\.?|rozdział|cz\.?|część|nr\.?)$/i.test(m[1])) { tn = m[2]; title = m[1].trim(); }
    }
    if (tn !== null) {
      if (num && num !== String(+tn)) warn('numx', `Numer w tytule (${+tn}) różni się od numeru pieśni (${num})`);
      if (!num) num = String(+tn);
    }
  }
  if (/\d/.test(title)) warn('numt', `Tytuł „${title}” zawiera liczbę – sprawdź, czy to nie numer pieśni`);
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
  // tekst: | nowa linia, || nowy slajd, etykiety „Ref.:” precz; puste linie dzielą zwrotki (tryb dwujęzyczny)
  let didSplit = false;
  const biCtx = { paired: false };
  // tryb dwujęzyczny tylko, gdy w pieśni naprawdę jest angielski (≥ 2 wersy i ≥ 20% tekstu)
  const allLines = secs.flatMap(s => s.raw).filter(r => r.trim());
  const enLines = allLines.filter(l => langOf(l) === 'en').length;
  const useBi = o.bi && enLines >= 2 && enLines >= allLines.length * 0.2;
  const fmt = p => { if (o.rep) p = normRepeats(p, o.repStyle, o.repCustom); if (!o.split) return p; const r = smartLines(p, o); if (r.changed) didSplit = true; return r.lines; };
  for (const s of secs) {
    const pages = [[[]]];
    for (const r of s.raw) {
      const l = (r.startsWith(' ') ? r.slice(1) : r).replace(/_/g, '').replace(/\s+$/, '')
        .replace(/^\s*(ref(ren)?\.?\s*:|ref\.)\s*/i, '')
        .replace(/([a-ząćęłńóśźż][.!?])(?=\p{Lu})/gu, '$1 ');
      if (!l.trim()) { const pg = pages[pages.length - 1]; if (pg[pg.length - 1].length) pg.push([]); continue; }
      l.split('||').forEach((g, gi) => {
        if (gi > 0) pages.push([[]]);
        for (const x of g.split('|')) { const y = x.trim(); if (y) { const pg = pages[pages.length - 1]; pg[pg.length - 1].push(y); } }
      });
    }
    const pgs = pages.map(p => p.filter(st => st.length)).filter(p => p.length);
    s.pages = useBi ? pgs.flatMap(p => bilingual(p, o, fmt, warn, biCtx)) : pgs.map(p => fmt(p.flat()));
  }
  if (didSplit) warn('split', 'Długie wersy podzielono automatycznie – sprawdź podział');
  let live = secs.filter(s => s.pages.length);
  // jedna wielka część dwujęzyczna (cała pieśń w jednym bloku) → osobne części; powtarzający się fragment = refren
  let exploded = false;
  if (o.bi && biCtx.paired && live.length === 1 && live[0].pages.length > 1 && !pres.split(/[\s,]+/).filter(Boolean).slice(1).length) {
    const key = p => p.join(' ').toLowerCase().replace(/[^\p{L}]+/gu, '');
    const cnt = new Map(); for (const p of live[0].pages) cnt.set(key(p), (cnt.get(key(p)) || 0) + 1);
    const ref = [...new Set(live[0].pages.map(key).filter(k => cnt.get(k) > 1))];
    let v = 0;
    live = live[0].pages.map((p, i) => {
      const k = key(p), r = ref.indexOf(k);
      return r >= 0 ? { key: 'C' + (ref.length > 1 ? r + 1 : ''), L: 'C', n: ref.length > 1 ? String(r + 1) : '', pages: [p] }
        : { key: 'V' + (++v), L: 'V', n: String(v), pages: [p] };
    });
    exploded = true;
    warn('bi', `Pieśń w jednym bloku podzielono na ${live.length} części${ref.length ? ' (powtarzający się fragment = refren)' : ''}`);
  }

  const cnt = {};
  for (const s of live) (cnt[s.L] = cnt[s.L] || new Set()).add(s.n);
  const nameOf = s => s.L === 'V' ? (s.n ? `Zwrotka ${s.n}` : 'Zwrotka') : (cnt[s.L].size > 1 && s.n ? `${NAMES[s.L]} ${s.n}` : NAMES[s.L]);

  // kolejność
  let order = [];
  if (exploded) order = live.slice();
  else if (pres) {
    // literówki w kolejności: „3V” → V3, „V2.2” → V2/2, „V78” → V7 V8 (gdy nie ma V78, a są V7 i V8)
    const has = k => live.some(x => x.key === k || x.key.startsWith(k + '#'));
    const toks = pres.split(/[\s,]+/).filter(Boolean).flatMap(tok => {
      let t = tok.replace(/^(\d+)([A-Za-z])$/, '$2$1').replace(/^([A-Za-z]*\d+)\.(\d+)$/, '$1/$2');
      const m = t.match(/^([A-Za-z])(\d)(\d)$/);
      if (m && !has(m[1].toUpperCase() + m[2] + m[3]) && has(m[1].toUpperCase() + m[2]) && has(m[1].toUpperCase() + m[3])) return [m[1] + m[2], m[1] + m[3]];
      return [t];
    });
    const miss = [];
    for (const tok of toks) {
      const t = normTag(tok);
      // przy powtórzonych znacznikach (np. [CCC] [CC] [CCCC]) bierz kolejną jeszcze nieużytą wersję
      const cands = t ? live.filter(x => x.key === t.key || x.key.startsWith(t.key + '#')) : [];
      let s = cands.find(x => !order.includes(x)) || cands[0];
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
    // części pominięte w kolejności NIE giną: refren, gdy kolejność w ogóle nie ma refrenu → po każdej zwrotce;
    // reszta → wstawiona w miejscu z tekstu (po ostatnim wystąpieniu części, która ją poprzedza)
    const unusedNow = live.filter(s => !order.includes(s));
    const chorusless = !order.some(s => s.L === 'C');
    const loneC = unusedNow.filter(s => s.L === 'C');
    if (o.fillC && chorusless && loneC.length === 1 && order.some(s => s.L === 'V')) {
      const ch = loneC[0]; const out = [];
      const base = k => k.split(/[/#]/)[0];
      order.forEach((s, i) => {
        out.push(s);
        const nx = order[i + 1];
        if (s.L === 'V' && !(nx && nx.L === 'V' && base(nx.key) === base(s.key))) out.push(ch);   // po zwrotce (i jej ciągu dalszym V1/2)
      });
      order = out;
      warn('unused', `${nameOf(ch)} nie był w kolejności – wstawiono po każdej zwrotce`);
    }
    for (const s of live) {
      if (order.includes(s)) continue;
      const idx = live.indexOf(s);
      let at = -1;
      for (let j = idx - 1; j >= 0 && at < 0; j--) at = order.lastIndexOf(live[j]);
      const prev = order[at];
      let addC = null;
      if (s.L === 'V' && at >= 0) {
        // zwrotka: za refrenem, który idzie po poprzedniej; jeśli po każdej zwrotce jest refren – też dodaj refren
        while (order[at + 1] && order[at + 1].L === 'C') at++;
        const vs = order.map((x, i) => [x, i]).filter(([x]) => x.L === 'V' && !x.key.includes('/'));
        if (vs.length && vs.every(([x, i]) => order[i + 1] && order[i + 1].L === 'C')) addC = order[vs[vs.length - 1][1] + 1];
      }
      order.splice(at + 1, 0, ...(addC ? [s, addC] : [s]));
      warn('unused', `${nameOf(s)} nie była w kolejności – wstawiono ${prev ? `po „${nameOf(prev)}”` : 'na początku'}`);
    }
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
  // bez powtarzania: każda część raz – zwrotki i inne części jak w tekście, refren bez numeru po 1. zwrotce,
  // refren z numerem (C2) po zwrotce o tym numerze; powielić refreny można potem w Visio Bible („Powiel refren”)
  if (!o.expand && !exploded) {
    const txt = x => x.pages.flat().join('\n');
    const uniq = live.filter(x => !(x.key.includes('#') && live.some(y => y !== x && y.key === x.key.split('#')[0] && txt(y) === txt(x))));
    const out = uniq.filter(x => x.L !== 'C');
    const base = k => k.split(/[/#]/)[0];
    for (const c of uniq.filter(x => x.L === 'C')) {
      let at = c.n ? out.findIndex(x => x.L === 'V' && x.n === c.n) : out.findIndex(x => x.L === 'V');
      if (at < 0) {                       // brak zwrotki-kotwicy → miejsce z tekstu
        const idx = uniq.indexOf(c); for (let j = idx - 1; j >= 0 && at < 0; j--) at = out.indexOf(uniq[j]);
        if (at < 0) { out.unshift(c); continue; }
      } else {
        while (out[at + 1] && out[at + 1].L === 'V' && base(out[at + 1].key) === base(out[at].key)) at++;   // za ciągiem dalszym V1/2
      }
      while (out[at + 1] && out[at + 1].L === 'C') at++;   // kolejny refren za poprzednim
      out.splice(at + 1, 0, c);
    }
    order = out;
    for (let i = W.length - 1; i >= 0; i--) if (['order', 'unused', 'miss'].includes(W[i].code)) W.splice(i, 1);
  }
  const chunks = [];
  for (const s of order) for (const p of s.pages) chunks.push({ name: nameOf(s), text: p.join('\n') });
  if (!chunks.length) warn('empty', 'Pieśń nie ma tekstu – zostanie pominięta');
  // podejrzane: odliczanie, ogłoszenia, linki, prawie brak tekstu, setki części
  {
    const all = chunks.map(c => c.text).join('\n');
    const letters = (all.match(/\p{L}/gu) || []).length, nonspace = all.replace(/\s/g, '').length;
    const words = (all.match(/\p{L}{2,}/gu) || []).length;
    const why = [];
    if ((title.match(/\p{L}/gu) || []).length < 2 && title) why.push('tytuł to tylko „' + title + '”');
    if (/zaraz zaczynamy|odliczani|og[łl]osze|przerwa|kolekta|witamy|\btest\b|slajd|baner|pauza|countdown|\bvideo\b|\bwideo\b|\bfilm\b/i.test(title)) why.push('tytuł wygląda na ogłoszenie/slajd');
    if (nonspace > 0 && letters / nonspace < 0.5) why.push('tekst to głównie cyfry lub znaki');
    if (chunks.length && words < 5) why.push('prawie nie ma słów');
    if (/https?:\/\/|www\.|\S+@\S+\.\w/.test(all)) why.push('tekst zawiera link lub e-mail');
    if (chunks.length > 30) why.push(`aż ${chunks.length} części`);
    if (why.length) warn('nosong', 'Nie wygląda na pieśń: ' + why.join(', '));
  }
  if (!title) {
    let t = (chunks[0]?.text.split('\n')[0] || file.name.replace(/\.xml$/i, ''))
      .replace(/\/\s*x\d+.*$/i, '').replace(/[\/\[\]:]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (t.length > 45) t = t.split(/[,.;!?]/)[0].trim();
    title = t.replace(/[,.;:\s]+$/, '');
    warn('title', `Tytuł był samym numerem – nadano tytuł z pierwszego wersu: „${title}”`);
  }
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

// Sprawdzenia w obrębie śpiewnika: ten sam lub podobny tytuł, ten sam tekst pod innym tytułem.
const normTitle = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l')
  .replace(/\(.*?\)/g, ' ').replace(/\bv\d+\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const normText = s => s.chunks.map(c => c.text).join(' ').toLowerCase().replace(/[^\p{L}]+/gu, '');
export function bookChecks(songs) {
  const live = songs.filter(s => !s.skip);
  for (const s of songs) s.warns = s.warns.filter(w => !['dupt', 'simt', 'samet'].includes(w.code));
  const label = s => `${s.num ? s.num + '. ' : ''}„${s.title}”`;
  const paren = t => (t.match(/\(([^)]*)\)/) || [])[1]?.trim().toLowerCase() || '';
  const byTitle = new Map(), byNorm = new Map(), byText = new Map();
  for (const s of live) {
    const k = s.title.toLowerCase().trim(), n = normTitle(s.title), t = normText(s);
    const same = byTitle.get(k);
    let sim = n && byNorm.get(n);
    if (sim && paren(sim.title) && paren(s.title) && paren(sim.title) !== paren(s.title)) sim = null;  // „Hosanna (A)” ≠ „Hosanna (B)”
    const txt = t.length > 20 ? byText.get(t) : null;
    // ostrzeżenie dostają obie pieśni z pary – zdecydujesz, którą zostawić
    const pair = (o, code, msg) => { s.warns.push({ code, msg: msg(o) }); o.warns.push({ code, msg: msg(s) }); };
    if (txt) pair(txt, 'samet', o => txt === same ? `Duplikat: taki sam tytuł i tekst ma ${label(o)}` : txt === sim ? `Prawie na pewno duplikat: podobny tytuł i ten sam tekst ma ${label(o)}` : `Taki sam tekst ma ${label(o)} – możliwy duplikat pod innym tytułem`);
    else if (same) pair(same, 'dupt', o => `Taki sam tytuł ma ${label(o)} (inny tekst)`);
    else if (sim) pair(sim, 'simt', o => `Podobny tytuł ma ${label(o)} – może to ta sama pieśń`);
    if (!byTitle.has(k)) byTitle.set(k, s);
    if (n && !byNorm.has(n)) byNorm.set(n, s);
    if (t.length > 20 && !byText.has(t)) byText.set(t, s);
  }
}
