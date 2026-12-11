import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { inflateSync } from 'node:zlib';
import { convert, bookOf, normTag, sortSongs, DEFAULTS } from '../site/js/convert.js';
import { buildVbm } from '../site/js/vbm.js';

const env = { parseXml: t => new DOMParser({ onError: () => {} }).parseFromString(t, 'text/xml') };
const song = (title, lyrics, presentation = '', extra = '') =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<song>\n  <title>${title}</title>\n  <author></author>\n  <presentation>${presentation}</presentation>\n${extra}  <lyrics>${lyrics}</lyrics>\n</song>`;
const conv = (xml, o = {}) => convert({ path: 'Songs/Test/a.xml', name: 'a.xml', text: xml }, { ...DEFAULTS, ...o }, env);

test('znaczniki części', () => {
  assert.equal(normTag('1').key, 'V1');
  assert.equal(normTag('c').key, 'C');
  assert.equal(normTag('V2/2').key, 'V2/2');
  assert.equal(normTag('CCCV1').key, 'V1');
  assert.equal(normTag('REF').key, 'C');
  assert.equal(normTag(':Zmartwychwstał Pan,:'), null);
});

test('numer z tytułu, kolejność, akordy, etykiety', () => {
  const s = conv(song('Boże Ojcze 209', '[1]\n.G  D\n Boże Ojcze nie wiem\n Jak żyć\n\n[C]\n Ref.: Będę śpiewał Ci\n /na chwałę/ x2\n\n[2]\n Druga zwrotka', '1 C 2 C'));
  assert.equal(s.title, 'Boże Ojcze');
  assert.equal(s.num, '209');
  assert.deepEqual(s.chunks.map(c => c.name), ['Zwrotka 1', 'Refren', 'Zwrotka 2', 'Refren']);
  assert.equal(s.chunks[0].text, 'Boże Ojcze nie wiem\nJak żyć');
  assert.equal(s.chunks[1].text, 'Będę śpiewał Ci\n/na chwałę/ x2');
  assert.equal(s.warns.length, 0);
});

test('numer na początku tytułu i brak kolejności', () => {
  const s = conv(song('223. Bez zasług mych', '[V1]\n a\n[C]\n r\n[V2]\n b'));
  assert.equal(s.num, '223');
  assert.equal(s.title, 'Bez zasług mych');
  assert.deepEqual(s.chunks.map(c => c.text), ['a', 'r', 'b', 'r']);
  assert.ok(s.warns.some(w => w.code === 'order'));
});

test('„Psalm 23” zostaje w tytule, „deszcz 239” nie', () => {
  assert.equal(conv(song('Psalm 23', '[V1]\n a')).title, 'Psalm 23');
  assert.ok(conv(song('Psalm 23', '[V1]\n a')).warns.some(w => w.code === 'numt'));
  assert.ok(!conv(song('Boże Ojcze 209', '[V1]\n a')).warns.some(w => w.code === 'numt'));
  assert.equal(conv(song('Pieśń cz. 2', '[V1]\n a')).title, 'Pieśń cz. 2');
  const s = conv(song('Przyjdź jak deszcz 239', '[V1]\n a'));
  assert.equal(s.title, 'Przyjdź jak deszcz'); assert.equal(s.num, '239');
  const c = conv(song('805, Oto przychodzę rychło', '[V1]\n a'));
  assert.equal(c.title, 'Oto przychodzę rychło'); assert.equal(c.num, '805');
  const d = conv(song('1641.', '[V1]\n /Wielki jest Pan,/ x2\n drugi'));
  assert.equal(d.num, '1641'); assert.equal(d.title, 'Wielki jest Pan'); assert.ok(d.warns.some(w => w.code === 'title'));
});

test('powtórzenia [: :] to tekst, nie znacznik', () => {
  const s = conv(song('X', '[V1]\n a\n[:Zmartwychwstał Pan,:]\n b'));
  assert.equal(s.chunks.length, 1);
  assert.match(s.chunks[0].text, /\/Zmartwychwstał Pan,\/ x2/);
});

test('literówka w kolejności → nieużyta część tego typu', () => {
  const s = conv(song('X', '[V1]\n a\n[C]\n r\n[V3]\n c', 'V1 C V2 C'));
  assert.deepEqual(s.chunks.map(c => c.name), ['Zwrotka 1', 'Refren', 'Zwrotka 3', 'Refren']);
  assert.ok(s.warns.some(w => w.code === 'miss'));
});

test('części pominięte w kolejności nie giną', () => {
  const names = (ly, pr) => conv(song('X', ly, pr)).chunks.map(c => c.name);
  // refren nieobecny w kolejności → po każdej zwrotce
  assert.deepEqual(names('[V1]\n a\n[C]\n r\n[V2]\n b', 'V1 V2'), ['Zwrotka 1', 'Refren', 'Zwrotka 2', 'Refren']);
  assert.deepEqual(conv(song('X', '[V1]\n a\n[C]\n r\n[V2]\n b', 'V1 V2'), { fillC: false }).chunks.map(c => c.name), ['Zwrotka 1', 'Refren', 'Zwrotka 2']);
  // zwrotka nieobecna → w miejscu z tekstu
  assert.deepEqual(names('[V1]\n a\n[C]\n r\n[V2]\n b\n[V3]\n c\n[V4]\n d', 'V1 C V2 C V3 C'), ['Zwrotka 1', 'Refren', 'Zwrotka 2', 'Refren', 'Zwrotka 3', 'Refren', 'Zwrotka 4', 'Refren']);
  assert.deepEqual(names('[V1]\n a\n[V2]\n b\n[V3]\n c', 'V1 V2'), ['Zwrotka 1', 'Zwrotka 2', 'Zwrotka 3']);
  // literówki: V78 → V7 V8, 3V → V3, V2.2 → V2/2
  assert.deepEqual(names('[V6]\n f\n[V7]\n g\n[V8]\n h', 'V6 V78'), ['Zwrotka 6', 'Zwrotka 7', 'Zwrotka 8']);
  assert.deepEqual(names('[V1]\n a\n[C]\n r\n[V3]\n c', 'V1 C 3V C'), ['Zwrotka 1', 'Refren', 'Zwrotka 3', 'Refren']);
  assert.deepEqual(names('[V2]\n a\n[V2/2]\n b', 'V2 V2.2'), ['Zwrotka 2', 'Zwrotka 2']);
  // powtórzone znaczniki [CCC] [CC] [CCCC] → trzy różne części
  assert.equal(conv(song('X', '[CCC]\n a\n[CC]\n b\n[CCCC]\n c', 'CCC CC CCCC')).chunks.map(c => c.text).join(), 'a,b,c');
});

test('znacznik z tekstem w tej samej linii i kontynuacja V1/2', () => {
  const s = conv(song('X', '[1]Pierwszy wers\n drugi\n[V1/2]\n dalej', 'V1 V1/2'));
  assert.deepEqual(s.chunks.map(c => [c.name, c.text]), [['Zwrotka 1', 'Pierwszy wers\ndrugi'], ['Zwrotka 1', 'dalej']]);
});

test('podział || na slajdy i | na wersy', () => {
  const s = conv(song('X', '[V1]\n a|b||c'));
  assert.deepEqual(s.chunks.map(c => c.text), ['a\nb', 'c']);
});

test('inteligentny podział jednej długiej linijki', () => {
  const s = conv(song('X', '[V1]\n Alleluja, chwalcie Pana, Nućcie Jemu chwałę, cześć! Chwalcie, wszyscy aniołowie, Głosząc Jego łaski wieść!'));
  assert.deepEqual(s.chunks[0].text.split('\n'), ['Alleluja, chwalcie Pana,', 'Nućcie Jemu chwałę, cześć!', 'Chwalcie, wszyscy aniołowie,', 'Głosząc Jego łaski wieść!']);
  assert.ok(s.warns.some(w => w.code === 'split'));
  assert.equal(conv(song('X', '[V1]\n Alleluja, chwalcie Pana, Nućcie Jemu chwałę, cześć! Chwalcie, wszyscy aniołowie'), { split: false }).chunks[0].text.split('\n').length, 1);
});

test('wiele zwrotek w jednej części (cyfry w pierwszej kolumnie)', () => {
  const s = conv(song('X', '[V]\n1Pierwsza\n2Druga\n'));
  assert.deepEqual(s.chunks.map(c => [c.name, c.text]), [['Zwrotka 1', 'Pierwsza'], ['Zwrotka 2', 'Druga']]);
});

test('BOM, nie-pieśń i pusta pieśń', () => {
  assert.ok(conv('﻿' + song('X', '[V1]\n a')));
  assert.equal(conv('<?xml version="1.0"?><set/>'), null);
  assert.equal(conv(song('X', '')).skip, true);
});

test('śpiewnik z folderu', () => {
  assert.equal(bookOf('openSong/Songs/Zbiór Pieśni _2000_/a.xml'), 'Zbiór Pieśni (2000)');
  assert.equal(bookOf('Songs/a.xml'), 'Pieśni luźne');
  assert.equal(bookOf('a.xml'), 'Pieśni luźne');
});

// Odczyt .vbm – ta sama struktura, którą czyta VisioBible
function readVbm(buf) {
  const b = Buffer.from(buf);
  assert.equal(b.subarray(0, 16).toString('latin1'), 'VisioBibleModule');
  const comp = b.readUInt32LE(20), raw = b.readUInt32LE(24);
  const start = b.length - 4 - comp;
  const d = inflateSync(b.subarray(start, start + comp));
  assert.equal(d.length, raw);
  let p = 0;
  const s = () => { const n = d.readUInt16LE(p); p += 2; const t = d.subarray(p, p + 2 * n).toString('utf16le'); p += 2 * n; return t; };
  const i = () => { const v = d.readUInt32LE(p); p += 4; return v; };
  const head = { name: s(), short: s(), z: i(), desc: s() };
  const songs = [];
  for (let k = i(); k > 0; k--) {
    const so = { title: s(), a: s(), author: s(), x: i(), meta: s(), chunks: [] };
    for (let c = i(); c > 0; c--) so.chunks.push({ name: s(), text: s(), f: i() });
    songs.push(so);
  }
  assert.equal(i(), 0); assert.equal(p, d.length);
  return { head, songs, tail: b.subarray(b.length - 4) };
}

test('zapis .vbm', async () => {
  const a = conv(song('Druga 2', '[V1]\n b')), b = conv(song('Pierwsza 1', '[V1]\n a\n b'));
  const buf = await buildVbm({ name: 'Śpiewnik Test', short: 'Test' }, sortSongs([a, b], 'num'));
  const v = readVbm(buf);
  assert.equal(v.head.name, 'Śpiewnik Test');
  assert.deepEqual(v.songs.map(s => s.title), ['Pierwsza', 'Druga']);
  assert.equal(v.songs[0].meta, '$TUNE$=\r\n$ID$=1\r\n');
  assert.equal(v.songs[0].chunks[0].text, 'a\r\nb\r\n');
  assert.deepEqual([...v.tail], [0, 0, 0, 0]);
});

test('dwujęzyczne: [V1] polski, pusta linia, angielski', () => {
  const s = conv(song('Wielki Bóg', '[V1]\n Wielki jest nasz Bóg, śpiewajmy Mu\n Niech wywyższone będzie Jego imię\n\n How great is our God, sing with me\n How great is our God, and all will see\n[C]\n Jezus jest Panem\n\n Jesus is Lord\n[V2]\n Druga zwrotka po polsku, Ty jesteś Panem\n\n The second verse in English for the Lord', 'V1 C V2 C'));
  assert.deepEqual(s.chunks.map(c => c.name), ['Zwrotka 1', 'Refren', 'Zwrotka 2', 'Refren']);
  assert.equal(s.chunks[0].text, 'Wielki jest nasz Bóg, śpiewajmy Mu\nNiech wywyższone będzie Jego imię\n\nHow great is our God, sing with me\nHow great is our God, and all will see');
  assert.equal(s.chunks[1].text, 'Jezus jest Panem\n\nJesus is Lord');
  const line = conv(song('X', '[V1]\n Jezus jest Panem\n\n Jesus is Lord\n[V2]\n Ty jesteś Królem\n\n You are the King'), { sep: 'line' });
  assert.equal(line.chunks[0].text, 'Jezus jest Panem\n――――――――\nJesus is Lord');
});

test('dwujęzyczne: cała pieśń w jednym bloku → części, powtórka = refren', () => {
  const s = conv(song('X', '[V1]\n Zwrotka pierwsza, Ty jesteś mój\n\n First verse, you are my Lord\n\n Refren dla Ciebie Panie\n\n Chorus for you Lord\n\n Zwrotka druga, wielbię Cię\n\n Second verse, I praise you\n\n Refren dla Ciebie Panie\n\n Chorus for you Lord'));
  assert.deepEqual(s.chunks.map(c => c.name), ['Zwrotka 1', 'Refren', 'Zwrotka 2', 'Refren']);
  assert.ok(s.warns.some(w => w.code === 'bi'));
});

test('jednojęzyczna część z pustymi liniami zostaje jednym slajdem', () => {
  const s = conv(song('X', '[V1]\n Pierwsza linia, Panie\n\n Druga linia dla Ciebie'));
  assert.equal(s.chunks.length, 1);
  assert.equal(s.chunks[0].text, 'Pierwsza linia, Panie\nDruga linia dla Ciebie');
});

test('wykrywanie języka', async () => {
  const { langOf } = await import('../site/js/convert.js');
  assert.equal(langOf('Wielki jest nasz Bóg'), 'pl');
  assert.equal(langOf('How great is our God'), 'en');
  assert.equal(langOf('Alleluja'), '?');
});

test('ujednolicenie powtórzeń', async () => {
  const { normRepeats } = await import('../site/js/convert.js');
  const n = t => normRepeats(t.split('\n')).join('\n');
  assert.equal(n('/Przyjdźmy tam\nBoży tron/  x2'), '/Przyjdźmy tam\nBoży tron/ x2');
  assert.equal(n('/: Abba, Ojcze\nO Boże mój.  : / x 2'), '/Abba, Ojcze\nO Boże mój./ x2');
  assert.equal(n('/: Jezus woła :/'), '/Jezus woła/ x2');
  assert.equal(n('[:Niech są pełne Jego chwały.:]\nNiech są pełne Jego chwały\nNiebo, ziemia'), '/Niech są pełne Jego chwały./ x2\nNiebo, ziemia');
  assert.equal(n('/ Jezus zmartwychwstał / x3'), '/Jezus zmartwychwstał/ x3');
  assert.equal(n('/Raduj się/2x'), '/Raduj się/ x2');
  assert.equal(n('Alleluja x 2'), 'Alleluja x2');
  assert.equal(n('Ty i ja / my razem'), 'Ty i ja / my razem');
});

test('wzór powtórzeń wybrany przez użytkownika', async () => {
  const { normRepeats } = await import('../site/js/convert.js');
  const src = ['/: Abba, Ojcze', 'O Boże mój. :/ x 3', 'Inny wers', '[:Alleluja:]'];
  const n = (st, c) => normRepeats(src, st, c).join('\n');
  assert.equal(n('slash'), '/Abba, Ojcze\nO Boże mój./ x3\nInny wers\n/Alleluja/ x2');
  assert.equal(n('colon'), '/: Abba, Ojcze\nO Boże mój. :/ x3\nInny wers\n/: Alleluja :/');
  assert.equal(n('bracket'), '[: Abba, Ojcze\nO Boże mój. :] x3\nInny wers\n[: Alleluja :]');
  assert.equal(n('paren'), 'Abba, Ojcze\nO Boże mój. (x3)\nInny wers\nAlleluja (x2)');
  assert.equal(n('remove'), 'Abba, Ojcze\nO Boże mój.\nInny wers\nAlleluja');
  assert.equal(n('expand'), 'Abba, Ojcze\nO Boże mój.\nAbba, Ojcze\nO Boże mój.\nAbba, Ojcze\nO Boże mój.\nInny wers\nAlleluja\nAlleluja');
  assert.equal(n('custom', '{tekst} ({n}×)'), 'Abba, Ojcze\nO Boże mój. (3×)\nInny wers\nAlleluja (2×)');
});

test('podejrzane: odliczanie i ogłoszenia', () => {
  const t = conv(song('Zaraz zaczynamy! (2 min)', '[1]\n 2:00\n[2]\n 1:59\n[3]\n 1:58'));
  assert.ok(t.warns.some(w => w.code === 'nosong'));
  assert.ok(!conv(song('Maranatha', '[V1]\n Maranatha, nadchodzi Jezus\n Maranatha, przyjdź Panie już.')).warns.some(w => w.code === 'nosong'));
  assert.ok(conv(song('Info', '[V1]\n Zapisy na www.kosciol.pl')).warns.some(w => w.code === 'nosong'));
});

test('duplikaty w śpiewniku', async () => {
  const { bookChecks } = await import('../site/js/convert.js');
  const a = conv(song('Oceany', '[V1]\n Wołasz mnie na wody, gdzie nieznany ląd')),
    b = conv(song('Oceany v2', '[V1]\n Wołasz mnie na wody, gdzie nieznany ląd')),
    c = conv(song('Oceany', '[V1]\n Zupełnie inny tekst tej pieśni tutaj')),
    d = conv(song('Inny tytuł', '[V1]\n Wołasz mnie na wody, gdzie nieznany ląd'));
  const e = conv(song('Hosanna (słaby powie)', '[V1]\n Niech słaby powie: mocny jestem')),
    f = conv(song('Hosanna (patrzę na Króla)', '[V1]\n Patrzę na Króla chwały, który przyszedł'));
  bookChecks([a, b, c, d, e, f]);
  const k = x => x.warns.map(w => w.code).filter(c => ['dupt', 'simt', 'samet'].includes(c));
  assert.deepEqual(k(a), ['samet', 'dupt', 'samet']);
  assert.deepEqual(k(b), ['samet']);
  assert.match(b.warns.find(w => w.code === 'samet').msg, /podobny tytuł/);
  assert.deepEqual(k(c), ['dupt']);
  assert.deepEqual(k(d), ['samet']);
  assert.deepEqual(k(f), []);
});

test('bez powtarzania: każda część raz', () => {
  const names = (ly, pr) => conv(song('X', ly, pr), { expand: false }).chunks.map(c => c.name);
  assert.deepEqual(names('[V1]\n a\n[C]\n r\n[V2]\n b\n[V3]\n c', 'V1 C V2 C V3 C V1'), ['Zwrotka 1', 'Refren', 'Zwrotka 2', 'Zwrotka 3']);
  assert.deepEqual(names('[V1]\n a\n[V2]\n b\n[C1]\n r\n[C2]\n s\n[B]\n m', 'V1 C1 V2 C2 B C2'), ['Zwrotka 1', 'Refren 1', 'Zwrotka 2', 'Refren 2', 'Most']);
  assert.deepEqual(names('[C]\n r\n[V1]\n a\n[V2]\n b', ''), ['Zwrotka 1', 'Refren', 'Zwrotka 2']);
  assert.deepEqual(names('[V1]\n a\n[C]\n r\n[V2]\n b\n[C]\n r', ''), ['Zwrotka 1', 'Refren', 'Zwrotka 2']);
});
