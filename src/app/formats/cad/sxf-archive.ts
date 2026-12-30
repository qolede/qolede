// =================================================================================================
// 【新設 0.1097】SFZ・P2Z (ZIP にした SXF) の中の、図面のほかのファイル (属性ファイル SAF・ラスタ) を探して取り出す。
// CAD 製図基準 R7.12 の 1-5-5 は、P2Z に SAF とラスタも入れると決めている。0.1096 までは書庫の中の図面 (SFC・P21) だけを読み、
// SAF とラスタは同じフォルダだけを探したので、書庫に入れた属性とラスタは出なかった。
// 書庫は丸ごと読まずに、目次と要る 1 件だけを読む (common/archive/zip.ts の listEntriesOfBlob・extractOfBlob)
// =================================================================================================
import { SxfZipReader } from '../../../cad-engine/index';
import { ZipReader } from '../../../common/archive/zip';
import type { ZipEntry } from '../../../common/archive/zip';
import type { FileRec } from '../../base/file-rec';

// 書庫 (Blob) ごとの目次。同じ図面の SAF とラスタで 2 回読まない
const lists = new WeakMap<Blob, Promise<ZipEntry[] | null>>();
// base はパスのファイル名 (小文字)、stem はその拡張子を除いたもの
const base = (n: string) => (n.split(/[\\/]/).pop() || n).toLowerCase();
const stem = (n: string) => base(n).replace(/\.[^.]*$/, '');   // フォルダーと拡張子を除いた名前

export const SxfArchive = {
  /* 書庫の中のファイルの一覧 (フォルダ・隠しファイルを除く)。SFZ・P2Z でない、ZIP でない (名前だけ変えた SXF)、目次が壊れているときは null */
  entries(fileData: FileRec): Promise<ZipEntry[] | null> {
    const blob = fileData.file;
    if (!blob || !/\.(sfz|p2z)$/i.test(fileData.name)) return Promise.resolve(null);
    let p = lists.get(blob);
    if (!p) {
      p = (async () => {
        const sig = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
        if (!(sig[0] === 0x50 && sig[1] === 0x4B)) return null;
        try {
          return [...await ZipReader.listEntriesOfBlob(blob)].filter(e => !e.name.endsWith('/') && !/^__MACOSX\//.test(e.name) && !/(^|\/)\.[^/]*$/.test(e.name));
        } catch (e) { void e; return null; }
      })();
      lists.set(blob, p);
    }
    return p;
  },
  /* 名前 (パスは見ない。大文字小文字は問わない) の順に探して、最初に見つかったもの */
  find(entries: ZipEntry[], names: Array<string | null | undefined>): ZipEntry | null {
    for (const n of names) {
      if (!n) continue;
      const k = base(n);
      const hit = entries.find(e => base(e.name) === k);
      if (hit) return hit;
    }
    return null;
  },
  /*
   * 書庫の中の SAF。$$ATRF$$ に書かれた名前 → 書庫の中の図面の名前.saf (「図面.SAF」「図面.P21.SAF」) → 書庫の名前.saf の順。
   * どれも無く、書庫に SAF が 1 つだけならそれ (名前の付け方が違っても、1 つの P2Z に図面は 1 枚なので取り違えない)
   */
  safEntry(entries: ZipEntry[], fileName: string, named?: string | null): ZipEntry | null {
    const main = SxfZipReader.pickEntry(entries);
    const hit = SxfArchive.find(entries, [named, main && stem(main.name) + '.saf', main && base(main.name) + '.saf', stem(fileName) + '.saf', base(fileName) + '.saf']);
    if (hit) return hit;
    const safs = entries.filter(e => /\.saf$/i.test(e.name));
    return safs.length === 1 ? safs[0] : null;
  },
  /* 1 件を取り出す。maxBytes を超えるものは ZipReader が断る */
  async read(fileData: FileRec, entry: ZipEntry, maxBytes: number): Promise<Uint8Array> {
    return ZipReader.extractOfBlob(fileData.file as Blob, entry, 0, maxBytes);
  },
  /* 表示に使う書庫の中の名前 (パスを除いたもの) */
  label(entry: ZipEntry) { return entry.name.split(/[\\/]/).pop() || entry.name; }
};
