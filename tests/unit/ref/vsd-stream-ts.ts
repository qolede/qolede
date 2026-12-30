// =================================================================================================
// 【凍結 0.9823】0.9822 までの TypeScript の Visio (.vsd) のストリームの読み取り。tests/unit/wasm-kernels-9823.test.ts が、ほどく所と
// チャンクに分ける所を rust/kernels/src/office/visio/chunks.rs にした src/office-core/visio/vsd-stream.ts と比べる答え。
// =================================================================================================
// 【追加 0.3503】Visio 2000〜2010 の .vsd の「VisioDocument」ストリームを、ストリームの木とチャンクの並びに分ける。
// 形式は公開されていないので、libvisio (MPL-2.0) の読み方を手がかりに、同じ値を読むよう自前で書いた (コードは写していない)。
//   ・先頭 0x1A の 1 バイトが版 (6 = Visio 2000/2002、11 = 2003〜2010)。0x24 に「後書き (trailer)」ストリームへの指し。
//   ・指し (pointer) は 型 u32・(4 バイト飛ばす)・位置 u32・長さ u32・書式 u16。書式の 2 の bit が立てば中身が LZ77 風に縮めてある。
//   ・書式の上位 4 bit が 4・5・0 ならひとかたまり (blob、5 は中にさらに指しの一覧)、8・c・d ならチャンクの並び。
//   ・チャンクの頭は 型 u32・番号 u32・リスト u32・長さ u32・段 u16・不明 u8 の 19 バイト。型によって後ろに 4〜12 バイトの添え物が付く。
export interface VsdPointer { type: number; offset: number; length: number; format: number; }
export interface VsdChunk { type: number; id: number; level: number; data: Uint8Array; trailer: number; list: number; }
export interface VsdStream { ptr: VsdPointer; idx: number; data: Uint8Array; shift: number; chunks: VsdChunk[] | null; blob: Uint8Array | null; children: VsdStream[]; }

/** 縮めたストリームをほどく (4096 バイトの輪の窓、1 バイトの印で 8 つの「そのまま / 写し」) */
export function vsdInflate(src: Uint8Array, limit: number): Uint8Array {
  const win = new Uint8Array(4096);
  let out = new Uint8Array(Math.max(64, Math.min(limit, src.length * 4)));
  let n = 0, pos = 0, o = 0;
  const put = (b: number) => {
    if (n >= out.length) { if (n >= limit) throw new RangeError('ほどいた大きさが上限を超えました'); const t = new Uint8Array(Math.min(limit, out.length * 2)); t.set(out); out = t; }
    out[n++] = b;
  };
  while (o < src.length) {
    const flag = src[o++];
    if (o > src.length - 1) break;
    for (let bit = 0, mask = 1; bit < 8 && o < src.length; bit++, mask <<= 1) {
      if (flag & mask) { const b = src[o++]; win[pos & 4095] = b; put(b); pos++; }
      else {
        if (o > src.length - 2) { o = src.length; break; }
        const a1 = src[o++], a2 = src[o++];
        const len = (a2 & 15) + 3;
        let p = ((a2 & 0xf0) << 4) | a1;
        p = p > 4078 ? p - 4078 : p + 18;
        for (let j = 0; j < len; j++) { const b = win[(p + j) & 4095]; win[(pos + j) & 4095] = b; put(b); }
        pos += len;
      }
    }
  }
  return out.subarray(0, n);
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

const TRAILER8_11 = new Set([0x71, 0x70, 0x6b, 0x6a, 0x69, 0x66, 0x65, 0x2c]);
const TRAILER4_11 = new Set([0x64, 0x65, 0x66, 0x69, 0x6a, 0x6b, 0x6f, 0x71, 0x92, 0xa9, 0xb4, 0xb6, 0xb9, 0xc7]);
const NO_TRAILER_11 = new Set([0x1f, 0xc9, 0x2d, 0xd1]);
const TRAILER8_6 = new Set([0x76, 0x73, 0x72, 0x71, 0x70, 0x6f, 0x6e, 0x6d, 0x6c, 0x6b, 0x6a, 0x69, 0x68, 0x67, 0x66, 0x65, 0x64, 0x2c, 0xd]);

/** チャンクの並びを分ける (版 6・11) */
export function vsdChunks(u8: Uint8Array, version: number, maxChunks: number): VsdChunk[] {
  const out: VsdChunk[] = [];
  const r = new VsdReader(u8);
  while (r.pos < u8.length && out.length < maxChunks) {
    while (r.pos < u8.length && u8[r.pos] === 0) r.pos++;
    if (r.left < 19) break;
    const type = r.u32(), id = r.u32(), list = r.u32(), len = r.u32(), level = r.u16(), unk = r.u8at();
    let trailer = 0;
    if (version >= 11) {
      if (list !== 0 || TRAILER8_11.has(type)) trailer += 8;
      if (list !== 0 || (level === 2 && unk === 0x55) || (level === 2 && unk === 0x54 && type === 0xaa) || (level === 3 && unk !== 0x50 && unk !== 0x54)) trailer += 4;
      if (TRAILER4_11.has(type) && trailer !== 12 && trailer !== 4) trailer += 4;
      if (NO_TRAILER_11.has(type)) trailer = 0;
    } else {
      if (list !== 0 || TRAILER8_6.has(type)) trailer += 8;
      if (type === 0x1f || type === 0xc9) trailer = 0;
    }
    const start = r.pos;
    const end = Math.min(u8.length, start + len);
    // 添え物 (trailer) はリストの子の順を持つことがある。中身と続けて渡す
    out.push({ type, id, level, list, trailer, data: u8.subarray(start, Math.min(u8.length, end + trailer)) });
    if (len > u8.length - start) break;
    r.pos = Math.min(u8.length, start + len + trailer);
  }
  return out;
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
