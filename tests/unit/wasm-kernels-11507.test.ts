// @vitest-environment happy-dom
// 【追加 0.11507】E57 の XML の見出し (rust/kernels の e57.rs の e57_xml。XML は xml.rs) が、0.11506 の TypeScript
// (tests/unit/ref/points-11507/point-read.ts の e57Doc・e57Scans・e57Images。XML は DOMParser) と同じ点群・写真・例外を作るかを比べる。
// 乱数の E57 (走査 1〜3 個、項目の型 Float・Integer・ScaledInteger と最小・最大・倍率・足す数の欠け・空・でたらめ・大きな幅、直交・球座標・無効の印、
// 位置と向きの有無、colorLimits、写真 (表し方・jpeg/png・位置と長さの誤り・名前の無いもの)、名前空間の接頭辞・字下げ・コメント・文字参照 (CDATA は happy-dom の DOMParser が壊れているとみなすので乱数に入れない。Chrome は読む)、
// 壊れた XML・data3D の無いもの) を KERNELS_FUZZ 個 (既定 1500、種 KERNELS_SEED)
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { PointRead } from '../../src/app/formats/points/point-read';
import * as Ref from './ref/points-11507/point-read';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11507) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView | null) => a ? crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') : 'null';
const num = (v: number) => Object.is(v, -0) ? '-0' : String(v);
type PS = Awaited<ReturnType<typeof PointRead.read>>;
function fp(ps: PS): string {
  if (!ps) return 'null';
  return JSON.stringify({ n: ps.n, total: ps.total, pos: hex(ps.pos), col: hex(ps.col), inten: hex(ps.inten), cls: hex(ps.cls),
    org: ps.org.map(num), min: ps.min.map(num), max: ps.max.map(num), format: ps.format, notes: ps.notes, images: ps.images ?? null });
}
const run = async (h: () => Promise<PS>) => { try { return fp(await h()); } catch (e) { return 'ERR ' + (e as Error).constructor.name + ': ' + (e as Error).message; } };
const PAGE = 1024, PAY = 1020;
const phys = (l: number) => Math.floor(l / PAY) * PAGE + (l % PAY);
const u16 = (v: number) => [v & 255, v >> 8];
const randBytes = (n: number) => Uint8Array.from({ length: n }, () => rnd(256));

type F = { name: string; xml: string; bytes: (n: number) => number };
let rootP = '';   // 根の接頭辞 (e57: なら項目にも時々付ける)
const nsP = () => rootP && rnd(2) === 0 ? rootP : '';
const ws = () => pick(['', '', ' ', '\n  ', '\t']);
const numTxt = (v: string) => rnd(10) === 0 ? pick([' ' + v + ' ', '\n' + v, v + '&#32;', '<!-- c -->' + v]) : v;
function field(name: string): F {
  const p = nsP();
  const close = (attrs: string) => '<' + p + name + attrs + '/>';
  switch (rnd(10)) {
    case 0: case 1: { const single = rnd(2) === 0; return { name, xml: close(' type="Float"' + (single ? ' precision="single"' : rnd(2) ? ' precision="double"' : '')), bytes: n => n * (single ? 4 : 8) }; }
    default: {
      const scaled = rnd(3) !== 0;
      const mn = rnd(20) === 0 ? pick(['', '-0', 'x', '1.5', '0x10']) : String(rnd(3) === 0 ? -rnd(1000) : 0);
      const mx = rnd(20) === 0 ? pick(['', 'abc', '1e300', '35184372088832', '35184372088831', '4503599627370495', '4503599627370496']) : String(pick([1, 255, 65535, 1000000, 2 ** 20, 2 ** 20 - 1, 7]));
      const miss = rnd(30) === 0;
      const attrs = ' type="' + (scaled ? 'ScaledInteger' : 'Integer') + '"' + (miss && rnd(2) ? '' : ' minimum="' + mn + '"') + (miss && !rnd(2) ? '' : ' maximum="' + mx + '"') +
        (scaled ? (rnd(5) ? ' scale="' + pick(['0.001', '1', '', 'q', '-0.5']) + '"' : '') + (rnd(3) ? ' offset="' + pick(['100', '-0', '', '1e3']) + '"' : '') : '');
      const lo = Number(mn || 0), hi = Number(mx || 0);
      const bits = hi > lo ? Math.ceil(Math.log2(hi - lo + 1)) : 0;
      return { name, xml: close(attrs), bytes: n => Math.ceil(n * (bits > 0 && bits <= 45 ? bits : 0) / 8) };
    }
  }
}
function scan(n: number): { fields: F[]; xml: (fo: number) => string } {
  const names = pick([['cartesianX', 'cartesianY', 'cartesianZ'], ['sphericalRange', 'sphericalAzimuth', 'sphericalElevation'], ['cartesianX', 'cartesianY']]).slice();
  if (rnd(2)) names.push('colorRed', 'colorGreen', 'colorBlue');
  if (rnd(2)) names.push('intensity');
  if (rnd(4) === 0) names.push(names[0].startsWith('cart') ? 'cartesianInvalidState' : 'sphericalInvalidState');
  if (rnd(5) === 0) names.push('rowIndex');
  const fields = names.map(field);
  const v = (x: string) => numTxt(x);
  const pose = rnd(3) === 0 ? '' : '<pose type="Structure">' + (rnd(3) ? '<rotation type="Structure"><w type="Float">' + v(pick(['1', '0.7071', '', 'x'])) + '</w><x type="Float">0</x><y type="Float">' + v(pick(['0', '0.7071'])) + '</y><z type="Float">0</z></rotation>' : '') +
    (rnd(4) ? '<translation type="Structure"><x type="Float">' + v(pick(['10', '-0', '1e3', 'Infinity'])) + '</x><y type="Float">' + v('20') + '</y>' + (rnd(5) ? '<z type="Float">30</z>' : '') + '</translation>' : '') + '</pose>';
  const lim = rnd(4) ? '' : '<colorLimits type="Structure">' + ['Red', 'Green', 'Blue'].map(c => (rnd(5) ? '<color' + c + 'Minimum type="Integer">' + v(pick(['0', '10', 'x'])) + '</color' + c + 'Minimum>' : '') + '<color' + c + 'Maximum type="Integer">' + v(pick(['255', '4095', '5'])) + '</color' + c + 'Maximum>').join('') + '</colorLimits>';
  const count = rnd(15) === 0 ? pick(['', '-1', '1e400', '2.5', String(n + 3)]) : String(n);
  return {
    fields,
    xml: fo => '<vectorChild type="Structure">' + ws() + '<name type="String">s</name>' + pose + lim +
      (rnd(40) === 0 ? '' : '<points type="CompressedVector" fileOffset="' + fo + '" recordCount="' + count + '">' + (rnd(40) === 0 ? '' : '<prototype type="Structure">' + fields.map(f => ws() + f.xml).join('') + '</prototype>') + '<codecs type="Vector"/></points>') + '</vectorChild>',
  };
}
function images(): [string, { logical: number; bytes: Uint8Array }[]] {
  if (rnd(3)) return ['', []];
  const blobs: { logical: number; bytes: Uint8Array }[] = [];
  let x = '<images2D type="Vector">';
  for (let i = rnd(4); i > 0; i--) {
    const rep = pick(['pinholeRepresentation', 'sphericalRepresentation', 'cylindricalRepresentation', 'visualReferenceRepresentation', 'otherRepresentation']);
    const tags = pick([['jpegImage'], ['pngImage'], ['jpegImage', 'pngImage'], ['maskImage']]);
    x += '<vectorChild type="Structure">' + (rnd(3) ? '<name type="String">' + pick(['cam1', ' cam 2 ', '', '&lt;a&gt;']) + '</name>' : '') + '<' + rep + ' type="Structure">' +
      tags.map(t => '<' + t + ' type="Blob" fileOffset="' + pick(['1024', '2048', '-1', '', '1.5', '1e20', '0']) + '" length="' + pick(['10', '0', '', '100', 'x']) + '"/>').join('') +
      (rnd(2) ? '<imageWidth type="Integer">' + pick(['640', '', 'w']) + '</imageWidth>' : '') + '<imageHeight type="Integer">480</imageHeight></' + rep + '>' +
      (rnd(4) === 0 ? '<pinholeRepresentation type="Structure"><pngImage type="Blob" fileOffset="3072" length="5"/></pinholeRepresentation>' : '') + '</vectorChild>';
  }
  return [x + '</images2D>', blobs];
}
function makeE57(): Uint8Array {
  const n = pick([1, 5, 60, 300]);
  rootP = rnd(6) === 0 ? 'e57:' : '';
  const scans = Array.from({ length: 1 + rnd(3) }, () => scan(n));
  const sections: Uint8Array[] = [];
  let at = 48;
  const offs: number[] = [];
  for (const s of scans) {
    // 区画の見出し 32 バイト + 1 つの組 (本ごとの長さは 16 ビットに収まるよう n を小さく)
    const streams = s.fields.map(f => randBytes(Math.min(60000, f.bytes(n))));
    const body = streams.reduce((a, x) => a + x.length, 0);
    let len = 6 + 2 * streams.length + body; len += (4 - len % 4) % 4;
    const sec = new Uint8Array(32 + len), dv = new DataView(sec.buffer);
    sec[0] = 1; dv.setBigUint64(8, BigInt(32 + len), true); dv.setBigUint64(16, BigInt(phys(at + 32)), true);
    sec[32] = 1; sec.set(u16(len - 1), 34); sec.set(u16(streams.length), 36);
    streams.forEach((x, i) => sec.set(u16(x.length), 38 + 2 * i));
    let p = 38 + 2 * streams.length;
    for (const x of streams) { sec.set(x, p); p += x.length; }
    offs.push(phys(at)); sections.push(sec); at += sec.length;
  }
  const [img] = images();
  const p = rootP;
  let xml = (rnd(4) ? '<?xml version="1.0" encoding="UTF-8"?>' : '') + (rnd(10) === 0 ? '<!-- head -->' : '') +
    '<' + p + 'e57Root type="Structure" xmlns' + (p ? ':e57' : '') + '="http://www.astm.org/COMMIT/E57/2010-e57-v1.0">' +
    '<formatName type="String">ASTM E57</formatName>' + (rnd(30) === 0 ? '' : '<data3D type="Vector">' + scans.map((s, i) => s.xml(offs[i])).join(ws()) + '</data3D>') + img + '</' + p + 'e57Root>';
  if (rnd(30) === 0) xml = xml.replace('</data3D>', '</data3d>');
  if (rnd(40) === 0) xml = xml.replace('type=', 'type');
  if (rnd(40) === 0) xml = xml.slice(0, rnd(xml.length));
  if (p && rnd(10) === 0) xml = xml.replace('e57:cartesianX', 'q:cartesianX');
  const xb = new TextEncoder().encode(xml);
  const xmlAt = at, total = xmlAt + xb.length;
  const logical = new Uint8Array(total), dv = new DataView(logical.buffer);
  logical.set(new TextEncoder().encode('ASTM-E57'), 0);
  dv.setUint32(8, 1, true);
  const physLen = Math.ceil(total / PAY) * PAGE;
  dv.setBigUint64(16, BigInt(physLen), true); dv.setBigUint64(24, BigInt(phys(xmlAt)), true); dv.setBigUint64(32, BigInt(xb.length), true); dv.setBigUint64(40, BigInt(PAGE), true);
  let o = 48;
  for (const s of sections) { logical.set(s, o); o += s.length; }
  logical.set(xb, xmlAt);
  const out = new Uint8Array(physLen);
  for (let q = 0; q * PAY < total; q++) out.set(logical.subarray(q * PAY, Math.min(total, (q + 1) * PAY)), q * PAGE);
  return out;
}

describe('E57 の XML の見出しを部品で読む (0.11507)', () => {
  test('乱数の E57 ' + N + ' 個', async () => {
    const seen: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const s0 = seed, b = makeE57(), f = new File([b as BlobPart], 'a.e57');
      const cap = pick([50, 5000]);
      const a = await run(() => PointRead.read(f, { cap })), r = await run(() => Ref.PointRead.read(f, { cap }));
      if ((a !== r || (process.env.KERNELS_DUMP === '2' && a.includes('XML を読めません') && i < 40)) && process.env.KERNELS_DUMP) console.log(new TextDecoder().decode(b).replace(/[^\x20-\x7e]/g, '').slice(-3000));
      expect(a, 'seed ' + s0).toBe(r);
      const k = a.startsWith('ERR') ? a.slice(0, 50) : a === 'null' ? 'null' : /"images":\[/.test(a) ? 'ok+img' : 'ok';
      seen[k] = (seen[k] || 0) + 1;
    }
    if (process.env.KERNELS_VERBOSE) console.log(seen);
    expect((seen.ok || 0) + (seen['ok+img'] || 0)).toBeGreaterThan(N / 5);
    expect(seen['ok+img'] || 0).toBeGreaterThan(0);
    expect(Object.keys(seen).filter(k => k.startsWith('ERR')).length).toBeGreaterThan(4);
  }, 600000);
});
