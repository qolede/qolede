// @vitest-environment happy-dom
// 【追加 0.1113】J-LandXML Ver.1.8: 緩和曲線をクロソイドで描く・1.8 で増えた Property の名前
import { describe, expect, test } from 'vitest';
import { clothoidPoints, LandXmlDraw } from '../../src/app/formats/landxml/landxml-draw';
import { LandXml } from '../../src/app/formats/landxml/landxml-summary';

const NS = 'http://www.landxml.org/schema/LandXML-1.2';
const xml = (body: string) => new DOMParser().parseFromString(`<LandXML xmlns="${NS}">${body}</LandXML>`, 'application/xml');
const spiralEl = (attrs: string, inner = '') => xml(`<Spiral ${attrs}>${inner}</Spiral>`).documentElement.firstElementChild as Element;
const en = (n: number, e: number): [number, number] => [e, n];

// 仕様書 4-3-19 の記入例 (直線 → 緩和曲線 37.5 m (INF → 150) → 円弧 150)
const KA = en(-134462.476634, -31153.264299), PI = en(-134454.532630, -31129.538410), KE = en(-134449.108977, -31118.255675);

describe('クロソイド', () => {
  test('仕様書の記入例: 計算した終点が書かれた終点に合い、終点の向きが円弧に続く', () => {
    const sp = spiralEl('length="37.5" radiusEnd="150." radiusStart="INF" rot="ccw" spiType="clothoid"');
    const pts = clothoidPoints(sp, KA, PI, KE)!;
    expect(pts).not.toBeNull();
    expect(pts.length).toBeGreaterThanOrEqual(11);
    // 曲線の長さ ≒ 37.5
    const all = [KA, ...pts, KE];
    let len = 0;
    for (let i = 1; i < all.length; i++) len += Math.hypot(all[i][0] - all[i - 1][0], all[i][1] - all[i - 1][1]);
    expect(len).toBeGreaterThan(37.4); expect(len).toBeLessThan(37.51);
    // 終点での向き = 始点の向き + L/(2R) (ccw)。終点の接線は交点から終点へ
    const th0 = Math.atan2(PI[1] - KA[1], PI[0] - KA[0]), thE = Math.atan2(KE[1] - PI[1], KE[0] - PI[0]);
    expect(thE - th0).toBeCloseTo(37.5 / 300, 3);
    // 2 次曲線 (0.1112 まで) とは中ほどで違う
    const mid = pts[Math.floor(pts.length / 2)];
    expect(Math.hypot(mid[0] - KA[0], mid[1] - KA[1])).toBeGreaterThan(10);
  });
  test('円弧から直線へ (R → INF)、cw', () => {
    // 直線 (東向き) の手前のクロソイドを逆向きに作って確かめる: 始点の曲率 1/100、終点 0、cw
    const L = 40, R = 100;
    // 終点から逆に積分して始点・交点を作る (始点の向き θs = L/(2R) だけ左を向く)
    const th = (u: number) => -(1 / R) * (u - u * u / (2 * L));   // cw で向きが減る。θ(0) = 0 からの差
    let x = 0, y = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) { const u = (i + 0.5) * L / N; x += Math.cos(th(u)) * L / N; y += Math.sin(th(u)) * L / N; }
    const S: [number, number] = [0, 0], E: [number, number] = [x, y];
    const thEnd = th(L);
    // 交点: 始点から θ=0 の向き、終点から逆向き (thEnd) の直線の交わり。始点の向きは東なので、交点は y = 0 の線上
    const t = -E[1] / Math.sin(thEnd);
    const P: [number, number] = [E[0] + t * Math.cos(thEnd), 0];
    const sp = spiralEl(`length="${L}" radiusStart="${R}" radiusEnd="INF" rot="cw" spiType="clothoid"`);
    const pts = clothoidPoints(sp, S, P, E)!;
    expect(pts).not.toBeNull();
    expect(pts[pts.length - 1][1]).toBeLessThan(0);   // 右へ曲がる
  });
  test('長さが無ければ A から (L = A² / R)', () => {
    const sp = spiralEl('radiusEnd="150." radiusStart="INF" rot="ccw" spiType="clothoid"', '<Feature><Property label="A" value="75"/></Feature>');
    expect(clothoidPoints(sp, KA, PI, KE)).not.toBeNull();
  });
  test('属性が無い・食い違う・クロソイド以外は null (2 次曲線で略す)', () => {
    expect(clothoidPoints(spiralEl(''), KA, PI, KE)).toBeNull();
    expect(clothoidPoints(spiralEl('length="37.5" radiusEnd="150." radiusStart="INF" rot="cw" spiType="clothoid"'), KA, PI, KE)).toBeNull();   // 向きが逆
    expect(clothoidPoints(spiralEl('length="60" radiusEnd="150." radiusStart="INF" rot="ccw" spiType="clothoid"'), KA, PI, KE)).toBeNull();     // 長さが違う
    expect(clothoidPoints(spiralEl('length="37.5" radiusEnd="150." radiusStart="INF" rot="ccw" spiType="cubic"'), KA, PI, KE)).toBeNull();
    expect(clothoidPoints(spiralEl('length="37.5" radiusEnd="INF" radiusStart="INF" rot="ccw" spiType="clothoid"'), KA, PI, KE)).toBeNull();
  });
  test('平面の線形に入る', () => {
    const doc = xml(`<Alignments><Alignment name="a" staStart="0" length="37.5"><CoordGeom><Spiral length="37.5" radiusEnd="150." radiusStart="INF" rot="ccw" spiType="clothoid">` +
      `<Start>-134462.476634 -31153.264299</Start><PI>-134454.532630 -31129.538410</PI><End>-134449.108977 -31118.255675</End></Spiral></CoordGeom></Alignment></Alignments>`);
    const m = LandXmlDraw.read(doc) as any;
    expect(m.aligns[0].plan.length).toBeGreaterThanOrEqual(13);
  });
});

describe('J-LandXML Ver.1.8 の名前', () => {
  test('横断の数量の Property', () => {
    for (const [k, v] of [['codeCriterion', '工事工種体系適用年月'], ['codeL4', 'L4 体系管理番号'], ['itemAnswer', '回答番号'], ['item', '数量区分'],
      ['constructionClass', '施工区分'], ['clearance', '建築限界'], ['A', 'クロソイドパラメータ'], ['heightType', '鉛直方向の高さのタイプ']]) expect(LandXml.prop(k)).toBe(v);
  });
  test('数量の要素種別と Feature の名前', () => {
    const d = xml('<CrossSects><CrossSect><DesignCrossSectSurf name="areaFill" desc="数量"/><Feature name="xSection"/></CrossSect></CrossSects>');
    const surf = d.getElementsByTagNameNS(NS, 'DesignCrossSectSurf')[0], f = d.getElementsByTagNameNS(NS, 'Feature')[0];
    expect(LandXml.hint(surf)).toBe('横断の計画 (盛土)');
    expect(LandXml.hint(f)).toBe('追加の情報 (横断の情報)');
  });
});
