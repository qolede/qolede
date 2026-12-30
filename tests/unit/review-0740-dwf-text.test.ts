// 【追加 0.812】0.740 のレビューの DWF 非一様変換の文字幅。リソースの変換の X と Y の倍率が違うとき、字の幅係数に倍率の比を掛ける。
// レビューの台本は 0.762 からの組み立てでは中を取り出せないので、同じ条件 (高さ 10・幅係数 1 の AAAA と長さ 10 の水平線) をここで作る
import { describe, expect, test } from 'vitest';
import { Builder, shapesToEntities } from '../../src/cad-engine/dwf/reader';
import type { W2dShape } from '../../src/cad-engine/dwf/w2d';

const style = { color: null, layer: '0', weight: 0, pattern: '', fontH: 10, fontRot: 0, fontWidth: 1 };
const shapes = [
  { k: 'text', p: [10, 10], h: 10, text: 'AAAA', s: style },
  { k: 'line', p: [10, 10, 20, 10], s: style },
] as unknown as W2dShape[];

function read(sx: number, sy: number, wf = 1, rot = 0) {
  const b = new Builder();
  const sh = shapes.map(s => ({ ...s, s: { ...style, fontWidth: wf, fontRot: rot } })) as unknown as W2dShape[];
  shapesToEntities(sh, [sx, 0, 0, sy, 0, 0], b);
  const t: any = b.entities[0], l: any = b.entities[1];
  return { h: t.height(), wf: t.widthFactor(), x: t.position().x, len: Math.hypot(l.end().x - l.start().x, l.end().y - l.start().y) };
}

describe('DWF のリソースの変換と字の幅', () => {
  test('X と Y が同じ倍率なら今までどおり', () => {
    expect(read(1, 1)).toEqual({ h: 10, wf: 1, x: 10, len: 10 });
    expect(read(2, 2)).toEqual({ h: 20, wf: 1, x: 20, len: 20 });
  });
  test('X だけ 2 倍なら幅係数 2、Y だけ 2 倍なら幅係数 0.5 (高さ×幅係数が線に付いてくる)', () => {
    expect(read(2, 1)).toEqual({ h: 10, wf: 2, x: 20, len: 20 });
    expect(read(1, 2)).toEqual({ h: 20, wf: 0.5, x: 10, len: 10 });
  });
  test('元の幅係数にも比を掛ける。90° 回した字では縦の倍率が字の横になる', () => {
    expect(read(2, 1, 0.8).wf).toBeCloseTo(1.6);
    const r = read(2, 1, 1, 90);   // 字の基準の向きが Y、上の向きが -X
    expect(r.h).toBeCloseTo(20);
    expect(r.wf).toBeCloseTo(0.5);
  });
});
