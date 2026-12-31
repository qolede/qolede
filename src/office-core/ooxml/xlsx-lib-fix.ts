// =================================================================================================
// 【追加 0.18401】表示用ライブラリへ渡す前の Excel (xlsx) の手直し (ECMA-376 Part 1 の 18.3.1.10)。
//   ・条件付き書式の duplicateValues (重複する値)・uniqueValues (一意の値) はライブラリが当てないので、COUNTIF の式の条件にする。
// 直す所が無ければ null (呼ぶ側は元のまま渡す)。内蔵の読み取りはこの条件を読めるので、直す前のバイト列を渡す
// =================================================================================================
import { XLSX_LIB_FIX_BYTES, XLSX_LIB_FIX_CF_CELLS } from '../../common/limits';
import { ignored } from '../../common/ignore';
import { ZipReader } from '../../common/archive/zip';
import { storedZip } from './flat-opc';
import { openZip } from '../common/prelude';

const RE_DUP = /type\s*=\s*["'](?:duplicate|unique)Values["']/;
const colNum = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colName = (n: number): string => (n > 26 ? colName(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);

/* sqref の範囲の並びから、式の起点 (左上) と数える範囲。読めない・広すぎるときは null */
function rangesOf(sqref: string): { top: string; abs: string[] } | null {
  let cells = 0, r0 = Infinity, c0 = Infinity;
  const abs: string[] = [];
  for (const t of sqref.trim().split(/\s+/)) {
    const m = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/.exec(t);
    if (!m) return null;
    const c1 = colNum(m[1]!), r1 = +m[2]!, c2 = m[3] ? colNum(m[3]) : c1, r2 = m[4] ? +m[4] : r1;
    cells += (Math.abs(r2 - r1) + 1) * (Math.abs(c2 - c1) + 1);
    r0 = Math.min(r0, r1, r2); c0 = Math.min(c0, c1, c2);
    abs.push('$' + m[1] + '$' + r1 + ':$' + (m[3] ?? m[1]) + '$' + r2);
  }
  return cells <= XLSX_LIB_FIX_CF_CELLS ? { top: colName(c0) + r0, abs } : null;
}
/* シート 1 つの XML を直す (直さなければ元の文字) */
export function fixDuplicateRules(xml: string): string {
  return xml.replace(/<((?:[\w.-]+:)?)conditionalFormatting\b([^>]*)>([\s\S]*?)<\/\1conditionalFormatting>/g, (all, p: string, attrs: string, body: string) => {
    const sqref = /\bsqref\s*=\s*["']([^"']*)["']/.exec(attrs)?.[1];
    const g = RE_DUP.test(body) && sqref ? rangesOf(sqref) : null;
    if (!g) return all;
    const out = body.replace(/<((?:[\w.-]+:)?)cfRule\b([^>]*?)(?:\/>|>[\s\S]*?<\/\1cfRule>)/g, (rule, q: string, a: string) => {
      const type = /\btype\s*=\s*["'](duplicate|unique)Values["']/.exec(a)?.[1];
      if (!type) return rule;
      const count = g.abs.map(r => 'COUNTIF(' + r + ',' + g.top + ')').join('+');
      const formula = 'AND(LEN(' + g.top + ')&gt;0,(' + count + ')' + (type === 'duplicate' ? '&gt;1' : '=1') + ')';
      return '<' + q + 'cfRule' + a.replace(/\btype\s*=\s*["'](?:duplicate|unique)Values["']/, 'type="expression"')
        + '><' + q + 'formula>' + formula + '</' + q + 'formula></' + q + 'cfRule>';
    });
    return '<' + p + 'conditionalFormatting' + attrs + '>' + out + '</' + p + 'conditionalFormatting>';
  });
}
/* ライブラリへ渡す xlsx (ZIP)。直す所が無い・読めない・大きすぎるときは null */
export async function xlsxLibFixZip(buf: ArrayBuffer): Promise<Uint8Array | null> {
  try {
    const z = await openZip(buf);
    const names = ZipReader.listEntries(buf).map(e => e.name.replaceAll('\\', '/').replace(/^\/+/, '')).filter(x => !x.endsWith('/'));
    if (names.reduce((s, x) => s + z.size(x.toLowerCase()), 0) > XLSX_LIB_FIX_BYTES) return null;
    const out = new Map<string, Uint8Array>();
    for (const name of names.filter(x => /^xl\/worksheets\/[^/]+\.xml$/i.test(x))) {
      const text = await z.text(name.toLowerCase());
      if (!text || !RE_DUP.test(text)) continue;
      const fixed = fixDuplicateRules(text);
      if (fixed !== text) out.set(name, new TextEncoder().encode(fixed));
    }
    if (!out.size) return null;
    const files: { name: string; data: Uint8Array }[] = [];
    for (const name of names) {
      const data = out.get(name) ?? await z.bytes(name.toLowerCase());
      if (data) files.push({ name, data });
    }
    return storedZip(files);
  } catch (e) {
    ignored('直せない xlsx は元のまま渡す', e);
    return null;
  }
}
