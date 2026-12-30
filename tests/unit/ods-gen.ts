// 【追加 0.9911】試験用: OpenDocument の表計算 (fods と、ZIP の ods の content・styles・settings・meta) を乱数で作る
// (wasm-kernels-9911 で 0.9840 の TypeScript と rust/kernels の ods.rs を比べる)。
// 書体の宣言・既定の書式・親の鎖 (回るものも)・表示形式 (数・指数・分数・通貨・割合・日付・時刻・真偽・文字、条件の区画、漢数字・元号)・
// 文字の書式 (親の鎖・非表示)・列と行の繰り返しと組・結合・覆われたセル・値の型・書式付きの文字・リンク・数式・画像の枠・設定・文書の情報。
// 【変更】空白のまとめ方・割合の字の大きさ・図形の位置の読みは ODF 1.4 に合わせて変えたので、前の TypeScript と比べる資料には入れない (odf-spec.test.ts で確かめる)
export interface OdsGen { fods: string; content: string; styles: string; settings: string; meta: string }

const NS = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
  ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"' +
  ' xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"' +
  ' xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"' +
  ' xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2" xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"' +
  ' xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"' +
  ' xmlns:ooo="http://openoffice.org/2004/office"';
// 1x1 の PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** browser = true なら、happy-dom で読めない CDATA と、属性の値の改行・タブも入れる (Chromium で比べる用) */
export function odsGen(seed0: number, browser = false): OdsGen {
  let seed = seed0 >>> 0 || 1;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)];
  const maybe = (p: number) => rnd(1000) < p * 1000;
  const ESC = ['&amp;', '&lt;', '&gt;', '&quot;', '&apos;', '&#65;', '&#x3042;', '&#x1F600;'];
  const word = () => pick(['', 'a', 'B', 'abc', '見出し', 'x y', 'Sum', '0', '12', 'é', ESC[rnd(ESC.length)], 'x' + ESC[rnd(ESC.length)] + 'y', '第1四半期', 't', ...(browser ? ['<![CDATA[c<d]]>', 'a<![CDATA[]]>b'] : [])]);
  const numStr = () => pick(['', '0', '1', '2', '3', '-1', '1.5', '1e3', ' 7 ', 'abc', '0x10', '-0', '2.4', '30', '31', '100', '1000', '1000000', '9', '99', '999', '9999', '5', 'Infinity', '.5', '-0.5', '999999999', '1048577']);
  const len = () => pick(['', '1cm', '2.5cm', '10mm', '1in', '12pt', '3pc', '20px', '0.5in', ' 2 cm ', 'abc', '-1cm', '1e1mm', '0', '0pt', '1.2.3cm', '120%', '10']);
  const color = () => pick(['#FF0000', '#00ff00', '#0000FF', '#000000', '#FFFFFF', '#FFFF00', '#FF00FF', '#00FFFF', '#123456', 'transparent', '', 'red', '#12345', ' #abcdef ']);
  const a = (k: string, v: string) => ` ${k}="${v}"`;
  const fonts = ['F1', 'F2', 'Liberation Sans', 'ＭＳ ゴシック'];
  const cellNames = ['ce1', 'ce2', 'ce3', 'ce4', 'ce5', 'ce6', 'Default', 'Heading', 'Good'];
  const textNames = ['T1', 'T2', 'T3', 'T4'];
  const dataNames = ['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8', 'N9', 'N10'];

  // ---- 書体の宣言 ----
  let ff = '<office:font-face-decls>';
  for (const f of fonts) if (maybe(0.7)) ff += `<style:font-face${a('style:name', f)}${maybe(0.8) ? a('svg:font-family', pick([`'${f} X'`, f, '&quot;Q&quot;', "'", "''", ''])) : ''}/>`;
  ff += '</office:font-face-decls>';

  // ---- 書式の部品 ----
  const textProps = () => {
    let s = '';
    if (maybe(0.4)) s += a('style:font-name', pick([...fonts, 'nofont', '']));
    if (maybe(0.3)) s += a('fo:font-family', pick(['Arial', "'Times New Roman'", '', 'Meiryo UI']));
    if (maybe(0.3)) s += a('style:font-name-asian', pick([...fonts, 'x']));
    if (maybe(0.2)) s += a('style:font-family-asian', pick(['ＭＳ 明朝', '']));
    if (maybe(0.4)) s += a('fo:font-size', pick(['10pt', '11pt', '12.5pt', '13pt', '', '1cm', 'x']));
    if (maybe(0.3)) s += a('fo:font-weight', pick(['bold', 'normal', '600', '599', '700', 'x', '']));
    if (maybe(0.3)) s += a('fo:font-style', pick(['italic', 'oblique', 'normal', '']));
    if (maybe(0.2)) s += a('style:text-underline-style', pick(['solid', 'none', 'dotted', '']));
    if (maybe(0.1)) s += a('style:text-underline-type', pick(['double', 'single']));
    if (maybe(0.2)) s += a('style:text-line-through-style', pick(['solid', 'none', '']));
    if (maybe(0.3)) s += a('fo:color', color());
    if (maybe(0.1)) s += a('style:use-window-font-color', pick(['true', 'false']));
    if (maybe(0.2)) s += a('style:text-position', pick(['super 58%', 'sub 58%', '33% 58%', '-33% 58%', '0% 100%', 'x', '']));
    if (maybe(0.1)) s += a('text:display', pick(['none', 'true']));
    return s ? `<style:text-properties${s}/>` : (maybe(0.2) ? '<style:text-properties/>' : '');
  };
  const border = () => pick(['0.74pt solid #000000', 'none', '0.06pt solid #ff0000', '2.5pt double #00ff00', '1.5pt dotted', '0.5pt dashed #123456', '2pt dash-dot', 'hidden', ' None ', '0pt solid', '3pt solid #12', 'thin', '1mm groove #aaaaaa', '']);
  const cellStyle = (name: string, family = 'table-cell') => {
    let s = `<style:style${a('style:name', name)}${a('style:family', family)}`;
    if (maybe(0.4)) s += a('style:parent-style-name', pick([...cellNames, 'nope', '']));
    if (maybe(0.5)) s += a('style:data-style-name', pick([...dataNames, 'nodata', '']));
    s += '>';
    let c = '';
    if (maybe(0.4)) c += a('fo:background-color', color());
    if (maybe(0.3)) c += a('fo:border', border());
    for (const side of ['left', 'right', 'top', 'bottom']) if (maybe(0.15)) c += a('fo:border-' + side, border());
    if (maybe(0.1)) c += a('style:diagonal-bl-tr', border());
    if (maybe(0.1)) c += a('style:diagonal-tl-br', border());
    if (maybe(0.3)) c += a('style:vertical-align', pick(['top', 'middle', 'bottom', 'automatic', '']));
    if (maybe(0.2)) c += a('fo:wrap-option', pick(['wrap', 'no-wrap']));
    if (maybe(0.2)) c += a('style:rotation-angle', pick(['0', '90', '45', '270', '300', '-30', '400', '12.5', 'x']));
    if (maybe(0.1)) c += a('style:shrink-to-fit', pick(['true', 'false']));
    if (maybe(0.1)) c += a('style:direction', pick(['ttb', 'ltr']));
    if (maybe(0.2)) c += a('style:text-align-source', pick(['fix', 'value-type']));
    if (c || maybe(0.2)) s += `<style:table-cell-properties${c}/>`;
    let p = '';
    if (maybe(0.4)) p += a('fo:text-align', pick(['start', 'end', 'center', 'justify', 'left', 'right', 'x', '']));
    if (maybe(0.2)) p += a('fo:margin-left', len());
    if (maybe(0.1)) p += a('style:writing-mode', pick(['tb-rl', 'bt-lr', 'lr-tb']));
    if (p) s += `<style:paragraph-properties${p}/>`;
    s += textProps();
    return s + '</style:style>';
  };
  const textStyle = (name: string) => {
    let s = `<style:style${a('style:name', name)}${a('style:family', 'text')}`;
    if (maybe(0.4)) s += a('style:parent-style-name', pick([...textNames, 'nope']));
    return s + '>' + textProps() + '</style:style>';
  };
  // 表示形式
  const nattr = () => {
    let s = '';
    if (maybe(0.5)) s += a('number:decimal-places', pick(['0', '1', '2', '3', '40', '-1', 'x', '']));
    if (maybe(0.3)) s += a('number:min-decimal-places', pick(['0', '1', '2', '5']));
    if (maybe(0.5)) s += a('number:min-integer-digits', pick(['0', '1', '2', '3', '35', '-2']));
    if (maybe(0.3)) s += a('number:grouping', pick(['true', 'false']));
    if (maybe(0.1)) s += a('number:max-blank-integer-digits', pick(['0', '1', '2', '40']));
    if (maybe(0.1)) s += a('number:decimal-replacement', pick([' ', '-', '']));
    if (maybe(0.15)) s += a('number:display-factor', pick(['1', '1000', '1000000', '100', 'x']));
    return s;
  };
  const emb = () => maybe(0.15) ? `<number:embedded-text${a('number:position', pick(['0', '1', '3', '5', '40', '-1']))}>${pick(['-', ' ', '万', '"q"'])}</number:embedded-text>` : '';
  const dpart = (kind: string) => {
    const long = maybe(0.5) ? a('number:style', pick(['long', 'short'])) : '';
    const cal = maybe(0.15) ? a('number:calendar', pick(['gengou', 'GENGOU', 'gregorian'])) : '';
    switch (rnd(kind === 'time-style' ? 6 : 12)) {
      case 0: return `<number:hours${long}/>`;
      case 1: return `<number:minutes${long}/>`;
      case 2: return `<number:seconds${long}${maybe(0.3) ? a('number:decimal-places', pick(['0', '2', '5'])) : ''}/>`;
      case 3: return '<number:am-pm/>';
      case 4: return `<number:text>${pick([':', ' ', '/', '年', '"', '%'])}</number:text>`;
      case 5: return '<number:fill-character> </number:fill-character>';
      case 6: return `<number:year${long}${cal}/>`;
      case 7: return `<number:month${long}${maybe(0.3) ? a('number:textual', 'true') : ''}/>`;
      case 8: return `<number:day${long}/>`;
      case 9: return `<number:day-of-week${long}${cal}/>`;
      case 10: return `<number:era${long}/>`;
      default: return pick(['<number:quarter/>', '<number:week-of-year/>', '<number:unknown/>', `<number:day${long}/>`]);
    }
  };
  const dataStyle = (name: string) => {
    const kind = pick(['number-style', 'number-style', 'currency-style', 'percentage-style', 'date-style', 'time-style', 'boolean-style', 'text-style']);
    let s = `<number:${kind}${a('style:name', name)}`;
    if (maybe(0.3)) s += a('number:language', pick(['ja', 'en', 'jaX', 'ja-JP']));
    if (maybe(0.1)) s += a('number:transliteration-format', pick(['一', '〇', '壱', '１', '1']));
    if (maybe(0.1)) s += a('number:transliteration-style', pick(['long', 'medium', 'short']));
    if (kind === 'time-style' && maybe(0.5)) s += a('number:truncate-on-overflow', pick(['false', 'true']));
    s += '>';
    if (maybe(0.2)) s += `<style:text-properties${a('fo:color', color())}/>`;
    const n = 1 + rnd(4);
    for (let i = 0; i < n; i++) {
      if (kind === 'date-style' || kind === 'time-style') s += dpart(kind);
      else if (kind === 'boolean-style') s += pick(['<number:boolean/>', '<number:text>x</number:text>']);
      else if (kind === 'text-style') s += pick(['<number:text-content/>', `<number:text>${word()}</number:text>`]);
      else {
        switch (rnd(7)) {
          case 0: case 1: s += `<number:number${nattr()}>${emb()}</number:number>`; break;
          case 2: s += `<number:scientific-number${nattr()}${maybe(0.5) ? a('number:min-exponent-digits', pick(['1', '2', '3', '12'])) : ''}${maybe(0.3) ? a('number:exponent-interval', pick(['1', '3', '0', '12', '1.5'])) : ''}${maybe(0.3) ? a('number:forced-exponent-sign', pick(['false', 'true'])) : ''}/>`; break;
          case 3: s += `<number:fraction${maybe(0.5) ? a('number:min-integer-digits', pick(['0', '1', '2'])) : ''}${maybe(0.5) ? a('number:min-numerator-digits', pick(['1', '2', '12'])) : ''}${maybe(0.5) ? a('number:min-denominator-digits', pick(['1', '2', '3'])) : ''}${maybe(0.3) ? a('number:denominator-value', pick(['4', '16', ''])) : ''}${maybe(0.3) ? a('number:max-denominator-value', pick(['9', '99', '3', '9999'])) : ''}/>`; break;
          case 4: s += `<number:text>${pick(['%', ' ', '円', '"', '(', '-', word()])}</number:text>`; break;
          case 5: s += `<number:currency-symbol>${pick(['¥', '$', ' ', '', '€'])}</number:currency-symbol>`; break;
          default: s += '<number:fill-character>*</number:fill-character>';
        }
      }
    }
    for (let i = rnd(3); i > 0; i--) {
      s += `<style:map${a('style:condition', pick(['value()&gt;=0', 'value()&gt;0', 'value()&lt;0', 'value()=0', 'value()!=0', ' value() &lt;= -1.5 ', 'value()&gt;x', 'bad']))}${a('style:apply-style-name', pick([...dataNames, '', 'nope']))}/>`;
    }
    return s + `</number:${kind}>`;
  };

  let named = '';
  if (maybe(0.7)) named += `<style:default-style${a('style:family', 'table-cell')}>${maybe(0.3) ? `<style:table-cell-properties${a('fo:background-color', color())}/>` : ''}${textProps()}</style:default-style>`;
  for (const n of ['Default', 'Heading', 'Good']) if (maybe(0.6)) named += cellStyle(n);
  for (const n of dataNames) if (maybe(0.4)) named += dataStyle(n);
  for (const n of textNames) if (maybe(0.3)) named += textStyle(n);
  let auto = '';
  for (const n of ['ce1', 'ce2', 'ce3', 'ce4', 'ce5', 'ce6']) if (maybe(0.7)) auto += cellStyle(n);
  for (const n of dataNames) if (maybe(0.3)) auto += dataStyle(n);
  for (const n of textNames) if (maybe(0.5)) auto += textStyle(n);
  for (const n of ['co1', 'co2']) if (maybe(0.7)) auto += `<style:style${a('style:name', n)}${a('style:family', 'table-column')}><style:table-column-properties${maybe(0.8) ? a('style:column-width', len()) : ''}/></style:style>`;
  for (const n of ['ro1', 'ro2']) if (maybe(0.7)) auto += `<style:style${a('style:name', n)}${a('style:family', 'table-row')}><style:table-row-properties${maybe(0.8) ? a('style:row-height', len()) : ''}/></style:style>`;
  for (const n of ['ta1', 'ta2']) if (maybe(0.7)) auto += `<style:style${a('style:name', n)}${a('style:family', 'table')}><style:table-properties${maybe(0.5) ? a('table:display', pick(['false', 'true'])) : ''}/></style:style>`;

  // ---- 本文 ----
  const span = (depth: number): string => {
    let s = '';
    for (let i = rnd(4); i > 0; i--) {
      switch (rnd(9)) {
        case 0: s += word(); break;
        case 1: s += `<text:s${maybe(0.7) ? a('text:c', pick(['1', '2', '3', '0', '-1', '-0.5', '2.7', 'x', '5000'])) : ''}/>`; break;
        case 2: s += '<text:tab/>'; break;
        case 3: s += '<text:line-break/>'; break;
        case 4: if (depth < 3) s += `<text:span${maybe(0.8) ? a('text:style-name', pick([...textNames, 'nope', ''])) : ''}>${span(depth + 1)}</text:span>`; break;
        case 5: if (depth < 3) s += `<text:a${a('xlink:href', pick(['https://example.com/a?b=1&amp;c=2', 'javascript:alert(1)', '#Sheet2.A1', 'mailto:x@example.com', '', 'file:///c:/x']))}>${span(depth + 1)}</text:a>`; break;
        case 6: s += pick(['<office:annotation><text:p>注</text:p></office:annotation>', '<text:bookmark text:name="b"/>', '<text:soft-page-break/>', '<!-- c -->']); break;
        case 7: if (depth < 3) s += `<text:meta>${span(depth + 1)}</text:meta>`; break;
        default: s += word();
      }
    }
    return s;
  };
  const cell = (): string => {
    const covered = maybe(0.08);
    const tag = covered ? 'table:covered-table-cell' : 'table:table-cell';
    let s = `<${tag}`;
    if (maybe(0.3)) s += a('table:number-columns-repeated', maybe(0.05) ? pick(['1100', '20000']) : pick(['1', '2', '3', '5', '0', '-1', 'x']));
    if (maybe(0.5)) s += a('table:style-name', pick([...cellNames, 'nope', '']));
    const vt = pick(['float', 'percentage', 'currency', 'date', 'time', 'boolean', 'string', '', 'none', 'void']);
    if (vt !== 'none') s += a('office:value-type', vt);
    if (maybe(0.2)) s += a('calcext:value-type', pick(['error', 'float', 'string']));
    if (vt === 'float' || vt === 'percentage' || vt === 'currency' || maybe(0.05)) s += a('office:value', pick(['1', '0.255', '-3.5', '1e10', 'x', '', '12345.678', '0']));
    if (vt === 'date' || maybe(0.05)) s += a('office:date-value', pick(['2026-11-06', '2026-11-06T13:45:00.5', '1899-12-30', '1900-01-01', '1900-03-01', '0050-01-01', '-0001-01-01', '2026-13-45', 'x', ' 2026-01-02', '1904-01-01T00:00:00Z', '2026-1-2']));
    if (vt === 'time' || maybe(0.05)) s += a('office:time-value', pick(['PT12H30M05S', '-PT1H', 'P1DT2H', 'PT1.5S', 'PT', 'x', 'PT12H30M05.25S', ' PT1H ', 'PT1H2X']));
    if (vt === 'boolean' || maybe(0.05)) s += a('office:boolean-value', pick(['true', 'false', '1', '0', 'x']));
    if (vt === 'string' && maybe(0.3)) s += a('office:string-value', browser ? word().replace(/<!\[CDATA\[|\]\]>|</g, '') : word().replace(/[\t\n]/g, ' '));   // happy-dom は属性の値の改行・タブを空白にしない
    if (maybe(0.15)) s += a('table:formula', pick(['of:=[.B2]*[$表2.C3]', 'of:=SUM([.A1:.A3]);1', 'of:="a;[.B1]"&amp;[.C1]', '=1+1', 'msoxl:=A1', "of:=['My Sheet'.A1]"]));
    if (maybe(0.08)) s += a('table:number-columns-spanned', pick(['2', '3', '1', '0', '999999999']));
    if (maybe(0.08)) s += a('table:number-rows-spanned', pick(['2', '3', '1', '999999999']));
    s += '>';
    for (let i = rnd(3); i > 0; i--) s += maybe(0.85) ? `<text:${maybe(0.9) ? 'p' : 'h'}>${span(0)}</text:p>`.replace(/<text:h>(.*)<\/text:p>$/s, '<text:h>$1</text:h>') : '<text:list/>';
    if (maybe(0.06)) s += frame(true);
    return s + `</${tag}>`;
  };
  let frameN = 0;
  const frame = (inCell: boolean) => {
    frameN++;
    let s = `<draw:frame${a('draw:name', 'f' + frameN)}${maybe(0.8) ? a('svg:width', len()) : ''}${maybe(0.8) ? a('svg:height', len()) : ''}${maybe(0.6) ? a('svg:x', len()) : ''}${maybe(0.6) ? a('svg:y', len()) : ''}`;
    if (inCell && maybe(0.4)) s += a('table:end-cell-address', pick(['Sheet1.E10', "'表 1'.B2", '$Sheet1.$C$3', 'x', '']));
    if (maybe(0.3)) s += a('table:end-x', len()) + a('table:end-y', len());
    s += '>';
    const k = rnd(5);
    if (k === 0) s += `<draw:image><office:binary-data>${PNG}</office:binary-data></draw:image>`;
    else if (k === 1) s += `<draw:image${a('xlink:href', 'Pictures/a.png')}/><draw:image><office:binary-data>${PNG}</office:binary-data></draw:image>`;
    else if (k === 2) s += '<draw:text-box><text:p>枠</text:p></draw:text-box>';
    else if (k === 3) s += `<draw:image><office:binary-data>!!</office:binary-data></draw:image>`;
    else s += `<draw:object${a('xlink:href', './Object 1')}/><draw:image><office:binary-data>${PNG}</office:binary-data></draw:image>`;
    return s + '</draw:frame>';
  };
  const row = (): string => {
    let s = '<table:table-row';
    if (maybe(0.3)) s += a('table:number-rows-repeated', maybe(0.03) ? pick(['1100', '1048576', '2000000']) : pick(['1', '2', '3', '0', 'x']));
    if (maybe(0.5)) s += a('table:style-name', pick(['ro1', 'ro2', 'nope']));
    if (maybe(0.15)) s += a('table:visibility', pick(['collapse', 'filter', 'visible']));
    if (maybe(0.15)) s += a('table:default-cell-style-name', pick([...cellNames, '']));
    s += '>';
    for (let i = rnd(6); i > 0; i--) s += cell();
    return s + '</table:table-row>';
  };
  const rows = (depth: number): string => {
    let s = '';
    for (let i = rnd(7); i > 0; i--) {
      const k = rnd(10);
      if (k === 0 && depth < 2) s += `<table:table-row-group${maybe(0.5) ? a('table:display', pick(['false', 'true'])) : ''}>${rows(depth + 1)}</table:table-row-group>`;
      else if (k === 1 && depth < 2) s += `<table:table-header-rows>${rows(depth + 1)}</table:table-header-rows>`;
      else if (k === 2 && depth < 2) s += `<table:table-rows>${rows(depth + 1)}</table:table-rows>`;
      else s += row();
    }
    return s;
  };
  const cols = (depth: number): string => {
    let s = '';
    for (let i = rnd(4); i > 0; i--) {
      const k = rnd(8);
      if (k === 0 && depth < 2) s += `<table:table-column-group${maybe(0.5) ? a('table:display', pick(['false', 'true'])) : ''}>${cols(depth + 1)}</table:table-column-group>`;
      else if (k === 1 && depth < 2) s += `<table:table-header-columns>${cols(depth + 1)}</table:table-header-columns>`;
      else {
        let c = '<table:table-column';
        if (maybe(0.4)) c += a('table:number-columns-repeated', pick(['1', '2', '3', '1100', '16384', '20000', '0', 'x']));
        if (maybe(0.6)) c += a('table:style-name', pick(['co1', 'co2', 'nope']));
        if (maybe(0.15)) c += a('table:visibility', pick(['collapse', 'filter', 'visible']));
        if (maybe(0.3)) c += a('table:default-cell-style-name', pick([...cellNames, '']));
        s += c + '/>';
      }
    }
    return s;
  };
  const names = ['Sheet1', '表 1', 'Sheet3', '', 'Sheet1'];
  let body = '<office:body><office:spreadsheet>';
  if (maybe(0.3)) body += `<table:calculation-settings><table:null-date${a('table:date-value', pick(['1904-01-01', '1899-12-30', ' 1904-1-1 ', '1904-01-01T00:00:00', '1904-01-01Z', '1904-01-01+09:00', '1904-01-01x', '1904-01-01 ']))}/></table:calculation-settings>`;
  const nt = maybe(0.03) ? 0 : 1 + rnd(3);
  for (let t = 0; t < nt; t++) {
    body += `<table:table${maybe(0.9) ? a('table:name', pick(names)) : ''}${maybe(0.5) ? a('table:style-name', pick(['ta1', 'ta2', 'nope'])) : ''}>`;
    body += cols(0) + rows(0);
    if (maybe(0.15)) body += `<table:shapes>${frame(false)}${maybe(0.3) ? frame(false) : ''}</table:shapes>`;
    body += '</table:table>';
  }
  body += '</office:spreadsheet></office:body>';

  // ---- 設定・文書の情報 ----
  const items = (...kv: [string, string][]) => kv.filter(() => maybe(0.6)).map(([k, v]) => `<config:config-item config:name="${k}" config:type="string">${v}</config:config-item>`).join('');
  const tableSet = (n: string) => `<config:config-item-map-entry config:name="${n}">${items(['ShowGrid', pick(['true', 'false', ''])], ['ShowZeroValues', pick(['true', 'false'])], ['HorizontalSplitMode', pick(['2', '1', '0'])], ['VerticalSplitMode', pick(['2', '0'])], ['HorizontalSplitPosition', pick(['1', '2', '0', 'x'])], ['VerticalSplitPosition', pick(['1', '3', '0'])])}</config:config-item-map-entry>`;
  const settingsInner = '<office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry>' +
    items(['ActiveTable', pick(names)], ['ShowGrid', pick(['true', 'false'])]) +
    `<config:config-item-map-named config:name="Tables">${tableSet(pick(names))}${tableSet(pick(names))}</config:config-item-map-named>` +
    '</config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings>';
  const metaInner = '<office:meta>' + [['dc:title', word()], ['dc:subject', word()], ['meta:initial-creator', word()], ['dc:creator', word()],
    ['meta:creation-date', pick(['2026-12-11', '2026-12-11T10:20:30', '2026-02-30', 'x', ''])], ['dc:date', pick(['2026-12-11T10:20:30Z', '2026-12-11', ''])], ['meta:generator', word()]]
    .filter(() => maybe(0.6)).map(([k, v]) => `<${k}> ${v} </${k}>`).join('') + '</office:meta>';
  const decl = '<?xml version="1.0" encoding="UTF-8"?>';
  const mime = maybe(0.9) ? a('office:mimetype', pick(['application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.spreadsheet-template', 'application/vnd.oasis.opendocument.text', 'x'])) : '';
  const fods = decl + `<office:document${NS}${a('office:version', '1.3')}${mime}>` + (maybe(0.8) ? metaInner : '') + (maybe(0.8) ? settingsInner : '') + ff +
    `<office:styles>${named}</office:styles><office:automatic-styles>${auto}</office:automatic-styles>` + body + '</office:document>';
  const content = decl + `<office:document-content${NS}>` + (maybe(0.5) ? ff : '') + `<office:automatic-styles>${auto}</office:automatic-styles>` + body + '</office:document-content>';
  const styles = decl + `<office:document-styles${NS}>` + ff + `<office:styles>${named}</office:styles></office:document-styles>`;
  const settings = decl + `<office:document-settings${NS}>` + settingsInner + '</office:document-settings>';
  const meta = decl + `<office:document-meta${NS}>` + metaInner + '</office:document-meta>';
  return { fods, content, styles, settings, meta };
}
