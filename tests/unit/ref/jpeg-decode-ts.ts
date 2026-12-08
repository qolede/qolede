// =================================================================================================
// 【凍結 0.1599】0.1503〜0.1598 の TypeScript の JPEG の復号。tests/unit/wasm-kernels-1599.test.ts が rust/kernels/src/jpeg.rs と比べる答え。
// 【追加 0.1503】JPEG の復号 (TypeScript)。ブラウザが描けない JPEG の予備 (jpeg-fallback.ts) が使う。
//
// 0.1122〜0.1502 は libjpeg-turbo 3 を WebAssembly にした部品 (@cornerstonejs/codec-libjpeg-turbo-8bit、8 ビットだけ) で読んでいた。
// ここでは libjpeg-turbo 3.1 の C の計算 (jdhuff・jdphuff・jdarith・jdlhuff・jdlossls・jidctint の islow・jdsample の
// fancy upsampling・jdcolor) をそのまま写し、同じ画素になるようにした。
//   ・読めるもの: ハフマン (SOF0・1・2)・算術符号 (SOF9・10)・可逆 (SOF3、予測 1〜7・点変換)。8 ビットと 12 ビット、可逆は 2〜16 ビット。
//     1 成分 (白黒)・3 成分 (YCbCr・RGB)・4 成分 (CMYK・YCCK)。間引き (2×1・1×2・2×2 などの整数倍)、リスタート、DQT の途中の差し替え。
//   ・読まないもの: 算術符号の可逆 (SOF11。libjpeg-turbo も読まない)、階層 (SOF5〜7・13〜15)、2 成分。
//   ・色空間の決め方は libjpeg と同じ (JFIF → YCbCr、Adobe の transform、成分の番号)。可逆は色を変えない。
//   ・プログレッシブで係数が最後まで来ていないときの「ぼかし」(block smoothing) はしない (正しく終わる画像では libjpeg と同じ)。
// 壊れた入力では例外 (FormatError) か、途中までの絵を返す。データが足りないときは libjpeg と同じく 0 を補って読み進める。
// =================================================================================================
import { FormatError } from '../../../src/common/errors';

/** 復号した絵。data は width × height × components の並び (8 ビット以下は Uint8Array、それより上は Uint16Array) */
export interface JpegImage {
  width: number; height: number; components: number; precision: number; maxval: number;
  data: Uint8Array | Uint16Array;
  colorSpace: 'gray' | 'rgb' | 'cmyk';
  /** 読み取りで気付いたこと (データが足りない など)。絵は出す */
  warnings: string[];
}

const bad = (why: string): never => { throw new FormatError('JPEG を読めませんでした (' + why + ')。'); };

/** ジグザグの順 → 8×8 の位置。後ろの 16 個は壊れた入力で k が 63 を越えたときの受け (libjpeg と同じ) */
const NATURAL = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
  63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63,
]);

/** 算術符号の確率の表 (ITU T.81 の表 D.2。libjpeg の jaricom.c と同じ詰め方: Qe << 16 | 次の MPS << 8 | 入れ替え << 7 | 次の LPS) */
const ARITAB = new Int32Array([
  0x5a1d0181, 0x2586020e, 0x11140310, 0x80b0412, 0x3d80514, 0x1da0617, 0xe50719, 0x6f081c,
  0x36091e, 0x1a0a21, 0xd0b23, 0x60c09, 0x30d0a, 0x10d0c, 0x5a7f0f8f, 0x3f251024,
  0x2cf21126, 0x207c1227, 0x17b91328, 0x1182142a, 0xcef152b, 0x9a1162d, 0x72f172e, 0x55c1830,
  0x4061931, 0x3031a33, 0x2401b34, 0x1b11c36, 0x1441d38, 0xf51e39, 0xb71f3b, 0x8a203c,
  0x68213e, 0x4e223f, 0x3b2320, 0x2c0921, 0x5ae125a5, 0x484c2640, 0x3a0d2741, 0x2ef12843,
  0x261f2944, 0x1f332a45, 0x19a82b46, 0x15182c48, 0x11772d49, 0xe742e4a, 0xbfb2f4b, 0x9f8304d,
  0x861314e, 0x706324f, 0x5cd3330, 0x4de3432, 0x40f3532, 0x3633633, 0x2d43734, 0x25c3835,
  0x1f83936, 0x1a43a37, 0x1603b38, 0x1253c39, 0xf63d3a, 0xcb3e3b, 0xab3f3d, 0x8f203d,
  0x5b1241c1, 0x4d044250, 0x412c4351, 0x37d84452, 0x2fe84553, 0x293c4654, 0x23794756, 0x1edf4857,
  0x1aa94957, 0x174e4a48, 0x14244b48, 0x119c4c4a, 0xf6b4d4a, 0xd514e4b, 0xbb64f4d, 0xa40304d,
  0x583251d0, 0x4d1c5258, 0x438e5359, 0x3bdd545a, 0x34ee555b, 0x2eae565c, 0x299a575d, 0x25164756,
  0x557059d8, 0x4ca95a5f, 0x44d95b60, 0x3e225c61, 0x38245d63, 0x32b45e63, 0x2e17565d, 0x56a860df,
  0x4f466165, 0x47e56266, 0x41cf6367, 0x3c3d6468, 0x375e5d63, 0x52316669, 0x4c0f676a, 0x4639686b,
  0x415e6367, 0x56276ae9, 0x50e76b6c, 0x4b85676d, 0x55976d6e, 0x504f6b6f, 0x5a106fee, 0x55226d70,
  0x59eb6ff0, 0x5a1d7171,
]);

// ---- ハフマンの表 ----
interface Huff { look: Int32Array; maxcode: Int32Array; valptr: Int32Array; mincode: Int32Array; vals: Uint8Array; maxSym: number }
function buildHuff(counts: Uint8Array, vals: Uint8Array): Huff {
  const maxcode = new Int32Array(18), valptr = new Int32Array(17), mincode = new Int32Array(17), look = new Int32Array(256);
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    valptr[l] = k; mincode[l] = code;
    for (let i = 0; i < counts[l]; i++, k++, code++) {
      if (l <= 8) { const base = code << (8 - l); for (let j = 0; j < 1 << (8 - l); j++) look[base + j] = (l << 8) | vals[k]; }
    }
    maxcode[l] = counts[l] ? code - 1 : -1;
    // 【修正 0.1541】全部 1 の符号は使えない (jdhuff の jpeg_make_d_derived_tbl と同じ「code >= 1 << l」)。0.1540 までは「>」で、
    // libjpeg が断る表を受け取っていた (23 回目のレビュー R2)
    if (code >= 1 << l) bad('ハフマンの表が壊れています');
    code <<= 1;
  }
  maxcode[17] = 0x7FFFFFFF;
  let maxSym = 0;   // 【追加 0.1541】いちばん大きな記号 (DC の表として使うときに確かめる)
  for (let i = 0; i < k; i++) if (vals[i] > maxSym) maxSym = vals[i];
  return { look, maxcode, valptr, mincode, vals, maxSym };
}

// ---- ハフマンの読み手 (jdhuff の get_buffer と同じく、印に当たったら 0 を補う) ----
class Bits {
  acc = 0; cnt = 0; marker = false; short = false;
  constructor(public d: Uint8Array, public pos: number) {}
  private byte(): number {
    if (this.marker) return 0;
    const d = this.d, p = this.pos;
    if (p >= d.length) { this.marker = true; this.short = true; return 0; }
    const b = d[p];
    if (b !== 0xFF) { this.pos = p + 1; return b; }
    if (p + 1 < d.length && d[p + 1] === 0) { this.pos = p + 2; return 0xFF; }
    this.marker = true; return 0;
  }
  fill() { while (this.cnt <= 24) { this.acc = ((this.acc << 8) | this.byte()) >>> 0; this.cnt += 8; } }
  bits(n: number): number {
    if (n === 0) return 0;
    if (this.cnt < n) this.fill();
    this.cnt -= n;
    return (this.acc >>> this.cnt) & ((1 << n) - 1);
  }
  bit(): number { if (this.cnt < 1) this.fill(); this.cnt--; return (this.acc >>> this.cnt) & 1; }
  decode(t: Huff): number {
    if (this.cnt < 16) this.fill();
    const e = t.look[(this.acc >>> (this.cnt - 8)) & 255];
    if (e) { this.cnt -= e >> 8; return e & 255; }
    let l = 9, code = (this.acc >>> (this.cnt - 9)) & 511;
    while (code > t.maxcode[l]) { l++; if (l > 16) { this.short = true; return 0; } code = (this.acc >>> (this.cnt - l)) & ((1 << l) - 1); }
    this.cnt -= l;
    return t.vals[(t.valptr[l] + code - t.mincode[l]) & 255];
  }
  /** リスタート: 残りのビットを捨て、RSTn を読み飛ばす */
  restart() {
    this.acc = 0; this.cnt = 0; this.marker = false;
    this.pos = skipToRst(this.d, this.pos);
  }
}
const extend = (v: number, s: number) => (s && v < 1 << (s - 1)) ? v - (1 << s) + 1 : v;

/** pos から RSTn を探して、その後ろを返す。ほかの印に当たったら、そこで止まる */
function skipToRst(d: Uint8Array, pos: number): number {
  for (let p = pos; p + 1 < d.length; p++) {
    if (d[p] !== 0xFF) continue;
    const m = d[p + 1];
    if (m >= 0xD0 && m <= 0xD7) return p + 2;
    if (m !== 0 && m !== 0xFF) return p;
  }
  return d.length;
}

// ---- 算術符号の読み手 (jdarith.c の arith_decode を写したもの) ----
class Arith {
  c = 0; a = 0; ct = -16; unread = 0; markerPos = -1; fake = false; bad = false;
  constructor(public d: Uint8Array, public pos: number) {}
  private get(): number {
    if (this.pos < this.d.length) return this.d[this.pos++];
    this.fake = !this.fake;   // 終わりの後ろは EOI (FF D9) を補う (libjpeg の fill_input_buffer と同じ)
    return this.fake ? 0xFF : 0xD9;
  }
  reset() { this.c = 0; this.a = 0; this.ct = -16; }
  decode(st: Uint8Array, i: number): number {
    while (this.a < 0x8000) {
      if (--this.ct < 0) {
        let data: number;
        if (this.unread) data = 0;
        else {
          const at = this.pos;
          data = this.get();
          if (data === 0xFF) {
            do data = this.get(); while (data === 0xFF);
            if (data === 0) data = 0xFF;
            else { this.unread = data; this.markerPos = at; data = 0; }
          }
        }
        this.c = (this.c << 8) | data;
        if ((this.ct += 8) < 0) { if (++this.ct === 0) this.a = 0x8000; }
      }
      this.a <<= 1;
    }
    let sv = st[i];
    let qe = ARITAB[sv & 0x7F];
    const nl = qe & 0xFF; qe >>= 8;
    const nm = qe & 0xFF; qe >>= 8;
    let temp = this.a - qe;
    this.a = temp;
    temp <<= this.ct;
    if (this.c >= temp) {
      this.c -= temp;
      if (this.a < qe) { this.a = qe; st[i] = (sv & 0x80) ^ nm; }
      else { this.a = qe; st[i] = (sv & 0x80) ^ nl; sv ^= 0x80; }
    } else if (this.a < 0x8000) {
      if (this.a < qe) { st[i] = (sv & 0x80) ^ nl; sv ^= 0x80; }
      else st[i] = (sv & 0x80) ^ nm;
    }
    return sv >> 7;
  }
  /** リスタート (jdarith の process_restart と read_restart_marker) */
  restart() {
    if (this.unread >= 0xD0 && this.unread <= 0xD7) this.unread = 0;
    else if (!this.unread) this.pos = skipToRst(this.d, this.pos);
    this.reset();
  }
  /** 走査の終わりの位置 (読み過ぎた印の前) */
  end(): number { return this.unread ? this.markerPos : this.pos; }
}

// ---- 成分 ----
interface Comp {
  id: number; h: number; v: number; tq: number;
  quant: Int32Array | null;     // 初めて走査に出たときに写す (libjpeg の latch_quant_tables)
  dw: number; dh: number;       // 間引いた幅・高さ (downsampled_width・height)
  wib: number; hib: number;     // 1 成分だけの走査のブロック (可逆は画素) の数
  bw: number; bh: number;       // MCU の数に合わせたブロックの数
  coef: Int16Array | null;      // DCT の係数 (流し読みでは MCU の 1 行分)
  rowBase: number;              // 流し読みで coef の先頭に当たるブロックの行
  plane: Uint8Array | Uint16Array; pw: number;   // 復号した標本 (幅 pw)
  diff: Int32Array | null;      // 可逆の差分
  dcTbl: number; acTbl: number;
}

const FIX = (x: number) => Math.floor(x * 65536 + 0.5);

/** JPEG を復号する。maxPixels を越える大きさは読まない */
export function decodeJpeg(d: Uint8Array, maxPixels = Infinity): JpegImage {
  if (d.length < 4 || d[0] !== 0xFF || d[1] !== 0xD8) bad('JPEG の先頭の印がありません');
  const warnings: string[] = [];
  const quant: (Int32Array | null)[] = [null, null, null, null];
  const dcH: (Huff | null)[] = [null, null, null, null], acH: (Huff | null)[] = [null, null, null, null];
  const arithL = new Uint8Array(16), arithU = new Uint8Array(16).fill(1), arithK = new Uint8Array(16).fill(5);
  let ri = 0, jfif = false, adobe = -1;
  let frame: { sof: number; prec: number; W: number; H: number; comps: Comp[]; maxH: number; maxV: number; mcusX: number; mcusY: number; progressive: boolean; arith: boolean; lossless: boolean } | null = null;
  let scans = 0, streamed = false;
  // 算術符号の固定の確率 (jinit_arith_decoder で 1 度だけ 113 にする)
  const fixedBin = new Uint8Array([113]);
  // プログレッシブの係数の届いた桁 (libjpeg の coef_bits)。読み手の検査だけに使う
  let p = 2;
  const u16 = (o: number) => (o + 1 < d.length ? (d[o] << 8) | d[o + 1] : bad('印の途中で終わっています'));

  for (;;) {
    try {
    // 次の印
    while (p < d.length && d[p] !== 0xFF) p++;
    while (p < d.length && d[p] === 0xFF) p++;
    if (p >= d.length) { warnings.push('EOI の前で終わっています'); break; }
    const m = d[p++];
    if (m === 0xD9) break;
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) continue;
    const len = u16(p), seg = p + 2, end = p + len;
    if (len < 2 || end > d.length) bad('印の長さが壊れています');
    p = end;
    switch (m) {
      case 0xDB: {   // DQT
        let o = seg;
        while (o < end) {
          const pq = d[o] >> 4, tq = d[o] & 15; o++;
          if (tq > 3) bad('量子化表の番号が壊れています');
          const q = new Int32Array(64);
          for (let i = 0; i < 64; i++) { if (o + (pq ? 1 : 0) >= end) bad('量子化表が短すぎます'); q[NATURAL[i]] = pq ? (d[o] << 8) | d[o + 1] : d[o]; o += pq ? 2 : 1; }
          quant[tq] = q;
        }
        break;
      }
      case 0xC4: {   // DHT
        let o = seg;
        while (o < end) {
          const tc = d[o] >> 4, th = d[o] & 15; o++;
          if (th > 3 || tc > 1 || o + 16 > end) bad('ハフマンの表が壊れています');
          const counts = new Uint8Array(17); let n = 0;
          for (let i = 1; i <= 16; i++) { counts[i] = d[o + i - 1]; n += counts[i]; }
          o += 16;
          if (n > 256 || o + n > end) bad('ハフマンの表が壊れています');
          const vals = new Uint8Array(256); vals.set(d.subarray(o, o + n)); o += n;
          (tc ? acH : dcH)[th] = buildHuff(counts, vals);
        }
        break;
      }
      case 0xCC: {   // DAC
        for (let o = seg; o + 1 < end; o += 2) {
          const tc = d[o] >> 4, tb = d[o] & 15, v = d[o + 1];
          if (tb > 15) bad('算術符号の条件が壊れています');
          if (tc) { if (v < 1 || v > 63) bad('算術符号の条件が壊れています'); arithK[tb] = v; }
          else { arithL[tb] = v & 15; arithU[tb] = v >> 4; if (arithL[tb] > arithU[tb]) bad('算術符号の条件が壊れています'); }
        }
        break;
      }
      case 0xDD: ri = u16(seg); break;   // DRI
      case 0xE0: if (len >= 14 && d[seg] === 0x4A && d[seg + 1] === 0x46 && d[seg + 2] === 0x49 && d[seg + 3] === 0x46 && d[seg + 4] === 0) jfif = true; break;
      case 0xEE: if (len >= 14 && d[seg] === 0x41 && d[seg + 1] === 0x64 && d[seg + 2] === 0x6F && d[seg + 3] === 0x62 && d[seg + 4] === 0x65) adobe = d[seg + 11]; break;
      case 0xDA: {   // SOS
        if (!frame) bad('SOF の前に走査があります');
        const f = frame!;
        const ns = d[seg];
        if (ns < 1 || ns > 4 || len < 6 + 2 * ns) bad('走査の見出しが壊れています');
        const sc: Comp[] = [];
        for (let i = 0; i < ns; i++) {
          const id = d[seg + 1 + 2 * i], t = d[seg + 2 + 2 * i];
          const c = f.comps.find(x => x.id === id && !sc.includes(x)) || bad('走査の成分が見つかりません');
          c.dcTbl = t >> 4; c.acTbl = t & 15;
          if (c.dcTbl > 3 || c.acTbl > 3) bad('走査の表の番号が壊れています');
          sc.push(c);
        }
        const o = seg + 1 + 2 * ns;
        const Ss = d[o], Se = d[o + 1], Ah = d[o + 2] >> 4, Al = d[o + 2] & 15;
        let blocks = 0; for (const c of sc) blocks += ns === 1 ? 1 : c.h * c.v;
        if (blocks > 10) bad('MCU のブロックが多すぎます');
        // 量子化表を写す (初めて出た成分だけ)
        if (!f.lossless) for (const c of sc) if (!c.quant) c.quant = quant[c.tq] ? Int32Array.from(quant[c.tq]!) : bad('量子化表がありません');
        // 【追加 0.1541】DC の表の記号は差分の桁数で、15 まで (可逆は 16 まで)。jpeg_make_d_derived_tbl と同じく、走査を読む前に断る。
        // 0.1540 までは確かめず、16 以上の記号で決まりの外の桁数を読み進めて、でたらめな絵を返した (23 回目のレビュー R2)
        if (!f.arith && (f.lossless || !f.progressive || (Ss === 0 && Ah === 0))) {
          for (const c of sc) { const t = dcH[c.dcTbl]; if (t && t.maxSym > (f.lossless ? 16 : 15)) bad('ハフマンの表が壊れています'); }
        }
        const stream = scans === 0 && !f.progressive && !f.lossless && sc.length === f.comps.length;
        if (scans === 0) {
          streamed = stream;
          for (const c of f.comps) if (!f.lossless) c.coef = new Int16Array((stream ? (sc.length === 1 ? 1 : c.v) * c.bw : c.bw * c.bh) * 64);
        }
        scans++;
        const endPos = f.lossless ? scanLossless(f, sc, Ss, Al, end) : scanDct(f, sc, Ss, Se, Ah, Al, end, stream);
        p = endPos;
        break;
      }
      default:
        if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {   // SOFn
          if (frame) bad('SOF が 2 つあります');
          const sof = m - 0xC0;
          if (sof === 11) bad('算術符号の可逆 JPEG には対応していません');
          if ((sof >= 5 && sof <= 7) || sof >= 13) bad('階層 JPEG には対応していません');
          const prec = d[seg], H = u16(seg + 1), W = u16(seg + 3), nc = d[seg + 5];
          const lossless = sof === 3;
          if (lossless ? prec < 2 || prec > 16 : prec !== 8 && prec !== 12) bad(prec + ' ビットの JPEG には対応していません');
          if (!W || !H) bad('大きさが 0 です (DNL には対応していません)');
          if (W * H > maxPixels) bad('画像が大きすぎます (' + W + '×' + H + ')');
          if (nc !== 1 && nc !== 3 && nc !== 4) bad(nc + ' 成分の JPEG には対応していません');
          if (len < 8 + 3 * nc) bad('SOF が短すぎます');
          const comps: Comp[] = [];
          let maxH = 1, maxV = 1;
          for (let i = 0; i < nc; i++) {
            const o = seg + 6 + 3 * i, h = d[o + 1] >> 4, v = d[o + 1] & 15;
            if (h < 1 || h > 4 || v < 1 || v > 4) bad('間引きの値が壊れています');
            maxH = Math.max(maxH, h); maxV = Math.max(maxV, v);
            comps.push({ id: d[o], h, v, tq: d[o + 2] & 3, quant: null, dw: 0, dh: 0, wib: 0, hib: 0, bw: 0, bh: 0, coef: null, rowBase: 0, plane: new Uint8Array(0), pw: 0, diff: null, dcTbl: 0, acTbl: 0 });
          }
          const bs = lossless ? 1 : 8;
          const mcusX = Math.ceil(W / (maxH * bs)), mcusY = Math.ceil(H / (maxV * bs));
          for (const c of comps) {
            if (maxH % c.h || maxV % c.v) bad('間引きの比が整数ではありません');
            c.dw = Math.ceil(W * c.h / maxH); c.dh = Math.ceil(H * c.v / maxV);
            c.wib = Math.ceil(c.dw / bs); c.hib = Math.ceil(c.dh / bs);
            c.bw = mcusX * c.h; c.bh = mcusY * c.v;
            c.pw = c.bw * bs;
            c.plane = prec > 8 ? new Uint16Array(c.pw * c.bh * bs) : new Uint8Array(c.pw * c.bh * bs);
            if (lossless) c.diff = new Int32Array(c.pw * c.bh);
          }
          frame = { sof, prec, W, H, comps, maxH, maxV, mcusX, mcusY, progressive: sof === 2 || sof === 10, arith: sof >= 9, lossless };
        }
        break;   // APPn・COM・DNL などは読み飛ばす
    }
    } catch (e) {
      // 1 つ目の走査を読んだ後で壊れていたら、そこまでの絵を出す (ブラウザも途中までを描く)
      if (scans > 0 && e instanceof FormatError) { warnings.push('途中から壊れています: ' + e.message); break; }
      throw e;
    }
  }
  if (!frame) bad('SOF がありません');
  const f = frame!;
  if (!scans) bad('走査がありません');
  // 走査に一度も出なかった成分は、量子化表を 0 にして真ん中の値で埋める (jddctmgr の start_pass が表の無い成分を 0 のままにするのと同じ)
  if (!f.lossless && !streamed) for (const c of f.comps) for (let by = 0; by < c.hib; by++) for (let bx = 0; bx < c.wib; bx++) idct(c, (by * c.bw + bx) * 64, bx * 8, by * 8, f.prec);
  return output(f, jfif, adobe, warnings);

  // ---- DCT の走査 ----
  function scanDct(f: NonNullable<typeof frame>, sc: Comp[], Ss: number, Se: number, Ah: number, Al: number, pos: number, stream: boolean): number {
    if (f.progressive) {
      if (Ss === 0 ? Se !== 0 : Se < Ss || Se > 63 || sc.length !== 1) bad('プログレッシブの走査の範囲が壊れています');
      if ((Ah !== 0 && Ah - 1 !== Al) || Al > 13) bad('プログレッシブの走査の桁が壊れています');
    }
    const single = sc.length === 1;
    const mx = single ? sc[0].wib : f.mcusX, my = single ? sc[0].hib : f.mcusY;
    const lastDc = new Int32Array(4);
    let eobrun = 0;
    const huff = f.arith ? null : new Bits(d, pos);
    const ar = f.arith ? new Arith(d, pos) : null;
    // 算術符号の統計 (表ごと)
    const dcStats: Uint8Array[] = [], acStats: Uint8Array[] = [];
    const dcCtx = new Int32Array(4);
    const resetStats = (start: boolean) => {
      for (const c of sc) {
        if (!f.progressive || (Ss === 0 && Ah === 0)) { (dcStats[c.dcTbl] ||= new Uint8Array(64)).fill(0); }
        if (!f.progressive || Ss) { (acStats[c.acTbl] ||= new Uint8Array(256)).fill(0); }
      }
      if (start || !f.progressive || (Ss === 0 && Ah === 0)) { lastDc.fill(0); dcCtx.fill(0); }
    };
    if (ar) resetStats(true);
    else for (const c of sc) {
      if ((!f.progressive || Ss === 0) && Ah === 0 && !dcH[c.dcTbl]) bad('ハフマンの表がありません');
      if ((!f.progressive || Ss > 0) && !acH[c.acTbl]) bad('ハフマンの表がありません');
    }
    let arBad = false;   // 算術符号の誤り (libjpeg の ct = -1)。以後の MCU は読まない
    const p1 = 1 << Al, m1 = -1 << Al;
    const dcDecode = (a: Arith, ci: number, c: Comp): boolean => {   // DC の差分を lastDc に足す。誤りなら false
      const tbl = c.dcTbl, S = dcStats[tbl];
      let st = dcCtx[ci];
      if (a.decode(S, st) === 0) { dcCtx[ci] = 0; return true; }
      const sign = a.decode(S, st + 1);
      st += 2 + sign;
      let m = a.decode(S, st);
      if (m !== 0) {
        st = 20;
        while (a.decode(S, st)) { if ((m <<= 1) === 0x8000) return false; st++; }
      }
      if (m < (1 << arithL[tbl]) >> 1) dcCtx[ci] = 0;
      else if (m > (1 << arithU[tbl]) >> 1) dcCtx[ci] = 12 + sign * 4;
      else dcCtx[ci] = 4 + sign * 4;
      let v = m;
      st += 14;
      while ((m >>= 1)) if (a.decode(S, st)) v |= m;
      v += 1; if (sign) v = -v;
      lastDc[ci] = (lastDc[ci] + v) & 0xFFFF;
      return true;
    };
    const acDecode = (a: Arith, c: Comp, co: Int16Array, off: number, k0: number, k1: number): boolean => {   // AC (最初の走査)。誤りなら false
      const tbl = c.acTbl, S = acStats[tbl];
      for (let k = k0; k <= k1; k++) {
        let st = 3 * (k - 1);
        if (a.decode(S, st)) break;
        while (a.decode(S, st + 1) === 0) { st += 3; k++; if (k > k1) return false; }
        const sign = a.decode(fixedBin, 0);
        st += 2;
        let m = a.decode(S, st);
        if (m !== 0 && a.decode(S, st)) {
          m <<= 1;
          st = k <= arithK[tbl] ? 189 : 217;
          while (a.decode(S, st)) { if ((m <<= 1) === 0x8000) return false; st++; }
        }
        let v = m;
        st += 14;
        while ((m >>= 1)) if (a.decode(S, st)) v |= m;
        v += 1; if (sign) v = -v;
        co[off + NATURAL[k]] = v * (1 << Al);
      }
      return true;
    };
    // 1 ブロックを読む
    const block = (ci: number, c: Comp, off: number) => {
      const co = c.coef!;
      if (huff) {
        if (!f.progressive) {
          const s = huff.decode(dcH[c.dcTbl]!);
          const diff = s ? extend(huff.bits(s), s) : 0;
          lastDc[ci] += diff;
          co[off] = lastDc[ci];
          const ac = acH[c.acTbl]!;
          for (let k = 1; k < 64; k++) {
            const rs = huff.decode(ac), r = rs >> 4, s2 = rs & 15;
            if (s2) { k += r; const v = extend(huff.bits(s2), s2); co[off + NATURAL[k]] = v; }
            else { if (r !== 15) break; k += 15; }
          }
        } else if (Ss === 0) {
          if (Ah === 0) {
            const s = huff.decode(dcH[c.dcTbl]!);
            const diff = s ? extend(huff.bits(s), s) : 0;
            lastDc[ci] += diff;
            co[off] = lastDc[ci] << Al;
          } else if (huff.bit()) co[off] |= p1;
        } else if (Ah === 0) {
          if (eobrun > 0) { eobrun--; return; }
          const ac = acH[c.acTbl]!;
          for (let k = Ss; k <= Se; k++) {
            const rs = huff.decode(ac), r = rs >> 4, s = rs & 15;
            if (s) { k += r; const v = extend(huff.bits(s), s); co[off + NATURAL[k]] = v * (1 << Al); }
            else if (r === 15) k += 15;
            else { eobrun = 1 << r; if (r) eobrun += huff.bits(r); eobrun--; break; }
          }
        } else {
          let k = Ss;
          const ac = acH[c.acTbl]!;
          if (eobrun === 0) {
            for (; k <= Se; k++) {
              const rs = huff.decode(ac);
              let r = rs >> 4, s = rs & 15;
              if (s) s = huff.bit() ? p1 : m1;
              else if (r !== 15) { eobrun = 1 << r; if (r) eobrun += huff.bits(r); break; }
              do {
                const at = off + NATURAL[k];
                if (co[at] !== 0) { if (huff.bit() && (co[at] & p1) === 0) co[at] += co[at] >= 0 ? p1 : m1; }
                else if (--r < 0) break;
                k++;
              } while (k <= Se);
              if (s) co[off + NATURAL[k]] = s;
            }
          }
          if (eobrun > 0) {
            for (; k <= Se; k++) {
              const at = off + NATURAL[k];
              if (co[at] !== 0 && huff.bit() && (co[at] & p1) === 0) co[at] += co[at] >= 0 ? p1 : m1;
            }
            eobrun--;
          }
        }
        return;
      }
      // 算術符号 (jdarith.c)
      const a = ar!;
      if (arBad) return;
      if (!f.progressive) {
        if (!dcDecode(a, ci, c)) { arBad = true; return; }
        co[off] = lastDc[ci];
        if (!acDecode(a, c, co, off, 1, 63)) arBad = true;
      } else if (Ss === 0) {
        if (Ah === 0) { if (!dcDecode(a, ci, c)) { arBad = true; return; } co[off] = lastDc[ci] << Al; }
        else if (a.decode(fixedBin, 0)) co[off] |= p1;
      } else if (Ah === 0) {
        if (!acDecode(a, c, co, off, Ss, Se)) arBad = true;
      } else {
        const S = acStats[c.acTbl];
        let kex = Se;
        for (; kex > 0; kex--) if (co[off + NATURAL[kex]]) break;
        for (let k = Ss; k <= Se; k++) {
          let st = 3 * (k - 1);
          if (k > kex && a.decode(S, st)) break;
          for (;;) {
            const at = off + NATURAL[k];
            if (co[at]) { if (a.decode(S, st + 2)) co[at] += co[at] < 0 ? m1 : p1; break; }
            if (a.decode(S, st + 1)) { co[at] = a.decode(fixedBin, 0) ? m1 : p1; break; }
            st += 3; k++;
            if (k > Se) { arBad = true; return; }
          }
        }
      }
    };
    // DC の最初の走査で、算術符号は MCU ごとに誤りを見る (decode_mcu の冒頭の ct == -1)
    let left = ri;
    for (let y = 0; y < my; y++) {
      if (stream) for (const c of sc) { c.rowBase = single ? y : y * c.v; c.coef!.fill(0); }
      for (let x = 0; x < mx; x++) {
        if (ri) {
          if (left === 0) {
            if (huff) { huff.restart(); lastDc.fill(0); eobrun = 0; }
            else { ar!.restart(); resetStats(false); arBad = false; }
            left = ri;
          }
          left--;
        }
        if (single) { const c = sc[0]; block(0, c, ((y - c.rowBase) * c.bw + x) * 64); }
        else for (let ci = 0; ci < sc.length; ci++) {
          const c = sc[ci];
          for (let yy = 0; yy < c.v; yy++) for (let xx = 0; xx < c.h; xx++) block(ci, c, ((y * c.v + yy - c.rowBase) * c.bw + x * c.h + xx) * 64);
        }
      }
      if (stream) for (const c of sc) {
        const rows = single ? 1 : c.v;
        for (let r = 0; r < rows; r++) { const by = c.rowBase + r; if (by < c.bh) for (let bx = 0; bx < c.bw; bx++) idct(c, (r * c.bw + bx) * 64, bx * 8, by * 8, f.prec); }
      }
    }
    if ((huff && huff.short) || arBad) warnings.push('圧縮データが足りないか壊れています');
    return huff ? huff.pos : ar!.end();
  }

  // ---- 可逆の走査 (jdlhuff・jddiffct・jdlossls) ----
  function scanLossless(f: NonNullable<typeof frame>, sc: Comp[], Ss: number, Al: number, pos: number): number {
    if (Ss < 1 || Ss > 7 || Al >= f.prec) bad('可逆の予測の値が壊れています');
    for (const c of sc) if (!dcH[c.dcTbl]) bad('ハフマンの表がありません');
    const single = sc.length === 1;
    const mx = single ? sc[0].wib : f.mcusX, my = single ? sc[0].hib : f.mcusY;
    if (ri && ri % mx) bad('リスタートの間隔が MCU の行の倍数ではありません');
    const huff = new Bits(d, pos);
    const restartRow = new Uint8Array(my);   // その MCU の行の前にリスタートがあった
    let left = ri / mx;
    for (let y = 0; y < my; y++) {
      if (ri) { if (left === 0) { huff.restart(); restartRow[y] = 1; left = ri / mx; } left--; }
      for (let x = 0; x < mx; x++) {
        if (single) { const c = sc[0], t = dcH[c.dcTbl]!; c.diff![y * c.pw + x] = lossDiff(huff, t); }
        else for (const c of sc) {
          const t = dcH[c.dcTbl]!;
          for (let yy = 0; yy < c.v; yy++) for (let xx = 0; xx < c.h; xx++) c.diff![(y * c.v + yy) * c.pw + x * c.h + xx] = lossDiff(huff, t);
        }
      }
    }
    if (huff.short) warnings.push('圧縮データが足りないか壊れています');
    // 差分を戻す。リスタートがあった iMCU 行では、その行の頭で全部の成分を「最初の行」に戻す (start_pass_lossless)
    const P = f.prec, init = 1 << (P - Al - 1);
    for (const c of sc) {
      const df = c.diff!, out = c.plane, w = c.dw, rowsPerImcu = c.v;   // 【変更 0.1541】iMCU 行は c.v 画素行 (0.1540 までは同じ値を選ぶ三項の式だった)
      const row = new Int32Array(w), prev = new Int32Array(w);
      let first = true;
      for (let r = 0; r < c.dh; r++) {
        const imcu = Math.floor(r / rowsPerImcu);
        const mcuRow = single ? imcu * c.v : imcu;
        if (r % rowsPerImcu === 0) {
          // その iMCU 行を読む間に起きたリスタート
          const from = mcuRow, to = single ? Math.min(mcuRow + c.v, my) : mcuRow + 1;
          for (let k = from; k < to; k++) if (restartRow[k]) first = true;
        }
        const o = r * c.pw;
        if (first) {
          let Ra = (df[o] + init) & 0xFFFF; row[0] = Ra;
          for (let x = 1; x < w; x++) { Ra = (df[o + x] + Ra) & 0xFFFF; row[x] = Ra; }
          first = false;
        } else {
          let Rb = prev[0], Rc = 0, Ra = (df[o] + Rb) & 0xFFFF; row[0] = Ra;
          for (let x = 1; x < w; x++) {
            Rc = Rb; Rb = prev[x];
            let pr: number;
            switch (Ss) {
              case 1: pr = Ra; break;
              case 2: pr = Rb; break;
              case 3: pr = Rc; break;
              case 4: pr = Ra + Rb - Rc; break;
              case 5: pr = Ra + ((Rb - Rc) >> 1); break;
              case 6: pr = Rb + ((Ra - Rc) >> 1); break;
              default: pr = (Ra + Rb) >> 1;
            }
            Ra = (df[o + x] + pr) & 0xFFFF; row[x] = Ra;
          }
        }
        for (let x = 0; x < w; x++) out[o + x] = (row[x] << Al) & 0xFFFF;
        prev.set(row);
      }
    }
    return huff.pos;
  }
}

function lossDiff(h: Bits, t: Huff): number {
  const s = h.decode(t);
  if (!s) return 0;
  if (s === 16) return 32768;
  return extend(h.bits(s), s);
}

// ---- 逆 DCT (jidctint.c の jpeg_idct_islow。8 ビットは PASS1_BITS 2、12 ビットは 1) ----
const ws = new Int32Array(64);
const rangeTables: Record<number, Uint8Array | Uint16Array> = {};
function rangeTable(prec: number) {
  let t = rangeTables[prec];
  if (!t) {
    const MAX = (1 << prec) - 1, N = MAX + 1, C = N >> 1;
    t = prec > 8 ? new Uint16Array(4 * N) : new Uint8Array(4 * N);
    for (let i = 0; i < 4 * N; i++) { const s = (i >= 2 * N ? i - 4 * N : i) + C; t[i] = s < 0 ? 0 : s > MAX ? MAX : s; }
    rangeTables[prec] = t;
  }
  return t;
}
function idct(c: Comp, off: number, x0: number, y0: number, prec: number) {
  const co = c.coef!, q = c.quant ||= new Int32Array(64), out = c.plane, pw = c.pw;
  const P1 = prec > 8 ? 1 : 2, CB = 13, MASK = ((1 << prec) - 1) * 4 + 3, R = rangeTable(prec);
  const d1 = CB - P1, r1 = 1 << (d1 - 1), d2 = CB + P1 + 3, r2 = 1 << (d2 - 1), d3 = P1 + 3, r3 = 1 << (d3 - 1);
  for (let col = 0; col < 8; col++) {
    const i = off + col;
    if (co[i + 8] === 0 && co[i + 16] === 0 && co[i + 24] === 0 && co[i + 32] === 0 && co[i + 40] === 0 && co[i + 48] === 0 && co[i + 56] === 0) {
      const dc = Math.imul(co[i], q[col]) << P1;
      ws[col] = ws[col + 8] = ws[col + 16] = ws[col + 24] = ws[col + 32] = ws[col + 40] = ws[col + 48] = ws[col + 56] = dc;
      continue;
    }
    let z2 = Math.imul(co[i + 16], q[col + 16]), z3 = Math.imul(co[i + 48], q[col + 48]);
    let z1 = Math.imul(z2 + z3, 4433);
    let tmp2 = (z1 + Math.imul(z3, -15137)) | 0, tmp3 = (z1 + Math.imul(z2, 6270)) | 0;
    z2 = Math.imul(co[i], q[col]); z3 = Math.imul(co[i + 32], q[col + 32]);
    let tmp0 = (z2 + z3) << CB, tmp1 = (z2 - z3) << CB;
    const tmp10 = (tmp0 + tmp3) | 0, tmp13 = (tmp0 - tmp3) | 0, tmp11 = (tmp1 + tmp2) | 0, tmp12 = (tmp1 - tmp2) | 0;
    tmp0 = Math.imul(co[i + 56], q[col + 56]); tmp1 = Math.imul(co[i + 40], q[col + 40]);
    tmp2 = Math.imul(co[i + 24], q[col + 24]); tmp3 = Math.imul(co[i + 8], q[col + 8]);
    z1 = (tmp0 + tmp3) | 0; z2 = (tmp1 + tmp2) | 0; z3 = (tmp0 + tmp2) | 0; let z4 = (tmp1 + tmp3) | 0;
    const z5 = Math.imul(z3 + z4, 9633);
    tmp0 = Math.imul(tmp0, 2446); tmp1 = Math.imul(tmp1, 16819); tmp2 = Math.imul(tmp2, 25172); tmp3 = Math.imul(tmp3, 12299);
    z1 = Math.imul(z1, -7373); z2 = Math.imul(z2, -20995); z3 = Math.imul(z3, -16069); z4 = Math.imul(z4, -3196);
    z3 = (z3 + z5) | 0; z4 = (z4 + z5) | 0;
    tmp0 = (tmp0 + z1 + z3) | 0; tmp1 = (tmp1 + z2 + z4) | 0; tmp2 = (tmp2 + z2 + z3) | 0; tmp3 = (tmp3 + z1 + z4) | 0;
    ws[col] = (tmp10 + tmp3 + r1) >> d1; ws[col + 56] = (tmp10 - tmp3 + r1) >> d1;
    ws[col + 8] = (tmp11 + tmp2 + r1) >> d1; ws[col + 48] = (tmp11 - tmp2 + r1) >> d1;
    ws[col + 16] = (tmp12 + tmp1 + r1) >> d1; ws[col + 40] = (tmp12 - tmp1 + r1) >> d1;
    ws[col + 24] = (tmp13 + tmp0 + r1) >> d1; ws[col + 32] = (tmp13 - tmp0 + r1) >> d1;
  }
  for (let row = 0; row < 8; row++) {
    const w = row * 8, o = (y0 + row) * pw + x0;
    if (ws[w + 1] === 0 && ws[w + 2] === 0 && ws[w + 3] === 0 && ws[w + 4] === 0 && ws[w + 5] === 0 && ws[w + 6] === 0 && ws[w + 7] === 0) {
      const v = R[((ws[w] + r3) >> d3) & MASK];
      for (let k = 0; k < 8; k++) out[o + k] = v;
      continue;
    }
    let z2 = ws[w + 2], z3 = ws[w + 6];
    let z1 = Math.imul(z2 + z3, 4433);
    let tmp2 = (z1 + Math.imul(z3, -15137)) | 0, tmp3 = (z1 + Math.imul(z2, 6270)) | 0;
    let tmp0 = (ws[w] + ws[w + 4]) << CB, tmp1 = (ws[w] - ws[w + 4]) << CB;
    const tmp10 = (tmp0 + tmp3) | 0, tmp13 = (tmp0 - tmp3) | 0, tmp11 = (tmp1 + tmp2) | 0, tmp12 = (tmp1 - tmp2) | 0;
    tmp0 = ws[w + 7]; tmp1 = ws[w + 5]; tmp2 = ws[w + 3]; tmp3 = ws[w + 1];
    z1 = (tmp0 + tmp3) | 0; z2 = (tmp1 + tmp2) | 0; z3 = (tmp0 + tmp2) | 0; let z4 = (tmp1 + tmp3) | 0;
    const z5 = Math.imul(z3 + z4, 9633);
    tmp0 = Math.imul(tmp0, 2446); tmp1 = Math.imul(tmp1, 16819); tmp2 = Math.imul(tmp2, 25172); tmp3 = Math.imul(tmp3, 12299);
    z1 = Math.imul(z1, -7373); z2 = Math.imul(z2, -20995); z3 = Math.imul(z3, -16069); z4 = Math.imul(z4, -3196);
    z3 = (z3 + z5) | 0; z4 = (z4 + z5) | 0;
    tmp0 = (tmp0 + z1 + z3) | 0; tmp1 = (tmp1 + z2 + z4) | 0; tmp2 = (tmp2 + z2 + z3) | 0; tmp3 = (tmp3 + z1 + z4) | 0;
    out[o] = R[((tmp10 + tmp3 + r2) >> d2) & MASK]; out[o + 7] = R[((tmp10 - tmp3 + r2) >> d2) & MASK];
    out[o + 1] = R[((tmp11 + tmp2 + r2) >> d2) & MASK]; out[o + 6] = R[((tmp11 - tmp2 + r2) >> d2) & MASK];
    out[o + 2] = R[((tmp12 + tmp1 + r2) >> d2) & MASK]; out[o + 5] = R[((tmp12 - tmp1 + r2) >> d2) & MASK];
    out[o + 3] = R[((tmp13 + tmp0 + r2) >> d2) & MASK]; out[o + 4] = R[((tmp13 - tmp0 + r2) >> d2) & MASK];
  }
}

// ---- 間引きを戻し、色を変える (jdsample.c・jdcolor.c) ----
function output(f: { prec: number; W: number; H: number; comps: Comp[]; maxH: number; maxV: number; lossless: boolean }, jfif: boolean, adobe: number, warnings: string[]): JpegImage {
  const { W, H, comps, prec } = f, nc = comps.length;
  const MAX = (1 << prec) - 1, C = (MAX + 1) >> 1;
  let space: 'gray' | 'ycc' | 'rgb' | 'cmyk' | 'ycck';
  if (nc === 1) space = 'gray';
  else if (nc === 3) {
    if (jfif) space = 'ycc';
    else if (adobe >= 0) space = adobe === 0 ? 'rgb' : 'ycc';
    else {
      const [a, b, c] = comps.map(x => x.id);
      if (a === 1 && b === 2 && c === 3) space = f.lossless ? 'rgb' : 'ycc';
      else if (a === 82 && b === 71 && c === 66) space = 'rgb';
      else space = f.lossless ? 'rgb' : 'ycc';
    }
  } else space = adobe >= 0 ? (adobe === 0 ? 'cmyk' : 'ycck') : 'cmyk';
  if (f.lossless) space = nc === 1 ? 'gray' : nc === 3 ? 'rgb' : 'cmyk';   // 可逆は色を変えない
  const out = prec > 8 ? new Uint16Array(W * H * nc) : new Uint8Array(W * H * nc);
  const fancy = !f.lossless;
  const rows = comps.map(c => new Int32Array(Math.max(c.pw, c.dw) * (f.maxH / c.h) + 2));
  // YCbCr の表
  let Crr: Int32Array | null = null, Cbb: Int32Array | null = null, Crg: Int32Array | null = null, Cbg: Int32Array | null = null;
  if (space === 'ycc' || space === 'ycck') {
    Crr = new Int32Array(MAX + 1); Cbb = new Int32Array(MAX + 1); Crg = new Int32Array(MAX + 1); Cbg = new Int32Array(MAX + 1);
    for (let i = 0; i <= MAX; i++) {
      const x = i - C;
      Crr[i] = Math.floor((FIX(1.402) * x + 32768) / 65536);
      Cbb[i] = Math.floor((FIX(1.772) * x + 32768) / 65536);
      Crg[i] = -FIX(0.71414) * x;
      Cbg[i] = -FIX(0.34414) * x + 32768;
    }
  }
  // 範囲の表 (sample_range_limit): 添字 v + 2(MAX+1) → 0〜MAX に切った値。YCbCr・YCCK の計算は ±2(MAX+1) に収まる
  const lim = prec > 8 ? new Uint16Array(5 * (MAX + 1)) : new Uint8Array(5 * (MAX + 1));
  for (let i = 0; i < lim.length; i++) { const v = i - 2 * (MAX + 1); lim[i] = v < 0 ? 0 : v > MAX ? MAX : v; }
  for (let y = 0; y < H; y++) {
    for (let ci = 0; ci < nc; ci++) upRow(comps[ci], f.maxH / comps[ci].h, f.maxV / comps[ci].v, y, rows[ci], fancy);
    let o = y * W * nc;
    if (space === 'gray') { const r0 = rows[0]; for (let x = 0; x < W; x++) out[o++] = r0[x]; }
    else if (space === 'rgb' || space === 'cmyk') { for (let x = 0; x < W; x++) for (let ci = 0; ci < nc; ci++) out[o++] = rows[ci][x]; }
    else {
      const r0 = rows[0], r1 = rows[1], r2 = rows[2], r3 = rows[3], cr_r = Crr!, cb_b = Cbb!, cr_g = Crg!, cb_g = Cbg!, L = lim, Z = 2 * (MAX + 1);
      if (space === 'ycc') for (let x = 0; x < W; x++) {
        const yy = r0[x] + Z, cb = r1[x], cr = r2[x];
        out[o++] = L[yy + cr_r[cr]]; out[o++] = L[yy + ((cb_g[cb] + cr_g[cr]) >> 16)]; out[o++] = L[yy + cb_b[cb]];
      } else for (let x = 0; x < W; x++) {
        const yy = r0[x], cb = r1[x], cr = r2[x];
        out[o++] = L[Z + MAX - (yy + cr_r[cr])]; out[o++] = L[Z + MAX - (yy + ((cb_g[cb] + cr_g[cr]) >> 16))]; out[o++] = L[Z + MAX - (yy + cb_b[cb])]; out[o++] = r3[x];
      }
    }
  }
  return { width: W, height: H, components: nc, precision: prec, maxval: MAX, data: out, colorSpace: space === 'gray' ? 'gray' : nc === 4 ? 'cmyk' : 'rgb', warnings };
}

/** 成分 c の出力の y 行目を、横 W 以上に広げて row に入れる */
function upRow(c: Comp, hx: number, vy: number, y: number, row: Int32Array, fancy: boolean) {
  const pl = c.plane, pw = c.pw, dw = c.dw;
  if (hx === 1 && vy === 1) { const o = y * pw; for (let x = 0; x < dw; x++) row[x] = pl[o + x]; return; }
  if (hx === 2 && vy === 1 && fancy && dw > 2) {
    const o = y * pw;
    let v = pl[o];
    row[0] = v; row[1] = (v * 3 + pl[o + 1] + 2) >> 2;
    for (let x = 1; x < dw - 1; x++) { v = pl[o + x]; row[2 * x] = (v * 3 + pl[o + x - 1] + 1) >> 2; row[2 * x + 1] = (v * 3 + pl[o + x + 1] + 2) >> 2; }
    v = pl[o + dw - 1];
    row[2 * dw - 2] = (v * 3 + pl[o + dw - 2] + 1) >> 2; row[2 * dw - 1] = v;
    return;
  }
  if (hx === 1 && vy === 2 && fancy) {
    const r = y >> 1, below = y & 1, other = below ? Math.min(r + 1, c.dh - 1) : Math.max(r - 1, 0), bias = below ? 2 : 1;
    const o0 = r * pw, o1 = other * pw;
    for (let x = 0; x < dw; x++) row[x] = (pl[o0 + x] * 3 + pl[o1 + x] + bias) >> 2;
    return;
  }
  if (hx === 2 && vy === 2 && fancy && dw > 2) {
    const r = y >> 1, other = (y & 1) ? Math.min(r + 1, c.dh - 1) : Math.max(r - 1, 0);
    const o0 = r * pw, o1 = other * pw;
    let thiss = pl[o0] * 3 + pl[o1], next = pl[o0 + 1] * 3 + pl[o1 + 1];
    row[0] = (thiss * 4 + 8) >> 4; row[1] = (thiss * 3 + next + 7) >> 4;
    let last = thiss; thiss = next;
    for (let x = 1; x < dw - 1; x++) {
      next = pl[o0 + x + 1] * 3 + pl[o1 + x + 1];
      row[2 * x] = (thiss * 3 + last + 8) >> 4; row[2 * x + 1] = (thiss * 3 + next + 7) >> 4;
      last = thiss; thiss = next;
    }
    row[2 * dw - 2] = (thiss * 3 + last + 8) >> 4; row[2 * dw - 1] = (thiss * 4 + 7) >> 4;
    return;
  }
  // 箱 (int_upsample・h2v1_upsample・h2v2_upsample)
  const o = Math.floor(y / vy) * pw;
  for (let x = 0, n = dw * hx; x < n; x++) row[x] = pl[o + Math.floor(x / hx)];
}
