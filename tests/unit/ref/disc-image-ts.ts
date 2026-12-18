// 【凍結 0.9381】(0.9752 で目次を読む所を全部 Rust に移したときも、これと比べる)0.9380 までの src/common/disc-image.ts (TypeScript の目次の読み)。rust/kernels の disc.rs を使うものと同じ結果かを wasm-kernels-9381-disc が比べる
// =================================================================================================
// 【追加 0.4843】CD・DVD・BD のイメージ (.iso・.udf) の目次と中身。作者の依頼 (2026-12-15、CD・DVD・BD のイメージファイルを開く)。
// 電子納品の媒体の形式 (電子納品運用ガイドライン): CD-R は ISO 9660 (レベル 1) → Joliet、DVD-R は UDF (UDF Bridge = UDF と ISO 9660 の両方)、
// BD-R は UDF 2.6 (UDF だけ。メタデータパーティションを使う)。
//   ・ISO 9660 (ECMA-119): 基本の名前 (8.3)・Joliet (UCS-2 の長い名前)・Rock Ridge (RRIP 1.12: NM・CE・CL・RE・SL・ZF)・複数の範囲に分けたファイル
//   ・UDF (ECMA-167 と OSTA UDF 1.02〜2.60): 種類 1 のパーティション・スペアリング (CD-RW・DVD-RW)・仮想 (VAT。追記で書いた CD-R・DVD-R)・
//     メタデータパーティション (UDF 2.5 以降。BD-R)、File Entry と Extended File Entry、short_ad・long_ad・埋め込み・割り付けの続き (AED)、間接の ICB
//   ・UDF と ISO 9660 の両方があるもの (UDF Bridge) は UDF を読む (読めなければ ISO 9660)。
// 中身は書庫のその範囲そのもの (圧縮が無い) なので、展開も写しもせず Blob.slice で渡す (イメージを丸ごと読まない。大きさの上限が要らない)。
// libarchive の iso9660 の読み取りを使わないのは、イメージを丸ごと WebAssembly のメモリーに読む形になる (DVD・BD の 4〜50 GB は入らない) のと、
// libarchive には UDF の読み取りが無い (3.8.11 の時点) ため。仕様書 (ECMA-119・ECMA-167・OSTA UDF 2.60) を読んで独自に書いた。画面に触らない。
// =================================================================================================
import { FormatError, UserError } from '../../../src/common/errors';
import { ignored } from '../../../src/common/ignore';
import { DISC_DIR_BYTES, DISC_READ_CHUNK, DISC_READ_CHUNKS, DISC_SUSP_BYTES } from '../../../src/common/limits';

/** 目次の 1 件。name は名前が Unicode で書かれたもの (Joliet・UDF)、raw は文字コードの分からないバイト列 (ISO 9660 の基本の名前・Rock Ridge。区切りは /) */
export interface DiscItem {
  name?: string; raw?: Uint8Array;
  dir: boolean;
  size: number;
  mtime?: number;
  /** 中身の範囲 (イメージの先頭からのバイト位置と長さ)。zero は記録されていない所 (0 で埋める) */
  extents?: { off: number; len: number; zero?: boolean }[];
  /** 中身が ICB に埋め込まれている小さなファイル */
  inline?: Uint8Array;
  bad?: string;
}
export interface DiscList { kind: 'udf' | 'joliet' | 'rockridge' | 'iso9660'; items: DiscItem[]; omitted: number; broken: number }

const SECTOR = 2048;
const MAX_DEPTH = 64;

export type Reader = (off: number, len: number) => Promise<Uint8Array>;
// リトルエンディアンの 2・4・8 バイトの数と、n バイトの ASCII の文字
const le16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const le32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const le64 = (b: Uint8Array, o: number) => le32(b, o) + le32(b, o + 4) * 0x100000000;
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

/** 【追加 0.4941】小さな読み (ICB・フォルダの目次・Rock Ridge の続き) を 64 KB の塊でまとめて読み、最近の塊 (DISC_READ_CHUNKS 個) を覚える読み手。
 *  0.4843 は 1 回ずつ blob.slice().arrayBuffer() で読んだので、UDF のイメージでファイルごとの File Entry (2 KB) を 1 つずつ読み、
 *  Chrome では 1 回 0.5 ms ほどかかって 2 万件のイメージの目次に 10 秒かかった (速さのレビュー 8 巡目 1 回目の R1)。書き手は ICB を
 *  並べて書くので、塊で読めば読む回数が数十分の一になる。返すのは塊の一部の見え (写さない)。呼ぶ側は書き換えない */
export function discReader(blob: Blob, size = DISC_READ_CHUNK, keep = DISC_READ_CHUNKS): Reader {   // 【追加 0.4941】size・keep は塊の大きさと数 (archive の写しは 1 MB を 4 つ)
  const chunks = new Map<number, Promise<Uint8Array>>();
  const chunkOf = (c: number): Promise<Uint8Array> => {
    let p = chunks.get(c);
    if (p) { chunks.delete(c); chunks.set(c, p); return p; }   // 最近使った順に並べ直す
    const at = c * size;
    p = blob.slice(at, Math.min(blob.size, at + size)).arrayBuffer().then(b => new Uint8Array(b));
    p.catch(() => chunks.delete(c));
    chunks.set(c, p);
    if (chunks.size > keep) chunks.delete(chunks.keys().next().value as number);
    return p;
  };
  return async (off, len) => {
    if (off < 0 || len < 0 || off + len > blob.size) throw new FormatError('イメージの範囲の外を指しています (壊れているか、途中で切れています)。');
    const c = Math.floor(off / size);
    if (len <= size && Math.floor((off + len - 1) / size) === c) {
      const at = off - c * size;
      return (await chunkOf(c)).subarray(at, at + len);
    }
    return new Uint8Array(await blob.slice(off, off + len).arrayBuffer());
  };
}

/** 見出しから、ISO 9660 か UDF のイメージかを見る (先頭 64 KB 以降の区画 16〜) */
export function isDiscImageHead(h: Uint8Array): boolean {
  for (let s = 16; s < 32 && (s + 1) * SECTOR <= h.length; s++) {
    const id = ascii(h, s * SECTOR + 1, 5);
    if (id === 'CD001' || id === 'BEA01' || id === 'NSR02' || id === 'NSR03') return true;
  }
  return false;
}

/** イメージの目次を読む。limit は件数の上限 (超えた分は omitted に数える) */
export async function discList(blob: Blob, limit: number): Promise<DiscList> {
  const read = discReader(blob);
  if (blob.size < 17 * SECTOR) throw new FormatError('CD・DVD・BD のイメージとして短すぎます。');
  // 区画 16 からの見出し (ISO 9660 のボリューム記述子と、UDF のボリューム認識列)
  const head = await read(16 * SECTOR, Math.min(32 * SECTOR, blob.size - 16 * SECTOR));
  let pvd: Uint8Array | null = null, joliet: Uint8Array | null = null, nsr = false;
  for (let i = 0; (i + 1) * SECTOR <= head.length; i++) {
    const d = head.subarray(i * SECTOR, (i + 1) * SECTOR), id = ascii(d, 1, 5);
    if (id === 'CD001') {
      if (d[0] === 1 && !pvd) pvd = d;
      // Joliet: 補助ボリューム記述子 (種類 2) のエスケープ列が %/@・%/C・%/E (UCS-2 のレベル 1〜3)
      else if (d[0] === 2 && d[88] === 0x25 && d[89] === 0x2F && (d[90] === 0x40 || d[90] === 0x43 || d[90] === 0x45) && !joliet) joliet = d;
    } else if (id === 'NSR02' || id === 'NSR03') nsr = true;
    else if (id !== 'BEA01' && id !== 'TEA01' && id !== 'BOOT2' && id !== 'CDW02') { if (pvd || nsr) break; }
  }
  if (!pvd && !nsr) throw new FormatError('CD・DVD・BD のイメージ (ISO 9660・UDF) ではありません。');
  let udfErr: unknown = null;
  if (nsr) {
    try { return await udfList(read, blob.size, limit); }
    catch (e) { udfErr = e; if (!pvd) throw e; }
  }
  if (!pvd) throw new FormatError('UDF の見出し (アンカー) が見つかりません (壊れているか、途中で切れています)。');
  const r = await isoList(read, pvd, joliet, limit);
  if (udfErr) console.warn('UDF として読めなかったので ISO 9660 として読みました:', udfErr);
  return r;
}

// ---- ISO 9660 ------------------------------------------------------------------------------------------
/** ディレクトリレコードの日時 (7 バイト。1900 年からの年・月・日・時・分・秒・GMT からの 15 分単位の差) */
function isoDate(b: Uint8Array, o: number): number | undefined {
  const y = 1900 + b[o], mo = b[o + 1], d = b[o + 2];
  if (!mo || mo > 12 || !d || d > 31 || b[o] === 0) return undefined;
  const tz = (b[o + 6] << 24) >> 24;
  const ms = Date.UTC(y, mo - 1, d, b[o + 3], b[o + 4], b[o + 5]) - tz * 15 * 60000;
  return Number.isFinite(ms) ? ms : undefined;
}
// 【変更 0.4961】読み手は 1 つを使い回す (名前ごとに作っていた。2 万件で 30 ms ほど。速さのレビュー 8 巡目 2 回目の R2)
let utf16be: TextDecoder | null = null, latin1: TextDecoder | null = null;
const ucs2 = (b: Uint8Array) => (utf16be ??= new TextDecoder('utf-16be')).decode(b.subarray(0, b.length & ~1));
const stripVersion = (s: string) => s.replace(/;\d*$/, '').replace(/\.$/, '');
/** 基本の名前 (バイト列) から版 (;1) と末尾の . を外す */
function stripVersionBytes(b: Uint8Array): Uint8Array {
  let n = b.length;
  const semi = b.lastIndexOf(0x3B);
  if (semi >= 0 && b.subarray(semi + 1).every(c => c >= 0x30 && c <= 0x39)) n = semi;
  if (n > 0 && b[n - 1] === 0x2E) n--;
  return b.slice(0, n);
}

interface IsoRec { lba: number; size: number; flags: number; name: Uint8Array; su: Uint8Array; date?: number; dataOff: number }
// ISO 9660 のディレクトリの区画から、ファイルとフォルダのレコードを読む
function isoRecords(dir: Uint8Array, suSkip: number): IsoRec[] {
  const out: IsoRec[] = [];
  let p = 0;
  while (p < dir.length) {
    const len = dir[p];
    if (!len) { p = (Math.floor(p / SECTOR) + 1) * SECTOR; continue; }   // 区画の残りは 0 (レコードは区画をまたがない)
    if (len < 34 || p + len > dir.length) break;
    const nlen = dir[p + 32];
    if (33 + nlen > len) break;
    const lba = le32(dir, p + 2), ext = dir[p + 1];
    const suAt = p + 33 + nlen + (nlen % 2 ? 0 : 1);
    out.push({ lba, size: le32(dir, p + 10), flags: dir[p + 25], name: dir.subarray(p + 33, p + 33 + nlen), su: dir.subarray(Math.min(suAt + suSkip, p + len), p + len), date: isoDate(dir, p + 18), dataOff: (lba + ext) * SECTOR });
    p += len;
  }
  return out;
}

interface RrInfo { name: Uint8Array | null; relocated: boolean; child: number | null; link: boolean; zisofs: boolean; mtime?: number }
/** Rock Ridge (SUSP) の項目を読む。CE (続き) は read で読みに行く (回数に上限) */
async function rrInfo(su: Uint8Array, read: Reader): Promise<RrInfo> {
  const r: RrInfo = { name: null, relocated: false, child: null, link: false, zisofs: false };
  const parts: Uint8Array[] = [];
  let area: Uint8Array | null = su, hops = 0;
  while (area && hops++ < 16) {
    let next: Uint8Array | null = null, p = 0;
    while (p + 4 <= area.length) {
      const sig = ascii(area, p, 2), len = area[p + 2];
      if (len < 4 || p + len > area.length) break;
      if (sig === 'NM' && len >= 5) { const fl = area[p + 4]; if (!(fl & 6)) parts.push(area.slice(p + 5, p + len)); }
      else if (sig === 'CE' && len >= 28) {
        const blk = le32(area, p + 4), off = le32(area, p + 12), n = le32(area, p + 20);
        if (n > 0 && n <= DISC_SUSP_BYTES) next = await read(blk * SECTOR + off, n).catch(e => { ignored('続きが範囲の外なら、そこまでの名前を使う', e); return null; });
      }
      else if (sig === 'RE') r.relocated = true;
      else if (sig === 'CL' && len >= 12) r.child = le32(area, p + 4);
      else if (sig === 'SL') r.link = true;
      else if (sig === 'ZF') r.zisofs = true;
      else if (sig === 'ST') break;
      p += len;
    }
    area = next;
  }
  if (parts.length) {
    const n = parts.reduce((a, b) => a + b.length, 0), u = new Uint8Array(n);
    let at = 0;
    for (const x of parts) { u.set(x, at); at += x.length; }
    r.name = u;
  }
  return r;
}

// ISO 9660 の中身の一覧を作る (Joliet があれば長い名前を、Rock Ridge の名前も使う)
async function isoList(read: Reader, pvd: Uint8Array, joliet: Uint8Array | null, limit: number): Promise<DiscList> {
  // 根のレコード (34 バイト) は長さの欄に依らず読む (長さが 34 でない書き手がある)
  const rootOf = (vd: Uint8Array): IsoRec | undefined => {
    const lba = le32(vd, 158);
    return lba ? { lba, size: le32(vd, 166), flags: vd[181], name: vd.subarray(189, 190), su: new Uint8Array(0), dataOff: (lba + vd[157]) * SECTOR } : undefined;
  };
  // Rock Ridge があるか: 基本の根の「.」のシステム使用域が SP で始まる
  const root = rootOf(pvd);
  if (!root) throw new FormatError('ISO 9660 の根のフォルダが読めません。');
  const rootDir = await read(root.dataOff, Math.min(root.size, SECTOR));
  const dot = isoRecords(rootDir, 0)[0];
  const rr = !!dot && dot.su.length >= 7 && dot.su[0] === 0x53 && dot.su[1] === 0x50 && dot.su[4] === 0xBE && dot.su[5] === 0xEF;
  const suSkip = rr ? dot.su[6] : 0;
  // 名前の読み方の順: Rock Ridge (大文字小文字・長い名前・UTF-8 か地域の文字コード) → Joliet (UCS-2) → 基本 (8.3)
  const mode: DiscList['kind'] = rr ? 'rockridge' : joliet ? 'joliet' : 'iso9660';
  const start = mode === 'joliet' ? rootOf(joliet as Uint8Array) : root;
  if (!start) throw new FormatError('ISO 9660 の根のフォルダが読めません。');
  const out: DiscList = { kind: mode, items: [], omitted: 0, broken: 0 };
  const seen = new Set<number>();
  const enc = new TextEncoder();
  // ISO 9660 のフォルダ (位置 lba・大きさ size) の記録を読み、ファイルを out に足して下のフォルダへ進む。
  // 同じ位置を 2 度読まない・深すぎる所は壊れとして数える
  const walk = async (lba: number, size: number, dataOff: number, prefix: Uint8Array | string, depth: number): Promise<void> => {
    if (seen.has(lba) || depth > MAX_DEPTH) { out.broken++; return; }
    seen.add(lba);
    let dir: Uint8Array;
    try { dir = await read(dataOff, Math.min(size, DISC_DIR_BYTES)); } catch (e) { ignored('読めないフォルダは壊れた数に数えて飛ばす', e); out.broken++; return; }
    const recs = isoRecords(dir, rr ? suSkip : 0);
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i];
      if (rec.name.length === 1 && rec.name[0] <= 1) continue;   // 「.」「..」
      if (rec.flags & 4) continue;                                 // 関連付けファイル (Mac の資源など)
      let raw: Uint8Array | null = null, name: string | null = null, info: RrInfo | null = null;
      if (mode === 'rockridge') {
        info = await rrInfo(rec.su, read);
        if (info.relocated) continue;   // 深い階層から移されたフォルダ (CL の所で出す)
        raw = info.name;
      }
      if (!raw) {
        if (mode === 'joliet') name = stripVersion(ucs2(rec.name));
        else raw = stripVersionBytes(rec.name);
      }
      const childLba = info && info.child !== null ? info.child : null;
      const isDir = !!(rec.flags & 2) || childLba !== null;
      // パス (Unicode のものは文字列で、そうでないものはバイト列で、/ でつなぐ)
      let path: string | Uint8Array;
      if (typeof prefix === 'string' && name !== null) path = (prefix ? prefix + '/' : '') + name;
      else {
        const pre = typeof prefix === 'string' ? enc.encode(prefix) : prefix;
        const me = raw || enc.encode(name || '');
        const u = new Uint8Array(pre.length + (pre.length ? 1 : 0) + me.length);
        u.set(pre); if (pre.length) u[pre.length] = 0x2F; u.set(me, pre.length + (pre.length ? 1 : 0));
        path = u;
      }
      if (out.items.length >= limit) {
        out.omitted++;
        // 【修正 0.4981】複数の範囲に分けたファイルの続きのレコードは、別のファイルに数えない (S2)
        while (!isDir && recs[i].flags & 0x80 && i + 1 < recs.length) i++;
        continue;
      }
      const item: DiscItem = typeof path === 'string' ? { name: path, dir: isDir, size: 0, mtime: rec.date } : { raw: path, dir: isDir, size: 0, mtime: rec.date };
      if (isDir) {
        out.items.push(item);
        if (childLba !== null) {
          // CL: 移されたフォルダの場所。大きさはその「.」のレコードから
          try {
            const first = isoRecords(await read(childLba * SECTOR, SECTOR), suSkip)[0];
            if (first) await walk(childLba, first.size, childLba * SECTOR, path, depth + 1);
          } catch (e) { ignored('読めない移したフォルダは壊れた数に数えて飛ばす', e); out.broken++; }
        } else await walk(rec.lba, rec.size, rec.dataOff, path, depth + 1);
        continue;
      }
      // 複数の範囲に分けたファイル (フラグ 0x80 のレコードが続く。4 GB を超えるファイル)
      const extents = [{ off: rec.dataOff, len: rec.size }];
      let size = rec.size, j = i, f = rec.flags;
      while (f & 0x80 && j + 1 < recs.length) { j++; const nx = recs[j]; extents.push({ off: nx.dataOff, len: nx.size }); size += nx.size; f = nx.flags; }
      i = j;
      item.size = size;
      if (info && info.link) item.bad = 'リンク';
      else if (info && info.zisofs) item.bad = '圧縮 (zisofs) は未対応';
      else item.extents = extents.filter(e => e.len > 0);
      out.items.push(item);
    }
  };
  await walk(start.lba, start.size, start.dataOff, '', 0);
  return out;
}

// ---- UDF ----------------------------------------------------------------------------------------------
/** 記述子の札 (16 バイト) の検査: 識別子・札の検査和 */
function tagOk(b: Uint8Array, o = 0): number | null {
  if (b.length < o + 16) return null;
  let s = 0;
  for (let i = 0; i < 16; i++) if (i !== 4) s += b[o + i];
  if ((s & 0xff) !== b[o + 4]) return null;
  return le16(b, o);
}
/** UDF の時刻 (12 バイト) */
function udfTime(b: Uint8Array, o: number): number | undefined {
  const tt = le16(b, o), y = le16(b, o + 2), mo = b[o + 4], d = b[o + 5];
  if (!y || !mo || mo > 12 || !d || d > 31) return undefined;
  let tz = tt & 0xfff;
  if (tz & 0x800) tz -= 0x1000;
  if (tz === -2047 || (tt >> 12) !== 1) tz = 0;
  const ms = Date.UTC(y, mo - 1, d, b[o + 6], b[o + 7], b[o + 8], b[o + 9] * 10) - tz * 60000;
  return Number.isFinite(ms) ? ms : undefined;
}
/** OSTA 圧縮 Unicode (先頭の 1 バイトが 8 = 1 バイトずつ、16 = UCS-2 の大きい方から) */
function ostaName(b: Uint8Array): string {
  if (!b.length) return '';
  const c = b[0], s = b.subarray(1);
  if (c === 16 || c === 255) return ucs2(s);
  return (latin1 ??= new TextDecoder('latin1')).decode(s);
}

interface Part { start: number; len: number }
interface Ad { part: number; lbn: number; len: number; type: number }
interface Icb { fileType: number; size: number; mtime?: number; ads: Ad[]; inline: Uint8Array | null; partRef: number }

interface Udf {
  bs: number;
  /** 論理ブロック (パーティションの参照番号・ブロック番号) から、イメージの区画番号 (ブロック単位) へ */
  block(part: number, lbn: number): number;
  /** そのパーティションが連続しているか (種類 1 でスペアリングの付け替えが無い) */
  linear(part: number): boolean;
  readBlock(part: number, lbn: number, n?: number): Promise<Uint8Array>;
}

// UDF の中身の一覧を作る (アンカーからパーティションとファイルの木をたどる)
async function udfList(read: Reader, size: number, limit: number): Promise<DiscList> {
  // アンカー (AVDP、札 2) は区画 256 か、最後の区画、最後から 256 区画前。ブロックの大きさは 2048 (光ディスク) を先に、512・4096 も見る
  let avdp: Uint8Array | null = null, bs = SECTOR;
  for (const b of [2048, 4096, 512]) {
    const n = Math.floor(size / b);
    for (const s of [256, n - 1, n - 257, 512]) {
      if (s < 0 || (s + 1) * b > size) continue;
      const d = await read(s * b, b);
      if (tagOk(d) === 2 && le32(d, 12) === s) { avdp = d; bs = b; break; }
    }
    if (avdp) break;
  }
  if (!avdp) throw new FormatError('UDF の見出し (アンカー) が見つかりません。');
  const parts = new Map<number, Part>();
  let lvd: Uint8Array | null = null;
  // ボリューム記述子の列 (主、だめなら予備)
  const readVds = async (len: number, loc: number) => {
    let hops = 0;
    while (len > 0 && hops++ < 8) {
      const n = Math.min(Math.floor(len / bs), 4096);
      const area = await read(loc * bs, n * bs);
      let next: [number, number] | null = null;
      for (let i = 0; i < n; i++) {
        const d = area.subarray(i * bs, (i + 1) * bs), t = tagOk(d);
        if (t === 5) parts.set(le16(d, 22), { start: le32(d, 188), len: le32(d, 192) });
        else if (t === 6) lvd = d.slice();
        else if (t === 3) { next = [le32(d, 20), le32(d, 24)]; break; }
        else if (t === 8 || t === null) break;
      }
      if (!next) break;
      [len, loc] = next;
    }
  };
  try { await readVds(le32(avdp, 16), le32(avdp, 20)); } catch (e) { ignored('主の記述子の列が読めなければ予備で読む', e); }
  if (!lvd || !parts.size) { parts.clear(); lvd = null; await readVds(le32(avdp, 24), le32(avdp, 28)); }
  if (!lvd || !parts.size) throw new FormatError('UDF のボリューム記述子が読めません。');
  const L = lvd as Uint8Array;
  const lbs = le32(L, 212);
  if (lbs && lbs !== bs) throw new FormatError('UDF の論理ブロックの大きさ (' + lbs + ') が区画の大きさと違うイメージは未対応です。');
  // パーティションの対応表
  type Map_ = { kind: 'phys'; p: Part; spare: Map<number, number> | null; packet: number } | { kind: 'virt'; base: number; vat: Uint32Array | null } | { kind: 'meta'; base: number; ext: { off: number; lbn: number; len: number }[] };
  const maps: Map_[] = [];
  const nMaps = le32(L, 268), mtl = le32(L, 264);
  const physByNum = new Map<number, number>();
  const pending: { idx: number; kind: string; d: Uint8Array }[] = [];
  for (let p = 440, i = 0; i < nMaps && p + 2 <= 440 + mtl && p + 2 <= L.length; i++) {
    const type = L[p], len = L[p + 1];
    if (len < 6 || p + len > L.length) break;
    if (type === 1) {
      const pn = le16(L, p + 4), pt = parts.get(pn);
      if (!pt) throw new FormatError('UDF のパーティション ' + pn + ' の記述子がありません。');
      physByNum.set(pn, maps.length);
      maps.push({ kind: 'phys', p: pt, spare: null, packet: 0 });
    } else if (type === 2) {
      const id = ascii(L, p + 5, 23).replace(/\0+$/, '');
      pending.push({ idx: maps.length, kind: id, d: L.slice(p, p + len) });
      maps.push({ kind: 'phys', p: { start: 0, len: 0 }, spare: null, packet: 0 });   // 後で置き換える
    } else throw new FormatError('UDF のパーティションの対応表の種類 ' + type + ' は未対応です。');
    p += len;
  }
  const block = (part: number, lbn: number): number => {
    const m = maps[part];
    if (!m) throw new FormatError('UDF のパーティションの参照番号 ' + part + ' がありません。');
    if (m.kind === 'phys') {
      if (m.spare && m.packet) {
        const pk = lbn - (lbn % m.packet), to = m.spare.get(pk);
        if (to !== undefined) return to + (lbn - pk);
      }
      return m.p.start + lbn;
    }
    if (m.kind === 'virt') {
      if (!m.vat || lbn >= m.vat.length || m.vat[lbn] === 0xFFFFFFFF) throw new FormatError('UDF の仮想パーティションのブロック ' + lbn + ' が VAT にありません。');
      return block(m.base, m.vat[lbn]);
    }
    // メタデータパーティション: メタデータファイルの中の lbn 番目のブロック
    const off = lbn * bs;
    for (const e of m.ext) if (off >= e.off && off < e.off + e.len) return block(m.base, e.lbn + (off - e.off) / bs);
    throw new FormatError('UDF のメタデータパーティションのブロック ' + lbn + ' がメタデータファイルの外です。');
  };
  const readBlock = async (part: number, lbn: number, n = 1) => {
    const m = maps[part];
    if (n === 1 || (m && m.kind === 'phys' && !m.spare)) return read(block(part, lbn) * bs, n * bs);
    const u = new Uint8Array(n * bs);
    for (let i = 0; i < n; i++) u.set(await read(block(part, lbn + i) * bs, bs), i * bs);
    return u;
  };
  const u: Udf = { bs, block, readBlock, linear: part => { const m = maps[part]; return !!m && m.kind === 'phys' && !m.spare; } };
  // 種類 2 の対応表 (スペアリング・仮想・メタデータ)
  for (const pm of pending) {
    const pn = le16(pm.d, 38), base = physByNum.get(pn) ?? (() => {
      const pt = parts.get(pn);
      if (!pt) throw new FormatError('UDF のパーティション ' + pn + ' の記述子がありません。');
      maps.push({ kind: 'phys', p: pt, spare: null, packet: 0 });
      physByNum.set(pn, maps.length - 1);
      return maps.length - 1;
    })();
    if (pm.kind === '*UDF Sparable Partition') {
      const pt = parts.get(pn) as Part, packet = le16(pm.d, 40), nt = pm.d[42], tsize = le32(pm.d, 44);
      const spare = new Map<number, number>();
      for (let t = 0; t < nt && t < 4; t++) {
        try {
          const loc = le32(pm.d, 48 + t * 4), tb = await read(loc * bs, Math.max(bs, Math.ceil(tsize / bs) * bs));
          if (tagOk(tb) !== 0 || ascii(tb, 17, 18) !== '*UDF Sparing Table') continue;   // 【0.9753 の直しを写した】0.9752 までは頭の * が無く、合うことが無かった
          const n = le16(tb, 48);
          for (let k = 0; k < n && 56 + k * 8 + 8 <= tb.length; k++) {
            const orig = le32(tb, 56 + k * 8), to = le32(tb, 60 + k * 8);
            if (orig < 0xFFFFFFF0) spare.set(orig, to);
          }
          break;
        } catch (e) { ignored('スペアリングの表が読めなければ次の写しを見る', e); }
      }
      maps[pm.idx] = { kind: 'phys', p: pt, spare: spare.size ? spare : null, packet };
    } else if (pm.kind === '*UDF Virtual Partition') {
      maps[pm.idx] = { kind: 'virt', base, vat: await findVat(u, read, size, base) };
    } else if (pm.kind === '*UDF Metadata Partition') {
      const tryFile = async (lbn: number) => {
        const icb = await readIcb(u, base, lbn);
        let off = 0;
        const ext: { off: number; lbn: number; len: number }[] = [];
        for (const a of icb.ads) { if (a.type === 0) ext.push({ off, lbn: a.lbn, len: a.len }); off += a.len; }
        if (!ext.length) throw new FormatError('UDF のメタデータファイルが空です。');
        return ext;
      };
      let ext: { off: number; lbn: number; len: number }[];
      try { ext = await tryFile(le32(pm.d, 40)); } catch (e) { ignored('メタデータファイルが読めなければ写し (mirror) を読む', e); ext = await tryFile(le32(pm.d, 44)); }   // だめなら写し (mirror)
      maps[pm.idx] = { kind: 'meta', base, ext };
    } else throw new FormatError('UDF のパーティションの種類「' + pm.kind + '」は未対応です。');
  }
  // ファイル集合記述子 (FSD) → 根のフォルダ
  const fsdPart = le16(L, 248 + 8), fsdLbn = le32(L, 248 + 4);
  const fsd = await readBlock(fsdPart, fsdLbn);
  if (tagOk(fsd) !== 256) throw new FormatError('UDF のファイル集合記述子が読めません。');
  const out: DiscList = { kind: 'udf', items: [], omitted: 0, broken: 0 };
  const seen = new Set<string>();
  // UDF のフォルダ (パーティション part・論理ブロック lbn) の File Entry と目次を読み、ファイルを out に足して下のフォルダへ進む
  const walk = async (part: number, lbn: number, prefix: string, depth: number): Promise<void> => {
    const key = part + ':' + lbn;
    if (seen.has(key) || depth > MAX_DEPTH) { out.broken++; return; }
    seen.add(key);
    let icb: Icb, data: Uint8Array;
    try {
      icb = await readIcb(u, part, lbn);
      data = await icbData(u, icb, Math.min(icb.size, DISC_DIR_BYTES), read);
    } catch (e) { console.warn('UDF のフォルダが読めません:', prefix || '(根)', e); out.broken++; return; }
    let p = 0;
    while (p + 38 <= data.length) {
      if (tagOk(data, p) !== 257) { out.broken++; break; }
      const ch = data[p + 18], lfi = data[p + 19], liu = le16(data, p + 36);
      const cpart = le16(data, p + 20 + 8), clbn = le32(data, p + 20 + 4);
      const nameB = data.subarray(p + 38 + liu, p + 38 + liu + lfi);
      p += (38 + liu + lfi + 3) & ~3;
      if (ch & 0x0C) continue;   // 消したもの (4)・親 (8)
      const name = ostaName(nameB).replaceAll('/', '_');
      if (!name) continue;
      const path = prefix ? prefix + '/' + name : name;
      if (out.items.length >= limit) { out.omitted++; continue; }
      let c: Icb;
      try { c = await readIcb(u, cpart, clbn); } catch (e) { console.warn('UDF のファイルの記述子が読めません:', path, e); out.broken++; continue; }
      if (c.fileType === 4) {
        out.items.push({ name: path, dir: true, size: 0, mtime: c.mtime });
        await walk(cpart, clbn, path, depth + 1);
        continue;
      }
      const item: DiscItem = { name: path, dir: false, size: c.size, mtime: c.mtime };
      if (c.fileType === 12) item.bad = 'リンク';
      else if (c.fileType !== 5 && c.fileType !== 0) item.bad = '未対応の種類 ' + c.fileType;
      else if (c.inline) item.inline = c.inline.slice(0, c.size);
      else {
        try {
          item.extents = fileExtents(u, c);
          // 【追加 0.4981】記録されていない (0 で埋める) 所がイメージより大きいものは壊れている (File Entry の大きさが壊れたもの。S1)
          const zero = item.extents.reduce((a, x) => a + (x.zero ? x.len : 0), 0);
          if (zero > size) { item.bad = '大きさが壊れている'; item.extents = undefined; }
        } catch (e) { item.bad = '範囲が読めない'; console.warn('UDF のファイルの範囲が読めません:', path, e); }
      }
      out.items.push(item);
    }
  };
  await walk(le16(fsd, 400 + 8), le32(fsd, 400 + 4), '', 0);
  return out;
}

/** File Entry (261)・Extended File Entry (266) を読む。間接 (259) は先へたどる */
async function readIcb(u: Udf, part: number, lbn: number): Promise<Icb> {
  for (let hop = 0; hop < 8; hop++) {
    const b = await u.readBlock(part, lbn), t = tagOk(b);
    if (t === 259) { part = le16(b, 36 + 8); lbn = le32(b, 36 + 4); continue; }
    if (t !== 261 && t !== 266) throw new FormatError('UDF のファイルの記述子 (札 ' + t + ') ではありません。');
    const ext = t === 266;
    const fileType = b[16 + 11], flags = le16(b, 16 + 18), adType = flags & 7;
    const lea = le32(b, ext ? 208 : 168), lad = le32(b, ext ? 212 : 172), at = (ext ? 216 : 176) + lea;
    if (at + lad > b.length) throw new FormatError('UDF のファイルの記述子が壊れています。');
    const size = le64(b, 56), mtime = udfTime(b, ext ? 92 : 84);
    const area = b.subarray(at, at + lad);
    if (adType === 3) return { fileType, size, mtime, ads: [], inline: area.slice(), partRef: part };
    return { fileType, size, mtime, ads: await allocs(u, area, adType, part), inline: null, partRef: part };
  }
  throw new FormatError('UDF の間接の記述子が続きすぎます。');
}
/** 割り付け記述子 (short_ad 8 バイト・long_ad 16 バイト) を読む。種類 3 は続き (AED、札 258) */
async function allocs(u: Udf, area: Uint8Array, adType: number, part: number): Promise<Ad[]> {
  const out: Ad[] = [];
  let hops = 0;
  for (;;) {
    const sz = adType === 0 ? 8 : adType === 1 ? 16 : 0;
    if (!sz) throw new FormatError('UDF の割り付け記述子の種類 ' + adType + ' は未対応です。');
    let next: Ad | null = null;
    for (let p = 0; p + sz <= area.length; p += sz) {
      const raw = le32(area, p), len = raw & 0x3FFFFFFF, type = raw >>> 30;
      if (!len) break;
      const a: Ad = adType === 0 ? { part, lbn: le32(area, p + 4), len, type } : { part: le16(area, p + 8), lbn: le32(area, p + 4), len, type };
      if (type === 3) { next = a; break; }
      out.push(a);
    }
    if (!next || hops++ > 1024) break;
    const b = await u.readBlock(next.part, next.lbn);
    if (tagOk(b) !== 258) break;
    area = b.subarray(24, 24 + Math.min(le32(b, 20), b.length - 24));
  }
  return out;
}
/** ファイルの中身のイメージ上の範囲 (連続したブロックはまとめる) */
function fileExtents(u: Udf, c: Icb): { off: number; len: number; zero?: boolean }[] {
  const out: { off: number; len: number; zero?: boolean }[] = [];
  let left = c.size;
  const push = (off: number, len: number, zero?: boolean) => {
    const last = out[out.length - 1];
    if (last && !zero && !last.zero && last.off + last.len === off) last.len += len;
    else if (last && zero && last.zero) last.len += len;
    else out.push(zero ? { off: 0, len, zero: true } : { off, len });
  };
  for (const a of c.ads) {
    if (left <= 0) break;
    const len = Math.min(a.len, left);
    left -= len;
    if (a.type !== 0) { push(0, len, true); continue; }   // 割り付けたが記録していない所は 0
    if (u.linear(a.part)) { push(u.block(a.part, a.lbn) * u.bs, len); continue; }
    for (let k = 0; k * u.bs < len; k++) push(u.block(a.part, a.lbn + k) * u.bs, Math.min(u.bs, len - k * u.bs));
  }
  if (left > 0) push(0, left, true);
  return out;
}
/** ICB の中身 (フォルダの目次・VAT) を読む */
async function icbData(u: Udf, c: Icb, max: number, read: Reader): Promise<Uint8Array> {
  if (c.inline) return c.inline.subarray(0, Math.min(c.size, max));
  const parts: Uint8Array[] = [];
  let n = 0;
  for (const e of fileExtents(u, { ...c, size: Math.min(c.size, max) })) {
    parts.push(e.zero ? new Uint8Array(e.len) : await read(e.off, e.len));
    n += e.len;
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
/** 仮想パーティションの VAT を探す (追記で書いたディスク。最後に書いたブロックの近くにある File Entry) */
async function findVat(u: Udf, read: Reader, size: number, base: number): Promise<Uint32Array> {
  const n = Math.floor(size / u.bs);
  for (let s = n - 1; s >= Math.max(0, n - 300); s--) {
    const b = await read(s * u.bs, u.bs), t = tagOk(b);
    if (t !== 261 && t !== 266) continue;
    const startLbn = s - u.block(base, 0);   // 物理パーティションの中の番号
    if (startLbn < 0) continue;
    let icb: Icb;
    try { icb = await readIcb(u, base, startLbn); } catch (e) { ignored('VAT でない記述子は飛ばして前を探す', e); continue; }
    const data = await icbData(u, icb, DISC_DIR_BYTES, read);
    if (icb.fileType === 248) {   // UDF 2.00 以降: 頭の長さ (2 バイト) の後に 4 バイトずつ
      const hl = le16(data, 0);
      if (hl < 24 || hl > data.length) continue;
      return new Uint32Array(data.slice(hl, hl + ((data.length - hl) & ~3)).buffer);
    }
    // UDF 1.50: 4 バイトずつの後に 「*UDF Virtual Alloc Tbl」(36 バイト)
    if (data.length >= 36 && ascii(data, data.length - 36 + 1, 22) === '*UDF Virtual Alloc Tbl') {
      const n4 = (data.length - 36) >> 2;
      return new Uint32Array(data.slice(0, n4 * 4).buffer);
    }
  }
  throw new UserError('追記で書いたディスク (UDF の仮想パーティション) の VAT が見つかりません。ディスクを閉じて (ファイナライズして) から取ったイメージで開いてください。');
}
