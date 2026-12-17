// 【追加 0.8441】後ろが欠けた (終端レコード・目次の無い) Office の ZIP を、頭から拾えた部品だけで組み直す。
// コピーやダウンロードが途中で切れた docx・pptx・xlsx・odt などは、0.8431 までは「ZIP 書庫として読めませんでした (終端レコードがありません)」で
// 何も出せなかった (表示用ライブラリにはその知らせを英語で断られた)。部品は書いてあった順のまま、圧縮しない ZIP に入れ直す
// (OpenDocument の mimetype が先頭のまま)。中身が最後まで無い部品・展開できない部品は入れない。
import { ZipReader } from '../common/zip';
import { zipStored } from '../common/zip-write';
import { OFFICE_PART_BYTES } from '../common/limits';
import { ignored } from '../common/ignore';

/** 組み直した ZIP と、入れた部品の数・入れられなかった部品の数 (拾えた一覧のうち)。後ろが欠けた ZIP でなければ null */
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
/** 組み直したときの知らせ */
export function cutZipNote(kept: number): string {
  return 'ファイルの後ろが欠けています (コピーやダウンロードが途中で切れたなど)。頭から読めた ' + kept.toLocaleString('ja-JP') +
    ' 個の部品だけで表示しているため、図・後ろのページやシートなどが抜けていることがあります。';
}

/** 【追加 0.8471】中身の部品のうち展開できない (CRC が合わない・圧縮が壊れた) ものを除いて、圧縮しない ZIP に組み直す。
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
/** 壊れた部品を除いたときの知らせ */
export function brokenZipNote(dropped: string[]): string {
  return '文書の中の部品のうち壊れている ' + dropped.length.toLocaleString('ja-JP') + ' 個 (' + dropped.slice(0, 3).join('・') + (dropped.length > 3 ? ' ほか' : '') +
    ') を除いて表示しています。図や一部のページ・シートが抜けていることがあります。';
}
