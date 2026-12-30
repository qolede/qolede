// 【追加 0.1167】R9 以前の DWG (AutoCAD 1.x〜2.6・R9) と R10 の表の読み取り (cad-engine/dwg-r12.ts) の試験。
// 並びは ezpzfile-cad 0.1.0 (MIT) の old.ts の解析に従った。図面は手で組み立てる (見本の図面はリポジトリに入れない。
// LibreDWG の test-data の r1.4・r2.10・r2.6・r9 との突き合わせは dwg-r12-1088.test.ts の QD_DWG_R12_SAMPLES)。
import { describe, expect, test } from 'vitest';
import { DwgReader } from '../../src/cad-engine/index';
import { ParseWarn } from '../../src/cad-engine/common/model';

class W {
  a: number[] = [];
  u8(v: number) { this.a.push(v & 255); return this; }
  i16(v: number) { this.a.push(v & 255, (v >> 8) & 255); return this; }
  u32(v: number) { for (let i = 0; i < 4; i++) this.a.push((v >>> (8 * i)) & 255); return this; }
  f64(v: number) { const b = new Uint8Array(new Float64Array([v]).buffer); this.a.push(...b); return this; }
  str(s: string) { this.i16(s.length); for (const c of s) this.a.push(c.charCodeAt(0)); return this; }
}
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
/** R2.x〜R10 の図形の記録 (CRC 無し) */
function rec(type: number, flags: number, opts: number, body: (w: W) => void, layer = 0) {
  const w = new W(); body(w);
  return [...new W().u8(type).u8(flags).i16(8 + w.a.length).i16(layer).i16(opts).a, ...w.a];
}
/** 頭 (0x300 バイト) と図形の節、画層の表 (行 37 バイト = 旗・名前 32・色 RS・線種 RS) */
function dwg(ver: string, ents: number[], layers: { name: string; color: number }[] = []) {
  const HEAD = 0x300;
  const u8: number[] = new Array(HEAD).fill(0);
  ascii(ver).forEach((c, i) => { u8[i] = c; });
  const set32 = (at: number, v: number) => { for (let i = 0; i < 4; i++) u8[at + i] = (v >>> (8 * i)) & 255; };
  const set16 = (at: number, v: number) => { u8[at] = v & 255; u8[at + 1] = (v >> 8) & 255; };
  const layStart = HEAD + ents.length;
  const rows = layers.map(l => { const r = new Array(37).fill(0); ascii(l.name).forEach((c, i) => { r[1 + i] = c; }); r[33] = l.color; r[35] = 255; r[36] = 255; return r; });
  set32(0x14, HEAD); set32(0x18, HEAD + ents.length);
  set32(0x1c, 0); set32(0x20, 0);
  set16(0x36, 37); set16(0x38, rows.length); set32(0x3c, layStart);
  new W().f64(0).f64(0).f64(420).f64(297).a.forEach((x, i) => { u8[0xa8 + i] = x; });
  return new Uint8Array([...u8, ...ents, ...rows.flat()]).buffer;
}

describe('R9 以前', () => {
  test('R9 (AC1004): 旗 4 は LINE でも標高 (値を持つ)、点は 2 次元', async () => {
    ParseWarn.reset();
    const doc: any = await DwgReader.parse(dwg('AC1004', [
      ...rec(1, 4, 0, w => w.f64(5).f64(1).f64(2).f64(3).f64(4)),   // 標高 5 の LINE
      ...rec(3, 0, 0, w => w.f64(10).f64(10).f64(2))
    ]), 'r9.dwg');
    const es = doc.entities();
    expect(es.map((e: any) => e.constructor.name)).toEqual(['CadLine', 'CadCircle']);
    expect([es[0].start().x, es[0].start().y, es[0].end().x, es[0].end().y]).toEqual([1, 2, 3, 4]);
    expect(es[1].r).toBe(2);
    expect(doc.header().variable('$LIMMAX')).toBeDefined();
  });
  test('R9 の 3DLINE は Z がそれぞれ有無の旗ごと、種類 18 は POLYLINE', async () => {
    const doc: any = await DwgReader.parse(dwg('AC1004', [
      ...rec(21, 0, 2, w => w.f64(0).f64(0).f64(1).f64(1).f64(7)),   // 終わりだけ Z
      ...rec(18, 0x80, 0, () => {}),
      ...rec(20, 0, 0, w => w.f64(0).f64(5)), ...rec(20, 0, 0, w => w.f64(5).f64(5)),
      ...rec(17, 0, 0, w => w.u32(0))
    ]), 'r9.dwg');
    const names = doc.entities().map((e: any) => e.constructor.name);
    expect(names).toEqual(['CadLine', 'CadPolyline']);
    expect(doc.entities()[0].end().x).toBe(1);
    expect(doc.entities()[1].vertices().length).toBe(2);
  });
  test('AutoCAD 2.x の REPEAT〜ENDREP は格子に並べ写す', async () => {
    const doc: any = await DwgReader.parse(dwg('AC2.10', [
      ...rec(5, 0, 0, () => {}),
      ...rec(2, 0, 0, w => w.f64(1).f64(7)),
      ...rec(6, 0, 0, w => w.i16(3).i16(2).f64(1).f64(1)),   // 3 行 2 列
      ...rec(1, 0, 0, w => w.f64(0).f64(0).f64(1).f64(0))
    ]), 'r2.dwg');
    const ins = doc.entities().filter((e: any) => e.constructor.name === 'CadInsert');
    expect(ins.length).toBe(6);
    expect(ins.map((e: any) => [e.pos.x, e.pos.y]).sort()).toEqual([[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]]);
    expect(doc.entities().filter((e: any) => e.constructor.name === 'CadLine').length).toBe(1);
  });
  test('R10 より前と R10 の画層の表は名前のすぐ後に色 (0.1166 までは 2 バイトずれて読み、色を落とした)', async () => {
    for (const ver of ['AC1003', 'AC1006']) {
      const doc: any = await DwgReader.parse(dwg(ver, [...rec(1, 0, 0, w => w.f64(0).f64(0).f64(1).f64(1), 1)], [{ name: '0', color: 7 }, { name: 'KABE', color: 1 }]), 'x.dwg');
      expect(doc.layers().KABE.color.aciIndex).toBe(1);
    }
  });
  test('AutoCAD 1.x: 大きさの無い記録の列、ブロックは列の中、INSERT は名前、消した図形は種類が負', async () => {
    const HEAD = 0x202;
    const u8: number[] = new Array(HEAD).fill(0);
    ascii('AC1.40').forEach((c, i) => { u8[i] = c; });
    const body = new W()
      .i16(1).i16(0).f64(0).f64(0).f64(10).f64(0)              // LINE
      .i16(-1).i16(0).f64(9).f64(9).f64(9).f64(9)              // 消した LINE
      .i16(12).i16(0).str('B1').f64(0).f64(0)                  // BLOCK
      .i16(3).i16(2).f64(0).f64(0).f64(1)                      // CIRCLE (画層 2)
      .i16(13).i16(0)                                          // ENDBLK
      .i16(14).i16(0).str('B1').f64(5).f64(5).f64(2).f64(2).f64(0)   // INSERT
      .i16(7).i16(0).f64(1).f64(1).f64(0.5).f64(0).str('ABC').a; // TEXT
    const end = HEAD + body.length;
    for (let i = 0; i < 4; i++) u8[0x24 + i] = (end >>> (8 * i)) & 255;
    const doc: any = await DwgReader.parse(new Uint8Array([...u8, ...body]).buffer, 'r1.dwg');
    expect(doc.entities().map((e: any) => e.constructor.name)).toEqual(['CadLine', 'CadInsert', 'CadText']);
    const ins = doc.entities()[1];
    expect([ins.blockName(), ins.pos.x, ins.sx]).toEqual(['B1', 5, 2]);
    expect(doc.blocks().B1.entities().map((e: any) => e.constructor.name)).toEqual(['CadCircle']);
    expect(Object.keys(doc.layers()).sort()).toEqual(['0', '2']);
    expect(doc.entities()[2].txt).toBe('ABC');
  });
  test('5 文字の版 (AC1.2) も AutoCAD 1.x として読む', async () => {
    const u8: number[] = new Array(0x202).fill(0);
    ascii('AC1.2').forEach((c, i) => { u8[i] = c; });
    const body = new W().i16(2).i16(0).f64(3).f64(4).a;
    const end = 0x202 + body.length;
    for (let i = 0; i < 4; i++) u8[0x24 + i] = (end >>> (8 * i)) & 255;
    const doc: any = await DwgReader.parse(new Uint8Array([...u8, ...body]).buffer, 'r1.dwg');
    expect(doc.entities().length).toBe(1);
  });
  test('壊れた AutoCAD 1.x (知らない種類) は形式の誤り', async () => {
    const u8: number[] = new Array(0x202).fill(0);
    ascii('AC1.40').forEach((c, i) => { u8[i] = c; });
    const body = new W().i16(99).i16(0).f64(0).a;
    const end = 0x202 + body.length;
    for (let i = 0; i < 4; i++) u8[0x24 + i] = (end >>> (8 * i)) & 255;
    await expect(DwgReader.parse(new Uint8Array([...u8, ...body]).buffer, 'r1.dwg')).rejects.toThrow();
  });
});
