// 【追加 0.592】MicroStation の DGN V8 を読み、図形のモデルに直す。器は OLE 複合文書、中身は zlib の頁。
// 3D は XY へ投影する。形式の決まりは ezdgn (https://github.com/monozukuri-ai/ezdgn、MIT、(c) 2026 neka-nat) の文書 docs/v8 とソースで確かめ、
// コードは写さずに書いた。複合文書の部品は office-core にもあるが、CAD の読み取りは Office を読まない決まりなので、読むだけの小さなものをここに持つ。
import { FormatError, UserError } from '../common/errors';
import { CAD_EXPAND_DEPTH, CAD_EXPAND_DOC_ENTITIES, CFB_DIFAT_SECTORS, DGN_INFINITE_LINE, CFB_TREE_DEPTH, W2D_EXPANDED_BYTES } from '../common/limits';
import { Bounds2D, CadColor, CadDocument, CadEntity, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadText, EntityProperties, ParseWarn, PaperLayout, Point2D } from './model';
import { dgnDefaultColors, DGN_LW_BASE_MM, DGN_LW_PX_PER_MM, DgnV7Reader, dgnWeightMm, tightenDgnArcs } from './dgn-v7';
import { cadCurvePoints, cadEllipseEntity } from './cad-curves';   // 【変更 0.1010】0.1009 までは dgn-v7
import { inflateRaw } from './inflate';

type Xy = [number, number];
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);

// ---- 複合文書 ------------------------------------------------------------------------------------
/** 読むだけの複合文書。streams は「/Dgn-Md/#000000/Dgn~Mh」の形の名前 → バイト列を取り出す関数 */
export function readCompound(u: Uint8Array) {
  const bad = (m: string) => new FormatError('DGN V8 の複合文書が読めません: ' + m);
  if (u.length < 512) throw bad('短すぎる');
  const ss = 1 << u16(u, 30), ms = 1 << u16(u, 32);
  if (ss !== 512 && ss !== 4096) throw bad('セクタの大きさ');
  const sector = (n: number) => (n + 1) * ss;
  // DIFAT → FAT
  // 【修正 0.948】FAT の数をファイルの大きさから決まる上限で抑え、DIFAT の輪 (自分を指す) も止める (office-core/cfb と同じ)。
  // 0.946 までは自分を指す DIFAT を 10 万回たどり、12 KB のファイルで 900 MB を使ったうえ 400 GB の確保を求めた
  const fatSecs: number[] = [], nFatMax = Math.ceil(u.length / ss) + 1, difatSeen = new Set<number>();
  for (let i = 0; i < 109 && fatSecs.length < nFatMax; i++) { const v = u32(u, 76 + i * 4); if (v < 0xfffffffc) fatSecs.push(v); }
  let di = u32(u, 68), guard = 0;
  while (di < 0xfffffffc && fatSecs.length < nFatMax && guard++ < CFB_DIFAT_SECTORS) {
    if (difatSeen.has(di)) throw bad('DIFAT が輪になっている');
    difatSeen.add(di);
    const o = sector(di), n = ss / 4 - 1;
    if (o + ss > u.length) throw bad('DIFAT');
    for (let i = 0; i < n && fatSecs.length < nFatMax; i++) { const v = u32(u, o + i * 4); if (v < 0xfffffffc) fatSecs.push(v); }
    di = u32(u, o + n * 4);
  }
  const perFat = ss / 4, fat = new Uint32Array(fatSecs.length * perFat).fill(0xffffffff);
  fatSecs.forEach((s, i) => { const o = sector(s); if (o + ss <= u.length) for (let k = 0; k < perFat; k++) fat[i * perFat + k] = u32(u, o + k * 4); });
  const chain = (start: number, table: Uint32Array) => {
    const out: number[] = [], lim = table.length + 1;
    for (let s = start; s < 0xfffffffc; s = table[s]) {
      if (s >= table.length || out.length > lim) throw bad('鎖が壊れている');
      out.push(s);
    }
    return out;
  };
  const big = (start: number, size: number) => {
    // 【修正 0.604】目次に書かれた大きさで先に確保していた (1.5 KB のファイルで 4 GB。コードレビュー_0602 の D2)。ファイルより長い流れは無い
    if (size > u.length) throw bad('流れの大きさがファイルより大きい');
    const out = new Uint8Array(size);
    let at = 0;
    for (const s of chain(start, fat)) {
      if (at >= size) break;
      const o = sector(s), n = Math.min(ss, size - at);
      if (o + n > u.length) throw bad('流れが途中で切れている');
      out.set(u.subarray(o, o + n), at);
      at += n;
    }
    if (at < size) throw bad('流れが足りない');
    return out;
  };
  // 目次
  const dirSecs = chain(u32(u, 48), fat), dir = new Uint8Array(dirSecs.length * ss);
  dirSecs.forEach((s, i) => { const o = sector(s); if (o + ss <= u.length) dir.set(u.subarray(o, o + ss), i * ss); });
  const count = dir.length >> 7;
  const entry = (i: number) => {
    const o = i * 128, nameLen = u16(dir, o + 64);
    return {
      name: nameLen >= 2 ? new TextDecoder('utf-16le').decode(dir.subarray(o, o + nameLen - 2)) : '',
      type: dir[o + 66], left: u32(dir, o + 68), right: u32(dir, o + 72), child: u32(dir, o + 76), start: u32(dir, o + 116), size: u32(dir, o + 120)
    };
  };
  const root = entry(0);
  // 【修正 0.604】小さな流れの境 (見出しの 56 バイト目) は決まりで 4096。ほかの値でも 4096 とみなす。
  // ファイルの値 (0xffffffff など) のままにすると、大きな流れも小さな流れとして読んでいた (コードレビュー_0602 の D2)
  const miniCut = 4096;
  const miniFat = (() => {
    const first = u32(u, 60);
    if (first >= 0xfffffffc) return new Uint32Array(0);
    const bytes = big(first, chain(first, fat).length * ss), t = new Uint32Array(bytes.length >> 2);
    for (let i = 0; i < t.length; i++) t[i] = u32(bytes, i * 4);
    return t;
  })();
  const miniStream = root.size ? big(root.start, root.size) : new Uint8Array(0);
  const files = new Map<string, { start: number; size: number }>();
  // 【修正 0.604】見た項目を覚えて 2 度目は入らない。項目の左右が自分を指すと、たどる回数が 2 の 4096 乗になり固まっていた (コードレビュー_0602 の D1)
  const visited = new Set<number>();
  const walk = (i: number, prefix: string, depth: number) => {
    if (i >= count || depth > CFB_TREE_DEPTH * 64 || visited.has(i)) return;
    visited.add(i);
    const e = entry(i);
    if (e.left < count) walk(e.left, prefix, depth + 1);
    if (e.right < count) walk(e.right, prefix, depth + 1);
    const path = prefix + '/' + e.name;
    if (e.type === 2) files.set(path, { start: e.start, size: e.size });
    else if (e.type === 1 && e.child < count) walk(e.child, path, depth + 1);
  };
  if (root.child < count) walk(root.child, '', 0);
  const read = (path: string) => {
    const f = files.get(path);
    if (!f) return null;
    if (f.size >= miniCut) return big(f.start, f.size);
    if (f.size > miniStream.length) throw bad('小さな流れの大きさがルートの流れより大きい');   // 【追加 0.604】D2
    const out = new Uint8Array(f.size);
    let at = 0;
    for (const s of chain(f.start, miniFat)) {
      if (at >= f.size) break;
      const o = s * ms, n = Math.min(ms, f.size - at);
      if (o + n > miniStream.length) throw bad('小さな流れが切れている');
      out.set(miniStream.subarray(o, o + n), at);
      at += n;
    }
    return out;
  };
  return { files, read };
}

const zlib = (b: Uint8Array, off: number) => {
  if (((b[off] << 8) | b[off + 1]) % 31 || (b[off] & 0x0f) !== 8) throw new FormatError('DGN V8 の zlib の見出しが正しくありません。');
  const r = inflateRaw(b, off + 2, new Uint8Array(0));
  if (r.bytes.length > W2D_EXPANDED_BYTES) throw new UserError('DGN V8 の展開後の大きさが上限を超えました。');
  return r.bytes;
};

/** 8 ビットの文字は UTF-8 → cp932 → Windows-1252 の順に試す。日本語の図面を優先する */
export function decodeDgn8Text(raw: Uint8Array) {
  const clean = (s: string) => s.replace(/\0+$/, '');
  if (raw[0] === 0xff && raw[1] === 0xfd) return clean(new TextDecoder('utf-16le').decode(raw.subarray(2)));
  if (raw[0] === 0xff && raw[1] === 0xfe && raw[2] === 1 && raw[3] === 0) raw = raw.subarray(4);
  else if (raw[0] === 0xff && raw[1] === 0xfe) return clean(new TextDecoder('utf-16le').decode(raw.subarray(2)));
  else if (raw[0] === 0xfe && raw[1] === 0xff) return clean(new TextDecoder('utf-16be').decode(raw.subarray(2)));
  for (const enc of ['utf-8', 'shift_jis']) {
    try { return clean(new TextDecoder(enc, { fatal: true }).decode(raw)); } catch (e) { /* 次を試す */ }
  }
  return clean(new TextDecoder('windows-1252').decode(raw));
}

interface V8Obj { type: number; role: number; bytes: Uint8Array; attr: number; }
/** 1 頁を展開してオブジェクトに分ける。前 4 バイトの枠の後ろに、型・語数・属性の境 */
function pageObjects(stream: Uint8Array): V8Obj[] {
  if (stream.length < 16) return [];
  const n = u32(stream, 0);
  if (!n || stream.length === 16) return [];
  const b = zlib(stream, 16), out: V8Obj[] = [];
  let p = 0;
  for (let i = 0; i < n; i++) {
    const r = p + 4;
    if (r + 12 > b.length) { ParseWarn.skip('DGN V8', new Error('頁が途中で切れている')); break; }
    const tf = u32(b, r), words = u32(b, r + 4), attr = u32(b, r + 8) * 2, len = words * 2;
    if (len < 12 || r + len > b.length) { ParseWarn.skip('DGN V8', new Error('オブジェクトの長さが正しくない')); break; }
    out.push({ type: tf & 0xffff, role: tf & 0x60000000, bytes: b.subarray(r, r + len), attr });
    p = r + len;
  }
  return out;
}
function sortedPages(names: string[]) {
  return names.filter(n => /\/\$\d+$/.test(n)).sort((a, b) => Number(a.slice(a.lastIndexOf('$') + 1)) - Number(b.slice(b.lastIndexOf('$') + 1)));
}

/** 名前の属性 (0x56d2) */
function nameLinkage(o: V8Obj) {
  const b = o.bytes;
  let p = o.attr;
  while (p + 4 <= b.length) {
    const size = 2 * ((b[p] & 0xff) + 1);
    if (size < 4 || p + size > b.length) return '';
    if (u16(b, p + 2) === 0x56d2 && p + 12 <= b.length) {
      const n = u32(b, p + 8);
      if (p + 12 + n <= b.length) return decodeDgn8Text(b.subarray(p + 12, p + 12 + n));
      return '';
    }
    p += size;
  }
  return '';
}

interface Level { name: string; style: number; weight: number; color: number; }
const LINE_TYPES: Record<string, number[]> = {
  DGN_1: [0.5, -1.5], DGN_2: [4, -2], DGN_3: [8, -2], DGN_4: [4, -1.5, 0.5, -1.5], DGN_5: [2, -1.5],
  DGN_6: [4, -1.5, 0.5, -1.5, 0.5, -1.5], DGN_7: [8, -2, 3, -2]
};

/** 3D の向き (w, x, y, z の実数) を、X 軸・Y 軸の XY 成分にする */
function quatAxes(d: DataView, o: number): [number, number, number, number] {
  let w = d.getFloat64(o, true), x = d.getFloat64(o + 8, true), y = d.getFloat64(o + 16, true), z = d.getFloat64(o + 24, true);
  const n = Math.hypot(w, x, y, z);
  if (!(n > 1e-9) || !isFinite(n)) return [1, 0, 0, 1];
  w /= n; x /= n; y /= n; z /= n;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * y - z * w), 1 - 2 * (x * x + z * z)];
}

class ModelReader {
  out: CadEntity[] = [];
  skipped = { shared: 0, dim: 0 };
  cache = new Map<string, EntityProperties>();
  colors = dgnDefaultColors();
  // 【追加 0.593】共有セルの配置の変換 (x' = a x + b y + ox。ox, oy はマスター単位)。部品は定義の原点からの UOR
  xf: { a: number; b: number; c: number; d: number; ox: number; oy: number } | null = null;
  cellSym: { style: number; weight: number; color: number } | null = null;
  depth = 0;
  count = 0;
  constructor(public scale: number, public origin: number[], public levels: Map<number, Level>, public usedLayers: Set<string>, public defs: Map<string, V8Obj[]> = new Map()) {}
  pt(d: DataView, o: number): Xy {
    const x = d.getFloat64(o, true), y = d.getFloat64(o + 8, true), m = this.xf;
    if (m) return [m.ox + (m.a * x + m.b * y) * this.scale, m.oy + (m.c * x + m.d * y) * this.scale];
    return [(x - this.origin[0]) * this.scale, (y - this.origin[1]) * this.scale];
  }
  /** 方向 (長さはマスター単位) に、配置の回転と拡大をかける */
  vec(x: number, y: number): Xy {
    const m = this.xf;
    return m ? [m.a * x + m.b * y, m.c * x + m.d * y] : [x, y];
  }
  /** 共有セルの配置: 定義の部品を、変換をかけて描く。入れ子もある */
  sharedCell(o: V8Obj) {
    const b = o.bytes, name = nameLinkage(o), parts = this.defs.get(name);
    if (!parts || o.attr < 0xa0 + 72 + 24 || o.attr > b.length) { this.skipped.shared++; return; }
    if (this.depth >= CAD_EXPAND_DEPTH || this.count >= CAD_EXPAND_DOC_ENTITIES) { this.skipped.shared++; return; }
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const r = [0, 1, 3, 4].map(i => d.getFloat64(0xa0 + i * 8, true));
    if (!r.every(isFinite)) { this.skipped.shared++; return; }
    const at = this.pt(d, o.attr - 24), saved = this.xf, savedSym = this.cellSym;
    const lin = (x: number, y: number): Xy => (saved ? [saved.a * x + saved.b * y, saved.c * x + saved.d * y] : [x, y]);
    const c0 = lin(r[0], r[2]), c1 = lin(r[1], r[3]);
    this.xf = { a: c0[0], c: c0[1], b: c1[0], d: c1[1], ox: at[0], oy: at[1] };
    this.cellSym = { style: u32(b, 0x2c), weight: u32(b, 0x30), color: u32(b, 0x34) };
    this.depth++;
    for (let i = 0; i < parts.length; i++) {
      try { this.element(parts[i], parts, i); } catch (e) { ParseWarn.skip('DGN V8 共有セル ' + name, e); }
      this.count++;
    }
    this.depth--;
    this.xf = saved;
    this.cellSym = savedSym;
  }
  props(o: V8Obj) {
    const b = o.bytes, lv = u32(b, 0x0c), level = this.levels.get(lv);
    let style = u32(b, 0x2c), weight = u32(b, 0x30), color = u32(b, 0x34);
    // 0xfffffffe はセルに従う。共有セルの配置の属性を使う
    if (this.cellSym) {
      if (style === 0xfffffffe) style = this.cellSym.style;
      if (weight === 0xfffffffe) weight = this.cellSym.weight;
      if (color === 0xfffffffe) color = this.cellSym.color;
    }
    // 0xffffffff はレベルに従う、0xfffffffe はセルに従う (セルの色は持たないので既定)
    if (style === 0xffffffff) style = level ? level.style : 0;
    if (weight === 0xffffffff) weight = level ? level.weight : 0;
    if (color === 0xffffffff) color = level ? level.color : 0;
    if (style >= 0xfffffffe || style > 7) style = 0;   // ユーザー定義の線種は実線で描く
    if (weight > 31) weight = 0;
    const name = level && level.name ? level.name : 'Lv' + lv;
    const key = name + '|' + color + '|' + style + '|' + weight;
    let p = this.cache.get(key);
    if (!p) {
      const c = color < 256 ? this.colors[color] : null;
      p = EntityProperties.of(name, c ? new CadColor(CadColor.RGB, c[0], c[1], c[2]) : CadColor.byIndex(7), style ? 'DGN_' + style : '', dgnWeightMm(weight));
      this.cache.set(key, p);
      this.usedLayers.add(name);
    }
    return p;
  }
  poly(pts: Xy[], closed: boolean, props: EntityProperties) {
    const c = pts.filter(p => isFinite(p[0]) && isFinite(p[1]));
    if (c.length >= 2) this.out.push(new CadPolyline(c.map(p => new CadPolyline.Vertex(new Point2D(p[0], p[1]))), closed, props));
  }
  vertices(d: DataView, three: boolean, byteLen: number) {
    const n = d.getUint32(0x68, true), w = three ? 24 : 16, pts: Xy[] = [];
    if (0x70 + n * w > byteLen) throw new Error('頂点が足りない');
    for (let i = 0; i < n; i++) pts.push(this.pt(d, 0x70 + i * w));
    return pts;
  }
  element(o: V8Obj, objs: V8Obj[], i: number) {
    const b = o.bytes;
    if (b.length < 0x68) return;
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength), three = (u32(b, 0x28) & 0x800) !== 0, w = three ? 24 : 16;
    switch (o.type) {
      case 3: {
        if (b.length < 0x68 + 2 * w) throw new Error('短い');
        const p = this.pt(d, 0x68), q = this.pt(d, 0x68 + w), props = this.props(o);
        if (p[0] === q[0] && p[1] === q[1]) this.out.push(new CadPoint(new Point2D(p[0], p[1]), props));
        else this.out.push(new CadLine(new Point2D(p[0], p[1]), new Point2D(q[0], q[1]), props));
        return;
      }
      case 4: case 21: this.poly(this.vertices(d, three, b.length), false, this.props(o)); return;   // 極は制御多角形で近似する
      case 6: this.poly(this.vertices(d, three, b.length), true, this.props(o)); return;
      case 11: this.poly(cadCurvePoints(this.vertices(d, three, b.length)), false, this.props(o)); return;
      case 22: { const props = this.props(o); for (const p of this.vertices(d, three, b.length)) this.out.push(new CadPoint(new Point2D(p[0], p[1]), props)); return; }
      case 15: case 16: {
        const arc = o.type === 16, base = arc ? 0x78 : 0x68;
        if (b.length < base + (three ? 72 : 40)) throw new Error('短い');
        const prim = d.getFloat64(base, true) * this.scale, sec = d.getFloat64(base + 8, true) * this.scale;
        let ax: [number, number, number, number], cOff;
        if (three) { ax = quatAxes(d, base + 16); cOff = base + 48; }
        else { const r = d.getFloat64(base + 16, true); ax = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)]; cOff = base + 24; }
        const start = arc ? d.getFloat64(0x68, true) * 180 / Math.PI : 0;
        let sweep = arc ? d.getFloat64(0x70, true) * 180 / Math.PI : 360;
        if (sweep === 0) sweep = 360;
        const u = this.vec(prim * ax[0], prim * ax[1]), v = this.vec(sec * ax[2], sec * ax[3]);
        const e = cadEllipseEntity({ c: this.pt(d, cOff), ux: u[0], uy: u[1], vx: v[0], vy: v[1], start, sweep }, this.props(o));
        if (e) this.out.push(e);
        return;
      }
      case 17: {
        const edit = three ? 0xc8 : 0xa8, start = edit + 2, n = u16(b, 0x6e);
        if (start + n > b.length) throw new Error('文字が足りない');
        const str = decodeDgn8Text(b.subarray(start, start + n));
        if (!str) return;
        const wm = d.getFloat64(0x70, true), hm = d.getFloat64(0x78, true);
        const m = this.xf, h = hm * 6 / 1000 * this.scale * (m ? Math.hypot(m.b, m.d) : 1);
        if (!(h > 0)) return;
        // 2D は回転 (ラジアン)。3D は向きの 6 つの実数の先頭が文字の方向
        const rot = (three ? Math.atan2(d.getFloat64(0x88, true), d.getFloat64(0x80, true)) : d.getFloat64(0x90, true)) + (m ? Math.atan2(m.c, m.a) : 0);
        const p = this.pt(d, three ? 0xb0 : 0x98);
        const t = new CadText(new Point2D(p[0], p[1]), h, str, rot * 180 / Math.PI, hm > 0 && wm > 0 ? wm / hm : 1, '', 0, 0, null, false, this.props(o));
        t.literal = true;
        this.out.push(t);
        return;
      }
      case 34: return;   // 定義の見出し (部品は定義の表から引く)
      case 35: this.sharedCell(o); return;
      case 33: case 36: this.skipped.dim++; return;
      case 105: this.mesh(o, objs, i); return;
      default: return;   // 見出し (セル 2・文字ノード 7・複合 12・14・B スプライン 27) は部品を描く。ほかは描くものが無い
    }
  }
  /** 面のメッシュ: 見出しの後ろに 行列 101・実数 103・行列 101・整数 102。辺を XY へ投影して描く */
  mesh(o: V8Obj, objs: V8Obj[], i: number) {
    let dbl: V8Obj | null = null, int: V8Obj | null = null;
    for (let j = i + 1; j < objs.length && j <= i + 4; j++) {
      if (objs[j].type === 103) dbl = objs[j];
      if (objs[j].type === 102) int = objs[j];
    }
    if (!dbl || !int || u32(o.bytes, 0x6c) !== 1) return;
    const dv = new DataView(dbl.bytes.buffer, dbl.bytes.byteOffset, dbl.bytes.byteLength), n = u32(dbl.bytes, 0x68), pts: Xy[] = [];
    for (let k = 0; k + 2 < n && 0x78 + (k + 3) * 8 <= dbl.bytes.length; k += 3) pts.push(this.pt(dv, 0x78 + k * 8));
    const props = this.props(o), m = u32(int.bytes, 0x68);
    let loop: Xy[] = [];
    for (let k = 0; k < m && 0x78 + (k + 1) * 4 <= int.bytes.length; k++) {
      const v = u32(int.bytes, 0x78 + k * 4) | 0;
      if (v === 0) { if (loop.length >= 3) this.poly(loop, true, props); loop = []; continue; }
      const q = pts[Math.abs(v) - 1];
      if (q) loop.push(q);
    }
    if (loop.length >= 3) this.poly(loop, true, props);
  }
}

/**
 * 【追加 0.593】実物に、長さ 7,800 万単位ほどの線がある (無限に伸ばした補助線)。これを範囲に入れると図面が点になる。
 * ほかの図形の広がりの 1000 倍より長い線だけ外す。それより短い離れた図形は、ファイルにあるとおりに描く。
 */
function dropInfiniteLines(ents: CadEntity[]) {
  const isLong = (e: CadEntity, limit: number) => { const b = e.bounds(); return e instanceof CadLine && Math.max(b.width(), b.height()) > limit; };
  const sizes = ents.map(e => { const b = e.bounds(); return Math.max(b.width(), b.height()); }).filter(isFinite).sort((a, b) => a - b);
  if (sizes.length < 2 || !(sizes[sizes.length - 1] > DGN_INFINITE_LINE)) return ents;
  let lim = DGN_INFINITE_LINE;
  const rest = ents.filter(e => !isLong(e, lim));
  if (!rest.length) return ents;
  const bd = new CadDocument({}, {}, {}, rest, [], {}).bounds();
  lim = Math.max(lim, 1000 * Math.max(bd.width(), bd.height()));
  const kept = ents.filter(e => !isLong(e, lim));
  if (kept.length < ents.length) ParseWarn.skip('DGN V8', new Error('無限に伸びた補助線 ' + (ents.length - kept.length) + ' 本は描いていません'));
  return kept;
}

export class DgnV8Reader {
  static parse(buffer: ArrayBuffer) {
    const cf = readCompound(new Uint8Array(buffer));
    const names = Array.from(cf.files.keys());
    if (!cf.files.has('/Dgn~H') || !names.some(n => n.startsWith('/Dgn-Md/'))) throw new UserError('この複合文書は DGN V8 ではありません。');
    // レベルの表と、共有セルの定義 (型 34 の見出しに部品が続く。どちらも名前の頁にある)
    const levels = new Map<number, Level>(), defs = new Map<string, V8Obj[]>();
    for (const n of sortedPages(names.filter(x => x.startsWith('/Dgn^Nm/')))) {
      try {
        const objs = pageObjects(cf.read(n) as Uint8Array);
        for (let i = 0; i < objs.length; i++) {
          const o = objs[i];
          if (o.type === 34) {
            const name = nameLinkage(o), parts: V8Obj[] = [];
            for (let j = i + 1; j < objs.length && objs[j].role === 0x40000000; j++) parts.push(objs[j]);
            if (name) defs.set(name, parts);
            continue;
          }
          if (o.type !== 95 || o.bytes.length < 0x60 || u32(o.bytes, 0x0c) !== 1) continue;
          levels.set(u32(o.bytes, 0x20), { name: nameLinkage(o) || '', style: u32(o.bytes, 0x40), weight: u32(o.bytes, 0x44), color: u32(o.bytes, 0x48) });
        }
      } catch (e) { ParseWarn.skip('DGN V8 ' + n, e); }
    }
    // モデルの名前
    const modelNames = new Map<string, string>();
    const ix = cf.read('/Dgn^Ix/Dgn~Mix');
    if (ix) try {
      const b = zlib(ix, 0), cnt = u32(b, 8);
      let p = 16;   // 実物の目次の見出しは 16 バイト
      for (let i = 0; i < cnt && p + 32 <= b.length; i++) {
        const id = u32(b, p + 4), len = u16(b, p + 0x10), nl = u16(b, p + 0x12);
        if (len < 32 || p + len > b.length) break;
        modelNames.set('/Dgn-Md/#' + id.toString(16).padStart(6, '0'), new TextDecoder('utf-16le').decode(b.subarray(p + 32, p + 32 + nl)));
        p += len;
      }
    } catch (e) { ParseWarn.skip('DGN V8 モデルの目次', e); }
    const storages = Array.from(new Set(names.map(n => /^(\/Dgn-Md\/#[^/]+)\//.exec(n)?.[1]).filter((s): s is string => !!s))).sort();
    const used = new Set<string>(), sheets: { name: string; ents: CadEntity[]; unit: number }[] = [];
    let dim = '', shared = 0, dims = 0;
    for (const st of storages) {
      const mh = cf.read(st + '/Dgn~Mh');
      if (!mh) continue;
      try {
        const h = zlib(mh, 0);
        // 中身の終わりまでが型 66 の 1 件。前に別のものがあることもある
        let off = -1;
        for (let q = 0; q + 12 <= h.length && off < 0; q += 2) if (u16(h, q) === 66 && q + 2 * u32(h, q + 4) === h.length) off = q;
        if (off < 0) throw new FormatError('モデルの見出しが見つかりません');
        const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
        const uor = off + 0xe8 <= h.length ? dv.getFloat64(off + 0xe0, true) : 1;
        const origin = off + 0xe0 <= h.length ? [dv.getFloat64(off + 0xc8, true), dv.getFloat64(off + 0xd0, true)] : [0, 0];
        const scale = uor > 0 && isFinite(uor) ? 1 / uor : 1;
        const is2d = (u32(h, off) & 0x00800000) !== 0;
        if (!dim || !is2d) dim = is2d ? 'V8 2D' : 'V8 3D (XY へ投影)';
        const m = new ModelReader(scale, origin.every(isFinite) ? origin : [0, 0], levels, used, defs);
        for (const page of sortedPages(names.filter(x => x.startsWith(st + '/Dgn^G/')))) {
          const objs = pageObjects(cf.read(page) as Uint8Array);
          for (let i = 0; i < objs.length; i++) {
            try { m.element(objs[i], objs, i); } catch (e) { ParseWarn.skip('DGN V8 型 ' + objs[i].type, e); }
          }
        }
        shared += m.skipped.shared; dims += m.skipped.dim;
        if (m.out.length) sheets.push({ name: modelNames.get(st) || st.slice(st.lastIndexOf('#')), ents: tightenDgnArcs(dropInfiniteLines(m.out)), unit: scale });
      } catch (e) { ParseWarn.skip('DGN V8 ' + st, e); }
    }
    if (shared) ParseWarn.skip('DGN V8', new Error('定義が見つからない共有セルの配置 ' + shared + ' 件は描いていません'));
    if (dims) ParseWarn.skip('DGN V8', new Error('寸法の要素 ' + dims + ' 件は描いていません'));
    if (!sheets.length) throw new UserError('この DGN から図形を読めませんでした。');
    const layers: Record<string, CadLayer> = {};
    for (const n of Array.from(used).sort()) layers[n] = new CadLayer(n, CadColor.byIndex(7), true, true);
    let layouts: PaperLayout[] = [], entities: CadEntity[] = [];
    if (sheets.length === 1) entities = sheets[0].ents;
    else layouts = sheets.map(s => {
      const doc = new CadDocument({}, {}, {}, s.ents, [], {}), b = doc.bounds();
      const fb = new Bounds2D(b.minX, b.minY, b.maxX, b.maxY);
      return new PaperLayout(s.ents, fb, fb, [], 0, 0, 0, s.name);
    });
    const doc = new CadDocument(new CadHeader({}), layers, {}, entities, layouts, LINE_TYPES);
    let span = 0;
    for (const s of sheets) { const b = new CadDocument({}, {}, {}, s.ents, [], {}).bounds(); span = Math.max(span, b.width(), b.height()); }
    (doc.header() as CadHeader).variables = { $DGNVERSION: dim, $MMPERUNIT: span > 0 && isFinite(span) ? 841 / span : 1, $LWPXPERMM: DGN_LW_PX_PER_MM, $LWPXBASEMM: DGN_LW_BASE_MM };
    return doc;
  }
}

/** 入口。先頭のバイトで V7 2D・3D・V8 を見分ける */
export class DgnReader {
  static kind(u8: Uint8Array): 'V7 2D' | 'V7 3D' | 'V8' | '' {
    if (u8.length >= 4 && (u8[0] === 0x08 || u8[0] === 0xc8) && u8[1] === 0x09 && u8[2] === 0xfe && u8[3] === 0x02) return u8[0] === 0x08 ? 'V7 2D' : 'V7 3D';
    if (u8.length >= 8 && u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0) return 'V8';
    return '';
  }
  static async parse(buffer: ArrayBuffer, _fileName: string | null = null) {
    const kind = DgnReader.kind(new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength)));
    if (kind === 'V8') return DgnV8Reader.parse(buffer);   // 【追加 0.592】
    if (!kind) throw new FormatError('DGN の形ではありません。');
    return DgnV7Reader.parse(buffer);
  }
}
