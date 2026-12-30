// 【追加 0.9914】Excel ブック (xlsx) の部品の文字を乱数で作る (wasm-kernels-9914 と、Chromium での突き合わせ tests/unit/zz の道具が使う)。
// 返すのは 部品の名前 → 文字。browser = true なら、happy-dom で読めない形 (既定の名前空間・接頭辞の付いた要素・CDATA・改行の入った属性) も入れる
import { OfficeError, parseXml } from '../../src/office-core/common/prelude';
import type { OfficeZip } from '../../src/office-core/common/prelude';
import type { readXlsx } from '../../src/office-core/ooxml/xlsx';
export function xlsxGen(seed: number, browser = false): Record<string, string> {
  let s = (seed * 2654435761 + 12345) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PKG_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const SS_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const T = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  // 根の要素の名前空間 (happy-dom は名前空間の付いた要素を getElementsByTagNameNS('*', …) で拾わないので、試験では付けない)
  const rootNs = (ns: string) => browser && r() < 0.8 ? ' xmlns="' + ns + '"' : '';
  const pre = (p: string) => browser && r() < 0.15 ? p + ':' : '';
  const text = () => pick(['', 'a', 'Sheet1', '出来形', 'A & B', '"q"', 'x_x000D_y', '_x0041__x0042_', 'x_x00zz_', '\u3042\u3044', '😀', ' sp ', browser ? 'tab\tx\ny' : 'tab', '<lt>', '_x005F_x0041_']);
  const num = () => pick(['0', '1', '2', '3', '-1', '1.5', '0x1', '1e0', '', ' 2 ', 'abc', '64', '65', '8', '63', '70', '-0', 'Infinity']);
  const bool = () => pick(['1', '0', 'true', 'false', 'TRUE', '', ' 1', 'on']);
  const hex = () => pick(['FF0000', 'ff00ff00', '#123456', 'FF00FF', '12345', 'GG0000', ' 00FF00 ', 'FFFFFFFF', '80808080', 'abcdef']);
  const tint = () => pick(['0.5', '-0.25', '0.39997558519241921', '-0.499984740745262', '0', '1', '-1', '2', '1e300', '-1e300', 'x']);
  const color = (tag = 'color') => {
    const a: string[] = [];
    const k = ri(6);
    if (k === 0) a.push('rgb="' + hex() + '"');
    if (k === 1) a.push('theme="' + pick(['0', '1', '2', '3', '4', '5', '9', '10', '11', '12', '-1', '1.5', '']) + '"');
    if (k === 2) a.push('indexed="' + num() + '"');
    if (k === 3) a.push('auto="' + bool() + '"');
    if (k === 4) { a.push('rgb=""'); a.push('theme="' + pick(['1', '4']) + '"'); }
    if (r() < 0.4) a.push('tint="' + tint() + '"');
    return '<' + tag + (a.length ? ' ' + a.join(' ') : '') + '/>';
  };
  const font = (tag: string) => {
    let o = '<' + tag + '>';
    const kids = ['name', 'rFont', 'sz', 'b', 'i', 'u', 'strike', 'color', 'vertAlign', 'family', 'scheme'];
    for (let n = ri(6); n > 0; n--) {
      const k = pick(kids);
      if (k === 'name' || k === 'rFont') o += r() < 0.2 ? '<' + k + '/>' : '<' + k + ' val="' + esc(pick(['Calibri', 'ＭＳ Ｐゴシック', '', 'Meiryo UI', 'a"b'])) + '"/>';
      else if (k === 'sz') o += '<sz val="' + pick(['11', '10.5', '0', '', 'x', '-3', '1e2']) + '"/>';
      else if (k === 'u') o += r() < 0.3 ? '<u/>' : '<u val="' + pick(['single', 'double', 'none', '', 'singleAccounting']) + '"/>';
      else if (k === 'vertAlign') o += '<vertAlign val="' + pick(['superscript', 'subscript', 'baseline', '']) + '"/>';
      else if (k === 'color') o += color();
      else o += r() < 0.4 ? '<' + k + '/>' : '<' + k + ' val="' + pick(['0', '1', 'false', 'off', 'none', 'true', '']) + '"/>';
    }
    return o + '</' + tag + '>';
  };
  // 部品の場所 (行き先の書き方を変える)
  const parts: Record<string, string> = {};
  const wbPart = pick(['xl/workbook.xml', 'xl/workbook.xml', 'xl/wb2.xml', 'book.xml']);
  const relTarget = (base: string, target: string) => {
    const dir = base.slice(0, base.lastIndexOf('/') + 1);
    const rel = target.startsWith(dir) ? target.slice(dir.length) : '../'.repeat(dir.split('/').length - 1) + target;
    const k = ri(8);
    if (k === 0) return '/' + target;
    if (k === 1) return './' + rel;
    if (k === 2) return rel.replace(/[a-z]/, c => '%' + c.charCodeAt(0).toString(16));
    if (k === 3) return rel.replaceAll('/', '\\');
    if (k === 4 && dir) return '../' + dir + rel;
    if (k === 5) return rel + (r() < 0.5 ? '%E3%81' : '%zz');
    return rel;
  };
  const rels = (base: string, list: [string, string, string, boolean?][]) => {
    let o = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships' + rootNs(PKG_NS) + '>';
    for (const [id, type, target, ext] of list) {
      const a: string[] = [];
      if (r() > 0.05) a.push('Id="' + esc(id) + '"');
      if (r() > 0.03) a.push('Type="' + (r() < 0.9 ? T : '') + type + '"');
      a.push('Target="' + esc(ext ? target : relTarget(base, target)) + '"');
      if (ext) a.push('TargetMode="External"');
      o += '<Relationship ' + a.join(' ') + '/>';
    }
    return o + '</Relationships>';
  };
  if (r() > 0.05) parts['_rels/.rels'] = rels('', [['rId1', 'officeDocument', wbPart], ['rId2', 'core-properties', 'docProps/core.xml']]);
  // 部品
  const dir = wbPart.slice(0, wbPart.lastIndexOf('/') + 1);
  const nSheets = ri(5);
  const wbRels: [string, string, string, boolean?][] = [];
  const sheetParts: string[] = [];
  for (let i = 0; i < nSheets; i++) {
    const kind = pick(['worksheet', 'worksheet', 'worksheet', 'chartsheet', 'dialogsheet']);
    const p = dir + (kind === 'chartsheet' ? 'chartsheets/' : 'worksheets/') + 'sheet' + (i + 1) + '.xml';
    sheetParts.push(p);
    wbRels.push(['rId' + (i + 1), kind, p]);
    if (kind === 'worksheet' && r() > 0.1) parts[p] = sheet();
  }
  if (r() < 0.2) wbRels.push(['rId1', 'worksheet', dir + 'worksheets/dup.xml']);   // 同じ Id
  if (r() < 0.2) wbRels.push(['rIdX', 'hyperlink', 'https://example.invalid/a', true]);
  const themeP = dir + 'theme/theme1.xml', sstP = dir + 'sharedStrings.xml', styP = dir + 'styles.xml';
  if (r() > 0.15) wbRels.push(['rT', 'theme', themeP]);
  if (r() > 0.15) wbRels.push(['rS', 'sharedStrings', sstP]);
  if (r() > 0.15) wbRels.push(['rY', 'styles', styP]);
  // 並びを混ぜる
  for (let i = wbRels.length - 1; i > 0; i--) { const j = ri(i + 1); [wbRels[i], wbRels[j]] = [wbRels[j], wbRels[i]]; }
  const relsPath = dir + '_rels/' + wbPart.slice(dir.length) + '.rels';
  if (r() > 0.05) parts[relsPath] = rels(wbPart, wbRels);
  // workbook
  {
    const rp = pick(['r', 'r', 'rel', 'x']);
    let o = '<?xml version="1.0"?><workbook' + rootNs(SS_NS) + ' xmlns:' + rp + '="' + (r() < 0.95 ? R_NS : 'urn:other') + '">';
    if (r() < 0.7) o += '<workbookPr' + (r() < 0.6 ? ' date1904="' + bool() + '"' : '') + '/>';
    if (r() < 0.7) o += '<bookViews><workbookView' + (r() < 0.7 ? ' activeTab="' + num() + '"' : '') + '/></bookViews>';
    o += '<sheets>';
    for (let i = 0; i < nSheets + (r() < 0.2 ? 1 : 0); i++) {
      const a: string[] = [];
      if (r() > 0.05) a.push('name="' + esc(text()) + '"');
      if (r() < 0.5) a.push('state="' + pick(['visible', 'hidden', 'veryHidden', '', 'x']) + '"');
      const id = r() < 0.9 ? 'rId' + (i + 1) : pick(['rIdX', 'rT', 'none', '']);
      a.push(r() < 0.9 ? rp + ':id="' + id + '"' : 'id="' + id + '"');
      o += '<' + pre('s') + 'sheet ' + a.join(' ') + '/>';
    }
    o += '</sheets>';
    if (r() < 0.1) o += '<extLst><ext><sheet name="ext" ' + rp + ':id="rId1"/></ext></extLst>';
    o += '</workbook>';
    if (o.includes('<s:')) o = o.replace('<workbook', '<workbook xmlns:s="' + SS_NS + '"');
    parts[wbPart] = o;
  }
  // テーマ
  if (r() > 0.1) {
    let o = '<a:theme xmlns:a="' + A_NS + '" name="x">';
    if (!browser) o = '<theme>';
    const p = browser ? 'a:' : '';
    o += '<' + p + 'themeElements><' + p + 'clrScheme name="c">';
    for (const k of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink', 'extra', '__proto__', 'constructor']) {
      if (r() < 0.3) continue;
      const v = ri(4);
      o += '<' + p + k + '>' + (v === 0 ? '<' + p + 'sysClr val="windowText" lastClr="' + hex() + '"/>' : v === 1 ? '<' + p + 'srgbClr val="' + hex() + '"/>' : v === 2 ? '<' + p + 'srgbClr/>' : '') + '</' + p + k + '>';
    }
    o += '</' + p + 'clrScheme><' + p + 'fontScheme name="f">';
    for (const m of ['majorFont', 'minorFont']) {
      if (r() < 0.2) continue;
      o += '<' + p + m + '>';
      if (r() < 0.8) o += '<' + p + 'latin typeface="' + esc(pick(['Calibri', '', 'Yu Gothic'])) + '"/>';
      if (r() < 0.6) o += '<' + p + 'ea typeface="' + esc(pick(['', 'ＭＳ ゴシック'])) + '"/>';
      for (let n = ri(3); n > 0; n--) o += '<' + p + 'font script="' + pick(['Jpan', 'Hang', 'jpan']) + '"' + (r() < 0.8 ? ' typeface="' + pick(['游ゴシック', '', 'Meiryo']) + '"' : '') + '/>';
      o += '</' + p + m + '>';
    }
    o += '</' + p + 'fontScheme><' + p + 'fmtScheme><' + p + 'lnStyleLst>';
    for (let n = ri(4); n > 0; n--) o += '<' + p + 'ln' + (r() < 0.8 ? ' w="' + pick(['6350', '12700', '', 'x', '1e3']) + '"' : '') + '/>';
    o += '</' + p + 'lnStyleLst></' + p + 'fmtScheme></' + p + 'themeElements>' + (browser ? '</a:theme>' : '</theme>');
    parts[themeP] = o;
  }
  // 共有文字列
  if (r() > 0.1) {
    let o = '<sst' + rootNs(SS_NS) + '>';
    for (let n = ri(8); n > 0; n--) {
      o += '<si>';
      const k = ri(4);
      if (k === 0) o += '<t>' + esc(text()) + '</t>';
      else if (k === 1) { if (r() < 0.5) o += '<t xml:space="preserve">' + esc(text()) + '</t>'; for (let m = ri(4); m > 0; m--) o += '<r>' + (r() < 0.7 ? font('rPr') : '') + (r() < 0.9 ? '<t>' + esc(text()) + '</t>' : '') + '</r>'; }
      else if (k === 2) o += '<t>' + esc(text()) + '</t><rPh sb="0" eb="1"><t>ルビ</t></rPh>';
      if (browser && r() < 0.1) o = o.replace(/<t>([^<]*)<\/t>$/, '<t><![CDATA[$1&]]></t>');
      o += '</si>';
    }
    parts[sstP] = o + '</sst>';
  }
  // 書式
  if (r() > 0.1) {
    let o = '<styleSheet' + rootNs(SS_NS) + '>';
    if (r() < 0.5) { o += '<numFmts>'; for (let n = ri(4); n > 0; n--) o += '<numFmt numFmtId="' + pick(['164', '165', '14', '0', '', 'x']) + '"' + (r() < 0.9 ? ' formatCode="' + esc(pick(['0.00', 'yyyy/m/d', '', '[Red]0', '#,##0;[Red]-#,##0'])) + '"' : '') + '/>'; o += '</numFmts>'; }
    if (r() < 0.8) { o += '<fonts>'; for (let n = ri(4); n > 0; n--) o += font('font'); o += '</fonts>'; }
    if (r() < 0.8) {
      o += '<fills>';
      for (let n = ri(5); n > 0; n--) {
        const k = ri(4);
        if (k === 0) o += '<fill><patternFill' + (r() < 0.8 ? ' patternType="' + pick(['none', 'solid', 'gray125', 'gray0625', 'lightGray', 'mediumGray', 'darkGray', 'darkUp', '', 'constructor', 'toString', '__proto__']) + '"' : '') + '>' + (r() < 0.6 ? color('fgColor') : '') + (r() < 0.5 ? color('bgColor') : '') + '</patternFill></fill>';
        else if (k === 1) o += '<fill><gradientFill degree="90">' + (r() < 0.8 ? '<stop position="0">' + (r() < 0.9 ? color() : '') + '</stop><stop position="1">' + color() + '</stop>' : '') + '</gradientFill></fill>';
        else o += '<fill/>';
      }
      o += '</fills>';
    }
    if (r() < 0.8) {
      o += '<borders>';
      for (let n = ri(4); n > 0; n--) {
        const a: string[] = [];
        if (r() < 0.3) a.push('diagonalUp="' + bool() + '"');
        if (r() < 0.3) a.push('diagonalDown="' + bool() + '"');
        o += '<border' + (a.length ? ' ' + a.join(' ') : '') + '>';
        for (const side of ['left', 'start', 'right', 'end', 'top', 'bottom', 'diagonal']) {
          if (r() < 0.4) continue;
          o += '<' + side + (r() < 0.8 ? ' style="' + pick(['thin', 'medium', 'none', '', 'double', 'dashDot']) + '"' : '') + '>' + (r() < 0.6 ? color() : '') + '</' + side + '>';
        }
        o += '</border>';
      }
      o += '</borders>';
    }
    if (r() < 0.9) {
      o += '<cellXfs>';
      for (let n = ri(6); n > 0; n--) {
        const a: string[] = [];
        for (const k of ['fontId', 'fillId', 'borderId', 'numFmtId']) if (r() < 0.7) a.push(k + '="' + (k === 'numFmtId' ? pick(['0', '14', '164', '165', '49', '1.5', '', '-0', '999']) : num()) + '"');
        o += '<xf' + (a.length ? ' ' + a.join(' ') : '') + '>';
        if (r() < 0.5) {
          const b: string[] = [];
          for (const [k, vs] of [['horizontal', ['center', 'left', 'distributed', '']], ['vertical', ['top', 'center', '']], ['wrapText', ['1', 'true', '0', ' 1']], ['indent', ['1', '2.5', '', 'x']], ['textRotation', ['90', '255', '']], ['shrinkToFit', ['1', 'true', ' true ', 'yes']]] as [string, string[]][]) if (r() < 0.5) b.push(k + '="' + pick(vs) + '"');
          o += '<alignment' + (b.length ? ' ' + b.join(' ') : '') + '/>';
        }
        o += '</xf>';
      }
      o += '</cellXfs>';
    }
    if (r() < 0.3) { o += '<colors><indexedColors>'; for (let n = ri(12); n > 0; n--) o += '<rgbColor rgb="' + hex() + '"/>'; o += '</indexedColors></colors>'; }
    parts[styP] = o + '</styleSheet>';
  }
  // 1 つの部品だけ壊す
  if (r() < 0.25) {
    const names = Object.keys(parts);
    const n = pick(names);
    const t = parts[n];
    const k = ri(5);
    parts[n] = k === 0 ? '' : k === 1 ? '<x' : k === 2 ? t.slice(0, ri(t.length)) : k === 3 ? '<html/>' : t.replace(/<\/[a-zA-Z:]+>$/, '<b></c>');
  }
  return parts;

  function sheet() {
    let o = '<worksheet' + rootNs(SS_NS) + '><sheetData>';
    for (let row = 1; row <= 1 + ri(3); row++) {
      o += '<row r="' + row + '">';
      for (let c = 0; c < ri(4); c++) {
        const t = pick(['s', 'n', 'inlineStr', 'str', 'b', '']);
        o += '<c r="' + 'ABCD'[c] + row + '" s="' + pick(['0', '1', '2', '5']) + '"' + (t ? ' t="' + t + '"' : '') + '>' + (t === 'inlineStr' ? '<is>' + (r() < 0.5 ? '<t>i</t>' : '<r>' + font('rPr') + '<t>j</t></r>') + '</is>' : '<v>' + pick(['0', '1', '2', '3.5', '7']) + '</v>') + '</c>';
      }
      o += '</row>';
    }
    return o + '</sheetData></worksheet>';
  }
}

// ---- 突き合わせの道具 (vitest と Chromium の両方で使う) ----
/** happy-dom が付けない属性の名前空間を付け直す (r:id など) */
export function fixNs(d: Document) {
  const nsOf = (e: Element | null, p: string): string | null => {
    for (; e; e = e.parentElement) { const v = e.getAttribute('xmlns:' + p); if (v !== null) return v; }
    return p === 'xml' ? 'http://www.w3.org/XML/1998/namespace' : null;
  };
  for (const e of Array.from(d.getElementsByTagName('*'))) {
    for (const a of Array.from(e.attributes)) {
      const i = a.name.indexOf(':');
      if (i < 0 || a.name.startsWith('xmlns')) continue;
      const ns = nsOf(e, a.name.slice(0, i));
      if (ns && a.namespaceURI !== ns) { const v = a.value; e.removeAttribute(a.name); e.setAttributeNS(ns, a.name, v); }
    }
  }
  return d;
}
export function zipOf(parts: Record<string, string>, fix: boolean): OfficeZip {
  const norm = (n: string) => String(n).replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase();
  const m = new Map(Object.entries(parts).map(([k, v]) => [norm(k), v]));
  return {
    has: n => m.has(norm(n)), names: () => [...m.keys()], size: n => (m.get(norm(n)) ?? '').length,
    bytes: async n => { const t = m.get(norm(n)); return t === undefined ? null : new TextEncoder().encode(t); },
    text: async n => m.get(norm(n)) ?? null,
    xml: async n => { const t = m.get(norm(n)); if (t === undefined) return null; const d = parseXml(t, n); return fix ? fixNs(d) : d; }
  };
}
/** Map・関数・要素を外して比べられる形に (書式付き文字の fontEl は 0.9913 までだけが持つ手がかりなので外す) */
export function plain(x: unknown): unknown {
  if (x instanceof Map) return [...x.entries()].map(([k, v]) => [k, plain(v)]);
  if (Array.isArray(x)) return x.map(plain);
  if (typeof x === 'function') return 'fn';
  if (typeof x === 'number' && Object.is(x, -0)) return '-0';
  if (typeof x === 'number' && !Number.isFinite(x)) return String(x);
  if (x && typeof x === 'object' && 'nodeType' in x) return 'el';
  if (x && typeof x === 'object') {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(x).sort()) if (k !== 'fontEl') o[k] = plain((x as Record<string, unknown>)[k]);
    return o;
  }
  return x;
}
async function run(read: () => Promise<unknown>): Promise<unknown> {
  try { return plain(await read()); } catch (e) { return { err: e instanceof OfficeError ? 'OfficeError:' + e.message : String(e) }; }
}
/** ブックと、各シート・グラフシートを読んだもの */
export async function bookOf(read: typeof readXlsx, z: OfficeZip): Promise<unknown> {
  let wb: Awaited<ReturnType<typeof readXlsx>>;
  try { wb = await read(z, { urls: [] }); } catch (e) { return { err: e instanceof OfficeError ? 'OfficeError:' + e.message : String(e) }; }
  const sheets = [];
  for (const s of wb.sheets) sheets.push({ load: s.load ? await run(s.load) : null, chart: s.chart ? await run(s.chart) : null });
  return { wb: plain(wb), sheets };
}


/** 【追加 0.9915】シート 1 枚 (行・セルの種類・列・結合・リンク・表示・図) とその関係の文字。big なら行を多くする */
export function sheetGen(seed: number, browser = false, rowsN = 30): { sheet: string; rels: string | null } {
  let s = (seed * 2246822519 + 777) >>> 0;
  const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const ri = (n: number) => Math.floor(r() * n);
  const pick = <T>(a: T[]): T => a[ri(a.length)];
  const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const ref = () => pick(['A1', 'B2', '$C$3', 'aa10', 'Z', '7', '', 'A0', 'XFD1048576', 'XFE1', 'A1048577', 'ıA1', 'B 2', 'A-1', 'A+3', '$A$1:$B$2', 'A1:C3', 'C3:A1', 'A1:XFD1048576', 'A9007199254740993', 'A1:', ':B2', 'A1:B2:C3', 'A1e2', 'A0x10']);
  const num = () => pick(['0', '1', '2.5', '-3', '1e3', '', 'x', '0x10', ' 4 ', '-0', '15', '1e400']);
  const bool = () => pick(['1', '0', 'true', 'false', ' true', 'yes', '']);
  const text = () => pick(['a', '出来形', 'x_x000D_y', 'A & B', '', ' sp ', '😀', '_x0041_']);
  const font = () => {
    let o = '<rPr>';
    for (let n = ri(4); n > 0; n--) o += pick(['<b/>', '<i val="0"/>', '<sz val="9"/>', '<rFont val="Meiryo"/>', '<u/>', '<u val="none"/>', '<color theme="4" tint="0.4"/>', '<color indexed="10"/>', '<color rgb="FF112233"/>', '<vertAlign val="subscript"/>', '<strike/>']);
    return o + '</rPr>';
  };
  const ws = browser && r() < 0.7 ? ' xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"' : '';
  let o = '<?xml version="1.0" encoding="UTF-8"?><worksheet' + ws + ' xmlns:r="' + R_NS + '">';
  if (r() < 0.6) {
    o += '<sheetViews><sheetView' + (r() < 0.4 ? ' showGridLines="' + pick(['0', 'false', '1', 'False']) + '"' : '') + (r() < 0.3 ? ' showZeros="' + pick(['0', 'false', '1']) + '"' : '') + '>';
    if (r() < 0.6) o += '<pane' + (r() < 0.8 ? ' state="' + pick(['frozen', 'frozenSplit', 'split', 'xfrozen', '']) + '"' : '') + (r() < 0.7 ? ' ySplit="' + num() + '"' : '') + (r() < 0.7 ? ' xSplit="' + num() + '"' : '') + '/>';
    o += '</sheetView></sheetViews>';
  }
  if (r() < 0.6) o += '<sheetFormatPr' + (r() < 0.6 ? ' defaultRowHeight="' + num() + '"' : '') + (r() < 0.4 ? ' defaultColWidth="' + num() + '"' : '') + (r() < 0.4 ? ' baseColWidth="' + num() + '"' : '') + (r() < 0.3 ? ' zeroHeight="' + bool() + '"' : '') + '/>';
  if (r() < 0.6) { o += '<cols>'; for (let n = ri(4); n > 0; n--) o += '<col min="' + num() + '" max="' + pick(['1', '3', '16384', '20000', '', 'x']) + '"' + (r() < 0.7 ? ' width="' + num() + '"' : '') + (r() < 0.3 ? ' hidden="' + bool() + '"' : '') + (r() < 0.4 ? ' s="' + pick(['', '1', '2']) + '"' : '') + (r() < 0.3 ? ' style="3"' : '') + '/>'; o += '</cols>'; }
  o += '<sheetData>';
  let rowNo = 0;
  for (let i = 0; i < rowsN; i++) {
    rowNo += 1 + (r() < 0.2 ? ri(5) : 0);
    const ra = r() < 0.85 ? ' r="' + (r() < 0.05 ? pick(['x', '', '1.5', '-2', '0x3']) : rowNo) + '"' : '';
    const extra = (r() < 0.2 ? ' ht="' + num() + '"' : '') + (r() < 0.1 ? ' hidden="' + bool() + '"' : '') + (r() < 0.15 ? ' s="' + num() + '" customFormat="' + bool() + '"' : '');
    if (r() < 0.05) { o += '<row' + ra + extra + '/>'; continue; }
    o += '<row' + ra + extra + '>';
    for (let c = ri(6); c > 0; c--) {
      const t = pick(['', 'n', 's', 's', 'str', 'inlineStr', 'b', 'e', 'd', 'x', 'S']);
      const at = (r() < 0.8 ? ' r="' + (r() < 0.8 ? 'ABCDEFGH'[ri(8)] + rowNo : ref()) + '"' : '') + (r() < 0.5 ? ' s="' + pick(['0', '1', '2', '', 'x', '1.5']) + '"' : '') + (t ? ' t="' + t + '"' : '');
      let body = '';
      if (t === 'inlineStr') body = r() < 0.1 ? '' : '<is>' + (r() < 0.5 ? '<t>' + esc(text()) + '</t>' : (r() < 0.5 ? '<t>前</t>' : '') + '<r>' + (r() < 0.7 ? font() : '') + '<t>' + esc(text()) + '</t></r><r><t>後</t></r>') + '</is>';
      else if (r() < 0.9) body = (r() < 0.2 ? '<f>SUM(A1)</f>' : '') + '<v>' + esc(t === 'd' ? pick(['2024-01-02', '2024-01-02T03:04:05', '2024-01-02T03:04:05Z', '2024-01-02T03:04:05+09:00', '1899-12-31', '1900-02-28T12:00', 'x', ' 2024-03-04 ', '2024/05/06']) : t === 'b' ? pick(['1', '0', ' 1 ', 'true']) : t === 's' ? pick(['0', '1', '2', '3', '9', '-1', 'x', '1.5']) : pick(['1', '2.5', '-0', 'x', '1e5', '', ' 3 ', '#N/A', 'a_x0041_b'])) + '</v>';
      o += '<c' + at + '>' + body + '</c>';
    }
    o += '</row>';
  }
  o += '</sheetData>';
  if (r() < 0.5) { o += '<mergeCells>'; for (let n = ri(4); n > 0; n--) o += r() < 0.1 ? '<mergeCell/>' : '<mergeCell ref="' + ref() + '"/>'; o += '</mergeCells>'; }
  const rels: string[] = [];
  if (r() < 0.6) {
    o += '<hyperlinks>';
    for (let n = ri(5); n > 0; n--) {
      const a: string[] = [];
      if (r() < 0.9) a.push('ref="' + ref() + '"');
      if (r() < 0.6) { const id = 'h' + n; a.push(pick(['r:id', 'r:id', 'id']) + '="' + id + '"'); if (r() < 0.9) rels.push('<Relationship Id="' + id + '" Type="http://x/hyperlink" Target="' + esc(pick(['https://e.invalid/a', ' http://e.invalid/#x ', 'javascript:alert(1)', 'MAILTO:a@e.invalid', 'file:///c', ''])) + '"' + (r() < 0.9 ? ' TargetMode="External"' : '') + '/>'); }
      if (r() < 0.5) a.push('location="' + esc(pick(['Sheet2!A1', "'a b'!B3", '', 'top'])) + '"');
      o += '<hyperlink ' + a.join(' ') + '/>';
    }
    o += '</hyperlinks>';
  }
  if (r() < 0.2) { o += '<drawing r:id="d1"/>'; if (r() < 0.8) rels.push('<Relationship Id="d1" Type="http://x/drawing" Target="../drawings/none.xml"' + (r() < 0.2 ? ' TargetMode="External"' : '') + '/>'); }
  o += '</worksheet>';
  const relsText = rels.length || r() < 0.3 ? '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.join('') + '</Relationships>' : null;
  return { sheet: o, rels: relsText };
}

/**
 * 【追加 0.9915】happy-dom で 0.9914 までの読み (DOMParser) を Chromium と同じに動かすための差し替え (試験だけ)。
 * getElementsByTagNameNS('*', 名前) が何も返さない (名前空間の無い要素も) ので局所名で探すものに替え、DOMParser の結果の
 * 接頭辞の付いた属性 (r:id など) に名前空間を付け直す (happy-dom は属性の名前空間を持たない)
 */
export function patchHappyDom() {
  const sample = new DOMParser().parseFromString('<a><b/></a>', 'application/xml');
  const owner = (o: object) => { let p = Object.getPrototypeOf(o); while (p && !Object.prototype.hasOwnProperty.call(p, 'getElementsByTagNameNS')) p = Object.getPrototypeOf(p); return p; };
  for (const P of [...new Set([owner(sample), owner(sample.documentElement)])] as { getElementsByTagNameNS(ns: string | null, n: string): unknown; __qd?: boolean }[]) {
    if (P.__qd) continue;
    P.__qd = true;
    const orig = P.getElementsByTagNameNS;
    P.getElementsByTagNameNS = function (this: Document | Element, ns: string | null, name: string) {
      if (ns !== '*') return orig.call(this, ns, name);
      const out: Element[] = [];
      const walk = (e: Element) => { for (let c = e.firstElementChild; c; c = c.nextElementSibling) { if (c.localName === name) out.push(c); walk(c); } };
      if ('documentElement' in this) { const r = this.documentElement; if (r) { if (r.localName === name) out.push(r); walk(r); } } else walk(this);
      return out;
    };
  }
  const DP = DOMParser.prototype as DOMParser & { __qd?: boolean };
  if (!DP.__qd) {
    DP.__qd = true;
    const parse = DP.parseFromString;
    DP.parseFromString = function (this: DOMParser, t: string, type: DOMParserSupportedType) { const d = parse.call(this, t, type); return type === 'application/xml' ? fixNs(d) : d; } as typeof parse;
  }
}
