// =================================================================================================
// 【追加 0.480】LandXML (J-LandXML を含む) の図 (LandXmlDraw): 平面・縦断・横断を SVG で描く (作者の依頼)
//
// TextView の「図」で使う (LandXML のときだけ出る)。ネットには繋がず、部品も増やさない (SVG を自前で作る)。
//   ・平面: 線形 (直線・円弧・緩和曲線・折れ線)、測点の目盛り、座標点 (CgPoint)、面 (TIN) の三角形の辺。北が上。
//   ・縦断: 計画の縦断線形 (PVI と縦断曲線)、地盤線 (ProfSurf)。縦の倍率を選べる。
//   ・横断: 測点ごとの横断面 (CrossSectSurf・DesignCrossSectSurf)。◀ ▶ で測点を送る。
//   ・ホイール・ドラッグ・2 本指の操作で拡大縮小と移動。+ − 0 は TextView から。
//   ・図はすべて textContent と属性で作る (中身を HTML として読まない)。
//   ・座標は LandXML の「北 東 高さ」の順で、画面では 東 を右、北 を上にする。
//   ・【変更 0.1113】緩和曲線は、長さ・開始半径・終了半径・向き (J-LandXML で必須) からクロソイドを計算して描く。0.1112 までは
//     交点 (PI) を通る 2 次曲線で近い形に略していた。属性が無い・食い違うときは今までどおり 2 次曲線で略す。
// =================================================================================================
import { failReason } from '../../../common/errors';   // 【追加 0.846】
import { readerContext, streamBytes } from '../../../common/reader-context';   // 【追加 0.571】
import { xmlHeadEncoding } from '../../../common/text-encoding';   // 【追加 0.1321】
import { LoopPath } from '../../../common/loop-path';   // 【追加 0.4441】
import { LANDXML_COORD_ABS, LANDXML_GRID_LINES, LANDXML_LARGE_PENDING_CHARS, LANDXML_LARGE_REST_CHARS, LANDXML_TIN_EDGES, LANDXML_TIN_EDGE_POINTS, LANDXML_THUMB_FACES, LANDXML_THUMB_POINTS } from '../../../common/limits';   // 【変更 0.516】上限は台帳から
import { LandXml } from './landxml-summary';   // 【変更 0.1012】0.1011 までは data-tree の中継から
import { Gl3d, MapOverlay, TinGl } from './landxml-gl';
import type { GlTin, Scene, SceneLine } from './landxml-gl';
import { PlaneCoords } from '../geo/plane-coords';
import { noticeBox } from '../../base/prelude';   // 【追加 0.1635】
import type { CsInfo } from '../geo/plane-coords';
import { WheelZoomDir } from '../../base/view-prefs';
import { ViewTurn } from '../../base/view-turn';   // 【追加 0.2221】表示の欄ごと回したときの位置の直し
import { GlNote } from '../../shell/gl-note';   // 【追加 0.1017】WebGL2 が使えない・止まったときの知らせ
import { xmlErrorText, xmlParserError } from '../../../common/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
import { mbText } from '../../../common/size-text';   // 【追加 0.1991】

type P2 = [number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }
interface Surf { name: string; side: string; design: boolean; pts: P2[] }
interface Sect { sta: number; name: string; surfs: Surf[] }
interface Prof { name: string; pts: P2[]; ground: boolean }
interface Align { name: string; staStart: number; plan: P2[]; cum: number[]; total: number; profs: Prof[]; sects: Sect[]; eqs: StaEq[] }
/** 【追加 0.3392】測点の付け替え (StaEquation)。internal は続いた内部の測点 (線形の始まりの測点 + 線形に沿った距離)、back・ahead はそこでの前後の表示の測点 */
interface StaEq { internal: number; back: number; ahead: number }
/**
 * 【追加 0.3392】内部の測点を、測点の付け替え (StaEquation) を当てた表示の測点にする。付け替えが無ければそのまま。
 * LandXML 1.2 の StaEquation: staInternal (内部の測点) の所で、表示の測点が staBack から staAhead に変わる。縦断 (PVI)・横断 (CrossSect) の
 * sta は内部の測点 (続いた値) として読む。0.2911 までは付け替えを見ず、付け替えの後ろの目盛り・横断の測点の名前が内部の値のまま出た
 */
export function displaySta(eqs: StaEq[], s: number): number {
  let off = 0;
  for (const e of eqs) { if (e.internal <= s + 1e-9) off = e.ahead - e.internal; else break; }
  return s + off;
}
/** 【追加 0.3392】線形の StaEquation を読む (内部の測点の順。値の足りないものは使わない) */
export function readStaEquations(al: Element): StaEq[] {
  const out: StaEq[] = [];
  for (const e of Array.from(al.children)) {
    if (e.localName !== 'StaEquation') continue;
    const internal = Number(e.getAttribute('staInternal')), ahead = Number(e.getAttribute('staAhead'));
    const back = e.getAttribute('staBack') !== null ? Number(e.getAttribute('staBack')) : internal;
    if (Number.isFinite(internal) && Number.isFinite(ahead) && e.getAttribute('staInternal') !== null && e.getAttribute('staAhead') !== null) out.push({ internal, back: Number.isFinite(back) ? back : internal, ahead });
  }
  return out.sort((a, b) => a.internal - b.internal);
}
interface Cg { name: string; code: string; p: P2; z: number | null }
interface Model {
  aligns: Align[]; cg: Cg[]; tin: string; tinFaces: number; tinPts: number;
  org: P2; planBox: Box | null; notes: string[];
  gl: GlTin[]; glZ: [number, number]; sum: [string, string][] | null;   // 【追加 0.482】大きなファイルの面 (WebGL で描く)・概要
  cs: CsInfo; zBase: number;   // 【追加 0.484】座標系 (地図に重ねる)・面や線の高さの基準 (最低の高さ)
}
type Tab = 'plan' | 'd3' | 'map' | 'prof' | 'sect';

const NS = 'http://www.w3.org/2000/svg';
const K_MIN = 1e-9, K_MAX = 1e7;   // 拡大率の範囲 (1 m あたりの画素)。【追加 0.506】上の限りは、目盛りの間隔が座標の桁に埋もれないように
const CG_DOTS = 5000;              // 【追加 0.506】座標点がこれより多いときは、1 点ごとの部品にせず 1 本の path で描く
const GRID_MAX = LANDXML_GRID_LINES;              // 【追加 0.506】目盛りの線の数の上限
const kids = (el: Element, name: string) => Array.from(el.children).filter(c => c.localName === name);
const kid = (el: Element, name: string) => kids(el, name)[0] || null;
// 【変更 0.4761】文書の全体から引くときは、要素を名前ごとに分けた表を文書ごとに 1 度だけ作って使い回す。
//   0.4741 までは呼ぶたびに全部の要素を配列に写して名前で選んでいた (1 つの図で 10 回ほど。5.8 MB の LandXML の縮小画像で 0.08 秒)。
//   選ばれる要素と順は同じ (localName が等しいもの・文書の順)。読み込んだ文書は書き換えない
const byName = new WeakMap<Document, Map<string, Element[]>>();
const all = (el: Element | Document, name: string): Element[] => {
  if (el.nodeType !== 9) return Array.from(el.getElementsByTagName('*')).filter(c => c.localName === name);
  const doc = el as Document;
  let m = byName.get(doc);
  if (!m) {
    m = new Map();
    for (const c of Array.from(doc.getElementsByTagName('*'))) { const l = m.get(c.localName); if (l) l.push(c); else m.set(c.localName, [c]); }
    byName.set(doc, m);
  }
  return (m.get(name) || []).slice();
};
const nums = (t: string | null | undefined) => (t || '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
const fin = (n: number) => typeof n === 'number' && Number.isFinite(n);
/**
 * 【追加 0.8501】座標・高さとして読める値か (有限で、大きさが LANDXML_COORD_ABS まで)。0.8491 までは 9e12 のような壊れた値の点 1 つで
 *   平面の範囲がその点まで伸びて図が白くなり、1e15 の高さ 1 つで面の色分けが 1 色になった。そうした点は読めない点 (NaN) と同じに扱う
 */
const crd = (n: number) => fin(n) && Math.abs(n) <= LANDXML_COORD_ABS;
// 「北 東」の並びの座標を [東, 北] にする
const pEN = (el: Element | null): P2 | null => {
  if (!el) return null;
  const a = nums(el.textContent);
  return a.length >= 2 && crd(a[0]) && crd(a[1]) ? [a[1], a[0]] : null;
};
const niceStep = (raw: number) => {
  if (!(raw > 0)) return 1;
  const e = 10 ** Math.floor(Math.log10(raw)), f = raw / e;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e;
};
/** 【追加 0.3392】測点の文字。付け替えがあり値が変わるときは内部の測点も添える */
const staText = (a: { eqs: StaEq[] }, s: number, d: number) => {
  const v = displaySta(a.eqs, s);
  return Math.abs(v - s) > 1e-9 ? fmt(v, d) + ' m (内部 ' + fmt(s, d) + ' m)' : fmt(s, d) + ' m';
};
const fmt = (n: number, d = 3) => (Math.abs(n) < 10 ** (-d) / 2 ? 0 : n).toLocaleString('ja-JP', { maximumFractionDigits: d, minimumFractionDigits: 0 });   // -0 は 0 と出す
const el = (tag: string, attrs: Record<string, string | number>, parent?: Element, text?: string) => {
  const e = document.createElementNS(NS, tag);
  for (const k of Object.keys(attrs)) e.setAttribute(k, String(attrs[k]));
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
};
const grow = (b: Box | null, x: number, y: number): Box => {
  if (!b) return { x0: x, y0: y, x1: x, y1: y };
  if (x < b.x0) b.x0 = x;
  if (x > b.x1) b.x1 = x;
  if (y < b.y0) b.y0 = y;
  if (y > b.y1) b.y1 = y;
  return b;
};

// 【追加 0.1113】クロソイド (曲率が長さに比例して変わる緩和曲線)。J-LandXML Ver.1.8 の 4-3-20: Spiral の length (緩和曲線長)・
//   radiusStart・radiusEnd (直線側は INF)・rot (進む向きに cw・ccw)・spiType (clothoid) は必須。始点の接線は始点から交点 (PI) への向き
//   (交点は 2 本の接線の交わり。4-3-21)。曲率 k(s) = k0 + (k1 - k0)·s / L の向きの角 θ(s) を積分して点を出す (シンプソン則)。
//   座標の丸めで終点がわずかにずれるので、ずれを長さに比例して配る。ずれが長さの 2 % + 2 cm を超える (属性と点が食い違う) ときや、
//   クロソイド以外 (spiType が clothoid 以外の 3 次放物線など) は null を返し、呼び手が 2 次曲線で略す。
//   長さが無くクロソイドパラメータ A (Feature の Property "A") があれば、L = A² / R で長さを出す (片方の半径が無限のとき)
const radiusOf = (v: string | null) => {
  if (v == null || v.trim() === '' || /^inf/i.test(v.trim())) return Infinity;
  const r = Number(v);
  return fin(r) && r !== 0 ? Math.abs(r) : NaN;
};
// 緩和曲線 (クロソイド) の点の並びを作る (始まり・終わりの半径と長さから)。クロソイドでなければ null
export function clothoidPoints(spiral: Element, s: P2, pi: P2, e: P2): P2[] | null {
  const type = (spiral.getAttribute('spiType') || 'clothoid').toLowerCase();
  if (type !== 'clothoid') return null;
  const rs = radiusOf(spiral.getAttribute('radiusStart')), re = radiusOf(spiral.getAttribute('radiusEnd'));
  if (Number.isNaN(rs) || Number.isNaN(re) || (rs === Infinity && re === Infinity)) return null;
  let L = Number(spiral.getAttribute('length'));
  if (!(L > 0)) {
    const aProp = Array.from(spiral.getElementsByTagName('*')).find(x => x.localName === 'Property' && (x.getAttribute('label') || '').trim() === 'A');
    const A = Number(aProp?.getAttribute('value'));
    const R = rs === Infinity ? re : re === Infinity ? rs : NaN;
    if (!(A > 0) || !(R > 0)) return null;
    L = A * A / R;
  }
  const rot = (spiral.getAttribute('rot') || '').toLowerCase();
  if (rot !== 'cw' && rot !== 'ccw') return null;
  const sg = rot === 'ccw' ? 1 : -1;
  const k0 = rs === Infinity ? 0 : 1 / rs, k1 = re === Infinity ? 0 : 1 / re;
  const th0 = Math.atan2(pi[1] - s[1], pi[0] - s[0]);
  if (!(Math.hypot(pi[0] - s[0], pi[1] - s[1]) > 0)) return null;
  const theta = (u: number) => th0 + sg * (k0 * u + (k1 - k0) * u * u / (2 * L));
  const turn = Math.abs(theta(L) - th0);
  const n = Math.min(64, Math.max(12, Math.ceil(turn / (Math.PI / 72))));
  const SUB = 8;   // 1 区間をさらに分けてシンプソン則で積分する
  const pts: P2[] = [];
  let x = s[0], y = s[1];
  for (let i = 1; i <= n; i++) {
    const a = L * (i - 1) / n, b = L * i / n, h = (b - a) / SUB;
    let sx = 0, sy = 0;
    for (let j = 0; j <= SUB; j++) {
      const w = j === 0 || j === SUB ? 1 : j % 2 ? 4 : 2, t = theta(a + h * j);
      sx += w * Math.cos(t); sy += w * Math.sin(t);
    }
    x += sx * h / 3; y += sy * h / 3;
    pts.push([x, y]);
  }
  const dx = e[0] - x, dy = e[1] - y;
  if (Math.hypot(dx, dy) > L * 0.02 + 0.02) return null;
  pts.pop();   // 最後は終点そのもの
  return pts.map((p, i) => [p[0] + dx * (i + 1) / n, p[1] + dy * (i + 1) / n] as P2);
}

// ---- 読み取り ----
const Read = {
  // 平面線形 (CoordGeom) を点の並び [東, 北] にする。円弧は 5 度ごと、緩和曲線はクロソイド (0.1113。計算できなければ 2 次曲線で 12 分割に略す)
  coordGeom(cg: Element): P2[] {
    const out: P2[] = [];
    // push は前の点と同じでなければ足す。walk は線・円弧・緩和曲線の要素を順に点にする
    const push = (p: P2) => { const l = out[out.length - 1]; if (!l || l[0] !== p[0] || l[1] !== p[1]) out.push(p); };
    const walk = (parent: Element) => {
      for (const c of Array.from(parent.children)) {
        const s = pEN(kid(c, 'Start')), e = pEN(kid(c, 'End'));
        switch (c.localName) {
          case 'Line':
            if (s && e) { push(s); push(e); }
            break;
          case 'Curve': {
            if (!s || !e) break;
            const m = pEN(kid(c, 'Center'));
            push(s);
            if (m) {
              const cw = (c.getAttribute('rot') || '').toLowerCase() === 'cw';
              const a0 = Math.atan2(s[1] - m[1], s[0] - m[0]);
              let a1 = Math.atan2(e[1] - m[1], e[0] - m[0]);
              if (cw) { while (a1 > a0) a1 -= 2 * Math.PI; } else { while (a1 < a0) a1 += 2 * Math.PI; }
              const r = Math.hypot(s[0] - m[0], s[1] - m[1]);
              const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 36)));
              for (let i = 1; i < n; i++) { const a = a0 + (a1 - a0) * i / n; push([m[0] + r * Math.cos(a), m[1] + r * Math.sin(a)]); }
            }
            push(e);
            break;
          }
          case 'Spiral': {
            if (!s || !e) break;
            const pi = pEN(kid(c, 'PI'));
            push(s);
            const cl = pi ? clothoidPoints(c, s, pi, e) : null;
            if (cl) cl.forEach(push);
            else if (pi) {
              for (let i = 1; i < 12; i++) {
                const t = i / 12, u = 1 - t;
                push([u * u * s[0] + 2 * u * t * pi[0] + t * t * e[0], u * u * s[1] + 2 * u * t * pi[1] + t * t * e[1]]);
              }
            }
            push(e);
            break;
          }
          case 'IrregularLine': {
            if (s) push(s);
            for (const l of kids(c, 'PntList2D')) {
              const a = nums(l.textContent);
              for (let i = 0; i + 1 < a.length; i += 2) if (crd(a[i]) && crd(a[i + 1])) push([a[i + 1], a[i]]);
            }
            if (e) push(e);
            break;
          }
          case 'Chain': walk(c); break;
          default: break;
        }
      }
    };
    walk(cg);
    return out;
  },
  // 縦断: PVI・縦断曲線 (放物線・円。2 次曲線で略す)・地盤線。点は [測点, 標高]
  profile(pr: Element): Prof[] {
    const out: Prof[] = [];
    for (const pa of kids(pr, 'ProfAlign')) {
      const vs: { kind: string; sta: number; z: number; lenIn: number; lenOut: number }[] = [];
      for (const c of Array.from(pa.children)) {
        // 【変更 0.506】UnsymParaCurve (前後で長さの違う放物線) も読む。0.503 までは読み飛ばし、その変化点が線から消えて折れ方が変わった
        if (c.localName !== 'PVI' && c.localName !== 'ParaCurve' && c.localName !== 'CircCurve' && c.localName !== 'UnsymParaCurve') continue;
        const a = nums(c.textContent);
        if (a.length < 2 || !crd(a[0]) || !crd(a[1])) continue;
        const len = Number(c.getAttribute('length')) || 0;
        vs.push({ kind: c.localName, sta: a[0], z: a[1],
          lenIn: c.localName === 'UnsymParaCurve' ? Number(c.getAttribute('lengthIn')) || 0 : len / 2,
          lenOut: c.localName === 'UnsymParaCurve' ? Number(c.getAttribute('lengthOut')) || 0 : len / 2 });
      }
      const pts: P2[] = [];
      vs.forEach((v, i) => {
        const prev = vs[i - 1], next = vs[i + 1];
        if (v.kind === 'PVI' || !prev || !next || !(v.lenIn + v.lenOut > 0)) { pts.push([v.sta, v.z]); return; }
        const x0 = Math.max(prev.sta, v.sta - v.lenIn), x2 = Math.min(next.sta, v.sta + v.lenOut);
        const z0 = prev.z + (v.z - prev.z) * (x0 - prev.sta) / ((v.sta - prev.sta) || 1);
        const z2 = v.z + (next.z - v.z) * (x2 - v.sta) / ((next.sta - v.sta) || 1);
        for (let j = 0; j <= 16; j++) {
          const t = j / 16, u = 1 - t;
          pts.push([u * u * x0 + 2 * u * t * v.sta + t * t * x2, u * u * z0 + 2 * u * t * v.z + t * t * z2]);
        }
      });
      if (pts.length) out.push({ name: pa.getAttribute('name') || '計画縦断', pts, ground: false });
    }
    // 【変更 0.796】地盤線の点列 (PntList2D) が複数あれば、別々の線にする (点列の間は記録の無い区間)。0.762 までは 1 本につなぎ、
    // 記録の無い区間にも線を引いた (0.723 のレビューの LandXML の縦断の地盤線の空き。J-LandXML Ver.1.7 の ProfSurf)
    for (const ps of kids(pr, 'ProfSurf')) {
      for (const l of kids(ps, 'PntList2D')) {
        const pts: P2[] = [];
        const a = nums(l.textContent);
        for (let i = 0; i + 1 < a.length; i += 2) if (crd(a[i]) && crd(a[i + 1])) pts.push([a[i], a[i + 1]]);
        if (pts.length) out.push({ name: ps.getAttribute('name') || '地盤線', pts, ground: true });
      }
    }
    return out;
  },
  // 横断: 測点ごとの面 (点は [中心からの距離, 標高])
  // 【変更 0.796】zAt は計画縦断の高さ (測点 → 標高)。heightType が fhOffset の面は、第 2 値を計画高からの鉛直離れとして標高に直す
  sections(cs: Element, zAt?: ((sta: number) => number | null) | null): Sect[] {
    const out: Sect[] = [];
    for (const s of kids(cs, 'CrossSect')) {
      const sta = Number(s.getAttribute('sta'));
      if (!fin(sta)) continue;
      const surfs: Surf[] = [];
      for (const f of Array.from(s.children)) {
        if (f.localName !== 'CrossSectSurf' && f.localName !== 'DesignCrossSectSurf') continue;
        // 【追加 0.796】heightType = fhOffset (計画高からの鉛直離れ)。0.762 までは見ずに第 2 値を標高とし、計画高 100 m の 0 m の点を標高 0 m と出した
        // (0.720 のレビューの LandXML の横断の相対高さ。J-LandXML Ver.1.7 の 4-3-42。省略は標高)
        let off = 0;
        const ht = Array.from(f.getElementsByTagName('*')).find(q => q.localName === 'Property' && q.getAttribute('label') === 'heightType');
        if (ht && ht.getAttribute('value') === 'fhOffset') {
          const z0 = zAt ? zAt(sta) : null;
          if (z0 === null || !fin(z0)) continue;   // 計画高が分からなければ描かない (標高と取り違えない)
          off = z0;
        }
        const name = f.getAttribute('name') || (f.localName === 'CrossSectSurf' ? '現況地盤' : '計画');
        const base = { name, side: f.getAttribute('side') || '', design: f.localName === 'DesignCrossSectSurf' };
        const pts: P2[] = [];
        for (const p of kids(f, 'CrossSectPnt')) {
          const a = nums(p.textContent);
          if (a.length >= 2 && crd(a[0]) && crd(a[1])) pts.push([a[0], a[1] + off]);
        }
        if (pts.length) surfs.push({ ...base, pts });
        // 【追加 0.796】現況地形の点列 (CrossSectSurf の PntList2D: 中心からの離れと標高の組)。点列ごとに別の線にする。0.762 までは CrossSectPnt
        // だけを読み、現況地盤が横断図から消えた (0.720 のレビューの LandXML の横断の地形線。J-LandXML Ver.1.7 の 4-3-43)
        else for (const l of kids(f, 'PntList2D')) {
          const a = nums(l.textContent), lp: P2[] = [];
          for (let i = 0; i + 1 < a.length; i += 2) if (crd(a[i]) && crd(a[i + 1])) lp.push([a[i], a[i + 1] + off]);
          if (lp.length) surfs.push({ ...base, pts: lp });
        }
      }
      out.push({ sta, name: s.getAttribute('name') || '', surfs });
    }
    return out;
  },
  // 平面線形に CoordGeom が無く、交点 (AlignPIs の PI) だけで書かれた線形 (LandXML 1.1 の SDMS など) は、交点を結んだ折れ線にする
  piPlan(al: Element): P2[] {
    const out: P2[] = [];
    for (const api of all(al, 'AlignPI')) {
      const p = pEN(kid(api, 'PI'));
      if (p) out.push(p);
    }
    return out;
  },
  // LandXML から描くもの (線形の平面・縦断・横断、地形の TIN、構造物、点) を集める
  model(doc: Document, extra?: Box | null): Model {
    const notes: string[] = [];
    const aligns: Align[] = [];
    for (const al of all(doc, 'Alignment')) {
      const cg = kid(al, 'CoordGeom');
      let plan = cg ? Read.coordGeom(cg) : [];
      if (plan.length < 2) {
        const pi = Read.piPlan(al);
        if (pi.length >= 2) { plan = pi; notes.push('線形「' + (al.getAttribute('name') || '').trim() + '」は曲線の座標が無いので、交点 (PI) を結んだ折れ線で描いています'); }
      }
      const cum: number[] = [0];
      for (let i = 1; i < plan.length; i++) cum.push(cum[i - 1] + Math.hypot(plan[i][0] - plan[i - 1][0], plan[i][1] - plan[i - 1][1]));
      let total = cum.length ? cum[cum.length - 1] : 0;
      const len = Number(al.getAttribute('length'));
      if (fin(len) && len > 0 && total > 0 && Math.abs(len - total) / len < 0.2) {   // 円弧を折れ線にした分の足りなさを合わせる
        const k = len / total;
        for (let i = 0; i < cum.length; i++) cum[i] *= k;
        total = len;
      }
      const profs: Prof[] = [];
      for (const p of kids(al, 'Profile')) profs.push(...Read.profile(p));
      const csEl = kid(al, 'CrossSects');
      // 【追加 0.796】計画縦断の高さ (横断の fhOffset に使う。測点の間は直線で補う)
      const dp = profs.find(q => !q.ground && q.pts.length >= 1);
      const zAt = dp ? (sta: number) => {
        const q = dp.pts;
        if (sta < q[0][0] || sta > q[q.length - 1][0]) return null;
        for (let i = 1; i < q.length; i++) if (sta <= q[i][0]) { const t = (sta - q[i - 1][0]) / ((q[i][0] - q[i - 1][0]) || 1); return q[i - 1][1] + (q[i][1] - q[i - 1][1]) * t; }
        return q[q.length - 1][1];
      } : null;
      const eqs = readStaEquations(al);   // 【追加 0.3392】
      if (eqs.length) notes.push('線形「' + (al.getAttribute('name') || '').trim() + '」は測点の付け替え (StaEquation) が ' + eqs.length + ' か所あります。目盛り・縦断・横断の測点は付け替えた後の値で出します');
      aligns.push({ name: al.getAttribute('name') || '線形', staStart: Number(al.getAttribute('staStart')) || 0, plan, cum, total, profs, sects: csEl ? Read.sections(csEl, zAt) : [], eqs });
    }
    const cg: Cg[] = [];
    // 【追加 0.796】座標を書かずに pntRef で別の点を指す CgPoint は、指された点 (name) の座標を使う。0.762 までは読み落とした
    // (仕様照合の LandXML の pntRef。LandXML 1.2 の PointType)
    const byName = new Map<string, number[]>();
    for (const g of all(doc, 'CgPoint')) { const nm = g.getAttribute('name'); const v = nums(g.textContent); if (nm && v.length >= 2) byName.set(nm, v); }
    // 【追加 0.796】長さの単位がフィートなら知らせる (数はファイルのまま)。0.762 までは知らせずに m として出した (仕様照合の LandXML のフィート)
    const units = all(doc, 'Imperial').concat(all(doc, 'Metric'));
    if (units.some(u => /foot|feet/i.test(u.getAttribute('linearUnit') || '')) || all(doc, 'Imperial').length) notes.push('この LandXML の長さの単位はフィートです。図と数はファイルの値のまま (フィート) で、「m」と書いてある所もフィートです');
    for (const g of all(doc, 'CgPoint')) {
      const ref = g.getAttribute('pntRef');
      const a = (ref && !(g.textContent || '').trim() && byName.get(ref)) || nums(g.textContent);
      if (a.length >= 2 && crd(a[0]) && crd(a[1])) cg.push({ name: g.getAttribute('name') || '', code: g.getAttribute('code') || '', p: [a[1], a[0]], z: a.length > 2 && crd(a[2]) ? a[2] : null });
    }
    // 面 (TIN): 点の数が多すぎるものは、SVG の辺だけを描かない (WebGL の面は描く)
    const surfPts: { id: string; p: P2; z: number }[][] = [];
    const faces: string[][][] = [];
    let tinPts = 0, tinFaces = 0;
    for (const sf of all(doc, 'Surface')) {
      const def = kid(sf, 'Definition');
      if (!def) continue;
      const ps: { id: string; p: P2; z: number }[] = [];
      const pn = kid(def, 'Pnts');
      for (const p of pn ? kids(pn, 'P') : []) {
        const a = nums(p.textContent);
        // 【変更 0.5591】高さの無い点は NaN (下で最低の高さにする。大きなファイルの流し読み Large.toGl と同じ)。0.5581 までは高さ 0 m にしたので、
        //   標高 100 m の面に高さの無い点が 1 つあると、3D でそこだけ 0 m まで落ちた尖りができ、高さの色も全部が同じ色になった (誤り・安定のレビュー 13 巡目の 8 回目 S1)
        if (a.length >= 2 && crd(a[0]) && crd(a[1])) ps.push({ id: p.getAttribute('id') || String(ps.length + 1), p: [a[1], a[0]], z: a.length > 2 && crd(a[2]) ? a[2] : NaN });
      }
      const fs: string[][] = [];
      const fc = kid(def, 'Faces');
      for (const f of fc ? kids(fc, 'F') : []) {
        if (f.getAttribute('i') === '1') continue;   // 見えない三角形
        const a = (f.textContent || '').trim().split(/\s+/);
        if (a.length >= 3) fs.push(a.slice(0, 3));
      }
      tinPts += ps.length; tinFaces += fs.length;
      surfPts.push(ps); faces.push(fs);
    }
    const TIN_MAX = LANDXML_TIN_EDGE_POINTS;
    // 【変更 0.506】点が多いときは辺の線だけを省く。0.503 までは面そのものを描かず、20 MB より小さい文書 (流し読みに回らない) で 30 万点を超えると面が消えた
    const drawTin = tinPts > 0 && tinPts <= TIN_MAX, hasTin = tinPts > 0;
    if (tinPts > TIN_MAX) notes.push('面の点が多い (' + tinPts.toLocaleString('ja-JP') + ' 点) ので、面の三角形の辺は描いていません');
    // 範囲と原点 (大きな座標でも描きがずれないよう、原点を引いて描く)
    let box: Box | null = null;
    for (const a of aligns) for (const p of a.plan) box = grow(box, p[0], p[1]);
    for (const g of cg) box = grow(box, g.p[0], g.p[1]);
    if (hasTin) for (const ps of surfPts) for (const q of ps) box = grow(box, q.p[0], q.p[1]);
    if (extra) { box = grow(box, extra.x0, extra.y0); box = grow(box, extra.x1, extra.y1); }
    const org: P2 = box ? [box.x0, box.y0] : [0, 0];
    let tin = '';
    if (drawTin) {
      const seen = new Set<string>();
      const parts: string[] = [];
      surfPts.forEach((ps, si) => {
        const idx = new Map<string, P2>();
        for (const q of ps) idx.set(q.id, q.p);
        for (const f of faces[si]) {
          for (let e = 0; e < 3; e++) {
            const a = f[e], b = f[(e + 1) % 3];
            const key = si + ':' + (a < b ? a + '/' + b : b + '/' + a);
            if (seen.has(key)) continue;
            seen.add(key);
            const pa = idx.get(a), pb = idx.get(b);
            if (!pa || !pb) continue;
            // 【変更 0.796】小数 4 桁 (0.1 mm) にする。0.762 までは 2 桁 (1 cm) で、4 mm の辺が潰れた (0.680 のレビューの LandXML の面の精度)
            parts.push('M' + (pa[0] - org[0]).toFixed(4) + ' ' + (-(pa[1] - org[1])).toFixed(4) + 'L' + (pb[0] - org[0]).toFixed(4) + ' ' + (-(pb[1] - org[1])).toFixed(4));
            if (parts.length >= LANDXML_TIN_EDGES) break;
          }
          if (parts.length >= LANDXML_TIN_EDGES) break;
        }
      });
      if (parts.length >= LANDXML_TIN_EDGES) notes.push('三角形が多いので、辺は先頭の 12 万本だけ描いています');
      tin = parts.join('');
    }
    // 小さな面は、ここで WebGL 用の頂点・三角形にもする (大きな面は流し読みで作る)。高さは最低を 0 にする
    const gl: GlTin[] = [];
    let zBase = 0, glZ: [number, number] = [0, 1];
    if (hasTin) {
      let zmin = Infinity, zmax = -Infinity;
      for (const ps of surfPts) for (const q of ps) { if (q.z < zmin) zmin = q.z; if (q.z > zmax) zmax = q.z; }   // NaN は比べて外れる
      if (!Number.isFinite(zmin)) { zmin = 0; zmax = 0; }   // 高さの無い面 (2 次元の TIN)
      zBase = zmin;
      glZ = [0, Math.max(zmax - zmin, 1e-6)];
      surfPts.forEach((ps, si) => {
        if (ps.length < 3 || !faces[si].length) return;
        const index = new Map<string, number>();
        const pos = new Float32Array(ps.length * 3);
        ps.forEach((q, i) => { index.set(q.id, i); pos[i * 3] = q.p[0] - org[0]; pos[i * 3 + 1] = -(q.p[1] - org[1]); pos[i * 3 + 2] = q.z === q.z ? q.z - zmin : 0; });
        const idx: number[] = [];
        for (const f of faces[si]) {
          const a = index.get(f[0]), b = index.get(f[1]), c = index.get(f[2]);
          if (a !== undefined && b !== undefined && c !== undefined) idx.push(a, b, c);
        }
        if (idx.length) gl.push({ pos, idx: Uint32Array.from(idx), zmin: 0, zmax: glZ[1], nPts: ps.length, nTri: idx.length / 3 });
      });
    } else {          // 面が無いときの高さの基準は、座標点と縦断の計画の最低
      // 【修正 0.506】Math.min(...配列) は要素が十数万を超えると呼び出しの上限を超えて止まる
      let lo = Infinity;
      for (const c of cg) if (c.z !== null && c.z < lo) lo = c.z;
      for (const a of aligns) for (const pf of a.profs) if (!pf.ground) for (const q of pf.pts) if (q[1] < lo) lo = q[1];
      if (Number.isFinite(lo)) zBase = lo;
    }
    const cse = all(doc, 'CoordinateSystem')[0];
    const cs = PlaneCoords.info({
      name: cse ? cse.getAttribute('name') : null, desc: cse ? cse.getAttribute('desc') : null, horizontalDatum: cse ? cse.getAttribute('horizontalDatum') : null,
      horizontalCoordinateSystemName: cse ? cse.getAttribute('horizontalCoordinateSystemName') : null, epsgCode: cse ? cse.getAttribute('epsgCode') : null
    });
    return { aligns, cg, tin, tinFaces, tinPts, org, planBox: box, notes, gl, glZ, sum: null, cs, zBase };
  }
};

// ---- 画面 (拡大縮小・移動) ----
class Stage {
  svg: SVGSVGElement;
  root: SVGGElement;
  axes: SVGGElement;
  cx = 0; cy = 0; k = 1;
  W = 800; H = 500;
  scaled: ((k: number) => void)[] = [];
  axesFn: ((st: Stage) => void) | null = null;
  readout: ((wx: number, wy: number) => string) | null = null;
  onApply: (() => void) | null = null;
  info: HTMLElement;
  ro: ResizeObserver;
  down = new Map<number, [number, number]>();
  lastPinch = 0;
  moved = false;
  // LandXML の平面図を SVG で出す (動かす・拡大縮小・押した所の情報)
  constructor(host: HTMLElement, info: HTMLElement) {
    this.info = info;
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('class', 'ld-svg');
    this.svg.setAttribute('role', 'img');
    this.root = el('g', {}, this.svg) as SVGGElement;
    this.axes = el('g', { class: 'ld-axes' }, this.svg) as SVGGElement;
    host.appendChild(this.svg);
    this.measure();
    this.ro = new ResizeObserver(() => { this.measure(); this.apply(); });
    this.ro.observe(host);
    const svg = this.svg;
    svg.addEventListener('wheel', ev => {
      ev.preventDefault();
      if (!ev.deltaY) return;   // 【追加 0.952】横だけの動き (トラックパッドの横の払い・チルトホイール・Windows の Shift + ホイール) では拡大縮小しない (いつも縮んだ)
      // 【変更 0.2221】表示の欄ごと回しているときは、回す前の向きの位置に直す (base/view-turn)
      const [px, py] = ViewTurn.local(svg, ev.clientX, ev.clientY);
      this.zoomAt(px, py, WheelZoomDir.isZoomIn(ev.deltaY) ? 1.2 : 1 / 1.2);   // 【変更 0.506】ホイールの向きの設定に従う
    }, { passive: false });
    svg.addEventListener('pointerdown', ev => {
      svg.setPointerCapture(ev.pointerId);
      this.down.set(ev.pointerId, [ev.clientX, ev.clientY]);
      this.moved = false;
      this.lastPinch = 0;
      svg.classList.add('ld-drag');
    });
    svg.addEventListener('pointermove', ev => {
      const prev = this.down.get(ev.pointerId);
      if (!prev) {
        const [wx, wy] = this.toWorld(...ViewTurn.local(svg, ev.clientX, ev.clientY));   // 【変更 0.2221】回した欄でも
        if (this.readout) this.info.textContent = this.readout(wx, wy);
        return;
      }
      this.down.set(ev.pointerId, [ev.clientX, ev.clientY]);
      this.moved = true;
      if (this.down.size === 1) {
        const [dx, dy] = ViewTurn.vec(svg, ev.clientX - prev[0], ev.clientY - prev[1]);   // 【変更 0.2221】回した欄でも指の向きに動かす
        this.cx -= dx / this.k;
        this.cy -= dy / this.k;
        this.apply();
      } else if (this.down.size === 2) {   // 2 本指: 間の広がりで拡大縮小
        const [a, b] = Array.from(this.down.values());
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (this.lastPinch > 0 && d > 0) this.zoomAt(...ViewTurn.local(svg, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2), d / this.lastPinch);
        this.lastPinch = d;
      }
    });
    const up = (ev: PointerEvent) => {
      this.down.delete(ev.pointerId);
      this.lastPinch = 0;
      if (!this.down.size) svg.classList.remove('ld-drag');
    };
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
  }
  measure() {
    const [w, h] = ViewTurn.boxOf(this.svg);   // 【変更 0.2221】横に倒した欄では、外枠の幅と高さが入れ替わる
    if (w > 20 && h > 20) { this.W = w; this.H = h; }
  }
  toWorld(px: number, py: number): [number, number] {
    return [this.cx + (px - this.W / 2) / this.k, this.cy + (py - this.H / 2) / this.k];
  }
  // 範囲 b が入るように合わせる (縦横の比は変えない)
  fit(b: Box | null, pad = 36) {
    this.measure();
    if (!b) { this.cx = 0; this.cy = 0; this.k = 1; this.apply(); return; }
    const bw = Math.max(b.x1 - b.x0, 1e-6), bh = Math.max(b.y1 - b.y0, 1e-6);
    this.k = Math.min(K_MAX, Math.max(K_MIN, Math.min((this.W - pad * 2) / bw, (this.H - pad * 2) / bh)));
    this.cx = (b.x0 + b.x1) / 2;
    this.cy = (b.y0 + b.y1) / 2;
    this.apply();
  }
  zoomAt(px: number, py: number, f: number) {
    const [wx, wy] = this.toWorld(px, py);
    this.k = Math.min(K_MAX, Math.max(K_MIN, this.k * f));
    this.cx = wx - (px - this.W / 2) / this.k;
    this.cy = wy - (py - this.H / 2) / this.k;
    this.apply();
  }
  zoomBy(f: number) { this.zoomAt(this.W / 2, this.H / 2, f); }
  apply() {
    const w = this.W / this.k, h = this.H / this.k;
    this.svg.setAttribute('viewBox', [this.cx - w / 2, this.cy - h / 2, w, h].join(' '));
    this.svg.style.setProperty('--ld-px', String(1 / this.k));   // 1 画素の長さ (世界の単位)。文字の縁取り (.ld-lab) の太さに使う
    for (const f of this.scaled) f(this.k);
    if (this.axesFn) { this.axes.textContent = ''; this.axesFn(this); }
    if (this.onApply) this.onApply();
  }
  // 見えている範囲 (世界の座標)
  view(): Box { const w = this.W / this.k / 2, h = this.H / this.k / 2; return { x0: this.cx - w, x1: this.cx + w, y0: this.cy - h, y1: this.cy + h }; }
  dispose() {
    this.ro.disconnect();
    this.svg.remove();
  }
}

// ---- 大きなファイル (面の点・三角形が数百万): 流し読みして、WebGL で陰影つきの高さの図にする ----
// 【追加 0.482】DOMParser は数百 MB の XML を読めないので、ファイルを少しずつ読み、Pnts・Faces の中身だけを数に直して取り出す。
// 残り (単位・座標系・線形・縦断・横断・座標点など) は小さいので、これまでどおり DOMParser で読む。
class Chunks<T extends Float64Array | Uint32Array> {
  private list: T[] = [];
  private cur: T;
  private at = 0;
  n = 0;
  private make: (n: number) => T;
  private size: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(make: (n: number) => T, size: number) { this.make = make; this.size = size; this.cur = make(size); this.list.push(this.cur); }
  push(v: number) {
    if (this.at === this.size) { this.cur = this.make(this.size); this.list.push(this.cur); this.at = 0; }
    this.cur[this.at++] = v;
    this.n++;
  }
  get(i: number): number { return this.list[Math.floor(i / this.size)][i % this.size]; }
}
interface RawTin { pts: Chunks<Float64Array>; faces: Chunks<Uint32Array>; ids: Map<string, number> | null; n: number; skipped: number; name?: string; nF?: number }   // 【追加 0.8621】nF = F の要素の数 (見えない三角形も。縮小画像が三角形を描くかの判定)

// 【追加 0.897】点・面の数を、trim().split(/\s+/) の配列を作らずに切り出す (309 MB の LandXML で、split と配列が時間の 4 分の 1 ほど)。
// 区切りは正規表現の \s と同じ文字。切り出した語の始めと終わりを tok に入れ、語の数を返す (max 個まで)
// ほとんどの文字は 33〜159 なので、そこを先に「空白でない」と決める
const isWs = (c: number) => c > 32 && c < 0xa0 ? false : c === 32 || (c >= 9 && c <= 13) || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) ||
  c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
const tok = new Int32Array(6);
function words(s: string, max: number, from = 0, len = s.length) {
  let n = 0, i = from;
  while (n < max) {
    while (i < len && isWs(s.charCodeAt(i))) i++;
    if (i >= len) break;
    const st = i;
    while (i < len && !isWs(s.charCodeAt(i))) i++;
    tok[n * 2] = st; tok[n * 2 + 1] = i; n++;
  }
  return n;
}
// 【追加 0.897】<P …>…</P> (<F>) を、正規表現 /<(?:[\w.-]+:)?P\b([^>]*)>([^<]*)<\/(?:[\w.-]+:)?P>/g と同じ規則で探す。
// 正規表現で要素を探してから語を切り出すと、同じ文字を 2 回見るので、手で 1 回にした。当たったら elm に
// 属性の始め・終わり、本文の始め・終わりを入れて、次に探す位置を返す。無ければ -1
const elm = new Int32Array(4);
const isWordC = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
/** at から [\w.-]+: と見なせる接頭辞の長さ (無ければ 0) */
function prefixLen(s: string, at: number) {
  let i = at;
  for (;;) { const c = s.charCodeAt(i); if (isWordC(c) || c === 46 || c === 45) i++; else break; }
  return i > at && s.charCodeAt(i) === 58 ? i + 1 - at : 0;
}
/** at の「<」から、名前 name (1 文字) の開きタグ + 本文 + 閉じタグとして読めるか。読めれば終わりの次の位置 */
function elemAt(s: string, at: number, name: number) {
  const len = s.length;
  // 接頭辞つきで読めなければ、接頭辞なしでも試す (正規表現の (?:…)? の後戻りと同じ)
  for (const pre of [prefixLen(s, at + 1), 0]) {
    let i = at + 1 + pre;
    if (s.charCodeAt(i) !== name) continue;
    i++;
    if (i < len && isWordC(s.charCodeAt(i))) continue;   // \b
    const gt = s.indexOf('>', i);
    if (gt < 0) return -1;
    const lt = s.indexOf('<', gt + 1);
    if (lt < 0) return -1;
    if (s.charCodeAt(lt + 1) !== 47) continue;   // </
    let j = lt + 2;
    j += prefixLen(s, j);
    if (s.charCodeAt(j) !== name || s.charCodeAt(j + 1) !== 62) {
      // 閉じタグの接頭辞の後戻り: 接頭辞なしで P> と読めるか
      if (!(s.charCodeAt(lt + 2) === name && s.charCodeAt(lt + 3) === 62)) continue;
      j = lt + 2;
    }
    elm[0] = i; elm[1] = gt; elm[2] = gt + 1; elm[3] = lt;
    return j + 2;
  }
  return -2;   // ここでは当たらない (次の「<」から探す)
}
function nextElem(s: string, from: number, name: number) {
  for (let at = s.indexOf('<', from); at >= 0; at = s.indexOf('<', at + 1)) {
    const r = elemAt(s, at, name);
    if (r >= 0) return r;
    if (r === -1) return -1;
  }
  return -1;
}
/** parseInt(語, 10) と同じ値。15 桁を超えるものは丸めを同じにするため parseInt に任せる */
function wordInt(s: string, st: number, en: number) {
  let i = st, neg = false;
  const c0 = s.charCodeAt(i);
  if (c0 === 45 || c0 === 43) { neg = c0 === 45; i++; }
  const d0 = i;
  let v = 0;
  for (; i < en; i++) { const d = s.charCodeAt(i) - 48; if (d < 0 || d > 9) break; v = v * 10 + d; }
  if (i === d0) return NaN;
  if (i - d0 > 15) return parseInt(s.slice(st, en), 10);
  return neg ? -v : v;
}

const Large = {
  async scan(file: File, alive: () => boolean, progress: (frac: number, info: string) => void): Promise<{ rest: string; tins: RawTin[]; box: Box | null; zmin: number; zmax: number } | { over: string } | null> {
    // 【変更 0.571】流し読みと進み具合は共通の土台で。8 MB ごとに必ず譲るので、譲る間隔は 0
    const ctx = readerContext(alive, progress, 0);
    let dec = new TextDecoder('utf-8');
    let first = true;
    let buf = '', rest = '';
    let mode: 'out' | 'pnts' | 'faces' = 'out';
    let cur: RawTin | null = null;
    const tins: RawTin[] = [];
    let box: Box | null = null, zmin = Infinity, zmax = -Infinity;
    // 【変更 0.796】P・F の名前空間の接頭辞 (q:P など) も受ける。0.762 までは接頭辞のある要素を読まなかった (0.680 のレビューの LandXML の大きいファイルの名前空間)
    // 【変更 0.897】探すのは nextElem (0.896 までの正規表現 /<(?:[\w.-]+:)?P\b([^>]*)>([^<]*)<\/(?:[\w.-]+:)?P>/g と同じ規則)
    // 【追加 0.796】属性の値の文字参照 (&#49; など) を戻す。0.762 までは戻さず、id="&#49;" の点を面から引けなかった (0.680 のレビューの文字参照)
    const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    // 【修正 0.952】Unicode の範囲の外の番号 (&#99999999; など) は、そのままの文字にする (RangeError で面の全部が読めなかった。DWF の 0.602 と同じ)
    const cp = (n: number, raw: string) => n >= 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : raw;
    // XML の文字参照 (&#…;・&#x…;) と決まった名前の参照 (&amp; など) を文字に戻す
    const unent = (v: string) => !v.includes('&') ? v : v.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e: string) =>
      e[0] === '#' ? cp(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10), m) : ENT[e]);
    // 【追加 0.796】注釈 (<!-- -->) の中の点・面は読まない。0.762 までは注釈の中の <P> も点として読んだ (0.680 のレビューの XML の注釈)
    const noComment = (part: string) => !part.includes('<!--') ? part : part.replace(/<!--[\s\S]*?-->/g, '');
    let closeTag = '';
    const mk = (): RawTin => ({ pts: new Chunks(n => new Float64Array(n), 1 << 21), faces: new Chunks(n => new Uint32Array(n), 1 << 21), ids: null, n: 0, skipped: 0 });
    const takePoints = (t: RawTin, part0: string) => {
      const s = noComment(part0);
      // 【変更 0.897】要素は nextElem で探し、語は配列にせず位置だけ取って parseFloat に渡す (値は正規表現と split のときと同じ)
      for (let at = nextElem(s, 0, 80); at >= 0; at = nextElem(s, at, 80)) {
        const attr0 = elm[0], attr1 = elm[1], k = words(s, 3, elm[2], elm[3]);
        const north = k > 0 ? parseFloat(s.slice(tok[0], tok[1])) : NaN;
        const east = k > 1 ? parseFloat(s.slice(tok[2], tok[3])) : NaN;
        const z = k > 2 ? parseFloat(s.slice(tok[4], tok[5])) : NaN;
        if (!crd(north) || !crd(east)) continue;
        // 【変更 0.506】単一引用符の属性と、uuid="…" のように id で終わる別の属性を見分ける
        // 【変更 0.897】属性が無いときは番号の文字を作らない (id は必ず t.n + 1 なので、表を作るかの判定も要らない)
        const im = attr1 > attr0 ? /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(s.slice(attr0, attr1)) : null;
        const id = im ? unent(im[1] ?? im[2]) : '';
        if (!t.ids && im && id !== String(t.n + 1)) {          // 番号が 1, 2, 3 … と並ばないときは、番号の表を作る
          t.ids = new Map();
          for (let i = 1; i <= t.n; i++) t.ids.set(String(i), i - 1);
        }
        if (t.ids) t.ids.set(im ? id : String(t.n + 1), t.n);
        t.pts.push(east); t.pts.push(north); t.pts.push(crd(z) ? z : NaN);   // 【変更 0.506】高さの無い点は NaN (toGl で最低の高さにする)
        t.n++;
        box = grow(box, east, north);
        if (crd(z)) { if (z < zmin) zmin = z; if (z > zmax) zmax = z; }
      }
    };
    const takeFaces = (t: RawTin, part0: string) => {
      const s = noComment(part0);
      // 【変更 0.897】要素は nextElem で探し、語は配列にせず位置から読む (値は正規表現・split・parseInt のときと同じ)
      for (let at = nextElem(s, 0, 70); at >= 0; at = nextElem(s, at, 70)) {
        t.nF = (t.nF ?? 0) + 1;
        if (elm[1] > elm[0] && /\bi\s*=\s*["']1["']/.test(s.slice(elm[0], elm[1]))) continue;     // 見えない三角形
        if (words(s, 3, elm[2], elm[3]) < 3) continue;
        let i0: number, i1: number, i2: number;
        if (t.ids) { i0 = t.ids.get(unent(s.slice(tok[0], tok[1]))) ?? -1; i1 = t.ids.get(unent(s.slice(tok[2], tok[3]))) ?? -1; i2 = t.ids.get(unent(s.slice(tok[4], tok[5]))) ?? -1; }
        else { i0 = wordInt(s, tok[0], tok[1]) - 1; i1 = wordInt(s, tok[2], tok[3]) - 1; i2 = wordInt(s, tok[4], tok[5]) - 1; }
        if (!(i0 >= 0 && i0 < t.n && i1 >= 0 && i1 < t.n && i2 >= 0 && i2 < t.n)) { t.skipped++; continue; }
        t.faces.push(i0); t.faces.push(i1); t.faces.push(i2);
      }
    };
    // 【追加 0.857】面以外の部分 (rest) の長さの上限。0.802 までは上限が無く、面以外が大半のファイル (座標点が数百万点、横断が数万断面、
    // 接頭辞つきの Pnts で面として見つからないもの) では、ファイルとほぼ同じ長さの文字列をそのまま DOMParser に渡してタブが落ちた。
    // 約 5 億文字を超えると rest += が RangeError になり、英語の理由が出た (0.802 のレビューの B2)。超えたら読むのをやめて案内する
    let over = '';
    const addRest = (s: string) => {
      if (over) return;
      if (rest.length + s.length > LANDXML_LARGE_REST_CHARS) { over = '面 (Pnts・Faces) 以外の部分が大きすぎます (' + mbText(LANDXML_LARGE_REST_CHARS) + ' まで)。'; rest = ''; return; }
      rest += s;
    };
    // 溜めた文字 (buf) を読み進める。面 (Pnts・Faces) の外では次の面の始まりを探し、中では点・面を 1 つずつ読む
    const run = () => {
      for (;;) {
        if (mode === 'out') {
          const mm = /<((?:[\w.-]+:)?)(Pnts|Faces)[\s>/]/.exec(buf);
          if (!mm) { const keep = Math.min(buf.length, 16); addRest(buf.slice(0, buf.length - keep)); buf = buf.slice(buf.length - keep); return; }
          const gt = buf.indexOf('>', mm.index);
          if (gt < 0) { addRest(buf.slice(0, mm.index)); buf = buf.slice(mm.index); return; }
          addRest(buf.slice(0, mm.index));
          const selfClose = buf[gt - 1] === '/';
          addRest('<' + mm[1] + mm[2] + '/>');
          buf = buf.slice(gt + 1);
          if (selfClose) continue;
          closeTag = '</' + mm[1] + mm[2] + '>';
          if (mm[2] === 'Pnts') {
            cur = mk(); tins.push(cur); mode = 'pnts';
            // 【追加 0.1074】面の名前 (直前の <Surface name="…">)。点群と比べる面を選ぶときに出す
            const sm = /<(?:[\w.-]+:)?Surface\b[^>]*?\bname\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>(?![\s\S]*<(?:[\w.-]+:)?Surface\b)/.exec(rest.slice(-8192));
            if (sm) cur.name = unent(sm[1] ?? sm[2]);
          } else { mode = 'faces'; }
        } else {
          const close = closeTag;
          const end = buf.indexOf(close);
          // 最後の閉じたタグ (</P>・</q:P> など) の後まで
          // 【変更 0.897】片の頭から全部を探さず、後ろから「</」を探して最初に当たったものを使う。閉じタグの中に「<」は無いので、
          // 当たる所は重ならず、いちばん後ろの当たりは頭から探したときの最後の当たりと同じ
          const reEnd = mode === 'pnts' ? /<\/(?:[\w.-]+:)?P>/y : /<\/(?:[\w.-]+:)?F>/y;
          let lastEnd = 0;
          if (end < 0) {
            for (let i = buf.lastIndexOf('</'); i >= 0; i = i > 0 ? buf.lastIndexOf('</', i - 1) : -1) {
              reEnd.lastIndex = i;
              const me = reEnd.exec(buf);
              if (me) { lastEnd = i + me[0].length; break; }
            }
          }
          let upto = end >= 0 ? end : lastEnd;
          // 【追加 0.796】閉じていない注釈の途中では切らない (次の片で続きと一緒に読む)
          const oc = buf.lastIndexOf('<!--', upto);
          if (oc >= 0) { const ce = buf.indexOf('-->', oc); if (ce < 0 || ce + 3 > upto) upto = Math.min(upto, oc); }
          if (cur && upto > 0) { const part = buf.slice(0, upto); if (mode === 'pnts') takePoints(cur, part); else takeFaces(cur, part); }
          if (end >= 0) { buf = buf.slice(end + close.length); mode = 'out'; continue; }
          buf = buf.slice(upto);
          // 【追加 0.857】</P> (</F>) も閉じタグも来ないまま 16 MB たまったら、面として読むのをやめる。0.802 までは残り全体をためながら、
          // 断片が届くたびに先頭から探し直した (読む量の 2 乗。256 MiB で 46 秒。0.802 のレビューの B3)
          if (upto === 0 && buf.length > LANDXML_LARGE_PENDING_CHARS) over = '面 (Pnts・Faces) の中に、点・三角形の区切りが見つかりません。';
          return;
        }
      }
    };
    let read = 0, lastYield = 0;
    const whole = await streamBytes(file, async value => {
      if (first) {          // 先頭の宣言の文字コード (Shift_JIS など) に合わせる
        first = false;
        // 【変更 0.1321】BOM と宣言の読みを common/text-encoding (xmlHeadEncoding) に。0.1301 までは先頭 300 バイトの encoding="…" を
        // そのまま TextDecoder に渡し、.NET の書いた encoding="utf-16" の UTF-8 を UTF-16 で読んで面が 1 つも取れず、cp932・EUC_JP の宣言は
        // UTF-8 のままで日本語の名前が化けた (小さな LandXML は文字の画面の読みで化けない。18 回目のレビューの R1)
        const e = xmlHeadEncoding(value);
        if (e) dec = new TextDecoder(e);
      }
      read += value.length;
      buf += dec.decode(value, { stream: true });
      run();
      if (over) return false;   // 【追加 0.857】
      if (read - lastYield > 8 * 1024 * 1024) {      // 8 MB ごとに画面へ制御を返し、進み具合を出す
        lastYield = read;
        if (!ctx.alive()) return false;
        const np = tins.reduce((s, t) => s + t.n, 0), nf = tins.reduce((s, t) => s + t.faces.n / 3, 0);
        ctx.progress(read / file.size, '点 ' + np.toLocaleString('ja-JP') + ' ・ 三角形 ' + Math.floor(nf).toLocaleString('ja-JP'));
        await ctx.yield();
      }
    });
    if (over) return { over };   // 【追加 0.857】
    if (!whole) return null;
    buf += dec.decode();
    run();
    addRest(buf);
    if (over) return { over };
    // 【修正 0.506】高さの無い面 (2 次元の TIN) では zmin が Infinity のままで、頂点の高さも色も無限大になり何も描けなかった
    if (!Number.isFinite(zmin)) { zmin = 0; zmax = 0; }
    return { rest, tins, box, zmin, zmax };
  },
  // 原点 org を引いた Float32 の頂点 (東, -北, 高さ-最低) と三角形の番号にする
  toGl(t: RawTin, org: P2, zmin: number): GlTin | null {
    if (t.n < 3 || t.faces.n < 3) return null;
    const pos = new Float32Array(t.n * 3);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < t.n; i++) {
      const raw = t.pts.get(i * 3 + 2), z = raw === raw ? raw - zmin : 0;
      pos[i * 3] = t.pts.get(i * 3) - org[0];
      pos[i * 3 + 1] = -(t.pts.get(i * 3 + 1) - org[1]);
      pos[i * 3 + 2] = z;
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    }
    const idx = new Uint32Array(t.faces.n);
    for (let i = 0; i < idx.length; i++) idx[i] = t.faces.get(i);
    return { pos, idx, zmin: lo, zmax: hi, nPts: t.n, nTri: idx.length / 3 };
  }
};

/** 【追加 0.1074】LandXML の面 (TIN)。点は (東, 北, 高さ) の 3 つ組 (高さの無い点は NaN)、三角形は点の番号の 3 つ組 */
export interface LandXmlSurface { name: string; pts: Float64Array; n: number; tri: Uint32Array }
/**
 * 【追加 0.1074】LandXML のファイルから面 (TIN) を全部読む (点群と比べるため。図の表示と同じ流し読み)。
 * 面が無ければ空の配列。大きすぎて読めないときは FormatError ではなく Error を投げる (理由の文つき)
 */
export async function readLandXmlSurfaces(file: File, alive: () => boolean = () => true, progress: (frac: number, info: string) => void = () => {}): Promise<LandXmlSurface[] | null> {
  const r = await Large.scan(file, alive, progress);
  if (!r) return null;
  if ('over' in r) throw new Error(r.over);
  const out: LandXmlSurface[] = [];
  r.tins.forEach((t, k) => {
    if (t.n < 3 || t.faces.n < 3) return;
    const pts = new Float64Array(t.n * 3);
    for (let i = 0; i < pts.length; i++) pts[i] = t.pts.get(i);
    const tri = new Uint32Array(t.faces.n);
    for (let i = 0; i < tri.length; i++) tri[i] = t.faces.get(i);
    out.push({ name: t.name || '面 ' + (k + 1), pts, n: t.n, tri });
  });
  return out;
}

const PALETTE = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#d6336c', '#0c8599', '#f08c00', '#5c7cfa'];

// ---- 【追加 0.681】一覧の縮小画像 (Canvas 2D。作者の依頼) ----
// 文字の縮小画像の代わりに、平面の形を描く。北が上・東が右 (LandXML の座標は「北 東」の順なので入れ替える)。
//   ・線形: CoordGeom の Line・Curve・Spiral・IrregularLine を Read.coordGeom で折れ線にしたもの (図の表示と同じ略し方)。
//   ・横断: 測点ごとに、線形に直交する短い線 (横断面の左右の幅) を薄く。
//   ・面 (TIN): 三角形を薄く塗る。三角形が多い面は点だけを間引いて描く。
//   ・座標点 (CgPoint): 小さな点。線形の始点 (BP) に丸。右上に北の矢印。
// 描けるものが 1 つも無いときは false を返す (呼ぶ側が文字の縮小画像に戻す)。
interface ThumbAlign { pts: P2[]; cum: number[]; sects: { d: number; lo: number; hi: number }[] }
const Thumb = {
  // 縮小画像に描く線形と横断の位置を集める
  collect(doc: Document, tins?: RawTin[]) {
    const aligns: ThumbAlign[] = [];
    for (const al of all(doc, 'Alignment')) {
      const cg = kid(al, 'CoordGeom');
      let pts = cg ? Read.coordGeom(cg) : [];
      if (pts.length < 2) pts = Read.piPlan(al);   // 交点だけの線形は、交点を結んだ折れ線
      if (pts.length < 2) continue;
      const cum: number[] = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const staStart = Number(al.getAttribute('staStart')) || 0;
      const sects: ThumbAlign['sects'] = [];
      const csEl = kid(al, 'CrossSects');
      // 横断の幅: CrossSectPnt に加えて、PntList2D (現況地盤を点の並びで書く J-LandXML がある) も見る
      if (csEl) for (const s of kids(csEl, 'CrossSect')) {
        const sta = Number(s.getAttribute('sta'));
        if (!fin(sta)) continue;
        let lo = Infinity, hi = -Infinity;
        const add = (x: number) => { if (fin(x)) { if (x < lo) lo = x; if (x > hi) hi = x; } };
        for (const f of Array.from(s.children)) {
          if (f.localName !== 'CrossSectSurf' && f.localName !== 'DesignCrossSectSurf') continue;
          for (const q of kids(f, 'CrossSectPnt')) add(nums(q.textContent)[0]);
          for (const l of kids(f, 'PntList2D')) { const a = nums(l.textContent); for (let i = 0; i + 1 < a.length; i += 2) add(a[i]); }
        }
        if (hi > lo) sects.push({ d: sta - staStart, lo, hi });
      }
      aligns.push({ pts, cum, sects });
    }
    const cg: P2[] = [];
    for (const g of all(doc, 'CgPoint')) {
      const a = nums(g.textContent);
      if (a.length >= 2 && crd(a[0]) && crd(a[1])) cg.push([a[1], a[0]]);
      if (cg.length >= LANDXML_THUMB_POINTS) break;
    }
    // 面: 点 (id → [東, 北]) と三角形。三角形が多い面は点だけ (間引く)
    const tris: P2[][] = [], dots: P2[] = [];
    let faceBudget = LANDXML_THUMB_FACES;
    // 【追加 0.8621】流し読み (Large.scan) で読んだ面。点は (東, 北, 高さ) の並び、三角形は点の番号。下の DOM から読むときと同じ規則で描く
    if (tins) for (const t of tins) {
      const pt = (i: number): P2 => [t.pts.get(i * 3), t.pts.get(i * 3 + 1)];
      const nF = t.nF ?? 0;
      if (nF && nF <= faceBudget) {
        faceBudget -= nF;
        for (let i = 0; i + 2 < t.faces.n; i += 3) tris.push([pt(t.faces.get(i)), pt(t.faces.get(i + 1)), pt(t.faces.get(i + 2))]);
      } else {
        const step = Math.max(1, Math.ceil(t.n / LANDXML_THUMB_POINTS));
        for (let i = 0; i < t.n; i += step) dots.push(pt(i));
      }
    }
    else for (const sf of all(doc, 'Surface')) {
      const def = kid(sf, 'Definition');
      const pn = def ? kid(def, 'Pnts') : null;
      if (!def || !pn) continue;
      const idx = new Map<string, P2>();
      for (const p of kids(pn, 'P')) {
        const a = nums(p.textContent);
        if (a.length >= 2 && crd(a[0]) && crd(a[1])) idx.set(p.getAttribute('id') || String(idx.size + 1), [a[1], a[0]]);
      }
      const fc = kid(def, 'Faces');
      const fs = fc ? kids(fc, 'F') : [];
      if (fs.length && fs.length <= faceBudget) {
        faceBudget -= fs.length;
        for (const f of fs) {
          if (f.getAttribute('i') === '1') continue;   // 見えない三角形
          const t = (f.textContent || '').trim().split(/\s+/);
          const a = idx.get(t[0]), b = idx.get(t[1]), c = idx.get(t[2]);
          if (a && b && c) tris.push([a, b, c]);
        }
      } else {
        const step = Math.max(1, Math.ceil(idx.size / LANDXML_THUMB_POINTS));
        let i = 0;
        for (const p of idx.values()) if (i++ % step === 0) dots.push(p);
      }
    }
    return { aligns, cg, tris, dots };
  },
  // 線形の上で、始点からの距離 d の位置と、法線 (横断の右向き)
  at(a: ThumbAlign, d: number): { p: P2; n: P2 } | null {
    const { pts, cum } = a;
    const total = cum[cum.length - 1];
    if (!(total > 0) || d < -1e-6 || d > total * 1.02 + 1e-6) return null;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const p0 = pts[i - 1], p1 = pts[i];
    const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
    const t = Math.min(1, Math.max(0, (d - cum[i - 1]) / L));
    return { p: [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t], n: [(p1[1] - p0[1]) / L, -(p1[0] - p0[0]) / L] };
  },
  // 縮小画像を描く (線形の線と横断の短い線、無ければ TIN の範囲)
  draw(doc: Document, canvas: HTMLCanvasElement, size: number, tins?: RawTin[]): boolean {
    const m = Thumb.collect(doc, tins);
    const secs: [P2, P2][] = [];
    for (const a of m.aligns) for (const s of a.sects) {
      const q = Thumb.at(a, s.d);
      if (q) secs.push([[q.p[0] + q.n[0] * s.lo, q.p[1] + q.n[1] * s.lo], [q.p[0] + q.n[0] * s.hi, q.p[1] + q.n[1] * s.hi]]);
    }
    let box: Box | null = null;
    for (const a of m.aligns) for (const p of a.pts) box = grow(box, p[0], p[1]);
    for (const s of secs) for (const p of s) box = grow(box, p[0], p[1]);
    for (const p of m.cg) box = grow(box, p[0], p[1]);
    for (const t of m.tris) for (const p of t) box = grow(box, p[0], p[1]);
    for (const p of m.dots) box = grow(box, p[0], p[1]);
    if (!box) return false;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    canvas.width = size;
    canvas.height = size;
    const pad = size * 0.08;
    const b = box;
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const ext = Math.max(w, h);
    const k = ext > 0 ? (size - pad * 2) / ext : 1;
    const ox = (size - w * k) / 2, oy = (size - h * k) / 2;
    const X = (p: P2) => ox + (p[0] - b.x0) * k, Y = (p: P2) => oy + (b.y1 - p[1]) * k;   // 東を右、北を上に
    const u = size / 120;   // 線の太さの単位 (一覧のタイルは画面の 2 倍ほどの画素で描くので、120 px を 1 とする)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (m.tris.length) {
      // 【変更 0.4441】三角形の輪は LoopPath で足す (ctx.closePath を何千回も呼ぶと Chrome では数の二乗で遅い。7,506 個で 0.16 秒 → 0.01 秒)
      ctx.beginPath();
      const tin = new LoopPath(ctx);
      for (const t of m.tris) { tin.moveTo(X(t[0]), Y(t[0])); tin.lineTo(X(t[1]), Y(t[1])); tin.lineTo(X(t[2]), Y(t[2])); tin.closePath(); }
      ctx.fillStyle = '#e6efe0';
      tin.fill(ctx);
      ctx.strokeStyle = 'rgba(110, 150, 100, 0.45)';
      ctx.lineWidth = 0.4 * u;
      tin.stroke(ctx);
    }
    if (m.dots.length) {
      ctx.fillStyle = 'rgba(90, 130, 80, 0.55)';
      const r = Math.max(0.6, 0.5 * u);
      for (const p of m.dots) ctx.fillRect(X(p) - r / 2, Y(p) - r / 2, r, r);
    }
    if (secs.length) {
      ctx.beginPath();
      for (const s of secs) { ctx.moveTo(X(s[0]), Y(s[0])); ctx.lineTo(X(s[1]), Y(s[1])); }
      ctx.strokeStyle = 'rgba(120, 130, 150, 0.55)';
      ctx.lineWidth = 0.5 * u;
      ctx.stroke();
    }
    m.aligns.forEach((a, i) => {
      const color = PALETTE[i % PALETTE.length];
      ctx.beginPath();
      a.pts.forEach((p, j) => { if (j) ctx.lineTo(X(p), Y(p)); else ctx.moveTo(X(p), Y(p)); });
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6 * u;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(X(a.pts[0]), Y(a.pts[0]), 1.8 * u, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    });
    if (m.cg.length) {
      // 線形の上の測点のこともあるので、白で縁取って線から浮かせる
      const r = m.cg.length > 2000 ? 0.6 * u : 1.4 * u;
      ctx.beginPath();
      for (const p of m.cg) { ctx.moveTo(X(p) + r, Y(p)); ctx.arc(X(p), Y(p), r, 0, Math.PI * 2); }
      ctx.fillStyle = '#d6336c';
      ctx.fill();
      if (m.cg.length <= 2000) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.5 * u; ctx.stroke(); }
    }
    // 北の矢印 (右上)
    const ax = size - pad * 0.9, ay = pad * 0.4, al = pad * 1.1;
    ctx.beginPath();
    ctx.moveTo(ax, ay); ctx.lineTo(ax - al * 0.28, ay + al); ctx.lineTo(ax, ay + al * 0.72); ctx.lineTo(ax + al * 0.28, ay + al); ctx.closePath();
    ctx.fillStyle = 'rgba(60, 70, 80, 0.6)';
    ctx.fill();
    return true;
  }
};

/**
 * 【追加 0.8801】XML の書き方の誤りがある LandXML は、ブラウザーが残した誤りの所までの木で図を描く (切れた・1 字壊れた LandXML)。
 * 誤りが無ければ ''、誤りの所までを使うなら知らせの文 (doc から誤りの印を取り除く)、根が LandXML でなければ null (描かない)。
 * 0.8791 までは 1 字壊れただけでも「図にできません」で、平面・縦断・横断を何も出せなかった
 */
export function lxSalvage(doc: Document): string | null {
  const pe = xmlParserError(doc);
  if (!pe) return '';
  const root = doc.documentElement;
  if (!root || !/^LandXML$/i.test(root.localName || '')) return null;
  const why = xmlErrorText(pe, 160);
  for (const e of Array.from(doc.getElementsByTagName('parsererror'))) if (e.namespaceURI === pe.namespaceURI) e.remove();
  if (!root.firstElementChild) return null;
  return 'XML の書き方に誤りがあるため、誤りの所までを図にしています (' + why + ')';
}
export const LandXmlDraw = {
  model: null as Model | null,
  stage: null as Stage | null,
  host: null as HTMLElement | null,
  tab: 'plan' as Tab,
  alignAt: 0,
  sectAt: 0,
  vex: 0,   // 縦断の縦の倍率 (0 は自動)
  vexS: 1,  // 横断の縦の倍率
  // 読み取った中身・流し読み (単体試験用)
  read(doc: Document) { return Read.model(doc); },
  scan: Large.scan,
  toGl: Large.toGl,
  // LandXML の文書か (木の「図」のボタンを出すかの判定に使う。先頭の一部だけで見る)
  isLandXml(head: string) { return /<LandXML[\s>]/i.test(head); },
  // 【追加 0.681】一覧の縮小画像を canvas に描く。描けるものが無い・XML として読めないときは false (canvas はそのまま)
  thumb(text: string, canvas: HTMLCanvasElement, size: number): boolean {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (xmlParserError(doc)) return false;
    return Thumb.draw(doc, canvas, size);
  },
  // 【追加 0.8621】一覧の縮小画像をファイルから描く。面の点・三角形 (Pnts・Faces) は図の大きなファイルと同じ流し読み (Large.scan) で数にし、
  //   DOM にするのはそれを除いた残りだけ。0.8611 までは文書全体を DOMParser に渡し、面の多い 6 MB の LandXML で一覧の作りに本体が
  //   0.5〜0.9 秒止まった (DOM にする所が大半。面を除いた残りは 1.5 MB で 30 ms ほど)。alive が false になったら false
  async thumbFile(file: File, canvas: HTMLCanvasElement, size: number, alive: () => boolean = () => true): Promise<boolean> {
    const r = await Large.scan(file, alive, () => {});
    if (!r || 'over' in r || !alive()) return false;
    let text = r.rest;
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (xmlParserError(doc)) return false;
    return Thumb.draw(doc, canvas, size, r.tins);
  },
  // 図の部品が描けるものがあるか (タブごと)
  avail(m: Model): Record<Tab, boolean> {
    const plan = m.aligns.some(a => a.plan.length > 1) || m.cg.length > 0 || m.tin !== '' || m.gl.length > 0;
    return {
      plan, d3: m.gl.length > 0, map: plan,
      prof: m.aligns.some(a => a.profs.length > 0),
      sect: m.aligns.some(a => a.sects.some(s => s.surfs.length))
    };
  },
  message: noticeBox,   // 【変更 0.1635】中身は base/prelude の noticeBox (地図・柱状図と同じ)
  // host (#view-md) に図を出す。返り値は帯に出す知らせ
  show(host: HTMLElement, text: string): string[] {
    LandXmlDraw.dispose();
    host.textContent = '';
    host.classList.add('md-map');
    LandXmlDraw.host = host;
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const cut = lxSalvage(doc);   // 【追加 0.8801】
    if (cut === null) {
      LandXmlDraw.message(host, '図にできません', 'XML として読み取れませんでした。「文字」で中身を確かめてください。');
      return [];
    }
    // 【修正 0.506】読み取りや図の組み立てが投げても、理由を出す (0.503 までは TextView まで例外が抜け、帯も図も出ないままになった)
    try {
      const notes = LandXmlDraw.finish(host, Read.model(doc));
      return cut ? [cut, ...notes] : notes;
    } catch (e) {
      LandXmlDraw.stopStage();
      host.textContent = '';
      LandXmlDraw.message(host, '図にできません', failReason(e) + '「文字」で中身を確かめてください。');
      return [];
    }
  },
  // 小さな文書も大きな文書も、読み取った後は同じ
  finish(host: HTMLElement, m: Model): string[] {
    LandXmlDraw.model = m;
    const av = LandXmlDraw.avail(m);
    if (!av.plan && !av.prof && !av.sect) {
      LandXmlDraw.message(host, '図に描けるものがありません', '平面線形・縦断・横断・座標点・面 (TIN) が見つかりませんでした。「整形」の木で中身を確かめてください。');
      return m.notes;
    }
    if (!av[LandXmlDraw.tab]) LandXmlDraw.tab = av.plan ? 'plan' : (av.prof ? 'prof' : 'sect');
    if (LandXmlDraw.alignAt >= m.aligns.length) LandXmlDraw.alignAt = 0;
    LandXmlDraw.build();
    return m.notes;
  },
  gen: 0,
  gl: null as TinGl | null,
  gl3: null as Gl3d | null,
  mapo: null as MapOverlay | null,
  vex3: 1.5,    // 3D の縦の倍率
  // 【追加 0.482】大きなファイル (面の点・三角形が数百万): 流し読みして、面は WebGL で描く
  // 【変更 0.506】onNotes: 読み終えてから分かった知らせ (描かなかった三角形の数など) を帯へ渡す。0.503 までは捨てていた
  async showLarge(host: HTMLElement, file: File, onNotes?: (notes: string[]) => void): Promise<void> {
    LandXmlDraw.dispose();
    const my = ++LandXmlDraw.gen;
    host.textContent = '';
    host.classList.add('md-map');
    LandXmlDraw.host = host;
    const box = document.createElement('div');
    box.className = 'gm-msg';
    const h = document.createElement('div');
    h.className = 'gm-msg-title';
    h.textContent = '大きな LandXML を読んでいます';
    const bar = document.createElement('progress');
    bar.max = 1; bar.value = 0;
    bar.style.width = '100%';
    const p = document.createElement('div');
    p.setAttribute('role', 'status');
    p.textContent = fmt(file.size / 1048576, 0) + ' MB。点と三角形を数えながら読みます。';
    box.append(h, bar, p);
    host.appendChild(box);
    // 読んでいる途中で別のファイルに移ったり、画面を閉じたりしていないか
    const alive = () => LandXmlDraw.gen === my && LandXmlDraw.host === host;
    try {
      const r = await Large.scan(file, alive, (frac, info) => { bar.value = frac; p.textContent = Math.round(frac * 100) + ' %  ' + info; });
      if (!r || !alive()) return;
      if ('over' in r) { host.textContent = ''; LandXmlDraw.message(host, '図にできません', r.over + ' 文字としては表示できます。'); return; }   // 【追加 0.857】
      const doc = new DOMParser().parseFromString(r.rest, 'application/xml');
      const cut = lxSalvage(doc);   // 【追加 0.8801】
      if (cut === null) { host.textContent = ''; LandXmlDraw.message(host, '図にできません', 'XML として読み取れませんでした。'); return; }
      const m = Read.model(doc, r.box);
      let lo = Infinity, hi = -Infinity;
      for (const t of r.tins) {
        const g = Large.toGl(t, m.org, r.zmin);
        if (!g) continue;
        m.gl.push(g);
        lo = Math.min(lo, g.zmin); hi = Math.max(hi, g.zmax);
        m.tinPts += g.nPts; m.tinFaces += g.nTri;
        if (t.skipped) m.notes.push('三角形のうち ' + t.skipped.toLocaleString('ja-JP') + ' 枚は、点の番号が見つからないので描いていません');
      }
      if (m.gl.length) { m.glZ = [lo, hi]; m.zBase = r.zmin; }
      const rows = LandXml.summary(doc) || [];
      if (m.tinPts) rows.push(['面の点と三角形', '点 ' + m.tinPts.toLocaleString('ja-JP') + ' ・ 三角形 ' + m.tinFaces.toLocaleString('ja-JP')]);
      rows.push(['ファイルの大きさ', fmt(file.size / 1048576, 1) + ' MB']);
      m.sum = rows;
      host.textContent = '';
      host.classList.add('md-map');
      const notes = LandXmlDraw.finish(host, m);
      if (cut) notes.unshift(cut);
      if (notes.length && onNotes) onNotes(notes);
    } catch (e) {
      if (!alive()) return;
      host.textContent = '';
      LandXmlDraw.message(host, '図にできません', failReason(e));
    }
  },
  stopStage() {
    if (LandXmlDraw.gl3) { LandXmlDraw.gl3.dispose(); LandXmlDraw.gl3 = null; }
    if (LandXmlDraw.mapo) { LandXmlDraw.mapo.dispose(); LandXmlDraw.mapo = null; }
    if (LandXmlDraw.gl) { LandXmlDraw.gl.dispose(); LandXmlDraw.gl = null; }
    if (LandXmlDraw.stage) { LandXmlDraw.stage.dispose(); LandXmlDraw.stage = null; }
  },
  // 帯と図を作り直す
  build() {
    const host = LandXmlDraw.host, m = LandXmlDraw.model;
    if (!host || !m) return;
    // 【追加 0.506】作り直しでボタンや欄が消えても、押していた部品へフォーカスを戻す (キーで続けて送れるように)
    const foEl = document.activeElement as HTMLElement | null;
    const foTitle = foEl && host.contains(foEl) && foEl.closest('.ld-bar') ? foEl.title : '';
    LandXmlDraw.fitBox = null;
    LandXmlDraw.stopStage();
    host.textContent = '';
    host.classList.add('md-map');
    if (m.sum) {   // 大きなファイルの概要 (木が使えないので、ここに出す)
      const d = document.createElement('details');
      d.className = 'ld-sum';
      const sm = document.createElement('summary');
      sm.textContent = '概要';
      d.appendChild(sm);
      d.appendChild(LandXml.box(m.sum));
      host.appendChild(d);
    }
    const av = LandXmlDraw.avail(m);
    const bar = document.createElement('div');
    bar.className = 'gm-bar ld-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'LandXML の図の操作');
    const btn = (label: string, title: string, fn: () => void, on?: boolean, off?: boolean) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.title = title;
      if (on !== undefined) b.setAttribute('aria-pressed', String(on));
      if (off) b.disabled = true;
      b.addEventListener('click', fn);
      return b;
    };
    const tabs: [Tab, string, string][] = [['plan', '平面', '平面図 (線形・座標点・面)'], ['d3', '3D', '3D (面を斜めから見る。ドラッグで回す)'],
      ['map', '地図', '国土地理院の地図に重ねる (インターネットに繋がっているときだけ)'], ['prof', '縦断', '縦断図'], ['sect', '横断', '横断図 (測点を送って見る)']];
    for (const [t, label, title] of tabs) {
      bar.appendChild(btn(label, av[t] ? title : title + ' はこの文書にありません', () => { LandXmlDraw.tab = t; LandXmlDraw.build(); }, LandXmlDraw.tab === t, !av[t]));
    }
    const sel = (opts: [string, string][], cur: string, on: (v: string) => void, label: string) => {
      const s = document.createElement('select');
      s.setAttribute('aria-label', label);
      s.title = label;
      for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; s.appendChild(o); }
      s.value = cur;
      s.addEventListener('change', () => on(s.value));
      return s;
    };
    const withProf = m.aligns.map((a, i) => ({ a, i })).filter(x => LandXmlDraw.tab !== 'prof' && LandXmlDraw.tab !== 'sect' || (LandXmlDraw.tab === 'prof' ? x.a.profs.length : x.a.sects.length));
    // 【修正 0.506】今の線形に縦断 (横断) が無ければ、ある線形へ移す。0.503 までは線形が 2 本以上あると移らず、図が空のままだった
    if (withProf.length && !withProf.some(x => x.i === LandXmlDraw.alignAt) && (LandXmlDraw.tab === 'prof' || LandXmlDraw.tab === 'sect')) {
      LandXmlDraw.alignAt = withProf[0].i;
      LandXmlDraw.sectAt = 0;
    }
    if (withProf.length > 1 && LandXmlDraw.tab !== 'd3' && LandXmlDraw.tab !== 'map') {
      bar.appendChild(sel(withProf.map(x => [String(x.i), x.a.name]), String(LandXmlDraw.alignAt), v => { LandXmlDraw.alignAt = Number(v); LandXmlDraw.sectAt = 0; LandXmlDraw.build(); }, '線形'));
    }
    const al = m.aligns[LandXmlDraw.alignAt];
    if (LandXmlDraw.tab === 'prof') {
      const o: [string, string][] = [['0', '縦 自動']];
      for (const v of [1, 2, 5, 10, 20, 50, 100]) o.push([String(v), '縦 ×' + v]);
      bar.appendChild(sel(o, String(LandXmlDraw.vex), v => { LandXmlDraw.vex = Number(v); LandXmlDraw.build(); }, '縦の倍率'));
    }
    if (LandXmlDraw.tab === 'd3') {
      bar.appendChild(sel([1, 1.5, 2, 3, 5].map(v => [String(v), '縦 ×' + v] as [string, string]), String(LandXmlDraw.vex3), v => { LandXmlDraw.vex3 = Number(v); if (LandXmlDraw.gl3) LandXmlDraw.gl3.setVex(Number(v)); }, '縦の倍率 (高さの強調)'));
    }
    if (LandXmlDraw.tab === 'map') {
      const baseBtns = (['std', 'photo'] as const).map(k => {
        const b = btn(k === 'std' ? '標準地図' : '写真', '背景を国土地理院の' + (k === 'std' ? '標準地図' : '写真') + 'にする', () => {
          if (LandXmlDraw.mapo) LandXmlDraw.mapo.setBase(k);
          LandXmlDraw.mapBase = k;
          baseBtns.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        }, LandXmlDraw.mapBase === k);
        return b;
      });
      for (const b of baseBtns) bar.appendChild(b);
      bar.appendChild(sel([['0.3', '面 薄い'], ['0.6', '面 ふつう'], ['1', '面 濃い']], String(LandXmlDraw.mapAlpha), v => { LandXmlDraw.mapAlpha = Number(v); if (LandXmlDraw.mapo) LandXmlDraw.mapo.setAlpha(Number(v)); }, '面の濃さ'));
    }
    if (LandXmlDraw.tab === 'sect' && al) {
      const ss = al.sects.filter(s => s.surfs.length);
      bar.appendChild(sel([1, 2, 5].map(v => [String(v), '縦 ×' + v] as [string, string]), String(LandXmlDraw.vexS), v => { LandXmlDraw.vexS = Number(v); LandXmlDraw.build(); }, '縦の倍率'));
      if (LandXmlDraw.sectAt >= ss.length) LandXmlDraw.sectAt = 0;
      // 【変更 0.506】測点を送っても、拡大した位置を保つ (同じ位置で見比べるため。0.503 までは送るたびに全体へ戻った)
      const keep = () => { const s = LandXmlDraw.stage; LandXmlDraw.keepView = s ? { cx: s.cx, cy: s.cy, k: s.k } : null; };
      const go = (d: number) => { keep(); LandXmlDraw.sectAt = (LandXmlDraw.sectAt + d + ss.length) % ss.length; LandXmlDraw.build(); };
      bar.appendChild(btn('◀', '前の測点', () => go(-1)));
      bar.appendChild(sel(ss.slice(0, 5000).map((s, i) => [String(i), (s.name || '測点') + ' (' + staText(al, s.sta, 3) + ')']), String(LandXmlDraw.sectAt), v => { keep(); LandXmlDraw.sectAt = Number(v); LandXmlDraw.build(); }, '測点'));
      bar.appendChild(btn('▶', '次の測点', () => go(1)));
    }
    bar.appendChild(btn('全体', '全体が入るように合わせる (0)', () => LandXmlDraw.fit()));
    const info = document.createElement('span');
    info.className = 'gm-info ld-info';
    bar.appendChild(info);
    const view = document.createElement('div');
    view.className = 'gm-map ld-view';
    host.append(bar, view);
    if (foTitle) { const f = Array.from(bar.children).find(c => (c as HTMLElement).title === foTitle) as HTMLElement | undefined; if (f) f.focus({ preventScroll: true }); }
    if (LandXmlDraw.tab === 'd3') { LandXmlDraw.show3d(m, view, info); return; }
    if (LandXmlDraw.tab === 'map') { LandXmlDraw.showMap(m, view, info); return; }
    const st = new Stage(view, info);
    LandXmlDraw.stage = st;
    if (LandXmlDraw.tab === 'plan') LandXmlDraw.drawPlan(m, st, info);
    else if (LandXmlDraw.tab === 'prof' && al) LandXmlDraw.drawProfile(al, st, info);
    else if (LandXmlDraw.tab === 'sect' && al) LandXmlDraw.drawSection(al, st, info, host);
    const kv = LandXmlDraw.keepView;
    LandXmlDraw.keepView = null;
    if (kv) { st.cx = kv.cx; st.cy = kv.cy; st.k = kv.k; st.apply(); return; }
    LandXmlDraw.fit();
    requestAnimationFrame(() => { if (LandXmlDraw.stage === st) { st.measure(); LandXmlDraw.fit(); } });   // 組んだ直後は大きさが決まっていないことがあるため、もう 1 度合わせる
  },
  fitBox: null as Box | null,
  keepView: null as { cx: number; cy: number; k: number } | null,
  mapBase: 'std' as 'std' | 'photo',
  mapAlpha: 0.6,
  fit() {
    if (LandXmlDraw.gl3) { LandXmlDraw.gl3.fit(); return; }
    if (LandXmlDraw.mapo) { LandXmlDraw.mapo.fit(); return; }
    const st = LandXmlDraw.stage;
    if (st) { st.fit(LandXmlDraw.fitBox); }
  },
  zoomBy(f: number) {
    if (LandXmlDraw.gl3) { LandXmlDraw.gl3.zoomBy(f); return; }
    if (LandXmlDraw.mapo) { LandXmlDraw.mapo.zoomBy(f); return; }
    if (LandXmlDraw.stage) LandXmlDraw.stage.zoomBy(f);
  },
  // 3D と地図に渡すもの (点・面は原点と高さの基準を引いた Float32、線形は縦断の計画の高さを付ける)
  scene(m: Model): Scene {
    const [ox, oy] = m.org;
    const w = m.planBox ? Math.max(m.planBox.x1 - ox, 1) : 1, h = m.planBox ? Math.max(m.planBox.y1 - oy, 1) : 1;
    const lines: SceneLine[] = [];
    let z0 = m.gl.length ? m.glZ[0] : Infinity, z1 = m.gl.length ? m.glZ[1] : -Infinity;
    for (const a of m.aligns) {
      if (a.plan.length < 2) continue;
      const pf = a.profs.find(p => !p.ground);
      let z: number[] | null = null;
      if (pf?.pts.length) {
        const pts = pf.pts.toSorted((p, q) => p[0] - q[0]);
        // 【変更 0.506】測点は増える一方なので、探す位置を前へ進めるだけにする (線の点 × 縦断の点の 2 乗にしない)
        let k = 1;
        z = a.plan.map((_, i) => {
          const sta = a.staStart + a.cum[i];
          if (sta <= pts[0][0]) return pts[0][1];
          while (k < pts.length && sta > pts[k][0]) k++;
          if (k >= pts.length) return pts[pts.length - 1][1];
          const t = (sta - pts[k - 1][0]) / ((pts[k][0] - pts[k - 1][0]) || 1);
          return pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * t;
        });
        for (const v of z) { z0 = Math.min(z0, v - m.zBase); z1 = Math.max(z1, v - m.zBase); }
      }
      lines.push({ name: a.name, en: a.plan, z });
    }
    for (const c of m.cg) if (c.z !== null) { z0 = Math.min(z0, c.z - m.zBase); z1 = Math.max(z1, c.z - m.zBase); }
    if (!Number.isFinite(z0) || !Number.isFinite(z1)) { z0 = 0; z1 = 1; }
    return {
      org: m.org, zBase: m.zBase, tins: m.gl, zr: m.gl.length ? m.glZ : [z0, z1], box: { w, h, z0, z1 },
      lines, cg: m.cg.map(c => ({ name: c.name, code: c.code, e: c.p[0], n: c.p[1], z: c.z })),
      zone: m.cs.zone, datum: m.cs.datum, csText: m.cs.text
    };
  },
  // ---- 3D ----
  show3d(m: Model, view: HTMLElement, info: HTMLElement) {
    try {
      const g = new Gl3d(view, LandXmlDraw.scene(m), info);
      if (!g.ok) { g.dispose(); LandXmlDraw.message(view, '3D を描けません', GlNote.unavailable('3D', g.err)); return; }   // 【変更 0.1017】
      g.setVex(LandXmlDraw.vex3);
      LandXmlDraw.gl3 = g;
      info.textContent = 'ドラッグで回転 ・ Shift+ドラッグで移動 ・ ホイールで拡大縮小 ・ 三角形 ' + m.tinFaces.toLocaleString('ja-JP');
    } catch (e) {
      LandXmlDraw.message(view, '3D を描けません', failReason(e));
    }
  },
  // ---- 国土地理院の地図に重ねる (オンラインのときだけ) ----
  showMap(m: Model, view: HTMLElement, info: HTMLElement) {
    const cs = m.cs;
    if (navigator.onLine === false) {
      LandXmlDraw.message(view, 'オフラインのため、地図は表示できません', '地図への重ね描きは、インターネットに繋がっているときだけ使えます (背景の地図を国土地理院から読むため)。「平面」「3D」「縦断」「横断」はオフラインでも使えます。');
      return;
    }
    if (cs.zone === null) {
      LandXmlDraw.message(view, '地図に重ねられません', '座標系が平面直角座標 (第 I〜XIX 系) と分からないため、緯度経度に直せません' + (cs.text ? ' (座標系: ' + cs.text + ')' : ' (座標系の記述がありません)') + '。');
      return;
    }
    if (cs.datum === 'tokyo') {
      LandXmlDraw.message(view, '地図に重ねられません', '旧日本測地系 (Tokyo Datum) の座標は、世界測地系の地図と数百 m ずれるため、重ねていません。');
      return;
    }
    const sc = LandXmlDraw.scene(m);
    const [clat, clon] = PlaneCoords.toLatLon(cs.zone, sc.org[1] + sc.box.h / 2, sc.org[0] + sc.box.w / 2);
    if (!(clat > 20 && clat < 46.6 && clon > 122 && clon < 154.5)) {
      LandXmlDraw.message(view, '地図に重ねられません', '座標を第 ' + cs.zone + ' 系として直すと、日本の範囲の外 (北緯 ' + clat.toFixed(2) + '・東経 ' + clon.toFixed(2) + ') になります。座標系が合っているか確かめてください。');
      return;
    }
    try {
      const mo = new MapOverlay(view, sc, info);
      mo.setAlpha(LandXmlDraw.mapAlpha);
      if (LandXmlDraw.mapBase !== 'std') mo.setBase(LandXmlDraw.mapBase);
      LandXmlDraw.mapo = mo;
      info.textContent = '第 ' + cs.zone + ' 系' + (cs.datum === 'unknown' ? ' (測地系が分からないので世界測地系として)' : '') + ' ・ 緯度 ' + clat.toFixed(4) + ' 経度 ' + clon.toFixed(4) + (mo.note ? ' ・ ' + mo.note : '');
    } catch (e) {
      LandXmlDraw.message(view, '地図に重ねられません', failReason(e));
    }
  },
  // 目盛りの格子 (縦断・横断。世界の y は -標高×倍率)
  grid(st: Stage, vex: number, xl: (v: number) => string, zl: (v: number) => string) {
    const v = st.view();
    const sx = niceStep(110 / st.k), sz = niceStep(60 / st.k / vex);
    const fs = 11 / st.k, g = st.axes;
    // 【修正 0.506】足していく形だと、間隔が座標の桁に埋もれたとき (測点 1e18 の点 1 つ、とても大きな拡大) に値が増えず、ループが終わらなかった
    const x0 = Math.ceil(v.x0 / sx) * sx;
    for (let i = 0; i < GRID_MAX; i++) {
      const x = x0 + i * sx;
      if (!(x <= v.x1)) break;
      el('line', { class: 'ld-grid', x1: x, x2: x, y1: v.y0, y2: v.y1 }, g);
      el('text', { class: 'ld-lab', x: x + 3 / st.k, y: v.y1 - 4 / st.k, 'font-size': fs }, g, xl(x));
    }
    const z0 = Math.ceil(-v.y1 / vex / sz) * sz, z1 = -v.y0 / vex;
    for (let i = 0; i < GRID_MAX; i++) {
      const z = z0 + i * sz;
      if (!(z <= z1)) break;
      const y = -z * vex;
      el('line', { class: 'ld-grid', x1: v.x0, x2: v.x1, y1: y, y2: y }, g);
      el('text', { class: 'ld-lab', x: v.x0 + 4 / st.k, y: y - 3 / st.k, 'font-size': fs }, g, zl(z));
    }
  },
  // ---- 平面 ----
  drawPlan(m: Model, st: Stage, info: HTMLElement) {
    const [ox, oy] = m.org;
    const W = (p: P2): P2 => [p[0] - ox, -(p[1] - oy)];
    const g = st.root;
    st.svg.setAttribute('aria-label', '平面図');
    const box: Box | null = m.planBox ? { x0: 0, y0: -(m.planBox.y1 - oy), x1: m.planBox.x1 - ox, y1: 0 } : null;
    if (m.tin) el('path', { class: 'ld-tin', d: m.tin }, g);
    let glNote = '';
    if (m.gl.length && st.svg.parentElement) {
      try {
        const cv = document.createElement('canvas');
        cv.className = 'ld-gl';
        st.svg.parentElement.insertBefore(cv, st.svg);
        const tg = new TinGl(cv, m.gl, m.glZ, -1, 2);
        if (tg.ok) { LandXmlDraw.gl = tg; st.onApply = () => tg.later(() => tg.render(st.cx, st.cy, st.k, st.W, st.H, 1)); } else { tg.dispose(); glNote = GlNote.short('面'); }   // 【変更 0.1017】
      } catch (e) { glNote = '面を描けませんでした (' + ((e as Error).message || e) + ')'; }
    }
    m.aligns.forEach((a, ai) => {
      if (a.plan.length < 2) return;
      const pts = a.plan.map(W);
      el('polyline', { class: 'ld-align' + (ai === LandXmlDraw.alignAt ? ' on' : ''), points: pts.map(p => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(' ') }, g);
      // 測点の目盛り
      // 【変更 0.3392】測点の付け替え (StaEquation) があれば、区間ごとに表示の測点のきりの良い所に置き、付け替えの所に「前 = 後」を出す
      const step = a.total / 20 <= 20 ? 20 : niceStep(a.total / 20);
      const ticks: { s: number; lab: string; eq?: boolean }[] = [];
      const bounds = [a.staStart, ...a.eqs.map(e => e.internal).filter(v => v > a.staStart && v < a.staStart + a.total), a.staStart + a.total];
      for (let bi = 0; bi + 1 < bounds.length && ticks.length < 400; bi++) {
        const lo = bounds[bi], hi = bounds[bi + 1], off = displaySta(a.eqs, lo) - lo;
        for (let disp = Math.ceil((lo + off) / step) * step; disp - off <= hi + 1e-9 && ticks.length < 400; disp += step) {
          if (disp - off >= hi - 1e-9 && bi + 2 < bounds.length) break;   // 付け替えの所は次の区間で
          ticks.push({ s: disp - off, lab: step === 20 ? 'No.' + fmt(disp / 20, 2) : fmt(disp, 1) });
        }
      }
      for (const e of a.eqs) if (e.internal >= a.staStart && e.internal <= a.staStart + a.total) {
        for (let i = ticks.length - 1; i >= 0; i--) if (!ticks[i].eq && Math.abs(ticks[i].s - e.internal) < 1e-6) ticks.splice(i, 1);   // 同じ所の目盛りは付け替えの印にまとめる
        ticks.push({ s: e.internal, lab: fmt(e.back, 3) + ' = ' + fmt(e.ahead, 3), eq: true });
      }
      ticks.sort((p, q) => p.s - q.s);
      let seg = 1;
      ticks.forEach(({ s, lab: labText, eq }, n) => {
        const d = s - a.staStart;
        while (seg < a.cum.length - 1 && a.cum[seg] < d) seg++;
        const c0 = a.cum[seg - 1], c1 = a.cum[seg];
        const t = c1 > c0 ? (d - c0) / (c1 - c0) : 0;
        const p0 = pts[seg - 1], p1 = pts[seg];
        const x = p0[0] + (p1[0] - p0[0]) * t, y = p0[1] + (p1[1] - p0[1]) * t;
        const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
        const nx = -(p1[1] - p0[1]) / L, ny = (p1[0] - p0[0]) / L;
        const tick = el('line', { class: eq ? 'ld-tick ld-eq' : 'ld-tick' }, g);
        const lab = el('text', { class: eq ? 'ld-lab ld-eq' : 'ld-lab' }, g, labText) as SVGTextElement;
        st.scaled.push(k => {
          const r = 5 / k;
          tick.setAttribute('x1', String(x - nx * r)); tick.setAttribute('y1', String(y - ny * r));
          tick.setAttribute('x2', String(x + nx * r)); tick.setAttribute('y2', String(y + ny * r));
          lab.setAttribute('x', String(x + nx * 8 / k)); lab.setAttribute('y', String(y + ny * 8 / k));
          lab.setAttribute('font-size', String(11 / k));
          const every = Math.max(1, Math.ceil(48 / (step * k)));
          lab.style.display = eq || n % every === 0 ? '' : 'none';
        });
      });
      const nm = el('text', { class: 'ld-lab ld-name' }, g, a.name);
      st.scaled.push(k => { nm.setAttribute('x', String(pts[0][0] + 6 / k)); nm.setAttribute('y', String(pts[0][1] - 16 / k)); nm.setAttribute('font-size', String(12 / k)); });
    });
    const showNames = m.cg.length <= 300;
    // 【修正 0.506】座標点が多いときは 1 本の path にする。0.503 までは点ごとに部品を作り、拡大縮小のたびに全部を書き換えたので、十万点で固まった
    if (m.cg.length > CG_DOTS) {
      const parts: string[] = [];
      for (const c of m.cg) { const [x, y] = W(c.p); parts.push('M' + x.toFixed(2) + ' ' + y.toFixed(2) + 'h0'); }
      el('path', { class: 'ld-pts', d: parts.join('') }, g);
    }
    if (m.cg.length <= CG_DOTS) for (const c of m.cg) {
      const [x, y] = W(c.p);
      const dot = el('circle', { class: 'ld-pt', cx: x, cy: y }, g);
      const lab = showNames && c.name ? el('text', { class: 'ld-lab', x, y }, g, c.name + (c.z !== null ? ' ' + fmt(c.z, 3) : '')) : null;
      st.scaled.push(k => { dot.setAttribute('r', String(4 / k)); if (lab) { lab.setAttribute('x', String(x + 6 / k)); lab.setAttribute('y', String(y - 5 / k)); lab.setAttribute('font-size', String(11 / k)); } });
    }
    LandXmlDraw.fitBox = box;
    st.axesFn = s => {
      const v = s.view();
      const len = niceStep(110 / s.k);
      const x = v.x0 + 18 / s.k, y = v.y1 - 22 / s.k;
      el('line', { class: 'ld-scale', x1: x, y1: y, x2: x + len, y2: y }, s.axes);
      el('text', { class: 'ld-lab', x, y: y - 5 / s.k, 'font-size': 12 / s.k }, s.axes, fmt(len, 0) + ' m');
      el('text', { class: 'ld-lab', x: v.x1 - 40 / s.k, y: v.y0 + 20 / s.k, 'font-size': 14 / s.k }, s.axes, '北 ↑');
    };
    st.readout = (wx, wy) => '北 X ' + fmt(-wy + oy, 3) + ' ・ 東 Y ' + fmt(wx + ox, 3);
    const n: string[] = [];
    if (m.aligns.some(a => a.plan.length > 1)) n.push('線形 ' + m.aligns.filter(a => a.plan.length > 1).length);
    if (m.cg.length) n.push('座標点 ' + m.cg.length.toLocaleString('ja-JP'));
    if (m.tin || m.gl.length) n.push('面の点 ' + m.tinPts.toLocaleString('ja-JP') + ' ・ 三角形 ' + m.tinFaces.toLocaleString('ja-JP'));
    if (glNote) n.push(glNote);
    info.textContent = n.join(' ・ ');
  },
  // ---- 縦断 ----
  drawProfile(a: Align, st: Stage, info: HTMLElement) {
    st.svg.setAttribute('aria-label', '縦断図');
    let b: Box | null = null;
    for (const p of a.profs) for (const q of p.pts) b = grow(b, q[0], q[1]);
    if (!b) return;
    st.measure();
    // 倍率: 自動は画面いっぱいに近づくよう (1・2・5・10 … に丸める)
    let vex = LandXmlDraw.vex;
    if (!vex) {
      const raw = ((b.x1 - b.x0) || 1) / ((b.y1 - b.y0) || 1) * (st.H / st.W) * 0.6;
      vex = [1, 2, 5, 10, 20, 50, 100].filter(v => v <= Math.max(1, raw)).pop() || 1;
    }
    const g = st.root;
    for (const p of a.profs) {
      el('polyline', { class: p.ground ? 'ld-ground' : 'ld-design', points: p.pts.map(q => q[0].toFixed(3) + ',' + (-q[1] * vex).toFixed(3)).join(' ') }, g);
    }
    LandXmlDraw.fitBox = { x0: b.x0, x1: b.x1, y0: -b.y1 * vex, y1: -b.y0 * vex };
    st.axesFn = s => LandXmlDraw.grid(s, vex, x => fmt(displaySta(a.eqs, x), 1), z => fmt(z, 2));   // 【変更 0.3392】付け替えた測点
    st.readout = (wx, wy) => '測点 ' + staText(a, wx, 2) + ' ・ 標高 ' + fmt(-wy / vex, 3) + ' m';
    info.textContent = Array.from(new Set(a.profs.map(p => p.name))).join(' ・ ') + ' (縦 ×' + vex + ')';   // 【変更 0.796】同じ名前の点列は 1 つに
  },
  // ---- 横断 ----
  drawSection(a: Align, st: Stage, info: HTMLElement, host: HTMLElement) {
    st.svg.setAttribute('aria-label', '横断図');
    const ss = a.sects.filter(s => s.surfs.length);
    const cur = ss[LandXmlDraw.sectAt];
    if (!cur) return;
    // 測点を送っても大きさが変わらないよう、すべての測点を入れた範囲で合わせる
    let b: Box | null = null;
    const vx = LandXmlDraw.vexS;
    for (const s of ss) for (const f of s.surfs) for (const q of f.pts) b = grow(b, q[0], -q[1] * vx);
    const color = new Map<string, string>();
    for (const s of ss) for (const f of s.surfs) if (!color.has(f.name)) color.set(f.name, PALETTE[color.size % PALETTE.length]);
    const g = st.root;
    for (const f of cur.surfs) {
      el('polyline', { class: f.design ? 'ld-sect' : 'ld-sect ld-exist', stroke: color.get(f.name) || '#888', points: f.pts.map(q => q[0].toFixed(3) + ',' + (-q[1] * vx).toFixed(3)).join(' ') }, g);
    }
    el('line', { class: 'ld-cl', x1: 0, x2: 0, y1: b ? b.y0 : -10, y2: b ? b.y1 : 10 }, g);   // 中心線
    // 凡例 (面の名前と日本語の名前)
    const lg = document.createElement('div');
    lg.className = 'ld-legend';
    const names = Array.from(new Set(cur.surfs.map(f => f.name)));
    for (const n of names) {
      const sp = document.createElement('span');
      const sw = document.createElement('i');
      sw.style.background = color.get(n) || '#888';
      // 【修正 0.948】表そのものの名前だけを見る (0.859 の hint() と同じ。面の名前が constructor などでも関数の字を出さない)
      const vn = Object.hasOwn(LandXml.VALUES, n) ? LandXml.VALUES[n] : '';
      sp.append(sw, document.createTextNode(n + (vn ? ' ' + vn : '')));
      lg.appendChild(sp);
    }
    host.appendChild(lg);
    LandXmlDraw.fitBox = b;
    st.axesFn = s => LandXmlDraw.grid(s, vx, x => fmt(x, 1), z => fmt(z, 2));
    st.readout = (wx, wy) => '中心から ' + fmt(wx, 2) + ' m ・ 標高 ' + fmt(-wy / vx, 3) + ' m';
    info.textContent = (cur.name || '測点') + ' (' + staText(a, cur.sta, 3) + ') ・ ' + (LandXmlDraw.sectAt + 1) + ' / ' + ss.length;
  },
  dispose() {
    LandXmlDraw.gen++;   // 読み込み中の大きなファイルは、ここで止める
    LandXmlDraw.stopStage();
    if (LandXmlDraw.host) LandXmlDraw.host.classList.remove('md-map');
    LandXmlDraw.host = null;
    LandXmlDraw.model = null;
    LandXmlDraw.fitBox = null;
  }
};
