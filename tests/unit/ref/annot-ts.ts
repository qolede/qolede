// 【凍結 0.11056】0.11055 (3b6c325) の src/cad-engine/annot.ts の写し (import の位置だけ直した)。本体からは使わず、直さない。
//   本体の build* (矢印・公差・MESH・OLE・形・下敷き・円弧の文字) は rust/kernels の cad_build.rs。
// 【追加 0.971】注釈の図形 (幾何公差 TOLERANCE・マルチ引出線 MULTILEADER・引出線の矢印) を、読んだ値から描ける図形に組み立てる。
// DXF (dxf.ts) と DWG (06-dwg-*.ts) で同じ見え方にするため、読み取りとは分けてここに置く。
//   仕様: AutoCAD DXF Reference (2012・2018) の TOLERANCE・MLEADER (Common / Context Data / Leader Node / Leader Line)・LEADER
import { estimateMeasure, layoutMtext } from '../../../src/cad-engine/common/mtext-layout';   // 【追加 0.3434】
import { CadColor, CadHatch, CadInsert, CadLine, CadMtext, CadPolyline, CadSolid, CadSpline, CadText, CadWipeout, EntityProperties, Point2D } from '../../../src/cad-engine/common/model';
import type { CadEntity } from '../../../src/cad-engine/common/model';
import { fromFitPointsRef } from './spline-fit-ts';   // 【変更 0.11111】凍結した通過点の当てはめ

/** MLEADER などの色の値 (32 ビット)。上の 1 バイトが 0xC0 = ByLayer・0xC1 = ByBlock・0xC2 = RGB・0xC3 = 色番号。ByLayer・ByBlock・分からない値は null (図形の色を使う) */
export function annotRawColor(v: number): CadColor | null {
  if (!Number.isFinite(v)) return null;
  const u = v >>> 0, kind = u >>> 24;
  if (kind === 0xC2) return new CadColor(CadColor.RGB, (u >> 16) & 255, (u >> 8) & 255, u & 255);
  if (kind === 0xC3) { const i = u & 255; return i >= 1 && i <= 255 ? CadColor.byIndex(i) : null; }
  return null;   // ByLayer・ByBlock は図形の色のまま
}

/** 色だけ替えた図形の性質 */
function annotWithColor(p: EntityProperties, c: CadColor | null | undefined) {
  if (!c) return p;
  const np = EntityProperties.of(p.handle, p.layerName, c, p.lineTypeName, p.lineWeightMm);
  if (p.ltScale !== undefined) np.ltScale = p.ltScale;
  return np;
}

/** 矢印 1 つ。tip が先、from は線の 1 つ手前の点。block があれば (「_NONE」は描かない) そのブロックを大きさ size で置き、
 * 無ければ AutoCAD の既定 (塗りつぶした閉じた矢印。長さ size・幅 size/3) の三角形にする */
export function annotArrow(tip: Point2D, from: Point2D, size: number, block: string | null | undefined, props: EntityProperties): CadEntity[] {
  if (!(size > 0) || !Number.isFinite(size)) return [];
  const dx = tip.x - from.x, dy = tip.y - from.y, d = Math.hypot(dx, dy);
  if (!(d > 0)) return [];
  if (block && block.toUpperCase() === '_NONE') return [];
  const ux = dx / d, uy = dy / d;
  if (block) return [new CadInsert(block, tip, size, size, Math.atan2(uy, ux) * 180 / Math.PI, props)];
  const bx = tip.x - ux * size, by = tip.y - uy * size, w = size / 6;
  return [new CadSolid(tip, new Point2D(bx - uy * w, by + ux * w), new Point2D(bx + uy * w, by - ux * w), null, props)];
}
/** 【追加 0.4061】引出線 (LEADER) の矢印。先端は pts[0]、向きは pts[0] と違う最初の頂点から。最初の線分が矢印の大きさの 2 倍より短いときは、
 * AutoCAD と同じく矢印を描かない (QCAD の作者の説明「矢印の大きさが最初の線分の半分より大きいと矢印は消える」、DXF・DWG の決まり)。
 * 0.4060 までは長さ 1.8 の線に長さ 36 の矢印 (模型空間の寸法スタイルを用紙空間で使った引出線) を描き、landscape_plan の右に黒い大きな三角が出て、
 * その三角まで図枠に入れたので用紙もずれた */
export function leaderArrow(pts: Point2D[], size: number, block: string | null | undefined, props: EntityProperties): CadEntity[] {
  if (pts.length < 2) return [];
  let k = 1;
  while (k < pts.length - 1 && pts[k].x === pts[0].x && pts[k].y === pts[0].y) k++;
  if (Math.hypot(pts[k].x - pts[0].x, pts[k].y - pts[0].y) < 2 * size) return [];
  return annotArrow(pts[0], pts[k], size, block, props);
}

// GDT の字 (AutoCAD の gdt 書体の文字の割り当て) を Unicode の記号へ
const GDT: Record<string, string> = {
  a: '∠', b: '⟂', c: '▱', d: '⌓', e: '○', f: '∥', g: '⌭', h: '↗', i: '⌯', j: '⌖',
  k: '⌒', l: 'Ⓛ', m: 'Ⓜ', n: '⌀', p: 'Ⓟ', r: '◎', s: 'Ⓢ', t: '⌰', u: '⏤'
};
/** 【追加 0.977】文字の斜体の角度 (度) を -180〜180 にする。左へ傾けた文字は 360° から引いた角度 (-15° は 345°) で書かれる */
export function obliqueDeg(d: number) {
  if (!Number.isFinite(d)) return d;
  const r = ((d % 360) + 360) % 360;
  return r > 180 ? r - 360 : r;
}
function tolCellText(s: string) {
  // {\Fgdt;j} のような GDT 書体の部分は記号に、ほかの書式は外す
  let t = s.replace(/\{\\F[^;]*gdt[^;]*;([^}]*)\}/gi, (_m: string, x: string) => Array.from(x).map(ch => GDT[ch.toLowerCase()] || ch).join(''));
  t = t.replace(/\\[A-Za-z][^;\\{}]*;/g, '').replace(/[{}]/g, '');
  return t.replace(/%%[cC]/g, '⌀').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±');
}
/** 幾何公差 (TOLERANCE)。text の改行 (DXF の ^J、読んだ後は \n) が行、%%v が枠の区切り。height は文字の高さ (DIMTXT × DIMSCALE)、
 * gap は文字と枠のすき間 (DIMGAP × DIMSCALE)。ins が 1 行目の枠の左上、xdir が文の進む向き */
export function buildTolerance(text: string, ins: Point2D, xdir: Point2D, height: number, gap: number, props: EntityProperties): CadEntity[] {
  const h = height > 0 && Number.isFinite(height) ? height : 2.5;
  const g = gap > 0 && Number.isFinite(gap) ? gap : h * 0.25;
  // 【変更 0.977】向きが真上・真下 (x が 0) のとき、0.976 は ux を 1 にして 45° に傾いた大きな枠を描いた。長さ 0 のときだけ右向き
  const dl = Math.hypot(xdir.x, xdir.y), ux = dl > 0 ? xdir.x / dl : 1, uy = dl > 0 ? xdir.y / dl : 0;
  const vx = -uy, vy = ux;   // 上向き
  // 文字の向き (u) と上向き (v) で測った (a, b) を図面の点に
  const P = (a: number, b: number) => new Point2D(ins.x + ux * a + vx * b, ins.y + uy * a + vy * b);
  const rot = Math.atan2(uy, ux) * 180 / Math.PI;
  const rowH = h + 2 * Math.max(g, h * 0.5);
  const out: CadEntity[] = [];
  const rows = String(text || '').split(/\^J|\n|\r\n?/);
  let y = 0;
  for (const row of rows) {
    const cells = row.split(/%%v/i);
    if (!row.trim()) { y -= rowH; continue; }
    let x = 0;
    for (const c of cells) {
      const t = tolCellText(c);
      const w = Math.max(rowH, Array.from(t.trim()).length * h * 0.9 + 2 * g + h * 0.2);
      if (t.trim() || cells.length > 1) {
        const V = CadPolyline.Vertex;
        out.push(new CadPolyline([new V(P(x, y), 0), new V(P(x + w, y), 0), new V(P(x + w, y - rowH), 0), new V(P(x, y - rowH), 0)], true, props));
        if (t.trim()) {
          const mid = P(x + w / 2, y - rowH / 2);
          const tx = new CadText(mid, h, t.trim(), rot, 1, '', 4, 0, mid, props);
          tx.literal = true;
          out.push(tx);
        }
      }
      x += w;
    }
    y -= rowH;
  }
  return out;
}

export interface MLeaderLine { pts: Point2D[]; arrow: boolean; }
export interface MLeaderSpec {
  leaders: MLeaderLine[];
  arrowSize: number;
  arrowBlock?: string | null;
  spline?: boolean;          // 線の種類 (170) の 2 = スプライン
  lineColor?: CadColor | null;
  text?: { ins: Point2D; height: number; content: string; width: number; attachment: number; rotation: number; color?: CadColor | null } | null;
  block?: { name: string; ins: Point2D; sx: number; sy: number; rot: number } | null;
  color?: CadColor | null;
}
/** マルチ引出線 (MULTILEADER)。leaders の各線は先の点から順に (最後の点が着地点・折れの先まで入れてよい)。arrow が true なら最初の点に矢印。
 * text の rotation は度、block の rot も度 */
export function buildMLeader(m: MLeaderSpec, props: EntityProperties): CadEntity[] {
  const out: CadEntity[] = [];
  const lp = annotWithColor(props, m.lineColor || m.color || null);
  for (const l of m.leaders || []) {
    const pts = (l.pts || []).filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    if (pts.length < 2) continue;
    let done = false;
    if (m.spline && pts.length >= 3) {
      const fit = fromFitPointsRef(pts, null, null, false);
      if (fit) { out.push(new CadSpline(3, 0, fit.knots, fit.ctrl, pts, lp)); done = true; }
    }
    if (!done) out.push(new CadPolyline(pts.map(p => new CadPolyline.Vertex(p, 0)), false, lp));
    if (l.arrow) {
      let k = 1;
      while (k < pts.length - 1 && pts[k].x === pts[0].x && pts[k].y === pts[0].y) k++;
      out.push(...annotArrow(pts[0], pts[k], m.arrowSize, m.arrowBlock, lp));
    }
  }
  const t = m.text;
  if (t?.content && Number.isFinite(t.ins.x) && Number.isFinite(t.ins.y)) {
    const mt = new CadMtext(t.ins, t.height > 0 ? t.height : 2.5, t.content, t.rotation || 0, t.width > 0 ? t.width : 0, t.attachment >= 1 && t.attachment <= 9 ? t.attachment : 1, '', annotWithColor(props, t.color || m.color || null));
    out.push(mt);
  }
  const b = m.block;
  if (b?.name) out.push(new CadInsert(b.name, b.ins, b.sx || 1, b.sy || 1, b.rot || 0, annotWithColor(props, m.color || null)));
  return out;
}

/** 【追加 0.1214】MESH の線。辺があれば辺を、無ければ面の輪郭を描く (DXF は 0.971 から。DWG は 0.1214 から同じ組み立て)。
 * faces は「点の数, 番号…」の並び、edges は両端の番号を 2 つずつ */
export function buildMesh(pts: Point2D[], faces: number[], edges: number[], p: EntityProperties): CadEntity[] | null {
  const out: CadEntity[] = [];
  const V = CadPolyline.Vertex, ok = (k: number) => Number.isInteger(k) && k >= 0 && k < pts.length;
  if (edges.length >= 2) {
    for (let k = 0; k + 1 < edges.length; k += 2) {
      const a = edges[k], b = edges[k + 1];
      if (ok(a) && ok(b)) out.push(new CadLine(pts[a], pts[b], p));
    }
  } else {
    for (let k = 0; k < faces.length;) {
      const n = faces[k];
      const idx = faces.slice(k + 1, k + 1 + n).filter(ok);
      if (idx.length >= 2) out.push(new CadPolyline(idx.map(j => new V(pts[j], 0)), idx.length >= 3, p));
      k += 1 + Math.max(0, n);
    }
  }
  return out.length ? out : null;
}

/** 【追加 0.1214】OLE の枠 (左上 a・右下 b) と名前。中身は描けないので枠と「[OLE] 名前」(DXF は 0.971 から) */
export function buildOleFrame(a: Point2D, b: Point2D, name: string, p: EntityProperties): CadEntity[] | null {
  if (!(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(b.x) && Number.isFinite(b.y)) || a.x === b.x || a.y === b.y) return null;
  const V = CadPolyline.Vertex, h = Math.abs(a.y - b.y) * 0.06;
  return [new CadPolyline([new V(a, 0), new V(new Point2D(b.x, a.y), 0), new V(b, 0), new V(new Point2D(a.x, b.y), 0)], true, p),
    new CadText(new Point2D(Math.min(a.x, b.x) + h * 0.5, Math.max(a.y, b.y) - h * 1.5), h, "[OLE] " + (name || "OLE").replace(/[\x00-\x1f]/g, ""), 0, 1, "", 0, 0, null, p)];
}

/** 【追加 0.4144】形 (SHAPE) の印。形の絵は図面の外の形のファイル (.shx) にあるので描けない。挿入点から大きさ size の四角を、向き rotDeg で置く。
 * 「描けていない図形がここにある」ことを見せるだけの印 (読み取りの記録にも数を出す)。値が壊れていれば null */
export function buildShapeMark(ins: Point2D, size: number, rotDeg: number, p: EntityProperties): CadEntity[] | null {
  if (!(Number.isFinite(ins.x) && Number.isFinite(ins.y) && size > 0 && Number.isFinite(size))) return null;
  const a = (Number.isFinite(rotDeg) ? rotDeg : 0) * Math.PI / 180, c = Math.cos(a) * size, s = Math.sin(a) * size;
  const V = CadPolyline.Vertex, at = (u: number, v: number) => new Point2D(ins.x + u * c - v * s, ins.y + u * s + v * c);
  return [new CadPolyline([new V(at(0, 0), 0), new V(at(1, 0), 0), new V(at(1, 1), 0), new V(at(0, 1), 0)], true, p)];
}

/** 【追加 0.1222】MTEXT の背景 (DXF の 90・45・63・421、DWG の背景の印・倍率・色)。0.971 の DXF の塗りを DWG と分け合う形にした。
 * 印: 1 = 背景の色で塗る、2 = 図面の背景の色 (3 = 1 と 2。ezdxf の canvas・AutoCAD の「図面の背景色を使用」)、16 = 文字の枠 (R2018)。
 * 2 が立っていれば背景の色で隠す (CadWipeout)、1 だけなら fill の色で塗る (fill が無ければ 7)。0.1221 までは DXF の 3 を色 7 で塗った。
 * 16 は枠を文字の色で引く (0.1221 までは引かなかった)。文字の範囲は、幅は 41 (無ければ字数から見積もる)、高さは行の数 × 行送り
 * (文字の高さの 5/3) で見積もる。塗りの枠は scale (既定 1.5) 倍に広げ、文字の枠は倍率 1 (仕様書の MTEXT の 45「1.5 = default」)。
 * 背景が無ければ null */
export function mtextBackground(mt: CadMtext, flags: number, scale: number, fill: CadColor | null, p: EntityProperties): CadEntity[] | null {
  if (!(flags & 19) || !(mt.h > 0)) return null;
  const lines = mt.plainText().split('\n');
  // 【変更 0.3434】行の数は折り返し (幅 41) を入れて数える (描く側と同じ組み版。字の幅は見積もり)
  const n = mt.refW > 0 ? Math.max(lines.length, layoutMtext(mt.paragraphs(), { h: mt.h, width: mt.refW, spacing: 1, hAlign: 1, measure: estimateMeasure }).lines) : lines.length;
  // 【変更 0.5221】いちばん長い行は 1 つずつ比べて取る。Math.max(...並び) は行が十数万を超えると RangeError になり、図面の読み込みが止まった
  let longest = 0;
  if (!(mt.refW > 0)) for (const l of lines) { let n = 0; for (const _ of l) n++; if (n > longest) longest = n; }
  const h = mt.h, W = mt.refW > 0 ? mt.refW : longest * h * 0.8;
  const H = h + (n - 1) * h * 5 / 3 * (mt.spacing || 1);
  const ap = mt.ap >= 1 && mt.ap <= 9 ? mt.ap : 1, col = (ap - 1) % 3, row = Math.floor((ap - 1) / 3);
  const a = (mt.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), o = mt.pos;
  const box = (mg: number) => {
    const x0 = -col * W / 2 - mg, x1 = x0 + W + 2 * mg, y1 = row * H / 2 + mg, y0 = y1 - H - 2 * mg;
    const f = mt.back ? -1 : 1;
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([u, v0]) => { const v = v0 * f; return new Point2D(o.x + u * c - v * s, o.y + u * s + v * c); });
  };
  // 【追加 0.3434】段組みは段ごとの枠 (幅は段の幅、高さは段の高さ・図形の高さ)。固定の段の続き (colH) は図形の高さで塗る。字の無い続きの段は塗らない
  const cs = mt.cols;
  const boxes: Array<(mg: number) => Point2D[]> = [];
  if (!lines.join('').trim()) return null;
  if (cs && cs.type > 0 && cs.width > 0) {
    const cnt = Math.min(Math.max(1, cs.count || cs.heights.length || 1), 1000);
    for (let i = 0; i < cnt; i++) {
      const ch = cs.heights.length ? cs.heights[Math.min(i, cs.heights.length - 1)] : (mt.defH || H);
      const x0c = i * (cs.width + cs.gutter);
      boxes.push(mg => [[x0c - mg, -ch - mg], [x0c + cs.width + mg, -ch - mg], [x0c + cs.width + mg, mg], [x0c - mg, mg]].map(([u, v]) => new Point2D(o.x + u * c - v * s, o.y + u * s + v * c)));
    }
  } else if (mt.colH && mt.colH > 0) {
    const ch = mt.colH;
    boxes.push(mg => [[-mg, -ch - mg], [W + mg, -ch - mg], [W + mg, mg], [-mg, mg]].map(([u, v]) => new Point2D(o.x + u * c - v * s, o.y + u * s + v * c)));
  } else boxes.push(box);
  const out: CadEntity[] = [];
  if (flags & 3) {
    const mg = Math.max(0, (scale > 0 ? scale : 1.5) - 1) * h;
    for (const bx of boxes) {
      const b = bx(mg);
      if (flags & 2) out.push(new CadWipeout(b, false, p));
      else {
        const hb = new CadHatch([b], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, EntityProperties.of(p.handle, p.layerName, fill || CadColor.byIndex(7), '', p.lineWeightMm));
        hb.opaque = true;   // 【追加 0.3435】背景は下を隠す (0.3434 までは 30% の薄さ)
        out.push(hb);
      }
    }
  }
  out.push(mt);
  if (flags & 16) {
    const V = CadPolyline.Vertex;
    for (const bx of boxes) out.push(new CadPolyline(bx(0).map(q => new V(q, 0)), true, p));
  }
  return out;
}

/** 【追加 0.1224】円弧に沿う文字 (ARCALIGNEDTEXT、Express Tools の ARCTEXT) の値 */
export interface ArcTextSpec {
  text: string; center: Point2D; radius: number; startDeg: number; endDeg: number;
  height: number; wf: number; charSp: number; offArc: number; offRight: number; offLeft: number;
  reverse: boolean; direction: number; align: number; position: number; style: string;
}

/** 1 文字の幅のおおよそ (文字の高さに対する比)。書体の幅は読み取りの時に分からないので、置く位置の見積もりだけに使う。
 * 文字は中央揃えで置くので、描くときの幅はレンダラーが実際の書体で決める */
function arcCharW(ch: string): number {
  const c = ch.codePointAt(0) || 0;
  if (c >= 0x1100 && !(c >= 0xFF61 && c <= 0xFF9F)) return 1.0;   // 全角
  if (ch === ' ') return 0.35;
  if (/[iIl1.,:;!|'`()\[\]]/.test(ch)) return 0.3;
  if (/[-ｰ]/.test(ch) || (c >= 0xFF61 && c <= 0xFF9F)) return 0.45;
  if (/[A-Z]/.test(ch) || /[mwMW@%]/.test(ch)) return 0.75;
  return 0.6;
}

/** 円弧に沿う文字を 1 文字ずつの CadText にする。
 * 71 の向き: 1 = 外向き (文字の上が円の外、時計回りに読む)、2 = 内向き (上が中心、反時計回りに読む)。
 * 73 の位置: 1 = 凸の側 (円弧の外)、2 = 凹の側 (円弧の内)。72 の揃え: 1 = 円弧いっぱい、2 = 読み始めの端、3 = 読み終わりの端、4 = 中央。
 * 0 (値なし) は ODA の書き出しの代理図形 (向き 内向き・円弧の上・読み始めの端) に合わせる */
export function buildArcText(s: ArcTextSpec, props: EntityProperties): CadText[] {
  const chars = Array.from(s.text.replace(/[\x00-\x1f]/g, ''));
  if (!chars.length || !(s.radius > 0) || !(s.height > 0) || !Number.isFinite(s.radius + s.height)) return [];
  if (s.reverse) chars.reverse();
  const h = s.height, wf = s.wf > 0 ? s.wf : 1;
  const outward = s.direction === 1;
  // 文字の下の線 (基線) の半径。外向きは上が外、内向きは上が中心
  const off = Math.max(0, s.offArc || 0);
  let rb = s.radius;
  if (s.position === 1) rb = outward ? s.radius + off : s.radius + off + h;
  else if (s.position === 2) rb = outward ? s.radius - off - h : s.radius - off;
  if (!(rb > 0)) rb = s.radius;
  const D = Math.PI / 180;
  let a0 = s.startDeg * D, a1 = s.endDeg * D;
  // 【修正 0.10051】とても大きな角度・無限大 (壊れた値) は 2π で割った余りにする。0.10041 までは下の繰り返しが終わらず、
  //   ARCALIGNEDTEXT の始めの角度が 1e300 などの DXF・DWG で読み込みが止まった (乱数の DXF の試験で見つけた)
  if (!(Math.abs(a0) < 1e9 && Math.abs(a1) < 1e9)) { a0 %= 2 * Math.PI; a1 %= 2 * Math.PI; }
  while (a1 <= a0) a1 += 2 * Math.PI;
  const span = (a1 - a0) * rb;   // 円弧に沿う長さ (基線)
  const ws = chars.map(ch => arcCharW(ch) * h * wf);
  const sp = Number.isFinite(s.charSp) ? s.charSp : 0;
  const total = ws.reduce((t, w) => t + w, 0) + sp * (chars.length - 1);
  const lo = Math.max(0, s.offLeft || 0), ro = Math.max(0, s.offRight || 0);
  const room = span - lo - ro;
  // 読み始めからの長さ。外向きは終わりの角度から時計回り、内向きは始めの角度から反時計回り
  let start = lo, gap = sp;
  if (s.align === 1 && chars.length > 1 && room > 0) gap = sp + (room - total) / (chars.length - 1);
  else if (s.align === 1 && room > 0) start = lo + (room - total) / 2;
  else if (s.align === 3) start = span - ro - total;
  else if (s.align === 4) start = lo + (room - total) / 2;
  const out: CadText[] = [];
  let d = start;
  chars.forEach((ch, i) => {
    const mid = d + ws[i] / 2;
    d += ws[i] + gap;
    if (ch === ' ') return;
    const ang = outward ? a1 - mid / rb : a0 + mid / rb;
    const pt = new Point2D(s.center.x + rb * Math.cos(ang), s.center.y + rb * Math.sin(ang));
    const rot = (ang / D) + (outward ? -90 : 90);
    out.push(new CadText(pt, h, ch, rot, wf, s.style, 1, 0, pt, false, props));
  });
  return out;
}

/** 【追加 0.1225】下敷き (PDF・DWF・DGN の UNDERLAY) の枠と名前。中身は図面の外のファイルなので描けない。
 * clip は下敷きの座標の切り抜きの点 (2 点なら対角の長方形)。無ければ名前だけを挿入点に置く。0.971 の DXF の読み取りから移した */
export function buildUnderlay(type: string, ins: Point2D, sx: number, sy: number, rotDeg: number, clip: Point2D[], file: string, p: EntityProperties): CadEntity[] {
  const a = rotDeg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const T = (q: Point2D) => new Point2D(ins.x + (q.x * sx) * c - (q.y * sy) * s, ins.y + (q.x * sx) * s + (q.y * sy) * c);
  let pts = clip;
  if (pts.length === 2) { const [q0, q1] = pts; pts = [q0, new Point2D(q1.x, q0.y), q1, new Point2D(q0.x, q1.y)]; }
  const label = '[' + type.replace('UNDERLAY', '') + '] ' + (file ? String(file).split(/[\\/]/).pop() : '');
  const out: CadEntity[] = [];
  const h = Math.max(Math.abs(sy), 1e-9) * 0.2;
  if (pts.length >= 3) {
    const w = pts.map(T);
    out.push(new CadPolyline(w.map(q => new CadPolyline.Vertex(q, 0)), true, p));
    let y0 = Infinity, x0 = Infinity, y1 = -Infinity;
    for (const q of w) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const th = (y1 - y0) * 0.04;
    if (th > 0) out.push(new CadText(new Point2D(x0 + th * 0.5, y1 - th * 1.5), th, label, 0, 1, "", 0, 0, null, p));
  } else out.push(new CadText(ins, h, label, rotDeg, 1, "", 0, 0, null, p));
  return out;
}
/** 【追加 0.3434】【変更 0.8205 DxfReader から移し、DWG の拡張データでも使う】MTEXT の段組み。R2007 以降は 75 (種類 0 無し・1 固定・2 動的)・76 (数)・78 (逆向き)・79 (高さを自動)・48 (段の幅)・
 * 49 (段の間)・50 (段の高さ) の並び (101 の後は埋め込みの物なので読まない)。R2000 は拡張データ ACAD の
 * ACAD_MTEXT_COLUMN_INFO_BEGIN の後の「1070 番号・値」の組。図形の高さ (46) も R2000 は ACAD_MTEXT_DEFINED_HEIGHT_BEGIN の後 */
/** 【変更 0.10855】段組みの読み (前半) と、MTEXT に付ける所 (後半 applyMtextColumns) に分けた。DXF の読みは rust/kernels の cad_annot.rs の
 *  mtext_cols (DxfReader.mtextOf)。ここの前半は DWG の拡張データ (dwg-base.ts) のためだけに残す (DWG の読みも Rust に移したら消す) */
export interface MtextColRead { seen: boolean; c: { type: number; count: number; width: number; gutter: number; heights: number[]; auto: boolean; reversed?: boolean }; defH: number; links: string[] }
export function mtextColumnsOf(codes: { code: number; value: string }[], mt: CadMtext, linkMap: Map<string, { width: number; defH: number }> | null | undefined, handle?: string, defH0 = NaN) {
  applyMtextColumns(readMtextColumns(codes, defH0), mt, linkMap, handle);
}
function readMtextColumns(codes: { code: number; value: string }[], defH0: number): MtextColRead {
  const c: { type: number; count: number; width: number; gutter: number; heights: number[]; auto: boolean; reversed?: boolean } = { type: 0, count: 0, width: 0, gutter: 0, heights: [], auto: false };
  let defH = defH0, seen = false;   // 【変更 0.8205】defH0: DWG の図形が持つ決めた高さ
  const put = (code: number, v: number) => {
    if (!Number.isFinite(v)) return;
    if (code === 75) { c.type = v; seen = true; }
    else if (code === 76) c.count = v;
    else if (code === 78) c.reversed = v !== 0;
    else if (code === 79) c.auto = v !== 0;
    else if (code === 48) c.width = v;
    else if (code === 49) c.gutter = v;
    else if (code === 50) c.heights.push(v);
    else if (code === 46) defH = v;
  };
  let after75 = false, hCount = false;
  for (let i = 0; i < codes.length; i++) {
    const gc = codes[i], code = gc.code;
    if (code === 101) {
      // R2018 からは段組みを埋め込みの物 (101 Embedded Object) に書く: 71 種類・72 段の数・44 段の幅・45 間・73 高さ自動・74 逆向き・
      //   41 段の高さ (自動のとき)・46 段ごとの高さ (ezdxf の load_columns_from_embedded_object と同じ)
      if (seen) break;
      for (let k = i + 1; k < codes.length && codes[k].code !== 1001; k++) {
        const v = parseFloat(codes[k].value), cc = codes[k].code;
        if (!Number.isFinite(v)) continue;
        if (cc === 71) { c.type = v; seen = true; }
        else if (cc === 72) c.count = v;
        else if (cc === 44) c.width = v;
        else if (cc === 45) c.gutter = v;
        else if (cc === 73) c.auto = v !== 0;
        else if (cc === 74) c.reversed = v !== 0;
        else if (cc === 46) c.heights.push(v);
        else if (cc === 41 && v > 0 && !(defH > 0)) defH = v;
      }
      break;
    }
    if (code === 1000 && /^ACAD_MTEXT_(COLUMN_INFO|DEFINED_HEIGHT)_BEGIN$/.test(gc.value.trim())) {
      for (let k = i + 1; k + 1 < codes.length && codes[k].code !== 1000 && codes[k].code !== 1001; k += 2) {
        if (codes[k].code !== 1070) break;
        const n = parseInt(codes[k].value);
        if (n === 50 && codes[k + 1].code === 1070) {   // 段の高さの数 (後ろに 1040 の高さが続く)
          k += 2;
          while (k < codes.length && codes[k].code === 1040) { put(50, parseFloat(codes[k].value)); k++; }
          k -= 2;
          continue;
        }
        put(n, parseFloat(codes[k + 1].value));
      }
      continue;
    }
    if (code === 46) defH = parseFloat(gc.value);
    if (code === 75) after75 = true;
    // 50 は最初が段の高さの数、その後ろが高さ (仕様書「this code is followed by a column count, and then the number of column heights」)
    if (after75 && code === 50 && !hCount) { hCount = true; continue; }
    if (after75 && (code === 75 || code === 76 || code === 78 || code === 79 || code === 48 || code === 49 || code === 50)) put(code, parseFloat(gc.value));
  }
  // R2000・R2007 の段組みは、続きの段を別の MTEXT (ACAD_MTEXT_COLUMNS の 1005) に分けて書くことがある。そのときは自分の字は
  //   1 段目だけなので段に分けず段の幅で折り、続きの MTEXT も段の幅で折る (41 には全体の幅が入っている)。分けるのは固定の段 (75 = 1)
  const links: string[] = [];
  for (let i = 0; i < codes.length; i++) {
    if (codes[i].code !== 1000 || codes[i].value.trim() !== 'ACAD_MTEXT_COLUMNS_BEGIN') continue;
    for (let k = i + 1; k < codes.length && codes[k].code !== 1000 && codes[k].code !== 1001; k++) if (codes[k].code === 1005) links.push(codes[k].value.trim().toUpperCase());
  }
  return { seen, c, defH, links };
}
/** 【追加 0.10855】読んだ段組みを MTEXT に付ける (続きの段の MTEXT へ段の幅を渡す linkMap も) */
export function applyMtextColumns(r: MtextColRead, mt: CadMtext, linkMap: Map<string, { width: number; defH: number }> | null | undefined, handle?: string) {
  const { seen, c, links } = r;
  let defH = r.defH;
  const own = linkMap?.get(String(handle ?? mt._props?.handle ?? '').toUpperCase());
  if (own) { mt.refW = own.width; if (own.defH > 0 && !(defH > 0)) defH = own.defH; if (defH > 0) mt.colH = defH; }
  if (links.length && seen && c.type === 1 && c.width > 0) {   // 動的な段 (2) は自分が全部の字を持つ (続きの MTEXT は空)
    mt.refW = c.width;
    for (const h of links) linkMap?.set(h, { width: c.width, defH: Number.isFinite(defH) ? defH : 0 });
    if (Number.isFinite(defH) && defH > 0) { mt.defH = defH; mt.colH = defH; }
    return;
  }
  if (seen && c.type > 0 && c.width > 0) {
    if (c.type === 2 && !(c.count > 0)) c.count = Math.max(1, c.heights.length);
    // 動的な段で高さを自動にしないときは、段ごとの高さ (50) を使う。固定の段は図形の高さ (46) で区切る
    if (c.type === 1) { c.auto = true; }
    mt.cols = c;
  }
  if (Number.isFinite(defH) && defH > 0) mt.defH = defH;
}
