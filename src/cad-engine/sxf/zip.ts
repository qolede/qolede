import { FormatError } from '../../common/errors';   // 【追加 0.567】
import { CAD_FILE_BYTES } from '../../common/limits';   // 【追加 0.948】
import { SfcReader } from './sfc';
import { P21Reader } from './p21';
import { ParseWarn } from '../common/model';   // 【追加 0.9601】
import { ZipReader } from '../../common/archive/zip';
import type { ZipEntry } from '../../common/archive/zip';
// =================================================================================================
/*
 * 【新設 0.142】SFZ / P2Z (ZIP 圧縮された SXF) を読む。
 *
 * SXF では、SFC を ZIP 圧縮したものを .sfz、P21 を ZIP 圧縮したものを
 * .p2z という拡張子で扱うことになっている。中身は普通の ZIP なので、
 * 書庫を開いて中の 1 ファイルを取り出し、既存の SfcReader / P21Reader に
 * そのまま渡す。
 *
 * 【変更 0.441】書庫の一覧・展開は common/zip.ts の ZipReader に移した。ここに残るのは、
 * 書庫の中のどれを SFC・P21 として読むか (pickEntry・sniffKind) と、その読み取りへの受け渡し (parse)。
 * listEntries・extract は、属性の欄 (app/shell/file-info) と window から使う名前のために ZipReader へ渡す口として残す。
 */
// ZIP の中央ディレクトリの 1 件の型 (【追加 0.309】)。0.441 から archive/zip.ts にある (【変更 0.1563】ここから出し直すのをやめた。使う所は無かった)

export class SxfZipReader {   // SFZ・P2Z (圧縮した SXF) の読み手
  // -------------------------------------------------------------------------------------------------
  static async parse(buffer: ArrayBuffer, providedFileName: string | null = null) {
    // 拡張子が sfz / p2z でも中身が ZIP でないことがある (圧縮せずに
    // 名前だけ変えたもの)。書庫の入口は "PK" なので、そうでなければ
    // 素の SXF として読む。
    const sig = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
    if (!(sig.length === 2 && sig[0] === 0x50 && sig[1] === 0x4B)) {
      const head = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2048));
      const kind = SxfZipReader.sniffKind(head, providedFileName || '');
      if (kind === 'p21') return await P21Reader.parse(buffer, providedFileName);
      return await SfcReader.parse(buffer, providedFileName);
    }
    // 【追加 0.9601】後ろが欠けた (終端レコードの無い) SFZ・P2Z は、頭から拾った中身を読めた所まで読み、「途中で切れている」と知らせる
    //   (DWF の 0.9591 と同じ。中の SFC・P21 も終わりの印が無いと知らせる)。0.9591 までは「ZIP 書庫として読めませんでした」で何も出せなかった
    let entries: ZipEntry[], cut = false;
    try { entries = SxfZipReader.listEntries(buffer); } catch (e) {
      if (!(e instanceof FormatError)) throw e;
      entries = ZipReader.salvageEntries(buffer, true);
      if (!entries.length) throw e;
      cut = true;
    }
    if (entries.length === 0) {
      throw new FormatError('ZIP 書庫の中にファイルが見つかりませんでした。');
    }
    const target = SxfZipReader.pickEntry(entries);
    if (!target) {
      throw new FormatError('ZIP 書庫の中に SXF (SFC / P21) が見つかりませんでした。' +
        '中身: ' + entries.map(e => e.name).slice(0, 5).join(', '));
    }
    // 【修正 0.948】書庫の中の図面も、そのままの図面と同じ大きさ (CAD_FILE_BYTES) までに抑える。0.946 までは上限が ZIP の 1 GB だけで、
    // 300 KB の SFZ が 300 MB に膨らみ、写しと文字への直しで 2 GB を超えた。展開したものは写さずにそのまま渡す
    let bytes: Uint8Array;
    if (cut || target.partial) {
      bytes = target.partial ? await ZipReader.extractPrefix(buffer, target, CAD_FILE_BYTES) : await SxfZipReader.extract(buffer, target, 0, CAD_FILE_BYTES);
      if (!bytes.length) throw new FormatError('ZIP 書庫が途中で切れていて、中の図面を展開できません (' + target.name + ')。');
      ParseWarn.truncated = true;
      ParseWarn.skip('SFZ', 'ZIP 書庫の後ろが欠けています (読めた所までを表示)');
    } else {
      try { bytes = await SxfZipReader.extract(buffer, target, 0, CAD_FILE_BYTES); } catch (e) {
        // 【追加 0.9601】中の図面の圧縮が壊れている (大きさ・CRC が合わない・展開の途中で失敗) ときも、展開できた所までを読む
        if (!(e instanceof FormatError)) throw e;
        bytes = await ZipReader.extractPrefix(buffer, target, CAD_FILE_BYTES);
        if (!bytes.length) throw e;
        ParseWarn.truncated = true;
        ParseWarn.skip('SFZ', '中の図面の圧縮が壊れています (展開できた所までを表示): ' + e.message);
      }
    }
    const inner = (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer
      : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) as ArrayBuffer;
    const kind = SxfZipReader.sniffKind(bytes, target.name);
    // 図面の名前は、書庫の中の名前ではなく成果品の中でのファイル名を使う。
    // ツリーやステータスバーに出ている名前と食い違わないようにするため。
    const name = providedFileName || target.name;
    if (kind === 'p21') return await P21Reader.parse(inner, name);
    return await SfcReader.parse(inner, name);
  }
  // -------------------------------------------------------------------------------------------------
  // 【変更 0.441】中身は common/zip.ts の ZipReader へ移した (渡す口)
  static listEntries(buffer: ArrayBuffer): ZipEntry[] { return ZipReader.listEntries(buffer); }
  static extract(buffer: ArrayBuffer, entry: ZipEntry, want = 0, maxBytes = 0): Promise<Uint8Array> { return ZipReader.extract(buffer, entry, want, maxBytes); }
  // -------------------------------------------------------------------------------------------------
  // 取り出す 1 件を選ぶ。SXF の規定では中身は 1 ファイルだが、
  // 実物では書庫作成ツールが余計なものを入れていることがあるので、
  // 拡張子で選べるようにしておく。
  static pickEntry(entries: ZipEntry[]): ZipEntry | null {
    const usable = entries.filter(e =>
      !e.name.endsWith('/') &&
      !/^__MACOSX\//.test(e.name) &&
      !/(^|\/)\.[^/]*$/.test(e.name));
    if (usable.length === 0) return null;
    const byExt = (re: RegExp) => usable.find(e => re.test(e.name));   // 名前の合う初めのファイル
    return byExt(/\.(sfc|p21|sxf)$/i) || (usable.length === 1 ? usable[0] : null);
  }
  // -------------------------------------------------------------------------------------------------
  // 中身が SFC か P21 か。SXF はどちらも "ISO-10303-21;" で始まるので、
  // 拡張子ではなく FILE_DESCRIPTION の表記で見分ける
  // (フィーチャモード = SFC / AP202 モード = P21)。
  // 分からないときだけ書庫の中の拡張子に頼る。
  static sniffKind(bytes: Uint8Array, entryName: string): 'sfc' | 'p21' {
    let head = '';
    const n = Math.min(bytes.length, 2048);
    for (let i = 0; i < n; i++) head += String.fromCharCode(bytes[i]);
    if (/feature_mode/i.test(head)) return 'sfc';
    if (/AP202_mode/i.test(head)) return 'p21';
    if (/\.p21$/i.test(entryName || '')) return 'p21';
    return 'sfc';
  }
}
