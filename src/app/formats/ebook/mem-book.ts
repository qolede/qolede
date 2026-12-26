// =================================================================================================
// 【追加 0.12391】EPUB でない電子書籍を、EPUB と同じ画面 (formats/ebook/epub-view) で見せるための本 (MemBook)。
//
// 漫画の書庫 (comic-read)・青空文庫 (aozora-read)・MOBI と AZW3 (mobi-read) は、読んだ結果をこの形にする。
// 本の中の部品 (本文・CSS・画像) を「名前 → 種類と中身を取り出す関数」の表に入れ、読む順 (spine) と目次を並べるだけ。
// 画面・目次・章送り・消毒 (DOMPurify)・本文で探す・表紙の縮小画像は EPUB のものをそのまま使う。
// =================================================================================================
import { FormatError } from '../../../common/errors';
import { EPUB_PART_BYTES } from '../../../common/limits';
import { EpubBook } from './epub-read';
import type { EpubPackage, EpubTocEntry } from './epub-read';

/* 部品 1 つ。bytes は要るときに呼ぶ (画像は全部を先に取り出さない) */
interface MemPart { type: string; bytes: () => Uint8Array | Promise<Uint8Array> }

export class MemBook extends EpubBook {   // 部品を表で持つ本 (書庫の目次の代わり)
  parts = new Map<string, MemPart>();
  constructor(file: Blob, formatName: string, pageUnit = false) {
    super(file);
    this.formatName = formatName;
    this.pageUnit = pageUnit;
    this.pkg = {
      opfPath: '', meta: { title: '', creators: [], language: '', publisher: '', date: '', identifier: '', modified: '', version: '' },
      items: new Map(), byPath: new Map(), spine: [], rtl: false, fixed: false, navPath: '', ncxPath: '', coverPath: ''
    } satisfies EpubPackage;
  }
  /* 部品を足す */
  put(path: string, type: string, bytes: MemPart['bytes'] | Uint8Array | string) {
    const b = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
    this.parts.set(path, { type, bytes: typeof b === 'function' ? b : () => b });
  }
  /* 読む順に 1 つ足す (部品は put で入れておく) */
  page(path: string, fixed = false) {
    this.pkg.spine.push({ idref: path, path, type: this.typeOf(path), linear: true, fixed, props: [] });
  }
  tocAdd(e: EpubTocEntry) { this.toc.push(e); }   // 目次に 1 つ足す
  override entryName(path: string): string { return path; }   // 名前は 1 とおりだけ
  override has(path: string): boolean { return this.parts.has(path); }   // 本の中にあるか
  override typeOf(path: string): string { return this.parts.get(path)?.type || 'application/octet-stream'; }   // 種類 (MIME)
  override async bytes(path: string, max = EPUB_PART_BYTES): Promise<Uint8Array> {   // 部品の中身。max を超えるものは断る
    const p = this.parts.get(path);
    if (!p) throw new FormatError('本の中に「' + path + '」がありません。');
    const u8 = await p.bytes();
    if (u8.length > max) throw new FormatError('「' + path + '」は大きすぎるため使いません。');
    return u8;
  }
}
