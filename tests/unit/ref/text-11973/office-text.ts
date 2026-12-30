// 【追加 0.11973】0.11951 までの TypeScript をそのまま写した控え (rust/kernels の text_calc.rs・ifc_detail.rs・epub_book.rs との突き合わせ用。直さない)
// 【追加 0.1871】Word・Excel・PowerPoint (docx・xlsx・pptx) の書庫から、本文の文字を読む (33 回目のレビュー RF1)。
//   本文で探す (app/delivery/fulltext-search) と納品の比べ合わせ (app/delivery/delivery-compare) が使う。
//   0.1870 までは両方に「書庫の中の 1 つの XML を文字にする」「Excel のシートごとのセル」の写しがあり、比べ合わせの方は
//   部品を 1 つ読むたびに書庫の目録 (中央ディレクトリ) を読み直していた。ここでは目録を 1 回だけ読む。
//   XML から文字を拾うのは common/delivery/office-diff・common/fulltext (ここは書庫を開くだけ)。
import { ZipReader } from '../../../../src/common/archive/zip';
import { docxParagraphs, xlsxCells, xlsxCommentTexts, xlsxNumFmts, xlsxSharedStrings, xlsxSheets } from '../../../../src/common/delivery/office-diff';
import type { XlsxSheetText } from '../../../../src/common/delivery/office-diff';
import { resolvePart } from './small';
import { decodeXmlEntities, pptxSlideNames, pptxSlideText, xmlParagraphs } from './small';

/** 書庫の中の部品 (名前) の文字 (UTF-8)。無い・暗号化・展開後が max バイトを超えるときは null */
export type OfficePartText = (name: string) => Promise<string | null>;

/** 書庫の目録を読み、部品の文字を読む口を返す。names は書庫の中の名前 (先頭の / は除く) */
export async function officeParts(blob: Blob, max: number): Promise<{ read: OfficePartText; names: string[] }> {
  const list = await ZipReader.listEntriesOfBlob(blob);
  const byName = new Map<string, (typeof list)[number]>();
  for (const e of list) { const n = e.name.replace(/^\//, ''); if (!byName.has(n)) byName.set(n, e); }   // 同じ名前が 2 つあれば先のもの (0.1870 までと同じ)
  const read: OfficePartText = async name => {   // 書庫の中の部品を文字で読む (暗号化したもの・大きすぎるものは null)
    const e = byName.get(name);
    if (!e || e.encrypted || e.uSize > max) return null;
    return new TextDecoder('utf-8').decode(await ZipReader.extractOfBlob(blob, e, 0, max));
  };
  return { read, names: [...byName.keys()] };
}

// ---- 【追加 0.3481】部品のつながり (_rels) を読む。0.2480 までは word/document.xml・xl/sharedStrings.xml などの決まった名前だけを読み、
//   別の名前で保存した文書 (決まりでは名前は自由。Open XML SDK・LibreOffice の一部) の文字を拾わなかった (OOXML を OSS と比べた結果_20261212) ----
/** 部品 part の _rels の道筋 (word/document.xml → word/_rels/document.xml.rels) */
export const relsPathOf = (part: string) => { const k = part.lastIndexOf('/'); return part.slice(0, k + 1) + '_rels/' + part.slice(k + 1) + '.rels'; };
export interface OfficePartRel { id: string; type: string; target: string; }
/** 部品のつながり。type は種類の URI の最後の部分 (header・comments など)。外へのつながりは除く */
export async function partRels(read: OfficePartText, part: string): Promise<OfficePartRel[]> {
  const xml = await read(part === '' ? '_rels/.rels' : relsPathOf(part));
  if (!xml) return [];
  const out: OfficePartRel[] = [];
  for (const m of xml.matchAll(/<(?:[\w.-]+:)?Relationship\b[^>]*>/g)) {
    if (/\bTargetMode="External"/i.test(m[0])) continue;
    const id = /\bId="([^"]*)"/.exec(m[0]), ty = /\bType="([^"]*)"/.exec(m[0]), t = /\bTarget="([^"]*)"/.exec(m[0]);
    if (id && ty && t) out.push({ id: id[1], type: ty[1].replace(/.*\//, ''), target: resolvePart(part, decodeXmlEntities(t[1])) });
  }
  return out;
}
/** 書庫の本体の部品 (_rels/.rels の officeDocument)。無ければ fallback */
async function mainPart(read: OfficePartText, fallback: string): Promise<string> {
  const r = (await partRels(read, '')).find(x => x.type === 'officeDocument');
  return r ? r.target : fallback;
}

/** Word (docx) の段落。本文の部品が無ければ null。【変更 0.3481】本文の部品は _rels/.rels から探す */
export async function docxText(read: OfficePartText): Promise<string[] | null> {
  const x = await read(await mainPart(read, 'word/document.xml'));
  return x === null ? null : docxParagraphs(x);
}
/** 【追加 0.3481】Word の本文の外の文字 (ヘッダー・フッター・脚注・文末脚注・コメント)。本文で探す・比べ合わせで拾う (I2)。
 *  0.2480 までは本文だけで、ヘッダーの工事名・脚注の出典などは見つからなかった */
export async function docxExtras(read: OfficePartText): Promise<{ label: string; paras: string[] }[]> {
  const rels = await partRels(read, await mainPart(read, 'word/document.xml'));
  const groups: [string, string[]][] = [['ヘッダー・フッター', ['header', 'footer']], ['脚注', ['footnotes']], ['文末脚注', ['endnotes']], ['コメント', ['comments']]];
  const out: { label: string; paras: string[] }[] = [];
  const seen = new Set<string>();
  for (const [label, types] of groups) {
    const paras: string[] = [];
    for (const r of rels) {
      if (!types.includes(r.type) || seen.has(r.target)) continue;
      seen.add(r.target);
      const x = await read(r.target);
      if (x) for (const t of docxParagraphs(x)) paras.push(t);   // 【修正 0.5521】push(...並び) は段落が十数万で RangeError (脚注・コメントの多い文書)
    }
    if (paras.length) out.push({ label, paras });
  }
  return out;
}

/** 【追加 0.3481】数値を表示形式 (番号 numFmtId・自前の表示形式 custom) どおりの文字にする口。表示形式の処理は office-core/numfmt なので、呼ぶ側 (app) が渡す (I3) */
export type XlsxNumberText = (v: number, numFmtId: number, custom: Map<number, string>, date1904: boolean) => string | null;
/** Excel (xlsx) のシートごとのセルの値。ブックの部品が無ければ null。
 *  【変更 0.3481】部品は _rels から探す。fmt があれば数値を表示形式どおりの文字に (日付・桁区切り・%)。
 *  extra にシートの図形 (文字の箱) とコメントの文字 (I2) */
export async function xlsxBook(read: OfficePartText, fmt?: XlsxNumberText | null): Promise<XlsxSheetText[] | null> {
  const main = await mainPart(read, 'xl/workbook.xml');
  const wb = await read(main), relsXml = await read(relsPathOf(main));
  if (!wb || !relsXml) return null;
  const rels = await partRels(read, main);
  const partOf = (type: string, def: string) => rels.find(r => r.type === type)?.target ?? def;   // 関係の種類から部品の場所を引く (無ければ決まった場所)
  const shared = xlsxSharedStrings((await read(partOf('sharedStrings', 'xl/sharedStrings.xml'))) || '');
  let cellFmt: ((v: number, s: number) => string | null) | null = null;
  if (fmt) {
    const st = xlsxNumFmts((await read(partOf('styles', 'xl/styles.xml'))) || '');
    const date1904 = /<(?:[\w.-]+:)?workbookPr\b[^>]*\bdate1904="(?:1|true)"/.test(wb);
    cellFmt = (v, s) => { const id = st.xf[s] ?? 0; return id === 0 && !st.custom.has(0) ? null : fmt(v, id, st.custom, date1904); };   // 標準 (General) は保存した値のまま
  }
  const out: XlsxSheetText[] = [];
  for (const { name, path } of xlsxSheets(wb, relsXml, main)) {
    const extra: string[] = [];
    for (const r of await partRels(read, path)) {
      // 【修正 0.5521】push(...並び) をやめた (コメント・図の段落が十数万で RangeError)
      const got = r.type === 'comments' || r.type === 'threadedComment' ? xlsxCommentTexts((await read(r.target)) || '')
        : r.type === 'drawing' ? xmlParagraphs((await read(r.target)) || '', 'a', false) : [];
      for (const t of got) extra.push(t);
    }
    out.push({ name, cells: xlsxCells((await read(path)) || '', shared, cellFmt), ...(extra.length ? { extra } : {}) });
  }
  return out;
}

/** PowerPoint (pptx) のスライドごとの文字。
 *  【変更 0.3481】スライドの順は presentation.xml の並び (p:sldIdLst) にし、非表示のスライド (show="0") に印を付ける。
 *  0.2480 までは部品の名前の番号の順で、並べ替えたスライドの番号が表示と違った (E1)。並びが読めないときは名前の番号の順 */
export async function pptxSlides(read: OfficePartText, names: string[]): Promise<{ text: string; hidden: boolean }[]> {
  const main = await mainPart(read, 'ppt/presentation.xml');
  const pres = await read(main);
  let order: string[] = [];
  if (pres) {
    const byId = new Map((await partRels(read, main)).map(r => [r.id, r.target]));
    const list = /<(?:[\w.-]+:)?sldIdLst\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?sldIdLst>/.exec(pres);
    if (list) for (const m of list[1].matchAll(/<(?:[\w.-]+:)?sldId\b[^>]*>/g)) { const rid = /\b[\w.-]+:id="([^"]+)"/.exec(m[0]); const t = rid && byId.get(rid[1]); if (t) order.push(t); }
  }
  if (!order.length) order = pptxSlideNames(names);
  const out: { text: string; hidden: boolean }[] = [];
  for (const n of order) {
    const x = (await read(n)) || '';
    out.push({ text: pptxSlideText(x), hidden: /<(?:[\w.-]+:)?sld\b[^>]*\bshow="(?:0|false)"/.test(x) });
  }
  return out;
}
/** PowerPoint (pptx) のスライドごとの文字 (スライドの並びの順) */
export async function pptxText(read: OfficePartText, names: string[]): Promise<string[]> {
  return (await pptxSlides(read, names)).map(s => s.text);
}
