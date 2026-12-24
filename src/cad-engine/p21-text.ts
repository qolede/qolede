import { kernelsTextExact, openKernels, takeI32, utf16Bytes, withKernels, type KernelsExports } from '../common/kernels';   // 【追加 0.6951】【変更 0.6952】KernelsExports
// 【追加 0.446】P21 (STEP) の値の文字の読み方: 引用符を外す・\X2\ などの符号を戻す・引数の並びを分ける。
// P21 の読み取り (03-p21) と SFC の読み取り・IFC の属性が使う。【変更 0.11945】中身は rust/kernels の p21_text.rs (部品の中の読みと同じ 1 か所)
export function p21StripQuotes(s: string) {
  s = s.trim();
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1);
  return s;
}
/** 引用符を外して符号を戻す。iso = P21 の文字だけの符号 (\\・\S\・\P?\) も、bs = SFC の \\ も戻す (決まりは p21_text.rs) */
export function p21Unquote(s: string, iso = false, bs = false) {
  return p21DecodeStepString(p21StripQuotes(s), iso, bs);
}
/** STEP (P21) の文字の符号 (\X\・\X2\・\X4\・\S\・'' など) を元の文字に戻す */
export function p21DecodeStepString(s: string, iso = false, bs = false) {
  if (!s || (!s.includes('\\') && !s.includes("''"))) return s;   // ほとんどの文字は符号が無いので、部品を呼ばずに返す
  return withKernels((k, put) => { const t = put(utf16Bytes(s)); k.p21_decode(t.ptr, s.length, (iso ? 1 : 0) + (bs ? 2 : 0)); const r = kernelsTextExact(k)(0, k.text_len()); k.text_free(); return r; });
}
/** 【追加 0.1671】引数の並びを、括弧の深さ 0 の「,」で分ける。sxfQuoting は SXF の \'…\' で囲む文字 */
export function p21ParamList(s: string, sxfQuoting = false): string[] {
  return withKernels((k, put) => {
    const t = put(utf16Bytes(s));
    k.p21_params(t.ptr, s.length, sxfQuoting ? 1 : 0);
    const n = Array.from(takeI32(k)), text = kernelsTextExact(k);
    k.text_free();
    let at = 0;
    return n.map(len => text((at += len) - len, len));
  });
}

/** 【追加 0.6951】sxfCut が見つけたものを受け取る口 */
export interface SxfCutHandlers {
  /** インスタンス・フィーチャ 1 つ。comment = P21 のフィーチャの形で、注釈 (/*SXF … SXF*\/) から拾った */
  inst(id: number, name: string, params: string[], comment: boolean): void;
  /** P21 の AP202 の複合インスタンス #id=(…)。open は = の後の ( の位置、close は対の ) の位置 (text の中) */
  complex?(id: number, open: number, close: number): void;
  /** P21 の AP202 の複合インスタンス #id=(…) を部品で読んだもの (complex は部品が読みきれなかったときだけ) */
  complexRead?(id: number, c: SxfComplex): void;
  /** SFC の読めなかったフィーチャ記述 */
  skip?(): void;
  /**
   * 【追加 0.9691】【変更 0.9692】mode 4 (SFC)・5 (P21 のフィーチャの形) で、引数の数も部品が読んだフィーチャ (inst の代わり)。comment は inst と同じ
   */
  feat?(f: SxfFeat, comment: boolean): void;
}
/** 【追加 0.6951】複合インスタンスの中身 (P21Ap202Parser._ap202Complex が読むもの)。repeat は繰り返しのベクトルの 2 つの参照 ('#n')、styled は STYLED_ITEM の引数 */
export interface SxfComplex {
  types: string[]; calloutRefs: number[]; mappedItem: [number, number] | null; textStyle: number; textSpacing: number; textSlant: number; termOf: number;
  repeat: [string, string] | null; styled: string[] | null;
}
/**
 * 【追加 0.9691】【変更 0.9692】フィーチャの引数の読み方。数は部品 (rust/kernels/src/sxf_sfc.rs) が JS の parseInt・parseFloat と同じ決まりで読んだもの。
 * 0.9691 までは SxfFeatureParser.parseInt(引数の文字) などを JS が読んでいた (0.9691 の写しは tests/unit/ref/sxf-sfc-ts.ts)
 */
export interface SxfArgs {
  /** 引数の数 */
  readonly n: number;
  /** parseInt(p21StripQuotes(引数)) */
  I(k: number): number;
  /** parseFloat(p21StripQuotes(引数)) */
  D(k: number): number;
  /** 並びの数 (0.9691 までの SxfFeatureParser.parseDoubleList(引数)) */
  DL(k: number): number[];
  /** 並びの整数 (0.9691 までの SxfFeatureParser.parseIntList(引数)) */
  IL(k: number): number[];
  /** 引数の文字 (無い番号は undefined) */
  S(k: number): string;
}
/**
 * 【追加 0.9692】部品が切り分けて数も読んだフィーチャ (sxfCut の mode 4・5 の記録 8)。引数の文字 (params・S) は使うときに作る。
 * 値は引数ごとに vals[v0 + 3k …] の [I, D, L] (L は並びの位置か -1。sxf_sfc.rs)。番号の外の引数の数を問うと、前と同じく例外にする
 */
export class SxfFeat implements SxfArgs {
  readonly id: number;
  name: string;
  readonly n: number;
  private readonly o: Uint32Array;   // この回の記録の写し
  private readonly at: number;   // 引数の区間の始め (o の中)
  private readonly vals: Float64Array;   // この回の値の写し
  private readonly v0: number;
  private readonly text: string;
  private readonly str: string;
  private ps: string[] | null = null;
  constructor(id: number, name: string, n: number, o: Uint32Array, at: number, vals: Float64Array, v0: number, text: string, str: string) {
    this.id = id; this.name = name; this.n = n; this.o = o; this.at = at; this.vals = vals; this.v0 = v0; this.text = text; this.str = str;
  }
  get params(): string[] {   // 引数をすべて文字で
    if (!this.ps) { const ps: string[] = []; for (let k = 0; k < this.n; k++) ps.push(this.S(k)); this.ps = ps; }
    return this.ps;
  }
  S(k: number): string {   // k 番目の引数の文字 (無ければ undefined)
    if (!(k >= 0 && k < this.n)) return undefined as unknown as string;
    const j = this.at + 2 * k, a = this.o[j];
    return a & 0x80000000 ? this.str.substring(a & 0x7fffffff, this.o[j + 1]) : this.text.substring(a, this.o[j + 1]);
  }
  private v(k: number, q: number) {   // k 番目の引数の、部品が読んだ数 (無ければ投げる)
    if (!(k >= 0 && k < this.n)) throw new TypeError('SXF のフィーチャの ' + (k + 1) + ' 番目の引数がありません');
    return this.vals[this.v0 + 3 * k + q];
  }
  I(k: number) { return this.v(k, 0); }   // k 番目の引数の整数
  D(k: number) { return this.v(k, 1); }   // k 番目の引数の実数
  DL(k: number): number[] {   // k 番目の引数の実数の並び (並びでなければ 1 つだけ)
    const L = this.v(k, 2);
    if (L < 0) { const d = this.vals[this.v0 + 3 * k + 1]; return Number.isNaN(d) ? [] : [d]; }
    return Array.from(this.vals.subarray(L + 1, L + 1 + this.vals[L]));
  }
  IL(k: number): number[] {   // k 番目の引数の整数の並び (並びでなければ 1 つだけ)
    const L = this.v(k, 2);
    if (L < 0) return [this.vals[this.v0 + 3 * k]];
    const at = L + 1 + this.vals[L];
    return Array.from(this.vals.subarray(at + 1, at + 1 + this.vals[at]));
  }
}
/** 1 回の切り分けで作る記録の語の数 (受け取るたびに物にして次を呼ぶ)。試験は小さくして区切りをまたぐ所を見る */
export const sxfCutTuning = { step: 1 << 16 };
/**
 * 【追加 0.6951】SXF の文字 text を、インスタンス・フィーチャ (番号・型の名前・引数の並び) に切り分ける (処理全般の WASM 化 5 の第 1 段)。
 * mode: 0 = P21 の AP202 の形 (P21Ap202Parser.parseAp202Instances の DATA 節)、1 = P21 のフィーチャの形 (P21Reader.parseInstances の
 * DATA 節)、2 = SFC (SfcReader.extractFeatures の 'DATA;' から)。0.6950 までの TypeScript の読み (tests/unit/ref/sxf-cut-ts.ts) を
 * rust/kernels/src/sxf_text.rs にそのまま写した。引数の文字は text の部分 (substring) か、書き換えた文字 (注釈を除いた・'' を ' にした・
 * 空白を詰めた) で、前の版と同じ文字になる。【追加 0.9691】【変更 0.9692】4 = SFC、5 = P21 のフィーチャの形で、引数の数も部品が読んで
 * h.feat に渡す (SFC の第 2 段)
 */
export function sxfCut(text: string, mode: 0 | 1 | 2 | 4 | 5, h: SxfCutHandlers): void;
/**
 * 【追加 0.6952】mode 3 = AP202 の形を部品に蓄える (第 2 段)。ふつうのインスタンスは h.inst に渡さず部品に置き、複合は complexMeta の印だけ渡す。
 * 部品は放さずに返す (sxf_ap202_finish で表を作り、番号でインスタンスを引く。使い終われば捨てる)。names は型の名前の表
 */
export function sxfCut(text: string, mode: 3, h: SxfCutHandlers): { k: KernelsExports; names: string[] };
/**
 * 【追加 0.10971】mode 6 = SFC、7 = P21 のフィーチャの形を部品に蓄える (rust/kernels/src/sxf_feat.rs)。h.skip のほかは呼ばない。
 * 部品は放さずに返す (sxf_feat_convert で図面の並びにしてから sxf_feat_free・sxf_cut_free で放す。sxf-sfc.ts の sxfFeatDoc)
 */
export function sxfCut(text: string, mode: 6 | 7, h: SxfCutHandlers): { k: KernelsExports; names: string[] };
export function sxfCut(text: string, mode: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7, h: SxfCutHandlers): { k: KernelsExports; names: string[] } | void {   // SXF の文字を部品に置いて切り分け、見つけたものを h に渡す (mode の意味は上の説明)
  const k = openKernels();   // 文字ごと置くので専用の部品 (使い終われば捨てる)
  if (mode === 3) k.sxf_store_clear();
  // UTF-8 にして置く (ほとんど ASCII なので文字の数 + 少しで取り、入りきらなければ広げて続ける)
  let cap = text.length + 4096;
  let p = k.sxf_text(cap) >>> 0;
  const enc = new TextEncoder();
  const r0 = enc.encodeInto(text, new Uint8Array(k.memory.buffer, p, cap));
  let read = r0.read, written = r0.written;
  while (read < text.length) {
    cap = written + (text.length - read) * 3 + 4;
    p = k.sxf_text_grow(cap) >>> 0;
    const r = enc.encodeInto(text.substring(read), new Uint8Array(k.memory.buffer, p + written, cap - written));
    read += r.read;
    written += r.written;
  }
  k.sxf_cut_begin(mode, written);
  const names: string[] = [];
  const dec = new TextDecoder();
  const w = new Uint32Array(2), f = new Float64Array(w.buffer);
  for (;;) {
    const more = k.sxf_cut_step(sxfCutTuning.step);
    const buf = k.memory.buffer;
    const n = k.sxf_out_len() >>> 0, o = new Uint32Array(buf, k.sxf_out_ptr() >>> 0, n);
    const sl = k.sxf_str_len() >>> 0;
    const str = sl ? dec.decode(new Uint8Array(buf, k.sxf_str_ptr() >>> 0, sl)) : '';
    let vals: Float64Array | null = null, oc: Uint32Array | null = null;   // 【追加 0.9692】記録 8 の値と記録 (この回の写し。使うときに 1 回だけ写す)
    for (let i = 0; i < n;) {
      const tag = o[i];
      if (tag === 3) { names.push(str.substring(o[i + 1], o[i + 2])); i += 3; continue; }
      if (tag === 4) { h.skip?.(); i++; continue; }
      const fl = o[i + 1];
      let id: number;
      if (fl & 2) id = o[i + 2];   // 小さな整数 (Map の鍵を小さな整数のままにする。f64 から読むと浮動小数の鍵になり遅い)
      else if (fl & 1) id = parseInt(str.substring(o[i + 2], o[i + 3]));
      else { w[0] = o[i + 2]; w[1] = o[i + 3]; id = f[0]; }
      if (tag === 2) { h.complex?.(id, o[i + 4], o[i + 5]); i += 6; continue; }
      if (tag === 5) {
        let j = i + 4;
        const f64 = () => { w[0] = o[j]; w[1] = o[j + 1]; j += 2; return f[0]; };   // 2 つの 32 ビットから実数を 1 つ取り出す
        const types: string[] = [];
        for (let q = o[j++]; q > 0; q--) types.push(names[o[j++]]);
        const calloutRefs: number[] = [];
        for (let q = o[j++]; q > 0; q--) calloutRefs.push(f64());
        const hasMap = o[j++];
        const m0 = f64(), m1 = f64();
        const textStyle = f64(), textSpacing = f64(), textSlant = f64(), termOf = f64();
        const hasRep = o[j];
        const repeat: [string, string] | null = hasRep ? [str.substring(o[j + 1], o[j + 2]), str.substring(o[j + 3], o[j + 4])] : null;
        j += 5;
        const hasStyled = o[j++];
        const styled: string[] = [];
        for (let q = o[j++]; q > 0; q--, j += 2) { const a = o[j]; styled.push(a & 0x80000000 ? str.substring(a & 0x7fffffff, o[j + 1]) : text.substring(a, o[j + 1])); }
        h.complexRead?.(id, { types, calloutRefs, mappedItem: hasMap ? [m0, m1] : null, textStyle, textSpacing, textSlant, termOf, repeat, styled: hasStyled ? styled : null });
        i = j;
        continue;
      }
      if (tag === 8) {   // 【追加 0.9692】[8, 印, w1, w2, 名前の番号, 引数の数, 区間 …, 値の始め] (mode 4・5)
        if (!vals) { const vl = k.sxf_vals_len() >>> 0; vals = new Float64Array(buf, k.sxf_vals_ptr() >>> 0, vl).slice(); oc = o.slice(); }
        const np = o[i + 5];
        h.feat!(new SxfFeat(id, names[o[i + 4]], np, oc!, i + 6, vals, o[i + 6 + 2 * np], text, str), (fl & 0x100) !== 0);
        i += 7 + 2 * np;
        continue;
      }
      const name = names[o[i + 4]], np = o[i + 5];
      const params: string[] = [];
      let j = i + 6;
      for (let q = 0; q < np; q++, j += 2) {
        const a = o[j];
        params.push(a & 0x80000000 ? str.substring(a & 0x7fffffff, o[j + 1]) : text.substring(a, o[j + 1]));
      }
      h.inst(id, name, params, (fl & 0x100) !== 0);
      i = j;
    }
    if (!more) break;
  }
  if (mode === 3 || mode === 6 || mode === 7) return { k, names };
  k.sxf_cut_free();
}

/** 【追加 0.9601】SXF (SFC・P21) が後ろで切れているか: DATA の部があるのに、終わりの印 END-ISO-10303-21; が末尾 (空白・注釈を除く 4 KiB) に無い。
 *  0.9591 までは、途中で切れた SFC・P21 を知らせなしに読めた所まで表示した (CAD の DXF は 0.3433 から「途中で切れている」と出す) */
export function sxfEndMissing(text: string): boolean {
  if (text.indexOf('DATA;') < 0) return false;
  const tail = text.slice(Math.max(0, text.length - 4096));
  return !/END-ISO-10303-21\s*;/i.test(tail);
}
