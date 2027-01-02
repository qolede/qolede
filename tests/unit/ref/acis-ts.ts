// 【追加 0.9481】0.9480 までの TypeScript の ACIS の読み取りを凍結したもの (wasm-kernels-9481.test.ts が新しい版と比べる)。import の置き場以外そのまま。
// 【追加 0.1089】ACIS (3D のソリッド・リージョン・ボディ・サーフェスの形の中身) を読み、上から見た辺 (ワイヤーフレーム) を描く。
// 0.1088 までは「描けない 3D のソリッド」と数えるだけで、何も描かなかった。
// 形の中身は 2 通り:
//   ・SAT (文字): R2000〜R2010 の DWG (版 1) と DXF の 1・3。文字は 0x21〜0x7E を 0x9F から引いて隠してある (タブは空白)
//   ・SAB (バイナリ): R2007〜R2010 の DWG (版 2) と、R2013 以降の DXF の ACDSDATA (ASM_Data)。頭は "ACIS BinaryFile" か "ASM BinaryFile"
// どちらも「記録」(型の名前・値の並び・終わり) の列で、記録どうしは番号 ($n) で指し合う。ここでは辺 (edge) を拾い、
// 両端の頂点 (vertex → point) と曲線 (straight・ellipse・intcurve の B スプライン) から線・円弧・折れ線を作る。
// 立体の変換 (body → transform) を当て、上から見た (X・Y) 図形にする。面の網掛けや隠れ線は描かない (AutoCAD の 2D ワイヤーフレームの表示)。
// 並びは acadrust 0.6.9 (MPL-2.0) の src/entities/acis (sab.rs の札の表・parser.rs の頭の行) と acad-ts 3.10 (MIT) の
// DwgObjectReader._readModelerGeometry、ODA の DWG 仕様書 5.4.1 の 3DSOLID で確かめた。コードは写していない。
import { CAD_ACIS_BYTES, CAD_ACIS_EDGES, CAD_ACIS_RECORDS, CAD_ACIS_SPLINE_CTRL, CAD_ACIS_SPLINE_KNOTS } from '../../../src/common/limits';
import { CadArc, CadCircle, CadEntity, CadLine, CadPolyline, EntityProperties, Point2D } from '../../../src/cad-engine/common/model';

/** 記録の値: p = 指す番号、n = 数、i = 名前 (forward・I・{ など)、s = 文字 */
type AcisTok = { k: 'p'; v: number } | { k: 'n'; v: number } | { k: 'i'; v: string } | { k: 's'; v: string };
/** 【変更 0.8321】b は型の名前の最後の部分 (base)。指す先を探すたびに文字を切り出さないよう、作るときに 1 度だけ求める */
interface AcisRec { type: string; toks: AcisTok[]; b: string; no: number }
/** 型の名前の最後の部分 (straight-curve → curve、tedge-edge → edge) */
const base = (t: string) => t.slice(t.lastIndexOf('-') + 1);
/** 【変更 0.8321】recs は並びの順の記録 (no が番号)、at は番号から記録を引く。SAB は番号が 0 からの連番なので、Map でなく配列の添字で引く */
export interface AcisDoc { version: number; recs: AcisRec[]; at: (p: number) => AcisRec | undefined; binary: boolean }

/** SAT の隠した文字を戻す (DXF の 1・3、DWG の版 1 の塊) */
export function acisReveal(s: string) {
  let o = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    o += c > 0x20 && c < 0x7f ? String.fromCharCode(0x9f - c) : c === 9 ? ' ' : s[i];
  }
  return o;
}

const ascii = (u: Uint8Array, a: number, n: number) => { let s = ''; for (let i = 0; i < n && a + i < u.length; i++) s += String.fromCharCode(u[a + i]); return s; };

/** バイト列が SAB (バイナリ) か */
export function isSab(u: Uint8Array) {
  const h = ascii(u, 0, 15);
  return h === 'ACIS BinaryFile' || h.startsWith('ASM BinaryFile');
}

/** SAT・SAB を読む。読めなければ null */
export function parseAcis(u: Uint8Array | string): AcisDoc | null {
  if (typeof u !== 'string') {
    if (u.length > CAD_ACIS_BYTES) throw new RangeError('ACIS が大きすぎる (' + u.length + ' バイト)');
    if (isSab(u)) return parseSab(u);
    let s = '';
    for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, Math.min(u.length, i + 8192)));
    u = s;
  }
  if (u.length > CAD_ACIS_BYTES) throw new RangeError('ACIS が大きすぎる (' + u.length + ' 文字)');
  return parseSat(u);
}

// ---------------------------------------------------------------------------------------------------------------
/** SAT (文字) を読む */
export function parseSat(text: string): AcisDoc | null {
  const lines = text.split(/\r?\n/);
  const head = (lines[0] || '').trim().split(/\s+/);
  const version = parseInt(head[0], 10);
  if (!Number.isFinite(version)) return null;
  // 頭の行 (製品の名前・単位と許容差) を飛ばす。記録の行は名前か「-番号 名前」で始まる
  let li = 1;
  while (li < lines.length && li < 6) {
    const t = lines[li].trim();
    if (!t) { li++; continue; }
    const first = t.split(/\s+/)[0];
    if (/^[A-Za-z]/.test(first) || (/^-\d+$/.test(first) && /^-\d+\s+[A-Za-z]/.test(t))) break;
    li++;
  }
  const s = lines.slice(li).join('\n');
  const recs = new Map<number, AcisRec>();
  let i = 0, idx = 0, cur: AcisRec | null = null, pendingIndex: number | null = null;
  const n = s.length;
  // 空白 (空白・改行・タブ) か
  const isWs = (c: number) => c === 32 || c === 10 || c === 13 || c === 9;
  while (i < n) {
    const c = s.charCodeAt(i);
    if (isWs(c)) { i++; continue; }
    if (c === 35) {   // '#'
      if (cur) { cur.no = pendingIndex !== null ? pendingIndex : idx; recs.set(cur.no, cur); idx = cur.no + 1; }
      cur = null; pendingIndex = null; i++;
      if (recs.size > CAD_ACIS_RECORDS) throw new RangeError('ACIS の記録が多すぎる');
      continue;
    }
    if (c === 36) {   // '$'
      let j = i + 1;
      while (j < n && /[-\d]/.test(s[j])) j++;
      if (cur) cur.toks.push({ k: 'p', v: parseInt(s.slice(i + 1, j), 10) });
      i = j; continue;
    }
    if (c === 64) {   // '@' 長さ付きの文字
      let j = i + 1;
      while (j < n && s.charCodeAt(j) >= 48 && s.charCodeAt(j) <= 57) j++;
      const len = parseInt(s.slice(i + 1, j), 10) || 0;
      const st = j + 1;
      if (cur) cur.toks.push({ k: 's', v: s.slice(st, st + len) });
      i = st + len; continue;
    }
    let j = i;
    while (j < n && !isWs(s.charCodeAt(j)) && s.charCodeAt(j) !== 35) j++;
    const w = s.slice(i, j);
    i = j;
    if (!cur) {
      if (/^-\d+$/.test(w)) { pendingIndex = -parseInt(w, 10); continue; }
      if (/^End-of-(ACIS|ASM)-data/.test(w)) break;
      cur = { type: w, toks: [], b: base(w), no: -1 };
      continue;
    }
    if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(w)) cur.toks.push({ k: 'n', v: parseFloat(w) });
    else cur.toks.push({ k: 'i', v: w });
  }
  return { version, recs: [...recs.values()], at: p => recs.get(p), binary: false };
}

// ---------------------------------------------------------------------------------------------------------------
/** SAB (バイナリ) を読む。札 (1 バイト) の後に値が続く */
export function parseSab(u: Uint8Array): AcisDoc | null {
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let pos = 15;
  // need は残りが k バイトあるか見る (無ければ例外)。u32 はリトルエンディアンの 4 バイトの数を読んで進む
  const need = (k: number) => { if (pos + k > u.length) throw new RangeError('SAB の終わりを越えた'); };
  const u32 = () => { need(4); const v = dv.getUint32(pos, true); pos += 4; return v; };
  const version = u32();
  u32(); u32(); u32();   // 記録の数・体の数・履歴の旗
  /** 値を 1 つ読む。記録の終わりは null */
  // 【変更 0.8321】短い文字 (型の名前・forward などの名前) は同じものが何千回も出るので、バイトの並びから前に作った文字を引いて使い回す
  const pool = new Map<number, string>();
  const str = (len: number) => {
    need(len);
    let v: string | undefined;
    if (len <= 48) {
      let h = len;
      for (let i = 0; i < len; i++) h = (Math.imul(h, 31) + u[pos + i]) | 0;
      v = pool.get(h);
      if (v !== undefined && v.length === len) { for (let i = 0; i < len; i++) if (v.charCodeAt(i) !== u[pos + i]) { v = undefined; break; } }
      else v = undefined;
      if (v === undefined) { v = ascii(u, pos, len); if (pool.size < 4096) pool.set(h, v); }
    } else v = ascii(u, pos, len);
    pos += len;
    return v;
  };
  const tok = (out: AcisTok[]): boolean => {
    need(1);
    const t = u[pos++];
    switch (t) {
      case 0x02: need(1); out.push({ k: 'n', v: dv.getInt8(pos) }); pos += 1; return true;
      case 0x03: need(2); out.push({ k: 'n', v: dv.getInt16(pos, true) }); pos += 2; return true;
      case 0x04: case 0x15: need(4); out.push({ k: 'n', v: dv.getInt32(pos, true) }); pos += 4; return true;
      case 0x05: need(4); out.push({ k: 'n', v: dv.getFloat32(pos, true) }); pos += 4; return true;
      case 0x06: need(8); out.push({ k: 'n', v: dv.getFloat64(pos, true) }); pos += 8; return true;
      case 0x07: { need(1); const l = u[pos++]; out.push({ k: 's', v: str(l) }); return true; }
      case 0x08: { need(2); const l = dv.getUint16(pos, true); pos += 2; out.push({ k: 's', v: str(l) }); return true; }
      case 0x09: case 0x12: { const l = u32(); out.push({ k: 's', v: str(l) }); return true; }
      case 0x0a: out.push({ k: 'i', v: 'F' }); return true;
      case 0x0b: out.push({ k: 'i', v: 'T' }); return true;
      case 0x0c: need(4); out.push({ k: 'p', v: dv.getInt32(pos, true) }); pos += 4; return true;
      case 0x0d: case 0x0e: { need(1); const l = u[pos++]; out.push({ k: 'i', v: str(l) }); return true; }
      case 0x0f: out.push({ k: 'i', v: '{' }); return true;
      case 0x10: out.push({ k: 'i', v: '}' }); return true;
      case 0x11: return false;
      case 0x13: case 0x14: need(24); for (let k = 0; k < 3; k++) out.push({ k: 'n', v: dv.getFloat64(pos + 8 * k, true) }); pos += 24; return true;
      case 0x16: need(16); for (let k = 0; k < 2; k++) out.push({ k: 'n', v: dv.getFloat64(pos + 8 * k, true) }); pos += 16; return true;
      case 0x17: need(8); out.push({ k: 'n', v: Number(dv.getBigInt64(pos, true)) }); pos += 8; return true;
      default: throw new RangeError('SAB の知らない札 (0x' + t.toString(16) + ')');
    }
  };
  // 頭: 文字 3 つ (製品・版・日付) と、許容差 2〜3 つ
  const head: AcisTok[] = [];
  for (let k = 0; k < 3; k++) tok(head);
  while (pos < u.length && u[pos] === 0x06) tok(head);
  const recs: AcisRec[] = [];
  while (pos < u.length) {
    // 型の名前: 0x0E の前置き (straight- など) が続き、0x0D で終わる
    const parts: string[] = [];
    for (;;) {
      need(1);
      const t = u[pos];
      if (t !== 0x0d && t !== 0x0e) break;
      pos++;
      need(1);
      const l = u[pos++];
      parts.push(str(l));
      if (t === 0x0d) break;
    }
    if (!parts.length) break;   // 記録の頭でない (終わりの印など)
    const type = parts.length === 1 ? parts[0] : parts.join('-');
    if (type.startsWith('End') && /^End(-of)?(-ACIS|-ASM)?/.test(type)) break;   // 【変更 0.8321】先に頭の字を見る (正規表現は終わりの記録だけ)
    const rec: AcisRec = { type, toks: [], b: base(type), no: recs.length };
    while (tok(rec.toks)) { /* 記録の終わりまで */ }
    recs.push(rec);
    if (recs.length > CAD_ACIS_RECORDS) throw new RangeError('ACIS の記録が多すぎる');
  }
  return { version, recs, at: p => (p >= 0 ? recs[p] : undefined), binary: true };
}

// ---------------------------------------------------------------------------------------------------------------
type V3 = [number, number, number];
/** 最後の指す番号より後ろの数 (point・ellipse-curve などの形の値。v7 からの履歴の -1 はその前にある) */
function tailNums(r: AcisRec) {
  let last = -1;
  for (let i = 0; i < r.toks.length; i++) if (r.toks[i].k === 'p') last = i;
  const out: number[] = [];
  for (let i = last + 1; i < r.toks.length; i++) { const t = r.toks[i]; if (t.k === 'n') out.push(t.v); else if (t.k === 'i' && (t.v === '{' || t.v === '}')) break; }
  return out;
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/** 立体の変換 (行ごとの 3×3・移動・倍率)。点は行ベクトルで p・A × 倍率 + t */
interface Xf { a: number[]; t: V3; s: number }
const xfPt = (x: Xf | null, p: V3): V3 => {
  if (!x) return p;
  const { a, t, s } = x;
  return [(p[0] * a[0] + p[1] * a[3] + p[2] * a[6]) * s + t[0], (p[0] * a[1] + p[1] * a[4] + p[2] * a[7]) * s + t[1], (p[0] * a[2] + p[1] * a[5] + p[2] * a[8]) * s + t[2]];
};
const xfDir = (x: Xf | null, d: V3): V3 => {
  if (!x) return d;
  const { a, s } = x;
  return [(d[0] * a[0] + d[1] * a[3] + d[2] * a[6]) * s, (d[0] * a[1] + d[1] * a[4] + d[2] * a[7]) * s, (d[0] * a[2] + d[1] * a[5] + d[2] * a[8]) * s];
};

/** B スプライン (de Boor)。knots は重なりを広げた列、ctrl は [x,y,z,w] */
function bsplineAt(deg: number, knots: number[], ctrl: number[][], t: number): V3 {
  const n = ctrl.length - 1;
  let k = deg;
  while (k < n && t >= knots[k + 1]) k++;
  const d = [];
  for (let j = 0; j <= deg; j++) { const c = ctrl[k - deg + j]; d.push([c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]]); }
  for (let r = 1; r <= deg; r++) {
    for (let j = deg; j >= r; j--) {
      const i = k - deg + j, den = knots[i + deg - r + 1] - knots[i];
      const a = den === 0 ? 0 : (t - knots[i]) / den;
      for (let q = 0; q < 4; q++) d[j][q] = (1 - a) * d[j - 1][q] + a * d[j][q];
    }
  }
  const w = d[deg][3] || 1;
  return [d[deg][0] / w, d[deg][1] / w, d[deg][2] / w];
}

/** intcurve の記録から B スプライン (nubs・nurbs) を読み、点の列にする。読めなければ null */
function intcurvePoints(r: AcisRec): V3[] | null {
  const t = r.toks;
  const at = t.findIndex(x => (x.k === 'i' || x.k === 's') && (x.v === 'nubs' || x.v === 'nurbs'));
  if (at < 0) return null;
  const rational = (t[at].v as string) === 'nurbs';
  /** 次数の後の閉じ方 (open・closed・periodic) は、SAT では名前、SAB では列挙の数のことがある。skipEnum はその数を飛ばす */
  const attempt = (skipEnum: boolean): V3[] | null => {
    let i = at + 1;
    const num = () => {
      while (i < t.length && t[i].k !== 'n') { const x = t[i]; if (x.k === 'p' || (x.k === 'i' && (x.v === '{' || x.v === '}'))) return NaN; i++; }
      return i < t.length ? (t[i++].v as number) : NaN;
    };
    const deg = num();
    if (skipEnum) num();
    const nk = num();
    if (!(Number.isInteger(deg) && deg >= 1 && deg <= 25 && Number.isInteger(nk) && nk >= 2 && nk <= CAD_ACIS_SPLINE_KNOTS)) return null;
    const knots: number[] = [];
    let total = 0;
    for (let k = 0; k < nk; k++) {
      const kv = num(), m = num();
      if (!Number.isFinite(kv) || !(Number.isInteger(m) && m >= 1 && m <= deg + 1)) return null;
      if (knots.length && kv < knots[knots.length - 1]) return null;
      for (let q = 0; q < m; q++) knots.push(kv);
      total += m;
    }
    // ACIS の端の節点の重なりは次数と同じ (一般の B スプラインより 1 つ少ない)。両端に 1 つずつ足す
    const full = [knots[0], ...knots, knots[knots.length - 1]];
    const nc = total - deg + 1;
    if (!(nc >= deg + 1 && nc <= CAD_ACIS_SPLINE_CTRL)) return null;
    const ctrl: number[][] = [];
    for (let k = 0; k < nc; k++) {
      const x = num(), y = num(), z = num(), w = rational ? num() : 1;
      if (![x, y, z, w].every(Number.isFinite)) return null;
      ctrl.push([x, y, z, w]);
    }
    const t0 = full[deg], t1 = full[full.length - deg - 1];
    if (!(t1 > t0)) return null;
    const seg = Math.min(4000, Math.max(16, (nk - 1) * 12));
    const out: V3[] = [];
    for (let k = 0; k <= seg; k++) out.push(bsplineAt(deg, full, ctrl, t0 + (t1 - t0) * k / seg));
    return out;
  };
  // 次数の次が数なら、まず列挙を飛ばして読む (SAB)。名前なら num() がそのまま飛ばす
  let j = at + 1;
  while (j < t.length && t[j].k !== 'n') j++;
  const enumNext = j + 1 < t.length && t[j + 1].k === 'n' && !t.slice(at + 1, j + 1).some(x => x.k === 'i' && /^(open|closed|periodic)$/.test(x.v as string));
  return (enumNext ? attempt(true) : null) || attempt(false);
}

/** 点の列から、a に近い所から b に近い所までを切り出す (曲線の向きによらない) */
function cutBetween(pts: V3[], a: V3, b: V3, closed: boolean): V3[] {
  if (closed) return pts;
  // 【変更 0.8321】距離の 2 乗で比べる (Math.hypot と差の配列を点ごとに作らない。いちばん近い点は同じ)
  const near = (p: V3) => {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < pts.length; i++) { const q = pts[i], dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], d = dx * dx + dy * dy + dz * dz; if (d < bd) { bd = d; bi = i; } }
    return bi;
  };
  const i0 = near(a), i1 = near(b);
  if (i0 === i1) return [a, b];
  const part = i0 <= i1 ? pts.slice(i0, i1 + 1) : pts.slice(i1, i0 + 1).reverse();
  part[0] = a; part[part.length - 1] = b;
  return part;
}

/** ACIS の辺を上から見た図形にする。props は元の図形 (色・画層) のもの。辺の無い立体 (球など) は空の配列 */
export function acisWireframe(doc: AcisDoc, props: EntityProperties): CadEntity[] {
  const recs = doc.recs, get = doc.at;
  const ptrTo = (r: AcisRec | undefined, kind: string, from = 0): number => {
    if (!r) return -1;
    for (let i = from; i < r.toks.length; i++) { const t = r.toks[i]; if (t.k === 'p') { const q = get(t.v); if (q && q.b === kind) return t.v; } }
    return -1;
  };
  const pointOf = (vp: number): V3 | null => {
    const pr = get(ptrTo(get(vp), 'point'));
    if (!pr) return null;
    const n = tailNums(pr);
    return n.length >= 3 ? [n[n.length - 3], n[n.length - 2], n[n.length - 1]] : null;
  };
  // 立体ごとの変換。辺から coedge → loop → face → shell → lump → body とたどる (変換が 1 つだけなら、たどらない)
  const xfOfBody = new Map<number, Xf | null>();
  for (const r of recs) {
    if (r.b !== 'body') continue;
    const tr = get(ptrTo(r, 'transform'));
    let xf: Xf | null = null;
    if (tr) {
      const n = tailNums(tr);
      // 新しい版は 13 個の数の後に名前 (no_rotate など)、前に履歴の番号 (-1) があることがある。古い版 (R14 の 106 など) は名前の代わりに 0・1 の数が続く
      const named = tr.toks.some(t => t.k === 'i');
      if (n.length >= 13) { const m = named ? n.slice(n.length - 13) : n.slice(0, 13); xf = { a: m.slice(0, 9), t: [m[9], m[10], m[11]], s: m[12] || 1 }; }
    }
    xfOfBody.set(r.no, xf);
  }
  const xfs = [...xfOfBody.values()];
  const single = xfs.length <= 1 || xfs.every(x => JSON.stringify(x) === JSON.stringify(xfs[0]));
  const bodyXf = (edgeRec: AcisRec): Xf | null => {
    if (single) return xfs[0] || null;
    let r: AcisRec | undefined = get(ptrTo(edgeRec, 'coedge'));
    for (const kind of ['loop', 'face', 'shell', 'lump', 'body']) {
      if (!r) break;
      const p = ptrTo(r, kind);
      if (p < 0) { if (kind === 'loop') { const w = ptrTo(r, 'wire'); r = get(w); continue; } break; }
      if (kind === 'body') return xfOfBody.get(p) || null;
      r = get(p);
    }
    return xfs[0] || null;
  };

  const out: CadEntity[] = [];
  const P = (p: V3) => new Point2D(p[0], p[1]);
  const poly = (pts: V3[]) => {
    const v = pts.map(p => new CadPolyline.Vertex(P(p), 0));
    if (v.length >= 2) out.push(new CadPolyline(v, false, props));
  };
  for (const r of recs) {
    if (out.length >= CAD_ACIS_EDGES) break;
    if (r.b !== 'edge' || r.type.endsWith('coedge')) continue;
    // 両端の頂点と曲線。頂点は同じ番号が 2 度のこと (閉じた辺) がある
    let sv = -1, ev = -1, cv = -1, ci = -1;
    for (let i = 0; i < r.toks.length; i++) {
      const t = r.toks[i];
      if (t.k !== 'p') continue;
      const q = get(t.v);
      if (!q) continue;
      const b = q.b;
      if (b === 'vertex') { if (sv < 0) sv = t.v; else if (ev < 0) ev = t.v; }
      else if (b === 'curve' && cv < 0) { cv = t.v; ci = i; }
    }
    if (ev < 0) ev = sv;
    let sense = 'forward';
    for (let i = ci + 1; ci >= 0 && i < r.toks.length; i++) {
      const t = r.toks[i];
      if (t.k === 'i' && /^(forward|reversed|T|F)$/.test(t.v)) { sense = t.v === 'reversed' || t.v === 'F' ? 'reversed' : 'forward'; break; }
      if (t.k === 'n' && i === ci + 1 && doc.version < 200) { sense = t.v === 1 ? 'reversed' : 'forward'; break; }   // 古い版は 0・1 の数
    }
    const xf = bodyXf(r);
    const a0 = pointOf(sv), b0 = pointOf(ev);
    const curve = get(cv);
    if (!a0 || !b0) continue;   // 端の無い辺 (無限の線など) は描かない
    const a = xfPt(xf, a0), b = xfPt(xf, b0);
    const closed = sv === ev;
    const ct = curve ? curve.type : '';
    if (ct === 'straight-curve' || !curve) {
      if (!closed) out.push(new CadLine(P(a), P(b), props));
      continue;
    }
    if (ct === 'ellipse-curve') {
      const n = tailNums(curve);
      if (n.length < 10) continue;
      // 元の座標で軸を作ってから変換する (鏡に映す変換でも短軸の向きが正しい)
      const n0: V3 = [n[3], n[4], n[5]], mj0: V3 = [n[6], n[7], n[8]], ratio = n[9], nl = len(n0);
      if (!(len(mj0) > 0) || !(nl > 0) || !(ratio > 0)) continue;
      const mi0 = cross([n0[0] / nl, n0[1] / nl, n0[2] / nl], mj0);
      const c = xfPt(xf, [n[0], n[1], n[2]]), mj = xfDir(xf, mj0), mi = xfDir(xf, mi0);
      const R2 = dot(mj, mj), r2 = dot(mi, mi);
      const angOf = (p: V3) => { const d = sub(p, c); return Math.atan2(dot(d, mi) / (r2 * ratio), dot(d, mj) / R2); };
      // 曲線の向きに回る範囲。辺が逆向きなら終わりから始まりへ
      let t0 = angOf(sense === 'forward' ? a : b), t1 = angOf(sense === 'forward' ? b : a);
      if (closed) t1 = t0 + Math.PI * 2;
      else { while (t1 <= t0 + 1e-12) t1 += Math.PI * 2; }
      const at = (t: number): V3 => [c[0] + mj[0] * Math.cos(t) + mi[0] * ratio * Math.sin(t), c[1] + mj[1] * Math.cos(t) + mi[1] * ratio * Math.sin(t), c[2] + mj[2] * Math.cos(t) + mi[2] * ratio * Math.sin(t)];
      // 上から見て円になるもの (軸が水平・真円) は円・円弧にする。上から見た回る向きは、長軸 × 短軸の Z の符号
      const R = Math.sqrt(R2), nz = cross(mj, mi)[2] / (R * Math.sqrt(r2));
      if (Math.abs(Math.abs(nz) - 1) < 1e-9 && Math.abs(ratio - 1) < 1e-9 && Math.abs(r2 - R2) < 1e-9 * R2) {
        if (closed) { out.push(new CadCircle(new Point2D(c[0], c[1]), R, props)); continue; }
        const p0 = at(t0), p1 = at(t1);
        let s = Math.atan2(p0[1] - c[1], p0[0] - c[0]) * 180 / Math.PI, e = Math.atan2(p1[1] - c[1], p1[0] - c[0]) * 180 / Math.PI;
        if (nz < 0) [s, e] = [e, s];   // 上から見て時計回りなら、反時計回りの始まりと終わりは逆
        out.push(new CadArc(new Point2D(c[0], c[1]), R, s, e, props));
        continue;
      }
      const seg = Math.max(8, Math.ceil((t1 - t0) / (Math.PI / 36)));
      const pts: V3[] = [];
      for (let k = 0; k <= seg; k++) pts.push(at(t0 + (t1 - t0) * k / seg));
      poly(pts);
      continue;
    }
    // intcurve などの曲線: B スプラインが読めれば、その端から端まで。読めなければ両端を結ぶ
    const sp = ct.endsWith('intcurve-curve') ? intcurvePoints(curve) : null;
    if (sp && sp.length >= 2) poly(cutBetween(sp.map(p => xfPt(xf, p)), a, b, closed));
    else if (!closed) out.push(new CadLine(P(a), P(b), props));
  }
  // 【追加 0.4141】辺の無い面 (輪 (loop) を持たない球・トーラス) は、AutoCAD の 2D ワイヤーフレーム (ISOLINES 4) のように輪郭の線を描く。
  // 0.4081 までは辺だけを描いたので、球やトーラスだけの立体は線が 0 本になり、何も出なかった (LibreDWG の 2007/ATMOS-DC22S.dwg)
  for (const f of recs) {
    if (out.length >= CAD_ACIS_EDGES) break;
    if (f.b !== 'face' || ptrTo(f, 'loop') >= 0) continue;
    const sf = get(ptrTo(f, 'surface'));
    if (!sf) continue;
    let xf: Xf | null = xfs[0] || null;
    if (!single) {
      let r: AcisRec | undefined = f;
      for (const kind of ['shell', 'lump', 'body']) { const q = ptrTo(r, kind); if (q < 0) { r = undefined; break; } if (kind === 'body') { xf = xfOfBody.get(q) || null; break; } r = get(q); }
    }
    const sn = tailNums(sf);
    for (const ring of surfaceIsolines(sf, sn)) poly(ring.map(p => xfPt(xf, p)));
    if (sf.type.endsWith('sphere-surface') && sn.length >= 4 && Math.abs(sn[3]) > 0) {   // 球を上から見た外形 (どの向きでも円)
      const c = xfPt(xf, [sn[0], sn[1], sn[2]]), k = len(xfDir(xf, [1, 0, 0]));
      out.push(new CadCircle(new Point2D(c[0], c[1]), Math.abs(sn[3]) * (k > 0 ? k : 1), props));
    }
  }
  return out;
}

/** 【追加 0.4141】球・トーラスの輪郭の線 (3D の輪の列)。球: 中心・半径・経度の向き・極の向き。トーラス: 中心・軸・大きい半径・小さい半径・向き */
function surfaceIsolines(sf: AcisRec, n: number[]): V3[][] {
  const unit = (v: V3): V3 | null => { const l = len(v); return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : null; };
  const ring = (c: V3, u: V3, v: V3, r: number): V3[] => {
    const pts: V3[] = [];
    for (let k = 0; k <= 72; k++) { const t = k * Math.PI / 36, a = Math.cos(t) * r, b = Math.sin(t) * r; pts.push([c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b, c[2] + u[2] * a + v[2] * b]); }
    return pts;
  };
  // 軸 w に直交する 2 つの向き (向き d があればそれを使う)
  const frame = (w: V3, d: V3 | null): [V3, V3] => {
    let u = d ? unit(sub(d, [w[0] * dot(d, w), w[1] * dot(d, w), w[2] * dot(d, w)])) : null;
    if (!u) u = unit(Math.abs(w[2]) < 0.9 ? cross(w, [0, 0, 1]) : cross(w, [1, 0, 0]))!;
    return [u, cross(w, u)];
  };
  const t = sf.type;
  const out: V3[][] = [];
  if (t.endsWith('sphere-surface') && n.length >= 4) {
    const c: V3 = [n[0], n[1], n[2]], r = Math.abs(n[3]);
    if (!(r > 0)) return out;
    const w = (n.length >= 10 && unit([n[7], n[8], n[9]])) || [0, 0, 1] as V3;
    const [u, v] = frame(w, n.length >= 7 ? [n[4], n[5], n[6]] : null);
    out.push(ring(c, u, v, r));                 // 赤道
    out.push(ring(c, u, w, r), ring(c, v, w, r));   // 経線 4 本 (2 つの大円)
    return out;   // 上から見た外形の円は、変換の後に呼ぶ側が足す
  }
  if (t.endsWith('torus-surface') && n.length >= 8) {
    const c: V3 = [n[0], n[1], n[2]], R = n[6], r = Math.abs(n[7]);
    const w = unit([n[3], n[4], n[5]]);
    if (!w || !(r > 0) || !Number.isFinite(R)) return out;
    const [u, v] = frame(w, n.length >= 11 ? [n[8], n[9], n[10]] : null);
    const off = (k: number): V3 => [c[0] + w[0] * k, c[1] + w[1] * k, c[2] + w[2] * k];
    for (const rr of [Math.abs(R) + r, Math.abs(R) - r]) if (rr > 0) out.push(ring(c, u, v, rr));   // 外と内の赤道
    if (R !== 0) out.push(ring(off(r), u, v, Math.abs(R)), ring(off(-r), u, v, Math.abs(R)));     // 上と下
    for (let k = 0; k < 4; k++) {                 // 管の切り口 4 つ
      const a = k * Math.PI / 2, d: V3 = [u[0] * Math.cos(a) + v[0] * Math.sin(a), u[1] * Math.cos(a) + v[1] * Math.sin(a), u[2] * Math.cos(a) + v[2] * Math.sin(a)];
      out.push(ring([c[0] + d[0] * R, c[1] + d[1] * R, c[2] + d[2] * R], d, w, r));
    }
  }
  return out;
}
