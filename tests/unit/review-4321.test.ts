// 【追加 0.4321】63 回目のコード全体レビュー (速さ 1/2)。R1 頂点の多い図面も最初の絵から区切って描く・R2 図面の範囲を覚える・R3 文字コードの見分けで ASCII を 4 バイトずつ見る
import { describe, expect, test } from 'vitest';
import { CadDocument, CadLine, CadPolyline, DxfReader, EntityProperties, Point2D } from '../../src/cad-engine/index';
import { CadRenderer } from '../../src/app/formats/cad/cad-renderer';
import { CAD_FIRST_SLICE_ENTS, CAD_VERTEX_WEIGHT } from '../../src/common/limits';
import { detectTextEncoding, firstHigh } from '../../src/common/text-encoding';

const props = (layer = '0') => EntityProperties.of('1', layer, '#000000', 'CONTINUOUS', 0.25);
const poly = (n: number) => new CadPolyline(Array.from({ length: n }, (_, i) => new CadPolyline.Vertex(new Point2D(i, i % 2), 0)), false, props());

describe('R1 最初の絵を区切って描くほど重いか (_heavyFirst)', () => {
  const r = (cache: Record<string, unknown[]>, vps: { layerCache: Record<string, unknown[]> | null }[] = []) => {
    const x: any = Object.create(CadRenderer.prototype);
    x._byLayerCache = cache; x._viewportClips = vps;
    return x;
  };
  test('図形の数が CAD_FIRST_SLICE_ENTS 以上なら重い', () => {
    expect(r({ A: new Array(CAD_FIRST_SLICE_ENTS).fill({}) })._heavyFirst()).toBe(true);
    expect(r({ A: new Array(CAD_FIRST_SLICE_ENTS - 1).fill({}) })._heavyFirst()).toBe(false);
  });
  test('図形が少なくても、頂点 CAD_VERTEX_WEIGHT 個を 1 つと数えて足りれば重い (ビューポートの中も数える)', () => {
    const per = 2000, n = Math.ceil(CAD_FIRST_SLICE_ENTS * CAD_VERTEX_WEIGHT / per);
    expect(r({ A: Array.from({ length: n }, () => poly(per)) })._heavyFirst()).toBe(true);
    expect(r({}, [{ layerCache: { B: Array.from({ length: n }, () => poly(per)) } }, { layerCache: null }])._heavyFirst()).toBe(true);
    expect(r({ A: [poly(1000), poly(1000)] })._heavyFirst()).toBe(false);
  });
});

describe('R2 CadDocument.effectiveBounds を覚える', () => {
  const doc = () => new CadDocument({}, {}, {}, [new CadLine(new Point2D(0, 0), new Point2D(10, 5), props())], [], {});
  test('2 回目は図形を見直さず同じ値。返す値は写し (変えても覚えに響かない)', () => {
    const d = doc();
    let calls = 0;
    const orig = (d as any)._effectiveBoundsNow.bind(d);
    (d as any)._effectiveBoundsNow = () => { calls++; return orig(); };
    const a = d.effectiveBounds();
    a.maxX = 999;
    const b = d.effectiveBounds();
    expect(calls).toBe(1);
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([0, 0, 10, 5]);
  });
  test('図形を足した・図形の並びを替えた・ブロックの表を替えたら数え直す', () => {
    const d = doc();
    d.effectiveBounds();
    (d as any)._entities.push(new CadLine(new Point2D(0, 0), new Point2D(20, 30), props()));
    expect(d.effectiveBounds().maxY).toBe(30);
    (d as any)._entities = [new CadLine(new Point2D(-1, -2), new Point2D(1, 2), props())];
    expect(d.effectiveBounds().minY).toBe(-2);
  });
  test('表示しないレイヤを範囲に入れない図面は、レイヤの表示を変えたら数え直す', async () => {
    const d = doc();
    (d as any)._entities.push(new CadLine(new Point2D(0, 0), new Point2D(100, 100), props('H')));
    (d as any)._boundsSkipHidden = true;
    d.ensureLayer('H');
    expect(d.effectiveBounds().maxX).toBe(100);
    d.layer('H').visible = false;
    expect(d.effectiveBounds().maxX).toBe(10);
  });
  test('DXF を読んだ図面でも同じ値', async () => {
    const t = '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n1\n20\n2\n11\n30\n21\n40\n0\nENDSEC\n0\nEOF\n';
    const d = await DxfReader.parse(new TextEncoder().encode(t).buffer, 'a.dxf');
    const a = d.effectiveBounds(), b = d.effectiveBounds();
    expect([b.minX, b.minY, b.maxX, b.maxY]).toEqual([a.minX, a.minY, a.maxX, a.maxY]);
  });
});

describe('R3 firstHigh (4 バイトずつ ASCII を飛ばす)', () => {
  test('1 バイトずつ見たのと同じ位置 (並びの揃わない始まり・終わり、途中から)', () => {
    const buf = new Uint8Array(203);
    for (let i = 0; i < buf.length; i++) buf[i] = 0x20 + (i % 90);
    const slow = (u: Uint8Array, p: number) => { while (p < u.length && u[p] < 0x80) p++; return p; };
    for (const off of [0, 1, 2, 3]) for (const at of [-1, 0, 1, 2, 3, 4, 5, 97, 150, 198, 199 - off]) {
      const b = buf.slice(); if (at >= 0 && at < b.length - off) b[off + at] = 0x81;
      const u = b.subarray(off);
      for (const from of [0, 1, 5, 64, u.length]) expect(firstHigh(u, from)).toBe(slow(u, from));
    }
  });
  test('detectTextEncoding: 4 MB を超える ASCII の後ろに Shift_JIS がある・ASCII だけ', () => {
    const big = new Uint8Array(4 * 1048576 + 1001).fill(0x41);
    for (let i = 80; i < big.length; i += 81) big[i] = 0x0A;
    const sj = [0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x0a];   // 日本語
    const b = new Uint8Array(big.length + sj.length); b.set(big); b.set(sj, big.length);
    expect(detectTextEncoding(b).enc).toBe('shift_jis');
    expect(detectTextEncoding(big)).toMatchObject({ enc: 'utf-8', ascii: true });
  });
});
