// @vitest-environment happy-dom
// 【追加 0.2261】47 回目のコード全体レビューの試験
import { afterEach, describe, expect, test } from 'vitest';
import { fileExt } from '../../src/common/file-ext';
import { wavPeaks, mayBeGml } from '../../src/app/shell/thumb-extra';
import { PointRead, sampleLas } from '../../src/app/formats/points/point-read';
import { readOdfMeta } from '../../src/office-core/odf/ods';
import { ViewTurn } from '../../src/app/base/view-turn';
import { PrintUi } from '../../src/app/shell/print';
import { GML_SNIFF_BYTES, AUDIO_THUMB_RATE } from '../../src/common/limits';

(globalThis as unknown as { window: unknown }).window ??= globalThis;
const file = (bytes: Uint8Array | string, name: string) => new File([bytes as BlobPart], name);

describe('RF1 拡張子の式を 1 つに (fileExt)', () => {
  const old = (name: string) => (name.split('.').pop() || '').toLowerCase();
  test.each(['a.JPG', 'b.tar.GZ', 'noext', '.hidden', 'end.', '', 'フォルダ/写真.Jpeg', 'x..y'])('%s は前の式と同じ', n => {
    expect(fileExt(n)).toBe(old(n));
  });
  test('名前が無ければ空', () => {
    expect(fileExt(undefined)).toBe('');
    expect(fileExt(null)).toBe('');
  });
});

// WAV を作る (bits は記録する数、cont は 1 標本の入れ物のバイト数。値は左詰め)
function wav(bits: number, cont: number, samples: number[]) {
  const n = samples.length, buf = new ArrayBuffer(44 + n * cont), dv = new DataView(buf);
  const s = (o: number, t: string) => t.split('').forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); dv.setUint32(4, 36 + n * cont, true); s(8, 'WAVE');
  s(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, 8000, true); dv.setUint32(28, 8000 * cont, true); dv.setUint16(32, cont, true); dv.setUint16(34, bits, true);
  s(36, 'data'); dv.setUint32(40, n * cont, true);
  samples.forEach((v, i) => {
    const o = 44 + i * cont, full = Math.round(v * 2 ** (cont * 8 - 1));   // 入れ物いっぱいの左詰め
    const x = Math.max(-(2 ** (cont * 8 - 1)), Math.min(2 ** (cont * 8 - 1) - 1, full));
    if (cont === 2) dv.setInt16(o, x & ~((1 << (16 - bits)) - 1), true);
    else { const y = x & ~((1 << (24 - bits)) - 1); dv.setUint8(o, y & 255); dv.setUint8(o + 1, (y >> 8) & 255); dv.setInt8(o + 2, y >> 16); }
  });
  return new Uint8Array(buf);
}
describe('R4 WAV の 8 の倍数でないビット数 (12 ビットは 2 バイト、20 ビットは 3 バイト)', () => {
  const sig = Array.from({ length: 4000 }, (_, i) => 0.5 * Math.sin(i / 7));
  test.each([[12, 2], [16, 2], [20, 3], [24, 3]])('%i ビット: 波の高さが 0.5 ほど', async (bits, cont) => {
    const w = await wavPeaks(file(wav(bits, cont, sig), 'a.wav'), 32);
    expect(w).not.toBeNull();
    const hi = Math.max(...w!.hi), lo = Math.min(...w!.lo);
    expect(hi).toBeGreaterThan(0.45); expect(hi).toBeLessThan(0.55);
    expect(lo).toBeLessThan(-0.45); expect(lo).toBeGreaterThan(-0.55);
    expect(w!.seconds).toBeCloseTo(0.5, 3);
  });
});

describe('R3 音声の波形の展開の速さ', () => {
  test('8 kHz (展開した音を全部置くので 44.1 kHz では大きすぎた)', () => { expect(AUDIO_THUMB_RATE).toBe(8000); });
});

describe('R2 GML でない .xml を全体読まない (mayBeGml)', () => {
  const gml = '<?xml version="1.0"?><Dataset xmlns:gml="http://www.opengis.net/gml/3.2"><gml:Point><gml:pos>35 139</gml:pos></gml:Point></Dataset>';
  test('GML は true、ほかの XML は false', async () => {
    expect(await mayBeGml(file(gml, 'a.xml'))).toBe(true);
    expect(await mayBeGml(file('<?xml version="1.0"?><photodata><写真ファイル名>P0000001.JPG</写真ファイル名></photodata>', 'PHOTO.XML'))).toBe(false);
  });
  test('Shift_JIS でもタグは見える', async () => {
    const sj = new Uint8Array([...new TextEncoder().encode(gml.replace('<gml:Point>', '<名前>')).map(c => c)]);
    // 日本語の所を Shift_JIS らしいバイト (0x96 0xBC 0x91 0x4F) に置き換える
    const head = new TextEncoder().encode(gml.slice(0, gml.indexOf('<gml:Point>')));
    const tail = new TextEncoder().encode(gml.slice(gml.indexOf('<gml:Point>')));
    const b = new Uint8Array([...head, 0x3C, 0x96, 0xBC, 0x91, 0x4F, 0x3E, ...tail]);
    void sj;
    expect(await mayBeGml(file(b, 'a.xml'))).toBe(true);
  });
  test('UTF-16 は分からないので true (全体を読んで見る)', async () => {
    const u16 = new Uint8Array([0xFF, 0xFE, ...Array.from(gml).flatMap(c => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])]);
    expect(await mayBeGml(file(u16, 'a.xml'))).toBe(true);
  });
  test('頭の大きさは文字の先頭 65536 字 (1 字 4 バイトまで) を必ず含む: 前の見方 (全体を読んで 65536 字) で GML なら、こちらも GML', async () => {
    expect(GML_SNIFF_BYTES).toBeGreaterThanOrEqual(65536 * 4);
    const pad = '<!--' + '😀'.repeat(30000) + '-->';   // 1 字 4 バイト (UTF-16 で 2 単位) の注釈を前に置き、65536 単位の手前に印を置く
    const text = '<?xml version="1.0"?><D xmlns:gml="http://www.opengis.net/gml">' + pad + '<gml:pos>1 2</gml:pos></D>';
    expect(text.indexOf('<gml:pos>')).toBeLessThan(65536);
    expect(await mayBeGml(file(text, 'big.xml'))).toBe(true);
  });
});

// LAS 1.2 (点形式 0) に laszip の VLR を付けたもの (中身は圧縮されているとみなされる)
function lasWithLaszip(n: number) {
  const recLen = 20, vlr = 54 + 34, off = 227 + vlr;
  const buf = new ArrayBuffer(off + n * recLen), dv = new DataView(buf);
  'LASF'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint8(24, 1); dv.setUint8(25, 2);
  dv.setUint16(94, 227, true); dv.setUint32(96, off, true); dv.setUint32(100, 1, true);
  dv.setUint8(104, 0x80); dv.setUint16(105, recLen, true); dv.setUint32(107, n, true);
  [0.001, 0.001, 0.001].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
  'laszip encoded'.split('').forEach((c, i) => dv.setUint8(227 + 2 + i, c.charCodeAt(0)));
  dv.setUint16(227 + 18, 22204, true); dv.setUint16(227 + 20, 34, true);
  for (let i = off; i < buf.byteLength; i++) dv.setUint8(i, (i * 131) & 255);   // 圧縮のバイトのつもり
  return new Uint8Array(buf);
}
describe('R5 拡張子が .las で中身が LAZ のもの', () => {
  test('縮小画像は拾わない (でたらめな点を描かない)', async () => {
    expect(await sampleLas(file(lasWithLaszip(500), 'a.las'), 1000, 8)).toBeNull();
  });
  test('表示は LAZ として読む (圧縮のバイトを点として読まない)', async () => {
    await expect(PointRead.read(file(lasWithLaszip(500), 'a.las'))).rejects.toThrow();
  });
});

describe('R6 ODS の文書のプロパティの日付だけの日付', () => {
  const meta = (c: string, d: string) => new DOMParser().parseFromString(
    '<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    '<office:meta><meta:creation-date>' + c + '</meta:creation-date><dc:date>' + d + '</dc:date></office:meta></office:document-meta>', 'application/xml');
  test('日付だけはその日の 0 時 (PC の時刻)、時刻つきは前と同じ', () => {
    const p = readOdfMeta(meta('2026-12-11', '2026-12-11T10:20:30'));
    expect(p.created!.getFullYear()).toBe(2026); expect(p.created!.getMonth()).toBe(11); expect(p.created!.getDate()).toBe(11);
    expect(p.created!.getHours()).toBe(0);
    expect(p.modified!.getTime()).toBe(new Date('2026-12-11T10:20:30').getTime());
  });
  test('無い日は読まない', () => {
    expect(readOdfMeta(meta('2026-02-30', '2026-13-01')).created).toBeUndefined();
  });
});

describe('R1 回した表示の印刷', () => {
  afterEach(() => { PrintUi.cleanup(); ViewTurn.reset(); });
  test('印刷の間は回さない向き、終われば回した向きに戻す', () => {
    document.body.innerHTML = '<div id="content-pane"><pre id="view-text" class="viewer-element">abc</pre></div>';
    const pane = document.getElementById('content-pane')!, text = document.getElementById('view-text')!;
    Object.defineProperty(pane, 'clientWidth', { value: 900, configurable: true });
    Object.defineProperty(pane, 'clientHeight', { value: 600, configurable: true });
    ViewTurn.rotateBy(text, 90);
    expect(text.classList.contains('qd-turn')).toBe(true);
    expect(PrintUi.prepareLive({ kind: 'text' } as any)).toBe(true);
    expect(text.classList.contains('qd-turn')).toBe(false);
    expect(text.style.getPropertyValue('--qd-turn-w')).toBe('');
    PrintUi.cleanup();
    expect(text.classList.contains('qd-turn')).toBe(true);
    expect(text.classList.contains('qd-turn-side')).toBe(true);
    expect(ViewTurn.deg).toBe(90);
  });
});
