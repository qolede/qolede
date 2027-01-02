// 【追加 0.9963】0.9962 までの src/common/archive.ts をそのまま凍結した (rust/kernels の archive_toc.rs と突き合わせる試験 tests/unit/wasm-kernels-9963.test.ts が使う)。
// import の位置だけ直し、試験から呼べるよう tarEntries・listArchiveNow に export を付けた。直さない。
// =================================================================================================
// 【追加 0.959】ZIP 以外の書庫 (LZH・tar・gz・tar.gz) の目次と取り出し (画面に触らない部分)。
// 作者の依頼 (先送りしてきた実装候補_0956 の 1。電子納品_未対応ファイル形式の洗い出し_0952 の #13・#14・#20)。
//   ・LZH (.lzh・.lha): 平成 10 年代の成果品・添付に多い。ヘッダーのレベル 0・1・2・3 (【変更 0.1427】3 を足した)、方式は -lh0- (無圧縮)・-lh5-・-lh6-・-lh7-
//     (展開は一太郎の圧縮文書と同じ common/lh5 の lh5Decode)。【変更 0.1110】-lh4- (lh5 の辞書 4 KB 版) と -lh1- (LHarc 1.x、lh1Decode) も。
//     -lh2-・-lh3-・-lzs-・-lz5- などのごく古い方式は「取り出せない」と数える。
//     名前は Shift_JIS が多いので、UTF-8 として正しく読めなければ Shift_JIS で読む。中身ごとの CRC-16 を確かめる。
//   ・tar (.tar): ustar・GNU の長い名前 (L)・pax の path を読む。中身は書庫のファイルから切り出すだけ (丸ごとは読まない)。
//   ・gz (.gz): 中身 1 つ。名前は gzip の頭の元の名前 (無ければ .gz を外した名前)。展開はブラウザーの DecompressionStream。
//   ・tar.gz (.tgz・.tar.gz): gz を展開してから tar として読む。
//   ・ifcZIP (.ifczip) は中身が ZIP なので ZIP の部品 (common/archive/zip) で読む (archiveKind が 'zip' を返す)。
// 取り出した中身は ZIP と同じ形 (ZipFile。customPath は「base/中のパス」) にし、パスの掃除・深さ・重複・合計の上限の扱いも
// zip-delivery と同じにする。【変更 0.4842】RAR (.rar) は libarchive (BSD-2-Clause) の読み取りを WebAssembly にしたもの
//     (common/archive/rar) で読む (RAR の作者の unrar は使用許諾が GPL と両立しないので使わない)。0.4841 までは読まなかった。
//   ・【追加 0.1193】7z (.7z): rust/sevenz (sevenz-rust2) の WebAssembly で読む (common/sevenz)。書庫は丸ごと読み、中身はまとめて取り出す。
//     暗号化した中身は「取り出せない」と数える。
// 画面の部分は src/app/delivery/zip-in-folder.ts。ほかの分野を読まない。
// =================================================================================================
import { decodeShortText, sjisStrict, textDecoder, utf8LooksLikeSjisKana } from '../../../src/common/text/encoding';   // 【追加 0.2501】書庫の名前の文字コード (P7)
import { FormatError, UserError } from '../../../src/common/errors';
import { ignored } from '../../../src/common/ignore';
import { ARCHIVE_COPY_BYTES, ARCHIVE_COPY_CHUNK, ARCHIVE_COPY_TOTAL, ARCHIVE_HEAD_BYTES, ARCHIVE_READ_BYTES, ARCHIVE_YIELD_MS, LZH_L3_HEADER_BYTES, ZIP_DELIVERY_BYTES, ZIP_ENTRIES, ZIP_EXPAND_BYTES, ZIP_PATH_DEPTH } from '../../../src/common/limits';
import { ZipDelivery, cleanEntryPath, stripWrapper, zipRootName } from '../../../src/common/delivery/zip-delivery';
import type { ZipFile, ZipOpened } from '../../../src/common/delivery/zip-delivery';
import { crc16, lh1Decode, lh5Decode } from '../../../src/common/archive/lh5';
import { sevenzExtract, sevenzHeadOnly, sevenzList } from '../../../src/common/archive/sevenz';   // 【追加 0.1193】 【変更 0.5621】sevenzHeadOnly
import { inflate64 } from '../../../src/common/archive/inflate64';   // 【追加 0.1301】メンバーが 2 つ以上の gzip
import { crc32 } from '../../../src/common/archive/crc32';   // 【追加 0.1301】
import type { SevenzOut } from '../../../src/common/archive/sevenz';
import { rarExtract, rarList } from '../../../src/common/archive/rar';   // 【追加 0.4842】
import type { RarOut } from '../../../src/common/archive/rar';
import { discList, discReader } from '../../../src/common/archive/disc-image';   // 【追加 0.4843】 【変更 0.4941】discReader (小さな読みを塊でまとめる) を tar の目次にも
import { mbText } from '../../../src/common/size-text';   // 【追加 0.1991】
import { yieldToMain } from '../../../src/common/yield-main';   // 【追加 0.4961】

export type ArchiveKind = 'zip' | 'lzh' | 'tar' | 'gz' | 'tgz' | '7z' | 'rar' | 'iso';   // 【変更 0.1193】7z 【変更 0.4842】rar 【変更 0.4843】iso (CD・DVD・BD のイメージ)

/** 書庫の 1 件 (目次)。data は中身を取り出す関数 (呼ぶまで展開しない) */
interface ArchiveEntry {
  name: string;          // 書庫に書かれたパス (区切りは /)
  uSize: number;         // 展開した大きさ (分からなければ 0)
  encrypted: boolean;    // ZIP の目次と同じ形にするため (LZH・tar・gz は暗号化が無い)
  mtime?: number;        // 更新日時 (ミリ秒)
  dir?: boolean;
  bad?: string;          // 取り出せない理由 (未対応の方式など)
  data?: () => Promise<Uint8Array>;
  part?: () => Blob;     // 【追加 0.4841】中身が書庫のファイルの一続きの範囲 (無圧縮の tar) なら、その範囲。取り出しで読まず、写さずに File にする
  range?: [number, number];   // 【追加 0.4941】part が書庫の 1 つの範囲そのものなら、その [位置, 長さ] (小さなものはまとめて読んで写す。ARCHIVE_COPY_BYTES)
}
export type ArchiveList = ArchiveEntry[] & { omitted?: number; broken?: number };

/** 拡張子から書庫の種類を決める。書庫でないものは null (【変更 0.4842】RAR も開く 【変更 0.4843】CD・DVD・BD のイメージ .iso・.udf も) */
export function archiveKind(name: string): ArchiveKind | null {
  const n = name.toLowerCase();
  if (/\.(zip|ifczip)$/.test(n)) return 'zip';
  if (/\.(lzh|lha)$/.test(n)) return 'lzh';
  if (/\.7z$/.test(n)) return '7z';
  if (/\.rar$/.test(n)) return 'rar';   // 【追加 0.4842】
  if (/\.(iso|udf)$/.test(n)) return 'iso';   // 【追加 0.4843】CD・DVD・BD のイメージ (ISO 9660・Joliet・Rock Ridge・UDF)
  if (/\.(tgz|tar\.gz)$/.test(n)) return 'tgz';
  if (/\.tar$/.test(n)) return 'tar';
  if (/\.gz$/.test(n)) return 'gz';
  return null;
}

let sjis: TextDecoder | null = null;
/** 名前のバイト列を文字にする (1 つずつ)。UTF-8 か Shift_JIS (短い文字列の見方。common/text/encoding の decodeShortText) */
function nameText(b: Uint8Array): string {
  let ascii = true;
  for (let i = 0; i < b.length; i++) if (b[i] >= 0x80) { ascii = false; break; }
  if (ascii) return String.fromCharCode(...b);
  const t = decodeShortText(b);
  if (t !== null) return t;
  try { return (sjis || (sjis = new TextDecoder('shift_jis'))).decode(b); } catch (e) { ignored('Shift_JIS を読めない環境では 1 バイトずつ', e); return String.fromCharCode(...b); }
}
/**
 * 【追加 0.2501】書庫の中の名前の文字コードを、書庫ごとにまとめて決める (ZIP の 0.692・0.948 と同じ考え。P7)。0.2500 までの LZH・tar は
 * 名前 1 つずつ UTF-8 か見たので、半角カナだけの短い名前 (「ﾃｽ」) が UTF-8 の欧文字になり、同じ書庫の中で読み方が揃わないことがあった。
 * どれも UTF-8 として正しく、Shift_JIS の半角カナの見間違いらしくないなら UTF-8、どれも Shift_JIS として正しければ Shift_JIS、
 * どちらでもなければ 1 つずつ (nameText)
 */
function archiveNameMode(names: Uint8Array[]): (b: Uint8Array) => string {
  const legacy = names.filter(b => b.some(c => c >= 0x80));
  if (!legacy.length) return nameText;
  const u8s = legacy.map(b => { try { return textDecoder('utf-8', true).decode(b); } catch { return null; } });   // 【変更 0.5631】読み手は使い回す
  const sjs = legacy.map(sjisStrict);
  const allU = u8s.every(t => t !== null), allS = sjs.every(t => t !== null);
  if (allU && !(allS && u8s.every(t => utf8LooksLikeSjisKana(t as string)))) { const u8 = new TextDecoder('utf-8'); return b => u8.decode(b); }   // 【変更 0.4961】読み手は 1 つ
  if (allS) return b => (sjis || (sjis = new TextDecoder('shift_jis'))).decode(b);
  return nameText;
}

/** MS-DOS の日時 (LZH のレベル 0・1) を、その土地の時刻のミリ秒に */
function dosTime(v: number): number | undefined {
  const t = v & 0xffff, d = v >>> 16;
  const y = 1980 + (d >>> 9), mo = (d >>> 5) & 15, da = d & 31;
  if (!mo || mo > 12 || !da) return undefined;
  const ms = new Date(y, mo - 1, da, t >>> 11, (t >>> 5) & 63, (t & 31) * 2).getTime();
  return Number.isFinite(ms) ? ms : undefined;
}

async function readAll(blob: Blob, what: string): Promise<Uint8Array> {
  if (blob.size > ARCHIVE_READ_BYTES) throw new UserError(what + 'が大きすぎるため開けません (上限 ' + mbText(ARCHIVE_READ_BYTES) + ')。');
  return new Uint8Array(await blob.arrayBuffer());
}

// ---- LZH ----
// 方式 → lh5 の形の [距離の符号の記号の数, その数のビット数]、null は無圧縮、'lh1' は -lh1-。【変更 0.1110】-lh4- (辞書 4 KB、13・4)・-lh1- を足した
const LZH_METHODS: Record<string, [number, number] | null | 'lh1'> = { '-lh4-': [13, 4], '-lh5-': [14, 4], '-lh6-': [16, 5], '-lh7-': [17, 5], '-lh1-': 'lh1', '-lh0-': null, '-lz4-': null };
/** 【追加 0.5621】LZH の中身 1 つの頭を読む (lzhEntries から分けた)。a の p から頭が始まる。壊れていたら FormatError。
 *  data は中身の始まり (a の中の位置)、packed は詰めた中身の大きさ */
function lzhHead(a: Uint8Array, p: number) {
  const dv = new DataView(a.buffer, a.byteOffset, a.byteLength);
  const u16 = (i: number) => dv.getUint16(i, true), u32 = (i: number) => dv.getUint32(i, true);
  if (p + 22 > a.length) throw new FormatError('LZH の頭が途中で切れています。');
  const level = a[p + 20];
  const method = String.fromCharCode(a[p + 2], a[p + 3], a[p + 4], a[p + 5], a[p + 6]);
  if (!/^-l[hz][0-9a-z]-$/.test(method)) throw new FormatError('LZH の方式の欄');
  let packed = u32(p + 7);
  const size = u32(p + 11);
  let crc = -1, mtime: number | undefined, data = 0, hEnd = 0;
  let nameBytes: Uint8Array | null = null, dirBytes: Uint8Array | null = null;
  // 拡張ヘッダー (レベル 1・2): [種類 1][中身][次の大きさ 2]。大きさは種類と次の大きさを含む
  // 【変更 0.1427】レベル 3 は大きさの欄が 4 バイト (w = 4)。lhasa (ISC) の decode_extended_headers と同じ
  const exts = (at: number, first: number, limit: number, w = 2): number => {
  let total = 0, size = first;
  while (size) {
    if (size < w + 1 || at + size > limit) throw new FormatError('LZH の拡張ヘッダーが壊れています。');
    const type = a[at], body = a.subarray(at + 1, at + size - w);
    if (type === 0x01) nameBytes = body;
    else if (type === 0x02) dirBytes = body;
    total += size; at += size;
    size = w === 4 ? u32(at - 4) : u16(at - 2);
  }
  return total;
  };
  if (level === 0 || level === 1) {
    const hsize = a[p], nl = a[p + 21];
    if (p + 2 + hsize > a.length || 22 + nl + 2 > 2 + hsize) throw new FormatError('LZH の頭の長さ');
    let sum = 0;
    for (let i = p + 2; i < p + 2 + hsize; i++) sum = (sum + a[i]) & 255;
    if (sum !== a[p + 1]) throw new FormatError('LZH の頭の検査値');
    nameBytes = a.subarray(p + 22, p + 22 + nl);
    crc = u16(p + 22 + nl);
    mtime = dosTime(u32(p + 15));
    hEnd = p + 2 + hsize;
    if (level === 1) {
      const extTotal = exts(hEnd, u16(hEnd - 2), a.length);
      hEnd += extTotal;
      packed -= extTotal;   // レベル 1 の圧縮の大きさは拡張ヘッダーを含む
    }
    data = hEnd;
  } else if (level === 2) {
    const total = u16(p);
    if (total < 26 || p + total > a.length) throw new FormatError('LZH の頭の長さ');
    crc = u16(p + 21);
    const t = u32(p + 15);
    mtime = t ? t * 1000 : undefined;
    exts(p + 26, u16(p + 24), p + total);
    data = p + total;
  } else if (level === 3) {
    // 【追加 0.1427】レベル 3 (長さの欄が 32 ビット)。[語の大きさ 2 (=4)][方式 5][圧縮後 4][元 4][時刻 4][予備 1][レベル 1][CRC 2][OS 1]
    // [頭の全体の長さ 4][最初の拡張ヘッダーの大きさ 4]。0.1426 までは「頭のレベル 3」として断った (lhasa (ISC) の decode_level3_header を参考にした)
    if (u16(p) !== 4 || p + 32 > a.length) throw new FormatError('LZH の頭 (レベル 3) の語の大きさ');
    const total = u32(p + 24);
    if (total < 32 || total > LZH_L3_HEADER_BYTES || p + total > a.length) throw new FormatError('LZH の頭の長さ');
    crc = u16(p + 21);
    const t = u32(p + 15);
    mtime = t ? t * 1000 : undefined;
    exts(p + 32, u32(p + 28), p + total, 4);
    data = p + total;
  } else throw new FormatError('LZH の頭のレベル ' + level);
  return { method, packed, size, nameBytes: nameBytes as Uint8Array | null, dirBytes: dirBytes as Uint8Array | null, crc, mtime, data };
}
/** 【追加 0.5621】頭から目次の 1 件を作る (名前は書庫の頭を全部読んだ後に namers で付ける。lzhEntries から分けた) */
function lzhEntry(h: ReturnType<typeof lzhHead>, raws: (Uint8Array | null)[], namers: ((text: (b: Uint8Array) => string) => void)[]): ArchiveEntry {
  // 【変更 0.2501】名前は書庫の頭を全部読んでから、書庫ごとに決めた文字コードで読む (下の archiveNameMode。P7)
  // レベル 0・1 の名前は、区切りに \ や 0xFF が入ることがある
  const { nameBytes, dirBytes } = h;
  const nb = nameBytes ? (dirBytes ? nameBytes : new Uint8Array([...nameBytes].map(c => (c === 0xff ? 0x2f : c)))) : null;
  const db = dirBytes ? new Uint8Array([...dirBytes].map(c => (c === 0xff ? 0x2f : c))) : null;
  const isDir = h.method === '-lhd-';
  const e: ArchiveEntry = { name: '', uSize: h.size, encrypted: false, mtime: h.mtime, dir: isDir };
  raws.push(nb, db);
  namers.push(text => {
    const nm = nb ? text(nb) : '';
    const dr = db ? text(db) : '';
    const path = (dr ? dr.replace(/\/*$/, '/') : '') + nm;
    e.name = (path.replaceAll('\\', '/')) + (isDir && !/\/$/.test(path) ? '/' : '');
  });
  return e;
}
/** LZH の目次。a は書庫の全部 (LZH は中身ごとの頭が並ぶだけで、目次が無い) */
export function lzhEntries(a: Uint8Array): ArchiveList {
  const out: ArchiveList = [];
  const raws: (Uint8Array | null)[] = [], namers: ((text: (b: Uint8Array) => string) => void)[] = [];   // 【追加 0.2501】
  // 自己解凍の書庫 (先頭が MZ) は、最初の頭を探す
  let p = 0;
  const headAt = (i: number) => a[i + 2] === 0x2d && a[i + 3] === 0x6c && (a[i + 4] === 0x68 || a[i + 4] === 0x7a) && a[i + 6] === 0x2d && a[i + 20] <= 3;
  if (a.length > 22 && a[0] === 0x4d && a[1] === 0x5a && !headAt(0)) {
    p = -1;
    for (let i = 2; i + 22 < a.length && i < 0x100000; i++) if (headAt(i)) { p = i; break; }
    if (p < 0) throw new FormatError('LZH 書庫として読めませんでした (中身の頭が見つかりません)。');
  }
  let broken = 0;
  while (p < a.length && a[p] !== 0) {
    if (out.length >= ZIP_ENTRIES) { out.omitted = (out.omitted || 0) + 1; break; }
    let head: ReturnType<typeof lzhHead>;
    try { head = lzhHead(a, p); } catch (e) { ignored('壊れた頭から後ろは読まない (broken に数える)', e); broken++; break; }
    const { method, size, crc, data } = head;
    let { packed } = head;
    if (packed < 0 || data + packed > a.length) { broken++; break; }
    const body = a.subarray(data, data + packed);
    const m = LZH_METHODS[method];
    const e = lzhEntry(head, raws, namers);
    const isDir = !!e.dir;
    if (!isDir) {
      if (m === undefined) e.bad = '未対応の方式 ' + method;
      else e.data = async () => {
        if (size > ZIP_EXPAND_BYTES) throw Object.assign(new UserError('大きすぎます'), { tooLarge: true });
        const out = m === null ? body.slice(0, size) : m === 'lh1' ? lh1Decode(body, size) : lh5Decode(body, size, { np: m[0], pbit: m[1] });
        if (out.length !== size) throw new FormatError('LZH の中身の大きさが合いません。');
        if (crc >= 0 && crc16(out) !== crc) throw new FormatError('LZH の中身の CRC が合いません。');
        return out;
      };
    }
    out.push(e);
    p = data + packed;
  }
  const text = archiveNameMode(raws.filter((b): b is Uint8Array => !!b));
  for (const f of namers) f(text);
  if (broken) out.broken = broken;
  return out;
}

/** 【追加 0.5621】LZH の中身の名前だけを、書庫を丸ごと読まずに集める (縮小画像用)。頭を読んでは詰めた中身を飛ばす。
 *  中身は取り出せない (data なし)。0.5620 までは 16 MB (ARCHIVE_THUMB_BYTES) を超える LZH の縮小画像をアイコンにしていた (作者の依頼 2026-12-17) */
export async function lzhHeads(blob: Blob, stale?: () => boolean): Promise<ArchiveList> {
  const read = discReader(blob), total = blob.size;
  const out: ArchiveList = [];
  const raws: (Uint8Array | null)[] = [], namers: ((text: (b: Uint8Array) => string) => void)[] = [];
  let p = 0, broken = 0;
  // 自己解凍の書庫 (先頭が MZ) は、先頭 1 MB の中から最初の頭を探す (lzhEntries と同じ)
  const first = await read(0, Math.min(total, 0x100000 + 22));
  const headAt = (a: Uint8Array, i: number) => a[i + 2] === 0x2d && a[i + 3] === 0x6c && (a[i + 4] === 0x68 || a[i + 4] === 0x7a) && a[i + 6] === 0x2d && a[i + 20] <= 3;
  if (first.length > 22 && first[0] === 0x4d && first[1] === 0x5a && !headAt(first, 0)) {
    p = -1;
    for (let i = 2; i + 22 < first.length && i < 0x100000; i++) if (headAt(first, i)) { p = i; break; }
    if (p < 0) throw new FormatError('LZH 書庫として読めませんでした (中身の頭が見つかりません)。');
  }
  while (p < total) {
    if (stale?.()) break;
    if (out.length >= ZIP_ENTRIES) { out.omitted = (out.omitted || 0) + 1; break; }
    // 頭はたいてい数百バイト。読めなければ大きな窓 (レベル 2 は 64 KB、レベル 3 は LZH_L3_HEADER_BYTES まで) で読み直す
    let head: ReturnType<typeof lzhHead> | null = null, err: unknown = null;
    for (const w of [4096, 65536 + 4096, LZH_L3_HEADER_BYTES + 4096]) {
      const a = await read(p, Math.min(w, total - p));
      if (!a.length || a[0] === 0) { head = null; err = null; break; }
      try { head = lzhHead(a, 0); err = null; break; } catch (e) { err = e; if (a.length < w) break; }
    }
    if (err) { ignored('壊れた頭から後ろは読まない (broken に数える)', err); broken++; break; }
    if (!head) break;   // 書庫の終わり (0 のバイト)
    if (head.packed < 0 || p + head.data + head.packed > total) { broken++; break; }
    out.push(lzhEntry(head, raws, namers));
    p += head.data + head.packed;
  }
  const text = archiveNameMode(raws.filter((b): b is Uint8Array => !!b));
  for (const f of namers) f(text);
  if (broken) out.broken = broken;
  return out;
}

// ---- tar ----
const tarNum = (h: Uint8Array, at: number, len: number) => {
  if (h[at] & 0x80) {   // base-256 (8 GB を超える大きさ)
    let v = 0;
    for (let i = at + 1; i < at + len; i++) v = v * 256 + h[i];
    return v;
  }
  const s = String.fromCharCode(...h.subarray(at, at + len)).replace(/[\0 ]+$/g, '').trim();
  return s ? parseInt(s, 8) : 0;
};
// 見出しの at から len バイトのうち、0 の手前まで (C の文字列)
const cstr = (h: Uint8Array, at: number, len: number) => { const b = h.subarray(at, at + len); const z = b.indexOf(0); return z < 0 ? b : b.subarray(0, z); };
/** tar の目次。read(off, len) は書庫の off から len バイトを返す */
export async function tarEntries(total: number, read: (off: number, len: number) => Promise<Uint8Array>, sliceOf?: (off: number, len: number) => Blob): Promise<ArchiveList> {
  const out: ArchiveList = [];
  let p = 0, longName: Uint8Array | null = null, paxPath: string | null = null, broken = 0;
  const raws: Uint8Array[] = [], namers: ((text: (b: Uint8Array) => string) => void)[] = [];   // 【追加 0.2501】名前は書庫ごとに決めた文字コードで後で読む (P7)
  while (p + 512 <= total) {
    const h = await read(p, 512);
    if (h.every(c => c === 0)) break;   // 終わり (0 の区画)
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    if (sum !== tarNum(h, 148, 8)) { broken++; break; }
    const size = tarNum(h, 124, 12), type = String.fromCharCode(h[156] || 48);
    const data = p + 512;
    if (!Number.isFinite(size) || size < 0 || data + size > total) { broken++; break; }
    p = data + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = cstr(await read(data, Math.min(size, 65536)), 0, size); continue; }   // 【変更 0.2501】読むのは後で
    if (type === 'x') {
      const t = new TextDecoder().decode(await read(data, Math.min(size, 1048576)));
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(t);
      if (m) paxPath = m[1];
      continue;
    }
    if (type === 'g' || type === 'K') continue;
    if (out.length >= ZIP_ENTRIES) { out.omitted = (out.omitted || 0) + 1; continue; }
    // 【修正 0.964】名前の前半 (prefix) は POSIX の ustar ("ustar\0") だけ。古い GNU の形 ("ustar  ") では同じ所に時刻があり、
    // 増分の tar (-G) で「15304424421/src/…」のようなフォルダができた (0.963 のレビュー A-8)
    const prefixB = h[257] === 0x75 && h[262] === 0 && h[345] ? cstr(h, 345, 155).slice() : null;
    const nameB = cstr(h, 0, 100).slice(), longB = longName, pax = paxPath;
    paxPath = longName = null;
    if (!pax) { if (longB) raws.push(longB); else { raws.push(nameB); if (prefixB) raws.push(prefixB); } }
    const mt = tarNum(h, 136, 12);
    const e: ArchiveEntry = { name: '', uSize: size, encrypted: false, mtime: mt ? mt * 1000 : undefined, dir: type === '5' };
    namers.push(text => {
      // pax の path は UTF-8 (決まり)。ほかは書庫ごとに決めた文字コード
      let name = pax || (longB ? text(longB) : (prefixB ? text(prefixB) + '/' : '') + text(nameB));
      name = name.replaceAll('\\', '/');
      e.dir = type === '5' || /\/$/.test(name);
      e.name = e.dir && !/\/$/.test(name) ? name + '/' : name;
    });
    const lastB = longB || nameB;
    const isDir = type === '5' || (pax ? /[\\/]$/.test(pax) : lastB[lastB.length - 1] === 0x2F);   // 中身を読むかの見分け (名前の文字コードに依らない)
    if (!isDir) {
      if (type === '0' || type === '7' || h[156] === 0) { e.data = () => read(data, size); if (sliceOf) { e.part = () => sliceOf(data, size); e.range = [data, size]; } }
      else e.bad = type === '1' || type === '2' ? 'リンク' : '未対応の種類 ' + type;
    }
    out.push(e);
  }
  const text = archiveNameMode(raws);
  for (const f of namers) f(text);
  if (broken) out.broken = broken;
  return out;
}

// ---- gz ----
/** gzip の頭から元の名前を読む (無ければ null) */
export function gzName(h: Uint8Array): string | null {
  if (h.length < 10 || h[0] !== 0x1f || h[1] !== 0x8b) return null;
  const flg = h[3];
  let p = 10;
  if (flg & 4) { if (p + 2 > h.length) return null; p += 2 + (h[p] | (h[p + 1] << 8)); }
  if (!(flg & 8)) return null;
  const z = h.indexOf(0, p);
  if (z < 0) return null;
  const n = nameText(h.subarray(p, z)).replaceAll('\\', '/');
  return n.split('/').pop() || null;
}
/** gzip を展開する (上限つき)。DecompressionStream が無いブラウザーでは開けない */
export async function gunzip(blob: Blob, limit = ARCHIVE_READ_BYTES): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') throw new UserError('このブラウザーは gzip の展開に対応していないため、開けません。');
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  if (head[0] !== 0x1f || head[1] !== 0x8b) throw new FormatError('gzip として読めませんでした (頭が違います)。');
  try {
    return await expandLimited(blob, 'gzip', limit, 'gzip');
  } catch (e) {
    // 【追加 0.1301】メンバーが 2 つ以上の gzip (pigz・bgzip・cat で足した .gz) と、後ろに 0 の詰め物がある .gz・.tgz (テープの区切りに
    // 合わせて書いたもの) は、ブラウザーの DecompressionStream が 2 つ目のメンバー・詰め物の所で失敗する (Chrome で確かめた)。
    // そのときだけ、内蔵の inflate (common/archive/inflate64) でメンバーごとに展開し直す。0.1282 までは開けなかった (0.964 のレビューの A-3 の見直し)
    if (!(e instanceof FormatError) || blob.size > limit) throw e;
    const out = gunzipMembers(new Uint8Array(await blob.arrayBuffer()), limit);
    if (!out) throw e;
    return out;
  }
}
/** 【追加 0.1301】gzip のメンバーを順に展開してつなぐ (RFC 1952)。メンバーの後ろの 0 の詰め物は読み飛ばす。
 *  どこかが壊れている (見出し・CRC・大きさが合わない) ときは null (呼ぶ側が元の失敗を出す)。上限を超えたら UserError */
export function gunzipMembers(a: Uint8Array, limit: number): Uint8Array | null {
  const parts: Uint8Array[] = [];
  let p = 0, total = 0;
  while (p < a.length) {
    if (a[p] === 0 && a.subarray(p).every(x => x === 0)) break;   // 後ろの詰め物
    if (p + 18 > a.length || a[p] !== 0x1f || a[p + 1] !== 0x8b || a[p + 2] !== 8) return null;
    const flg = a[p + 3];
    let q = p + 10;
    if (flg & 4) { if (q + 2 > a.length) return null; q += 2 + (a[q] | (a[q + 1] << 8)); }   // FEXTRA
    if (flg & 8) { while (q < a.length && a[q]) q++; q++; }   // FNAME
    if (flg & 16) { while (q < a.length && a[q]) q++; q++; }   // FCOMMENT
    if (flg & 2) q += 2;   // FHCRC
    if (q >= a.length) return null;
    const info = { consumed: -1 };
    let body: Uint8Array;
    try { body = inflate64(a.subarray(q), limit - total + 1, false, info); } catch (e) { ignored('壊れたメンバーは元の失敗として出す', e); return null; }
    total += body.length;
    if (total > limit) throw Object.assign(new UserError('展開した大きさが上限 (' + mbText(limit) + ') を超えるため開けません。'), { tooLarge: true });
    const t = q + info.consumed;
    if (info.consumed < 0 || t + 8 > a.length) return null;
    const crc = (a[t] | (a[t + 1] << 8) | (a[t + 2] << 16) | (a[t + 3] << 24)) >>> 0, isize = (a[t + 4] | (a[t + 5] << 8) | (a[t + 6] << 16) | (a[t + 7] << 24)) >>> 0;
    if (crc !== crc32(body) || isize !== (body.length >>> 0)) return null;
    parts.push(body);
    p = t + 8;
  }
  if (!parts.length) return null;
  const out = new Uint8Array(total);
  let o = 0;
  for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}
/** 【追加 0.1281】zlib (deflate) を展開する (上限つき)。JWW に同梱した画像 (formats/cad/sxf-raster) が使う。
 *  0.1280 までは展開し終えてから大きさを見ていたので、小さな細工した塊が数 GB に膨らむまで止まらなかった (16 回目のレビューの R2) */
export async function inflateZlib(blob: Blob, limit: number): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') throw new UserError('このブラウザーは zlib の展開に対応していないため、開けません。');
  return expandLimited(blob, 'deflate', limit, 'zlib');
}
// gzip・zlib を展開する。limit を超えたら止める (書庫の爆弾を避ける)
async function expandLimited(blob: Blob, fmt: 'gzip' | 'deflate', limit: number, label: string): Promise<Uint8Array> {
  const reader = blob.stream().pipeThrough(new DecompressionStream(fmt)).getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > limit) throw Object.assign(new UserError('展開した大きさが上限 (' + mbText(limit) + ') を超えるため開けません。'), { tooLarge: true });
      parts.push(value);
    }
  } catch (e) {
    void reader.cancel().catch(x => ignored('取りやめの失敗は問わない', x));
    if (e instanceof UserError) throw e;
    throw new FormatError(label + ' を展開できませんでした (壊れている可能性があります)。', { cause: e });
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** 書庫の目次を読む (中身は取り出さない。gz・tar.gz だけは展開する) */
// 【追加 0.964】tar.gz・LZH は目次を作るのに全体を読む (tar.gz は全部を展開する) ので、最後の 1 つを覚えて、行を選び直したときと
// 「広げる」で使い回す。0.963 は行を選ぶたびに全体を展開し直した (1 GB まで。0.963 のレビュー A-7)。広げ終えたら、別の成果品を開いたら忘れる
let lastList: { blob: Blob; kind: string; p: Promise<ArchiveList> } | null = null;
export function forgetArchiveList() { lastList = null; }
export async function listArchive(blob: Blob & { name?: string }, kind: Exclude<ArchiveKind, 'zip'>): Promise<ArchiveList> {
  if (kind !== 'tgz' && kind !== 'lzh' && kind !== '7z' && kind !== 'rar' && kind !== 'iso') return listArchiveNow(blob, kind);
  if (lastList && lastList.blob === blob && lastList.kind === kind) return lastList.p;
  const ent = { blob, kind, p: listArchiveNow(blob, kind) };
  lastList = ent;
  ent.p.catch(() => { if (lastList === ent) lastList = null; });
  return ent.p;
}
// ZIP 以外の書庫 (LZH・7z・RAR・ISO・tar・tgz) の中身の一覧を作る
export async function listArchiveNow(blob: Blob & { name?: string }, kind: Exclude<ArchiveKind, 'zip'>): Promise<ArchiveList> {
  // 【追加 0.8431】LZH・tar・tar.gz で 1 件も読めず、頭から壊れていた (または中身が書庫の形でない・0 バイト) ときは、壊れた書庫として断る。
  //   0.8421 までは「ファイル 0 件 (展開すると 0 B)」と出て、壊れているのか空の書庫なのか分からなかった (7z・RAR・ZIP は前から断っていた)。
  //   空の書庫 (LZH の終わりの印 0 だけ・tar の 0 の区画だけ) は今までどおり 0 件
  if (kind === 'lzh') {
    const a = await readAll(blob, 'LZH 書庫');
    const out = lzhEntries(a);
    if (!out.length && !out.omitted && (out.broken || a.length === 0 || a[0] !== 0)) throw new FormatError('LZH 書庫として読めませんでした (' + (a.length ? '頭が壊れているか、LZH ではありません' : '0 バイトです') + ')。');
    return out;
  }
  if (kind === '7z') return sevenzEntries(await readAll(blob, '7z 書庫'));
  if (kind === 'rar') return rarEntries(await readAll(blob, 'RAR 書庫'));   // 【追加 0.4842】
  if (kind === 'iso') return discEntries(blob);   // 【追加 0.4843】丸ごとは読まない
  // 【変更 0.4941】tar の頭 (512 バイト) は 64 KB の塊でまとめて読む (common/disc-image の discReader)。0.4940 までは 1 件ずつ blob.slice で読み、
  // 小さなファイルが 2 万件の tar を成果品として開くと Chrome で目次だけで 11.8 秒かかった (速さのレビュー 8 巡目 1 回目の R2)
  if (kind === 'tar' || kind === 'tgz') {
    const u = kind === 'tgz' ? await gunzip(blob) : null;
    const total = u ? u.length : blob.size;
    const out = u ? await tarEntries(total, async (o, l) => u.subarray(o, o + l)) : await tarEntries(total, discReader(blob), (o, l) => blob.slice(o, o + l));
    if (!out.length && !out.omitted && (out.broken || total < 512)) throw Object.assign(new FormatError((u ? 'gzip の中身が tar 書庫ではありません' : 'tar 書庫として読めませんでした') + ' (' + (total < 512 ? '短すぎます' : '頭の確かめの値が合いません') + ')。'), { notTar: true });
    return out;
  }
  // gz: 中身は 1 つ。大きさは末尾の 4 バイト (2^32 で割った余り) なので目安
  const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  // 【追加 0.8431】頭が gzip でないもの (0 バイトも) は断る (展開するとき gunzip が断るのと同じ文)。0.8421 までは目次を作ってしまい、
  //   でたらめな .gz が「ファイル 1 件 (展開すると 3.77 GB)」(末尾 4 バイトを大きさと読んだ) と出た
  if (head.length < 2 || head[0] !== 0x1f || head[1] !== 0x8b) throw new FormatError('gzip として読めませんでした (頭が違います)。');
  const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - 4)).arrayBuffer());
  const isize = tail.length === 4 ? (tail[0] | (tail[1] << 8) | (tail[2] << 16) | (tail[3] << 24)) >>> 0 : 0;
  const name = gzName(head) || (blob.name || 'data.gz').replace(/\.gz$/i, '') || 'data';
  const out: ArchiveList = [{ name, uSize: isize, encrypted: false, mtime: (blob as File).lastModified || undefined, data: () => gunzip(blob) }];
  return out;
}

/** 【追加 0.1193】7z の目次。中身は初めて data() を呼んだときに全部まとめて取り出す (ソリッド書庫の塊を 1 度だけ展開するため) */
async function sevenzEntries(u8: Uint8Array): Promise<ArchiveList> {
  const items = await sevenzList(u8);
  let all: Promise<Map<number, SevenzOut>> | null = null;
  const take = () => (all ??= sevenzExtract(u8, ZIP_EXPAND_BYTES, ZIP_DELIVERY_BYTES).then(r => new Map(r.map(o => [o.index, o]))));
  const out: ArchiveList = [];
  for (let i = 0; i < items.length && out.length < ZIP_ENTRIES; i++) {
    const it = items[i];
    const name = it.name.replaceAll('\\', '/');
    // フォルダは名前の末尾に / を付ける (目次の数で、tar・ZIP と同じくファイルに数えない)
    const e: ArchiveEntry = { name: it.dir && !name.endsWith('/') ? name + '/' : name, uSize: it.size, encrypted: false, mtime: it.mtime, dir: it.dir };
    if (it.encrypted) e.bad = '暗号化 (7z の合言葉は未対応)';
    else if (!it.dir) e.data = async () => {
      const o = (await take()).get(i);
      if (!o || o.why === 1) throw new FormatError('7z の中身 ' + it.name + ' を取り出せませんでした。');
      if (o.why !== 0) throw Object.assign(new UserError('大きさの上限を超えました。'), { tooLarge: true });
      return o.data;
    };
    out.push(e);
  }
  if (items.length > ZIP_ENTRIES) out.omitted = items.length - ZIP_ENTRIES;
  return out;
}

/** 【追加 0.5621】7z の中身の名前だけを、目次の所だけ読んで集める (縮小画像用、common/sevenz の sevenzHeadOnly)。
 *  目次の場所が読めない書庫は、small 以下なら丸ごと読む。それより大きければ null */
export async function sevenzHeads(blob: Blob, small: number): Promise<{ name: string; dir: boolean }[] | null> {
  const head = await sevenzHeadOnly(blob, ARCHIVE_HEAD_BYTES);
  if (!head && blob.size > small) return null;
  const items = await sevenzList(head || new Uint8Array(await blob.arrayBuffer()));
  return items.map(it => { const n = it.name.replaceAll('\\', '/'); return { name: it.dir && !n.endsWith('/') ? n + '/' : n, dir: it.dir }; });
}

/** 【追加 0.4981】len バイトの 0 の Blob。1 MB の 0 の塊を並べて作る (大きな配列を取らない)。0.4980 までは new Uint8Array(len) で、
 *  記録されていない所 (UDF の割り付けたが書いていない範囲) の大きなファイルや、大きさの壊れたイメージで、数 GB の配列を取ろうとして
 *  タブのメモリーが尽きた (誤り・安定性のレビュー 8 巡目 1 回目の S1。壊したイメージで見つけた) */
let zeroChunk: Blob | null = null;
function zeroBlob(len: number): Blob {
  const C = 1 << 20;
  if (len <= C) return new Blob([new Uint8Array(len)]);
  const z = (zeroChunk ??= new Blob([new Uint8Array(C)]));
  const parts: Blob[] = new Array(Math.floor(len / C)).fill(z);
  if (len % C) parts.push(z.slice(0, len % C));
  return new Blob(parts);
}

/** 【追加 0.4843】CD・DVD・BD のイメージ (ISO 9660・Joliet・Rock Ridge・UDF) の目次 (common/disc-image)。中身はイメージのその範囲を
 *  そのまま File にする (読まず、写さない。無圧縮の tar と同じ)。名前が Unicode でないもの (ISO 9660 の基本の名前・Rock Ridge) は、
 *  イメージごとに文字コード (UTF-8・Shift_JIS) を決めて読む */
async function discEntries(blob: Blob): Promise<ArchiveList> {
  const r = await discList(blob, ZIP_ENTRIES);
  const text = archiveNameMode(r.items.filter(it => it.raw).map(it => it.raw as Uint8Array));
  const out: ArchiveList = [];
  for (const it of r.items) {
    const name = it.name ?? text(it.raw as Uint8Array);
    const e: ArchiveEntry = { name: it.dir ? name + '/' : name, uSize: it.size, encrypted: false, mtime: it.mtime, dir: it.dir };
    if (!it.dir) {
      if (it.bad) e.bad = it.bad;
      else {
        const inline = it.inline, ext = it.extents || [];
        // 【変更 0.4941】範囲が 1 つ (ほとんどのファイル) なら切り出しをそのまま渡す (包みの Blob を作らない。Blob は作るたびにブラウザーの
        // 台帳に載るので、2 万件のイメージでは数が効く)
        const part = () => inline ? new Blob([inline as BlobPart]) : ext.length === 1 && !ext[0].zero ? blob.slice(ext[0].off, ext[0].off + ext[0].len)
          : new Blob(ext.map(x => x.zero ? zeroBlob(x.len) : blob.slice(x.off, x.off + x.len)));
        e.part = part;
        if (!inline && ext.length === 1 && !ext[0].zero) e.range = [ext[0].off, ext[0].len];
        e.data = async () => {
          if (it.size > ZIP_EXPAND_BYTES) throw Object.assign(new UserError('大きさの上限を超えました。'), { tooLarge: true });
          return new Uint8Array(await part().arrayBuffer());
        };
      }
    }
    out.push(e);
  }
  if (r.omitted) out.omitted = r.omitted;
  if (r.broken) out.broken = r.broken;
  return out;
}

/** 【追加 0.4842】RAR の目次。中身は初めて data() を呼んだときに全部まとめて取り出す (ソリッド書庫を 1 度だけ展開するため。7z と同じ)。
 *  名前は UTF-8 に直せたもの (RAR5・RAR 4 の Unicode の名前) はそのまま、直せないもの (古い RAR の Shift_JIS など) は書庫ごとに文字コードを決める */
async function rarEntries(u8: Uint8Array): Promise<ArchiveList> {
  const items = await rarList(u8);
  let all: Promise<Map<number, RarOut>> | null = null;
  const take = () => (all ??= rarExtract(u8, ZIP_EXPAND_BYTES, ZIP_DELIVERY_BYTES).then(r => new Map(r.map(o => [o.index, o]))));
  const legacy = archiveNameMode(items.filter(it => !it.utf8).map(it => it.raw));
  const out: ArchiveList = [];
  for (let i = 0; i < items.length && out.length < ZIP_ENTRIES; i++) {
    const it = items[i];
    const name = (it.utf8 ? new TextDecoder().decode(it.raw) : legacy(it.raw)).replaceAll('\\', '/');
    const e: ArchiveEntry = { name: it.dir && !name.endsWith('/') ? name + '/' : name, uSize: it.size, encrypted: false, mtime: it.mtime, dir: it.dir };
    if (it.encrypted) e.bad = '暗号化 (RAR の合言葉は未対応)';
    else if (!it.dir) e.data = async () => {
      const o = (await take()).get(i);
      if (!o || o.why === 1) throw new FormatError('RAR の中身 ' + name + ' を取り出せませんでした。');
      if (o.why !== 0) throw Object.assign(new UserError('大きさの上限を超えました。'), { tooLarge: true });
      return o.data;
    };
    out.push(e);
  }
  if (items.length > ZIP_ENTRIES) out.omitted = items.length - ZIP_ENTRIES;
  return out;
}

/** 書庫の中身を取り出し、customPath を「base/中のパス」にした並びにする (zip-delivery の read と同じ扱い。包みの段は外さない) */
export async function readArchive(blob: Blob & { name?: string }, base: string,
  onProgress: (done: number, total: number, path: string) => void = () => {}, password: string | null = null): Promise<ZipOpened> {   // 【変更 0.1118】password (ZIP だけ)
  const kind = archiveKind(blob.name || '');
  if (kind === 'zip' || kind === null) return ZipDelivery.read(blob, onProgress, { base, password });
  return readOther(blob, kind, base, onProgress, false);
}

/**
 * 【追加 0.4841】成果品として開ける書庫の種類 (起動画面の「圧縮ファイルを開く」・ドラッグ＆ドロップ・履歴)。ZIP・LZH・7z・tar・tar.gz (【変更 0.4842】と RAR、【変更 0.4843】と CD・DVD・BD のイメージ)。
 * .gz は中身が tar のときだけ開ける (tar.gz を .gz と名付けたもの。開くときに確かめる)。ifcZIP は IFC の形の書庫なので成果品にしない。
 * 書庫でないものは null
 */
export function deliveryKind(name: string): ArchiveKind | null {
  if (/\.ifczip$/i.test(name)) return null;
  return archiveKind(name);
}
/** 【追加 0.4841】書庫の種類の呼び名 (画面の知らせに出す) */
export function archiveLabel(k: ArchiveKind | null): string {
  return k === 'lzh' ? 'LZH' : k === 'tar' ? 'tar' : k === 'gz' ? 'gz' : k === 'tgz' ? 'tar.gz' : k === '7z' ? '7z' : k === 'rar' ? 'RAR' : k === 'iso' ? 'ディスクイメージ' : 'ZIP';
}

/**
 * 【追加 0.4841】ZIP 以外の書庫 (LZH・7z・tar・tar.gz) を、納品 ZIP (ZipDelivery.read) と同じように成果品として開くための並びにする。
 * 作者の依頼「ZIP 形式に圧縮した成果品を読み込めるように、他の形式で圧縮した場合にも読み込めるように」(2026-12-15)。
 * 0.4821 までは、起動画面で開ける書庫は ZIP だけで、LZH・7z・tar はフォルダの中にあるときに目次を出して広げるだけだった
 * (管理ファイルの属性・分類が付かない)。根の名前は書庫の名前 (拡張子なし)、包みの段 (PRODUCT/・成果品のフォルダごと圧縮した 1 段) は
 * ZIP と同じ決まり (zip-delivery の wrapperOf・stripWrapper) で外す。ZIP は ZipDelivery.read に回す (password は ZIP だけ)。
 */
export async function readDeliveryArchive(blob: Blob & { name?: string },
  onProgress: (done: number, total: number, path: string) => void = () => {}, password: string | null = null): Promise<ZipOpened> {
  const kind = deliveryKind(blob.name || '');
  if (kind === 'zip' || kind === null) return ZipDelivery.read(blob, onProgress, { password });
  // .gz は中身が tar の成果品 (名前が .tar.gz でないもの) として読む。tar でなければ知らせる
  return readOther(blob, kind === 'gz' ? 'tgz' : kind, zipRootName(blob.name || ''), onProgress, true);
}

// ZIP 以外の書庫を展開して、成果品のファイルの並び (道筋は base の下) にする
async function readOther(blob: Blob & { name?: string }, kind: Exclude<ArchiveKind, 'zip'>, base: string,
  onProgress: (done: number, total: number, path: string) => void, delivery: boolean): Promise<ZipOpened> {
  let entries: ArchiveList;
  try { entries = await listArchive(blob, kind); }
  catch (e) {
    // 【追加 0.8431】中身が tar でない .gz は、目次の読み (listArchiveNow) が断るようになった。成果品として開くときは下と同じ案内にする
    if (delivery && kind === 'tgz' && (e as { notTar?: boolean } | null)?.notTar) { forgetArchiveList(); throw new FormatError('gzip の中身が tar 書庫ではないため、成果品として開けません (中身が 1 つのファイルの .gz は、成果品のフォルダの中に置くと開けます)。'); }
    throw e;
  }
  if (delivery && kind === 'tgz' && !entries.length && entries.broken) {
    forgetArchiveList();
    throw new FormatError('gzip の中身が tar 書庫ではないため、成果品として開けません (中身が 1 つのファイルの .gz は、成果品のフォルダの中に置くと開けます)。');
  }
  const notes: string[] = [], files: ZipFile[] = [];
  const seen = new Set<string>();
  let work: { e: ArchiveEntry; path: string }[] = [];
  let unsafe = 0, dup = 0, deep = 0, bad = 0, capped = 0, big = 0, total = 0;
  let copied = 0, bulk: ((off: number, len: number) => Promise<Uint8Array>) | null = null;   // 【追加 0.4941】写した合計と、まとめて読む読み手
  const reasons = new Set<string>();
  for (const e of entries) {
    if (e.dir) continue;
    const path = cleanEntryPath(e.name);
    if (path === null) { unsafe++; continue; }
    if (path.split('/').length > ZIP_PATH_DEPTH) { deep++; continue; }
    if (delivery && /^__MACOSX\//.test(path)) continue;   // 成果品として開くときは ZIP と同じく Mac の付け足しを除く
    if (seen.has(path.toLowerCase())) { dup++; continue; }
    seen.add(path.toLowerCase());
    work.push({ e, path });
  }
  if (delivery) { const r = stripWrapper(work); work = r.kept; dup += r.dup; }
  let lastYield = performance.now();
  for (let i = 0; i < work.length; i++) {
    const { e, path } = work[i];
    // 【追加 0.4961】50 ms ごとに画面へ手を離す (進み具合の表示・「中止」・Esc を通す)。LZH の展開 (lh5Decode) や写しは同期の処理で、
    // 0.4960 までは 80 MB の LZH を成果品として開くと 1.1 秒、上限の 1 GB では十数秒、画面が止まって中止も効かなかった (速さのレビュー 8 巡目 2 回目の R1)
    if (performance.now() - lastYield > ARCHIVE_YIELD_MS) { await yieldToMain(); lastYield = performance.now(); }
    onProgress(i, work.length, path);
    if (e.bad || !e.data) { bad++; if (e.bad) reasons.add(e.bad); continue; }
    // 【追加 0.4841】無圧縮の tar の中身は、書庫のその範囲をそのまま File にする (読まず、写さない。ZIP の無圧縮の中身と同じ。0.2101)
    // 【変更 0.4843】CD・DVD・BD のイメージの中身も同じ。メモリーを使わないので、展開の上限 (1 件・合計) に数えない (DVD の動画・BD の大きな図面も開く)
    // 【変更 0.4941】小さなもの (ARCHIVE_COPY_BYTES 以下、合計 ARCHIVE_COPY_TOTAL まで) は、書庫を 1 MB の塊でまとめて読んで写す
    // (切り出しの File は Chrome で 1 つ 0.4 ms かかる。速さのレビュー 8 巡目 1 回目の R3)
    if (e.range && e.range[1] <= ARCHIVE_COPY_BYTES && copied + e.range[1] <= ARCHIVE_COPY_TOTAL) {
      let bytes: Uint8Array | null = null;
      try { bytes = await (bulk ??= discReader(blob, ARCHIVE_COPY_CHUNK, 4))(e.range[0], e.range[1]); }
      catch (err) { ignored('まとめて読めなければ切り出しにする', err); }
      if (bytes) {
        copied += bytes.length;
        const f = new File([bytes as BlobPart], path.split('/').pop() as string, { lastModified: e.mtime ?? ((blob as File).lastModified || 0) }) as ZipFile;
        f.customPath = base + '/' + path;
        files.push(f);
        continue;
      }
    }
    const part = e.part ? e.part() : null;
    if (part) {
      const f = new File([part], path.split('/').pop() as string, { lastModified: e.mtime ?? ((blob as File).lastModified || 0) }) as ZipFile;
      f.customPath = base + '/' + path;
      files.push(f);
      continue;
    }
    if (e.uSize > ZIP_EXPAND_BYTES) { big++; continue; }
    if (total + e.uSize > ZIP_DELIVERY_BYTES) { capped++; continue; }
    let bytes: Uint8Array;
    try { bytes = await e.data(); }
    catch (err: any) {
      if (err && err.tooLarge) { big++; continue; }
      console.warn('書庫の中身を取り出せませんでした:', path, err); bad++; continue;
    }
    if (total + bytes.length > ZIP_DELIVERY_BYTES) { capped++; continue; }
    total += bytes.length;
    const f = new File([bytes as BlobPart], path.split('/').pop() as string, { lastModified: e.mtime ?? ((blob as File).lastModified || 0) }) as ZipFile;
    f.customPath = base + '/' + path;
    files.push(f);
  }
  onProgress(work.length, work.length, '');
  if (capped) notes.push('展開する合計の上限 (' + mbText(ZIP_DELIVERY_BYTES) + ') を超えるため、' + capped.toLocaleString('ja-JP') + ' 件は開いていません');
  if (big) notes.push('1 件の大きさの上限 (' + mbText(ZIP_EXPAND_BYTES) + ') を超える ' + big.toLocaleString('ja-JP') + ' 件は開いていません');
  if (bad) notes.push('取り出せなかった ' + bad + ' 件があります (' + (reasons.size ? [...reasons].join('・') : '壊れているか、未対応の圧縮方式') + ')');
  if (unsafe) notes.push('パスが正しくない ' + unsafe + ' 件を飛ばしました');
  if (deep) notes.push('フォルダの階層が ' + ZIP_PATH_DEPTH + ' を超える ' + deep + ' 件を飛ばしました');
  if (dup) notes.push('同じパスの重複 ' + dup + ' 件は最初のものだけ開きました');
  if (entries.omitted) notes.push('書庫の中身が ' + ZIP_ENTRIES.toLocaleString('ja-JP') + ' 件を超えるため、残りは開いていません');
  if (entries.broken) notes.push('書庫が途中で壊れているため、その後ろは開いていません');
  forgetArchiveList();   // 【追加 0.964】取り出し終えたら、覚えた目次 (展開した中身) を放す
  return { rootName: base, files, notes };
}
