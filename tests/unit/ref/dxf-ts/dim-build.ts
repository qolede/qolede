// 【追加 0.3432】寸法のブロック (*D…) を持たない DIMENSION を、寸法スタイルどおりに線・矢印・文字に組み立てる。
//   ezdxf などの道具や一部の変換ソフトは、寸法のブロックを書かずに DIMENSION だけを書く。0.3431 までは測った値の代わりに「<>」を出し、
//   上書きの文字の書式も外さず、文字の大きさは寸法スタイル (DIMTXT) を見ずに推し量り、平行寸法 (斜め) は線が崩れ、矢印はいつも開いた
//   山形だった (DXF の OSS との突き合わせ dxf-oss-1212 の E7・I9)。
//   組み立て方は AutoCAD の DXF Reference (DIMENSION の群コード・DIMSTYLE の変数) と ezdxf (MIT) の寸法の描き方 (矢印のブロックの向き:
//   先が原点で、本体が −x の側) に合わせた。寸法線は寸法の点 (13・14) を寸法線の向きに 10 の点を通る線へ写したもので、
//   延長線は DIMEXO だけ離して始め DIMEXE だけ寸法線の先へ延ばす。矢印は DIMBLK (DIMSAH なら DIMBLK1・DIMBLK2)、DIMTSZ が 0 より大きければ斜線。
//   寸法線が矢印 2 つより短ければ、矢印を外に向ける。色は DIMCLRD (寸法線・矢印)・DIMCLRE (延長線)・DIMCLRT (文字)。
//   文字は DIMTXT × DIMSCALE の高さで 11 の点を真ん中に置き、DIMTAD が 0 (寸法線の上に載せない) で文字が寸法線に重なるときは、
//   寸法線を文字の幅と DIMGAP の分だけ切る。値は DIMLFAC を掛け DIMRND で丸め、DIMDEC 桁 (角度は DIMADEC 桁) で、DIMZIN の 8 は
//   末尾の 0 を、4 は先頭の 0 を省く。DIMDSEP は小数点の字、DIMPOST は前後に付ける字 (<> の所に値)。
import { CadArc, CadColor, CadEntity, CadHatch, CadInsert, CadLine, CadMtext, CadSolid, EntityProperties, Point2D } from '../../../../src/cad-engine/common/model';

/** 寸法スタイルの値 (DXF の DIMSTYLE と拡張データの上書きから)。長さは DIMSCALE を掛ける前 */
export interface DimStyleVars {
  txt: number; scale: number; gap: number; asz: number; ldrBlk: string | null;
  exo?: number; exe?: number; dle?: number; tsz?: number; lfac?: number; rnd?: number;
  dec?: number; adec?: number; zin?: number; azin?: number; dsep?: number; post?: string;
  sah?: number; blk?: string | null; blk1?: string | null; blk2?: string | null;
  clrd?: number; clre?: number; clrt?: number; se1?: number; se2?: number; sd1?: number; sd2?: number; tad?: number;
}
/** DIMENSION の点と値 (図面の座標) */
export interface DimGeom {
  type: number;   // 70 (下の 3 ビットが種類、64 は縦座標の X)
  p10: Point2D; p11: Point2D | null; p13: Point2D | null; p14: Point2D | null; p15: Point2D | null; p16: Point2D | null;
  rot50: number;   // 度
  rot53: number;   // 度 (文字の向きの、既定からの回り)
  meas: number;    // 42 (無ければ NaN)
  text: string;    // 1 (無ければ '')
}
const EPS = 1e-9;
// 2 次元の点の小さな計算 (作る・引く・足す・倍・長さ・内積・単位ベクトル)。unit は長さが 0 なら x の向き、
// ok は x・y がどちらも有限の数か
const P = (x: number, y: number) => new Point2D(x, y);
const sub = (a: Point2D, b: Point2D) => P(a.x - b.x, a.y - b.y);
const add = (a: Point2D, b: Point2D) => P(a.x + b.x, a.y + b.y);
const mul = (a: Point2D, k: number) => P(a.x * k, a.y * k);
const len = (a: Point2D) => Math.hypot(a.x, a.y);
const dot = (a: Point2D, b: Point2D) => a.x * b.x + a.y * b.y;
const unit = (a: Point2D) => { const l = len(a); return l > EPS ? mul(a, 1 / l) : P(1, 0); };
const ok = (p: Point2D | null | undefined): p is Point2D => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

/** 値を寸法スタイルどおりの字にする */
export function formatDimValue(v: number, vars: DimStyleVars, angular = false): string {
  if (!Number.isFinite(v)) return '';
  let x = angular ? v : v * (vars.lfac && vars.lfac !== 0 ? Math.abs(vars.lfac) : 1);
  if (!angular && vars.rnd && vars.rnd > 0) x = Math.round(x / vars.rnd) * vars.rnd;
  const decV = angular ? vars.adec : vars.dec;
  let s: string;
  if (decV === undefined || !(decV >= 0 && decV <= 8)) {
    s = Math.abs(x - Math.round(x)) < 1e-9 ? String(Math.round(x)) : x.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  } else {
    s = x.toFixed(decV);
    const zin = (angular ? vars.azin : vars.zin) || 0;
    const trail = angular ? (zin & 2) !== 0 : (zin & 8) !== 0;
    const lead = angular ? (zin & 1) !== 0 : (zin & 4) !== 0;
    if (trail && s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (lead) s = s.replace(/^(-?)0\./, '$1.');
  }
  if (s === '-0') s = '0';
  if (vars.dsep && vars.dsep !== 46 && vars.dsep > 32) s = s.replace('.', String.fromCharCode(vars.dsep));
  if (angular) return s + '%%d';
  const post = vars.post || '';
  if (post) return post.includes('<>') ? post.split('<>').join(s) : s + post;
  return s;
}
/** 上書きの文字 (1) と値から、描く字を決める。空白 1 つは字なし */
export function dimDisplayText(text: string, value: string): string {
  if (text === ' ') return '';
  if (!text || text === '<>') return value;
  return text.includes('<>') ? text.split('<>').join(value) : text;
}
/** 字の幅のおおよそ (全角は高さ、半角は高さの 0.6) */
function textWidth(s: string, h: number) {
  let w = 0;
  for (const ch of s.replace(/\\[A-Za-z][^;\\]*;|[{}]|%%[a-zA-Z]/g, 'x')) {
    const c = ch.codePointAt(0) || 0;
    w += c >= 0x2e80 && !(c >= 0xff61 && c <= 0xff9f) ? 1 : 0.6;
  }
  return w * h;
}
/** 色の変数 (ACI) を図形の属性に。0 (ByBlock) と 256 (ByLayer) と無しは寸法の色のまま */
function propsWith(base: EntityProperties, aci: number | undefined): EntityProperties {
  const p = new EntityProperties(base.handle, base.layerName, base.color, base.lineTypeName, base.lineWeightMm);
  if (base.alpha !== undefined) p.alpha = base.alpha;
  if (aci !== undefined && aci > 0 && aci < 256) p.color = CadColor.byIndex(aci);
  return p;
}

/**
 * 寸法を線・矢印・文字の図形の並びにする (図面の座標)。blockExists は矢印のブロックがあるか (あれば挿入にする)
 */
export function buildDimension(g: DimGeom, vars: DimStyleVars, props: EntityProperties, blockExists: (name: string) => boolean): CadEntity[] {
  const sc = vars.scale > 0 ? vars.scale : 1;
  const h = (vars.txt > 0 ? vars.txt : 2.5) * sc;
  const asz = (vars.asz >= 0 ? vars.asz : 2.5) * sc;
  const tsz = (vars.tsz || 0) * sc;
  const gap = Math.abs(vars.gap || 0) * sc;
  const exo = (vars.exo ?? 0.625) * sc, exe = (vars.exe ?? 1.25) * sc, dle = (vars.dle || 0) * sc;
  const pd = propsWith(props, vars.clrd), pe = propsWith(props, vars.clre), pt = propsWith(props, vars.clrt);
  const out: CadEntity[] = [];
  // out に線を足す (端が数でないもの・長さ 0 のものは足さない)
  const line = (a: Point2D, b: Point2D, p: EntityProperties) => { if (ok(a) && ok(b) && len(sub(a, b)) > EPS) out.push(new CadLine(a, b, p)); };
  // 矢印 i (0 は 1 本目、1 は 2 本目の端) のブロックの名前。矢印を別々にする設定 (DIMSAH) なら DIMBLK1・DIMBLK2
  const blkOf = (i: 0 | 1) => (vars.sah ? (i === 0 ? vars.blk1 : vars.blk2) : vars.blk) || '';
  // tip に、dir (単位ベクトル) の向きを指す矢印を置く (矢印の本体は tip から −dir の側)
  const arrow = (tip: Point2D, dir: Point2D, i: 0 | 1) => {
    if (!(asz > 0) && !(tsz > 0)) return;
    const name = blkOf(i);
    const key = name.toUpperCase().replace(/^_/, '');
    const nrm = P(-dir.y, dir.x);
    if (tsz > 0 || key === 'ARCHTICK' || key === 'OBLIQUE' || key === 'INTEGRAL') {
      const s = (tsz > 0 ? tsz : asz) / 2;
      const d = mul(add(dir, nrm), s);   // 45 度の斜線
      line(sub(tip, d), add(tip, d), pd);
      return;
    }
    if (key === 'NONE') return;
    const back = sub(tip, mul(dir, asz));
    if (key === 'OPEN' || key === 'OPEN30' || key === 'OPEN90') {
      const w = key === 'OPEN90' ? asz : key === 'OPEN30' ? asz * Math.tan(Math.PI / 12) : asz / 6;
      line(tip, add(back, mul(nrm, w)), pd);
      line(tip, sub(back, mul(nrm, w)), pd);
      return;
    }
    if (key === 'DOT' || key === 'DOTSMALL' || key === 'DOTBLANK' || key === 'ORIGIN' || key === 'ORIGIN2' || key === 'SMALL') {
      const r = key === 'DOTSMALL' || key === 'SMALL' ? asz / 8 : asz / 4;
      const ring = Array.from({ length: 24 }, (_, k) => add(tip, P(r * Math.cos(k * Math.PI / 12), r * Math.sin(k * Math.PI / 12))));
      if (key === 'DOTBLANK' || key === 'ORIGIN' || key === 'ORIGIN2') { for (let k = 0; k < 24; k++) line(ring[k], ring[(k + 1) % 24], pd); return; }
      const hz = new CadHatch([ring], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, pd);
      hz.opaque = true;
      out.push(hz);
      return;
    }
    if (name && !/^_?(CLOSEDFILLED|CLOSED|CLOSEDBLANK)$/i.test(name) && blockExists(name)) {
      out.push(new CadInsert(name, tip, asz, asz, Math.atan2(dir.y, dir.x) * 180 / Math.PI, pd));
      return;
    }
    const a = add(back, mul(nrm, asz / 6)), b = sub(back, mul(nrm, asz / 6));
    if (key === 'CLOSED' || key === 'CLOSEDBLANK') { line(tip, a, pd); line(a, b, pd); line(b, tip, pd); return; }
    out.push(new CadSolid(tip, a, b, b, pd));
  };
  // 文字 (11 の点が真ん中)。ang は度
  const text = (s: string, at: Point2D, ang: number) => {
    if (!s || !ok(at)) return;
    let a = ((ang % 360) + 360) % 360;
    if (a > 90 + 1e-6 && a <= 270 + 1e-6) a -= 180;   // 逆さにしない
    out.push(new CadMtext(at, h, s, a + (g.rot53 || 0), 0, 5, '', pt));
  };
  const kind = g.type & 7;
  if (kind === 0 || kind === 1) {
    const p1 = g.p13, p2 = g.p14;
    if (!ok(p1) || !ok(p2)) return out;
    const dir = kind === 1 ? unit(sub(p2, p1)) : P(Math.cos(g.rot50 * Math.PI / 180), Math.sin(g.rot50 * Math.PI / 180));
    const d1 = add(g.p10, mul(dir, dot(sub(p1, g.p10), dir)));
    const d2 = add(g.p10, mul(dir, dot(sub(p2, g.p10), dir)));
    const span = len(sub(d2, d1));
    const meas = Number.isFinite(g.meas) && g.meas >= 0 ? g.meas : span;
    const s = dimDisplayText(g.text, formatDimValue(meas, vars));
    // 延長線
    const ext = (base: Point2D, dp: Point2D, suppress: number | undefined) => {
      if (suppress) return;
      const v = sub(dp, base);
      if (len(v) < EPS) return;
      const u = unit(v);
      line(add(base, mul(u, exo)), add(dp, mul(u, exe)), pe);
    };
    ext(p1, d1, vars.se1);
    ext(p2, d2, vars.se2);
    const u = span > EPS ? unit(sub(d2, d1)) : dir;
    const inside = span >= 2 * asz + EPS;
    // 寸法線 (文字が線に重なるときは切る)
    const tm = ok(g.p11) ? g.p11 : add(mul(add(d1, d2), 0.5), mul(P(-u.y, u.x), vars.tad ? h * 0.5 + gap : 0));
    const a0 = sub(d1, mul(u, dle)), b0 = add(d2, mul(u, dle));
    const along = dot(sub(tm, d1), u), off = Math.abs(dot(sub(tm, d1), P(-u.y, u.x)));
    const half = s ? textWidth(s, h) / 2 + gap : 0;
    if (span > EPS) {
      if (s && off < h * 0.5 && along - half > 0 && along + half < span) {
        if (!vars.sd1) line(a0, add(d1, mul(u, along - half)), pd);
        if (!vars.sd2) line(add(d1, mul(u, along + half)), b0, pd);
      } else {
        if (!vars.sd1 && !vars.sd2) line(a0, b0, pd);
        else if (!vars.sd1) line(a0, mul(add(d1, d2), 0.5), pd);
        else if (!vars.sd2) line(mul(add(d1, d2), 0.5), b0, pd);
      }
      if (!inside) {   // 外に向けた矢印の先に寸法線を少し延ばす
        line(d1, sub(d1, mul(u, asz * 2)), pd);
        line(d2, add(d2, mul(u, asz * 2)), pd);
      }
      arrow(d1, inside ? mul(u, -1) : u, 0);
      arrow(d2, inside ? u : mul(u, -1), 1);
    }
    text(s, tm, Math.atan2(u.y, u.x) * 180 / Math.PI);
    return out;
  }
  if (kind === 3 || kind === 4) {   // 直径 (15 と 10 が円の向かい合う点)・半径 (10 が中心、15 が円の上)
    const far = g.p15;
    if (!ok(far)) return out;
    const c = kind === 4 ? g.p10 : mul(add(g.p10, far), 0.5);
    const r = len(sub(far, c));
    const meas = Number.isFinite(g.meas) && g.meas >= 0 ? g.meas : (kind === 3 ? 2 * r : r);
    const s = dimDisplayText(g.text, (kind === 3 ? '%%c' : 'R') + formatDimValue(meas, vars));
    const u = unit(sub(far, c));
    const tm = ok(g.p11) ? g.p11 : add(far, mul(u, h));
    const tOut = len(sub(tm, c)) > r + EPS;
    if (kind === 3) {
      const near = g.p10;
      line(near, far, pd);
      if (tOut) line(far, tm, pd);
      arrow(far, u, 1);
      arrow(near, mul(u, -1), 0);
    } else {
      line(c, far, pd);
      if (tOut) line(far, tm, pd);
      arrow(far, u, 1);
    }
    text(s, tm, tOut ? 0 : Math.atan2(u.y, u.x) * 180 / Math.PI);
    return out;
  }
  if (kind === 2 || kind === 5) {   // 角度 (2: 13→14 と 10→15 の 2 本の線、16 が弧の位置 / 5: 15 が頂点、13・14 が両端、10 が弧の位置)
    let v: Point2D | null = null, e1: Point2D | null = null, e2: Point2D | null = null, arcPt: Point2D | null = null;
    if (kind === 5) { v = g.p15; e1 = g.p13; e2 = g.p14; arcPt = g.p10; }
    else {
      const a1 = g.p13, a2 = g.p14, b1 = g.p10, b2 = g.p15;
      if (!ok(a1) || !ok(a2) || !ok(b1) || !ok(b2)) return out;
      const da = sub(a2, a1), db = sub(b2, b1);
      const den = da.x * db.y - da.y * db.x;
      if (Math.abs(den) < EPS) return out;
      const t = ((b1.x - a1.x) * db.y - (b1.y - a1.y) * db.x) / den;
      v = add(a1, mul(da, t));
      e1 = len(sub(a2, v)) > len(sub(a1, v)) ? a2 : a1;
      e2 = len(sub(b2, v)) > len(sub(b1, v)) ? b2 : b1;
      arcPt = g.p16;
    }
    if (!ok(v) || !ok(e1) || !ok(e2)) return out;
    const r = ok(arcPt) ? len(sub(arcPt, v)) : Math.min(len(sub(e1, v)), len(sub(e2, v)));
    if (!(r > EPS)) return out;
    const ang = (p: Point2D) => Math.atan2(p.y - v!.y, p.x - v!.x);
    let s1 = ang(e1), s2 = ang(e2);
    // 弧の位置を含む側を選ぶ (含まなければ反対の側)
    const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    if (ok(arcPt)) {
      const t = norm(ang(arcPt) - s1), sw = norm(s2 - s1);
      if (t > sw) { const k = s1; s1 = s2; s2 = k; }
    } else if (norm(s2 - s1) > Math.PI) { const k = s1; s1 = s2; s2 = k; }
    const sweep = norm(s2 - s1);
    const meas = Number.isFinite(g.meas) && g.meas > 0 && g.meas < 2 * Math.PI + EPS ? g.meas : sweep;
    const s = dimDisplayText(g.text, formatDimValue(meas * 180 / Math.PI, vars, true));
    out.push(new CadArc(v, r, s1 * 180 / Math.PI, s2 * 180 / Math.PI, pd));
    const on = (a: number) => add(v!, P(r * Math.cos(a), r * Math.sin(a)));
    // 延長線 (線の端から弧まで)
    for (const [e, a, sup] of [[e1, s1, vars.se1], [e2, s2, vars.se2]] as Array<[Point2D, number, number | undefined]>) {
      if (sup) continue;
      const de = len(sub(e, v)), u = P(Math.cos(a), Math.sin(a));
      if (de < r - EPS) line(add(v, mul(u, de + exo)), add(v, mul(u, r + exe)), pe);
      else if (de > r + EPS) line(add(v, mul(u, de - exo)), add(v, mul(u, Math.max(0, r - exe))), pe);
    }
    const inside = sweep * r >= 2 * asz;
    // 角度 a の所の、円弧に接する向き (sgn で向きを逆に)
    const tan = (a: number, sgn: number) => P(-Math.sin(a) * sgn, Math.cos(a) * sgn);
    arrow(on(s1), inside ? tan(s1, -1) : tan(s1, 1), 0);
    arrow(on(s2), inside ? tan(s2, 1) : tan(s2, -1), 1);
    const mid = s1 + sweep / 2;
    const tm = ok(g.p11) ? g.p11 : on(mid);
    text(s, tm, ok(g.p11) ? 0 : mid * 180 / Math.PI - 90);
    return out;
  }
  if (kind === 6) {   // 縦座標 (10 が原点、13 が測る点、14 が引出線の端)
    const f = g.p13, l = g.p14;
    if (!ok(f) || !ok(l)) return out;
    const xType = (g.type & 64) !== 0;
    const meas = Number.isFinite(g.meas) ? g.meas : Math.abs(xType ? f.x - g.p10.x : f.y - g.p10.y);
    const s = dimDisplayText(g.text, formatDimValue(meas, vars));
    const v = sub(l, f);
    const u0 = xType ? P(0, Math.sign(v.y) || 1) : P(Math.sign(v.x) || 1, 0);
    const start = add(f, mul(u0, exo));
    line(start, l, pe);
    const tm = ok(g.p11) ? g.p11 : add(l, mul(u0, textWidth(s, h) / 2 + gap));
    text(s, tm, xType ? 90 : 0);
    return out;
  }
  return out;
}
