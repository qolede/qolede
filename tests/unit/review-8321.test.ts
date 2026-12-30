// 【追加 0.8321】速さのレビュー 16 巡目の 2 回目の試験。
//   R1 ACIS (3D のソリッドの形) の SAB の読み: 記録を配列に置き番号で引く・短い文字を使い回す・型の名前の最後の部分を 1 度だけ求める。
//   R2 Worker から渡す前に属性の表を作る所 (TransferPack): 同じ値の属性を文字の鍵でなく、名前と値の木で探す。
import { describe, expect, test } from 'vitest';
import { acisWireframe, parseSab, parseSat } from '../../src/cad-engine/common/acis';
// 【変更 0.9481】記録そのもの (recs・at) は部品 (rust/kernels の acis.rs) の中で使い終わるので、記録を見る試験は凍結した 0.9480 までの TypeScript で見る。
//   部品が同じ記録を読むことは wasm-kernels-9481.test.ts が図形と記録の数で比べる
import * as Ref from './ref/acis-ts';
import { EntityProperties } from '../../src/cad-engine/common/model';
import { TransferPack } from '../../src/cad-engine/common/transfer-share';

/** SAB を組み立てる (acis-1089 と同じ札の並び) */
function sab(recs: (put: Record<string, (...a: any[]) => void>) => void) {
  const a: number[] = [];
  const u32 = (v: number) => { for (let i = 0; i < 4; i++) a.push((v >>> (8 * i)) & 255); };
  const f64 = (v: number) => a.push(...new Uint8Array(new Float64Array([v]).buffer));
  const s = (tag: number, t: string) => { a.push(tag, t.length); for (const c of t) a.push(c.charCodeAt(0)); };
  const p = (n: number) => { a.push(0x0c); a.push(...new Uint8Array(new Int32Array([n]).buffer)); };
  const i = (n: number) => { a.push(0x04); a.push(...new Uint8Array(new Int32Array([n]).buffer)); };
  const d = (n: number) => { a.push(0x06); f64(n); };
  const v3 = (x: number, y: number, z: number) => { a.push(0x13); f64(x); f64(y); f64(z); };
  const name = (t: string) => { const ps = t.split('-'); ps.forEach((x, k) => s(k === ps.length - 1 ? 0x0d : 0x0e, x)); };
  const id = (t: string) => s(0x0d, t);
  const end = () => a.push(0x11);
  for (const c of 'ACIS BinaryFile') a.push(c.charCodeAt(0));
  u32(21800); u32(0); u32(1); u32(0);
  s(0x07, 'unknown'); s(0x07, 'ACIS 218.00 NT'); s(0x07, 'Mon Jan 01 00:00:00 2000');
  d(1); d(1e-6); d(1e-10);
  recs({ name, p, i, d, v3, end, id, str: (t: string) => s(0x07, t) });
  name('End-of-ACIS-data');
  return new Uint8Array(a);
}

describe('R1 ACIS の SAB', () => {
  test('同じ長さ・同じ札の数になる別の文字 (Aa と BB) を取り違えない', () => {
    const bytes = sab(({ name, p, end, id, str }) => {
      name('body'); p(-1); id('Aa'); id('BB'); str('Aa'); str('BB'); id('Aa'); end();
    });
    expect(parseSab(bytes)!.count).toBe(1);
    const doc = Ref.parseSab(bytes)!;
    expect(doc.recs.length).toBe(1);
    expect(doc.recs[0].toks.filter(t => t.k !== 'p').map(t => t.v)).toEqual(['Aa', 'BB', 'Aa', 'BB', 'Aa']);
  });
  test('記録を番号で引く (前置きのある型の名前・範囲の外の番号)', () => {
    const bytes = sab(({ name, p, i, end, v3 }) => {
      name('body'); p(-1); i(-1); end();
      name('straight-curve'); p(-1); v3(0, 0, 0); v3(1, 0, 0); end();
      name('tedge-edge'); p(-1); end();
    });
    expect(parseSab(bytes)!.count).toBe(3);
    const doc = Ref.parseSab(bytes)!;
    expect(doc.recs.map(r => [r.no, r.type, r.b])).toEqual([[0, 'body', 'body'], [1, 'straight-curve', 'curve'], [2, 'tedge-edge', 'edge']]);
    expect(doc.at(1)?.type).toBe('straight-curve');
    expect(doc.at(-1)).toBeUndefined();
    expect(doc.at(3)).toBeUndefined();
    expect(doc.at(2 ** 31 - 1)).toBeUndefined();
  });
  test('SAT の「-番号」の記録も番号で引く', () => {
    const text = ['700 0 1 0', '@7 unknown 14 ACIS 7.0 NT 24 Mon Jan 01 00:00:00 2000', '1 1e-06 1e-10',
      '-5 body $-1 -1 $-1 $-1 $-1 $-1 #', '-7 point $-1 -1 $-1 1 2 3 #', 'point $-1 -1 $-1 4 5 6 #', 'End-of-ACIS-data '].join('\n');
    const doc = Ref.parseSat(text)!;
    expect(doc.recs.map(r => r.no)).toEqual([5, 7, 8]);
    expect(doc.at(7)?.type).toBe('point');
    expect(doc.at(6)).toBeUndefined();
    expect(Ref.acisWireframe(doc, new EntityProperties())).toEqual([]);
    const now = parseSat(text)!;
    expect([now.version, now.count]).toEqual([700, 3]);
    expect(acisWireframe(now, new EntityProperties())).toEqual([]);
  });
  test('曲線の端の近い点を選ぶ (B スプラインの辺を端から端まで切る)', () => {
    // 次数 1 の nubs (折れ線) (0,0)→(10,0)→(10,10) の辺を、頂点 (10,0) から (10,10) まで描く
    const doc = parseSab(sab(({ name, p, i, d, v3, end, id }) => {
      name('body'); p(-1); i(-1); end();                                         // 0
      name('edge'); p(-1); i(-1); p(-1); p(2); d(0); p(3); d(1); p(-1); p(6); id('forward'); end();   // 1
      name('vertex'); p(-1); i(-1); p(-1); p(1); p(4); end();                     // 2
      name('vertex'); p(-1); i(-1); p(-1); p(1); p(5); end();                     // 3
      name('point'); p(-1); i(-1); p(-1); v3(10, 0, 0); end();                    // 4
      name('point'); p(-1); i(-1); p(-1); v3(10, 10, 0); end();                   // 5
      name('intcurve-curve'); p(-1); i(-1); p(-1); id('forward'); id('nubs'); i(1); id('open'); i(3);
      d(0); i(1); d(1); i(1); d(2); i(1);
      v3(0, 0, 0); v3(10, 0, 0); v3(10, 10, 0); end();                            // 6
    }))!;
    const out: any[] = acisWireframe(doc, new EntityProperties());
    expect(out.length).toBe(1);
    const vs = out[0].verticesArr.map((v: any) => [Math.round(v.point.x * 1e6) / 1e6, Math.round(v.point.y * 1e6) / 1e6]);
    expect(vs[0]).toEqual([10, 0]);
    expect(vs[vs.length - 1]).toEqual([10, 10]);
    expect(vs.every(([x]: number[]) => x === 10)).toBe(true);
  });
});

describe('R2 TransferPack の属性の表', () => {
  const line = (props: Record<string, unknown>) => ({ _props: props, startPt: { x: 0, y: 0 }, endPt: { x: 1, y: 1 } });
  const pack = (ps: Record<string, unknown>[]) => { const doc: any = { _entities: ps.map(line) }; TransferPack.apply(doc); return doc._shapePack; };
  test('ハンドルだけ違う属性は 1 つ。名前・型・値・並びの順が違えば別', () => {
    const red = { aciIndex: 1, r: 255, g: 0, b: 0 };
    const sp = pack([
      { handle: 'A', layer: '0', color: red, lw: 1 },
      { handle: 'B', layer: '0', color: { aciIndex: 1, r: 255, g: 0, b: 0 }, lw: 1 },   // 色は別の入れ物でも値が同じ
      { handle: 'C', layer: '0', color: red, lw: '1' },                               // 型が違う
      { handle: 'D', color: red, layer: '0', lw: 1 },                                 // 並びの順が違う
      { handle: 'E', layer: '0', color: red, lw: -0 },
      { handle: 'F', layer: '0', color: red, lw: 0 },                                 // -0 と 0 は同じ (前の文字の鍵と同じ)
      { handle: 'G', layer: '0', color: red, lw: NaN },
      { handle: 'H', layer: '0', color: red, lw: NaN },
      { handle: 'I', layer: '0', color: red, lw: undefined },
      { handle: 'J', layer: '0', color: red, lw: 'undefined' },
      { handle: 'K', layer: '0', color: { aciIndex: 1, r: 255, g: 0, b: 0, extra: 1 }, lw: 1 },   // まとめない形の色
      { handle: 'L', layer: '0', color: { aciIndex: 1, r: 255, g: 0, b: 0, extra: 1 }, lw: 1 },
      { handle: 'M', layer: '0', fixAt: { x: 1 } },                                   // 入れ物を持つ属性はまとめない
      { handle: 'N', layer: '0', fixAt: { x: 1 } },
      { handle: 'O' }, { handle: 'P' },
    ]);
    expect(Array.from(sp.lpi)).toEqual([0, 0, 1, 2, 3, 3, 4, 4, 5, 6, 7, 8, 9, 10, 11, 11]);
    expect(sp.lph).toEqual('ABCDEFGHIJKLMNOP'.split(''));
  });
});
