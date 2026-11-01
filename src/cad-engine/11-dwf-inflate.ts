// 【追加 0.586】W2D の圧縮の展開。形式の決まりは ezdwf (https://github.com/monozukuri-ai/ezdwf、MIT、(c) 2026 neka-nat) で確かめ、
// コードは写さずに書いた。W2D の zlib は形式で決まった辞書を前提にしている。ブラウザーの DecompressionStream は
// 辞書を渡せないので、inflate もここに書く。
import { FormatError, UserError } from '../common/errors';
import { W2D_EXPANDED_BYTES } from '../common/limits';

export interface Expanded { bytes: Uint8Array; consumed: number; }

class Out {
  buf: Uint8Array; n: number;
  constructor(prefix: Uint8Array) { this.buf = new Uint8Array(Math.max(65536, prefix.length * 2)); this.buf.set(prefix); this.n = prefix.length; }
  need(k: number) {
    if (this.n + k > W2D_EXPANDED_BYTES) throw new UserError('W2D の展開後の大きさが上限を超えました。');
    if (this.n + k > this.buf.length) { const b = new Uint8Array(Math.max(this.buf.length * 2, this.n + k)); b.set(this.buf.subarray(0, this.n)); this.buf = b; }
  }
}
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
interface Huff { count: Int32Array; symbol: Int32Array; }
function huff(lengths: ArrayLike<number>, n: number): Huff {
  const count = new Int32Array(16), symbol = new Int32Array(n), offs = new Int32Array(16);
  for (let i = 0; i < n; i++) count[lengths[i]]++;
  count[0] = 0;
  for (let i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
  for (let i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
  return { count, symbol };
}
const broken = () => new FormatError('W2D の圧縮データが壊れています。');
// 【追加 0.594】展開の差し替え口。11-dwf-inflate-wasm が Rust の版を入れる。null を返したときは TypeScript の版で読む
export type InflateEngine = (input: Uint8Array, start: number, prefix: Uint8Array) => Expanded | null;
let inflateEngine: InflateEngine | null = null;
export function useInflateEngine(f: InflateEngine | null) { inflateEngine = f; }
/** DEFLATE を展開する。prefix は辞書 (距離の参照先)。返すのは prefix を除いた分 */
export function inflateRaw(input: Uint8Array, start: number, prefix: Uint8Array): Expanded {
  return (inflateEngine && inflateEngine(input, start, prefix)) || inflateRawTs(input, start, prefix);
}
export function inflateRawTs(input: Uint8Array, start: number, prefix: Uint8Array): Expanded {
  let p = start, bits = 0, nb = 0;
  const out = new Out(prefix);
  const need = (k: number) => {
    while (nb < k) { if (p >= input.length) throw broken(); bits |= input[p++] << nb; nb += 8; }
    const v = bits & ((1 << k) - 1); bits >>>= k; nb -= k; return v;
  };
  const decode = (h: Huff) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len <= 15; len++) {
      code |= need(1);
      const c = h.count[len];
      if (code - c < first) return h.symbol[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw broken();
  };
  let last = 0;
  while (!last) {
    last = need(1);
    const type = need(2);
    if (type === 0) {
      bits = 0; nb = 0;
      if (p + 4 > input.length) throw broken();
      const len = input[p] | (input[p + 1] << 8); p += 4;
      if (p + len > input.length) throw broken();
      out.need(len); out.buf.set(input.subarray(p, p + len), out.n); out.n += len; p += len;
      continue;
    }
    if (type === 3) throw broken();
    let lit: Huff, dist: Huff;
    if (type === 1) {
      const l = new Uint8Array(288); l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
      lit = huff(l, 288); dist = huff(new Uint8Array(30).fill(5), 30);
    } else {
      const nlen = need(5) + 257, ndist = need(5) + 1, ncode = need(4) + 4, cl = new Uint8Array(19);
      for (let i = 0; i < ncode; i++) cl[ORDER[i]] = need(3);
      const ch = huff(cl, 19), ls = new Uint8Array(320);
      for (let i = 0; i < nlen + ndist;) {
        const sym = decode(ch);
        if (sym < 16) ls[i++] = sym;
        else {
          if (sym === 16 && !i) throw broken();
          const prev = sym === 16 ? ls[i - 1] : 0;
          let rep = sym === 16 ? 3 + need(2) : sym === 17 ? 3 + need(3) : 11 + need(7);
          if (i + rep > nlen + ndist) throw broken();
          while (rep--) ls[i++] = prev;
        }
      }
      lit = huff(ls.subarray(0, nlen), nlen); dist = huff(ls.subarray(nlen, nlen + ndist), ndist);
    }
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) { out.need(1); out.buf[out.n++] = sym; continue; }
      if (sym === 256) break;
      if (sym > 285) throw broken();
      const len = LEN_BASE[sym - 257] + need(LEN_EXTRA[sym - 257]);
      const ds = decode(dist);
      if (ds > 29) throw broken();
      const d = DIST_BASE[ds] + need(DIST_EXTRA[ds]);
      if (d > out.n) throw broken();
      out.need(len);
      const b = out.buf;
      for (let i = 0, f = out.n - d, t = out.n; i < len; i++) b[t++] = b[f++];
      out.n += len;
    }
  }
  // 読み過ぎたバイトを戻す
  p -= Math.floor(nb / 8);
  return { bytes: out.buf.slice(prefix.length, out.n), consumed: p - start };
}

export function adler32(b: Uint8Array) {
  let x = 1, y = 0;
  for (let i = 0; i < b.length; i++) { x = (x + b[i]) % 65521; y = (y + x) % 65521; }
  return ((y << 16) | x) >>> 0;
}

// ---- 形式で決まった辞書 -------------------------------------------------------------------------
const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
/** 既定の色表 (WHIP の 256 色)。r, g, b, a の並び */
export function w2dDefaultColors(): number[] {
  const L = [0, 51, 102, 153, 204, 255];
  const G = [0, 13, 26, 40, 53, 67, 80, 93, 107, 120, 134, 147, 161, 174, 187, 201, 214, 228, 241, 255];
  const out: number[] = [];
  const add = (r: number, g: number, b: number) => out.push(r, g, b, 255);
  for (const c of [[0, 0, 0], [0, 0, 128], [0, 128, 0], [0, 128, 128], [128, 0, 0], [128, 0, 128], [128, 128, 0], [192, 192, 192], [192, 220, 192], [240, 202, 166]]) add(c[0], c[1], c[2]);
  for (const b of L) for (const g of L) for (const r of L) add(r, g, b);
  for (const v of G) add(v, v, v);
  for (const c of [[240, 251, 255], [164, 160, 160], [128, 128, 128], [0, 0, 255], [0, 255, 0], [0, 255, 255], [255, 0, 0], [255, 0, 255], [255, 255, 0], [255, 255, 255]]) add(c[0], c[1], c[2]);
  return out;
}
function deBruijn() {
  const st = new Array(6).fill(0), seq: number[] = [];
  const gen = (t: number, per: number) => {
    if (t > 4) { if (4 % per === 0) for (let i = 1; i <= per; i++) seq.push(st[i]); return; }
    st[t] = st[t - per]; gen(t + 1, per);
    for (let d = st[t - per] + 1; d < 10; d++) { st[t] = d; gen(t + 1, t); }
  };
  gen(1, 1);
  return seq.concat(seq.slice(0, 3)).map(d => 48 + d);
}
let dictCache: Uint8Array | null = null;
export function w2dZlibDictionary() {
  if (dictCache) return dictCache;
  const texts = ['(NamedView ', '(Author ', '(Background ', '(Bezier ', '(Bounds ', '(Clip ', '(Color ', '(ColorMap ', '(Comment ', '(Created ', '(Creator ', '(Description ', '(DrawingInfo ',
    ")(Embed 'image/vnd.dwg;' 'AutoCAD-r13' 'unknown.dwg' '')", '(View ', '(Gouraud ', '(Image ', '(Layer ', '(LineCap ', '(LineJoin ', '(LinePattern ', '(LineWeight ', '(Modified ', '(Projection ', '(Scale ',
    '(SourceCreated ', '(SourceFilename ', '(SourceModified ', '(Text ', "(URL 'http://www.com')", "'ftp://ftp."];
  const head = [123, 4, 4, 0, 0, 1, 0, 0];
  const d = [...ascii('(DashPattern (LineStyle (Copyright (Keywords (Viewport (CodePage '), ...head, ...w2dDefaultColors()];
  for (const t of texts) d.push(...ascii(t));
  d.push(...deBruijn(), ...head, 0xff);
  return (dictCache = Uint8Array.from(d));
}
function legacyAci(white: boolean) {
  const first = white
    ? [[255, 255, 255], [0, 0, 255], [0, 255, 255], [0, 255, 0], [255, 255, 0], [255, 0, 0], [255, 0, 255], [0, 0, 0], [128, 128, 128], [192, 192, 192]]
    : [[0, 0, 0], [0, 0, 255], [0, 255, 255], [0, 255, 0], [255, 255, 0], [255, 0, 0], [255, 0, 255], [255, 255, 255], [128, 128, 128], [192, 192, 192]];
  const levels = white
    ? [[0, 63, 127, 159, 191, 223, 255], [0, 41, 82, 103, 124, 145, 165], [0, 31, 63, 79, 95, 111, 127], [0, 19, 38, 47, 57, 66, 76], [0, 9, 19, 23, 28, 33, 38]]
    : [[0, 63, 127, 159, 191, 223, 255], [0, 51, 102, 127, 153, 178, 204], [0, 38, 76, 95, 114, 133, 153], [0, 31, 63, 79, 95, 111, 127], [0, 19, 38, 47, 57, 66, 76]];
  const out: number[] = [];
  for (const c of first) out.push(c[0], c[1], c[2], 255);
  for (let hue = 0; hue < 24; hue++) {
    const sec = Math.floor(hue / 4), rem = hue % 4;
    for (const row of levels) {
      const low = row[[0, 1, 2, 4][rem]], high = row[6], desc = [high, row[4], row[2], row[1]][rem];
      const c1 = [[high, low, 0], [desc, high, 0], [0, high, low], [0, desc, high], [low, 0, high], [high, 0, desc]][sec];
      out.push(c1[2], c1[1], c1[0], 255);
      const pl = row[[2, 3, 4, 5][rem]], pd = [high, row[5], row[4], row[3]][rem], m = row[2];
      const c2 = [[high, pl, m], [pd, high, m], [m, high, pl], [m, pd, high], [pl, m, high], [high, m, pd]][sec];
      out.push(c2[2], c2[1], c2[0], 255);
    }
  }
  for (const g of white ? [0, 45, 91, 137, 183, 179] : [51, 91, 132, 173, 214, 255]) out.push(g, g, g, 255);
  return out;
}
export function w2dLzHistory() {
  const d = w2dZlibDictionary(), w = legacyAci(true), k = legacyAci(false), out = new Uint8Array(d.length + w.length - 1 + k.length);
  out.set(d); out.set(w.slice(1), d.length); out.set(k, d.length + w.length - 1);
  return out;
}

/** zlib の包み。FDICT があれば W2D の辞書を使う */
export function expandZlib(input: Uint8Array, start: number): Expanded {
  if (start + 2 > input.length) throw broken();
  const flg = input[start + 1];
  if ((input[start] & 0x0f) !== 8 || ((input[start] << 8) | flg) % 31) throw new FormatError('W2D の zlib の見出しが正しくありません。');
  let p = start + 2, dict: Uint8Array = new Uint8Array(0);
  if (flg & 0x20) {
    const id = ((input[p] << 24) | (input[p + 1] << 16) | (input[p + 2] << 8) | input[p + 3]) >>> 0;
    if (id !== 0x5cbc15b9) throw new FormatError('W2D の zlib が知らない辞書を求めています。');
    dict = w2dZlibDictionary(); p += 4;
  }
  const r = inflateRaw(input, p, dict);
  return { bytes: r.bytes, consumed: p - start + r.consumed + 4 };   // 末尾の adler32
}

/** 古い DWF の LZ。revision は版の 10 進 (0.55 → 55)。23 以上は辞書を先に置き、参照は末尾から数える */
export function expandLz(input: Uint8Array, start: number, revision: number): Expanded {
  const HIST = 65536, preset = revision >= 23 ? w2dLzHistory() : new Uint8Array(0);
  const out = new Out(preset);
  let p = start;
  for (;;) {
    if (p >= input.length) throw broken();
    const code = input[p++];
    if (code === 0) return { bytes: out.buf.slice(preset.length, out.n), consumed: p - start };
    let lit = code & 0x0f, comp = code >> 4;
    if (lit === 15) { if (p >= input.length) throw broken(); lit += input[p++]; }
    if (p + lit > input.length) throw broken();
    out.need(lit); out.buf.set(input.subarray(p, p + lit), out.n); out.n += lit; p += lit;
    if (!comp) continue;
    const ext = comp === 15;
    comp += 3;
    if (ext) { if (p >= input.length) throw broken(); comp += input[p++]; }
    if (p + 2 > input.length) throw broken();
    const enc = input[p] | (input[p + 1] << 8); p += 2;
    const windowLen = Math.min(out.n, HIST), winStart = out.n - windowLen;
    if (revision >= 23 && enc + 1 > windowLen) throw broken();
    const from = revision >= 23 ? out.n - (enc + 1) : winStart + enc;
    if (from >= out.n) throw broken();
    out.need(comp);
    for (let i = 0; i < comp; i++) { if (from + i >= out.n) throw broken(); out.buf[out.n] = out.buf[from + i]; out.n++; }
  }
}
