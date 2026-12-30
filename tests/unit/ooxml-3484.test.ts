// @vitest-environment happy-dom
// 0.3484 DrawingML の線・色・既定図形 (OOXML を OSS と比べた結果_20261212 の E4・E11・I7・I8)
import { describe, expect, it } from 'vitest';
import { geomParts, presetNames } from '../../src/office-core/dml/geom';   // 【変更 0.9992】形の計算は rust/kernels/src/dml_geom.rs
import { shapePartsK as shapeParts, spPropsK } from './dml-node-help';   // 【変更 0.10671】図の読み dml_node で
import { dashArray } from '../../src/office-core/dml/render';
import type { OfficeTheme } from '../../src/office-core/common/prelude';

// 【変更 0.10402】色は rust/kernels/src/ooxml.rs の dml_color (図形の単色の塗りとして dml_sp.rs で読む)
const el = (s: string) => new DOMParser().parseFromString('<a:spPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:solidFill>' + s + '</a:solidFill></a:spPr>', 'application/xml').documentElement;
const dmlColor = (sp: Element, th: OfficeTheme | null) => spPropsK(sp, null, th).fill as { color: string; alpha: number } | null;

describe('I7 既定図形 187 種を定義の式で', () => {
  // 【変更 0.9992】形の計算は rust/kernels/src/dml_geom.rs。名前と調整値 (prstGeom)・自由曲線 (custGeom) の XML の要素から経路を作る
  const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
  const geom = (x: string) => new DOMParser().parseFromString(x.replace('<a:prstGeom', '<a:prstGeom ' + A).replace('<a:custGeom', '<a:custGeom ' + A), 'application/xml').documentElement;
  const prst = (name: string, w: number, h: number, av = '') => shapeParts(geom('<a:prstGeom prst="' + name + '"><a:avLst>' + av + '</a:avLst></a:prstGeom>'), null, w, h);
  it('187 種すべてが数の入った経路になる', () => {
    const names = presetNames();
    expect(names.length).toBe(187);
    for (const name of names) {
      const parts = prst(name, 120, 80);
      expect(parts.length, name).toBeGreaterThan(0);
      for (const p of parts) { expect(p.d, name).not.toMatch(/NaN|Infinity/); expect(p.d, name).toMatch(/^M/); }
    }
  });
  it('rect・調整値の付いた roundRect', () => {
    expect(prst('rect', 100, 50)[0].d).toBe('M0,0 L100,0 L100,50 L0,50 Z');
    const rr = prst('roundRect', 100, 50, '<a:gd name="adj" fmla="val 50000"/>')[0].d;
    expect(rr.startsWith('M0,25 ')).toBe(true);   // 角の丸みが短い辺の半分
    expect(prst('noSuchShape', 10, 10)).toEqual([{ d: 'M0,0 L10,0 L10,10 L0,10 Z', fill: 'norm', stroke: true }]);   // 定義に無い名前は四角
  });
  it('円柱 (can) は上面を明るく塗り、線だけの経路を分ける', () => {
    const ps = prst('can', 100, 100);
    expect(ps.map(p => [p.fill, p.stroke])).toEqual([['norm', false], ['lighten', false], ['none', true]]);
  });
  it('自由曲線の計算式 (gdLst) と経路の大きさ', () => {
    const parts = shapeParts(null, geom('<a:custGeom><a:gdLst><a:gd name="x1" fmla="*/ w 1 4"/><a:gd name="y1" fmla="+- h 0 10"/></a:gdLst><a:pathLst>'
      + '<a:path w="200" h="100"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="200" y="0"/></a:lnTo></a:path>'
      + '<a:path><a:moveTo><a:pt x="x1" y="y1"/></a:moveTo><a:lnTo><a:pt x="r" y="b"/></a:lnTo></a:path></a:pathLst></a:custGeom>'), 100, 50);
    expect(parts[0].d).toBe('M0,0 L100,0');
    expect(parts[1].d).toBe('M25,40 L100,50');
  });
  it('arcTo は今の点から中心へ戻って弧を描く (半円)', () => {
    const d = geomParts('p\u0001\u0003\u0001\u0003\u0001\u0003\u0001\u0003\u0002c\u0001moveTo\u0001\u0003\u0001\u0003\u0001\u0003\u0001\u0003\u00010\u000150\u0002c\u0001arcTo\u000150\u000150\u0001cd2\u0001cd2', 100, 100)[0].d;
    expect(d).toBe('M0,50 A50,50 0 0 1 100,50');
  });
});

describe('E4 破線', () => {
  it('既定の破線の比 (線の幅の倍数)', () => {
    expect(dashArray('dash', 2)).toBe('8 6');
    expect(dashArray('dot', 1)).toBe('1 3');
    expect(dashArray('sysDash', 1)).toBe('3 1');
    expect(dashArray('sysDashDotDot', 1)).toBe('3 1 1 1 1 1');
    expect(dashArray('solid', 1)).toBeNull();
  });
  it('自前の破線 (custDash)', () => {
    expect(dashArray(null, 2, [3, 1, 0.5, 1])).toBe('6 2 1 2');
  });
});

describe('E11・I8 色', () => {
  it('scrgbClr は線形の RGB', () => {
    expect(dmlColor(el('<a:scrgbClr r="50000" g="50000" b="50000"/>'), null)!.color).toBe('#BCBCBC');
    expect(dmlColor(el('<a:scrgbClr r="100000" g="0" b="0"/>'), null)!.color).toBe('#FF0000');
  });
  it('hslClr', () => {
    expect(dmlColor(el('<a:hslClr hue="0" sat="100000" lum="50000"/>'), null)!.color).toBe('#FF0000');
    expect(dmlColor(el('<a:hslClr hue="7200000" sat="100000" lum="50000"/>'), null)!.color).toBe('#00FF00');
  });
  it('彩度・色相・補色・反転・灰色・透明度', () => {
    expect(dmlColor(el('<a:srgbClr val="FF0000"><a:satMod val="0"/></a:srgbClr>'), null)!.color).toBe('#808080');
    expect(dmlColor(el('<a:srgbClr val="FF0000"><a:comp/></a:srgbClr>'), null)!.color).toBe('#00FFFF');
    expect(dmlColor(el('<a:srgbClr val="FF0000"><a:hueOff val="7200000"/></a:srgbClr>'), null)!.color).toBe('#00FF00');
    expect(dmlColor(el('<a:srgbClr val="102030"><a:inv/></a:srgbClr>'), null)!.color).toBe('#EFDFCF');
    expect(dmlColor(el('<a:srgbClr val="FFFFFF"><a:gray/></a:srgbClr>'), null)!.color).toBe('#FFFFFF');
    expect(dmlColor(el('<a:srgbClr val="FF0000"><a:alpha val="50000"/><a:alphaMod val="50000"/><a:alphaOff val="10000"/></a:srgbClr>'), null)!.alpha).toBeCloseTo(0.35);
  });
  it('書いた順に当てる (lumOff の後の lumMod)', () => {
    // 明度 0.5 → +0.25 = 0.75 → ×0.5 = 0.375
    expect(dmlColor(el('<a:srgbClr val="FF0000"><a:lumOff val="25000"/><a:lumMod val="50000"/></a:srgbClr>'), null)!.color).toBe('#C00000');   // 途中を 8 ビットに丸めるので BF でなく C0
    // 今まで通りの順 (lumMod → lumOff) は 0.3483 と同じ
    expect(dmlColor(el('<a:srgbClr val="FF0000"><a:lumMod val="50000"/><a:lumOff val="25000"/></a:srgbClr>'), null)!.color).toBe('#FF0000');
  });
});
