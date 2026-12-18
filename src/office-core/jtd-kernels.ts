// =================================================================================================
// 【追加 0.9371】一太郎の読み取りのうち、rust/kernels (WebAssembly) に移した所を呼ぶ口 (rust/kernels/src/jtd.rs)。
// 作者の方針「速さが同等なら Rust/WebAssembly にする」(2026-12-18、スレッド「一太郎の処理を Rust/WASM に移す」)。
// 移したのはバイトをなめる所だけで、文字列・段落・表・SVG・画面の物を作るのはこれまでどおり TypeScript (jtd.ts・jtdx.ts・jtd-layout.ts)。
// 移す前の TypeScript は tests/unit/ref/jtd-ts.ts・jtdx-ts.ts に凍結し、tests/unit/wasm-kernels-9371.test.ts が同じ結果かを比べる。
//   0.9371 jtdB64: 図 (WMF) の DIB・図形のテクスチャを BMP の data: URL にする base64 (0.8970 までは String.fromCharCode + btoa)
//   0.9371 jtdxSubs・jtdxDoc・jtdxNormalize・jtdxSpans・jtdxTokens: 本文のブロック格納庫・書式の範囲・字句の区切り (jtdx.ts)
//   0.9371 jtdParse・jtdFragments: 本文の流れの字句 (jtd.ts の parse・fragments)
// 画面に触らない。
// =================================================================================================
import { takeResult, withKernels } from '../common/kernels';
import type { JtdToken } from './jtd';

const ascii = new TextDecoder('latin1');   // base64 の文字は ASCII だけ (windows-1252 でも同じ)
// 【追加 0.9371】字句の字 (UTF-16)。Rust の側で使えない符号は U+FFFD にしてあるので、整った UTF-16 だけが来る。先頭の U+FEFF も字として残す
const utf16 = new TextDecoder('utf-16le', { ignoreBOM: true });

/** 【追加 0.9371】data を base64 にする。bmp なら前に BMP の頭 (14 バイト、中身の位置は 14 + head) を付ける */
export function jtdB64(data: Uint8Array, bmp = false, head = 0): string {
  return withKernels((k, put) => {
    const d = put(data);
    const n = k.b64(d.ptr, d.len, bmp ? 1 : 0, head) >>> 0;
    const s = ascii.decode(new Uint8Array(k.memory.buffer, k.result_ptr() >>> 0, n));
    k.result_clear();
    return s;
  });
}

/** 【追加 0.9371】substreamsIndexed: ブロック格納庫 (SsmgV.01) のサブの (番号, 中身)。形が合わなければ null */
export function jtdxSubs(b: Uint8Array): { id: number; data: Uint8Array }[] | null {
  const r = withKernels((k, put) => { const d = put(b); return k.jtdx_subs(d.ptr, d.len) === 0 ? takeResult(k) : null; });
  if (!r) return null;
  const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
  const n = v.getUint32(0, true), blob = 4 + n * 12, out: { id: number; data: Uint8Array }[] = [];
  for (let i = 0; i < n; i++) {
    const o = 4 + i * 12, at = v.getUint32(o + 4, true), len = v.getUint32(o + 8, true);
    out.push({ id: v.getUint32(o, true), data: r.subarray(blob + at, blob + at + len) });
  }
  return out;
}

/** 【追加 0.9371】documentUnits: 本文の字の並びとピース (字の並び・書式の列)。形が合わなければ null */
export function jtdxDoc(b: Uint8Array): { units: Uint16Array; pieces: { units: Uint16Array; style: Uint8Array }[] } | null {
  const r = withKernels((k, put) => { const d = put(b); return k.jtdx_doc(d.ptr, d.len) === 0 ? takeResult(k) : null; });
  if (!r) return null;
  const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
  const m = v.getUint32(0, true), total = v.getUint32(4, true), uo = 8 + m * 12, so = uo + total * 2;
  const units = new Uint16Array(r.buffer, r.byteOffset + uo, total);   // takeResult は先頭から自分だけの配列 (uo は偶数)
  const pieces: { units: Uint16Array; style: Uint8Array }[] = [];
  let at = 0;
  for (let i = 0; i < m; i++) {
    const o = 8 + i * 12, n = v.getUint32(o, true), s = v.getUint32(o + 4, true), sl = v.getUint32(o + 8, true);
    pieces.push({ units: units.subarray(at, at + n), style: r.subarray(so + s, so + s + sl) });
    at += n;
  }
  return { units, pieces };
}

/** 【追加 0.9371】normalize: Jtd.parse にそのまま渡せる一続きの DocumentText。ブロック格納庫として読めなければ b をそのまま返す */
export function jtdxNormalize(b: Uint8Array): Uint8Array {
  return withKernels((k, put) => { const d = put(b); return k.jtdx_normalize(d.ptr, d.len) === 0 ? takeResult(k) : null; }) ?? b;
}

/** 【追加 0.9371】styleSpans: 書式の同じ範囲 (始まり・長さ・書式)。書式は FE の命令ごとに別の Map (同じ命令から出た範囲は同じ Map) */
export function jtdxSpans(style: Uint8Array, unitCount: number, offset: number): { start: number; len: number; raw: Map<number, number> }[] {
  const r = withKernels((k, put) => { const d = put(style); k.jtdx_spans(d.ptr, d.len, unitCount, offset); return takeResult(k); });
  const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
  const n = v.getUint32(0, true);
  // 書式の表 (番号 → 開始の位置)。Map は使う書式だけ作る
  let o = 4 + n * 20;
  const m = v.getUint32(o, true);
  o += 4;
  const stateAt = new Uint32Array(m);
  for (let i = 0; i < m; i++) { stateAt[i] = o; o += 4 + v.getUint32(o, true) * 8; }
  const maps = new Map<number, Map<number, number>>();
  const mapOf = (i: number) => {
    let mp = maps.get(i);
    if (!mp) {
      mp = new Map();
      const p = stateAt[i], k = v.getUint32(p, true);
      for (let j = 0; j < k; j++) mp.set(v.getUint32(p + 4 + j * 8, true), v.getUint32(p + 8 + j * 8, true));
      maps.set(i, mp);
    }
    return mp;
  };
  const spans: { start: number; len: number; raw: Map<number, number> }[] = [];
  for (let i = 0; i < n; i++) {
    const q = 4 + i * 20;
    spans.push({ start: v.getFloat64(q, true), len: v.getFloat64(q + 8, true), raw: mapOf(v.getUint32(q + 16, true)) });
  }
  return spans;
}

/** 【追加 0.9371】tokenize の区切り。7 つ組 (種類, 始まり, a〜e) の並び (rust/kernels/src/jtd.rs の jtdx_tokens) */
export function jtdxTokens(u: Uint16Array): Uint32Array {
  const r = withKernels((k, put) => { const d = put(new Uint8Array(u.buffer, u.byteOffset, u.byteLength)); k.jtdx_tokens(d.ptr, u.length); return takeResult(k); });
  return new Uint32Array(r.buffer, r.byteOffset, r.byteLength >> 2);
}

/** 【追加 0.9371】Jtd.parse の字句。kind ごとの値は jtd.ts の JtdToken と同じ */
export function jtdParse(data: Uint8Array, scan: number): JtdToken[] {
  const r = withKernels((k, put) => { const d = put(data); k.jtd_parse(d.ptr, d.len, scan); return takeResult(k); });
  const w = new Uint32Array(r.buffer, r.byteOffset, r.byteLength >> 2);
  const n = w[0], t = w[1], base = 8 + n * 16;
  const all = utf16.decode(r.subarray(base, base + t * 2));
  const out: JtdToken[] = [];
  for (let i = 0; i < n; i++) {
    const q = 2 + i * 4, kind = w[q], a = w[q + 1], b = w[q + 2], c = w[q + 3];
    if (kind === 0) out.push({ kind: 'text', text: all.substring(a, a + b) });
    else if (kind === 1) out.push({ kind: 'inline', selector: a, text: all.substring(b, b + c) });
    else if (kind === 2) out.push({ kind: 'skipped', selector: a, text: all.substring(b, b + c) });
    else if (kind === 3) out.push({ kind: 'ctrl', code: a });
    else if (kind === 4) out.push({ kind: 'cell' });
    else out.push({ kind: 'imageAnchor', frameRef: a, byteStart: b });
  }
  return out;
}

/** 【追加 0.9371】OLE 複合文書でない一太郎文書の本文の断片 (jtd.ts の fragments) */
export function jtdFragments(data: Uint8Array): Uint8Array[] {
  const r = withKernels((k, put) => { const d = put(data); k.jtd_fragments(d.ptr, d.len); return takeResult(k); });
  const v = new DataView(r.buffer, r.byteOffset, r.byteLength), out: Uint8Array[] = [];
  for (let o = 0; o + 16 <= r.length; o += 16) out.push(data.subarray(v.getFloat64(o, true), v.getFloat64(o + 8, true)));
  return out;
}
