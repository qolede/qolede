// 【追加 0.1871】Word・Excel・PowerPoint (docx・xlsx・pptx) の書庫から、本文の文字を読む (33 回目のレビュー RF1)。
//   本文で探す (app/delivery/fulltext-search) と納品の比べ合わせ (app/delivery/delivery-compare) が使う。
//   0.1870 までは両方に「書庫の中の 1 つの XML を文字にする」「Excel のシートごとのセル」の写しがあり、比べ合わせの方は
//   部品を 1 つ読むたびに書庫の目録 (中央ディレクトリ) を読み直していた。ここでは目録を 1 回だけ読む。
//   XML から文字を拾うのは common/office-diff・common/fulltext (ここは書庫を開くだけ)。
import { ZipReader } from './zip';
import { docxParagraphs, xlsxCells, xlsxSharedStrings, xlsxSheets } from './office-diff';
import { pptxSlideNames, pptxSlideText } from './fulltext';

/** 書庫の中の部品 (名前) の文字 (UTF-8)。無い・暗号化・展開後が max バイトを超えるときは null */
export type OfficePartText = (name: string) => Promise<string | null>;

/** 書庫の目録を読み、部品の文字を読む口を返す。names は書庫の中の名前 (先頭の / は除く) */
export async function officeParts(blob: Blob, max: number): Promise<{ read: OfficePartText; names: string[] }> {
  const list = await ZipReader.listEntriesOfBlob(blob);
  const byName = new Map<string, (typeof list)[number]>();
  for (const e of list) { const n = e.name.replace(/^\//, ''); if (!byName.has(n)) byName.set(n, e); }   // 同じ名前が 2 つあれば先のもの (0.1870 までと同じ)
  const read: OfficePartText = async name => {
    const e = byName.get(name);
    if (!e || e.encrypted || e.uSize > max) return null;
    return new TextDecoder('utf-8').decode(await ZipReader.extractOfBlob(blob, e, 0, max));
  };
  return { read, names: [...byName.keys()] };
}

/** Word (docx) の段落。本文の部品が無ければ null */
export async function docxText(read: OfficePartText): Promise<string[] | null> {
  const x = await read('word/document.xml');
  return x === null ? null : docxParagraphs(x);
}

/** Excel (xlsx) のシートごとのセルの値。ブックの部品が無ければ null */
export async function xlsxBook(read: OfficePartText): Promise<{ name: string; cells: Map<string, string> }[] | null> {
  const wb = await read('xl/workbook.xml'), rels = await read('xl/_rels/workbook.xml.rels');
  if (!wb || !rels) return null;
  const shared = xlsxSharedStrings((await read('xl/sharedStrings.xml')) || '');
  const out: { name: string; cells: Map<string, string> }[] = [];
  for (const s of xlsxSheets(wb, rels)) out.push({ name: s.name, cells: xlsxCells((await read(s.path)) || '', shared) });
  return out;
}

/** PowerPoint (pptx) のスライドごとの文字 (スライドの番号の順) */
export async function pptxText(read: OfficePartText, names: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const n of pptxSlideNames(names)) out.push(pptxSlideText((await read(n)) || ''));
  return out;
}
