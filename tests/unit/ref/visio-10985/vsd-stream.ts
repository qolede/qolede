// 【追加 0.10985】0.10984 までの src/office-core/visio/vsd-stream.ts を凍結した写し (vsdTree・VsdReader。試験 wasm-kernels-10985)。import の道だけ変えた
// 【追加 0.3503】Visio 2000〜2010 の .vsd の「VisioDocument」ストリームを、ストリームの木とチャンクの並びに分ける。
// 形式は公開されていないので、libvisio (MPL-2.0) の読み方を手がかりに、同じ値を読むよう自前で書いた (コードは写していない)。
//   ・先頭 0x1A の 1 バイトが版 (6 = Visio 2000/2002、11 = 2003〜2010)。0x24 に「後書き (trailer)」ストリームへの指し。
//   ・指し (pointer) は 型 u32・(4 バイト飛ばす)・位置 u32・長さ u32・書式 u16。書式の 2 の bit が立てば中身が LZ77 風に縮めてある。
//   ・書式の上位 4 bit が 4・5・0 ならひとかたまり (blob、5 は中にさらに指しの一覧)、8・c・d ならチャンクの並び。
//   ・チャンクの頭は 型 u32・番号 u32・リスト u32・長さ u32・段 u16・不明 u8 の 19 バイト。型によって後ろに 4〜12 バイトの添え物が付く。
import { takeResult, withKernels } from '../../../../src/common/wasm/kernels';   // 【追加 0.9823】

export interface VsdPointer { type: number; offset: number; length: number; format: number; }
export interface VsdChunk { type: number; id: number; level: number; data: Uint8Array; trailer: number; list: number; }
export interface VsdStream { ptr: VsdPointer; idx: number; data: Uint8Array; shift: number; chunks: VsdChunk[] | null; blob: Uint8Array | null; children: VsdStream[]; }

/**
 * 縮めたストリームをほどく (4096 バイトの輪の窓、1 バイトの印で 8 つの「そのまま / 写し」)。
 * 【変更 0.9823】rust/kernels の vsd_inflate (0.9822 までの TypeScript は tests/unit/ref/vsd-stream-ts.ts)。上限 (limit と 64 の大きい方) を超えたら RangeError
 */
export function vsdInflate(src: Uint8Array, limit: number): Uint8Array {
  return withKernels((k, put) => {
    const s = put(src);
    if (k.vsd_inflate(s.ptr, s.len, Math.min(limit, 0xFFFFFFFF) >>> 0) === 1) throw new RangeError('ほどいた大きさが上限を超えました');
    return takeResult(k);
  });
}

// vsd のチャンクの中身を頭から読む (リトルエンディアン。終わりを超えると RangeError)
export class VsdReader {
  readonly dv: DataView;
  readonly u8: Uint8Array;
  pos: number;   // 【変更 0.3751】constructor の引数のプロパティをやめた (erasableSyntaxOnly、K6)
  constructor(u8: Uint8Array, pos = 0) { this.u8 = u8; this.pos = pos; this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); }
  get left() { return this.u8.length - this.pos; }
  need(n: number) { if (n < 0 || this.pos + n > this.u8.length) throw new RangeError('チャンクの終わりを超えて読もうとしました'); }
  u8at() { this.need(1); return this.u8[this.pos++]; }
  u16() { this.need(2); const v = this.dv.getUint16(this.pos, true); this.pos += 2; return v; }
  u32() { this.need(4); const v = this.dv.getUint32(this.pos, true); this.pos += 4; return v; }
  i32() { this.need(4); const v = this.dv.getInt32(this.pos, true); this.pos += 4; return v; }
  f64() { this.need(8); const v = this.dv.getFloat64(this.pos, true); this.pos += 8; return v; }
  skip(n: number) { this.need(n); this.pos += n; }
  /** 1 バイトの「単位」を飛ばして 8 バイトの数 (多くの値はこの形) */
  num() { this.skip(1); return this.f64(); }
  bytes(n: number) { this.need(n); const b = this.u8.subarray(this.pos, this.pos + n); this.pos += n; return b; }
  rgba() { return [this.u8at(), this.u8at(), this.u8at(), this.u8at()] as [number, number, number, number]; }
}

/** チャンクの並びを分ける (版 6・11)。【変更 0.9823】頭を読んで添え物の長さを決めるのは rust/kernels の vsd_chunks */
export function vsdChunks(u8: Uint8Array, version: number, maxChunks: number): VsdChunk[] {
  return withKernels((k, put) => {
    const s = put(u8);
    const n = k.vsd_chunks(s.ptr, s.len, version >>> 0, Math.min(maxChunks, 0xFFFFFFFF) >>> 0) >>> 0;
    const v = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, n * 7);   // 写さずに読む (この後は部品を呼ばない)
    const out: VsdChunk[] = [];
    for (let i = 0; i < n * 7; i += 7) out.push({ type: v[i], id: v[i + 1], level: v[i + 3], list: v[i + 2], trailer: v[i + 4], data: u8.subarray(v[i + 5], v[i + 6]) });
    k.f64_free();
    return out;
  });
}

export interface VsdDoc { version: number; root: VsdStream; streams: number; }
/** ストリームの木を作る (同じ位置は 1 度だけ。深さ・数に上限) */
export function vsdTree(u8: Uint8Array, limits: { streams: number; bytes: number; chunks: number }): VsdDoc {
  if (u8.length < 0x36) throw new RangeError('VisioDocument が短すぎます');
  const version = u8[0x1a];
  const r = new VsdReader(u8);
  // ポインタ 1 つ (種類・位置・長さ・形式) を読む
  const readPtr = (rr: VsdReader): VsdPointer => { const type = rr.u32(); rr.skip(4); const offset = rr.u32(), length = rr.u32(), format = rr.u16(); return { type, offset, length, format }; };
  r.pos = 0x24;
  const tp = readPtr(r);
  let count = 0, total = 0;
  const visited = new Set<number>();
  const open = (ptr: VsdPointer, idx: number, depth: number): VsdStream => {
    if (++count > limits.streams) throw new RangeError('ストリームが多すぎます');
    const raw = u8.subarray(Math.min(u8.length, ptr.offset), Math.min(u8.length, ptr.offset + ptr.length));
    const comp = (ptr.format & 2) === 2;
    const data = comp ? vsdInflate(raw, limits.bytes) : raw;
    total += data.length;
    if (total > limits.bytes) throw new RangeError('ほどいた大きさが上限を超えました');
    const shift = comp ? 4 : 0;
    const s: VsdStream = { ptr, idx, data, shift, chunks: null, blob: null, children: [] };
    const hi = ptr.format >> 4;
    if (hi === 4 || hi === 5 || hi === 0) {
      s.blob = data.subarray(Math.min(shift, data.length));
      if (hi === 5 && ptr.type !== 0x16 && depth < 32 && !visited.has(ptr.offset)) {
        visited.add(ptr.offset);
        s.children = children(s, depth);
      }
    } else if (hi === 0xd || hi === 0xc || hi === 8) {
      s.chunks = vsdChunks(data, version, limits.chunks);
    }
    return s;
  };
  const children = (s: VsdStream, depth: number): VsdStream[] => {
    const out: VsdStream[] = [];
    try {
      const rr = new VsdReader(s.data);
      rr.pos = s.shift;
      const off = rr.u32();
      rr.pos = off + s.shift - 4;
      const listSize = rr.u32(), n = rr.i32();
      rr.skip(4);
      const ptrs: [number, VsdPointer][] = [];
      for (let i = 0; i < n && rr.left >= 18; i++) { const p = readPtr(rr); if (p.type) ptrs.push([i, p]); }
      const order: number[] = [];
      if (listSize > 1) for (let i = 0; i < listSize && rr.left >= 4; i++) order.push(rr.u32());
      // 名前の一覧・名前の索引・書体を先に、次に並びの順、残りは番号順
      const first = (t: number) => t === 0xd8 || t === 0x32 || t === 0xc9 || t === 0x34;
      const done = new Set<number>();
      for (const [i, p] of ptrs) if (first(p.type)) { done.add(i); out.push(open(p, i, depth + 1)); }
      for (const j of order) { const e = ptrs.find(([i]) => i === j); if (e && !done.has(j)) { done.add(j); out.push(open(e[1], j, depth + 1)); } }
      for (const [i, p] of ptrs) if (!done.has(i)) { done.add(i); out.push(open(p, i, depth + 1)); }
    } catch (e) {
      if (!(e instanceof RangeError) || /多すぎ|上限/.test(String((e as Error).message))) throw e;
    }
    return out;
  };
  const root = open({ ...tp, type: 0x14, format: (tp.format & 0xf) | 0x50 }, 0, 0);
  return { version, root, streams: count };
}
