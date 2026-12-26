// =================================================================================================
// 【追加 0.17111】電子書籍を開く入り口。名前 (拡張子) で読み方を選び、どれも EpubBook の形で返す。
// 画面 (epub-view)・縮小画像・本文で探す (fulltext-search) は、ここから開く。
// =================================================================================================
import { fileExt } from '../../../common/file-ext';
import { openAozora } from './aozora-read';
import { openComic } from './comic-read';
import { EpubBook } from './epub-read';
import { openMobi } from './mobi-read';

const COMIC = new Set(['cbz', 'cbr', 'cb7', 'cbt']);

/* 本文に文字の無い種類 (本文で探すの対象にしない) */
export const isComicName = (name: string) => COMIC.has(fileExt(name));

/* 【追加 0.17112】中身が青空文庫の書式なら本にする、文字のファイルか */
export const isTextBook = (name: string) => /^(txt|text)$/.test(fileExt(name));

/* near は同じフォルダーのファイルを名前で引く (青空文庫の挿絵)。vertical は青空文庫を縦書きにするか */
export async function openEbook(file: Blob, name: string, o: { near?: (name: string) => Blob | null; vertical?: boolean } = {}): Promise<EpubBook> {
  if (COMIC.has(fileExt(name))) return openComic(file);
  if (isTextBook(name)) return openAozora(file, o.near, o.vertical ?? true);
  if (/^(mobi|prc|azw|azw3)$/.test(fileExt(name))) return openMobi(file);
  return EpubBook.open(file);
}
