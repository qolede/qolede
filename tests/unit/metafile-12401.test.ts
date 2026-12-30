// @vitest-environment happy-dom
// 【追加 0.12401】単体の EMF・WMF・EMF+ を SVG にする部品 (rust/kernels/src/metafile_play.rs ほか) と、開く所 (MetaImg)・形式の見分けを確かめる。
import { gzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { FileTypeConfig } from '../../src/app/delivery/file-kinds';
import { FormatId } from '../../src/app/delivery/format-id';
import { MetaImg } from '../../src/app/formats/image/metafile-view';
import { playMetafile } from '../../src/common/wasm/metafile-kernels';
import * as g from './metafile-gen';

const run = (b: Uint8Array) => { const r = playMetafile(b); if (!r) throw new Error('描けない'); return { ...r, text: new TextDecoder().decode(r.svg) }; };
const ok = (svg: string) => { const d = new DOMParser().parseFromString(svg, 'image/svg+xml'); expect(d.querySelector('parsererror')).toBeNull(); expect(d.documentElement.localName).toBe('svg'); };
const file = (b: Uint8Array, name: string) => new File([b as Uint8Array<ArrayBuffer>], name);

describe('EMF', () => {
  test('ひととおりの命令を描く。大きさは Frame の mm から', () => {
    const r = run(g.sampleEmf());
    ok(r.text);
    expect(r).toMatchObject({ kind: 'EMF', cut: false, skipped: [], glyphs: false, desc: '作者のソフト / 図の名前' });
    expect(Math.round(r.width)).toBe(799);
    expect(r.text).toContain('日本語 ABC');
    expect(r.text).toContain('data:image/png;base64,');
  });
  test('窓と表示域の換算 (1600 × 1200 → 800 × 600)', () => {
    const r = run(g.emf([0, 0, 800, 600], [g.rec(17, g.u32(8)), g.rec(9, g.i32(1600, 1200)), g.rec(11, g.i32(800, 600)), g.select(g.STOCK | 8), g.shape(43, 200, 100, 600, 500)]));
    expect(r.text).toContain('d="M100 50L300 50L300 250L100 250L100 50Z"'.replace('L100 50Z', 'Z'));
  });
  test('SaveDC・RestoreDC で切り抜きと道具が戻る', () => {
    const r = run(g.emf([0, 0, 100, 100], [g.select(g.STOCK | 8), g.rec(33), g.shape(30, 10, 10, 50, 50), g.shape(43, 0, 0, 90, 90), g.rec(34, g.i32(-1)), g.shape(43, 5, 5, 20, 20)]));
    expect(r.text).toMatch(/<g clip-path="url\(#q0\)"><path[^>]*\/><\/g><path/);
  });
  test('途中で切れたファイルは、読めた所まで描いて知らせる', () => {
    const b = g.sampleEmf(), r = run(b.subarray(0, 1200));
    ok(r.text);
    expect(r.cut).toBe(true);
  });
  test('ETO_NO_RECT の付いた文字は四角を塗らない', () => {
    const f = (o: number) => run(g.emf([0, 0, 100, 100], [g.rec(18, g.u32(1)), g.rec(25, g.u32(0x0000ff)), g.text(5, 5, 'A', [10], o, [0, 0, 50, 50])])).text;
    expect(f(2)).toContain('#ff0000');
    expect(f(0x102)).not.toContain('#ff0000');
  });
});

describe('EMF+', () => {
  test('塗り・移り変わり・破線・経路・文字・切り抜き', () => {
    const r = run(g.samplePlus());
    ok(r.text);
    expect(r).toMatchObject({ kind: 'EMF+', skipped: [] });
    for (const s of ['fill-opacity="0.502"', '<linearGradient', 'stroke-dasharray', '#884400', '>Hello</text>', '#00aaaa']) expect(r.text).toContain(s);
  });
  test('両方入った図は EMF+ だけを描く (EMF の赤い四角は出さない)', () => {
    const r = run(g.samplePlus(true));
    expect(r.kind).toBe('EMF+ Dual');
    expect(r.text).toContain('Hello');
    expect(r.text).not.toContain('fill="#ff0000" fill-rule');
  });
  test('EMF+ に読めない命令があれば EMF の方を描く', () => {
    const r = run(g.emf([0, 0, 100, 100], [g.plusComment(g.plusHeader(true), g.plus(0x4037, 0)), g.brush(1, 0, 0x0000ff), g.select(1), g.shape(43, 0, 0, 50, 50)]));
    expect(r.text).toContain('#ff0000');
  });
});

describe('WMF', () => {
  test('置ける頭のあるもの・無いもの', () => {
    const a = run(g.sampleWmf()), b = run(g.sampleWmf(false));
    ok(a.text); ok(b.text);
    expect(a).toMatchObject({ kind: 'WMF', width: 384, height: 288, skipped: [], cut: false });
    expect(b).toMatchObject({ width: 800, height: 600 });
    expect(a.text).toContain('日本語AB');   // Shift_JIS の文字
  });
  test('窓の命令が無ければ、描いた範囲を図の範囲にする', () => {
    const r = run(g.wmf([g.wrec(0x41b, g.i16(300, 500, 100, 100))]));
    expect(r.width / r.height).toBeCloseTo(2, 1);
  });
});

describe('壊れた入力', () => {
  test('EMF・WMF でなければ null、壊しても止まらない', () => {
    expect(playMetafile(new Uint8Array(0))).toBeNull();
    expect(playMetafile(new TextEncoder().encode('これは画像ではない文字だけのファイル'))).toBeNull();
    let s = 7; const rnd = (n: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; };
    for (const src of [g.sampleEmf(), g.samplePlus(), g.sampleWmf(), g.sampleWmf(false)]) for (let i = 0; i < 400; i++) {
      const b = src.slice(0, rnd(5) ? src.length : rnd(src.length));
      for (let k = 0; k < 6 && b.length > 4; k++) { const p = rnd(b.length - 4); if (rnd(2)) b[p] = rnd(256); else b.set([255, 255, 255, rnd(2) ? 255 : 127], p); }
      expect(() => playMetafile(b)).not.toThrow();
    }
  });
  test('文字の中の記号は XML の文字に直す', () => {
    const r = run(g.emf([0, 0, 100, 100], [g.text(0, 0, '<script>&"')]));
    expect(r.text).not.toContain('<script');
    ok(r.text);
  });
});

describe('開く所', () => {
  test('.emz・.wmz は展開して読む。拡張子は画像の種類に入っている', async () => {
    for (const e of ['emf', 'wmf', 'emz', 'wmz']) { expect(FileTypeConfig.image.exts).toContain(e); expect(MetaImg.isName('A.' + e.toUpperCase())).toBe(true); }
    const raw = g.sampleWmf(), z = file(new Uint8Array(gzipSync(raw)), 'a.wmz');
    const svg = await MetaImg.toSvg(z);
    expect(svg.type).toBe('image/svg+xml');
    expect(await MetaImg.info(z)).toMatchObject({ kind: 'WMF', packed: raw.length });
    await expect(MetaImg.toSvg(file(new Uint8Array(100), 'b.emf'))).rejects.toThrow('EMF・WMF の中身ではない');
  });
  test('中身から見分け、拡張子の食い違いを知らせる', async () => {
    const of = async (b: Uint8Array, name: string) => FormatId.detect({ name, file: file(b, name) } as never);
    expect(await of(g.sampleEmf(), 'a.emf')).toMatchObject({ key: 'emf', mismatch: '' });
    expect(await of(g.sampleWmf(), 'a.wmf')).toMatchObject({ key: 'wmf', mismatch: '' });
    expect(await of(g.sampleWmf(false), 'a.wmf')).toMatchObject({ key: 'wmf' });
    expect((await of(g.sampleEmf(), 'a.wmf'))!.mismatch).toContain('EMF');
  });
});
