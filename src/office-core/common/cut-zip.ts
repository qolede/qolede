// 【追加 0.8441】後ろが欠けた (終端レコード・目次の無い) Office の ZIP を、頭から拾えた部品だけで組み直す。
// コピーやダウンロードが途中で切れた docx・pptx・xlsx・odt などは、0.8431 までは「ZIP 書庫として読めませんでした (終端レコードがありません)」で
// 何も出せなかった (表示用ライブラリにはその知らせを英語で断られた)。部品は書いてあった順のまま、圧縮しない ZIP に入れ直す
// (OpenDocument の mimetype が先頭のまま)。中身が最後まで無い部品・展開できない部品は入れない。
import { ZipReader } from '../../common/archive/zip';
import { zipStored } from '../../common/archive/write';
import { OFFICE_PART_BYTES } from '../../common/limits';
import { ignored } from '../../common/ignore';

/* 組み直した ZIP と、入れた部品の数・入れられなかった部品の数 (拾えた一覧のうち)。後ろが欠けた ZIP でなければ null */
export async function repairCutZip(buf: ArrayBuffer): Promise<{ zip: Uint8Array; kept: number; skipped: number } | null> {
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (!(head[0] === 0x50 && head[1] === 0x4B && head[2] === 0x03 && head[3] === 0x04)) return null;
  const list = ZipReader.salvageEntries(buf);
  if (!list.length) return null;
  const files: { name: string; data: Uint8Array; mtime?: number }[] = [];
  let total = 0, skipped = 0;
  for (const e of list) {
    if (e.encrypted || e.uSize > OFFICE_PART_BYTES) { skipped++; continue; }
    try {
      const data = await ZipReader.extract(buf, e, 0, OFFICE_PART_BYTES);
      if (total + data.length > OFFICE_PART_BYTES) { skipped++; continue; }   // 組み直した全体も 1 部品の上限まで
      total += data.length;
      files.push({ name: e.name, data, mtime: e.mtime });
    } catch (err) { ignored('展開できない部品は入れない (数えて知らせる)', err); skipped++; }
  }
  if (!files.length) return null;
  return { zip: zipStored(files), kept: files.length, skipped };
}
/* 組み直したときの知らせ */
export function cutZipNote(kept: number): string {
  return 'ファイルの後ろが欠けています (コピーやダウンロードが途中で切れたなど)。頭から読めた ' + kept.toLocaleString('ja-JP') +
    ' 個の部品だけで表示しているため、図・後ろのページやシートなどが抜けていることがあります。';
}

/* 【追加 0.8471】中身の部品のうち展開できない (CRC が合わない・圧縮が壊れた) ものを除いて、圧縮しない ZIP に組み直す。
 *  壊れた部品が無い・全部壊れている・暗号化した部品がある・全体が大きすぎる (OFFICE_PART_BYTES) ときは null。
 *  0.8461 までは、画像 1 つが壊れただけの docx・pptx・xlsx も「ZIP 書庫の中身の大きさが記録と合いません」で全体が開けなかった */
export async function repairBrokenZip(buf: ArrayBuffer): Promise<{ zip: Uint8Array; kept: number; dropped: string[] } | null> {
  let list;
  try { list = ZipReader.listEntries(buf); } catch (e) { ignored('目次が読めなければ組み直さない', e); return null; }
  if (!list.length || list.some(e => e.encrypted)) return null;
  const files: { name: string; data: Uint8Array; mtime?: number }[] = [], dropped: string[] = [];
  let total = 0;
  for (const e of list) {
    if (e.uSize > OFFICE_PART_BYTES) return null;
    try {
      const data = await ZipReader.extract(buf, e, 0, OFFICE_PART_BYTES);
      total += data.length;
      if (total > OFFICE_PART_BYTES) return null;
      files.push({ name: e.name, data, mtime: e.mtime });
    } catch (err) {
      if ((err as { tooLarge?: boolean } | null)?.tooLarge) return null;
      ignored('展開できない部品は除く (名前を知らせる)', err);
      dropped.push(e.name);
    }
  }
  if (!dropped.length || !files.length) return null;
  return { zip: zipStored(files), kept: files.length, dropped };
}
/* 壊れた部品を除いたときの知らせ */
export function brokenZipNote(dropped: string[]): string {
  return '文書の中の部品のうち壊れている ' + dropped.length.toLocaleString('ja-JP') + ' 個 (' + dropped.slice(0, 3).join('・') + (dropped.length > 3 ? ' ほか' : '') +
    ') を除いて表示しています。図や一部のページ・シートが抜けていることがあります。';
}

const REL_NS = /xmlns:([\w.-]+)\s*=\s*["'](?:http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships|http:\/\/purl\.oclc\.org\/ooxml\/officeDocument\/relationships)["']/;
const SLIDE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide';
/* 【追加 0.12184】スライドの並び (presentation.xml の sldId) のうち、行き先の分からないものに仮の行き先 (無い部品) を付けて組み直す。
 *  表示用ライブラリは、部品の無いスライドならその 1 枚だけを飛ばすが、関連 (presentation.xml.rels) に行き先が無いと全体を断る。0.12183 までは 120 枚のうち
 *  1 枚の行き先が欠けただけで、全部が「ビューワの不具合かもしれません」になった。枚数・番号を変えないよう、並びからは除かない。
 *  直す所が無い・PowerPoint でない・読めないときは null */
export async function repairSlideRefs(buf: ArrayBuffer): Promise<{ zip: Uint8Array; slides: number[] } | null> {
  const PRES = 'ppt/presentation.xml', RELS = 'ppt/_rels/presentation.xml.rels';
  try {
    const files: { name: string; data: Uint8Array; mtime?: number }[] = [];
    let total = 0;
    for (const e of ZipReader.listEntries(buf)) {
      if (e.encrypted || e.uSize > OFFICE_PART_BYTES) return null;
      const data = await ZipReader.extract(buf, e, 0, OFFICE_PART_BYTES);
      total += data.length;
      if (total > OFFICE_PART_BYTES) return null;
      files.push({ name: e.name, data, mtime: e.mtime });
    }
    const pres = files.find(f => f.name === PRES), rels = files.find(f => f.name === RELS);
    if (!pres || !rels) return null;
    const td = new TextDecoder(), te = new TextEncoder();
    let px = td.decode(pres.data), rx = td.decode(rels.data);
    const ns = REL_NS.exec(px)?.[1];
    if (!ns || !/<\/(?:[\w.-]+:)?Relationships\s*>/.test(rx)) return null;
    const known = new Set<string>();
    for (const m of rx.matchAll(/<(?:[\w.-]+:)?Relationship\s[^>]*>/g)) {
      const id = /\sId\s*=\s*["']([^"']*)["']/.exec(m[0])?.[1];
      if (id && /\sTarget\s*=\s*["'][^"']+["']/.test(m[0]) && /\sType\s*=\s*["'][^"']*\/slide["']/.test(m[0])) known.add(id);
    }
    const slides: number[] = [];
    let n = 0, add = '';
    const attr = new RegExp('\\s' + ns + ':id\\s*=\\s*(["\'])(.*?)\\1');
    px = px.replace(/<((?:[\w.-]+:)?sldId)(\s[^>]*?)?(\/?)>/g, (all, tag: string, at: string | undefined, end: string) => {
      n++;
      const id = attr.exec(at || '')?.[2];
      if (id !== undefined && known.has(id)) return all;
      slides.push(n);
      const fresh = 'qdLost' + n;
      add += '<Relationship xmlns="http://schemas.openxmlformats.org/package/2006/relationships" Id="' + fresh + '" Type="' + SLIDE_REL + '" Target="slides/qd-lost-' + n + '.xml"/>';
      return '<' + tag + (at || '').replace(attr, '') + ' ' + ns + ':id="' + fresh + '"' + end + '>';
    });
    if (!slides.length) return null;
    rx = rx.replace(/<\/(?:[\w.-]+:)?Relationships\s*>/, m => add + m);
    pres.data = te.encode(px); rels.data = te.encode(rx);
    return { zip: zipStored(files), slides };
  } catch (err) { ignored('読めない部品があれば組み直さない (repairBrokenZip が先に見ている)', err); return null; }
}
/* スライドの行き先を補ったときの知らせ */
export function lostSlideNote(slides: number[]): string {
  return 'スライド ' + slides.slice(0, 5).join('・') + (slides.length > 5 ? ' ほか、合わせて ' + slides.length.toLocaleString('ja-JP') + ' 枚' : '') +
    ' の中身がファイルの中に見つかりません (並びに名前だけがあります)。ほかのスライドを表示しています。';
}
