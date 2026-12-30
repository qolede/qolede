// @vitest-environment happy-dom
// 【追加 0.9839】XML スプレッドシート 2003 の読み (XML・書式・セル・数式の A1 の形・日付の通し番号) を rust/kernels/src/xmlss.rs と xml.rs にした。
// readSpreadsheetMl の結果 (全部のシートを順に読んだ後のブック・シート) が 0.9838 の TypeScript (tests/unit/ref/xmlss-ts.ts に凍結) と
// 同じになるかを、作ったブック (書式の親の鎖・回る親・名前の表示形式・罫線・模様・行と列の繰り返し・結合・数式・書式付きの文字・日付・
// 実体と文字参照・CDATA・コメント) で比べる。壊れた XML は読めた所の範囲がブラウザーと違いうるので、例外が OfficeError であることだけ見る。回数は KERNELS_FUZZ
import { describe, expect, test } from 'vitest';
import { readSpreadsheetMl } from '../../src/office-core/ooxml/xmlss';
import { OfficeError } from '../../src/office-core/common/prelude';
import * as Ref from './ref/xmlss-ts';

const N = Number(process.env.KERNELS_FUZZ || 1500);
// happy-dom の DOMParser は CDATA を読めない (壊れた扱いになる) ので、前の TS と比べるブックには入れない。CDATA 入りのブックと、それを壊したもの
// (読めた所の範囲) は、Chromium の上で前の TS と比べて一致を確かめた (2026-12-18、作ったブック 6,000・壊したもの 2.4 万)
const CDATA = false;
let seed = 9839;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)];
const maybe = (p: number) => rnd(1000) < p * 1000;

/** Map・関数を外して比べられる形に */
function plain(x: unknown): unknown {
  if (x instanceof Map) return [...x.entries()].map(([k, v]) => [k, plain(v)]);
  if (Array.isArray(x)) return x.map(plain);
  if (x instanceof Date) return 'date:' + x.getTime();
  if (typeof x === 'function') return 'fn';
  if (typeof x === 'number' && Number.isNaN(x)) return 'NaN';
  if (x && typeof x === 'object') { const o: Record<string, unknown> = {}; for (const k of Object.keys(x).sort()) o[k] = plain((x as Record<string, unknown>)[k]); return o; }
  return x;
}
type Reader = (text: string, notes?: string[]) => { wb: { sheets: { load?: () => Promise<unknown> }[] }; props: unknown };
async function run(read: Reader, text: string) {
  try {
    const notes: string[] = [];
    const { wb, props } = read(text, notes);
    const sheets: unknown[] = [];
    for (const s of wb.sheets) sheets.push(await s.load!());
    return plain({ wb, props, sheets });
  } catch (e) {
    return { err: e instanceof OfficeError ? 'OfficeError:' + e.message : String(e) };
  }
}

const ESC = ['&amp;', '&lt;', '&gt;', '&quot;', '&apos;', '&#65;', '&#x3042;', '&#x1F600;', '&#10;', '&#9;'];
const word = () => pick(['', 'a', 'B', 'abc', '見出し', ' x ', 'Sum', '0', '12', 'é', ESC[rnd(ESC.length)], 'R1C1', 'x' + ESC[rnd(ESC.length)] + 'y']);
const numStr = () => pick(['', '0', '1', '2', '3', '-1', '1.5', '1e3', ' 7 ', 'abc', '0x10', '-0', '2.4', '1048576', '16384', '20000', 'Infinity', '.5', '5.', '1e400', '90', '-120', '45.5']);
const color = () => pick(['#FF0000', '#00ff00', '0000FF', 'FF123456', 'red', '', '#12345', ' #ABCDEF ']);
const attr = (k: string, v: string, ns = 'ss:') => ` ${ns}${k}="${v}"`;

function style(id: string, ids: string[]): string {
  let a = attr('ID', id);
  if (maybe(0.5)) a += attr('Parent', pick([...ids, 'nope', '', 'Default']));
  if (maybe(0.2)) a += attr('Name', 'n' + id);
  let s = `<Style${a}>`;
  if (maybe(0.6)) {
    let f = '';
    if (maybe(0.5)) f += attr('FontName', pick(['ＭＳ 明朝', 'Arial', '', '"Bad;Font"', '()', 'Meiryo UI']));
    if (maybe(0.5)) f += attr('Size', numStr());
    if (maybe(0.4)) f += attr('Color', color());
    for (const k of ['Bold', 'Italic', 'StrikeThrough']) if (maybe(0.3)) f += attr(k, pick(['1', '0', 'true', 'True', 'TRUE', '']));
    if (maybe(0.3)) f += attr('Underline', pick(['Single', 'Double', 'DoubleAccounting', 'None', '']));
    if (maybe(0.3)) f += attr('VerticalAlign', pick(['Superscript', 'Subscript', 'None', '']));
    s += `<Font${f}/>`;
  }
  if (maybe(0.5)) {
    let f = '';
    if (maybe(0.5)) f += attr('Horizontal', pick(['Left', 'Center', 'Right', 'Fill', 'Justify', 'CenterAcrossSelection', 'Distributed', 'JustifyDistributed', 'Automatic', '']));
    if (maybe(0.5)) f += attr('Vertical', pick(['Top', 'Center', 'Bottom', 'Justify', 'Distributed', 'JustifyDistributed', 'Automatic', '']));
    for (const k of ['WrapText', 'ShrinkToFit', 'VerticalText']) if (maybe(0.2)) f += attr(k, pick(['1', '0', 'true']));
    if (maybe(0.3)) f += attr('Indent', numStr());
    if (maybe(0.3)) f += attr('Rotate', numStr());
    s += `<Alignment${f}/>`;
  }
  if (maybe(0.4)) {
    s += '<Borders>';
    for (let i = rnd(7); i > 0; i--) {
      let f = attr('Position', pick(['Left', 'Right', 'Top', 'Bottom', 'DiagonalLeft', 'DiagonalRight', 'Middle', '']));
      if (maybe(0.9)) f += attr('LineStyle', pick(['Continuous', 'Double', 'Dot', 'Dash', 'DashDot', 'DashDotDot', 'SlantDashDot', 'None', '']));
      if (maybe(0.6)) f += attr('Weight', pick(['0', '1', '2', '3', '', 'x']));
      if (maybe(0.4)) f += attr('Color', color());
      s += `<Border${f}/>`;
    }
    s += '</Borders>';
  }
  if (maybe(0.4)) {
    let f = '';
    if (maybe(0.7)) f += attr('Color', color());
    if (maybe(0.7)) f += attr('Pattern', pick(['Solid', 'None', 'Gray50', '', 'HorzStripe']));
    if (maybe(0.3)) f += attr('PatternColor', color());
    s += `<Interior${f}/>`;
  }
  if (maybe(0.4)) s += maybe(0.1) ? '<NumberFormat/>' : `<NumberFormat${attr('Format', pick(['General', 'General Number', 'Short Date', 'Long Date', 'Currency', 'Percent', 'Yes/No', '0.00', '#,##0', '', '@', 'Fixed', 'Medium Time']))}/>`;
  return s + '</Style>';
}

function rich(depth: number): string {
  let s = '';
  for (let i = rnd(4) + 1; i > 0; i--) {
    const k = rnd(depth > 3 ? 2 : 12);
    if (k === 0) s += word();
    else if (k === 1) s += maybe(0.5) && CDATA ? `<![CDATA[c<${word()}]]>` : '<!-- c -->';
    else if (k === 2) s += '<BR/>';
    else if (k === 3) s += `<Font${maybe(0.5) ? ' html:Color="' + color() + '"' : ''}${maybe(0.4) ? ' html:Face="' + pick(['Arial', '', 'ＭＳ ゴシック']) + '"' : ''}${maybe(0.4) ? ' html:Size="' + numStr() + '"' : ''}${maybe(0.2) ? ' Color="#00FF00"' : ''}>${rich(depth + 1)}</Font>`;
    else { const t = pick(['B', 'I', 'U', 'S', 'Sup', 'Sub', 'b', 'Span', 'sup']); s += `<${t}>${rich(depth + 1)}</${t}>`; }
  }
  return s;
}

const date = () => pick(['2024-04-01T00:00:00.000', '1900-01-01T00:00:00', '1900-03-01T12:00:00', '1899-12-31T06:00:00.000', '1900-02-28T23:59:59.999',
  '1899-12-30T00:00:00', '2024-13-40T25:61:61', '0050-06-15T00:00:00', '9999-12-31T23:59:59.9999', '2024-04-01', '2024-04-01T09:30', 'x', '', ' 2020-01-02T03:04:05.6 ',
  '1904-01-01T00:00:00', '2024-00-00T00:00:00', '1800-01-01T00:00:00']);
const formula = () => pick(['=R[-3]C[2]*2', '=RC[-1]', '=SUM(R1C1:R2C3)+"RC"', '=R1C1', '=RC', '=R[1]C[1]+R[-100]C', '="R1C1"&R2C2', '=R5C', '=RC5', '=R2C3a', '=R2C3(',
  '=ABS(R[-1]C)', '=x.R1C1', '=_R1C1', '=R1048577C1', '=R1C16385', '="a""R1C1"""&RC', '="unterminated R1C1', '=R[0]C[0]', '=R12C12R3C3', '=R[-1]C[-1]:R[1]C[1]', '', '=1+2']);

function cell(ids: string[]): string {
  let a = '';
  if (maybe(0.3)) a += attr('Index', numStr());
  if (maybe(0.15)) a += attr('MergeAcross', pick(['1', '2', '0', '-1', '20000']));
  if (maybe(0.1)) a += attr('MergeDown', pick(['1', '3', '0', '1048575']));
  if (maybe(0.4)) a += attr('StyleID', pick([...ids, 'nope', '']));
  if (maybe(0.15)) a += attr('Formula', formula().replaceAll('&', '&amp;').replaceAll('"', '&quot;'));
  if (maybe(0.1)) a += attr('HRef', pick(['https://example.com/', ' http://x/ ', 'mailto:a@b', 'javascript:alert(1)', 'HTTPS://Y/', '']));
  if (maybe(0.15)) return `<Cell${a}/>`;
  const ty = pick(['Number', 'String', 'DateTime', 'Boolean', 'Error', '', 'Other']);
  const val = ty === 'Number' ? numStr() : ty === 'DateTime' ? date() : ty === 'Boolean' ? pick(['1', '0', 'TRUE', 'true', ' True ', 'x']) : ty === 'Error' ? pick(['#N/A', '', ' #DIV/0! ']) : (maybe(0.3) ? rich(0) : word());
  const data = maybe(0.2) ? `<ss:Data ss:Type="${ty}" xmlns="http://www.w3.org/TR/REC-html40">${val}</ss:Data>` : `<Data${ty ? ' ss:Type="' + ty + '"' : ''}>${val}</Data>`;
  return `<Cell${a}>${maybe(0.1) ? '<Comment><Data>c</Data></Comment>' : ''}${data}</Cell>`;
}

function book(): string {
  const n = rnd(6);
  const ids = Array.from({ length: n }, (_, i) => 's' + i);
  let s = '<?xml version="1.0"?>\r\n<?mso-application progid="Excel.Sheet"?>\n';
  s += '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:html="http://www.w3.org/TR/REC-html40">\n';
  if (maybe(0.6)) {
    s += '<DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">';
    for (const k of ['Title', 'Subject', 'Author', 'LastAuthor']) if (maybe(0.5)) s += `<${k}>${word()}</${k}>`;
    for (const k of ['Created', 'LastSaved']) if (maybe(0.5)) s += `<${k}>${pick(['2026-12-05T01:02:03Z', '2024-02-30', '2024-01-01', 'x', ''])}</${k}>`;
    s += '</DocumentProperties>';
  }
  if (maybe(0.6)) {
    s += '<ExcelWorkbook xmlns="urn:schemas-microsoft-com:office:excel">';
    if (maybe(0.5)) s += `<ActiveSheet>${pick(['0', '1', '2', '5', '-1', 'x', '1.5', ' 1 '])}</ActiveSheet>`;
    if (maybe(0.2)) s += '<Date1904/>';
    s += '</ExcelWorkbook>';
  }
  if (maybe(0.9)) {
    s += '<Styles>';
    if (maybe(0.8)) s += style('Default', ids);
    for (const id of ids) s += style(id, ids);
    s += '</Styles>';
  }
  const nws = rnd(4) + (maybe(0.05) ? 0 : 1);
  for (let w = 0; w < nws; w++) {
    s += `<Worksheet${maybe(0.8) ? attr('Name', word()) : ''}>`;
    if (maybe(0.9)) {
      let ta = '';
      if (maybe(0.3)) ta += attr('DefaultColumnWidth', numStr());
      if (maybe(0.3)) ta += attr('DefaultRowHeight', numStr());
      if (maybe(0.2)) ta += attr('StyleID', pick([...ids, '']));
      s += `<Table${ta}>`;
      for (let i = rnd(4); i > 0; i--) {
        let a = '';
        if (maybe(0.3)) a += attr('Index', numStr());
        if (maybe(0.3)) a += attr('Span', numStr());
        if (maybe(0.5)) a += attr('Width', numStr());
        if (maybe(0.3)) a += attr('StyleID', pick([...ids, '']));
        if (maybe(0.2)) a += attr('Hidden', '1');
        s += `<Column${a}/>`;
      }
      for (let i = rnd(6); i > 0; i--) {
        let a = '';
        if (maybe(0.3)) a += attr('Index', numStr());
        const nc = rnd(6);
        if (maybe(0.2)) a += attr('Span', pick(nc ? ['1', '3', '0', '-2', '40'] : ['1', '3', '2000', '1048575', '0', '-2']));
        if (maybe(0.3)) a += attr('Height', numStr());
        if (maybe(0.15)) a += attr('Hidden', pick(['1', '0']));
        if (maybe(0.2)) a += attr('StyleID', pick([...ids, '']));
        s += `<Row${a}>`;
        for (let j = nc; j > 0; j--) s += cell(ids);
        s += '</Row>\n';
      }
      s += '</Table>';
    }
    if (maybe(0.6)) {
      s += '<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">';
      if (maybe(0.3)) s += `<Visible>${pick(['SheetHidden', 'SheetVeryHidden', 'SheetVisible', ' SheetHidden '])}</Visible>`;
      if (maybe(0.3)) s += '<Selected/>';
      if (maybe(0.3)) s += `<FreezePanes/><SplitHorizontal>${numStr()}</SplitHorizontal><SplitVertical>${numStr()}</SplitVertical>`;
      if (maybe(0.2)) s += '<DoNotDisplayGridlines/>';
      if (maybe(0.2)) s += '<DoNotDisplayZeros/>';
      s += '</WorksheetOptions>';
    }
    s += '</Worksheet>\n';
  }
  return s + '</Workbook>\n';
}

describe('0.9839 XML スプレッドシート 2003 を rust/kernels で読む', () => {
  test('作ったブックで前の TS と同じ', async () => {
    let fails = 0;
    for (let i = 0; i < N; i++) {
      const text = book();
      const a = await run(Ref.readSpreadsheetMl as Reader, text), b = await run(readSpreadsheetMl as Reader, text);
      try { expect(b).toEqual(a); } catch (e) { if (++fails <= 1) { console.log(text); throw e; } }
    }
    expect(fails).toBe(0);
  }, 600000);

  test('大きな繰り返し・結合でも前の TS と同じ', async () => {
    const head = '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Styles><Style ss:ID="s1"><Interior ss:Color="#FF0000" ss:Pattern="Solid"/></Style></Styles><Worksheet ss:Name="a"><Table>';
    for (const body of [
      '<Row ss:Span="1048575" ss:Height="20"/>',
      '<Row ss:Span="3000"><Cell ss:StyleID="s1"/><Cell><Data ss:Type="Number">1</Data></Cell></Row>',
      '<Column ss:Span="20000" ss:StyleID="s1"/><Row><Cell ss:Index="1024"/><Cell ss:Index="1025"/></Row>',
      '<Row><Cell ss:MergeDown="1048575" ss:MergeAcross="16383"><Data ss:Type="String">x</Data></Cell></Row>',
      Array.from({ length: 300 }, (_, i) => `<Row><Cell ss:HRef="https://e/${i}"/><Cell ss:Index="1" ss:HRef="https://f/${i}"/></Row>`).join('')
    ]) {
      const text = head + body + '</Table></Worksheet></Workbook>';
      expect(await run(readSpreadsheetMl as Reader, text)).toEqual(await run(Ref.readSpreadsheetMl as Reader, text));
    }
  }, 120000);

  test('壊れた XML・根の違い・シートの無いブック', async () => {
    const ok = book();
    for (const text of ['', 'abc', '<?xml version="1.0"?><INDEX/>', '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"></Workbook>', ok.slice(0, ok.length >> 1)]) {
      const b = await run(readSpreadsheetMl as Reader, text);
      if ('err' in (b as object)) expect((b as { err: string }).err).toMatch(/^OfficeError:/);
    }
    expect(await run(readSpreadsheetMl as Reader, '<?xml version="1.0"?><INDEX/>')).toEqual({ err: 'OfficeError:Excel の XML スプレッドシートとして読めませんでした。' });
    expect(await run(readSpreadsheetMl as Reader, '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"></Workbook>')).toEqual({ err: 'OfficeError:シートが 1 枚もありませんでした。' });
    expect(await run(readSpreadsheetMl as Reader, 'abc')).toEqual({ err: 'OfficeError:XML スプレッドシート を読めませんでした (XML として壊れています)。' });
    // 壊れた所の前まで読み、知らせを出す
    const notes: string[] = [];
    const { wb } = readSpreadsheetMl('<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet><Table><Row><Cell><Data ss:Type="Number">1</Data></Cell></Row><Row>', notes);
    expect(notes.length).toBe(1);
    expect(wb.sheets.length).toBe(1);
    // Chromium の DOMParser と同じ所で止まる (XML の文字でない字・宣言の無い接頭辞・コメントの中の --。前の文字はコメントの所で節になる)
    const W = (body: string) => '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' + body + '</Workbook>';
    const names = (t: string) => readSpreadsheetMl(t).wb.sheets.map(s => s.name);
    expect(names(W('<Worksheet ss:Name="a"/>\u0000<Worksheet ss:Name="b"/>'))).toEqual(['a']);
    expect(names(W('<Worksheet ss:Name="a"/><p:x/><Worksheet ss:Name="b"/>'))).toEqual(['a']);
    expect(names(W('<Worksheet ss:Name="a"/><!-- x -- y --><Worksheet ss:Name="b"/>'))).toEqual(['a']);
    expect(names(W('<Worksheet ss:Name="a&lt;/b"/><Worksheet ss:Name="c</d"/>'))).toEqual(['a</b', 'c</d']);
    expect(() => readSpreadsheetMl(' ' + W('<Worksheet/>'))).toThrow(OfficeError);   // 先頭でない XML 宣言
    const cell = async (t: string) => ((await readSpreadsheetMl(t).wb.sheets[0].load!()) as { rows: Map<number, { cells: Map<number, { v: unknown }> }> }).rows.get(1)?.cells.get(1)?.v;
    expect(await cell(W('<Worksheet><Table><Row><Cell><Data ss:Type="String">ab<!-- c -->cd</Data></Cell></Row></Table></Worksheet>'))).toBe('abcd');
    expect(await cell(W('<Worksheet><Table><Row><Cell><Data ss:Type="String">ab<!-- c -->cd</Cell></Row></Table></Worksheet>'))).toBe('ab');
    expect(await cell(W('<Worksheet><Table><Row><Cell><Data ss:Type="String">x\uD800y<![CDATA[<&>]]></Data></Cell></Row></Table></Worksheet>'))).toBe('x\uFFFDy<&>');
    for (let i = 0; i < 300; i++) {
      const t = book(), p = rnd(t.length);
      const bad = t.slice(0, p) + pick(['<', '&', '</x>', '"', '&#0;', '&nope;', '<![CDATA[', '<!--', '\u0000']) + t.slice(p + 1);
      const b = await run(readSpreadsheetMl as Reader, bad);
      if ('err' in (b as object)) expect((b as { err: string }).err).toMatch(/^OfficeError:/);
    }
  }, 120000);
});
