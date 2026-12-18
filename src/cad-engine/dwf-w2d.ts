// 【追加 0.586】DWF の W2D の図形の流れを読み、形の一覧 (W2dShape) にする。座標は W2D の論理座標のまま。
// 紙への変換は dwf.ts がする。決まりは ezdwf (MIT) で確かめ、コードは写さずに書いた。
import { FormatError, UserError } from '../common/errors';
import { W2D_ASCII_DEPTH, W2D_EXPANDED_BYTES, W2D_NEST } from '../common/limits';
import { ParseWarn } from './model';
import { expandLz, expandZlib } from './inflate';
import { w2dDefaultColors } from './w2d-dict';   // 【変更 0.1009】0.1008 までは inflate
import { decodeShortText } from '../common/text-encoding';   // 【追加 0.2501】
import { withKernels } from '../common/kernels';   // 【追加 0.8911】
import { w2dLzHistory, w2dZlibDictionary } from './w2d-dict';   // 【追加 0.8911】部品に渡す展開の辞書

export interface W2dStyle { color: number[] | null; layer: string; weight: number; pattern: string; fontH: number; fontRot: number; fontWidth: number; }
export type W2dShape =
  | { k: 'line'; p: number[]; s: W2dStyle }       // p は x, y の並び
  | { k: 'poly'; p: number[]; s: W2dStyle }
  | { k: 'fill'; loops: number[][]; s: W2dStyle }
  | { k: 'tri'; p: number[]; s: W2dStyle }
  | { k: 'mark'; p: number[]; s: W2dStyle }
  | { k: 'bez'; p: number[]; s: W2dStyle }
  | { k: 'ell'; c: number[]; a: number; b: number; start: number; end: number; tilt: number; s: W2dStyle }
  | { k: 'text'; p: number[]; text: string; h: number; s: W2dStyle }
  // 【追加 0.1091】画像。p は左下・右上 (論理座標)、map は色表 (r, g, b, a の平らな並び)、data は中身 (形は dwf-image が読む)
  | { k: 'image'; p: number[]; format: string; cols: number; rows: number; map: number[]; data: Uint8Array; s: W2dStyle };

type Node = string | Node[];
/** 拡張 ASCII の ( … ) を木にする。文字列は「'」を外したものを { q: } ではなく文字列で返す */
// 【変更 0.604】括弧の入れ子に上限 (W2D_ASCII_DEPTH)。入れ子 2 万で呼び出しの深さの上限を超えて投げていた (コードレビュー_0602 の W2)
function parseAscii(b: Uint8Array, start: number, end: number): Node[] {
  let p = start;
  const list = (depth: number): Node[] => {
    if (depth > W2D_ASCII_DEPTH) throw new FormatError('W2D の括弧の入れ子が深すぎる');
    const out: Node[] = [];
    p++;
    while (p < end) {
      const c = b[p];
      if (c === 0x29) { p++; return out; }
      if (c === 0x28) { out.push(list(depth + 1)); continue; }
      if (c === 0x20 || c === 9 || c === 10 || c === 13 || c === 0x2c) { p++; continue; }
      if (c === 0x27 || c === 0x22) {
        const q = c, raw: number[] = [];
        p++;
        while (p < end && b[p] !== q) { if (b[p] === 0x5c) p++; raw.push(b[p++]); }
        p++;
        out.push(q === 0x22 ? hexText(raw) : decodeBytes(Uint8Array.from(raw)));
        continue;
      }
      if (c === 0x7b) { const s = skipBrace(b, p, end); out.push(s.text); p = s.end; continue; }
      let s = '';
      while (p < end && ![0x20, 9, 10, 13, 0x2c, 0x28, 0x29].includes(b[p])) s += String.fromCharCode(b[p++]);
      out.push(s);
    }
    return out;
  };
  return list(0);
}
function u32(b: Uint8Array, o: number) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
/** 【追加 0.604】バイトの並びを 1 バイト 1 文字の文字列にする。fromCharCode(...配列) は引数の数の上限で投げるので 8192 ずつ */
function charsOf(raw: ArrayLike<number>, from = 0, to = raw.length) {
  let s = '';
  for (let i = from; i < to; i += 8192) s += String.fromCharCode.apply(null, Array.prototype.slice.call(raw, i, Math.min(to, i + 8192)) as number[]);
  return s;
}
// 4 字ずつの 16 進 (UTF-16 の符号) で書いた文字なら元の文字に戻す。そうでなければ 1 バイト 1 字のまま返す
function hexText(raw: number[]) {
  const s = charsOf(raw);
  if (raw.length % 4 || /[^0-9a-fA-F]/.test(s)) return s;
  let out = '';
  for (let i = 0; i < s.length; i += 4) out += String.fromCharCode(parseInt(s.slice(i, i + 4), 16));
  return out;
}
/** UTF-8 で読めなければ cp932 (日本語の古い DWF) */
// 【変更 0.2501】common/text-encoding の decodeShortText (短い Shift_JIS の半角カナを UTF-8 の欧文字と読まない。P7)
function decodeBytes(b: Uint8Array) {
  return decodeShortText(b) ?? new TextDecoder('shift_jis').decode(b);
}
/** 拡張 ASCII の中の { 長さ … } は UTF-16 の文字列 (長さは文字数)。バイト数の書き手もある */
function skipBrace(b: Uint8Array, p: number, end: number) {
  if (p + 5 > end) throw new FormatError('W2D の文字列が途中で切れている');
  const n = u32(b, p + 1), body = p + 5;
  for (const len of [n * 2, n, n - 1]) {
    const q = body + len;
    if (len >= 0 && q < end && b[q] === 0x7d) {
      let text = '';
      if (len === n * 2) for (let i = 0; i < n; i++) text += String.fromCharCode(b[body + i * 2] | (b[body + i * 2 + 1] << 8));
      return { end: q + 1, text };
    }
  }
  throw new FormatError('W2D の文字列の長さが正しくない');
}

// 【変更 0.604】再帰と push(...配列) をやめ、積み木 (stack) で回す。20 万個の数で引数の数の上限を超えて投げていた (W2)
function flatNums(nodes: Node[]): number[] {
  const out: number[] = [];
  const stack: { list: Node[]; i: number }[] = [{ list: nodes, i: 0 }];
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.i >= top.list.length) { stack.pop(); continue; }
    const n = top.list[top.i++];
    if (typeof n === 'string') { const v = Number(n); if (n !== '' && Number.isFinite(v)) out.push(v); } else stack.push({ list: n, i: 0 });
  }
  return out;
}
const PATTERN_DOTS = new Set([3, 17, 23]), PATTERN_DASHDOT = new Set([4, 14, 15, 16, 20, 21, 22, 26, 27, 28]);
function patternOf(i: number) { return i <= 1 ? '' : PATTERN_DOTS.has(i) ? 'DWF_DOT' : PATTERN_DASHDOT.has(i) ? 'DWF_DASHDOT' : 'DWF_DASH'; }
// 線の模様の名前 (solid・dash・dot など) を、描く側の線種 (DWF_DASH・DWF_DOT・DWF_DASHDOT、実線は '') に寄せる
function patternName(n: string) {
  const s = n.toLowerCase();
  if (!s || s === 'solid' || s === 'null') return '';
  if (s.includes('dot') && s.includes('dash')) return 'DWF_DASHDOT';
  return s.includes('dot') ? 'DWF_DOT' : 'DWF_DASH';
}

/** 【追加 0.1091】画像の命令の番号 → 形の名前 (ezdwf の image_format_for_opcode と同じ並び) */
const W2D_IMAGE_FORMATS: Record<number, string> = { 2: 'bitonal_mapped', 3: 'group3x_mapped', 4: 'indexed', 5: 'mapped', 6: 'rgb', 7: 'rgba', 8: 'jpeg', 9: 'group4', 0x0c: 'png', 0x0d: 'group4x_mapped' };
/** images は描けない画像の数 (【変更 0.1091】0.1090 までは画像の数) */
export interface W2dResult { shapes: W2dShape[]; version: string; images: number; complete: boolean; }

// 【追加 0.8911】W2D の読み取りは rust/kernels (w2d.rs) で行う。下の decodeW2dTs (0.8910 までの decodeW2d) をそのまま写したもので、
//   形・書式・誤り (種類・文・止めた位置)・途中で読めない記録があればそこまでの形を残す所まで同じ。JS がするのは文字を作る所
//   (ASCII でないバイトを decodeBytes で読む・Math.hypot) と形の物を作る所だけ。文字の中身で動きが変わる所 (数として読む・
//   命令の名前と比べるなど) に ASCII でない文字が来たときと、部品が使えないときは decodeW2dTs で読む。
//   試験 tests/unit/wasm-kernels-8911.test.ts が凍結した tests/unit/ref/dwf-w2d-ts.ts と比べる (乱数と実物)。
/** 【追加 0.8911】部品を使うか (試験で切り替える)。last は最後の読みで使った道 ('kernel'・'ts'・'fallback' = 部品が JS の版に回した)。
 *  step は部品が 1 度に返す並びの数の目安 (2 MB。試験では小さくして区切りをまたぐ所を確かめる) */
export const w2dKernelTuning = { kernel: true, last: '', step: 1 << 18 };
/** 【追加 0.8911】部品の誤りの番号 → 投げる誤り (w2d.rs の E_*) */
const W2D_ERRORS: Record<number, [string, boolean]> = {
  1: ['W2D の括弧の入れ子が深すぎる', false], 2: ['W2D の文字列が途中で切れている', false], 3: ['W2D の文字列の長さが正しくない', false],
  4: ['W2D が途中で切れている', false], 5: ['W2D の数が読めない', false], 6: ['W2D の文字の指定が正しくない', false],
  7: ['W2D の見出しがありません。', false], 8: ['W2D の圧縮の入れ子が多すぎます。', true], 9: ['W2D の圧縮の後ろの閉じかっこが無い', false],
  10: ['W2D の展開後の大きさが上限を超えました。', true], 11: ['W2D の拡張レコードの長さが正しくない', false], 12: ['W2D の画像の色表が切れている', false],
  14: ['W2D の zlib の見出しが正しくありません。', false], 15: ['W2D の zlib が知らない辞書を求めています。', false], 16: ['W2D の圧縮データが壊れています。', false],
};
const W2D_PATTERNS = ['', 'DWF_DOT', 'DWF_DASHDOT', 'DWF_DASH'];
const W2D_ARRAY_KINDS = ['line', 'poly', 'tri', 'mark', 'bez'] as const;
let w2dDicts: { colors: Uint8Array; zdict: Uint8Array; lz: Uint8Array } | null = null;

// W2D (DWF の 2D の描画の流れ) を頭から読み、形 (線・折れ線・塗り・楕円・文字・画像) の並びにする。色・画層・太さ・線の模様は読んだ時点の状態を形に持たせる
export function decodeW2d(input: Uint8Array): W2dResult {
  if (w2dKernelTuning.kernel) {
    w2dKernelTuning.last = 'ts';
    let out: W2dKernelOut | null = null;
    try {
      out = decodeW2dKernels(input);
    } catch (e) {
      ParseWarn.skip('decodeW2dKernels', e);   // 部品が使えない (読み込めない・メモリー不足)。JS の版で読む
    }
    if (out) {
      w2dKernelTuning.last = 'kernel';
      const { result, error } = out;
      if (error) {
        if (error.header || !result.shapes.length) throw error.e;
        ParseWarn.skip('W2D (' + error.start + ')', error.e);
      }
      return result;
    }
    return decodeW2dTs(input);   // last は 'fallback' (部品が回した) か 'ts'
  }
  w2dKernelTuning.last = 'ts';
  return decodeW2dTs(input);
}

interface W2dKernelOut { result: W2dResult; error: { e: Error; start: number; header: boolean } | null }
/** 【追加 0.8911】部品 (w2d_begin・w2d_step) で読み、並びから形を作る。部品が JS の版に回したときは null (last = 'fallback') */
function decodeW2dKernels(input: Uint8Array): W2dKernelOut | null {
  w2dDicts ??= { colors: Uint8Array.from(w2dDefaultColors()), zdict: w2dZlibDictionary(), lz: w2dLzHistory() };
  const d = w2dDicts;
  return withKernels((k, put) => {
    const i = put(input), c = put(d.colors), z = put(d.zdict), l = put(d.lz);
    try {
      if (k.w2d_begin(i.ptr, i.len, c.ptr, c.len, z.ptr, z.len, l.ptr, l.len, W2D_EXPANDED_BYTES, W2D_NEST, W2D_ASCII_DEPTH) === 3) { w2dKernelTuning.last = 'fallback'; return null; }
      const r = new W2dOutReader();
      for (;;) {
        const st = k.w2d_step(w2dKernelTuning.step);   // 区切って受け取り、部品のメモリーを膨らませない (一度に受けると 2 倍ほど遅い)
        if (st === 3) { w2dKernelTuning.last = 'fallback'; return null; }
        if (st !== 0 && st !== 1) throw new Error('w2d_step: ' + st);
        const done = r.chunk(new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0), new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0));
        k.result_clear();
        if (done) return done;
      }
    } finally {
      k.w2d_end();
    }
  });
}
/** 【追加 0.8911】w2d.rs の並び (区切りごと) を形にする。書式と文字の表は区切りをまたいで持つ */
class W2dOutReader {
  styles: W2dStyle[] = [];
  shapes: W2dShape[] = [];
  strs: string[] = [];
  /** 区切り 1 つを読む。終わりなら結果を返す */
  chunk(f: Float64Array, pool: Uint8Array): W2dKernelOut | null {
    const { styles, shapes, strs } = this;
    const end = f[0];
    let t = end;
    const done = f[t++] === 1;
    let tail: number[] = [];
    if (done) { tail = [f[t], f[t + 1], f[t + 2], f[t + 3], f[t + 4], f[t + 5]]; t += 6; }
    // 新しい文字 (切れ端: 0 = UTF-16 の符号、1 = decodeBytes で読むバイト)
    for (let s = f[t++]; s > 0; s--) {
      let text = '';
      for (let n = f[t++]; n > 0; n--) {
        const kind = f[t++], off = f[t++], len = f[t++];
        if (kind === 1) text += decodeBytes(pool.slice(off, off + len));
        else for (let a = 0; a < len; a += 8192) text += String.fromCharCode.apply(null, Array.from(new Uint16Array(pool.slice(off + a * 2, off + Math.min(len, a + 8192) * 2).buffer)));
      }
      strs.push(text);
    }
    const nums = (p: number, n: number) => { const v: number[] = []; for (let j = p; j < p + n; j++) v.push(f[j]); return v; };   // Array.from(subarray) より速い
    let p = 1;
    while (p < end) {
      const kind = f[p++];
      if (kind === 1) {
        const cl = f[p++];
        const color = cl < 0 ? null : nums(p, cl);
        if (cl > 0) p += cl;
        const lk = f[p++], lv = f[p++];
        styles.push({ color, layer: lk === 0 ? strs[lv] : 'Layer ' + lv, weight: f[p + 1], pattern: W2D_PATTERNS[f[p]], fontH: f[p + 2], fontRot: f[p + 3], fontWidth: f[p + 4] });   // 番号は出した順
        p += 5;
        continue;
      }
      const s = styles[f[p++]];
      switch (kind) {
        case 10: case 11: case 12: case 13: case 14: {
          const n = f[p++], v = nums(p, n);
          p += n;
          shapes.push({ k: W2D_ARRAY_KINDS[kind - 10], p: v, s });
          break;
        }
        case 15: {
          const loops: number[][] = [];
          for (let m = f[p++]; m > 0; m--) { const n = f[p++]; loops.push(nums(p, n)); p += n; }
          shapes.push({ k: 'fill', loops, s });
          break;
        }
        case 16: shapes.push({ k: 'ell', c: [f[p], f[p + 1]], a: f[p + 2], b: f[p + 3], start: f[p + 4], end: f[p + 5], tilt: f[p + 6], s }); p += 7; break;
        case 17: {
          const text = strs[f[p + 2]];
          if (text) shapes.push({ k: 'text', p: [f[p], f[p + 1]], text, h: Math.hypot(f[p + 3], f[p + 4]), s });   // 高さは外枠の左辺の長さ (無ければ 0)
          p += 5;
          break;
        }
        case 18: {
          const v = nums(p, 4), format = strs[f[p + 4]], cols = f[p + 5], rows = f[p + 6], ml = f[p + 7];
          p += 8;
          const map = nums(p, ml);
          p += ml;
          const off = f[p++], len = f[p++];
          shapes.push({ k: 'image', p: v, format, cols, rows, map, data: pool.slice(off, off + len), s });
          break;
        }
        default: throw new Error('w2d_step の並びが正しくない (' + kind + ')');
      }
    }
    if (!done) return null;
    const [images, complete, code, start, op, version] = tail;
    let error: W2dKernelOut['error'] = null;
    if (code) {
      const known = W2D_ERRORS[code];
      const e = code === 13 ? new FormatError('W2D の知らない命令 0x' + op.toString(16)) : known[1] ? new UserError(known[0]) : new FormatError(known[0]);
      error = { e, start, header: start < 0 };
    }
    return { result: { shapes, version: strs[version], images, complete: complete === 1 }, error };
  }
}

/** 【変更 0.8911】0.8910 までの decodeW2d (TypeScript の版)。部品が使えないときと、部品が JS の版に回したときに使う */
export function decodeW2dTs(input: Uint8Array): W2dResult {
  let b = input, p = 0;
  const shapes: W2dShape[] = [];
  let images = 0, complete = true, cx = 0, cy = 0;
  let colors = w2dDefaultColors(), colorIndex = -1;
  let visible = true, fill = false;
  const layers = new Map<number, string>();
  let st: W2dStyle = { color: null, layer: '0', weight: 0, pattern: '', fontH: 0, fontRot: 0, fontWidth: 1 };
  // 形は作った時点の style を持つ。変えるときは作り直す (同じものを共有して軽くする)
  const set = (patch: Partial<W2dStyle>) => { st = { ...st, ...patch }; };
  const setColorIndex = (i: number) => {
    colorIndex = i;
    if (i * 4 + 3 < colors.length) set({ color: colors.slice(i * 4, i * 4 + 4) });
  };
  const white = (ch: number) => ch === 0x20 || ch === 9 || ch === 13 || ch === 10;
  const skipWs = () => { while (p < b.length && white(b[p])) p++; };
  const eof = () => new FormatError('W2D が途中で切れている');
  const u8 = () => { if (p >= b.length) throw eof(); return b[p++]; };
  const i16 = () => { if (p + 2 > b.length) throw eof(); const v = (b[p] | (b[p + 1] << 8)) << 16 >> 16; p += 2; return v; };
  const ru16 = () => i16() & 0xffff;
  const i32 = () => { if (p + 4 > b.length) throw eof(); const v = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24); p += 4; return v; };
  const ru32 = () => i32() >>> 0;
  const count = () => { const f = u8(); return f === 0 ? ru16() + 256 : f; };
  const rel16 = (out: number[]) => { const dx = i16(), dy = i16(); cx += dx; cy += dy; out.push(cx, cy); };
  const rel32 = (out: number[]) => { const dx = i32(), dy = i32(); cx += dx; cy += dy; out.push(cx, cy); };
  const pts = (n: number, wide: boolean) => {
    if (n * (wide ? 8 : 4) > b.length - p) throw eof();
    const out: number[] = [];
    for (let i = 0; i < n; i++) (wide ? rel32 : rel16)(out);
    return out;
  };
  const asciiInt = () => {
    while (p < b.length && (white(b[p]) || b[p] === 0x2c)) p++;
    const s = p;
    if (b[p] === 0x2b || b[p] === 0x2d) p++;
    const d = p;
    while (p < b.length && b[p] >= 0x30 && b[p] <= 0x39) p++;
    if (p === d) throw new FormatError('W2D の数が読めない');
    return Number(charsOf(b, s, p));   // 【変更 0.604】W2
  };
  // 文字の形の命令の、n 個の点 (x, y の整数の並び) を読む
  const asciiPts = (n: number) => { const o: number[] = []; for (let i = 0; i < n * 2; i++) o.push(asciiInt()); return o; };
  // emit は見える (V) ときだけ図形を足す。poly は塗りが入なら塗った面、切なら折れ線にする
  const emit = (shape: W2dShape) => { if (visible) shapes.push(shape); };
  const poly = (points: number[]) => emit(fill ? { k: 'fill', loops: [points], s: st } : { k: 'poly', p: points, s: st });
  // 文字の形の命令の文字列を読む。'…' は \ の次のバイトをそのまま、"…" は 16 進の文字、{…} は 2 進の文字、
  // 囲みが無ければ次の空白・括弧まで
  const string = () => {
    skipWs();
    const c = b[p];
    if (c === 0x27) {
      const raw: number[] = [];
      p++;
      for (;;) {
        if (p >= b.length) throw eof();
        const x = b[p++];
        if (x === 0x5c) raw.push(u8());
        else if (x === 0x27) break;
        else raw.push(x);
      }
      return decodeBytes(Uint8Array.from(raw));
    }
    if (c === 0x22) {
      const raw: number[] = [];
      p++;
      while (p < b.length && b[p] !== 0x22) raw.push(b[p++]);
      p++;
      return hexText(raw);
    }
    if (c === 0x7b) { const s = skipBrace(b, p, b.length); p = s.end; return s.text; }
    const s0 = p;
    while (p < b.length && !white(b[p]) && b[p] !== 0x28 && b[p] !== 0x29) p++;
    return decodeBytes(b.subarray(s0, p));
  };
  /** 【追加 0.1091】数えた UTF-16 の文字 (00.32 より前の文字の命令) */
  const utf16Counted = () => {
    const n = count();
    if (n * 2 > b.length - p) throw eof();
    let t = '';
    for (let i = 0; i < n; i++) t += String.fromCharCode(ru16());
    return t;
  };
  const skipCountVector = () => { const n = count(); if (!n) throw new FormatError('W2D の文字の指定が正しくない'); for (let i = 1; i < n; i++) count(); };
  const textShape = (at: number[], text: string, h: number) => { if (text) emit({ k: 'text', p: at, text, h, s: st }); };

  // 見出し
  skipWs();
  if (b[p] !== 0x28) throw new FormatError('W2D の見出しがありません。');
  const scanAscii = (start: number) => {
    let q = start, depth = 0, quote = 0;
    while (q < b.length) {
      const c = b[q];
      if (quote) { if (c === 0x5c) q++; else if (c === quote) quote = 0; q++; continue; }
      if (c === 0x27 || c === 0x22) { quote = c; q++; continue; }
      if (c === 0x28) { depth++; q++; continue; }
      if (c === 0x29) { q++; if (--depth === 0) return q; continue; }
      if (c === 0x7b) { q = skipBrace(b, q, b.length).end; continue; }
      q++;
    }
    throw eof();
  };
  let end = scanAscii(p);
  const head = parseAscii(b, p, end);
  const version = String(head[1] || '').replace(/^V/, '');
  const vm = /^(\d+)\.(\d+)/.exec(version);
  const revision = vm ? Number(vm[1]) * 100 + Number(vm[2]) : 0;
  // 【追加 0.1091】WHIP! 2.0 の頃 (00.30 まで) の命令の形を見分ける版。分からない版は新しい形とみなす (ezdwf 0.0.16 と同じ)
  const rev = vm ? revision : Infinity;
  p = end;

  // 文字の形の命令 ((名前 …)) 1 つを読み、書式を変えるか図形を足す
  const ascii = (raw: Node[]) => {
    const name = raw[0] as string, rest = raw.slice(1);
    switch (name) {
      case 'Layer': {
        const num = Number(rest[0]);
        if (typeof rest[1] === 'string') layers.set(num, rest[1]);
        set({ layer: layers.get(num) ?? 'Layer ' + num });
        return;
      }
      case 'Color': { const v = flatNums(rest); if (v.length === 4) { colorIndex = -1; set({ color: v }); } return; }
      case 'ColorMap': { const v = flatNums(rest.slice(1)); if (v.length >= 4) { colors = v; if (colorIndex >= 0) setColorIndex(colorIndex); } return; }
      case 'LineWeight': set({ weight: Number(rest[0]) || 0 }); return;
      case 'LinePattern': set({ pattern: patternName(String(rest[0] ?? '')) }); return;
      case 'Font': {
        const patch: Partial<W2dStyle> = {};
        for (const n of rest) {
          if (!Array.isArray(n)) continue;
          if (n[0] === 'Height') patch.fontH = Number(n[1]) || 0;
          if (n[0] === 'Rotation') patch.fontRot = (Number(n[1]) || 0) * 360 / 65536;
          if (n[0] === 'Widthscale') patch.fontWidth = (Number(n[1]) || 1024) / 1024;
        }
        set(patch);
        return;
      }
      case 'Line': { const v = flatNums(rest); if (v.length === 4) emit({ k: 'line', p: v, s: st }); return; }
      case 'Polyline': case 'Polygon': {
        const v = flatNums(rest.slice(1));
        if (name === 'Polygon') emit({ k: 'fill', loops: [v], s: st }); else emit({ k: 'poly', p: v, s: st });
        return;
      }
      case 'Bezier': { const v = flatNums(rest.slice(1)); emit({ k: 'bez', p: v, s: st }); return; }
      case 'Text': {
        const [x, y] = [Number(rest[0]), Number(rest[1])];
        textShape([x, y], String(rest[2] ?? ''), 0);
        return;
      }
      case 'Image': {   // 【追加 0.1091】(Image 形 番号 列 行 x0 y0 x1 y1 [(ColorMap …)] (大きさ 16 進の中身 …))
        const v = rest.slice(4, 8).map(Number), cols = Number(rest[2]), rowsN = Number(rest[3]);
        let map: number[] = rest[0] === 'indexed' ? colors : [], data: Uint8Array | null = null;
        for (const n of rest.slice(8)) {
          if (!Array.isArray(n) || !n.length) continue;
          if (/^colou?rmap$/i.test(String(n[0]))) map = flatNums(n.slice(2));
          else if (/^\d+$/.test(String(n[0]))) {
            const hex = n.slice(1).filter(x => typeof x === 'string').join('').replace(/[^0-9a-fA-F]/g, '');
            const size = Number(n[0]);
            if (hex.length === size * 2) { data = new Uint8Array(size); for (let i = 0; i < size; i++) data[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16); }
          }
        }
        if (data && v.length === 4 && v.every(isFinite)) emit({ k: 'image', p: v, format: String(rest[0]), cols, rows: rowsN, map, data, s: st });
        else images++;
        return;
      }
      case 'Group4PNGImage': images++; return;
      case 'EndOfDWF': p = b.length; return;
      default: return;   // 情報だけの記録 (作者・作成日・Viewport など)
    }
  };

  let nest = 0;
  // 2 進の拡張の命令 ({ で始まる。長さ・命令の番号・中身) 1 つを読む
  const extendedBinary = (start: number) => {
    p = start + 1;
    const length = ru32(), op = ru16();
    if (length === 0) {
      if (op !== 0x10 && op !== 0x11 && op !== 0x123) { complete = false; p = b.length; return; }
      // 【追加 0.604】展開した中にまた圧縮の記録があると、つなぎ直すたびに長くなり、自分に戻る圧縮なら終わらなかった (コードレビュー_0602 の W1)。
      // 入れ子の回数とつないだ後の長さに上限を置く
      if (++nest > W2D_NEST) throw new UserError('W2D の圧縮の入れ子が多すぎます。');
      const ex = op === 0x11 ? expandZlib(b, p) : expandLz(b, p, revision);
      const trailer = p + ex.consumed;
      if (b[trailer] !== 0x7d) throw new FormatError('W2D の圧縮の後ろの閉じかっこが無い');
      const rest = b.subarray(trailer + 1);
      if (ex.bytes.length + rest.length > W2D_EXPANDED_BYTES) throw new UserError('W2D の展開後の大きさが上限を超えました。');
      const next = new Uint8Array(ex.bytes.length + rest.length);
      next.set(ex.bytes); next.set(rest, ex.bytes.length);
      b = next; p = 0;
      return;
    }
    const recEnd = start + 5 + length;
    if (length < 3 || recEnd > b.length || b[recEnd - 1] !== 0x7d) throw new FormatError('W2D の拡張レコードの長さが正しくない');
    if (op === 1) {
      const enc = u8(), n = enc === 0 ? 256 : enc;
      if (p + n * 4 <= recEnd - 1) { colors = Array.from(b.subarray(p, p + n * 4)); if (colorIndex >= 0) setColorIndex(colorIndex); }
    } else if ((op >= 2 && op <= 9) || op === 0x0c || op === 0x0d) {
      // 【追加 0.1091】画像: 列 u16・行 u16・左下と右上 (相対の i32 の点)・番号 i32・(色表)・大きさ i32・中身
      const format = W2D_IMAGE_FORMATS[op];
      const cols = ru16(), rowsN = ru16(), v: number[] = [];
      rel32(v); rel32(v);
      i32();
      let map: number[] = [];
      if (op === 2 || op === 3 || op === 5 || op === 0x0d) {
        const enc = u8(), n = enc === 0 ? 256 : enc;
        if (p + n * 4 > recEnd - 1) throw new FormatError('W2D の画像の色表が切れている');
        map = Array.from(b.subarray(p, p + n * 4));
        p += n * 4;
      } else if (op === 4) map = colors;
      const size = ru32();
      if (p + size !== recEnd - 1) images++;   // 大きさが記録と合わない
      else emit({ k: 'image', p: v, format, cols, rows: rowsN, map, data: b.slice(p, p + size), s: st });
    }
    p = recEnd;
  };

  // 1 バイトの命令 (図形・書式の切り替え) 1 つを読む
  const single = (op: number) => {
    switch (op) {
      case 0x56: visible = true; return;     // V
      case 0x76: visible = false; return;    // v
      case 0x46: fill = true; return;        // F
      case 0x66: fill = false; return;       // f
      case 0x03: {
        colorIndex = -1;
        const c = [u8(), u8(), u8(), u8()];
        if (rev < 33) { const t = c[0]; c[0] = c[2]; c[2] = t; }   // 【追加 0.1091】00.33 より前は B G R A の順
        set({ color: c });
        return;
      }
      case 0x43: setColorIndex(asciiInt()); return;   // C
      case 0x63: setColorIndex(u8()); return;   // c
      case 0x06: {   // 書体
        // 【追加 0.1091】00.31 より前は欄の印が無く、数えた名前・飾り 1 バイト・文字集合と字の形の 4 バイトずつ (高さは文字ごと)
        if (rev < 31) { const n = count(); if (n > b.length - p) throw eof(); p += n; u8(); i32(); i32(); return; }
        const f = ru16(), patch: Partial<W2dStyle> = {};
        if (f & 1) string();
        if (f & 2) u8();
        if (f & 4) u8();
        if (f & 8) u8();
        if (f & 0x10) u8();
        if (f & 0x20) patch.fontH = i32();
        if (f & 0x40) patch.fontRot = ru16() * 360 / 65536;
        if (f & 0x80) patch.fontWidth = ru16() / 1024;
        if (f & 0x100) ru16();
        if (f & 0x200) ru16();
        if (f & 0x400) ru32();
        set(patch);
        return;
      }
      case 0x17: set({ weight: i32() }); return;
      case 0xac: { const n = count(); set({ layer: layers.get(n) ?? 'Layer ' + n }); return; }
      case 0xcc: set({ pattern: patternOf(count()) }); return;
      case 0x4f: cx = i32(); cy = i32(); return;    // O
      case 0x0c: emit({ k: 'line', p: pts(2, false), s: st }); return;
      case 0x6c: emit({ k: 'line', p: pts(2, true), s: st }); return;   // l
      case 0x8c: {
        const v = pts(count() * 2, false);
        for (let i = 0; i + 3 < v.length; i += 4) emit({ k: 'line', p: v.slice(i, i + 4), s: st });
        return;
      }
      case 0x4c: emit({ k: 'line', p: asciiPts(2), s: st }); return;   // L
      case 0x10: poly(pts(count(), false)); return;
      case 0x14: emit({ k: 'tri', p: pts(count(), false), s: st }); return;
      case 0x70: poly(pts(count(), true)); return;   // p
      case 0x74: emit({ k: 'tri', p: pts(count(), true), s: st }); return;   // t
      case 0x50: poly(asciiPts(asciiInt())); return;   // P
      case 0x54: emit({ k: 'tri', p: asciiPts(asciiInt()), s: st }); return;   // T
      case 0x62: emit({ k: 'bez', p: pts(count() * 3 + 1, true), s: st }); return;   // b
      case 0x02: emit({ k: 'bez', p: pts(count() * 3 + 1, false), s: st }); return;
      case 0x12: { const c: number[] = []; rel16(c); const r = ru16(); emit({ k: 'ell', c, a: r, b: r, start: 0, end: 65536, tilt: 0, s: st }); return; }
      case 0x72: { const c: number[] = []; rel32(c); const r = ru32(); emit({ k: 'ell', c, a: r, b: r, start: 0, end: 65536, tilt: 0, s: st }); return; }   // r
      case 0x92: { const c: number[] = []; rel32(c); const r = ru32(), s = ru16(), e = ru16(); emit({ k: 'ell', c, a: r, b: r, start: s, end: e, tilt: 0, s: st }); return; }
      case 0x52: { const c = asciiPts(1), r = asciiInt(); emit({ k: 'ell', c, a: r, b: r, start: 0, end: 65536, tilt: 0, s: st }); return; }   // R
      case 0x65: { const c: number[] = []; rel32(c); const a = ru32(), bb = ru32(), s = ru16(), e = ru16(), t = ru16(); emit({ k: 'ell', c, a, b: bb, start: s, end: e, tilt: t, s: st }); return; }   // e
      case 0x45: { const c = asciiPts(1), ax = asciiPts(1); emit({ k: 'ell', c, a: ax[0], b: ax[1], start: 0, end: 65536, tilt: 0, s: st }); return; }   // E
      case 0x78: {   // x
        if (rev < 32) {   // 【追加 0.1091】00.32 より前は書体の形を前に持ち、文字は数えた UTF-16
          const wscale = ru16(); ru16(); ru32(); ru16();
          skipCountVector(); skipCountVector();
          const rot = ru16(), h = i32();
          set({ fontRot: rot * 360 / 65536, fontH: h, fontWidth: wscale ? wscale / 1024 : 1 });
          const at: number[] = []; rel32(at);
          for (let i = 0; i < 8; i++) i32();   // 外枠
          textShape(at, utf16Counted(), 0);
          return;
        }
        const at: number[] = []; rel32(at); textShape(at, string(), 0); return;
      }
      case 0x18: {   // 文字 (外枠つき)
        if (rev < 32) {   // 【追加 0.1091】00.32 より前は 回転 u16・高さ i32・位置・数えた UTF-16
          const rot = ru16(), h = i32();
          set({ fontRot: rot * 360 / 65536, fontH: h });
          const at0: number[] = []; rel32(at0);
          textShape(at0, utf16Counted(), 0);
          return;
        }
        const at: number[] = []; rel32(at);
        const text = string();
        skipCountVector(); skipCountVector();
        const bx: number[] = [];
        for (let i = 0; i < 4; i++) rel32(bx);
        if (revision >= 55) skipCountVector();
        // 書体の高さが無いときは外枠の左辺の長さを使う
        textShape(at, text, Math.hypot(bx[6] - bx[0], bx[7] - bx[1]));
        return;
      }
      case 0x07: case 0x67: case 0x11: case 0x71: {   // グーローの塗り・線。色は頂点の平均にする
        const wide = op === 0x67 || op === 0x71, n = count(), v: number[] = [], c = [0, 0, 0, 0];
        for (let i = 0; i < n; i++) { (wide ? rel32 : rel16)(v); for (let k = 0; k < 4; k++) c[k] += u8(); }
        const saved = st;
        if (n) set({ color: c.map(x => Math.round(x / n)) });
        emit(op === 0x07 || op === 0x67 ? { k: 'tri', p: v, s: st } : { k: 'poly', p: v, s: st });
        st = saved;
        return;
      }
      case 0x0b: case 0x6b: {   // 輪郭の組
        const n = count(), counts: number[] = [];
        let total = 0;
        for (let i = 0; i < n; i++) { const c = count(); counts.push(c); total += c; }
        const v = pts(total, op === 0x6b), loops: number[][] = [];
        let at = 0;
        for (const c of counts) { loops.push(v.slice(at, at + c * 2)); at += c * 2; }
        if (fill) emit({ k: 'fill', loops, s: st }); else for (const l of loops) emit({ k: 'poly', p: l, s: st });
        return;
      }
      case 0x4d: emit({ k: 'mark', p: asciiPts(asciiInt()), s: st }); return;   // M
      case 0x6d: emit({ k: 'mark', p: pts(count(), true), s: st }); return;   // m
      case 0x8d: emit({ k: 'mark', p: pts(count(), false), s: st }); return;
      case 0x47: case 0x53: asciiInt(); return;   // G S
      case 0x73: ru32(); return;   // s
      case 0x87: ru16(); return;
      case 0x4e: ru32(); return;   // N
      case 0x6e: i16(); return;   // n
      case 0x0e: return;
      default: throw new FormatError('W2D の知らない命令 0x' + op.toString(16));
    }
  };

  // 途中で読めない記録があれば、そこまでの図形を残して止める
  while (p < b.length) {
    skipWs();
    if (p >= b.length) break;
    const start = p;
    try {
      const c = b[p];
      if (c === 0x28) { end = scanAscii(p); const raw = parseAscii(b, p, end); p = end; ascii(raw); }
      else if (c === 0x7b) extendedBinary(p);
      else { p++; single(c); }
    } catch (e) {
      if (!shapes.length) throw e;
      ParseWarn.skip('W2D (' + start + ')', e);
      complete = false;
      break;
    }
  }
  return { shapes, version, images, complete };
}
