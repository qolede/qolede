// @vitest-environment happy-dom
// 【追加 0.10943】LandXML の平面線形 (直線・円弧・緩和曲線・不規則な線・交点だけの線形) を点の並びと測点の距離にする所を rust/kernels の
// lx_align.rs に移した。0.10871 までの TypeScript (ref/landxml-draw-ts.ts) と、図の中身 (LandXmlDraw.read の全体)・緩和曲線の点
// (clothoidPoints)・一覧の縮小画像の描き方 (canvas への命令の並び) が 1 ビットも同じかを、乱数で作った線形で比べる。
// 数の書き方 (コンマ・全角の空白・0x・Infinity・INF・壊れた数)、回る向き (cw・CCW・無し)、spiType、Property "A"、Chain の入れ子、
// 交点 (AlignPI) だけの線形、length 属性も混ぜる。【追加 0.10944】縦断 (PVI・ParaCurve・CircCurve・UnsymParaCurve・地盤線)・横断 (CrossSectPnt・PntList2D・
// heightType の fhOffset)・測点の付け替え (StaEquation) を rust/kernels の lx_prof.rs に移した分も、同じ乱数の線形に混ぜて比べる。KERNELS_FUZZ・KERNELS_SEED で数と種を変えられる
import { describe, expect, test } from 'vitest';
import { LandXmlDraw, clothoidPoints } from '../../src/app/formats/landxml/landxml-draw';
import * as Ref from './ref/landxml-draw-ts';

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 11331) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];

/** 数を -0・NaN・±Infinity まで見分けて文字にする (JSON は -0 と NaN を潰すため) */
const fp = (v: unknown) => JSON.stringify(v, (_k, x) => typeof x === 'number' ? (x !== x ? 'NaN' : Object.is(x, -0) ? '-0' : x === Infinity ? 'Inf' : x === -Infinity ? '-Inf' : x) : x);

const WS = [' ', ' ', ' ', '  ', '\t', '\n', '\u3000', '\u00a0', ' \r\n'];
/** 数 1 つの書き方 */
function num(v: number): string {
  const r = rnd(60);
  if (r === 0) return pick(['NaN', 'Infinity', '-Infinity', 'INF', 'abc', '', '1e', '0x10', '1,5', '.5', '5.', '+3', '-0', '1e400', '1_0']);
  if (r === 1) return v.toExponential(rnd(8));
  if (r === 2) return String(Math.round(v));
  return String(+v.toFixed(rnd(7)));
}
/** 北・東 (・高さ) の座標の文字 */
function pt(e: number, n: number): string {
  const sep = rnd(15) === 0 ? pick([',', ', ', ' ,']) : pick(WS);
  let s = num(n) + sep + num(e);
  if (rnd(6) === 0) s += pick(WS) + num(rnd(100));
  if (rnd(10) === 0) s = pick(WS) + s + pick(WS);
  if (rnd(80) === 0) s = pick(['', ' ', num(e), 'x y']);
  return s;
}
const ROT = ['cw', 'ccw', 'CW', 'CCW', ' cw', 'Cw', '', 'left', null, null];
const SPI = ['clothoid', 'Clothoid', 'CLOTHOID', ' clothoid ', 'cubicParabola', 'bloss', '', null, null, null];
const RAD = () => pick(['INF', 'inf', 'Infinity', ' INF ', '0', '-50', '', 'NaN', null, num(20 + rnd(400)), num(20 + rnd(400)), num(20 + rnd(400)), num(30 + rnd(200)) + ' ']);
const attr = (name: string, v: string | null) => (v === null ? '' : ' ' + name + '="' + v + '"');

/** 本物のクロソイド (属性から終点を細かく積分して出す) の Spiral と終点 */
function trueSpiral(cur: [number, number]): [string, [number, number]] {
  const r0 = rnd(3) ? Infinity : 30 + rnd(400), r1 = r0 === Infinity || rnd(3) === 0 ? 30 + rnd(400) : Infinity;
  const L = 5 + rnd(150), ccw = rnd(2) === 1, th0 = rnd(628) / 100, sg = ccw ? 1 : -1;
  const k0 = r0 === Infinity ? 0 : 1 / r0, k1 = r1 === Infinity ? 0 : 1 / r1;
  let x = cur[0], y = cur[1];
  for (let j = 0; j < 2000; j++) { const u = L * (j + 0.5) / 2000, t = th0 + sg * (k0 * u + (k1 - k0) * u * u / (2 * L)); x += Math.cos(t) * L / 2000; y += Math.sin(t) * L / 2000; }
  const d = 1 + rnd(30);
  return ['<Spiral spiType="clothoid"' + attr('radiusStart', r0 === Infinity ? 'INF' : num(r0)) + attr('radiusEnd', r1 === Infinity ? 'INF' : num(r1)) + attr('length', num(L)) + attr('rot', ccw ? 'ccw' : 'cw') + '>' +
    '<Start>' + pt(cur[0], cur[1]) + '</Start><PI>' + pt(cur[0] + Math.cos(th0) * d, cur[1] + Math.sin(th0) * d) + '</PI><End>' + pt(x, y) + '</End></Spiral>', [x, y]];
}
/** 平面線形の要素を 1 つ作り、終わりの点を返す */
function elem(cur: [number, number]): [string, [number, number]] {
  const [x, y] = cur;
  const len = 5 + rnd(120), ang = rnd(628) / 100;
  const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
  const k = rnd(14);
  if (rnd(5) === 0) return trueSpiral(cur);
  const tag = (t: string) => (rnd(25) === 0 ? 'lx:' + t : t);
  if (k < 4) {
    return ['<Line' + attr('length', rnd(3) ? null : num(len)) + '><Start>' + pt(x, y) + '</Start>' + (rnd(30) ? '<End>' + pt(ex, ey) + '</End>' : '') + '</Line>', [ex, ey]];
  }
  if (k < 8) {
    // 円弧: 中心を始点から垂直に置き、終点を円の上に (時々ずらす)
    const r = 10 + rnd(300), side = rnd(2) ? 1 : -1;
    const cx = x + Math.cos(ang + side * Math.PI / 2) * r, cy = y + Math.sin(ang + side * Math.PI / 2) * r;
    const a0 = Math.atan2(y - cy, x - cx), da = (rnd(2) ? 1 : -1) * (rnd(300) / 100 + 0.01) * (rnd(20) === 0 ? 3 : 1);
    let fx = cx + Math.cos(a0 + da) * r, fy = cy + Math.sin(a0 + da) * r;
    if (rnd(10) === 0) { fx += rnd(5); fy -= rnd(5); }
    if (rnd(30) === 0) { fx = x; fy = y; }
    const c = rnd(40) === 0 ? '' : '<Center>' + pt(cx, cy) + '</Center>';
    return ['<Curve' + attr('rot', pick(ROT)) + attr('radius', rnd(2) ? num(r) : null) + '><Start>' + pt(x, y) + '</Start>' + c + '<End>' + pt(fx, fy) + '</End>' + (rnd(5) === 0 ? '<PI>' + pt(x, y) + '</PI>' : '') + '</Curve>', [fx, fy]];
  }
  if (k < 12) {
    // 緩和曲線: 交点は始点と終点の間から横にずらす
    const px = (x + ex) / 2 + rnd(30) - 15, py = (y + ey) / 2 + rnd(30) - 15;
    const A = rnd(3) === 0 ? '<Feature><Property label="' + pick(['A', ' A ', 'a', 'B']) + '" value="' + pick([num(50 + rnd(200)), '', 'x', '-10', '0']) + '"/></Feature>' : '';
    const pi = rnd(25) === 0 ? '' : '<PI>' + pt(px, py) + '</PI>';
    return ['<' + tag('Spiral') + attr('spiType', pick(SPI)) + attr('radiusStart', RAD()) + attr('radiusEnd', RAD()) + attr('length', rnd(5) ? num(len) : pick(['', '0', '-5', null])) + attr('rot', pick(ROT)) + '>' +
      '<Start>' + pt(x, y) + '</Start>' + pi + '<End>' + pt(ex, ey) + '</End>' + A + '</' + tag('Spiral') + '>', [ex, ey]];
  }
  if (k < 13) {
    const lists: string[] = [];
    for (let i = rnd(3); i >= 0; i--) {
      const a: string[] = [];
      for (let j = rnd(8); j >= 0; j--) a.push(num(y + rnd(50)) + pick(WS) + num(x + rnd(50)) + (rnd(5) === 0 ? pick(WS) + num(1) : ''));
      lists.push('<PntList2D>' + a.join(pick(WS)) + (rnd(8) === 0 ? ' 7' : '') + '</PntList2D>');
    }
    return ['<IrregularLine><Start>' + pt(x, y) + '</Start><End>' + pt(ex, ey) + '</End>' + lists.join('') + '</IrregularLine>', [ex, ey]];
  }
  return [pick(['<Foo/>', '<!-- c -->', '<Line/>', '<Curve><Start>1 2</Start></Curve>', '<Spiral/>', '<IrregularLine/>']), cur];
}
function coordGeom(depth = 0): string {
  let cur: [number, number] = [rnd(2000) - 1000, rnd(2000) - 1000];
  if (rnd(8) === 0) cur = [rnd(3) * 1e5 + 3e5, rnd(3) * 1e5 + 4e5];
  const out: string[] = [];
  for (let i = rnd(9); i >= 0; i--) {
    if (depth < 2 && rnd(12) === 0) { out.push('<Chain>' + coordGeom(depth + 1) + '</Chain>'); continue; }
    const [s, e] = elem(cur);
    out.push(s);
    cur = rnd(10) === 0 ? [cur[0] + 3, cur[1]] : e;   // 時々つながらない
  }
  return out.join(rnd(3) === 0 ? '\n' : '');
}
/** 縦断 (PVI・ParaCurve・CircCurve・UnsymParaCurve・地盤線) を 0〜2 個 */
function profiles(): string {
  const out: string[] = [];
  for (let k = rnd(3); k > 0; k--) {
    const pa: string[] = [];
    for (let m = rnd(3); m > 0; m--) {
      const v: string[] = [];
      let sta = rnd(3) === 0 ? -rnd(50) : rnd(100);
      for (let j = rnd(7); j >= 0; j--) {
        const kind = pick(['PVI', 'PVI', 'ParaCurve', 'ParaCurve', 'CircCurve', 'UnsymParaCurve', 'Foo']);
        const at = kind === 'UnsymParaCurve' ? attr('lengthIn', pick([num(rnd(80)), '', 'x', 'Infinity', null])) + attr('lengthOut', pick([num(rnd(80)), '', '-5', null])) + attr('length', rnd(4) ? null : num(rnd(40)))
          : attr('length', pick([num(rnd(120)), num(rnd(30)), '', '0', '-20', 'Infinity', 'x', null]));
        v.push('<' + kind + at + '>' + (rnd(25) === 0 ? pick(['', '5', 'a b', '1e20 3']) : num(sta) + pick(WS) + num(5 + rnd(3000) / 100)) + '</' + kind + '>');
        sta += rnd(10) === 0 ? 0 : rnd(10) === 0 ? -rnd(30) : 1 + rnd(150);
      }
      pa.push('<ProfAlign' + attr('name', pick(['', 'p', null, ' 計画 '])) + '>' + v.join('') + '</ProfAlign>');
    }
    for (let m = rnd(3); m > 0; m--) {
      const ls: string[] = [];
      for (let j = rnd(3); j > 0; j--) { const a: string[] = []; for (let q = rnd(8); q >= 0; q--) a.push(num(rnd(300)) + pick(WS) + num(rnd(40))); ls.push('<PntList2D>' + a.join(pick(WS)) + (rnd(6) === 0 ? ' 9' : '') + '</PntList2D>'); }
      pa.push('<ProfSurf' + attr('name', pick(['', 'g', null])) + '>' + ls.join('') + '</ProfSurf>');
    }
    if (rnd(3) === 0) pa.reverse();
    out.push('<Profile>' + pa.join('') + '</Profile>');
  }
  return out.join('');
}
/** 横断 (計画・現況、CrossSectPnt・PntList2D、heightType) */
function crossSects(): string {
  const cs: string[] = [];
  for (let k = rnd(6); k > 0; k--) {
    const f: string[] = [];
    for (let m = rnd(4); m > 0; m--) {
      const tag = pick(['CrossSectSurf', 'DesignCrossSectSurf', 'DesignCrossSectSurf', 'Other']);
      const ht = rnd(3) === 0 ? '<Feature><Property label="' + pick(['heightType', 'heightType', ' heightType', 'x']) + '" value="' + pick(['fhOffset', 'fhOffset', 'elevation', 'FHOFFSET', '']) + '"/></Feature>' : '';
      const pn: string[] = [];
      for (let j = rnd(5); j > 0; j--) pn.push('<CrossSectPnt>' + (rnd(15) === 0 ? pick(['', '3', 'x 1']) : num(rnd(40) - 20) + pick(WS) + num(rnd(400) / 10)) + '</CrossSectPnt>');
      const ls: string[] = [];
      for (let j = rnd(3); j > 0; j--) { const a: string[] = []; for (let q = rnd(6); q >= 0; q--) a.push(num(rnd(40) - 20) + pick(WS) + num(rnd(30))); ls.push('<PntList2D>' + a.join(' ') + (rnd(5) === 0 ? ' 4' : '') + '</PntList2D>'); }
      f.push('<' + tag + attr('name', pick(['', 'n', null])) + attr('side', pick(['left', 'right', '', null])) + '>' + ht + (rnd(2) ? pn.join('') + ls.join('') : ls.join('') + pn.join('')) + '</' + tag + '>');
    }
    cs.push('<CrossSect' + attr('name', pick(['No.1', '', null])) + attr('sta', pick([num(rnd(400)), num(rnd(400)), '', 'x', 'Infinity', null])) + '>' + f.join('') + '</CrossSect>');
  }
  return '<CrossSects>' + cs.join('') + '</CrossSects>';
}
/** 測点の付け替え (StaEquation) を 0〜3 個 */
function staEqs(): string {
  if (rnd(3)) return '';
  const out: string[] = [];
  for (let k = rnd(4); k > 0; k--) {
    const v = () => pick([num(rnd(500)), num(rnd(500)), '', 'x', 'Infinity', null]);
    out.push('<StaEquation' + attr('staInternal', v()) + attr('staBack', v()) + attr('staAhead', v()) + '/>');
  }
  return out.join('');
}
function alignment(i: number): string {
  const name = pick(['', 'a' + i, ' 本線 ', '線形&amp;' + i]);
  const len = rnd(3) === 0 ? attr('length', pick([num(100 + rnd(2000)), '0', '', 'x', '-5', num(1 + rnd(5))])) : '';
  const cg = rnd(6) === 0 ? '' : rnd(15) === 0 ? '<CoordGeom/>' : '<CoordGeom>' + coordGeom() + '</CoordGeom>';
  let pis = '';
  if (rnd(3) === 0) {
    const a: string[] = [];
    for (let j = rnd(6); j >= 0; j--) a.push('<AlignPI>' + (rnd(15) ? '<PI>' + pt(rnd(1000), rnd(1000)) + '</PI>' : '') + '</AlignPI>');
    pis = rnd(4) === 0 ? a.join('') : '<AlignPIs>' + a.join('') + '</AlignPIs>';
  }
  const prof = rnd(4) === 0 ? '<Profile><ProfAlign name="p"><PVI>0 10</PVI><ParaCurve length="20">50 12</ParaCurve><PVI>100 10</PVI></ProfAlign></Profile>' : rnd(2) ? profiles() : '';
  const cs = rnd(3) === 0 ? '<CrossSects><CrossSect sta="' + num(rnd(300)) + '"><DesignCrossSectSurf><CrossSectPnt>-5 10</CrossSectPnt><CrossSectPnt>6 9</CrossSectPnt></DesignCrossSectSurf></CrossSect>' +
    '<CrossSect sta="' + num(rnd(300)) + '"><CrossSectSurf><PntList2D>-8 1 0 2 9 3</PntList2D></CrossSectSurf></CrossSect></CrossSects>' : rnd(2) ? crossSects() : '';
  const parts = [cg, pis, prof, cs, staEqs()];
  if (rnd(4) === 0) parts.reverse();
  else if (rnd(4) === 0) parts.sort(() => rnd(3) - 1);
  return '<Alignment name="' + name + '"' + len + attr('staStart', rnd(3) ? null : num(rnd(500))) + '>' + parts.join('') + '</Alignment>';
}
const NS = ['xmlns="http://www.landxml.org/schema/LandXML-1.2"', 'xmlns:lx="http://www.landxml.org/schema/LandXML-1.2" xmlns="http://www.landxml.org/schema/LandXML-1.2"'];
function docText(): string {
  const al: string[] = [];
  for (let i = rnd(4); i >= 0; i--) al.push(alignment(i));
  const cg = rnd(4) === 0 ? '<CgPoints><CgPoint name="p">10 20 3</CgPoint></CgPoints>' : '';
  return '<?xml version="1.0"?><LandXML ' + pick(NS) + ' version="1.2">' + cg + '<Alignments>' + al.join('') + '</Alignments></LandXML>';
}

/** canvas の 2d の命令を全部書き留める偽物 */
function fakeCanvas() {
  const log: string[] = [];
  const ctx: any = new Proxy({}, {
    get(_t, p) { if (typeof p !== 'string') return undefined; return (...a: unknown[]) => { log.push(p + fp(a)); }; },
    set(_t, p, v) { log.push(String(p) + '=' + fp(v)); return true; },
  });
  const canvas = { getContext: () => ctx, set width(v: number) { log.push('w=' + v); }, set height(v: number) { log.push('h=' + v); } } as unknown as HTMLCanvasElement;
  return { canvas, log };
}
function thumbLog(draw: typeof LandXmlDraw.thumb, text: string, size: number) {
  const { canvas, log } = fakeCanvas();
  const ok = draw(text, canvas, size);
  return ok + ':' + log.join('\n');
}

describe('LandXML の平面線形を Rust に移しても前の TypeScript と同じ', () => {
  test('乱数の線形 ' + N + ' 個で図の中身と縮小画像の命令が同じ', () => {
    let used = 0, pis = 0, prof = 0, sect = 0, eq = 0;
    for (let i = 0; i < N; i++) {
      const text = docText();
      const doc1 = new DOMParser().parseFromString(text, 'application/xml');
      const doc2 = new DOMParser().parseFromString(text, 'application/xml');
      const a = fp(Ref.LandXmlDraw.read(doc1)), b = fp(LandXmlDraw.read(doc2));
      if (a !== b) { expect(b, text).toBe(a); }
      if (/"plan":\[\[/.test(b)) used++;
      if (/交点 \(PI\)/.test(b)) pis++;
      if (/"profs":\[\{/.test(b)) prof++;
      if (/"surfs":\[\{/.test(b)) sect++;
      if (/"eqs":\[\{/.test(b)) eq++;
      const size = pick([64, 120, 33.5, 200]);
      const ta = thumbLog(Ref.LandXmlDraw.thumb.bind(Ref.LandXmlDraw), text, size), tb = thumbLog(LandXmlDraw.thumb.bind(LandXmlDraw), text, size);
      if (ta !== tb) { expect(tb, text).toBe(ta); }
    }
    // 線を描けた線形・交点で描いた線形が十分に混ざっていること (乱数の作りが偏っていない)
    expect(used).toBeGreaterThan(N / 3);
    expect(pis).toBeGreaterThan(N / 40);
    expect(prof).toBeGreaterThan(N / 5);
    expect(sect).toBeGreaterThan(N / 5);
    expect(eq).toBeGreaterThan(N / 20);
  });

  test('緩和曲線の点 (clothoidPoints) が ' + N * 5 + ' 通りで同じ', () => {
    let nonNull = 0;
    for (let i = 0; i < N * 5; i++) {
      const sp: [number, number] = [rnd(400) - 200, rnd(400) - 200];
      let xml: string, pi: [number, number], e: [number, number];
      if (rnd(4)) {
        // 本物のクロソイド: 属性から終点を細かく積分して出し、少しずらす (ずれが 2 % + 2 cm の境の前後も)
        const r0 = rnd(3) ? Infinity : 30 + rnd(400), r1 = r0 === Infinity || rnd(3) === 0 ? 30 + rnd(400) : Infinity;
        const L = 5 + rnd(150) + rnd(100) / 100, ccw = rnd(2) === 1, useA = rnd(5) === 0 && (r0 === Infinity || r1 === Infinity);
        const th0 = rnd(628) / 100, k0 = r0 === Infinity ? 0 : 1 / r0, k1 = r1 === Infinity ? 0 : 1 / r1, sg = ccw ? 1 : -1;
        let x = sp[0], y = sp[1];
        const M = 4000;
        for (let j = 0; j < M; j++) { const u = L * (j + 0.5) / M, t = th0 + sg * (k0 * u + (k1 - k0) * u * u / (2 * L)); x += Math.cos(t) * L / M; y += Math.sin(t) * L / M; }
        const off = pick([0, 0, 0.001, 0.01, 0.02 * L + 0.0195, 0.02 * L + 0.0205, 0.5, 5]), oa = rnd(628) / 100;
        e = [x + Math.cos(oa) * off, y + Math.sin(oa) * off];
        const dd = 1 + rnd(40);
        pi = [sp[0] + Math.cos(th0) * dd, sp[1] + Math.sin(th0) * dd];
        const rs = (r: number) => (r === Infinity ? pick(['INF', 'inf', 'Infinity', '', ' INF']) : num(r));
        const R = r0 === Infinity ? r1 : r0;
        xml = '<R xmlns="http://www.landxml.org/schema/LandXML-1.2"><Spiral' + attr('spiType', pick(['clothoid', 'Clothoid', null])) + attr('radiusStart', rs(r0)) + attr('radiusEnd', rs(r1)) +
          attr('length', useA ? pick([null, '', '0']) : num(L)) + attr('rot', ccw ? pick(['ccw', 'CCW']) : pick(['cw', 'Cw'])) + '>' +
          (useA ? '<Feature><Property label="A" value="' + num(Math.sqrt(L * R)) + '"/></Feature>' : '') + '</Spiral></R>';
      } else {
        const [s, end] = elem([rnd(200) - 100, rnd(200) - 100]);
        xml = '<R xmlns="http://www.landxml.org/schema/LandXML-1.2">' + (s.includes('Spiral') ? s : '<Spiral' + attr('spiType', pick(SPI)) + attr('radiusStart', RAD()) + attr('radiusEnd', RAD()) + attr('length', num(rnd(200))) + attr('rot', pick(ROT)) + '/>') + '</R>';
        pi = rnd(20) === 0 ? [NaN, 0] : [sp[0] + rnd(100) - 50, sp[1] + rnd(100) - 50];
        e = rnd(30) === 0 ? [sp[0], sp[1]] : [end[0], end[1]];
      }
      const el = new DOMParser().parseFromString(xml, 'application/xml').documentElement.firstElementChild as Element;
      const a = fp(Ref.clothoidPoints(el, sp, pi, e)), b = fp(clothoidPoints(el, sp, pi, e));
      if (a !== b) { expect(b, xml + fp([sp, pi, e])).toBe(a); }
      if (a !== 'null') nonNull++;
    }
    expect(nonNull).toBeGreaterThan(N);
  });

  test('決まった形: 円弧・クロソイド・交点・length 属性', () => {
    const cases = [
      '<Alignment name="a" length="100"><CoordGeom><Line><Start>0 0</Start><End>0 50</End></Line><Curve rot="ccw"><Start>0 50</Start><Center>20 50</Center><End>20 70</End></Curve></CoordGeom></Alignment>',
      '<Alignment name="b"><CoordGeom><Spiral spiType="clothoid" radiusStart="INF" radiusEnd="100" length="40" rot="cw"><Start>0 0</Start><PI>0 20</PI><End>3 40</End></Spiral></CoordGeom></Alignment>',
      '<Alignment name="c"><CoordGeom><Spiral spiType="clothoid" radiusStart="100" radiusEnd="INF" rot="ccw"><Start>0 0</Start><PI>0 20</PI><End>3 40</End><Feature><Property label="A" value="60"/></Feature></Spiral></CoordGeom></Alignment>',
      '<Alignment name="d" length="300"><AlignPIs><AlignPI><PI>0 0</PI></AlignPI><AlignPI><PI>100 0</PI></AlignPI><AlignPI><PI>100 100</PI></AlignPI></AlignPIs></Alignment>',
      '<Alignment name="e"><CoordGeom><Line><Start>0 0</Start><End>0 0</End></Line></CoordGeom><AlignPIs><AlignPI><PI>1 1</PI></AlignPI></AlignPIs></Alignment>',
      '<Alignment name="f"><CoordGeom><Chain><IrregularLine><Start>0 0</Start><End>9 9</End><PntList2D>1 1 2 2 3 3</PntList2D><PntList2D>4,4 5,5</PntList2D></IrregularLine></Chain></CoordGeom></Alignment>',
      // length 属性で距離を合わせるのは、点の長さとの違いが 2 割より小さいときだけ (100 m の線に 124.5 は合わせ、126.3 は合わせない)
      ...['124.5', '126.3', '83.4', '83.2'].map(v => '<Alignment name="g" length="' + v + '"><CoordGeom><Line><Start>0 0</Start><End>0 100</End></Line></CoordGeom></Alignment>'),
    ];
    for (const c of cases) {
      const text = '<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2"><Alignments>' + c + '</Alignments></LandXML>';
      const a = fp(Ref.LandXmlDraw.read(new DOMParser().parseFromString(text, 'application/xml')));
      const b = fp(LandXmlDraw.read(new DOMParser().parseFromString(text, 'application/xml')));
      expect(b).toBe(a);
      expect(thumbLog(LandXmlDraw.thumb.bind(LandXmlDraw), text, 120)).toBe(thumbLog(Ref.LandXmlDraw.thumb.bind(Ref.LandXmlDraw), text, 120));
    }
  });
});
