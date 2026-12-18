// 【追加 0.592】MicroStation の DGN V8 を読み、図形のモデルに直す。器は OLE 複合文書、中身は zlib の頁。
// 3D は XY へ投影する。形式の決まりは ezdgn (https://github.com/monozukuri-ai/ezdgn、MIT、(c) 2026 neka-nat) の文書 docs/v8 とソースで確かめ、
// コードは写さずに書いた。複合文書の部品は office-core にもあるが、CAD の読み取りは Office を読まない決まりなので、読むだけの小さなものをここに持つ。
import { FormatError, UserError } from '../common/errors';
import { CAD_EXPAND_DEPTH, CAD_EXPAND_DOC_ENTITIES, CFB_DIFAT_SECTORS, DGN_INFINITE_LINE, CFB_TREE_DEPTH, W2D_EXPANDED_BYTES } from '../common/limits';
import { Bounds2D, CadColor, CadDocument, CadEntity, CadHatch, CadHeader, CadLayer, CadLine, CadPoint, CadPolyline, CadText, EntityProperties, ParseWarn, PaperLayout, Point2D } from './model';
import { dgnDefaultColors, DGN_LW_BASE_MM, DGN_LW_PX_PER_MM, DgnV7Reader, dgnBoxes, dgnBoxesUnion, dgnWeightMm, tightenDgnArcs } from './dgn-v7';
import { cadCurvePoints, cadEllipseEntity } from './cad-curves';   // 【変更 0.1010】0.1009 までは dgn-v7
import { inflateRaw } from './inflate-raw';   // 【変更 0.1491】TypeScript の展開
import { decodeShortText } from '../common/text-encoding';   // 【追加 0.2501】
import { trimEndChars } from '../common/text-clip';

type Xy = [number, number];
// リトルエンディアンの 4・2 バイトの数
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
  // 【追加 0.8461】cut: FAT・目次の区画がファイルの外にある (後ろが欠けている)。DGN V8 らしい流れが無いときの理由に使う
  let cut = false;
  fatSecs.forEach((s, i) => { const o = sector(s); if (o + ss <= u.length) for (let k = 0; k < perFat; k++) fat[i * perFat + k] = u32(u, o + k * 4); else cut = true; });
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
  dirSecs.forEach((s, i) => { const o = sector(s); if (o + ss <= u.length) dir.set(u.subarray(o, o + ss), i * ss); else cut = true; });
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
  return { files, read, cut };
}

const zlib = (b: Uint8Array, off: number) => {
  if (((b[off] << 8) | b[off + 1]) % 31 || (b[off] & 0x0f) !== 8) throw new FormatError('DGN V8 の zlib の見出しが正しくありません。');
  const r = inflateRaw(b, off + 2, new Uint8Array(0));
  if (r.bytes.length > W2D_EXPANDED_BYTES) throw new UserError('DGN V8 の展開後の大きさが上限を超えました。');
  return r.bytes;
};

/** 8 ビットの文字は UTF-8 → cp932 → Windows-1252 の順に試す。日本語の図面を優先する */
export function decodeDgn8Text(raw: Uint8Array) {
  const clean = (s: string) => trimEndChars(s, '\0');   // 【変更 0.5241】正規表現は途中の長い 0 の並びで字数の 2 乗
  if (raw[0] === 0xff && raw[1] === 0xfd) return clean(new TextDecoder('utf-16le').decode(raw.subarray(2)));
  if (raw[0] === 0xff && raw[1] === 0xfe && raw[2] === 1 && raw[3] === 0) raw = raw.subarray(4);
  else if (raw[0] === 0xff && raw[1] === 0xfe) return clean(new TextDecoder('utf-16le').decode(raw.subarray(2)));
  else if (raw[0] === 0xfe && raw[1] === 0xff) return clean(new TextDecoder('utf-16be').decode(raw.subarray(2)));
  // 【変更 0.2501】UTF-8・Shift_JIS は common/text-encoding の decodeShortText (短い Shift_JIS の半角カナを UTF-8 の欧文字と読まない。P7)
  const t = decodeShortText(raw);
  if (t !== null) return clean(t);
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

/** 属性 (linkage) を前から順にたどる。f が真を返したら止める。【追加 0.1114】名前と塗りで共用 */
function eachLinkage(o: V8Obj, f: (type: number, p: number, size: number) => boolean) {
  const b = o.bytes;
  let p = o.attr;
  while (p + 4 <= b.length) {
    const size = 2 * ((b[p] & 0xff) + 1);
    if (size < 4 || p + size > b.length) return;
    if (f(u16(b, p + 2), p, size)) return;
    p += size;
  }
}
/** 名前の属性 (0x56d2) */
function nameLinkage(o: V8Obj) {
  const b = o.bytes;
  let out = '';
  eachLinkage(o, (type, p) => {
    if (type !== 0x56d2) return false;
    if (p + 12 <= b.length) { const n = u32(b, p + 8); if (p + 12 + n <= b.length) out = decodeDgn8Text(b.subarray(p + 12, p + 12 + n)); }
    return true;
  });
  return out;
}
/** 【追加 0.1114】塗りの属性 (0x0041)。+4 種類 (8)・+6 塗り方 (0 = 一色)・+8 色の番号 (要素の色と同じ番号。0xffffffff レベル、0xfffffffe セル)。
 *  無ければ -1。cadkit (MIT OR Apache-2.0) の docs/dgn/FORMAT_NOTES.md の「0x0041 fill」で確かめた (MicroStation の DXF 書き出しとの照合つき) */
function fillLinkage(o: V8Obj) {
  let c = -1;
  eachLinkage(o, (type, p, size) => { if (type === 0x0041 && size >= 12) { c = u32(o.bytes, p + 8); return true; } return false; });
  return c;
}
// 【追加 0.1114】要素の属性の語 (0x28) の印 (cadkit の FORMAT_NOTES の Property word)。
//   0x0080: 隠した要素 (MicroStation は描かず、DXF にも書き出さない)。0x8000: 穴 (形・複合形・楕円だけ。セルの中の塗った形を抜く)
const PROP_HIDDEN = 0x0080, PROP_HOLE = 0x8000;
// レベルの表の印 (0x28)。0x00200000: 表示する。0x40000000: 凍結 (0x00400000 の印刷するは写さない。下の画層の所)
const LEVEL_SHOWN = 0x00200000, LEVEL_FROZEN = 0x40000000;

interface Level { name: string; style: number; weight: number; color: number; flags: number | null; }
const LINE_TYPES: Record<string, number[]> = {
  DGN_1: [0.5, -1.5], DGN_2: [4, -2], DGN_3: [8, -2], DGN_4: [4, -1.5, 0.5, -1.5], DGN_5: [2, -1.5],
  DGN_6: [4, -1.5, 0.5, -1.5, 0.5, -1.5], DGN_7: [8, -2, 3, -2]
};

/** 3D の向き (w, x, y, z の実数) を、X 軸・Y 軸の XY 成分にする */
function quatAxes(d: DataView, o: number): [number, number, number, number] {
  let w = d.getFloat64(o, true), x = d.getFloat64(o + 8, true), y = d.getFloat64(o + 16, true), z = d.getFloat64(o + 24, true);
  const n = Math.hypot(w, x, y, z);
  if (!(n > 1e-9) || !Number.isFinite(n)) return [1, 0, 0, 1];
  w /= n; x /= n; y /= n; z /= n;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * y - z * w), 1 - 2 * (x * x + z * z)];
}

/**
 * 【追加 0.3232】寸法の文字。上 = 属性 0x56de の種類 5 の切れ端 (+70 から NUL まで) をつないだもの、
 * 下 = 本体の末尾 (点と向きの表の後ろ、属性の前) の文字列。切れ端が無いときは本体の 1 つ目が上、2 つ目以降が下
 */
function dimTexts(o: V8Obj): { upper: string | null; lower: string[] | null } {
  const b = o.bytes;
  const runs: string[] = [];
  eachLinkage(o, (type, p, size) => {
    if (type === 0x56de && size > 71 && u32(b, p + 4) === 5) {
      let q = p + 70;
      if (b[q] === 0xff && b[q + 1] === 0xfd) { q += 2; while (q + 1 < p + size && (b[q] || b[q + 1])) q += 2; }   // UTF-16 (fffd の印)
      else while (q < p + size && b[q] !== 0) q++;
      runs.push(decodeDgn8Text(b.subarray(p + 70, q)).replace(/ $/, ''));
    }
    return false;
  });
  const tail: string[] = [];
  const lo = 0x130 + b[0x87] * 0x30, end = Math.min(o.attr, b.length);
  // 印 fffe 0100 の後ろの文字列 (いくつか)。無ければ、属性の直前で NUL で終わる印字できる文字の並び 1 つ
  for (let p = lo; p + 4 <= end; p++) {
    if (b[p] === 0xff && b[p + 1] === 0xfe && b[p + 2] === 1 && b[p + 3] === 0) {
      let q = p + 4;
      while (q < end && b[q] !== 0) q++;
      tail.push(decodeDgn8Text(b.subarray(p + 4, q)));
      p = q;
    }
  }
  if (!tail.length) {
    let e = end - 1;
    while (e > lo && b[e] !== 0) e--;   // 末尾の NUL (後ろに 1 バイトの埋めがあることもある)
    if (e > lo && end - e <= 2) {
      let s0 = e;
      while (s0 > lo && b[s0 - 1] >= 0x20 && b[s0 - 1] < 0x7f) s0--;
      if (e - s0 >= 2) tail.push(decodeDgn8Text(b.subarray(s0, e)));
    }
  }
  const joined = runs.join('').replace(/\s+/g, ' ').trim();
  if (joined) return { upper: joined, lower: tail.length ? tail : null };
  if (tail.length) return { upper: tail[0], lower: tail.length > 1 ? tail.slice(1) : null };
  return { upper: null, lower: null };
}
/** 【追加 0.3232】測った長さ (マスター単位) を、小数 4 桁までで書く (末尾の 0 は落とす) */
function fmtDimValue(v: number) {
  return Number.isFinite(v) ? String(Number(v.toFixed(4))) : '';
}

// DGN V8 のモデル 1 つの要素を図形にする (要素の型ごとの関数。共有セル・塗りの穴・隠した要素の扱いを持つ)
class ModelReader {
  out: CadEntity[] = [];
  skipped = { shared: 0, dim: 0, hidden: 0, tags: 0 };
  // 【追加 0.1114】塗り。セル (型 2) の中で塗った形の後ろに穴の形が来たら、同じハッチに輪として足す (evenodd で抜ける)
  fillTarget: CadHatch | null = null;
  cache = new Map<string, EntityProperties>();
  colors = dgnDefaultColors();
  // 【追加 0.593】共有セルの配置の変換 (x' = a x + b y + ox。ox, oy はマスター単位)。部品は定義の原点からの UOR
  xf: { a: number; b: number; c: number; d: number; ox: number; oy: number } | null = null;
  cellSym: { style: number; weight: number; color: number } | null = null;
  depth = 0;
  count = 0;
  scale: number;
  origin: number[];
  levels: Map<number, Level>;
  usedLayers: Set<string>;
  defs: Map<string, V8Obj[]>;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(scale: number, origin: number[], levels: Map<number, Level>, usedLayers: Set<string>, defs: Map<string, V8Obj[]> = new Map()) { this.scale = scale; this.origin = origin; this.levels = levels; this.usedLayers = usedLayers; this.defs = defs;}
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
  /**
   * 【追加 0.3232】寸法 (型 33)。公開の仕様は無く、作者の手元の見本 (V8 の 7 個、寸法 400 件) を解いて決めた。うち 5 個は同じ図面の
   * DXF (DWG から書き出したもの) があり、寸法の 3 つの点・寸法線の位置・文字の位置・文字がすべて合った。
   *   +0x85 寸法の種類 (1 = 長さの寸法、0x35 = 引出線つきの注記。見本はこの 2 つだけ)、+0x87 点の数。
   *   +0x98 文字の高さ、+0xc0 補助線の離れ (点から)、+0xc8 補助線の延び (寸法線から先)、+0xd8 文字と寸法線のすき間、
   *   +0xe8・+0xf0 矢印の長さ・幅 (どれも UOR)。
   *   +0x110 寸法の向き (4 つの実数。四元数か 2 行 2 列の回転。下の注釈)。四元数は文字の要素 (quatAxes) とは行と列が入れ替わった
   *   向きで、X が寸法線の向き。
   *   +0x130 から点が 0x30 バイトずつ: x・y・z・値・値 2・印。1 つ目の点の値 = 寸法線の位置 (点から Y の向き)、
   *   2 つ目の点の値・値 2 = 文字の中心 (1 つ目の点の寸法線上の位置から X・Y の向き)。
   *   文字: 属性 0x56de の種類 5 (文字の切れ端。+70 から NUL まで、末尾の空白 1 つは区切り) をつないだものが寸法線の上、
   *   要素の本体の末尾 (属性の前) の文字列が下 (切れ端が無ければ、本体の 1 つ目が上・2 つ目が下。fffe 0100 の印のあるものと無いものがある)。
   *   どちらも無ければ測った長さ (マスター単位の数) を書く。
   * 点はいつも x・y・z の 3 つ (属性の語 0x28 の 0x800 の印に関わらない)。描けないもの (ほかの種類・壊れた点) は false を返し、呼び手が「描いていない寸法」に数える
   */
  dimension(o: V8Obj, d: DataView): boolean {
    const b = o.bytes, kind = b[0x85], n = b[0x87];
    if ((kind !== 1 && kind !== 0x35) || n < 2 || n > 64 || 0x130 + n * 0x30 > o.attr) return false;
    const pts: Xy[] = [], vals: number[][] = [];
    for (let k = 0; k < n; k++) {
      const q = 0x130 + k * 0x30, p = this.pt(d, q);
      const v = [d.getFloat64(q + 0x18, true), d.getFloat64(q + 0x20, true)];
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !v.every(isFinite)) return false;
      pts.push(p); vals.push(v);
    }
    const props = this.props(o), u = (off: number) => { const v = d.getFloat64(off, true) * this.scale * this.xfScale(); return Number.isFinite(v) && v > 0 ? v : 0; };
    const arrowL = u(0xe8), arrowW = u(0xf0) || arrowL / 3;
    if (kind === 0x35) {   // 引出線つきの注記: 点を結び、1 つ目の点に矢印 (文字は別の文字の要素)
      this.poly(pts, false, props);
      this.arrowHead(pts[0], pts[1], arrowL, arrowW, props);
      return true;
    }
    // 長さの寸法 (点は 2 つずつ並ぶ。3 つ以上は同じ高さで続けて測る)
    // 向きの 4 つの実数は、2 乗の和が 1 なら四元数 (w・x・y・z。DWG から変えた図面)、2 なら 2 行 2 列の回転 (m00・m01・m10・m11。
    // MicroStation で描いた図面)。どちらでもなければ描かない
    const w = d.getFloat64(0x110, true), x = d.getFloat64(0x118, true), y = d.getFloat64(0x120, true), z = d.getFloat64(0x128, true);
    const sq = w * w + x * x + y * y + z * z;
    let X: Xy, Y: Xy;
    if (Math.abs(sq - 1) < 1e-6) X = this.vec(1 - 2 * (y * y + z * z), 2 * (x * y - z * w)), Y = this.vec(2 * (x * y + z * w), 1 - 2 * (x * x + z * z));
    else if (Math.abs(sq - 2) < 1e-6) X = this.vec(w, y), Y = this.vec(x, z);
    else return false;
    const xl = Math.hypot(X[0], X[1]), yl = Math.hypot(Y[0], Y[1]);
    if (!(xl > 1e-12) || !(yl > 1e-12)) return false;
    X[0] /= xl; X[1] /= xl; Y[0] /= yl; Y[1] /= yl;
    // X は 1 つ目の点から最後の点へ向ける。2 行 2 列の回転では逆向きのものがあり (見本の 3 割)、そのとき文字の位置 (値) は
    // 点の並びの向きに測ってある (逆向きのまま使うと、文字が寸法の外に出る)。四元数の見本はすべて点の並びの向きだった
    if ((pts[n - 1][0] - pts[0][0]) * X[0] + (pts[n - 1][1] - pts[0][1]) * X[1] < 0) { X[0] = -X[0]; X[1] = -X[1]; }
    const s = this.scale * this.xfScale(), h = vals[0][0] * s;
    const dot = (a: Xy, v: Xy) => a[0] * v[0] + a[1] * v[1];
    const base: Xy = [pts[0][0] + Y[0] * h, pts[0][1] + Y[1] * h];   // 1 つ目の点の寸法線上の位置
    const on = pts.map((p): Xy => { const t = dot([p[0] - base[0], p[1] - base[1]], X); return [base[0] + X[0] * t, base[1] + X[1] * t]; });
    const extOff = u(0xc0), extExt = u(0xc8);
    // 補助線 (点から寸法線へ。点のすぐ近くは extOff だけ空け、寸法線の先へ extExt だけ延ばす)
    for (let k = 0; k < n; k++) {
      const dy = dot([on[k][0] - pts[k][0], on[k][1] - pts[k][1]], Y), sg = dy >= 0 ? 1 : -1;
      if (Math.abs(dy) <= extOff) continue;
      this.out.push(new CadLine(new Point2D(pts[k][0] + Y[0] * sg * extOff, pts[k][1] + Y[1] * sg * extOff), new Point2D(on[k][0] + Y[0] * sg * extExt, on[k][1] + Y[1] * sg * extExt), props));
    }
    // 寸法線と両端の矢印 (区間ごと)
    for (let k = 1; k < n; k++) {
      const a = on[k - 1], c = on[k];
      if (Math.hypot(c[0] - a[0], c[1] - a[1]) < 1e-12) continue;
      this.out.push(new CadLine(new Point2D(a[0], a[1]), new Point2D(c[0], c[1]), props));
      this.arrowHead(a, c, arrowL, arrowW, props);
      this.arrowHead(c, a, arrowL, arrowW, props);
    }
    // 文字
    const { upper, lower } = dimTexts(o);
    const meas = Math.abs(dot([on[n - 1][0] - on[0][0], on[n - 1][1] - on[0][1]], X)) / (this.xfScale() || 1);
    const top = upper ?? (lower === null ? fmtDimValue(meas) : '');
    const th = u(0x98), gap = u(0xd8);
    if (!(th > 0)) return true;
    let ang = Math.atan2(X[1], X[0]);
    let up: Xy = [Y[0], Y[1]];
    if (ang > Math.PI / 2 + 1e-9 || ang <= -Math.PI / 2 + 1e-9) { ang += Math.PI; }   // 読める向き (右から左へ読まない)
    const upN: Xy = [-Math.sin(ang), Math.cos(ang)];
    if (dot(up, upN) < 0) up = [-up[0], -up[1]];
    const cx = base[0] + X[0] * vals[1][0] * s + Y[0] * vals[1][1] * s, cy = base[1] + X[1] * vals[1][0] * s + Y[1] * vals[1][1] * s;
    const put = (str: string, off: number) => {
      const t = str.trim();
      if (!t) return;
      const p = new Point2D(cx + up[0] * off, cy + up[1] * off);
      const e = new CadText(p, th, t, ang * 180 / Math.PI, 1, '', 1, 2, p, false, props);
      e.literal = true;
      this.out.push(e);
    };
    const lines = lower ?? [];
    // 文字の中心が寸法線から離してあれば (値 2 が 0 でない)、上の文字はそこ、下の文字はその下に。
    // 寸法線の上にあれば、上の文字は寸法線の上 (すき間 + 高さの半分)、下の文字は寸法線の下 (DXF の書き出しと同じ並び)
    const lifted = vals[1][1] !== 0, first = lifted ? 0 : gap + th / 2, below = lifted ? -th * 1.5 : -(gap + th / 2);
    put(top, first);
    lines.forEach((l, i) => put(l, below - i * th * 1.5));
    return true;
  }
  /** 共有セルの配置の拡大 (長さにかける。配置が無ければ 1) */
  xfScale() { const m = this.xf; return m ? Math.hypot(m.a, m.c) : 1; }
  /** 【追加 0.3232】塗った矢印 (先が tip、from の向きから来る) */
  arrowHead(tip: Xy, from: Xy, len: number, wid: number, props: EntityProperties) {
    const dx = tip[0] - from[0], dy = tip[1] - from[1], l = Math.hypot(dx, dy);
    if (!(len > 0) || !(l > 0)) return;
    const ux = dx / l, uy = dy / l, bx = tip[0] - ux * len, by = tip[1] - uy * len, hw = wid / 2;
    const loop = [new Point2D(tip[0], tip[1]), new Point2D(bx - uy * hw, by + ux * hw), new Point2D(bx + uy * hw, by - ux * hw)];
    this.out.push(new CadHatch([loop], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, props));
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
  /** colorIndex は塗りの色 (0.1114)。要素の色 (0x34) の代わりに、同じ決まり (レベル・セルに従う) で使う */
  props(o: V8Obj, colorIndex?: number) {
    const b = o.bytes, lv = u32(b, 0x0c), level = this.levels.get(lv);
    let style = u32(b, 0x2c), weight = u32(b, 0x30), color = colorIndex ?? u32(b, 0x34);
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
    const name = level?.name ? level.name : 'Lv' + lv;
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
  /** 【追加 0.1114】閉じた形の塗り。穴の印があれば、同じセルの塗った形に輪として足す (塗った形が無ければ、塗りの属性があるときだけ塗る) */
  fillLoop(o: V8Obj, pts: Xy[], inCell: boolean) {
    const loop = pts.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1])).map(p => new Point2D(p[0], p[1]));
    if (loop.length < 3) return;
    const hole = (u32(o.bytes, 0x28) & PROP_HOLE) !== 0;
    if (hole && inCell && this.fillTarget) { this.fillTarget.boundariesArr.push(loop); return; }
    const fill = fillLinkage(o);
    if (fill < 0) return;
    const h = new CadHatch([loop], CadHatch.HatchType.SOLID, 'SOLID', 0, 1, this.props(o, fill < 256 || fill >= 0xfffffffe ? fill : undefined));
    this.out.push(h);
    if (inCell && !hole) this.fillTarget = h;
  }
  poly(pts: Xy[], closed: boolean, props: EntityProperties) {
    const c = pts.filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (c.length >= 2) this.out.push(new CadPolyline(c.map(p => new CadPolyline.Vertex(new Point2D(p[0], p[1]))), closed, props));
  }
  vertices(d: DataView, three: boolean, byteLen: number) {
    const n = d.getUint32(0x68, true), w = three ? 24 : 16, pts: Xy[] = [];
    if (0x70 + n * w > byteLen) throw new Error('頂点が足りない');
    for (let i = 0; i < n; i++) pts.push(this.pt(d, 0x70 + i * w));
    return pts;
  }
  // 要素 1 つを型ごとに図形にする。objs・i は前後の要素 (セルの部品・塗りの穴を見る) のため
  element(o: V8Obj, objs: V8Obj[], i: number) {
    const b = o.bytes;
    // 【追加 0.1114】セルの部品でない要素が来たら、塗りの的を外す (穴はそのセルの塗った形だけを抜く)
    const inCell = o.role === 0x40000000 || this.depth > 0;
    if (!inCell) this.fillTarget = null;
    if (b.length < 0x68) return;
    // 【追加 0.1114】隠した要素は描かない (タグはほとんどがこれ)。見出しの無い要素 (表など) は ここまでに来ない
    if (o.type !== 34 && (u32(b, 0x28) & PROP_HIDDEN) !== 0) { this.skipped.hidden++; return; }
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
      case 6: { const pts = this.vertices(d, three, b.length); this.fillLoop(o, pts, inCell); this.poly(pts, true, this.props(o)); return; }
      case 14: this.complexShapeFill(o, objs, i, inCell); return;   // 【追加 0.1114】複合形の塗り (輪郭は部品が描く)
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
        const c = this.pt(d, cOff);
        // 【追加 0.1114】楕円 (全周) の塗り。輪郭を 72 分割の輪にする
        if (!arc && Math.abs(sweep) >= 360) {
          const ring: Xy[] = [];
          for (let k = 0; k < 72; k++) { const t = k * Math.PI / 36; ring.push([c[0] + u[0] * Math.cos(t) + v[0] * Math.sin(t), c[1] + u[1] * Math.cos(t) + v[1] * Math.sin(t)]); }
          this.fillLoop(o, ring, inCell);
        }
        const e = cadEllipseEntity({ c, ux: u[0], uy: u[1], vx: v[0], vy: v[1], start, sweep }, this.props(o));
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
      case 33: if (!this.dimension(o, d)) this.skipped.dim++; return;   // 【変更 0.3232】長さの寸法と引出線を描く
      case 36: this.skipped.dim++; return;
      case 37: this.tag(o, d, three); return;   // 【追加 0.1114】表示するタグの値
      case 105: this.mesh(o, objs, i); return;
      default: return;   // 見出し (セル 2・文字ノード 7・複合 12・14・B スプライン 27) は部品を描く。ほかは描くものが無い
    }
  }
  /** 【追加 0.1114】複合形 (型 14) の塗り。続く部品 (線 3・折れ線 4) の点をつないで輪にする。弧などほかの部品があれば塗らない
   *  (輪郭は今までどおり部品が描く)。0x68 の数は部品の数 */
  complexShapeFill(o: V8Obj, objs: V8Obj[], i: number, inCell: boolean) {
    const hole = (u32(o.bytes, 0x28) & PROP_HOLE) !== 0;
    if (!hole && fillLinkage(o) < 0) return;
    if (hole && !(inCell && this.fillTarget) && fillLinkage(o) < 0) return;
    const n = u32(o.bytes, 0x68), pts: Xy[] = [];
    for (let j = i + 1; j < objs.length && j <= i + n && objs[j].role === 0x40000000; j++) {
      const c = objs[j], b = c.bytes;
      if (b.length < 0x70) return;
      const d = new DataView(b.buffer, b.byteOffset, b.byteLength), three = (u32(b, 0x28) & 0x800) !== 0, w = three ? 24 : 16;
      if (c.type === 3 && b.length >= 0x68 + 2 * w) pts.push(this.pt(d, 0x68), this.pt(d, 0x68 + w));
      else if (c.type === 4) pts.push(...this.vertices(d, three, b.length));
      else return;
    }
    this.fillLoop(o, pts, inCell);
  }
  /** 【追加 0.1114】タグ (型 37) の値を文字で描く。位置は 0xA0 の原点 (付けた要素の最初の点) + 0xB8 のずれ、大きさは 0xF0・0xF8 の倍率 × 6/1000、
   *  向きは 0x100 (2D は角度、3D は四元数)、揃えは 0x130、値は 0xD2 の種類 (1 文字・3 整数・4 実数) で 0x138 の長さ・0x140 から。
   *  cadkit の FORMAT_NOTES の「Displayed tags」で確かめた。隠したタグ (0x0080) は element で外してある */
  tag(o: V8Obj, d: DataView, three: boolean) {
    const b = o.bytes;
    if (b.length < 0x140) { this.skipped.tags++; return; }
    const type = u16(b, 0xd2), len = u32(b, 0x138);
    if (0x140 + len > b.length) { this.skipped.tags++; return; }
    const raw = b.subarray(0x140, 0x140 + len);
    let str = '';
    if (type === 1) str = decodeDgn8Text(raw);
    else if (type === 3 && len >= 4) str = String(d.getInt32(0x140, true));
    else if (type === 4 && len >= 8) { const v = d.getFloat64(0x140, true); str = Number.isFinite(v) ? String(Number(v.toPrecision(12))) : ''; }   // 実数の端数の誤差 (0.30000000000000004 など) を落とす
    if (!str.trim()) return;
    const hm = d.getFloat64(0xf8, true), wm = d.getFloat64(0xf0, true), m = this.xf;
    const h = hm * 6 / 1000 * this.scale * (m ? Math.hypot(m.b, m.d) : 1);
    if (!(h > 0) || !Number.isFinite(h)) { this.skipped.tags++; return; }
    const org = this.pt(d, 0xa0), off = this.vec(d.getFloat64(0xb8, true) * this.scale, d.getFloat64(0xc0, true) * this.scale);
    const p: Xy = [org[0] + off[0], org[1] + off[1]];
    let rot: number;
    const q = [0, 1, 2, 3].map(k => d.getFloat64(0x100 + k * 8, true));
    if (three || (q[0] === -1 && !q[1] && !q[2] && !q[3])) { const ax = quatAxes(d, 0x100); rot = Math.atan2(ax[1], ax[0]); }
    else rot = q[0];
    if (m) rot += Math.atan2(m.c, m.a);
    // 揃え: MicroStation の番号 (左 0〜2・中 6〜8・右 12〜14、上・中・下)。DXF の水平 (0 左・1 中・2 右) と垂直 (3 上・2 中・1 下) にする
    const j = u32(b, 0x130);
    let ha = 0, va = 0, at: Point2D | null = null;
    if (j <= 14 && j % 6 <= 2) { ha = Math.floor(j / 6); va = 3 - j % 6; at = new Point2D(p[0], p[1]); }
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(rot)) { this.skipped.tags++; return; }
    const t = new CadText(new Point2D(p[0], p[1]), h, str, rot * 180 / Math.PI, hm > 0 && wm > 0 ? wm / hm : 1, '', ha, va, at, false, this.props(o));
    t.literal = true;
    this.out.push(t);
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
export function dropInfiniteLines(ents: CadEntity[], bb: Float64Array = dgnBoxes(ents)): { ents: CadEntity[]; bb: Float64Array } {
  // 【変更 0.8621】図形の広がり (範囲の幅と高さの大きいほう) は 1 度だけ求める。0.8611 までは広がりの並びのほか、長い線かを見るたびに
  //   (線でない図形も) 範囲を求め直し、補助線のある図面ではすべての図形の範囲を 3 回求めていた (曲線は頂点を作り直す)
  // 【変更 0.8651】範囲は呼んだ側の bb (dgnBoxes) を使い、残した図形の範囲の並びも返す (円弧の直し・用紙の範囲で使い回す)
  const n = ents.length, size = new Float64Array(n);
  for (let i = 0; i < n; i++) size[i] = Math.max(bb[i * 4 + 2] - bb[i * 4], bb[i * 4 + 3] - bb[i * 4 + 1]);   // Bounds2D の width・height と同じ
  // 図形 i が長さ limit を超える線か
  const isLong = (i: number, limit: number) => ents[i] instanceof CadLine && size[i] > limit;
  let top = -Infinity, finite = 0;
  for (const v of size) if (isFinite(v)) { finite++; if (v > top) top = v; }
  if (finite < 2 || !(top > DGN_INFINITE_LINE)) return { ents, bb };
  let lim = DGN_INFINITE_LINE;
  let restN = 0;
  for (let i = 0; i < n; i++) if (!isLong(i, lim)) restN++;
  if (!restN) return { ents, bb };
  const bd = dgnBoxesUnion(bb, i => !isLong(i, DGN_INFINITE_LINE));
  lim = Math.max(lim, 1000 * Math.max(bd.width(), bd.height()));
  const kept: CadEntity[] = [], kb: number[] = [];
  for (let i = 0; i < n; i++) if (!isLong(i, lim)) { kept.push(ents[i]); kb.push(bb[i * 4], bb[i * 4 + 1], bb[i * 4 + 2], bb[i * 4 + 3]); }
  if (kept.length < n) ParseWarn.skip('DGN V8', new Error('無限に伸びた補助線 ' + (n - kept.length) + ' 本は描いていません'));
  return { ents: kept, bb: kept.length < n ? Float64Array.from(kb) : bb };
}

// DGN V8 (複合文書) を読む: 名前の頁からレベルの表と共有セルの定義を集め、モデルごとに要素を ModelReader で図形にして 1 枚ずつのシートにする
class DgnV8Reader {
  // DGN V8 (複合文書) を読む。名前の頁からレベルの表と共有セルの定義を集め、モデルの頁の要素を図形にする
  static parse(buffer: ArrayBuffer) {
    const cf = readCompound(new Uint8Array(buffer));
    const names = Array.from(cf.files.keys());
    // 【変更 0.8461】後ろが欠けて目次が読めないものは、「DGN V8 ではありません」でなく切れていると知らせる
    if (!cf.files.has('/Dgn~H') || !names.some(n => n.startsWith('/Dgn-Md/'))) {
      if (cf.cut) throw new FormatError('DGN V8 の複合文書が読めません: ファイルが途中で切れていて、目次 (FAT・ディレクトリ) の後ろが欠けています。');
      throw new UserError('この複合文書は DGN V8 ではありません。');
    }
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
          // 【変更 0.1114】同じ番号が後の表にもう一度出たら、最初のものを使う (MicroStation と同じ。cadkit の FORMAT_NOTES の Second level table)
          const id = u32(o.bytes, 0x20);
          if (!levels.has(id)) levels.set(id, { name: nameLinkage(o) || '', style: u32(o.bytes, 0x40), weight: u32(o.bytes, 0x44), color: u32(o.bytes, 0x48), flags: o.bytes.length >= 0x2c ? u32(o.bytes, 0x28) : null });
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
    const used = new Set<string>(), sheets: { name: string; ents: CadEntity[]; unit: number; bounds: Bounds2D }[] = [];
    let dim = '', shared = 0, dims = 0, hidden = 0, badTags = 0;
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
        const scale = uor > 0 && Number.isFinite(uor) ? 1 / uor : 1;
        const is2d = (u32(h, off) & 0x00800000) !== 0;
        if (!dim || !is2d) dim = is2d ? 'V8 2D' : 'V8 3D (XY へ投影)';
        const m = new ModelReader(scale, origin.every(isFinite) ? origin : [0, 0], levels, used, defs);
        for (const page of sortedPages(names.filter(x => x.startsWith(st + '/Dgn^G/')))) {
          const objs = pageObjects(cf.read(page) as Uint8Array);
          for (let i = 0; i < objs.length; i++) {
            try { m.element(objs[i], objs, i); } catch (e) { ParseWarn.skip('DGN V8 型 ' + objs[i].type, e); }
          }
        }
        shared += m.skipped.shared; dims += m.skipped.dim; hidden += m.skipped.hidden; badTags += m.skipped.tags;
        if (m.out.length) {
          // 【変更 0.8651】図形の範囲は 1 度だけ求め、補助線の除き・円弧の直し・用紙の範囲で使い回す
          const d = dropInfiniteLines(m.out);
          const ents = tightenDgnArcs(d.ents, d.bb);
          sheets.push({ name: modelNames.get(st) || st.slice(st.lastIndexOf('#')), ents, unit: scale, bounds: dgnBoxesUnion(d.bb) });
        }
      } catch (e) { ParseWarn.skip('DGN V8 ' + st, e); }
    }
    if (shared) ParseWarn.skip('DGN V8', new Error('定義が見つからない共有セルの配置 ' + shared + ' 件は描いていません'));
    if (dims) ParseWarn.skip('DGN V8', new Error('寸法の要素 ' + dims + ' 件は描いていません'));
    if (badTags) ParseWarn.skip('DGN V8', new Error('値を読めなかったタグ ' + badTags + ' 件は描いていません'));
    if (hidden) ParseWarn.skip('DGN V8', new Error('隠した要素 ' + hidden + ' 件は描いていません (MicroStation でも表示されない要素)'));
    if (!sheets.length) throw new UserError('この DGN から図形を読めませんでした。');
    // 【変更 0.1114】レベルの表示・凍結・印刷の印を画層に写す (0.1113 までは全部表示)。印の無い表 (古い書き手) は表示のまま。
    //   使う画層がすべて隠れるときは、図面が空に見えるので全部表示にして知らせる
    const byName = new Map<string, Level>();
    for (const lv of Array.from(levels.values())) if (lv.name && !byName.has(lv.name)) byName.set(lv.name, lv);
    const shownOf = (n: string) => { const f = byName.get(n)?.flags; return !f || ((f & LEVEL_SHOWN) !== 0 && (f & LEVEL_FROZEN) === 0); };   // 0 は印の無い表とみなす
    const names2 = Array.from(used).sort();
    const allHidden = names2.length > 0 && names2.every(n => !shownOf(n));
    const off = names2.filter(n => !shownOf(n));
    if (allHidden) ParseWarn.skip('DGN V8', new Error('すべてのレベルが非表示になっていたので、全部表示しています'));
    else if (off.length) ParseWarn.skip('DGN V8', new Error('非表示のレベル ' + off.length + ' 個 (' + off.slice(0, 5).join('、') + (off.length > 5 ? ' ほか' : '') + ') は隠しています。画層の一覧で表示できます'));
    const layers: Record<string, CadLayer> = {};
    for (const n of names2) {
      // 印刷しない印 (0x00400000 が無い) は写さない。Qolédé の画層の plottable が偽だと画面にも出さないが、MicroStation は画面には出す
      layers[n] = new CadLayer(n, CadColor.byIndex(7), allHidden || shownOf(n), true);
    }
    let layouts: PaperLayout[] = [], entities: CadEntity[] = [];
    if (sheets.length === 1) entities = sheets[0].ents;
    else layouts = sheets.map(s => {
      const b = s.bounds;   // 【変更 0.8651】読んだときに求めた範囲 (0.8641 までは図形の範囲をここと下の span で 2 回求め直した)
      const fb = new Bounds2D(b.minX, b.minY, b.maxX, b.maxY);
      return new PaperLayout(s.ents, fb, fb, [], 0, 0, 0, s.name);
    });
    const doc = new CadDocument(new CadHeader({}), layers, {}, entities, layouts, LINE_TYPES);
    let span = 0;
    for (const s of sheets) { const b = s.bounds; span = Math.max(span, b.width(), b.height()); }
    (doc.header() as CadHeader).variables = { $DGNVERSION: dim, $MMPERUNIT: span > 0 && Number.isFinite(span) ? 841 / span : 1, $LWPXPERMM: DGN_LW_PX_PER_MM, $LWPXBASEMM: DGN_LW_BASE_MM };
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
