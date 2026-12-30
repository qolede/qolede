// =================================================================================================
// 【追加 0.12391】漫画の書庫 (CBZ・CBR・CB7・CBT) の読み取り。
//
// 画像を並べただけの書庫で、CBZ は ZIP、CBR は RAR、CB7 は 7z、CBT は tar。決まった仕様書は無く、どの表示ソフトも
// 「書庫の中の画像を名前の順に並べたもの」として読む (名前の数は数として比べる: 2 は 10 より前)。
//   ・名前と中身の違うもの (中身が ZIP の .cbr など) がよくあるので、書庫の種類は先頭のバイトで決める。
//   ・ComicRack の ComicInfo.xml があれば、題名・巻・著者・出版社・言語・右開き (Manga が YesAndRightToLeft)・栞 (Bookmark) を読む。
//   ・中のフォルダーが 2 つ以上あれば、フォルダーごとの最初のページを目次にする。
// =================================================================================================
import { listArchive } from '../../../common/archive/archive';
import { FormatError, UserError } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import { COMIC_PAGES, EPUB_PART_BYTES, EPUB_TOC_ENTRIES } from '../../../common/limits';
import { isRar } from '../../../common/archive/rar';
import { isSevenz } from '../../../common/archive/sevenz';
import { decodeXmlBytes } from '../../../common/text/encoding';
import { ZipReader } from '../../../common/archive/zip';
import { EpubBook, elementsNamed } from './epub-read';
import { MemBook } from './mem-book';

/* ブラウザーがそのまま出せる画像 */
const IMAGE: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp'
};
const OTHER_IMAGE = /\.(tiff?|jxl|jp2|j2k|heic|heif|psd)$/i;   // 画像だが出せないもの (数だけ知らせる)
const extOf = (n: string) => (/\.([a-z0-9]+)$/i.exec(n)?.[1] || '').toLowerCase();

interface Item { name: string; bytes: () => Promise<Uint8Array> }   // 書庫の中の 1 件

/* 書庫の種類を先頭のバイトで決めて、中身の一覧にする */
async function itemsOf(file: Blob): Promise<{ kind: string; items: Item[] }> {
  const head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4B) {
    const list = await ZipReader.listEntriesOfBlob(file);
    if (list.some(e => e.encrypted)) throw new UserError('合言葉のかかった書庫のため表示できません。');
    return { kind: 'ZIP', items: list.map(e => ({ name: e.name, bytes: () => ZipReader.extractOfBlob(file, e, 0, EPUB_PART_BYTES) })) };
  }
  const kind = isRar(head) ? 'rar' : isSevenz(head) ? '7z' : head.length === 512 && String.fromCharCode(...head.subarray(257, 262)) === 'ustar' ? 'tar' : null;
  if (!kind) throw new FormatError('漫画の書庫 (ZIP・RAR・7z・tar) として読めませんでした。');
  const list = await listArchive(file, kind);
  const files = list.filter(e => !e.dir);
  if (files.length && files.every(e => !e.data)) throw new UserError(files[0]!.bad ? '書庫の中身を取り出せません (' + files[0]!.bad + ')。' : '書庫の中身を取り出せません。');
  return {
    kind: kind === 'rar' ? 'RAR' : kind,
    items: files.filter(e => e.data).map(e => ({ name: e.name, bytes: () => e.data!() }))
  };
}

/* ComicInfo.xml を読んで、本の情報・栞にする。pages は並べ終えたページの名前 */
function readInfo(b: MemBook, xml: string, pages: string[]) {
  const doc = EpubBook.readContent(xml);
  const root = doc.documentElement;
  const get = (n: string) => (elementsNamed(root as Element, n)[0]?.textContent || '').trim();   // 要素の文字 (無ければ空)
  const series = get('Series'), no = get('Number'), title = get('Title');
  const m = b.pkg.meta;
  m.title = [series && no ? series + ' ' + no : series, title].filter(Boolean).join(' ');
  m.creators = Array.from(new Set((get('Writer') + ',' + get('Penciller')).split(',').map(s => s.trim()).filter(Boolean)));
  m.publisher = get('Publisher');
  m.language = get('LanguageISO');
  const y = get('Year'), pad = (s: string) => s.padStart(2, '0');
  if (/^\d{4}$/.test(y)) m.date = [y, get('Month') && pad(get('Month')), get('Month') && get('Day') && pad(get('Day'))].filter(Boolean).join('-');
  b.pkg.rtl = /^YesAndRightToLeft$/i.test(get('Manga'));
  for (const p of elementsNamed(root as Element, 'Page')) {
    const label = (p.getAttribute('Bookmark') || '').trim(), i = parseInt(p.getAttribute('Image') || '', 10);
    if (label && pages[i] !== undefined && b.toc.length < EPUB_TOC_ENTRIES) b.tocAdd({ label, path: pages[i], frag: '', depth: 0 });
  }
}

/* 漫画の書庫を開く */
export async function openComic(file: Blob): Promise<MemBook> {
  const { kind, items } = await itemsOf(file);
  const b = new MemBook(file, '漫画の書庫 (' + kind + ')', true);
  b.pkg.fixed = true;
  const ok = items.filter(e => !/(^|\/)(__MACOSX\/|\.)/.test(e.name));   // Mac の付け足しと隠しファイルは除く
  const coll = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });
  const pages = ok.filter(e => Object.hasOwn(IMAGE, extOf(e.name))).sort((x, y) => coll.compare(x.name, y.name) || (x.name < y.name ? -1 : 1));
  const other = ok.filter(e => OTHER_IMAGE.test(e.name)).length;
  if (!pages.length) throw new FormatError(other ? '書庫の中の画像 (' + other + ' 枚) は、このビューワでは出せない形式です。' : '書庫の中に画像がありません。');
  for (const e of pages.slice(0, COMIC_PAGES)) {
    b.put(e.name, IMAGE[extOf(e.name)]!, e.bytes);
    b.page(e.name, true);
  }
  if (pages.length > COMIC_PAGES) b.notes.push('ページが多いため、初めの ' + COMIC_PAGES + ' 枚だけを出します (全部で ' + pages.length + ' 枚)');
  if (other) b.notes.push('出せない形式の画像が ' + other + ' 枚あります');
  b.pkg.coverPath = pages[0]!.name;
  const info = ok.find(e => /(^|\/)ComicInfo\.xml$/i.test(e.name));
  if (info) {
    try { readInfo(b, decodeXmlBytes(await info.bytes()), b.pkg.spine.map(s => s.path)); }
    catch (e) { ignored('読めない ComicInfo.xml は使わない', e); }
  }
  if (!b.toc.length) {
    const dir = (n: string) => n.slice(0, Math.max(0, n.lastIndexOf('/')));   // 入っているフォルダー
    let last: string | null = null;
    for (const s of b.pkg.spine) {
      const d = dir(s.path);
      if (d !== last && b.toc.length < EPUB_TOC_ENTRIES) b.tocAdd({ label: d.replace(/^.*\//, '') || '(フォルダーの外)', path: s.path, frag: '', depth: 0 });
      last = d;
    }
    if (b.toc.length < 2) b.toc = [];
  }
  return b;
}
