// 【追加 0.1088】R10・R11/R12 の DWG (AC1006・AC1009) の読み取り (cad-engine/dwg-r12.ts) の試験。
// 図面は手で組み立てる (見本の図面はリポジトリに入れない)。見本があれば (QD_DWG_R12_SAMPLES = LibreDWG の test-data)、
// 同じ図面を AutoCAD が書いた DXF と図形ごとに比べる。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { DwgReader, DxfReader } from '../../src/cad-engine/index';
import { ParseWarn } from '../../src/cad-engine/common/model';

/** バイト列を組み立てる小道具 */
class W {
  a: number[] = [];
  u8(v: number) { this.a.push(v & 255); return this; }
  i16(v: number) { this.a.push(v & 255, (v >> 8) & 255); return this; }
  u32(v: number) { for (let i = 0; i < 4; i++) this.a.push((v >>> (8 * i)) & 255); return this; }
  f64(v: number) { const b = new Uint8Array(new Float64Array([v]).buffer); this.a.push(...b); return this; }
  str(b: number[]) { this.i16(b.length); this.a.push(...b); return this; }
}
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
/** 図形の記録 1 つ。crc は R11 から (2 バイト、値は見ない) */
function rec(type: number, flags: number, opts: number, body: (w: W) => void, crc = true, layer = 0) {
  const w = new W(); body(w);
  const size = 8 + w.a.length + (crc ? 2 : 0);
  const h = new W().u8(type).u8(flags).i16(size).i16(layer).i16(opts);
  return [...h.a, ...w.a, ...(crc ? [0, 0] : [])];
}
/** 頭 (0x600 バイト)・図形の節・ブロックの節・追加の節・画層の表を並べた DWG を作る */
function dwg(o: { ver?: string; ents: number[]; blocks?: number[]; extra?: number[]; layers?: string[]; blockRows?: { name: string; off: number }[]; cp?: number }) {
  const ver = o.ver || 'AC1009';
  const HEAD = 0x600;
  const u8: number[] = new Array(HEAD).fill(0);
  ascii(ver).forEach((c, i) => { u8[i] = c; });
  const set32 = (at: number, v: number) => { for (let i = 0; i < 4; i++) u8[at + i] = (v >>> (8 * i)) & 255; };
  const set16 = (at: number, v: number) => { u8[at] = v & 255; u8[at + 1] = (v >> 8) & 255; };
  const entStart = HEAD;
  const body = [...o.ents];
  const blkStart = entStart + body.length;
  const blocks = o.blocks || [];
  const extStart = blkStart + blocks.length;
  const extra = o.extra || [];
  const layStart = extStart + extra.length;
  const layRows = (o.layers || []).map(n => { const r = new Array(39).fill(0); ascii(n).forEach((c, i) => { r[1 + i] = c; }); r[35] = 3; r[37] = 255; r[38] = 255; return r; });
  const bRowStart = layStart + layRows.length * 39;
  const bRows = (o.blockRows || []).map(b => { const r = new Array(39).fill(0); ascii(b.name).forEach((c, i) => { r[1 + i] = c; }); for (let i = 0; i < 4; i++) r[35 + i] = ((b.off | 0x40000000) >>> (8 * i)) & 255; return r; });
  set32(0x14, entStart); set32(0x18, blkStart);
  set32(0x1c, blkStart); set32(0x20, blocks.length | 0x40000000);
  set32(0x24, extStart); set32(0x28, extra.length | 0x80000000);
  set16(0x36, 39); set16(0x38, layRows.length); set32(0x3c, layStart);
  set16(0x2c, 39); set16(0x2e, bRows.length); set32(0x32, bRowStart);
  // 図形が無いときの範囲 (1e20・-1e20)
  new Float64Array([1e20, 1e20, 1e20, -1e20, -1e20, -1e20]).forEach((v, i) => { const b = new Uint8Array(new Float64Array([v]).buffer); b.forEach((x, k) => { u8[0x78 + 8 * i + k] = x; }); });
  if (o.cp !== undefined) set16(0x3f9, o.cp);
  const all = [...u8, ...body, ...blocks, ...extra, ...layRows.flat(), ...bRows.flat()];
  return new Uint8Array(all).buffer;
}
const line = (x1: number, y1: number, x2: number, y2: number, crc = true, flags = 4) => rec(1, flags, 0, w => w.f64(x1).f64(y1).f64(x2).f64(y2), crc);

describe('R11/R12 (AC1009)', () => {
  test('LINE・CIRCLE・ARC (角度はラジアンで持つ)・TEXT・消した図形', async () => {
    ParseWarn.reset();
    const ents = [
      ...line(0, 0, 10, 5),
      ...rec(3, 0, 0, w => w.f64(1).f64(2).f64(3)),
      ...rec(8, 0, 0, w => w.f64(0).f64(0).f64(2).f64(0).f64(Math.PI / 2)),
      ...rec(7, 0, 1, w => w.f64(5).f64(6).f64(2.5).str(ascii('ABC')).f64(Math.PI / 6)),
      ...((): number[] => { const r = line(99, 99, 100, 100); r[0] |= 0x80; return r; })(),   // 消した LINE
    ];
    const doc: any = await DwgReader.parse(dwg({ ents, layers: ['0', 'KABE'] }), 'a.dwg');
    const es = doc.entities();
    expect(es.map((e: any) => e.constructor.name)).toEqual(['CadLine', 'CadCircle', 'CadArc', 'CadText']);
    expect([es[0].start().x, es[0].end().x, es[0].end().y]).toEqual([0, 10, 5]);
    expect(es[1].radius()).toBe(3);
    expect(es[2].endAngle ? es[2].endAngle() : null).toBeCloseTo(90, 6);
    expect(es[3].text()).toBe('ABC');
    expect(ParseWarn.count).toBe(0);
  });
  test('コードページが 0 (決まっていない) の Shift_JIS の文字を読む。22 (DOS932) も同じ', async () => {
    const sj = [0x93, 0xfa, 0x96, 0x7b];   // 「日本」
    for (const cp of [0, 22]) {
      const ents = rec(7, 0, 0, w => w.f64(0).f64(0).f64(1).str(sj));
      const doc: any = await DwgReader.parse(dwg({ ents, cp }), 'j.dwg');
      expect(doc.entities()[0].text()).toBe('日本');
    }
  });
  test('JUMP で追加の節 (0x80) へ移り、ファイルの中の位置 (0) で戻る。輪になっても止まる', async () => {
    const HEAD = 0x600;
    const l1 = line(0, 0, 1, 1), l3 = line(3, 3, 4, 4);
    const jumpTo = (raw: number) => rec(18, 0, 0, () => {}, true).slice(0, 4).concat(new W().u32(raw).a, [0, 0]).map((x, i) => (i === 2 ? 10 : x));
    // 図形の節: l1、JUMP (追加の 0 へ)、l3。追加の節: l2、JUMP (図形の節の l3 の位置へ)
    const j1 = jumpTo(0x80000000);
    const ents = [...l1, ...j1, ...l3];
    const l3at = HEAD + l1.length + j1.length;
    const extra = [...line(2, 2, 3, 3), ...jumpTo(l3at)];
    const doc: any = await DwgReader.parse(dwg({ ents, extra }), 'j.dwg');
    expect(doc.entities().map((e: any) => e.start().x)).toEqual([0, 2, 3]);
    // 追加の節から図形の節の頭へ戻ると輪になる
    ParseWarn.reset();
    const loop = [...line(2, 2, 3, 3), ...jumpTo(HEAD)];
    const doc2: any = await DwgReader.parse(dwg({ ents, extra: loop }), 'k.dwg');
    expect(doc2.entities().length).toBe(2);
    expect(ParseWarn.samples.join(' ')).toContain('輪');
  });
  test('拡張データだけの図形は用紙空間にしない (追加の旗の 1 が用紙空間)', async () => {
    const eed = new W().u8(70).i16(1).a;   // 1070 の値 1
    const lineWithEed = (extraFlag: number) => rec(1, 64 | 4, 0, w => { w.u8(extraFlag).i16(eed.length); w.a.push(...eed); w.f64(0).f64(0).f64(1).f64(1); });
    const doc: any = await DwgReader.parse(dwg({ ents: [...lineWithEed(2), ...lineWithEed(3)] }), 'e.dwg');
    expect(doc.entities().length).toBe(1);   // 2 本目は用紙空間 (モデルには出ない)
  });
  test('ブロックと INSERT (ブロックは表の番号で指す)', async () => {
    const blk = [...rec(12, 0, 0, w => w.f64(0).f64(0)), ...line(0, 0, 1, 0), ...rec(13, 0, 0, () => {})];
    const ins = rec(14, 0, 1 | 2, w => w.i16(0).f64(10).f64(20).f64(2).f64(2));
    const doc: any = await DwgReader.parse(dwg({ ents: ins, blocks: blk, blockRows: [{ name: 'BOLT', off: 0 }] }), 'b.dwg');
    const e = doc.entities()[0];
    expect(e.constructor.name).toBe('CadInsert');
    expect(e.blockName()).toBe('BOLT');
    expect(doc.blocks.BOLT || (doc.blocks().BOLT)).toBeTruthy();
  });
  test('壊れた記録の大きさで止まり、警告に数える。頭が短い・位置が外は形式の誤り', async () => {
    ParseWarn.reset();
    const bad = line(0, 0, 1, 1); bad[2] = 0xff; bad[3] = 0x7f;
    const doc: any = await DwgReader.parse(dwg({ ents: [...line(5, 5, 6, 6), ...bad] }), 'x.dwg');
    expect(doc.entities().length).toBe(1);
    expect(ParseWarn.count).toBeGreaterThan(0);
    await expect(DwgReader.parse(new Uint8Array([...ascii('AC1009'), 0, 0]).buffer, 's.dwg')).rejects.toBeTruthy();
    const far = new Uint8Array(dwg({ ents: line(0, 0, 1, 1) }));
    new DataView(far.buffer).setUint32(0x18, 0x7fffffff, true);
    await expect(DwgReader.parse(far.buffer, 'f.dwg')).rejects.toBeTruthy();
  });
});

describe('R10 (AC1006)', () => {
  test('記録の終わりに CRC が無い', async () => {
    const doc: any = await DwgReader.parse(dwg({ ver: 'AC1006', ents: [...line(0, 0, 2, 2, false), ...line(1, 0, 3, 0, false)] }), 'r10.dwg');
    expect(doc.entities().map((e: any) => e.end().x)).toEqual([2, 3]);
  });
  test('【変更 0.1167】R9 以前は読む (試験は dwg-old-1154)。知らない版は「未対応の版」', async () => {
    await expect(DwgReader.parse(dwg({ ver: 'AC1010', ents: [] }), 'x.dwg')).rejects.toThrow(/未対応/);
  });
});

describe('見本 (LibreDWG の test-data があるとき)', () => {
  const DIR = process.env.QD_DWG_R12_SAMPLES || '';
  // 【変更 0.1167】R9 以前 (r2.6・r9) も比べる。r2.10 の DXF は REPEAT を持ち、DXF の読み取りが並べ写さないので比べない
  const names = ['r10/entities', 'r11/entities-2d', 'r11/entities-3d', 'r9/entities', 'r2.6/entities', 'r2.6/dim'];
  const sig = (e: any) => {
    const v: string[] = [];
    const walk = (o: any, d: number, k: string) => {
      if (d > 3 || o == null) return;
      if (typeof o === 'number') { if (Number.isFinite(o)) v.push(k + '=' + Math.round(o * 1e4) / 1e4); return; }
      if (typeof o === 'string') { if (k !== 'handle' && o.length < 80) v.push(k + '=' + o); return; }
      if (typeof o !== 'object') return;
      for (const kk of Object.keys(o)) if (kk !== 'properties' && kk !== '_props' && kk !== 'props') walk(o[kk], d + 1, kk);
    };
    walk(e, 0, '');
    return e.constructor.name + ' ' + v.join(',');
  };
  test.skipIf(!DIR || !fs.existsSync(path.join(DIR, names[0] + '.dwg')))('DWG と、同じ図面の DXF の図形がそろう', async () => {
    const load = async (f: string) => { const b = fs.readFileSync(f); const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); return f.endsWith('.dwg') ? DwgReader.parse(ab, f) : DxfReader.parse(ab, f); };
    for (const n of names) {
      const a: any = await load(path.join(DIR, n + '.dwg')), b: any = await load(path.join(DIR, n + '.dxf'));
      const sb = b.entities().map(sig);
      const onlyDwg = a.entities().map(sig).filter((x: string) => !sb.includes(x));
      // r10/entities の DWG だけにある 3DLINE は、台本 (entities.scr) で DXF に書き出した後に描いたもの
      expect(onlyDwg.filter((x: string) => !(/^r(10|9|2\.6)\/entities$/.test(n) && x.startsWith('CadLine x=5,y=9')))).toEqual([]);
      expect(a.entities().length).toBeGreaterThanOrEqual(b.entities().length);
    }
  });
});
