// 【追加 0.959】試験用の LZH 書庫を作る道具 (tests/unit/archive-0959.test.ts)。
// -lh5-・-lh6-・-lh7- の圧縮は、LHA の決まり (一致の長さ 3〜256、距離の符号、3 種類のハフマン符号表) どおりの小さな符号器。
// 一致は貪欲に探すだけで、LHA の実物ほどは縮まないが、展開側が読む形は同じ。ヘッダーはレベル 0・1・2。

const CRC16 = (b) => { let c = 0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xa001 : 0); } return c; };
export const crc16 = CRC16;

class Bits {
  constructor() { this.out = []; this.cur = 0; this.n = 0; }
  put(v, n) { for (let i = n - 1; i >= 0; i--) { this.cur = (this.cur << 1) | ((v >>> i) & 1); if (++this.n === 8) { this.out.push(this.cur); this.cur = 0; this.n = 0; } } }
  done() { if (this.n) this.out.push(this.cur << (8 - this.n)); return Uint8Array.from(this.out); }
}

// 頻度から符号の長さ (limit ビットまで)。使う記号が 2 つ以上のとき
function lengths(freq, limit) {
  let f = freq.slice();
  for (;;) {
    const nodes = [];
    f.forEach((w, s) => { if (w) nodes.push({ w, s }); });
    const len = new Array(f.length).fill(0);
    const heap = nodes.map(x => ({ w: x.w, leaves: [x.s] }));
    while (heap.length > 1) {
      heap.sort((a, b) => a.w - b.w);
      const a = heap.shift(), b = heap.shift();
      for (const s of a.leaves.concat(b.leaves)) len[s]++;
      heap.push({ w: a.w + b.w, leaves: a.leaves.concat(b.leaves) });
    }
    if (Math.max(...len) <= limit) return len;
    f = f.map(w => (w ? (w >> 1) + 1 : 0));
  }
}
function codes(len) {
  const code = new Array(len.length).fill(0);
  let c = 0;
  for (let n = 1; n <= 16; n++) { len.forEach((m, s) => { if (m === n) code[s] = c++; }); c <<= 1; }
  return code;
}
// 符号の長さの表 (PT) を書く。special の後に 0 の並びの数 (2 ビット)
function writePt(bw, len, bits, special) {
  let n = len.length;
  while (n > 0 && !len[n - 1]) n--;
  bw.put(n, bits);
  let i = 0;
  while (i < n) {
    const l = len[i++];
    if (l < 7) bw.put(l, 3); else { bw.put(7, 3); for (let k = 7; k < l; k++) bw.put(1, 1); bw.put(0, 1); }
    if (i === special) { let z = 0; while (z < 3 && i + z < n && !len[i + z]) z++; bw.put(z, 2); i += z; }
  }
}
function huff(freq, limit) {
  const used = freq.filter(x => x).length;
  if (used === 1) return { single: freq.findIndex(x => x) };
  const len = lengths(freq, limit);
  return { len, code: codes(len) };
}

/** data を -lh5- (np 14・pbit 4・辞書 8 KB)、-lh6- (16・5・32 KB)、-lh7- (17・5・64 KB) で圧縮する。【追加 0.1110】-lh4- (13・4・4 KB) も */
export function lhEncode(data, method = 5) {
  const np = method === 4 ? 13 : method === 5 ? 14 : method === 6 ? 16 : 17, pbit = method <= 5 ? 4 : 5, dict = method === 4 ? 4096 : method === 5 ? 8192 : method === 6 ? 32768 : 65536;
  const toks = [];
  const head = new Map();
  for (let i = 0; i < data.length;) {
    let best = 0, bd = 0;
    if (i + 3 <= data.length) {
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      const list = head.get(key) || [];
      for (let k = list.length - 1; k >= 0 && list.length - k < 64; k--) {
        const j = list[k];
        if (i - j > dict - 1) break;
        let l = 0;
        while (l < 256 && i + l < data.length && data[j + l] === data[i + l]) l++;
        if (l > best) { best = l; bd = i - j; }
      }
    }
    const add = (x) => { if (x + 3 <= data.length) { const key = (data[x] << 16) | (data[x + 1] << 8) | data[x + 2]; if (!head.has(key)) head.set(key, []); head.get(key).push(x); } };
    if (best >= 3) { toks.push({ len: best, dist: bd }); for (let k = 0; k < best; k++) add(i + k); i += best; }
    else { toks.push({ lit: data[i] }); add(i); i++; }
  }
  const bw = new Bits();
  for (let b = 0; b < toks.length; b += 16000) {
    const blk = toks.slice(b, b + 16000);
    const cf = new Array(510).fill(0), pf = new Array(np).fill(0);
    const pOf = (d) => (d === 0 ? 0 : 32 - Math.clz32(d));
    for (const t of blk) { if (t.lit !== undefined) cf[t.lit]++; else { cf[t.len + 253]++; pf[pOf(t.dist - 1)]++; } }
    bw.put(blk.length, 16);
    const ch = huff(cf, 16);
    // c の長さを PT の記号の並びにする
    let ptSyms = [];
    if (ch.single === undefined) {
      let n = 510; while (n > 0 && !ch.len[n - 1]) n--;
      for (let i = 0; i < n;) {
        if (ch.len[i]) { ptSyms.push({ s: ch.len[i] + 2 }); i++; continue; }
        let r = 0; while (i + r < n && !ch.len[i + r]) r++;
        i += r;
        while (r > 0) {
          if (r >= 20) { const k = Math.min(r, 531); ptSyms.push({ s: 2, x: k - 20, xb: 9 }); r -= k; }
          else if (r >= 3) { const k = Math.min(r, 18); ptSyms.push({ s: 1, x: k - 3, xb: 4 }); r -= k; }
          else { ptSyms.push({ s: 0 }); r--; }
        }
      }
      ch.n = n;
    }
    const tf = new Array(19).fill(0);
    for (const p of ptSyms) tf[p.s]++;
    if (ch.single !== undefined || !ptSyms.length) { bw.put(0, 5); bw.put(0, 5); }
    const th = ptSyms.length ? huff(tf, 16) : null;
    if (th) { if (th.single !== undefined) { bw.put(0, 5); bw.put(th.single, 5); } else writePt(bw, th.len, 5, 3); }
    if (ch.single !== undefined) { bw.put(0, 9); bw.put(ch.single, 9); }
    else {
      bw.put(ch.n, 9);
      for (const p of ptSyms) { if (th.single === undefined) bw.put(th.code[p.s], th.len[p.s]); if (p.xb) bw.put(p.x, p.xb); }
    }
    const used = pf.filter(x => x).length;
    const ph = used >= 2 ? huff(pf, 16) : null;
    if (!ph) { bw.put(0, pbit); bw.put(used ? pf.findIndex(x => x) : 0, pbit); } else writePt(bw, ph.len, pbit, -1);
    for (const t of blk) {
      if (t.lit !== undefined) { if (ch.single === undefined) bw.put(ch.code[t.lit], ch.len[t.lit]); continue; }
      const c = t.len + 253;
      if (ch.single === undefined) bw.put(ch.code[c], ch.len[c]);
      const d = t.dist - 1, p = pOf(d);
      if (ph) bw.put(ph.code[p], ph.len[p]);
      if (p > 1) bw.put(d - (1 << (p - 1)), p - 1);
    }
  }
  return bw.done();
}

// 【追加 0.1110】-lh1- の符号器 (LHarc 1.x。奥村晴彦氏の LZHUF の組み方)。辞書 4 KB (最初は空白)、一致の長さ 3〜60、
// 文字と長さは適応型のハフマン符号、距離の上の 6 ビットは決まった表の符号。展開側 (src/common/archive/lh5 の lh1Decode) とは別に書いた。
// far を true にすると、最初の空白の辞書を指す一致も作る (展開の前の辞書が空白であることを試す)
export function lh1Encode(data, far = false) {
  const N = 314, T = N * 2 - 1, R = T - 1, MAXF = 0x8000, RING = 4096;
  const freq = new Array(T + 1).fill(0), son = new Array(T).fill(0), prnt = new Array(T + N).fill(0);
  for (let i = 0; i < N; i++) { freq[i] = 1; son[i] = i + T; prnt[i + T] = i; }
  for (let i = 0, j = N; j <= R; i += 2, j++) { freq[j] = freq[i] + freq[i + 1]; son[j] = i; prnt[i] = prnt[i + 1] = j; }
  freq[T] = 0xffffffff; prnt[R] = 0;
  const reconst = () => {
    let j = 0;
    for (let i = 0; i < T; i++) if (son[i] >= T) { freq[j] = (freq[i] + 1) >>> 1; son[j] = son[i]; j++; }
    for (let i = 0, k = N; k < T; i += 2, k++) {
      const f = freq[i] + freq[i + 1];
      let at = k - 1; while (f < freq[at]) at--; at++;
      freq.splice(at, 0, f); freq.splice(k + 1, 1);
      son.splice(at, 0, i); son.splice(k + 1, 1);
    }
    for (let i = 0; i < T; i++) { const x = son[i]; if (x >= T) prnt[x] = i; else prnt[x] = prnt[x + 1] = i; }
  };
  const update = (c) => {
    if (freq[R] === MAXF) reconst();
    let n = prnt[c + T];
    do {
      const k = ++freq[n];
      let l = n + 1;
      if (k > freq[l]) {
        while (k > freq[++l]); l--;
        freq[n] = freq[l]; freq[l] = k;
        const i = son[n]; prnt[i] = l; if (i < T) prnt[i + 1] = l;
        const j = son[l]; son[l] = i; prnt[j] = n; if (j < T) prnt[j + 1] = n;
        son[n] = j; n = l;
      }
      n = prnt[n];
    } while (n !== 0);
  };
  const bw = new Bits();
  // 記号 c の符号: 葉の置き場 (prnt[c + T]) から根までの道 (兄弟の組の 2 番目なら 1) を、根の側から出す
  const putSym = (c) => {
    const path = [];
    for (let x = prnt[c + T]; x !== R;) { const p = prnt[x]; path.push(x - son[p]); x = p; }
    for (let i = path.length - 1; i >= 0; i--) bw.put(path[i], 1);
    update(c);
  };
  // 距離の上の 6 ビットの符号 (長さ 3〜8 の符号を順に振る)
  const counts = [1, 3, 8, 12, 24, 16], pcode = [], plen = [];
  { let code = 0; counts.forEach((n, i) => { const bits = i + 3; for (let j = 0; j < n; j++) { pcode.push(code >>> (8 - bits)); plen.push(bits); code += 1 << (8 - bits); } }); }
  const ring = new Uint8Array(RING).fill(0x20);
  let r = 0;
  const push = (b) => { ring[r] = b; r = (r + 1) & (RING - 1); };
  for (let i = 0; i < data.length;) {
    // 辞書 (直前 4096 バイト。最初は空白) から貪欲に一致を探す
    let best = 0, bestOff = 0;
    const lim = far ? RING - 2 : Math.min(i, 1024);
    for (let off = 0; off < lim; off++) {
      // k バイト目の元: 一致の中で書いたばかりの所 (k > off) は、この一致の前の方の中身
      const src = (k) => (k <= off ? ring[(r - off - 1 + k) & (RING - 1)] : data[i + k - off - 1]);
      let l = 0;
      while (l < 60 && i + l < data.length && src(l) === data[i + l]) l++;
      if (l > best) { best = l; bestOff = off; if (l === 60) break; }
    }
    if (best >= 3) {
      putSym(256 + best - 3);
      bw.put(pcode[bestOff >>> 6], plen[bestOff >>> 6]); bw.put(bestOff & 63, 6);
      for (let k = 0; k < best; k++) push(data[i + k]);
      i += best;
    } else { putSym(data[i]); push(data[i]); i++; }
  }
  return bw.done();
}

const le16 = (v) => [v & 255, (v >>> 8) & 255];
const le32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const ascii = (s) => Array.from(s, c => c.charCodeAt(0));

/** 1 件の LZH の中身 (level 0〜3)。name・dir はバイト列 (Shift_JIS も渡せる)。method は 'lh0'・'lh1'・'lh4'・'lh5'・'lh6'・'lh7'・'lhd'、ほか (lh3 など) は中身をそのまま入れる */
export function lzhEntry({ name, dir = null, data = new Uint8Array(0), method = 'lh5', level = 1, crc = null, dos = 0x5a2a6000 }) {
  const m = '-' + method + '-';
  const body = method === 'lh4' ? lhEncode(data, 4) : method === 'lh1' ? lh1Encode(data) : method === 'lh5' ? lhEncode(data, 5) : method === 'lh6' ? lhEncode(data, 6) : method === 'lh7' ? lhEncode(data, 7) : method === 'lhd' ? new Uint8Array(0) : data;
  const c = crc === null ? CRC16(data) : crc;
  const size = method === 'lhd' ? 0 : data.length;
  if (level === 0) {
    const nm = dir ? [...dir, 0x5c, ...name] : [...name];
    const h = [0, 0, ...ascii(m), ...le32(body.length), ...le32(size), ...le32(dos), 0x20, 0, nm.length, ...nm, ...le16(c)];
    h[0] = h.length - 2;
    h[1] = h.slice(2).reduce((s, x) => (s + x) & 255, 0);
    return Uint8Array.from([...h, ...body]);
  }
  if (level === 1) {
    const ext = dir ? [0x02, ...dir.map(x => (x === 0x2f ? 0xff : x)), 0, 0] : [];
    // 拡張ヘッダーの大きさ = 種類 1 + 中身 + 次の大きさ 2
    const h = [0, 0, ...ascii(m), ...le32(body.length + ext.length), ...le32(size), ...le32(dos), 0x20, 1, name.length, ...name, ...le16(c), 0x4d, ...le16(ext.length)];
    h[0] = h.length - 2;
    h[1] = h.slice(2).reduce((s, x) => (s + x) & 255, 0);
    return Uint8Array.from([...h, ...ext, ...body]);
  }
  // レベル 2 (【追加 0.1427】レベル 3 は大きさの欄が 4 バイト。lhasa の decode_level3_header の並び)
  const exts = [];
  const pushExt = (type, b) => exts.push([type, ...b]);
  pushExt(0x01, name);
  if (dir) pushExt(0x02, dir.map(x => (x === 0x2f ? 0xff : x)));
  if (level === 3) {
    const sizes3 = exts.map(e => e.length + 4);
    const ext3 = [];
    exts.forEach((e, i) => ext3.push(...e, ...le32(i + 1 < sizes3.length ? sizes3[i + 1] : 0)));
    const base3 = [...le16(4), ...ascii(m), ...le32(body.length), ...le32(size), ...le32(1700000000), 0x20, 3, ...le16(c), 0x55, ...le32(0), ...le32(sizes3[0] || 0)];
    const total3 = base3.length + ext3.length;
    base3.splice(24, 4, ...le32(total3));
    return Uint8Array.from([...base3, ...ext3, ...body]);
  }
  // 各拡張: [種類][中身][次の大きさ]。最初の大きさは基本の頭の最後
  const sizes = exts.map(e => e.length + 2);
  const extBytes = [];
  exts.forEach((e, i) => extBytes.push(...e, ...le16(i + 1 < sizes.length ? sizes[i + 1] : 0)));
  const base = [0, 0, ...ascii(m), ...le32(body.length), ...le32(size), ...le32(1700000000), 0x20, 2, ...le16(c), 0x4d, ...le16(sizes[0] || 0)];
  let total = base.length + extBytes.length;
  const pad = (total & 255) === 0 ? [0] : [];
  total += pad.length;
  base[0] = total & 255; base[1] = total >>> 8;
  return Uint8Array.from([...base, ...extBytes, ...pad, ...body]);
}
/** 中身の並びを LZH 書庫にする (最後に 0 の 1 バイト) */
export function buildLzh(entries) {
  const parts = entries.map(lzhEntry);
  const n = parts.reduce((s, p) => s + p.length, 0) + 1;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** 試験用の tar (ustar)。entries: { name, data?, type?: '0'|'5'|'L'|'2', long?: true } */
export function buildTar(entries) {
  const blocks = [];
  const header = (name, size, type, mtime = 1700000000) => {
    const h = new Uint8Array(512);
    const nb = Buffer.from(name, 'utf8');
    h.set(nb.subarray(0, 100), 0);
    const oct = (v, len) => Buffer.from(v.toString(8).padStart(len - 1, '0') + '\0', 'ascii');
    h.set(oct(0o644, 8), 100); h.set(oct(0, 8), 108); h.set(oct(0, 8), 116);
    h.set(oct(size, 12), 124); h.set(oct(mtime, 12), 136);
    h.fill(32, 148, 156);
    h[156] = type.charCodeAt(0);
    h.set(Buffer.from('ustar\0' + '00', 'ascii'), 257);
    let sum = 0; for (const x of h) sum += x;
    h.set(Buffer.from(sum.toString(8).padStart(6, '0') + '\0 ', 'ascii'), 148);
    return h;
  };
  const pad = (d) => { const n = Math.ceil(d.length / 512) * 512; const b = new Uint8Array(n); b.set(d); return b; };
  for (const e of entries) {
    const data = e.data || new Uint8Array(0);
    if (e.long) { const nb = Buffer.from(e.name + '\0', 'utf8'); blocks.push(header('././@LongLink', nb.length, 'L'), pad(nb)); }
    blocks.push(header(e.long ? e.name.slice(0, 99) : e.name, (e.type || '0') === '0' ? data.length : 0, e.type || '0'));
    if ((e.type || '0') === '0') blocks.push(pad(data));
  }
  blocks.push(new Uint8Array(1024));
  return Buffer.concat(blocks.map(b => Buffer.from(b)));
}
