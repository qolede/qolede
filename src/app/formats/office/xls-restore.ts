// 図形の記録を除いた写しを表示用ライブラリに渡すと、コメントの本文も落ち、最後に開いていたシートも分からないことがある。
// 元のバイトを内蔵の読み取りで読んで、コメントをライブラリのシートの模型に付け直し、開くシートを合わせる。
import { readCfb } from '../../../office-core/common/cfb';
import { readXls } from '../../../office-core/excel/reader';
import { ignored } from '../../../common/ignore';

export interface XlsNotes { active: string | null; sheets: Map<string, { cellRef: string; author: string; text: string }[]>; }

// 内蔵の読み取りの行と列は 1 から数える。列は 0 から数えて名前にする
const colName = (c: number): string => (c >= 26 ? colName(Math.floor(c / 26) - 1) : '') + String.fromCharCode(65 + c % 26);

/** シートの名前ごとのコメントと、開いていたシートの名前 */
export async function readXlsNotes(buf: ArrayBuffer): Promise<XlsNotes> {
  const wb = readXls(readCfb(buf));
  const sheets: XlsNotes['sheets'] = new Map();
  for (const s of wb.sheets) {
    if (s.kind !== 'sheet' || !s.load) continue;
    const notes = (await s.load()).notes;
    if (!notes?.size) continue;
    sheets.set(s.name, [...notes].map(([k, n]) => { const [r, c] = k.split(',').map(Number) as [number, number]; return { cellRef: colName(c - 1) + r, author: n.author, text: n.text }; }));
  }
  return { active: wb.sheets[wb.active]?.name ?? null, sheets };
}

/** ライブラリの表示 v (読み込んだ後) に、コメントを付け直して、開いていたシートを出す。付けられなくても表示は続ける */
export async function restoreXlsNotes(v: any, buf: ArrayBuffer): Promise<void> {
  try {
    const { active, sheets } = await readXlsNotes(buf);
    const names: string[] = v.sheetNames;
    const wb = v.workbook;
    // ライブラリの内側の読み出し口を包む (更新で名前が変わった時は付け直さない)。
    // 初めて出すシートは、できあがったシートとは別の先読みの写しで描かれるので、両方に付ける
    if (sheets.size && typeof wb?.getOrLoadWorksheet === 'function') {
      const attach = <T>(ws: T, i: number): T => {
        const w = ws as { comments?: unknown[]; commentRefs?: string[] } | undefined, list = sheets.get(names[i]!);
        if (w && list && !w.comments?.length) { w.comments = list.map(n => ({ ...n })); w.commentRefs = list.map(n => n.cellRef); }
        return ws;
      };
      const load = wb.getOrLoadWorksheet.bind(wb);
      wb.getOrLoadWorksheet = async (i: number) => attach(await load(i), i);
      if (typeof wb.acquireWorksheetPreviewLease === 'function') {
        const lease = wb.acquireWorksheetPreviewLease.bind(wb);
        wb.acquireWorksheetPreviewLease = async (i: number) => { const r = await lease(i); attach(r.worksheet, i); return r; };
      }
    }
    const at = active === null ? -1 : names.indexOf(active);
    // いま出ているシートは付け直す前に描いてあるので、出し直す
    v.sheetViews?.clear?.();
    await v.goToSheet(at >= 0 ? at : v.sheetIndex);
  } catch (e) { ignored('コメントと開くシートを戻せなくても、表示は続ける', e); }
}
