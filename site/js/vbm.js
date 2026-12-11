// Zapis modułu pieśni VisioBible (.vbm).
// Format (sprawdzony na plikach programu, odczyt→zapis daje identyczny plik):
//   'VisioBibleModule' u32 258, u32 długość_zlib, u32 długość_danych, u32 1, [0,2], 38×0,
//   str krótka_nazwa, str nazwa, 4×0, dane_zlib, 4×0
// Dane: str nazwa, str krótka, u32 0, str opis, u32 liczba_pieśni,
//   pieśń: str tytuł, str '', str autor, u32 0, str "$TUNE$=\r\n$ID$=nr\r\n", u32 liczba_części,
//     część: str nazwa, str tekst (CRLF), u32 0
//   na końcu u32 0.  str = u16 liczba znaków UTF-16 + UTF-16LE.

function u16(s) {
  const b = new Uint8Array(2 + 2 * s.length), v = new DataView(b.buffer);
  v.setUint16(0, s.length, true);
  for (let i = 0; i < s.length; i++) v.setUint16(2 + 2 * i, s.charCodeAt(i), true);
  return b;
}
function u32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; }
function cat(parts) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let k = 0;
  for (const p of parts) { out.set(p, k); k += p.length; }
  return out;
}
export const crlf = t => t.replace(/\r/g, '').split('\n').map(l => l.replace(/\s+$/, '')).join('\r\n').replace(/(\r\n)+$/, '') + '\r\n';

async function deflate(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}

// book: { name, short }, songs: już posortowane
export async function buildVbm(book, songs) {
  const P = [u16(book.name), u16(book.short), u32(0), u16('# Converted from OpenSong #'), u32(songs.length)];
  for (const s of songs) {
    const ch = s.chunks.filter(c => c.text.trim());
    P.push(u16(s.title.trim()), u16(''), u16(s.author || ''), u32(0),
      u16('$TUNE$=\r\n' + (s.num ? `$ID$=${s.num}\r\n` : '')), u32(ch.length));
    for (const c of ch) P.push(u16(c.name.trim() || 'Zwrotka'), u16(crlf(c.text)), u32(0));
  }
  P.push(u32(0));
  const body = cat(P);
  const comp = await deflate(body);
  const head = cat([new TextEncoder().encode('VisioBibleModule'), u32(258), u32(comp.length), u32(body.length), u32(1),
    new Uint8Array([0, 2]), new Uint8Array(38), u16(book.short), u16(book.name), new Uint8Array(4)]);
  return cat([head, comp, new Uint8Array(4)]);
}

export const vbmName = name => name.replace(/[\\/:*?"<>|]/g, '').trim() + '.vbm';
