import { FormatError, UserError } from '../errors';   // 【追加 0.563】
import { ZIP_CENTRAL_BYTES, ZIP_ENTRIES, ZIP_EXPAND_BYTES, ZIP_OFF_MAIN_BYTES, ZIP_OFF_MAIN_PACKED, ZIP_FIRST_ALLOC_BYTES, ZIP_READ_WINDOW_BYTES, ZIP_UNKNOWN_SIZE_BYTES } from '../limits';   // 【変更 0.516】上限は台帳から
import { aesCheck, aesDecrypt, passwordBytes, zipCryptoCheck, zipCryptoDecrypt } from './crypto';   // 【追加 0.1118】
import { archiveNames } from '../text/encoding';   // 【追加 0.2501】【変更 0.9972】名前の文字コードは text_encoding.rs
import type { AesInfo } from './crypto';
import { inflate64 } from './inflate64';   // 【追加 0.1118】
import { crc32 } from './crc32';   // 【追加 0.1514】中身の CRC の確かめ
import { kernelsF64, withKernels } from '../wasm/kernels';
import type { KernelsExports } from '../wasm/kernels';   // 【追加 0.9401】Deflate の展開 【追加 0.9962】目次の読み
import { ignored } from '../ignore';   // 【追加 0.9591】
// =================================================================================================
// 【追加 0.441】ZIP 書庫の読み取り (中央ディレクトリの一覧・ZIP64・範囲の確かめ・展開)。
// 0.440 までは CAD の SxfZipReader (cad-engine/07-sxf-zip.ts) の中にあり、Office (OOXML の器) もそれを使っていた。
// 書庫の扱いを 1 か所にし、Office が CAD の読み取りに頼らないよう、中身はそのままここへ移した。
// SFZ・P2Z の中のどのファイルを SFC・P21 として読むかは、今までどおり SxfZipReader の役目。
// ほかの分野 (app・office-core・cad-engine) を import しない (tools/deps-check.mjs で見張る)。
//
// 【変更 0.9401】Deflate は rust/kernels の zip_inflate (libdeflate と同じ作り、壊れの見分けは zlib と同じ) だけで展開する
// (作者の依頼「ZIP の展開も Rust/WebAssembly に移す」2026-12-18)。0.9400 までは DecompressionStream('deflate-raw') に任せていた。
// 展開の直しは Rust の 1 か所 (rust/kernels/src/inflate.rs) で済む。【変更 0.9951】展開そのものは OSS の zlib-rs (zlib を Rust に移したもの)、
// Deflate64 (方式 9) は common/archive/inflate64 から deflate64 crate。
// 【変更 0.9962】目次の読み (終端レコードを探す所・ZIP64 の記録・中央ディレクトリの 1 件ずつ・ZIP64 の拡張フィールド・Unicode Path の
// 見分け・更新日時の拡張の時刻と DOS の日時の確かめ・AES の拡張フィールド・後ろが欠けた書庫を頭からたどる所) は rust/kernels の
// zip_toc.rs に移した (作者の依頼「残りの小さな処理を Rust/WASM に移す」の 2、2026-12-19)。0.9961 までの TypeScript をそのまま写し、
// 目次・件数・誤りの文は同じ (試験 tests/unit/wasm-kernels-9962.test.ts が、凍結した tests/unit/ref/zip-toc-ts.ts と比べる)。
// ここに残したのは、DOS の日時 (【変更 0.9972】名前の文字コードを決めて文字にする所は text_encoding.rs)をその土地の時刻にする所 (Date)、
// ファイル (Blob) から範囲を読む所、展開。
// =================================================================================================
/* ZIP の中央ディレクトリの 1 件 (【追加 0.309】型) */
export interface ZipEntry { name: string; method: number; cSize: number; uSize: number; lho: number; encrypted: boolean; crc?: number; mtime?: number;
  /* 【追加 0.1118】WinZip の AES (方式 99) のときの拡張フィールド 0x9901 の中身 */
  aes?: AesInfo | null;
  /* 【追加 0.1118】暗号化した中身を解く合言葉 (利用者が入れたもの。呼ぶ側が付ける。保存しない) */
  password?: string;
  /* 【追加 0.9591】書庫の終わりで切れた中身 (salvageEntries の withPartial)。extract では読めず、extractPrefix で頭から読めた所までを取る */
  partial?: boolean; }   // crc: 【追加 0.650】中央ディレクトリの CRC-32。mtime: 【追加 0.692】中身の更新日時 (ミリ秒。読めなければ無し)
// 【移動 0.9972】cp437 (CP437 の表) は common/text-encoding (rust/kernels の text_encoding.rs) に移した
/* 【追加 0.650】目次の一覧。omitted は、件数の上限 (ZIP_ENTRIES) を超えて読まなかった件数 (0.640 までは黙って捨てていた。X03) */
// 【追加 0.704】broken は、目次が途中で壊れていて (識別子が違う・途中で切れている) 読めなかった件数 (終端の件数との差)
// 【追加 0.8441】cut は、終端レコードが無い (後ろが欠けた) 書庫を頭からたどって拾った一覧であること (ZipReader.salvageEntries)
export type ZipEntryList = ZipEntry[] & { omitted?: number; broken?: number; cut?: boolean };
/* 【追加 0.2101】extractOfBlobWindow が持つ、書庫の読んだ範囲 (start から buf の長さ分) */
export interface ZipWindow { start: number; buf: ArrayBuffer | null }
// 【追加 0.650】CRC-32。全体を取り出したときに中身が壊れていないかを確かめる (X01)。【変更 0.1514】計算は common/crc32

/* 【追加 0.12102】Deflate・Deflate64 のほかに読める方式の番号と名前 (APPNOTE 4.4.5) */
export const ZIP_OTHER_METHODS: Readonly<Record<number, string>> = { 12: 'BZip2', 14: 'LZMA', 20: 'Zstandard', 93: 'Zstandard', 95: 'XZ', 98: 'PPMd' };
export class ZipReader {   // ZIP の読み手
  // -------------------------------------------------------------------------------------------------
  // 中央ディレクトリを読んで、書庫に入っているファイルの一覧を返す。
  // (ローカルヘッダを頭から舐めるやり方は、データ記述子付きの書庫で
  //  サイズが 0 になっていて追えないことがあるため使わない)
  static listEntries(buffer: ArrayBuffer): ZipEntryList {
    const u8 = new Uint8Array(buffer);
    return withKernels((k, put) => {
      const p = put(u8), st = k.zip_list(p.ptr, p.len, ZIP_ENTRIES);
      if (st === 1) throw new FormatError('ZIP 書庫として読めませんでした (終端レコードがありません)。');
      if (st === 2) throw new UserError('ZIP64 の書庫は読めませんでした。');
      return ZipReader._fromKernels(k, u8);
    });
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.9962】部品 (zip_toc.rs) が f64 の置き場に並べた目次を、ZipEntry の一覧にする。頭 4 つは 件数・読まなかった件数・
  // 足りない件数・頭からたどったか。1 件は 20 個 (方式・圧縮後・元・位置・旗・CRC・名前の位置と長さ・Unicode Path の位置と長さ・
  // 日時の種類と値 6 つ・AES の版・強さ・方式)。名前は全部を読んでから文字コードを決める (_nameAll)
  static _fromKernels(k: KernelsExports, u8: Uint8Array): ZipEntryList {
    // 部品の置き場をそのまま読む (この間に部品を呼ばないので写さない)。最後に空ける
    const f = kernelsF64(k);
    const n = f[0], out: ZipEntryList = [];
    const utf8 = new TextDecoder('utf-8', { fatal: true });
    // 同じ日時の DOS 時刻は Date を作り直さない (中身の多い ZIP は同じ日時が並ぶ)
    let lastKey = -1, lastT: number | undefined;
    const raws: { bytes: Uint8Array; utf8: boolean; uni: string | null }[] = [];
    for (let i = 0; i < n; i++) {
      const r = 4 + 20 * i, flags = f[r + 4];
      const bytes = u8.subarray(f[r + 6], f[r + 6] + f[r + 7]);
      let uni: string | null = null;
      if (f[r + 9] >= 0) { try { uni = utf8.decode(u8.subarray(f[r + 8], f[r + 8] + f[r + 9])); } catch { uni = null; } }
      raws.push({ bytes, utf8: (flags & 2) !== 0, uni });
      let mtime: number | undefined;
      if (f[r + 10] === 1) mtime = f[r + 11];
      else if (f[r + 10] === 2) {
        const key = ((((f[r + 11] - 1980) * 16 + f[r + 12]) * 32 + f[r + 13]) * 32 + f[r + 14]) * 64 * 64 + f[r + 15] * 64 + f[r + 16];
        if (key !== lastKey) { lastKey = key; lastT = ZipReader._dosTime(f[r + 11], f[r + 12], f[r + 13], f[r + 14], f[r + 15], f[r + 16]); }
        mtime = lastT;
      }
      const e: ZipEntry = { name: '', method: f[r], cSize: f[r + 1], uSize: f[r + 2], lho: f[r + 3], encrypted: (flags & 1) !== 0, crc: f[r + 5], mtime };
      if (f[r + 17] >= 0) e.aes = { version: f[r + 17], strength: f[r + 18], method: f[r + 19] };
      if (flags & 4) e.partial = true;
      out.push(e);
    }
    const omitted = f[1], broken = f[2], cut = f[3];
    k.f64_free();
    ZipReader._nameAll(raws, out);
    if (omitted) out.omitted = omitted;
    else if (broken) out.broken = broken;
    if (cut) out.cut = true;
    return out;
  }
  // 【追加 0.8441】後ろが欠けて終端レコード・目次の無い書庫を、頭からローカルヘッダーの順にたどって一覧にする (手元に全体があるときだけ)。
  // 0.8431 までは「読めませんでした」で止まり、コピーやダウンロードの途中で切れた Word・PowerPoint の本文も出せなかった。
  // 大きさの記録がある中身はその長さで、データ記述子のもの (フラグのビット 3) は記述子の印 0x08074b50 の後の圧縮後の大きさが
  // ちょうど中身の長さに合う所で区切る。中身が最後まで無いもの・ZIP64 の大きさのもの・印の無い記述子は追わず、そこで止める。
  // 拾えた一覧には cut を付ける (使う側が「後ろが欠けている」と知らせる)
  // 終端レコードのある書庫・頭がローカルヘッダーでないものは空の一覧を返す。拾うのは、使う側が頼んだときだけ (Office の文書の組み直し、
  // office-core/common/cut-zip)。listEntries は今までどおり断る (成果品の書庫・SFZ などを、欠けたまま黙って開かないため)
  // 【追加 0.9591】withPartial のときは、中身が書庫の終わりで切れた最後の 1 件も partial を付けて入れる (読めた所までを extractPrefix で取る。DWF の W2D)
  // 【変更 0.9962】たどるのは rust/kernels の zip_salvage
  static salvageEntries(buffer: ArrayBuffer, withPartial = false): ZipEntryList {
    const u8 = new Uint8Array(buffer);
    return withKernels((k, put) => {
      const p = put(u8);
      k.zip_salvage(p.ptr, p.len, withPartial ? 1 : 0, ZIP_ENTRIES);
      return ZipReader._fromKernels(k, u8);
    });
  }
  // 【変更 0.8441】名前の文字コードの決め方を、目次から読むときと頭からたどるときで共有する (中身は 0.8431 までの _readCentral のまま)
  // 【変更 0.9972】決め方 (UTF-8 の印・Unicode Path・どれも UTF-8 として正しいか・Shift_JIS の半角カナの見間違いらしいか・Shift_JIS・CP437) と
  //   文字にする所は rust/kernels の text_encoding.rs (text_enc_names)。0.9971 までの TypeScript は tests/unit/ref/archive-names-ts.ts
  static _nameAll(raws: { bytes: Uint8Array; utf8: boolean; uni: string | null }[], out: ZipEntry[]) {
    const names = archiveNames(raws.map(r => r.bytes), raws.map(r => (r.utf8 ? 1 : 0) | (r.uni !== null ? 2 : 0)));
    raws.forEach((r, i) => { out[i].name = r.uni ?? names[i]; });
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.537】書庫のファイル (Blob) を丸ごと読まずに、末尾と目次だけ読んで一覧を返す (納品 ZIP は数百 MB〜数 GB になる)。
  // 1 件ずつ取り出すのは extractOfBlob。
  // 【変更 0.9962】終端レコード・ZIP64 の記録・目次の位置の確かめ・目次の 1 件ずつは rust/kernels (zip_tail・zip_z64・zip_cd_ok・zip_central)
  static async listEntriesOfBlob(blob: Blob): Promise<ZipEntryList> {
    const size = blob.size;
    const tailLen = Math.min(size, 0xFFFF + 22 + 8192);   // 終端レコード + コメントの最大 + ZIP64 の記録の分
    const tailStart = size - tailLen;
    const tail = new Uint8Array(await blob.slice(tailStart).arrayBuffer());
    const read = (b: Uint8Array, f: (k: KernelsExports, ptr: number, len: number) => number) =>   // バイト列を部品に渡して、状態と結果の数を受け取る
      withKernels((k, put) => { const p = put(b), st = f(k, p.ptr, p.len), v = kernelsF64(k).slice(); k.f64_free(); return { st, v }; });
    let r = read(tail, (k, ptr, len) => k.zip_tail(ptr, len, tailStart, size));
    if (r.st === 1) throw new FormatError('ZIP 書庫として読めませんでした (終端レコードがありません)。');
    if (r.st === 3) r = read(new Uint8Array(await blob.slice(r.v[0], r.v[0] + 56).arrayBuffer()), (k, ptr, len) => k.zip_z64(ptr, len));
    // 【修正 0.874】(0.848 のレビュー D6) ZIP64 の記録の位置が書庫の外なら、全体を読む側 (0.825) と同じ案内にする
    if (r.st === 2) throw new UserError('ZIP64 の書庫は読めませんでした。');
    const [count, cdSize, cdOff] = r.v;
    if (!withKernels(k => k.zip_cd_ok(cdOff, cdSize, size, ZIP_CENTRAL_BYTES))) {
      throw new FormatError('ZIP 書庫の目次の位置か大きさが正しくありません。');
    }
    const cd = new Uint8Array(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
    return withKernels((k, put) => { const p = put(cd); k.zip_central(p.ptr, p.len, 0, count, ZIP_ENTRIES); return ZipReader._fromKernels(k, cd); });
  }
  // 【追加 0.537】目次の 1 件を、書庫のファイル (Blob) から必要な範囲だけ読んで展開する。want・maxBytes は extract と同じ
  // 【変更 0.2101】at を渡すと、中身のデータが書庫の何バイト目から始まるかを at.data に入れる (無圧縮の中身を写さずに書庫の一部として扱うため)
  static async extractOfBlob(blob: Blob, entry: ZipEntry, want = 0, maxBytes = 0, at?: { data: number }): Promise<Uint8Array> {
    const bad = () => new FormatError('ZIP 書庫が途中で切れているか、中身の大きさの記録が正しくありません。');   // 途中で切れているか、大きさの記録が合わないときの知らせ
    if (!(Number.isSafeInteger(entry.lho) && Number.isSafeInteger(entry.cSize) && entry.lho >= 0 && entry.cSize >= 0) || entry.lho + 30 > blob.size) throw bad();
    const hd = new DataView(await blob.slice(entry.lho, entry.lho + 30).arrayBuffer());
    if (hd.byteLength < 30 || hd.getUint32(0, true) !== 0x04034b50) throw new FormatError('ZIP 書庫の中身の位置が正しくありません。');
    const end = entry.lho + 30 + hd.getUint16(26, true) + hd.getUint16(28, true) + entry.cSize;
    if (end > blob.size) throw bad();
    if (at) at.data = end - entry.cSize;
    // 【追加 0.650】無圧縮で上限を超えるものは、読む前に断る (X02)
    if (entry.method === 0 && maxBytes > 0 && !(want > 0) && entry.cSize > maxBytes) throw ZipReader._tooLarge(entry);
    // 【修正 0.948】先頭の want バイトだけが要るときは、圧縮データも要る分の見積もりまでしか読まない (無圧縮は want バイト、Deflate は
    // want の 8 倍 + 64 KB。Deflate の 1 字はふつう 2 バイトに届かない)。0.946 までは中身の全部を読み、200 MB の SFZ の属性を出すたびに 200 MB を読んだ
    if (want > 0 && !entry.encrypted) {   // 【変更 0.1118】暗号化したものは全体を読む (AES は最後の認証の値まで要る)
      const head = end - entry.cSize, cRead = Math.min(entry.cSize,
        entry.method === 0 ? want : want * 8 + (entry.method === 8 || entry.method === 9 ? 65536 : 1 << 20));   // 【修正 0.12181】BZip2 は 900 KB、Zstandard は 128 KB の塊が全部そろわないと 1 バイトも出ない
      const part = await blob.slice(entry.lho, head + cRead).arrayBuffer();
      return ZipReader.extract(part, { ...entry, lho: 0, cSize: cRead }, want, maxBytes);
    }
    const buf = await blob.slice(entry.lho, end).arrayBuffer();
    return ZipReader.extract(buf, { ...entry, lho: 0 }, want, maxBytes);
  }
  /* 【追加 0.2101】中身を 1 件ずつ取り出すとき、書庫の続きを ZIP_READ_WINDOW_BYTES ずつまとめて読み (win に持つ)、そこに収まる中身は読み直さずに
   *  取り出す (42 回目のレビュー R3)。0.2091 までは 1 件ごとに頭 30 バイトと中身の 2 回ずつ書庫を読み、小さな写真が数千枚の ZIP では
   *  読みの待ちが展開の大半だった。収まらない大きな中身・頭がおかしいもの・書庫の外を指すものは extractOfBlob に任せる (確かめと誤りの文は同じ) */
  static async extractOfBlobWindow(blob: Blob, entry: ZipEntry, win: ZipWindow, maxBytes = 0, at?: { data: number }): Promise<Uint8Array> {
    const W = ZIP_READ_WINDOW_BYTES;
    if (!(Number.isSafeInteger(entry.lho) && Number.isSafeInteger(entry.cSize) && entry.lho >= 0 && entry.cSize >= 0) ||
      entry.cSize > W / 2 || entry.lho + 30 > blob.size) return ZipReader.extractOfBlob(blob, entry, 0, maxBytes, at);
    // has は a〜b が読み込んだ窓の中にあるか。load は項目の頭から窓の大きさ W だけ読み直す
    const has = (a: number, b: number) => !!win.buf && a >= win.start && b <= win.start + win.buf.byteLength;
    const load = async () => { win.start = entry.lho; win.buf = null; win.buf = await blob.slice(entry.lho, Math.min(blob.size, entry.lho + W)).arrayBuffer(); };   // 見出しから W バイトをまとめて読んでおく
    if (!has(entry.lho, entry.lho + 30)) await load();
    const hd = new DataView(win.buf as ArrayBuffer, entry.lho - win.start, 30);
    if (hd.getUint32(0, true) !== 0x04034b50) return ZipReader.extractOfBlob(blob, entry, 0, maxBytes, at);
    const end = entry.lho + 30 + hd.getUint16(26, true) + hd.getUint16(28, true) + entry.cSize;
    if (end > blob.size) return ZipReader.extractOfBlob(blob, entry, 0, maxBytes, at);
    if (!has(entry.lho, end)) { await load(); if (!has(entry.lho, end)) return ZipReader.extractOfBlob(blob, entry, 0, maxBytes, at); }
    if (at) at.data = end - entry.cSize;
    // 窓の中の位置で取り出す (無圧縮で上限を超えるものは extract が extractOfBlob と同じ誤りにする)
    return ZipReader.extract(win.buf as ArrayBuffer, { ...entry, lho: entry.lho - win.start }, 0, maxBytes);
  }
  // -------------------------------------------------------------------------------------------------
  /* 【追加 0.12102】Deflate 以外の方式の展開の口。st: 0 = できた、1 = 壊れている、2 = cap に届いた (先頭の cap バイト)、3 = メモリーが足りない */
  static otherDecoder: ((method: number, raw: Uint8Array, size: number, cap: number) => Promise<{ st: number; out: Uint8Array }>) | null = null;
  // 【変更 0.212】want (バイト数) を渡すと、先頭のその分だけ展開して止める (コードレビュー_0209 の M3)。
  // 属性パネルは中身の形式を見分けるのに先頭 4 KB しか使わないのに、0.211 までは全体 (最大 1 GB)
  // をメイン側で展開していた。
  // 【追加 0.439】maxBytes (バイト数) を渡すと、展開した中身がそれを超えたとき、黙って切らずに例外 (tooLarge) にする。
  // 書庫に書かれた大きさは 0 (不明) と偽れるので、呼び出し側の上限を大きさの記録だけで見ると素通りした
  // (Office の部品の上限 256 MB を、大きさ 0 の部品が通り、512 MB まで展開した)。
  static async extract(buffer: ArrayBuffer, entry: ZipEntry, want = 0, maxBytes = 0): Promise<Uint8Array> {
    if (entry.encrypted && !entry.password) throw new UserError('暗号化された ZIP 書庫は開けません。');
    const dv = new DataView(buffer);
    const u8 = new Uint8Array(buffer);
    // 【追加 0.217】位置と大きさが書庫の中に収まるかを先に確かめる (外部のコードレビュー_0216 の R1)
    const bad = () => new FormatError('ZIP 書庫が途中で切れているか、中身の大きさの記録が正しくありません。');
    if (!(Number.isSafeInteger(entry.lho) && Number.isSafeInteger(entry.cSize) && entry.lho >= 0 && entry.cSize >= 0) ||
      entry.lho + 30 > u8.length) throw bad();
    if (dv.getUint32(entry.lho, true) !== 0x04034b50) {
      throw new FormatError('ZIP 書庫の中身の位置が正しくありません。');
    }
    const nameLen = dv.getUint16(entry.lho + 26, true);
    const extraLen = dv.getUint16(entry.lho + 28, true);
    const start = entry.lho + 30 + nameLen + extraLen;
    // 【変更 0.217】記録された圧縮後の大きさが書庫の残りより大きければ、末尾で切り詰めて続けず、断る。
    // 0.216 までは切り詰めて続けたので、偽の圧縮後の大きさを先の確保の基準に使えた (外部のコードレビュー_0216 の R1)。
    if (start > u8.length || start + entry.cSize > u8.length) throw bad();
    let raw: Uint8Array = u8.subarray(start, start + entry.cSize);
    // 【追加 0.1118】暗号化したものは、利用者が入れた合言葉で解いてから展開する (common/zip-crypto)
    let method = entry.method;
    if (entry.encrypted) {
      const pw = passwordBytes(entry.password || '');
      if (entry.aes) {
        const dec = await aesDecrypt(raw, entry.aes, pw);
        if (!dec) throw ZipReader._badPassword(entry);
        raw = dec;
        method = entry.aes.method;
        if (entry.aes.version === 2) entry = { ...entry, crc: undefined };   // AE-2 は CRC を書かない (HMAC で確かめ済み)
      } else if (entry.method === 99) {
        throw new UserError('対応していない暗号の形式です (' + entry.name + ')。');
      } else {
        // 確かめの 1 バイトは CRC の上の 1 バイト。データ記述子のある書庫 (フラグ 3) では更新時刻の上の 1 バイトのこともある
        const flags = dv.getUint16(entry.lho + 6, true);
        const check = [(entry.crc ?? 0) >>> 24];
        if (flags & 0x8) check.push(dv.getUint8(entry.lho + 11));
        const dec = zipCryptoDecrypt(raw, pw, check);
        if (!dec) throw ZipReader._badPassword(entry);
        raw = dec;
      }
    }
    // 【変更 0.650】無圧縮も、全体を取り出すときは上限・大きさの記録・CRC を確かめる。0.640 までは何も見ずに返し、maxBytes が効かなかった (0.642 のレビューの X02)
    if (method === 0) {
      if (want > 0) return raw.subarray(0, Math.min(want, raw.length));
      if (maxBytes > 0 && raw.length > maxBytes) throw ZipReader._tooLarge(entry);
      if (raw.length !== entry.uSize && !(entry.uSize === 0 && raw.length === 0)) throw new FormatError('ZIP 書庫の中身の大きさが記録と合いません (' + entry.name + ')。');
      ZipReader._checkCrc(raw, entry);
      return raw;
    }
    // 【追加 0.1118】Deflate64 (方式 9)。ブラウザーの展開は読まないので common/inflate64 で展開する
    if (method === 9) {
      let limit9 = Math.min(entry.uSize > 0 ? entry.uSize : ZIP_UNKNOWN_SIZE_BYTES, ZIP_EXPAND_BYTES);
      if (maxBytes > 0) limit9 = Math.min(limit9, maxBytes + 1);
      const whole9 = !(want > 0);
      const res9 = inflate64(raw, whole9 ? limit9 + 1 : Math.min(want, limit9), true);
      if (!whole9) return res9;
      if (maxBytes > 0 && res9.length > maxBytes) throw ZipReader._tooLarge(entry);
      if (res9.length > limit9) {
        if (entry.uSize > 0 && entry.uSize <= ZIP_EXPAND_BYTES) throw new FormatError('ZIP 書庫の中身の大きさが記録と合いません (' + entry.name + ')。');
        throw ZipReader._tooLarge(entry);
      }
      if (entry.uSize > 0 && res9.length !== entry.uSize) throw new FormatError('ZIP 書庫の中身の大きさが記録と合いません (' + entry.name + ')。');
      ZipReader._checkCrc(res9, entry);
      return res9;
    }
    // 【追加 0.12102】BZip2・LZMA・Zstandard・XZ・PPMd は、7z の部品の展開器を使う (common/sevenz が otherDecoder に入れる。
    // その部品を持たない Worker (CAD・TIFF) では今までどおり断る)
    if (Object.hasOwn(ZIP_OTHER_METHODS, method) && ZipReader.otherDecoder) {
      let limitN = Math.min(entry.uSize > 0 ? entry.uSize : ZIP_UNKNOWN_SIZE_BYTES, ZIP_EXPAND_BYTES);
      if (maxBytes > 0) limitN = Math.min(limitN, maxBytes + 1);
      const wholeN = !(want > 0);
      const { st, out } = await ZipReader.otherDecoder(method, raw, entry.uSize, wholeN ? limitN + 1 : Math.min(want, limitN));
      if (st === 3) throw new UserError('ZIP 書庫の中身を展開できませんでした。メモリーが足りないかもしれません (' + entry.name + ')。');
      if (st === 1) throw new FormatError('ZIP 書庫の中身が壊れているか、途中で切れていて展開できません (' + entry.name + ')。');
      if (!wholeN) return out;
      if (maxBytes > 0 && out.length > maxBytes) throw ZipReader._tooLarge(entry);
      if (out.length > limitN) {
        if (entry.uSize > 0 && entry.uSize <= ZIP_EXPAND_BYTES) throw new FormatError('ZIP 書庫の中身の大きさが記録と合いません (' + entry.name + ')。');
        throw ZipReader._tooLarge(entry);
      }
      if (entry.uSize > 0 && out.length !== entry.uSize) throw new FormatError('ZIP 書庫の中身の大きさが記録と合いません (' + entry.name + ')。');
      ZipReader._checkCrc(out, entry);
      return out;
    }
    if (method !== 8) {
      throw new UserError('未対応の ZIP 圧縮方式です (method=' + method + (Object.hasOwn(ZIP_OTHER_METHODS, method) ? ' ' + ZIP_OTHER_METHODS[method] : '') + ')。' +
        '対応しているのは 無圧縮・Deflate・Deflate64・BZip2・LZMA・Zstandard・XZ・PPMd です (図面・画像の中の ZIP は 無圧縮・Deflate・Deflate64 だけです)。');   // 【変更 0.12102】
    }
    // 【追加 0.9401】Deflate は rust/kernels の zip_inflate だけで展開する (0.9400 までの DecompressionStream の道は消した。凍結は tests/unit/ref/zip-inflate-ts.ts)
    // 【追加 0.12245】大きな中身は、本体の外 (bigInflater。app/delivery/zip-inflate-off が入れる) で展開する。展開は途中で手を離せず、
    // 133 MB の中身 1 件で画面が 0.84 秒、上限の 1 GB では数秒止まった (速さのレビュー 4 巡目 セット 8)。入れていない所 (Worker・試験) は今までどおり
    if (ZipReader.bigInflater && (raw.length >= ZIP_OFF_MAIN_PACKED || entry.uSize >= ZIP_OFF_MAIN_BYTES)) {
      const r = await ZipReader.bigInflater(raw, entry, want, maxBytes);
      if (r) return r;
    }
    return ZipReader._inflateKernels(raw, entry, want, maxBytes);
  }
  /* 【追加 0.12245】大きな Deflate の中身を本体の外で展開する口。結果・誤りは _inflateKernels と同じ。null = 外では展開できなかった (この場で展開する) */
  static bigInflater: ((raw: Uint8Array, entry: ZipEntry, want: number, maxBytes: number) => Promise<Uint8Array | null>) | null = null;
  /*
   * 【追加 0.9401】Deflate を rust/kernels の zip_inflate (【変更 0.9951】zlib-rs。壊れの見分けは zlib と同じ) で展開する。
   * 上限・大きさの記録・CRC の確かめと誤りの文は 0.9400 までの DecompressionStream の道 (凍結 tests/unit/ref/zip-inflate-ts.ts) と同じ。
   * 部品は本体と、本体が部品を渡す Worker (CAD・TIFF) で使える。部品の中で止まった (メモリーが足りないなど) ときは展開できない知らせ
   */
  static _inflateKernels(raw: Uint8Array, entry: ZipEntry, want: number, maxBytes: number): Uint8Array {
    let limit = Math.min(entry.uSize > 0 ? entry.uSize : ZIP_UNKNOWN_SIZE_BYTES, ZIP_EXPAND_BYTES);
    if (maxBytes > 0) limit = Math.min(limit, maxBytes + 1);
    const whole = !(want > 0);
    const cap = whole ? limit + 1 : Math.min(want, limit);
    // 先に取る器: 書庫に書かれた大きさ。ただし圧縮したデータの量から有り得る分と 64 MB まで (偽の大きさで大きく取らない。0.216・0.217 と同じ)
    const hint = entry.uSize > 0 ? Math.min(cap, raw.length * 1032 + 1024, ZIP_FIRST_ALLOC_BYTES) : 0;
    // 0.9400 までの内蔵の展開は、渡したデータを終わりまで展開してから読ませていた (先頭だけ読むときも、cap の先の壊れで誤りになった)。
    // 同じ結果にするため、部品も終わりまで展開する (上限は展開の上限 ZIP_EXPAND_BYTES の 1 バイト先まで)。
    // 入力が途中で終わる・流れの後ろに余分なバイトがあるのは、内蔵の展開では流れを閉じたときの誤りなので、cap まで読めていれば誤りにしない
    let r: { st: number; out: Uint8Array; used: number };
    try {
      r = withKernels((k, put) => {
        const p = put(raw);
        const st = k.zip_inflate(p.ptr, p.len, hint, ZIP_EXPAND_BYTES + 1);
        const used = k.consumed() >>> 0;
        let out = new Uint8Array(0);
        if (st === 1) k.result_clear();
        else {
          const ptr = k.result_ptr() >>> 0, n = Math.min(k.result_len() >>> 0, cap);
          out = new Uint8Array(n);
          out.set(new Uint8Array(k.memory.buffer, ptr, n));
          k.result_clear();
        }
        return { st, out, used };
      });
    } catch (e) {
      throw new UserError('ZIP 書庫の中身を展開できませんでした。メモリーが足りないかもしれません (' + entry.name + ')。', { cause: e });
    }
    const broken = () => new FormatError('ZIP 書庫の中身が壊れているか、途中で切れていて展開できません (' + entry.name + ')。');   // 中身を展開できないときの知らせ
    if (r.st === 1) throw broken();
    const res = r.out, len = res.length;
    if (len < cap && (r.st === 3 || (r.st === 0 && r.used < raw.length))) throw broken();
    if (!whole) return res;
    if (maxBytes > 0 && len > maxBytes) throw ZipReader._tooLarge(entry);
    if (len > limit) {
      if (entry.uSize > 0 && entry.uSize <= ZIP_EXPAND_BYTES) throw new FormatError('ZIP 書庫の中身の大きさが記録と合いません (' + entry.name + ')。');
      throw ZipReader._tooLarge(entry);
    }
    if (entry.uSize > 0 && len !== entry.uSize) throw new FormatError('ZIP 書庫の中身の大きさが記録と合いません (' + entry.name + ')。');
    ZipReader._checkCrc(res, entry);
    return res;
  }
  /* 【追加 0.9591】中身が壊れている・切れているときに、頭から展開できた所までを返す (大きさ・CRC は確かめない。maxBytes まで)。
   *  無圧縮と Deflate だけ。暗号化したものは断る。使う側は「壊れていて読めた所まで」と知らせる (DWF の W2D: 途中で止まっても前の図形は正しい) */
  static async extractPrefix(buffer: ArrayBuffer, entry: ZipEntry, maxBytes: number): Promise<Uint8Array> {
    if (entry.encrypted) throw new UserError('暗号化された ZIP 書庫は開けません。');
    const dv = new DataView(buffer), u8 = new Uint8Array(buffer);
    if (!(Number.isSafeInteger(entry.lho) && Number.isSafeInteger(entry.cSize) && entry.lho >= 0 && entry.cSize >= 0) ||
      entry.lho + 30 > u8.length || dv.getUint32(entry.lho, true) !== 0x04034b50) return new Uint8Array(0);
    const start = entry.lho + 30 + dv.getUint16(entry.lho + 26, true) + dv.getUint16(entry.lho + 28, true);
    if (start > u8.length) return new Uint8Array(0);
    const raw = u8.subarray(start, Math.min(u8.length, start + entry.cSize));
    if (entry.method === 0) return raw.slice(0, Math.min(raw.length, maxBytes));
    if (entry.method !== 8 || typeof DecompressionStream === 'undefined') return new Uint8Array(0);
    const ds = new DecompressionStream('deflate-raw');
    const w = ds.writable.getWriter();
    const quiet = (e: unknown) => ignored('書き込み側の失敗は読み側で分かる (壊れた所で止める)', e);   // 書き込み側の失敗を見なかったことにする
    w.write(raw as Uint8Array<ArrayBuffer>).catch(quiet); w.close().catch(quiet);
    const r = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let len = 0;
    for (;;) {
      let s: ReadableStreamReadResult<Uint8Array>;
      try { s = await r.read(); } catch { break; }   // 壊れた所・切れた所で止める (そこまでの分は返す)
      if (s.done) break;
      const k = Math.min(s.value.length, maxBytes - len);
      chunks.push(k === s.value.length ? s.value : s.value.subarray(0, k));
      len += k;
      if (len >= maxBytes) { try { await r.cancel(); } catch { /* 止めるだけ */ } break; }
    }
    const out = new Uint8Array(len);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  }
  // 【追加 0.1118】合言葉が違うときの例外 (呼び出し側は badPassword で見分ける)
  static _badPassword(entry: ZipEntry) {
    return Object.assign(new UserError('合言葉 (パスワード) が違います (' + entry.name + ')。'), { badPassword: true });
  }
  /* 【追加 0.1118】合言葉が、暗号化した 1 件に合うかを確かめる (中身は解かない。AES は鍵を作るので少し時間がかかる) */
  static async checkPassword(blob: Blob, entry: ZipEntry, password: string): Promise<boolean> {
    if (!entry.encrypted) return true;
    const hd = new DataView(await blob.slice(entry.lho, entry.lho + 30).arrayBuffer());
    if (hd.byteLength < 30 || hd.getUint32(0, true) !== 0x04034b50) return false;
    const start = entry.lho + 30 + hd.getUint16(26, true) + hd.getUint16(28, true);
    const pw = passwordBytes(password);
    if (entry.aes) {
      const sl = [0, 8, 12, 16][entry.aes.strength] || 16;
      const head = new Uint8Array(await blob.slice(start, start + sl + 2).arrayBuffer());
      return aesCheck(new Uint8Array([...head, ...new Uint8Array(10)]), entry.aes, pw);
    }
    if (entry.method === 99) return false;
    const head = new Uint8Array(await blob.slice(start, start + 12).arrayBuffer());
    const check = [(entry.crc ?? 0) >>> 24];
    if (hd.getUint16(6, true) & 0x8) check.push(hd.getUint8(11));
    return zipCryptoCheck(head, pw, check);
  }
  // 【追加 0.650】中身が大きすぎるときの例外 (呼び出し側は tooLarge で見分ける)
  static _tooLarge(entry: ZipEntry) {
    return Object.assign(new UserError('ZIP 書庫の中身が大きすぎます (' + entry.name + ')。'), { tooLarge: true });
  }
  // 【追加 0.650】中央ディレクトリの CRC-32 と合わなければ壊れているとする (X01)
  static _checkCrc(u8: Uint8Array, entry: ZipEntry) {
    if (typeof entry.crc !== 'number') return;
    // 【変更 0.819】記録が 0 のものも中身の CRC を計算して確かめる (CRC-32 の 0 は正しい値にもなりうる)。合わなければ、CRC を書かない作り手の
    // 書庫かもしれないので開くのは続け、onCrcZero で知らせる。0.766 までは 0 を確かめず、CRC が 0 の中身の同じ長さの破損を黙って返した
    // (0.758 のレビューの ZIP ゼロ CRC。知らせて開くのを続けるのは作者の判断)。0 以外で合わないときは今までどおり壊れているとする
    const c = crc32(u8);
    if (entry.crc === 0) { if (c !== 0) ZipReader._crcZero(entry.name); return; }
    if (c !== entry.crc) throw new FormatError('ZIP 書庫の中身が壊れています (CRC が合いません: ' + entry.name + ')。');
  }
  /* 【追加 0.819】記録の CRC が 0 で中身と合わないときに呼ぶ (画面は札、CAD の Worker は読み取りの注意にする)。無ければコンソールに出す */
  static onCrcZero: ((name: string) => void) | null = null;
  static _crcZero(name: string) {   // CRC の欄が 0 のファイルを知らせる
    if (ZipReader.onCrcZero) { try { ZipReader.onCrcZero(name); } catch (e) { console.warn(e); } }
    else console.warn(ZipReader.crcZeroText(name));
  }
  static crcZeroText(name: string) { return 'ZIP 書庫の「' + name + '」は CRC が 0 と記録され、中身と合いません (壊れているかもしれません)'; }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.692】【変更 0.9962】DOS の日時 (部品が確かめた年・月・日・時・分・秒) を、この PC の時刻のミリ秒に (時刻帯が無いので)
  static _dosTime(y: number, mo: number, d: number, h: number, mi: number, sec: number): number | undefined {
    const dt = new Date(y, mo - 1, d, h, mi, sec);
    // 【修正 0.769】月の末日を超える日 (2 月 31 日など) は、繰り上がった日付にせず読めないとする (0.692 のレビューの 692-L1)
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return undefined;
    const t = dt.getTime();
    return Number.isFinite(t) ? t : undefined;
  }
  // -------------------------------------------------------------------------------------------------

}
