// 【追加 0.586】DWF の W2D の図形の流れを読み、形の一覧 (W2dShape) にする。座標は W2D の論理座標のまま。
// 紙への変換は dwf.ts がする。決まりは ezdwf (MIT) で確かめ、コードは写さずに書いた。
// 【変更 0.9451】読み取りは rust/kernels の w2d.rs (命令・拡張 ASCII・拡張の記録・圧縮の展開・誤りと途中で止める所まで全部)。
//   W2D の読み方を直すのは w2d.rs だけでよい。このファイルは部品を呼び、返った並びから形の物を作る (W2dOutReader)。
//   ASCII でない文字も部品が読む (text_encoding.rs の short_text。【変更 0.9971】0.9970 までは JS の decodeShortText)。0.9441 までの TypeScript の版は
//   tests/unit/ref/dwf-w2d-ts.ts に凍結し、tests/unit/wasm-kernels-9451.test.ts が同じ結果かを比べる。
import { FormatError, UserError } from '../../common/errors';
import { W2D_ASCII_DEPTH, W2D_EXPANDED_BYTES, W2D_NEST } from '../../common/limits';
import { ParseWarn } from '../common/model';
import { withKernels } from '../../common/wasm/kernels';
import { w2dDefaultColors, w2dLzHistory, w2dZlibDictionary } from './w2d-dict';   // 部品に渡す既定の色表と展開の辞書

export interface W2dStyle { color: number[] | null; layer: string; weight: number; pattern: string; fontH: number; fontRot: number; fontWidth: number; }   // 図形の描き方 (色・レイヤ・線・書体)
export type W2dShape =   // W2D の図形 1 つ
  | { k: 'line'; p: number[]; s: W2dStyle }       // p は x, y の並び
  // 【追加 0.9541】同じ書式で続く線をまとめたもの。p は線ごとの x1, y1, x2, y2 の並び (4 つずつ)
  | { k: 'lines'; p: number[]; s: W2dStyle }
  | { k: 'poly'; p: number[]; s: W2dStyle }
  | { k: 'fill'; loops: number[][]; s: W2dStyle }
  | { k: 'tri'; p: number[]; s: W2dStyle }
  | { k: 'mark'; p: number[]; s: W2dStyle }
  | { k: 'bez'; p: number[]; s: W2dStyle }
  | { k: 'ell'; c: number[]; a: number; b: number; start: number; end: number; tilt: number; s: W2dStyle }
  | { k: 'text'; p: number[]; text: string; h: number; s: W2dStyle }
  // 【追加 0.1091】画像。p は左下・右上 (論理座標)、map は色表 (r, g, b, a の平らな並び)、data は中身 (形は dwf-image が読む)
  | { k: 'image'; p: number[]; format: string; cols: number; rows: number; map: number[]; data: Uint8Array; s: W2dStyle };

/* images は描けない画像の数 (【変更 0.1091】0.1090 までは画像の数) */
export interface W2dResult { shapes: W2dShape[]; version: string; images: number; complete: boolean; }

/* 【追加 0.9451】部品が 1 度に返す並びの数の目安 (2 MB。区切って受け取り、部品のメモリーを膨らませない。一度に受けると 2 倍ほど遅い)。
 *  試験では小さくして区切りをまたぐ所を確かめる */
export const w2dKernelTuning = { step: 1 << 18 };
/* 【追加 0.9451】部品の誤りの番号 → 投げる誤り (w2d.rs の E_*) */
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

// W2D (DWF の 2D の描画の流れ) を頭から読み、形 (線・折れ線・塗り・楕円・文字・画像) の並びにする。色・画層・太さ・線の模様は読んだ時点の状態を形に持たせる。
// 途中で読めない記録があれば、そこまでの形を残して止める (形が 1 つも無ければ、または見出しが読めなければ投げる)
export function decodeW2d(input: Uint8Array): W2dResult {
  w2dDicts ??= { colors: Uint8Array.from(w2dDefaultColors()), zdict: w2dZlibDictionary(), lz: w2dLzHistory() };
  const d = w2dDicts;
  const { result, error } = withKernels((k, put) => {
    const i = put(input), c = put(d.colors), z = put(d.zdict), l = put(d.lz);
    try {
      k.w2d_begin(i.ptr, i.len, c.ptr, c.len, z.ptr, z.len, l.ptr, l.len, W2D_EXPANDED_BYTES, W2D_NEST, W2D_ASCII_DEPTH);
      const r = new W2dOutReader();
      for (;;) {
        const st = k.w2d_step(w2dKernelTuning.step);
        if (st !== 0 && st !== 1) throw new Error('w2d_step: ' + st);
        const done = r.chunk(new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0), new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, k.result_len() >>> 0));
        k.result_clear();
        if (done) return done;
      }
    } finally {
      k.w2d_end();
    }
  });
  if (error) {
    if (error.header || !result.shapes.length) throw error.e;
    ParseWarn.skip('W2D (' + error.start + ')', error.e);
  }
  return result;
}

interface W2dKernelOut { result: W2dResult; error: { e: Error; start: number; header: boolean } | null }   // 部品で読んだ結果 (途中で止まったときは error も)
/* 【追加 0.9451】w2d.rs の並び (区切りごと) を形にする。書式と文字の表は区切りをまたいで持つ */
class W2dOutReader {
  styles: W2dStyle[] = [];
  shapes: W2dShape[] = [];
  strs: string[] = [];
  /* 区切り 1 つを読む。終わりなら結果を返す */
  chunk(f: Float64Array, pool: Uint8Array): W2dKernelOut | null {
    const { styles, shapes, strs } = this;
    const end = f[0];
    let t = end;
    const done = f[t++] === 1;
    let tail: number[] = [];
    if (done) { tail = [f[t], f[t + 1], f[t + 2], f[t + 3], f[t + 4], f[t + 5]]; t += 6; }
    // 新しい文字 (UTF-16 の符号の位置と数)
    for (let s = f[t++]; s > 0; s--) {
      const off = f[t++], len = f[t++];
      let text = '';
      for (let a = 0; a < len; a += 8192) text += String.fromCharCode.apply(null, new Uint16Array(pool.slice(off + a * 2, off + Math.min(len, a + 8192) * 2).buffer) as unknown as number[]);   // 【変更 0.14371】配列に写さずに渡す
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
        case 10: {
          // 【追加 0.9541】線は、前の形が同じ書式の線ならその並びに続ける (形の物と座標の並びを線ごとに作らない。0.9531 までは
          //   線 1 本ごとに作り、線 120 万の DWF で読みの時間の大半がごみ集めだった)。部品は見える線だけを出すので、前の形も見える形
          const n = f[p++];
          const last = shapes.length ? shapes[shapes.length - 1] : null;
          if (n === 4 && last && (last.k === 'line' || last.k === 'lines') && last.s === s) {
            (last as { k: string }).k = 'lines';
            last.p.push(f[p], f[p + 1], f[p + 2], f[p + 3]);
          } else shapes.push({ k: 'line', p: nums(p, n), s });
          p += n;
          break;
        }
        case 11: case 12: case 13: case 14: {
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
          shapes.push({ k: 'text', p: [f[p], f[p + 1]], text: strs[f[p + 2]], h: f[p + 3], s });
          p += 4;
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
