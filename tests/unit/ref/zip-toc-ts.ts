// 【追加 0.9962】0.9961 までの src/common/zip.ts をそのまま凍結した (rust/kernels の zip_toc.rs と突き合わせる試験 tests/unit/wasm-kernels-9962.test.ts が使う)。
// import の位置だけ直し、0.9961 までの zip-crypto.ts の aesInfoOf をこの中に写した。直さない。
import { FormatError, UserError } from '../../../src/common/errors';   // 【追加 0.563】
import { ZIP_CENTRAL_BYTES, ZIP_ENTRIES, ZIP_EXPAND_BYTES, ZIP_FIRST_ALLOC_BYTES, ZIP_READ_WINDOW_BYTES, ZIP_UNKNOWN_SIZE_BYTES } from '../../../src/common/limits';   // 【変更 0.516】上限は台帳から
import { aesCheck, aesDecrypt, passwordBytes, zipCryptoCheck, zipCryptoDecrypt } from '../../../src/common/archive/crypto';   // 【追加 0.1118】
import { sjisStrict, textDecoder, utf8LooksLikeSjisKana } from '../../../src/common/text/encoding';   // 【追加 0.2501】
import type { AesInfo } from '../../../src/common/archive/crypto';
import { inflate64 } from '../../../src/common/archive/inflate64';   // 【追加 0.1118】
import { crc32 } from '../../../src/common/archive/crc32';   // 【追加 0.1514】
import { withKernels } from '../../../src/common/wasm/kernels';   // 【追加 0.9401】Deflate の展開
import { ignored } from '../../../src/common/ignore';   // 【追加 0.9591】
// =================================================================================================
// 【追加 0.441】ZIP 書庫の読み取り (中央ディレクトリの一覧・ZIP64・範囲の確かめ・展開)。
// 0.440 までは CAD の SxfZipReader (cad-engine/07-sxf-zip.ts) の中にあり、Office (OOXML の器) もそれを使っていた。
// 書庫の扱いを 1 か所にし、Office が CAD の読み取りに頼らないよう、中身はそのままここへ移した。
// SFZ・P2Z の中のどのファイルを SFC・P21 として読むかは、今までどおり SxfZipReader の役目。
// ほかの分野 (app・office-core・cad-engine) を import しない (tools/deps-check.mjs で見張る)。
//
// 【変更 0.9401】Deflate は rust/kernels の zip_inflate (libdeflate と同じ作り、壊れの見分けは zlib と同じ) だけで展開する
// (作者の依頼「ZIP の展開も Rust/WebAssembly に移す」2026-12-18)。0.9400 までは DecompressionStream('deflate-raw') に任せていた。
// 展開の直しは Rust の 1 か所 (rust/kernels/src/zip_inflate.rs) で済む。Deflate64 はまだ common/archive/inflate64 (TS)。
// =================================================================================================
/** ZIP の中央ディレクトリの 1 件 (【追加 0.309】型) */
export interface ZipEntry { name: string; method: number; cSize: number; uSize: number; lho: number; encrypted: boolean; crc?: number; mtime?: number;
  /** 【追加 0.1118】WinZip の AES (方式 99) のときの拡張フィールド 0x9901 の中身 */
  aes?: AesInfo | null;
  /** 【追加 0.1118】暗号化した中身を解く合言葉 (利用者が入れたもの。呼ぶ側が付ける。保存しない) */
  password?: string;
  /** 【追加 0.9591】書庫の終わりで切れた中身 (salvageEntries の withPartial)。extract では読めず、extractPrefix で頭から読めた所までを取る */
  partial?: boolean; }   // crc: 【追加 0.650】中央ディレクトリの CRC-32。mtime: 【追加 0.692】中身の更新日時 (ミリ秒。読めなければ無し)
// 【追加 0.692】CP437 (ZIP の決まりで、UTF-8 の印の無い名前の既定の文字コード) の 0x80〜0xFF
const CP437_HI = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
export function cp437(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i] < 0x80 ? String.fromCharCode(b[i]) : CP437_HI[b[i] - 0x80];
  return s;
}
/** 【追加 0.650】目次の一覧。omitted は、件数の上限 (ZIP_ENTRIES) を超えて読まなかった件数 (0.640 までは黙って捨てていた。X03) */
// 【追加 0.704】broken は、目次が途中で壊れていて (識別子が違う・途中で切れている) 読めなかった件数 (終端の件数との差)
// 【追加 0.8441】cut は、終端レコードが無い (後ろが欠けた) 書庫を頭からたどって拾った一覧であること (ZipReader._salvageLocal)
export type ZipEntryList = ZipEntry[] & { omitted?: number; broken?: number; cut?: boolean };
/** 【追加 0.2101】extractOfBlobWindow が持つ、書庫の読んだ範囲 (start から buf の長さ分) */
export interface ZipWindow { start: number; buf: ArrayBuffer | null }
// 【追加 0.650】CRC-32。全体を取り出したときに中身が壊れていないかを確かめる (X01)。【変更 0.1514】計算は common/crc32

export class ZipReader {
  // -------------------------------------------------------------------------------------------------
  // 中央ディレクトリを読んで、書庫に入っているファイルの一覧を返す。
  // (ローカルヘッダを頭から舐めるやり方は、データ記述子付きの書庫で
  //  サイズが 0 になっていて追えないことがあるため使わない)
  static listEntries(buffer: ArrayBuffer): ZipEntryList {
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    const eocd = ZipReader._findEocd(u8);
    if (eocd < 0) throw new FormatError('ZIP 書庫として読めませんでした (終端レコードがありません)。');
    let count = dv.getUint16(eocd + 10, true);
    let cdOff = dv.getUint32(eocd + 16, true);
    const cdSize = dv.getUint32(eocd + 12, true);
    // ZIP64: 0xFFFFFFFF は「本当の値は ZIP64 側にある」の合図
    if (cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF || count === 0xFFFF) {
      const loc = ZipReader._findZip64Locator(u8, eocd);
      if (loc < 0) throw new UserError('ZIP64 の書庫は読めませんでした。');
      const z64 = Number(dv.getBigUint64(loc + 8, true));
      if (!(z64 >= 0 && z64 + 56 <= u8.length) || dv.getUint32(z64, true) !== 0x06064b50) throw new UserError('ZIP64 の書庫は読めませんでした。');   // 【変更 0.825】位置が書庫の外なら同じ案内
      count = Number(dv.getBigUint64(z64 + 32, true));   // 【追加 0.650】ZIP64 の件数も読む (Blob の側と揃える。X03)
      cdOff = Number(dv.getBigUint64(z64 + 48, true));
    }
    return ZipReader._readCentral(u8, dv, cdOff, count);
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.537】目次 (中央ディレクトリ) の 1 件ずつを読む。listEntries (全体が手元にあるとき) と、
  // 大きな書庫を丸ごと読まずに目次だけ取り出す listEntriesOfBlob が共有する (中身は 0.536 までの listEntries のまま)。
  static _readCentral(u8: Uint8Array, dv: DataView, cdOff: number, count: number): ZipEntryList {
    const out: ZipEntryList = [];
    // 【変更 0.692】名前は全部を読んでから文字コードを決める (下の nameOf)。UTF-8 の印の無い名前は、0.653 までは
    // いつも Shift_JIS で読み、CP437 (英語版 Windows などの ZIP) の é などが化け、化けた名前どうしがぶつかって片方を開かなかった (0.653 のレビューの X45)
    const raws: { bytes: Uint8Array; utf8: boolean; uni: string | null }[] = [];
    let p = cdOff;
    for (let i = 0; i < ZIP_ENTRIES && p + 46 <= u8.length; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      let cSize = dv.getUint32(p + 20, true);
      let uSize = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const cmtLen = dv.getUint16(p + 32, true);
      const crc = dv.getUint32(p + 16, true);   // 【追加 0.650】
      let lho = dv.getUint32(p + 42, true);
      const nameBytes = u8.subarray(p + 46, p + 46 + nameLen);
      const extra = { at: p + 46 + nameLen, len: Math.max(0, Math.min(extraLen, u8.length - (p + 46 + nameLen))) };
      raws.push({ bytes: nameBytes, utf8: (flags & 0x800) !== 0, uni: ZipReader._unicodePath(u8, dv, extra.at, extra.len, nameBytes) });
      const name = '';   // 名前は後で入れる
      // 【追加 0.692】中身ごとの更新日時 (拡張の時刻があればそれ、無ければ DOS の日時)。0.653 までは書庫自体の日時をすべてに付けていた (X49)
      const mtime = ZipReader._mtime(dv, dv.getUint16(p + 12, true), dv.getUint16(p + 14, true), extra.at, extra.len);
      // ZIP64 の拡張フィールドから本当のサイズ・位置を拾う
      if (cSize === 0xFFFFFFFF || uSize === 0xFFFFFFFF || lho === 0xFFFFFFFF) {
        // 【修正 0.825】書庫の中に収まるよう切り詰めた長さ (extra.len) を渡す。0.824 までは記録の長さのままで、末尾が切れた壊れた書庫で
        // 「Offset is outside the bounds of the DataView」という英語のエラーになった (後ろが欠けた成果品の案内にならなかった)
        const ex = ZipReader._zip64Extra(dv, extra.at, extra.len);
        if (ex) {
          if (uSize === 0xFFFFFFFF && ex.length > 0) uSize = ex.shift() ?? uSize;
          if (cSize === 0xFFFFFFFF && ex.length > 0) cSize = ex.shift() ?? cSize;
          if (lho === 0xFFFFFFFF && ex.length > 0) lho = ex.shift() ?? lho;
        }
      }
      const encrypted = (flags & 0x1) !== 0;
      const aes = encrypted && method === 99 ? aesInfoOf(u8.subarray(extra.at, extra.at + extra.len)) : null;   // 【追加 0.1118】
      out.push({ name, method, cSize, uSize, lho, encrypted, crc, mtime, ...(aes ? { aes } : {}) });
      p += 46 + nameLen + extraLen + cmtLen;
      if (out.length >= count && count > 0) break;
    }
    // 【追加 0.692】UTF-8 の印の無い名前の文字コードを書庫ごとに決める: どれも Shift_JIS として正しく読めれば Shift_JIS (日本語 Windows の ZIP)、
    // 1 つでも読めなければ CP437 (ZIP の決まりの既定)。Info-ZIP の Unicode Path (名前の CRC が合うもの) があればそれを使う
    // 【変更 0.948】印が無くても、どれも UTF-8 として正しく読めれば UTF-8 とみなす (macOS の「圧縮」は印を付けずに UTF-8 で書く)。
    // 0.946 までは Shift_JIS として読み、写真 が 蜀咏悄 のように化けた。Shift_JIS の日本語の名前が UTF-8 として全部正しく読めることは、まず無い
    ZipReader._nameAll(raws, out);
    // 【追加 0.650】上限まで読んで、まだ目次が続いていれば、読まなかった件数を返す (X03)
    if (out.length >= ZIP_ENTRIES && p + 4 <= u8.length && dv.getUint32(p, true) === 0x02014b50) out.omitted = count > out.length ? count - out.length : 1;
    // 【追加 0.704】上限より前に、終端の件数に届かずに目次が終わったら (途中の識別子が違う・固定長の頭が切れている)、足りない件数を返す。
    // 0.701 までは読めた分だけを黙って返し、後ろのファイルが欠けた成果品を知らせずに開いた (0.701 のレビューの ZIP 目次の途中破損)
    else if (!out.omitted && count > out.length && out.length < ZIP_ENTRIES) out.broken = count - out.length;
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
  static salvageEntries(buffer: ArrayBuffer, withPartial = false): ZipEntryList {
    const u8 = new Uint8Array(buffer);
    if (ZipReader._findEocd(u8) >= 0) return [];
    return ZipReader._salvageLocal(u8, new DataView(buffer), withPartial);
  }
  static _salvageLocal(u8: Uint8Array, dv: DataView, withPartial = false): ZipEntryList {
    const out: ZipEntryList = [];
    const raws: { bytes: Uint8Array; utf8: boolean; uni: string | null }[] = [];
    let p = 0;
    while (out.length < ZIP_ENTRIES && p + 30 <= u8.length && dv.getUint32(p, true) === 0x04034b50) {
      const flags = dv.getUint16(p + 6, true), method = dv.getUint16(p + 8, true);
      let crc = dv.getUint32(p + 14, true), cSize = dv.getUint32(p + 18, true), uSize = dv.getUint32(p + 22, true);
      const nameLen = dv.getUint16(p + 26, true), extraLen = dv.getUint16(p + 28, true);
      const data = p + 30 + nameLen + extraLen;
      if (data > u8.length) break;
      let next: number, partial = false;
      if (flags & 0x8) {
        let q = data, hit = -1;
        while (q + 16 <= u8.length) {
          q = u8.indexOf(0x50, q);
          if (q < 0 || q + 16 > u8.length) break;
          if (u8[q + 1] === 0x4B && u8[q + 2] === 0x07 && u8[q + 3] === 0x08 && dv.getUint32(q + 8, true) === q - data) { hit = q; break; }
          q++;
        }
        if (hit < 0) {
          if (!withPartial) break;
          partial = true; cSize = u8.length - data; uSize = 0; next = u8.length;
        } else { cSize = hit - data; crc = dv.getUint32(hit + 4, true); uSize = dv.getUint32(hit + 12, true); next = hit + 16; }
      } else {
        if (cSize === 0xFFFFFFFF || uSize === 0xFFFFFFFF) break;
        next = data + cSize;
        if (next > u8.length) {
          if (!withPartial) break;
          partial = true; cSize = u8.length - data; next = u8.length;
        }
      }
      const nameBytes = u8.subarray(p + 30, p + 30 + nameLen);
      const extra = { at: p + 30 + nameLen, len: extraLen };
      raws.push({ bytes: nameBytes, utf8: (flags & 0x800) !== 0, uni: ZipReader._unicodePath(u8, dv, extra.at, extra.len, nameBytes) });
      const mtime = ZipReader._mtime(dv, dv.getUint16(p + 10, true), dv.getUint16(p + 12, true), extra.at, extra.len);
      const encrypted = (flags & 0x1) !== 0;
      const aes = encrypted && method === 99 ? aesInfoOf(u8.subarray(extra.at, extra.at + extra.len)) : null;
      out.push({ name: '', method, cSize, uSize, lho: p, encrypted, crc, mtime, ...(aes ? { aes } : {}), ...(partial ? { partial } : {}) });
      p = next;
      if (partial) break;
    }
    ZipReader._nameAll(raws, out);
    if (out.length) out.cut = true;
    return out;
  }
  // 【変更 0.8441】名前の文字コードの決め方を、目次から読むときと頭からたどるときで共有する (中身は 0.8431 までの _readCentral のまま)
  static _nameAll(raws: { bytes: Uint8Array; utf8: boolean; uni: string | null }[], out: ZipEntry[]) {
    const legacy = raws.filter(r => !r.utf8 && !r.uni && r.bytes.some(b => b >= 0x80));
    const allOk = (label: string) => legacy.every(r => { try { textDecoder(label, true).decode(r.bytes); return true; } catch { return false; } });   // 【変更 0.5631】読み手は使い回す
    // 【変更 0.2501】どれも UTF-8 として読めても、どれも Shift_JIS の半角カナの見間違いらしい (「ﾃｽ」C3 BD →「ý」、common/text-encoding の
    // utf8LooksLikeSjisKana) ときは Shift_JIS (文字コード判別の OSS との突き合わせの P7)
    const sjisAll = legacy.length > 0 && legacy.every(r => sjisStrict(r.bytes) !== null);
    const kanaLike = sjisAll && legacy.every(r => utf8LooksLikeSjisKana(textDecoder('utf-8').decode(r.bytes)));
    const utf8 = legacy.length > 0 && allOk('utf-8') && !kanaLike;
    const sjis = !utf8 && allOk('shift_jis');
    raws.forEach((r, i) => { out[i].name = r.uni ?? (r.utf8 || utf8 ? ZipReader._decodeName(r.bytes, true) : sjis ? ZipReader._decodeName(r.bytes, false) : cp437(r.bytes)); });
  }
  // -------------------------------------------------------------------------------------------------
  // 【追加 0.537】書庫のファイル (Blob) を丸ごと読まずに、末尾と目次だけ読んで一覧を返す (納品 ZIP は数百 MB〜数 GB になる)。
  // 1 件ずつ取り出すのは extractOfBlob。
  static async listEntriesOfBlob(blob: Blob): Promise<ZipEntryList> {
    const size = blob.size;
    const tailLen = Math.min(size, 0xFFFF + 22 + 8192);   // 終端レコード + コメントの最大 + ZIP64 の記録の分
    const tailStart = size - tailLen;
    const tail = new Uint8Array(await blob.slice(tailStart).arrayBuffer());
    const tdv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    const eocd = ZipReader._findEocd(tail);
    if (eocd < 0) throw new FormatError('ZIP 書庫として読めませんでした (終端レコードがありません)。');
    let count = tdv.getUint16(eocd + 10, true);
    let cdSize = tdv.getUint32(eocd + 12, true);
    let cdOff = tdv.getUint32(eocd + 16, true);
    if (cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF || count === 0xFFFF) {
      const loc = ZipReader._findZip64Locator(tail, eocd);
      if (loc < 0) throw new UserError('ZIP64 の書庫は読めませんでした。');
      const z64 = Number(tdv.getBigUint64(loc + 8, true));
      let rec: DataView;
      // 【修正 0.874】(0.848 のレビュー D6) 位置が書庫の外なら、全体を読む側 (0.825) と同じ案内にする。0.873 までは DataView の RangeError が
      // そのまま出て、「ビューワの不具合かもしれません」の扱いになった
      if (!(Number.isSafeInteger(z64) && z64 >= 0 && z64 + 56 <= size)) throw new UserError('ZIP64 の書庫は読めませんでした。');
      if (z64 >= tailStart) rec = new DataView(tail.buffer, tail.byteOffset + (z64 - tailStart), 56);
      else rec = new DataView(await blob.slice(z64, z64 + 56).arrayBuffer());
      if (rec.getUint32(0, true) !== 0x06064b50) throw new UserError('ZIP64 の書庫は読めませんでした。');
      count = Number(rec.getBigUint64(32, true));
      cdSize = Number(rec.getBigUint64(40, true));
      cdOff = Number(rec.getBigUint64(48, true));
    }
    if (!(Number.isSafeInteger(cdOff) && Number.isSafeInteger(cdSize) && cdOff >= 0 && cdSize >= 0 && cdOff + cdSize <= size) || cdSize > ZIP_CENTRAL_BYTES) {
      throw new FormatError('ZIP 書庫の目次の位置か大きさが正しくありません。');
    }
    const cd = new Uint8Array(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
    return ZipReader._readCentral(cd, new DataView(cd.buffer, cd.byteOffset, cd.byteLength), 0, count);
  }
  // 【追加 0.537】目次の 1 件を、書庫のファイル (Blob) から必要な範囲だけ読んで展開する。want・maxBytes は extract と同じ
  // 【変更 0.2101】at を渡すと、中身のデータが書庫の何バイト目から始まるかを at.data に入れる (無圧縮の中身を写さずに書庫の一部として扱うため)
  static async extractOfBlob(blob: Blob, entry: ZipEntry, want = 0, maxBytes = 0, at?: { data: number }): Promise<Uint8Array> {
    const bad = () => new FormatError('ZIP 書庫が途中で切れているか、中身の大きさの記録が正しくありません。');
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
      const head = end - entry.cSize, cRead = Math.min(entry.cSize, entry.method === 0 ? want : want * 8 + 65536);
      const part = await blob.slice(entry.lho, head + cRead).arrayBuffer();
      return ZipReader.extract(part, { ...entry, lho: 0, cSize: cRead }, want, maxBytes);
    }
    const buf = await blob.slice(entry.lho, end).arrayBuffer();
    return ZipReader.extract(buf, { ...entry, lho: 0 }, want, maxBytes);
  }
  /** 【追加 0.2101】中身を 1 件ずつ取り出すとき、書庫の続きを ZIP_READ_WINDOW_BYTES ずつまとめて読み (win に持つ)、そこに収まる中身は読み直さずに
   *  取り出す (42 回目のレビュー R3)。0.2091 までは 1 件ごとに頭 30 バイトと中身の 2 回ずつ書庫を読み、小さな写真が数千枚の ZIP では
   *  読みの待ちが展開の大半だった。収まらない大きな中身・頭がおかしいもの・書庫の外を指すものは extractOfBlob に任せる (確かめと誤りの文は同じ) */
  static async extractOfBlobWindow(blob: Blob, entry: ZipEntry, win: ZipWindow, maxBytes = 0, at?: { data: number }): Promise<Uint8Array> {
    const W = ZIP_READ_WINDOW_BYTES;
    if (!(Number.isSafeInteger(entry.lho) && Number.isSafeInteger(entry.cSize) && entry.lho >= 0 && entry.cSize >= 0) ||
      entry.cSize > W / 2 || entry.lho + 30 > blob.size) return ZipReader.extractOfBlob(blob, entry, 0, maxBytes, at);
    // has は a〜b が読み込んだ窓の中にあるか。load は項目の頭から窓の大きさ W だけ読み直す
    const has = (a: number, b: number) => !!win.buf && a >= win.start && b <= win.start + win.buf.byteLength;
    const load = async () => { win.start = entry.lho; win.buf = null; win.buf = await blob.slice(entry.lho, Math.min(blob.size, entry.lho + W)).arrayBuffer(); };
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
    if (method !== 8) {
      throw new UserError('未対応の ZIP 圧縮方式です (method=' + method + ')。' +
        '対応しているのは 無圧縮・Deflate・Deflate64 です。');   // 【変更 0.1118】Deflate64
    }
    // 【追加 0.9401】Deflate は rust/kernels の zip_inflate だけで展開する (0.9400 までの DecompressionStream の道は消した。凍結は tests/unit/ref/zip-inflate-ts.ts)
    return ZipReader._inflateKernels(raw, entry, want, maxBytes);
  }
  /**
   * 【追加 0.9401】Deflate を rust/kernels の zip_inflate (libdeflate と同じ作り。壊れの見分けは zlib と同じ) で展開する。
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
    const broken = () => new FormatError('ZIP 書庫の中身が壊れているか、途中で切れていて展開できません (' + entry.name + ')。');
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
  /** 【追加 0.9591】中身が壊れている・切れているときに、頭から展開できた所までを返す (大きさ・CRC は確かめない。maxBytes まで)。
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
    const quiet = (e: unknown) => ignored('書き込み側の失敗は読み側で分かる (壊れた所で止める)', e);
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
  /** 【追加 0.1118】合言葉が、暗号化した 1 件に合うかを確かめる (中身は解かない。AES は鍵を作るので少し時間がかかる) */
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
  /** 【追加 0.819】記録の CRC が 0 で中身と合わないときに呼ぶ (画面は札、CAD の Worker は読み取りの注意にする)。無ければコンソールに出す */
  static onCrcZero: ((name: string) => void) | null = null;
  static _crcZero(name: string) {
    if (ZipReader.onCrcZero) { try { ZipReader.onCrcZero(name); } catch (e) { console.warn(e); } }
    else console.warn(ZipReader.crcZeroText(name));
  }
  static crcZeroText(name: string) { return 'ZIP 書庫の「' + name + '」は CRC が 0 と記録され、中身と合いません (壊れているかもしれません)'; }
  // -------------------------------------------------------------------------------------------------
  static _findEocd(u8: Uint8Array) {
    // 終端レコードは末尾にある。コメントは最大 65535 バイトなので
    // 末尾 64KB + 22 バイトだけ見れば足りる。
    // 【変更 0.692】コメントの長さがちょうどファイルの終わりまでになる候補を採る。0.653 までは後ろから最初に見つけた印を採り、
    // 書庫のコメントの中に終端の印があると、それを終端として中身 0 件と読んでいた (0.653 のレビューの X46)。合う候補が無ければ今までどおり最初の候補
    const min = Math.max(0, u8.length - (0xFFFF + 22));
    let first = -1;
    for (let i = u8.length - 22; i >= min; i--) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4B && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) {
        if (i + 22 + (u8[i + 20] | (u8[i + 21] << 8)) === u8.length) return i;
        if (first < 0) first = i;
      }
    }
    return first;
  }
  // 【追加 0.692】Info-ZIP の Unicode Path (0x7075)。版 1 で、元の名前の CRC-32 が合えば UTF-8 の名前を返す
  static _unicodePath(u8: Uint8Array, dv: DataView, off: number, len: number, raw: Uint8Array): string | null {
    for (let q = off; q + 4 <= off + len;) {
      const id = dv.getUint16(q, true), size = dv.getUint16(q + 2, true);
      if (id === 0x7075 && size >= 5 && q + 4 + size <= off + len && u8[q + 4] === 1 && dv.getUint32(q + 5, true) === crc32(raw)) {
        try { return new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(q + 9, q + 4 + size)); } catch { return null; }
      }
      q += 4 + size;
    }
    return null;
  }
  // 【追加 0.692】更新日時 (ミリ秒)。拡張の時刻 (0x5455 の更新時刻。UTC) があればそれ、無ければ DOS の日時 (時刻帯が無いので、この PC の時刻として読む)
  static _mtime(dv: DataView, time: number, date: number, off: number, len: number): number | undefined {
    for (let q = off; q + 4 <= off + len;) {
      const id = dv.getUint16(q, true), size = dv.getUint16(q + 2, true);
      if (id === 0x5455 && size >= 5 && q + 4 + size <= off + len && (dv.getUint8(q + 4) & 1)) return dv.getUint32(q + 5, true) * 1000;
      q += 4 + size;
    }
    const y = 1980 + (date >> 9), mo = (date >> 5) & 15, d = date & 31, h = time >> 11, mi = (time >> 5) & 63, sec = (time & 31) * 2;
    if (!date || mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || sec > 59) return undefined;
    const dt = new Date(y, mo - 1, d, h, mi, sec);
    // 【修正 0.769】月の末日を超える日 (2 月 31 日など) は、繰り上がった日付にせず読めないとする (0.692 のレビューの 692-L1)
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return undefined;
    const t = dt.getTime();
    return Number.isFinite(t) ? t : undefined;
  }
  // -------------------------------------------------------------------------------------------------
  static _findZip64Locator(u8: Uint8Array, eocd: number) {
    for (let i = eocd - 20; i >= 0 && i > eocd - 4096; i--) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4B && u8[i + 2] === 0x06 && u8[i + 3] === 0x07) return i;
    }
    return -1;
  }
  // -------------------------------------------------------------------------------------------------
  // 拡張フィールドから ZIP64 (0x0001) の 8 バイト値を順に取り出す
  static _zip64Extra(dv: DataView, off: number, len: number): number[] | null {
    let p = off;
    const end = off + len;
    while (p + 4 <= end) {
      const id = dv.getUint16(p, true);
      const size = dv.getUint16(p + 2, true);
      if (id === 0x0001) {
        const vals: number[] = [];
        for (let q = p + 4; q + 8 <= p + 4 + size && q + 8 <= end; q += 8) vals.push(Number(dv.getBigUint64(q, true)));   // 【変更 0.825】欄の長さも拡張の範囲の中だけ
        return vals;
      }
      p += 4 + size;
    }
    return null;
  }
  // -------------------------------------------------------------------------------------------------
  static _decodeName(bytes: Uint8Array, isUtf8: boolean) {
    try {
      return textDecoder(isUtf8 ? 'utf-8' : 'shift_jis').decode(bytes);   // 【変更 0.5631】名前ごとに作らない
    } catch {
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return s;
    }
  }
}

export function aesInfoOf(extra: Uint8Array): AesInfo | null {
  for (let p = 0; p + 4 <= extra.length;) {
    const id = extra[p] | (extra[p + 1] << 8), len = extra[p + 2] | (extra[p + 3] << 8);
    if (id === 0x9901 && len >= 7 && p + 4 + 7 <= extra.length) {
      const q = p + 4;
      if (extra[q + 2] !== 0x41 || extra[q + 3] !== 0x45) return null;   // 'AE'
      return { version: extra[q] | (extra[q + 1] << 8), strength: extra[q + 4], method: extra[q + 5] | (extra[q + 6] << 8) };
    }
    p += 4 + len;
  }
  return null;
}
