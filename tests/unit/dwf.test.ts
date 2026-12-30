// 【追加 0.586】DWF・DWFx の読み取り。見本は tests/fixtures/dwf-make.mjs が作る。
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { DwfReader } from '../../src/cad-engine/dwf/reader';
import { parseXpsData, xmlTags, xpsColor } from './ref/dwf-10989/dwf';   // 【変更 0.10989】XML・XPS の読みは Rust に移した (前の TS を見る。Rust の側は wasm-kernels-10989 で比べる)
import { adler32, expandLz, expandZlib } from './ref/w2d-inflate-ts';
import { inflateRaw } from '../../src/cad-engine/common/inflate-raw';
import { w2dLzHistory, w2dZlibDictionary } from '../../src/cad-engine/dwf/w2d-dict';
import { decodeW2d } from '../../src/cad-engine/dwf/w2d';
import { ParseWarn } from '../../src/cad-engine/common/model';

const DIR = path.resolve(__dirname, '../fixtures/dwf');
const ab = (name: string) => { const u = fs.readFileSync(path.join(DIR, name)); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; };
const kinds = (ents: any[]) => {
  const k: Record<string, number> = {};
  for (const e of ents) k[e.constructor.name] = (k[e.constructor.name] || 0) + 1;
  return k;
};
const EXPECT = { CadArc: 1, CadCircle: 1, CadEllipse: 1, CadHatch: 1, CadLine: 2, CadPolyline: 2, CadText: 2 };

describe('形式で決まった辞書', () => {
  test('zlib の辞書と LZ の履歴が決まった検査値になる', () => {
    expect(w2dZlibDictionary().length).toBe(11476);
    expect(adler32(w2dZlibDictionary())).toBe(0x5cbc15b9);
    expect(w2dLzHistory().length).toBe(13523);
    expect(adler32(w2dLzHistory())).toBe(0x70c64ab6);
  });
  test('inflate は固定・動的・無圧縮と、後ろのバイトの位置を返す', () => {
    const text = Buffer.from('(Layer 1 abc)'.repeat(2000) + Array.from({ length: 3000 }, (_, i) => (i * 7919) % 251).join(','));
    for (const level of [0, 1, 9]) {
      const z = deflateSync(text, { level });
      const padded = Buffer.concat([z, Buffer.from([0x7d, 0x41])]);
      const r = expandZlib(padded, 0);
      expect(Buffer.from(r.bytes).equals(text)).toBe(true);
      expect(r.consumed).toBe(z.length);
    }
    const dict = Buffer.from('hello world, hello W2D');
    const zd = deflateSync(Buffer.from('hello world, hello W2D!'), { dictionary: dict });
    const r = inflateRaw(zd, 6, dict);
    expect(Buffer.from(r.bytes).toString()).toBe('hello world, hello W2D!');
  });
  test('LZ: 文字の並びと履歴の参照', () => {
    // 文字 3 個のあと、末尾から 3 文字目を 4 文字写す
    const r = expandLz(new Uint8Array([0x13, 0x41, 0x42, 0x43, 2, 0, 0]), 0, 55);
    expect(Buffer.from(r.bytes).toString()).toBe('ABCABCA');
    expect(r.consumed).toBe(7);
  });
});

describe('W2D', () => {
  test('素の流れ・図形の種類と座標', async () => {
    ParseWarn.reset();
    const doc = await DwfReader.parse(ab('s.w2d'));
    expect(ParseWarn.samples).toEqual([]);
    expect(kinds(doc.entities())).toEqual(EXPECT);
    expect(doc.header().variable('$DWFVERSION')).toBe('W2D 06.00');
    expect(Object.keys(doc.layers()).sort()).toEqual(['SUB', '壁']);
    const l: any = doc.entities()[0];
    expect([l.end().x, l.end().y]).toEqual([1000, 0]);
    expect(l.properties().layerName).toBe('壁');
    expect(l.properties().color.r).toBe(255);
    const t: any = doc.entities().find((e: any) => e.constructor.name === 'CadText' && e.text() === 'PLAN-1');
    expect(t.height()).toBe(40);
    const w: any = doc.entities().find((e: any) => e.constructor.name === 'CadText' && e.text() === '図面');
    expect(w).toBeTruthy();
  });
  test('zlib の包みと旧 DWF も同じ図形になる', async () => {
    expect(kinds((await DwfReader.parse(ab('z.w2d'))).entities())).toEqual(EXPECT);
    const old = await DwfReader.parse(ab('legacy.dwf'));
    expect(kinds(old.entities())).toEqual(EXPECT);
    expect(old.header().variable('$DWFVERSION')).toBe('DWF 00.55');
  });
  test('読めない命令のところで止め、前の図形は残す', () => {
    const whole = Buffer.from(ab('s.w2d'));
    const good = whole.subarray(0, whole.indexOf(Buffer.from("(Layer 2")));   // 最初の線まで
    ParseWarn.reset();
    const r = decodeW2d(Buffer.concat([good, Buffer.from([0xfe, 0xfe])]));
    expect(r.complete).toBe(false);
    expect(r.shapes.length).toBeGreaterThan(0);
  });
});

describe('DWF 6', () => {
  test('シートごとの用紙、紙の座標、列優先の変換', async () => {
    const doc = await DwfReader.parse(ab('pack.dwf'));
    const ls = doc.paperLayouts();
    expect(ls.length).toBe(2);
    expect(ls[0].name()).toBe('平面図 A');
    expect(ls[0].paperW).toBeCloseTo(279.4);
    expect(ls[0].paperH).toBeCloseTo(215.9);
    const l: any = ls[0].entities()[0];
    // 1000 論理 × 0.01 in + 1 in = 11 in
    expect(l.start().x).toBeCloseTo(25.4);
    expect(l.end().x).toBeCloseTo(279.4);
    expect(l.properties().lineWeightMm).toBeCloseTo(25.4);   // 太さ 100 論理 × 0.01 in
    expect(ls[1].name()).toBe('立面図');
    expect(doc.entities().length).toBe(0);
  });
  test('ZIP の位置を見出しを除いて数える形も読む', async () => {
    expect((await DwfReader.parse(ab('pack-rel.dwf'))).paperLayouts().length).toBe(2);
  });
  test('3D だけの書庫は案内を出す', async () => {
    await expect(DwfReader.parse(new TextEncoder().encode('xxx').buffer)).rejects.toThrow('DWF');
  });
});

describe('DWFx', () => {
  test('Y の反転・変換・資源・塗り・文字', async () => {
    ParseWarn.reset();
    const doc = await DwfReader.parse(ab('min.dwfx'));
    const ls = doc.paperLayouts();
    expect(ls.length).toBe(1);
    expect(ls[0].paperW).toBeCloseTo(25.4);
    expect(ls[0].paperH).toBeCloseTo(50.8);
    const ents: any[] = ls[0].entities();
    // 白の塗りは描かない (白は背景の反対色に化けるので)
    expect(kinds(ents)).toEqual({ CadHatch: 1, CadPolyline: 3, CadText: 1 });
    const first = ents[0];
    expect(first.vertices()[0].point.y).toBeCloseTo(50.8);    // XPS の y=0 は紙の上端
    expect(first.vertices()[1].point.x).toBeCloseTo(25.4);
    expect(first.properties().lineWeightMm).toBeCloseTo(2 * 25.4 / 96);
    const res = ents[1];
    expect(res.properties().color.g).toBe(255);
    expect(res.vertices()[0].point.y).toBeCloseTo(25.4);      // Canvas で 96 下げた
    const t = ents.find(e => e.constructor.name === 'CadText');
    expect(t.text()).toBe('図面 & A');
    expect(t.height()).toBeCloseTo(12 * 25.4 / 96);
    expect(t.rotation()).toBeCloseTo(0);
    expect(ParseWarn.samples.join()).toContain('文字コードの無い文字 1 件');
  });
  test('Path の略記・色・XML', () => {
    const f = parseXpsData('F1 M 0,0 L 1,0 H 2 V 1 Z m 1 1 l 1 0');
    expect(f.length).toBe(2);
    expect(f[0].pts).toEqual([0, 0, 1, 0, 2, 0, 2, 1]);
    expect(f[0].closed).toBe(true);
    expect(f[1].pts).toEqual([1, 1, 2, 1]);
    const arc = parseXpsData('M 0,0 A 1,1 0 0 1 2,0')[0].pts;
    expect(arc[arc.length - 2]).toBeCloseTo(2);
    expect(Math.min(...arc.filter((_, i) => i % 2))).toBeCloseTo(-1, 1);   // 下へふくらむ (Y は下向き)
    expect(xpsColor('#80102030')).toEqual([0x10, 0x20, 0x30, 0x80]);
    expect(xpsColor('#102030')).toEqual([0x10, 0x20, 0x30, 255]);
    const tags = Array.from(xmlTags('<?xml?><!-- <x/> --><a:b c="1" d=\'&lt;\'><e/></a:b>'));
    expect(tags.map(t => t.name)).toEqual(['b', 'e', 'b']);
    expect(tags[0].attrs).toEqual({ c: '1', d: '<' });
  });
});

const ext = process.env.QD_DWF_DIR;
describe.skipIf(!ext)('外の見本', () => {
  for (const f of ext ? fs.readdirSync(ext).filter(n => /\.(dwfx?|w2d)$/i.test(n)) : []) {
    test(f, async () => {
      ParseWarn.reset();
      const u = fs.readFileSync(path.join(ext as string, f));
      const doc = await DwfReader.parse(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer, f);
      console.log(f, JSON.stringify(kinds(doc.entities())), doc.paperLayouts().map(l => l.name() + ':' + JSON.stringify(kinds(l.entities()))), ParseWarn.samples);
    });
  }
});
