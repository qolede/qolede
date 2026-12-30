// 【追加 0.9912】試験用: OpenDocument の文書 (fodt と、ZIP の odt の content・styles・meta) を乱数で作る
// (wasm-kernels-9912 で 0.9911 の TypeScript と rust/kernels の odt.rs を比べる)。
// 書体の宣言・既定のスタイル・親の鎖 (回るものも)・文字と段落の書式 (割合・長さ・壊れた値)・箇条書きのスタイル (記号・番号の形式・前後の字・
// 始まりの数・表示する段の数・字下げの新旧の書き方・小数の段)・章番号・マスターページとページの割り付け (ヘッダー・フッター・段・行送り・縦書き)・
// 本文の段落・見出し・リスト (入れ子・続き・xml:id・項目の始まりの数・見出しの項目)・番号付きの段落・表 (列と行の繰り返し・まとまり・結合・
// 覆われたセル・入れ子の表・罫線・塗り・縦書き)・節 (サブ文書のリンク)・目次・削除・段落の中の空白・タブ・改行・書式・リンク・ルビ・注・
// 画像の枠 (参照・base64・オブジェクト・OLE・テキストボックス)・図形の文字・コメント・知らない要素。
// 【変更】空白のまとめ方・割合の字の大きさ・図形の位置の読みは ODF 1.4 に合わせて変えたので、前の TypeScript と比べる資料には入れない (odf-spec.test.ts で確かめる)
export interface OdtGen { fodt: string; content: string; styles: string; meta: string }

const NS = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
  ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"' +
  ' xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"' +
  ' xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xml="http://www.w3.org/XML/1998/namespace"' +
  ' xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0"';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** browser = true なら、happy-dom で読めない CDATA・属性の値のタブ・文字の CR (happy-dom は改行に直さない) も入れる (Chromium で比べる用) */
export function odtGen(seed0: number, browser = false): OdtGen {
  let seed = seed0 >>> 0 || 1;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)];
  const maybe = (p: number) => rnd(1000) < p * 1000;
  const ESC = ['&amp;', '&lt;', '&gt;', '&quot;', '&apos;', '&#65;', '&#x3042;', '&#x1F600;'];
  const word = () => pick(['', 'a', 'B', 'abc', '見出し', 'x y', 'Sum', '0', '\u3000全角\u3000', 'é', ESC[rnd(ESC.length)], 'x' + ESC[rnd(ESC.length)] + 'y',
    '本文の文字', 't', '\u00a0nb\u00a0', ...(browser ? ['<![CDATA[c<d]]>', 'a<![CDATA[ x ]]>b', 'a\r\nb', 'c\rd'] : [])]);
  const num = () => pick(['', '0', '1', '2', '3', '4', '-1', '1.5', '2.5', '1e3', ' 7 ', 'abc', '0x10', '-0', '10', '11', '20', '27', '50', '51', '100', '3999', '4000', '1e300', '.5', '-0.5', '12345']);
  const len = () => pick(['', '1cm', '2.5cm', '10mm', '1in', '12pt', '3pc', '20px', '0.5in', ' 2 cm ', 'abc', '-1cm', '-0.01mm', '1e1mm', '0', '0pt', '1.2.3cm', '0.1cm', '5']);
  const color = () => pick(['#FF0000', '#00ff00', '#0000FF', '#000000', '#FFFFFF', '#123456', 'transparent', '', 'red', '#12345', ' #abcdef ']);
  const a = (k: string, v: string) => ` ${k}="${browser && maybe(0.02) ? v + '\t' : v}"`;
  const fonts = ['F1', 'F2', 'Liberation Serif', 'ＭＳ 明朝'];
  const paraNames = ['Standard', 'P1', 'P2', 'P3', 'P4', 'P5', 'Heading_20_1', 'Text_20_body'];
  const textNames = ['T1', 'T2', 'T3', 'T4'];
  const listNames = ['L1', 'L2', 'L3'];
  const masters = ['Standard', 'M2', 'Left'];
  const tNames = ['Tb1', 'Tb2'], colNames = ['Co1', 'Co2', 'Co3'], rowNames = ['Ro1', 'Ro2'], cellNames = ['Ce1', 'Ce2', 'Ce3', 'Ce4'];

  // ---- 書体 ----
  let ff = '<office:font-face-decls>';
  for (const f of fonts) if (maybe(0.7)) ff += `<style:font-face${a('style:name', f)}${maybe(0.8) ? a('svg:font-family', pick([`'${f} X'`, f, '&quot;Q&quot;', "'", "''", ''])) : ''}/>`;
  ff += '</office:font-face-decls>';

  // ---- 書式の部品 ----
  const textProps = () => {
    let s = '';
    if (maybe(0.3)) s += a('style:font-name', pick([...fonts, 'nofont', '']));
    if (maybe(0.2)) s += a('fo:font-family', pick(['Arial', "'Times New Roman'", '', '(x);{y}']));
    if (maybe(0.2)) s += a('style:font-name-asian', pick([...fonts, 'x']));
    if (maybe(0.2)) s += a('style:font-family-asian', pick(['ＭＳ ゴシック', '', "'游明朝'"]));
    if (maybe(0.3)) s += a('fo:font-size', pick(['10pt', '10.5pt', '12pt', '13pt', '8pt', '1..%', '.%', '', '1cm', 'x', '0pt', '-3pt']));
    if (maybe(0.2)) s += a('style:font-size-asian', pick(['10.5pt', '20pt', 'x', '']));
    if (maybe(0.3)) s += a('fo:font-weight', pick(['bold', 'normal', '600', '599', '700', 'x', '']));
    if (maybe(0.1)) s += a('style:font-weight-asian', pick(['bold', 'normal']));
    if (maybe(0.2)) s += a('fo:font-style', pick(['italic', 'oblique', 'normal', '']));
    if (maybe(0.1)) s += a('style:font-style-asian', pick(['italic', 'normal']));
    if (maybe(0.2)) s += a('style:text-underline-style', pick(['solid', 'none', 'dotted', '']));
    if (maybe(0.1)) s += a('style:text-underline-type', pick(['double', 'single']));
    if (maybe(0.2)) s += a('style:text-line-through-style', pick(['solid', 'none', '']));
    if (maybe(0.3)) s += a('fo:color', color());
    if (maybe(0.1)) s += a('style:use-window-font-color', pick(['true', 'false']));
    if (maybe(0.2)) s += a('fo:background-color', color());
    if (maybe(0.2)) s += a('style:text-position', pick(['super 58%', 'sub 58%', '33% 58%', '-33% 58%', '0% 100%', 'x', '', ' 5%', 'superx']));
    if (maybe(0.05)) s += a('text:display', pick(['none', 'true']));
    return s ? `<style:text-properties${s}/>` : '';
  };
  const paraProps = () => {
    let s = '';
    if (maybe(0.3)) s += a('fo:text-align', pick(['start', 'left', 'center', 'end', 'right', 'justify', 'x', '']));
    if (maybe(0.1)) s += a('fo:text-align-last', pick(['justify', 'start']));
    if (maybe(0.2)) s += a('fo:margin-left', len());
    if (maybe(0.1)) s += a('fo:margin-right', len());
    if (maybe(0.2)) s += a('fo:text-indent', len());
    if (maybe(0.2)) s += a('fo:margin-top', len());
    if (maybe(0.2)) s += a('fo:margin-bottom', len());
    if (maybe(0.3)) s += a('fo:line-height', pick(['100%', '150%', '1..%', ' 120% ', 'normal', '12pt', 'x', '', '0%']));
    if (maybe(0.1)) s += a('style:line-height-at-least', len());
    if (maybe(0.1)) s += a('fo:break-before', pick(['page', 'auto', 'column']));
    if (maybe(0.1)) s += a('style:writing-mode', pick(['tb-rl', 'lr-tb', 'bt-lr']));
    return s ? `<style:paragraph-properties${s}/>` : '';
  };
  const border = () => pick(['0.74pt solid #000000', 'none', '0.06pt solid #ff0000', '2.5pt double #00ff00', '1.5pt dotted', '0.5pt dashed #123456', 'hidden', ' None ', '0pt solid', '3pt solid #12', 'thin', '1mm groove #aaaaaa', '', '  ', 'solid 1px']);

  // ---- 名前の付いたスタイル (styles.xml) ----
  let named = '<office:styles>';
  for (const fam of ['paragraph', 'text', 'table-cell', 'table', 'x']) if (maybe(0.5)) named += `<style:default-style${a('style:family', fam)}>${paraProps()}${textProps()}</style:default-style>`;
  for (const n of paraNames) if (maybe(0.7)) {
    named += `<style:style${a('style:name', n)}${a('style:family', 'paragraph')}${maybe(0.5) ? a('style:parent-style-name', pick([...paraNames, 'none'])) : ''}` +
      `${maybe(0.15) ? a('style:master-page-name', pick([...masters, ''])) : ''}${maybe(0.2) ? a('style:list-style-name', pick([...listNames, ''])) : ''}>${paraProps()}${textProps()}</style:style>`;
  }
  for (const n of textNames) if (maybe(0.6)) named += `<style:style${a('style:name', n)}${a('style:family', 'text')}${maybe(0.3) ? a('style:parent-style-name', pick(textNames)) : ''}>${textProps()}</style:style>`;
  // 箇条書き
  const levelStyle = (lv: number) => {
    const kind = pick(['list-level-style-bullet', 'list-level-style-number', 'list-level-style-number', 'list-level-style-image', 'x']);
    let s = `<text:${kind}${a('text:level', maybe(0.9) ? String(lv) : pick(['1.5', 'x', '0', '2']))}`;
    if (kind.endsWith('bullet')) s += a('text:bullet-char', pick(['•', '◦', '', '\uF0B7', '\uF0A7', '\uF0E8', '\uF020', '➢', '\u{1F600}', 'ab']));
    if (maybe(0.9)) s += a('style:num-format', pick(['1', 'a', 'A', 'i', 'I', '①', '１', '一', 'ア', 'ｱ', 'イ', 'ｲ', '①, ②, ③, ...', '一, 二, 三, ...', '壹, 貳, 參, ...',
      '壹, 贰, 叁, ...', '壱, 弐, 参, ...', 'ア, イ, ウ, ...', 'ｱ, ｲ, ｳ, ...', 'イ, ロ, ハ, ...', 'ｲ, ﾛ, ﾊ, ...', '甲, 乙, 丙, ...', '子, 丑, 寅, ...', 'ㄱ, ㄴ, ㄷ, ...',
      '가, 나, 다, ...', '', 'x, y', 'a,b, c, d, ...', 'A, B, C, ..', '1st']));
    if (maybe(0.3)) s += a('style:num-prefix', pick(['(', '第', '']));
    if (maybe(0.4)) s += a('style:num-suffix', pick([')', '.', '章', '']));
    if (maybe(0.3)) s += a('text:start-value', pick(['0', '1', '3', '-1', '1.5', '1e300', 'x', '27', '4000', '51']));
    if (maybe(0.3)) s += a('text:display-levels', pick(['1', '2', '3', '0.5', '2.5', 'x', '10']));
    s += '>';
    if (maybe(0.7)) {
      s += '<style:list-level-properties' + (maybe(0.4) ? a('text:space-before', len()) + a('text:min-label-width', len()) : '') + '>';
      if (maybe(0.6)) s += `<style:list-level-label-alignment${maybe(0.8) ? a('fo:margin-left', len()) : ''}${maybe(0.7) ? a('fo:text-indent', len()) : ''}/>`;
      s += '</style:list-level-properties>';
    }
    return s + `</text:${kind}>`;
  };
  for (const n of listNames) if (maybe(0.8)) { named += `<text:list-style${a('style:name', n)}>`; for (let lv = 1; lv <= 4; lv++) if (maybe(0.85)) named += levelStyle(lv); named += '</text:list-style>'; }
  if (maybe(0.6)) {
    named += `<text:outline-style${maybe(0.5) ? a('style:name', 'Outline') : ''}>`;
    for (let lv = 1; lv <= 4; lv++) if (maybe(0.8)) {
      named += `<text:outline-level-style${a('text:level', maybe(0.9) ? String(lv) : '2.5')}${maybe(0.7) ? a('style:num-format', pick(['1', '', 'I', '①, ②, ③, ...'])) : ''}` +
        `${maybe(0.4) ? a('style:num-prefix', pick(['第', ''])) : ''}${maybe(0.5) ? a('style:num-suffix', pick(['章', '.', ''])) : ''}${maybe(0.3) ? a('text:display-levels', pick(['2', '3'])) : ''}` +
        `${maybe(0.2) ? a('text:start-value', pick(['0', '5'])) : ''}/>`;
    }
    named += '</text:outline-style>';
  }
  named += '</office:styles>';
  // ページ
  let auto2 = '<office:automatic-styles>';
  for (const pm of ['PM1', 'PM2']) if (maybe(0.8)) {
    let pp = '';
    for (const k of ['fo:page-width', 'fo:page-height', 'fo:margin', 'fo:margin-top', 'fo:margin-bottom', 'fo:margin-left', 'fo:margin-right']) if (maybe(0.5)) pp += a(k, len());
    if (maybe(0.2)) pp += a('style:writing-mode', pick(['tb-rl', 'lr-tb']));
    if (maybe(0.2)) pp += a('style:layout-grid-mode', pick(['line', 'both', 'none'])) + a('style:layout-grid-base-height', len()) + (maybe(0.5) ? a('style:layout-grid-ruby-height', len()) : '');
    const cols = maybe(0.2) ? `<style:columns${a('fo:column-count', num())}/>` : '';
    const hf = (n: string, edge: string) => maybe(0.4) ? `<style:${n}><style:header-footer-properties${a('fo:min-height', len())}${a(edge, len())}/></style:${n}>` : '';
    auto2 += `<style:page-layout${a('style:name', pm)}><style:page-layout-properties${pp}>${cols}</style:page-layout-properties>${hf('header-style', 'fo:margin-bottom')}${hf('footer-style', 'fo:margin-top')}</style:page-layout>`;
  }
  auto2 += '</office:automatic-styles>';
  let ms = '<office:master-styles>';
  for (const m of masters) if (maybe(0.7)) ms += `<style:master-page${a('style:name', m)}${a('style:page-layout-name', pick(['PM1', 'PM2', 'PMx']))}>${maybe(0.4) ? '<style:header><text:p>h</text:p></style:header>' : ''}${maybe(0.3) ? '<style:footer/>' : ''}</style:master-page>`;
  ms += '</office:master-styles>';

  // ---- 自動のスタイル (content.xml) ----
  let auto = '<office:automatic-styles>';
  for (const n of ['A1', 'A2', 'A3']) if (maybe(0.6)) auto += `<style:style${a('style:name', n)}${a('style:family', 'paragraph')}${maybe(0.6) ? a('style:parent-style-name', pick(paraNames)) : ''}${maybe(0.3) ? a('style:master-page-name', pick(masters)) : ''}${maybe(0.2) ? a('style:list-style-name', pick(listNames)) : ''}>${paraProps()}${textProps()}</style:style>`;
  for (const n of ['AT1', 'AT2']) if (maybe(0.6)) auto += `<style:style${a('style:name', n)}${a('style:family', 'text')}>${textProps()}</style:style>`;
  for (const n of tNames) if (maybe(0.6)) auto += `<style:style${a('style:name', n)}${a('style:family', 'table')}><style:table-properties${maybe(0.5) ? a('style:width', len()) : ''}${maybe(0.5) ? a('fo:margin-left', len()) : ''}/></style:style>`;
  for (const n of colNames) if (maybe(0.7)) auto += `<style:style${a('style:name', n)}${a('style:family', 'table-column')}><style:table-column-properties${maybe(0.8) ? a('style:column-width', len()) : ''}/></style:style>`;
  for (const n of rowNames) if (maybe(0.6)) auto += `<style:style${a('style:name', n)}${a('style:family', 'table-row')}><style:table-row-properties${maybe(0.5) ? a('style:row-height', len()) : ''}${maybe(0.5) ? a('style:min-row-height', len()) : ''}/></style:style>`;
  for (const n of cellNames) if (maybe(0.7)) {
    let c = '';
    if (maybe(0.4)) c += a('fo:border', border());
    for (const side of ['top', 'left', 'bottom', 'right']) if (maybe(0.25)) c += a('fo:border-' + side, border());
    if (maybe(0.3)) c += a('fo:background-color', color());
    if (maybe(0.3)) c += a('style:vertical-align', pick(['middle', 'bottom', 'top', '']));
    if (maybe(0.1)) c += a('style:writing-mode', pick(['tb-rl', 'bt-lr', 'lr-tb']));
    auto += `<style:style${a('style:name', n)}${a('style:family', 'table-cell')}>${c ? `<style:table-cell-properties${c}/>` : ''}${maybe(0.2) ? `<style:paragraph-properties${a('style:writing-mode', pick(['tb-rl', 'bt-lr']))}/>` : ''}</style:style>`;
  }
  auto += '</office:automatic-styles>';

  // ---- 本文 ----
  const anyPara = () => pick([...paraNames, 'A1', 'A2', 'A3', 'nope', '']);
  /** 脚注・枠の中の文字・図形の中 (文字だけを集める所) にいる深さ。ここには binary-data の文字を置かない
   *  (【変更】新しい読み手は画像のデータを文字に混ぜない。確かめは tests/unit/odf-spec.test.ts) */
  let inFlat = 0;
  const flat = (make: () => string): string => { inFlat++; const s = make(); inFlat--; return s; };
  const frame = (depth: number): string => {
    let s = `<draw:frame${maybe(0.8) ? a('svg:width', len()) : ''}${maybe(0.8) ? a('svg:height', len()) : ''}>`;
    const k = rnd(8);
    if (k === 0 || k === 1) s += `<draw:image${a('xlink:href', pick(['Pictures/a.png', './Pictures/a.png', './/./Pictures/a.png', 'Pictures/b%20c.png', 'Pictures/%E3%81%82.png', 'Pictures/%zz.png', 'http://x/y.png', 'missing.png', '']))}/>`;
    if (k === 2) s += `<draw:image><office:binary-data>${((d: string) => inFlat ? '' : d)(pick([PNG, '', ' ', '!!!', PNG.slice(0, 20)]))}</office:binary-data></draw:image>`;
    if (k === 3) s += `<draw:image${a('xlink:href', 'a.svm')}/><draw:image${a('xlink:href', 'Pictures/a.png')}/>`;
    if (k === 4) s += `<draw:object${a('xlink:href', pick(['./Object 1', 'Object 2']))}/>${maybe(0.5) ? `<draw:image${a('xlink:href', './ObjectReplacements/Object 1')}/>` : ''}`;
    if (k === 5) s += '<draw:object-ole/>';
    if (k === 6 && depth < 3) s += flat(() => `<draw:text-box>${para(depth + 1)}${maybe(0.5) ? frame(depth + 1) : ''}${para(depth + 1)}</draw:text-box>`);
    return s + '</draw:frame>';
  };
  const inline = (depth: number): string => {
    let s = '';
    const n = rnd(6);
    for (let i = 0; i < n; i++) {
      const k = rnd(24);
      if (k < 6) s += word();
      else if (k === 6) s += `<text:s${maybe(0.7) ? a('text:c', pick(['3', '', '1.5', '2000', '0', '-0.5', 'x', '12', ...(maybe(0.05) ? ['-1', '-2.5'] : [])])) : ''}/>`;
      else if (k === 7) s += '<text:tab/>';
      else if (k === 8) s += '<text:line-break/>';
      else if (k === 9 || k === 10) s += depth < 4 ? `<text:span${maybe(0.8) ? a('text:style-name', pick([...textNames, 'AT1', 'AT2', 'zz', ''])) : ''}>${inline(depth + 1)}</text:span>` : '';
      else if (k === 11) s += depth < 4 ? `<text:a${a('xlink:href', 'http://x')}>${inline(depth + 1)}</text:a>` : '';
      else if (k === 12) s += `<text:ruby><text:ruby-base>${word()}</text:ruby-base><text:ruby-text>るび</text:ruby-text></text:ruby>`;
      else if (k === 13) s += depth < 3 ? flat(() => `<text:note><text:note-citation>1</text:note-citation>${maybe(0.9) ? `<text:note-body>${para(depth + 1)}${maybe(0.5) ? para(depth + 1) : ''}</text:note-body>` : ''}</text:note>`) : '';
      else if (k === 14) s += frame(depth);
      else if (k === 15) s += `<office:annotation><text:p>${word()}</text:p></office:annotation>`;
      else if (k === 16) s += `<text:bookmark${a('text:name', 'b')}/>`;
      else if (k === 17) s += `<draw:custom-shape><text:p>${word()}</text:p><text:p>${word()}</text:p></draw:custom-shape>`;
      else if (k === 18) s += '<!-- c -->';
      else if (k === 19) s += `<text:page-number>${word()}</text:page-number>`;
      else if (k === 20) s += `<draw:line/><text:soft-page-break/>`;
      else if (k === 21) s += depth < 4 ? `<text:meta>${inline(depth + 1)}</text:meta>` : '';
      else if (k === 22) s += flat(() => `<draw:rect>${inline(depth + 1)}</draw:rect>`);
      else s += word();
    }
    return s;
  };
  const para = (depth: number): string => {
    const h = maybe(0.2);
    const tag = h ? 'text:h' : 'text:p';
    let at = maybe(0.85) ? a('text:style-name', anyPara()) : '';
    if (h) {
      if (maybe(0.8)) at += a('text:outline-level', pick(['1', '2', '3', '4', '0', '11', '2.5', 'x']));
      if (maybe(0.1)) at += a('text:is-list-header', pick(['true', 'false']));
      if (maybe(0.1)) at += a('text:restart-numbering', 'true') + (maybe(0.5) ? a('text:start-value', num()) : '');
    }
    return `<${tag}${at}>${inline(depth)}</${tag}>`;
  };
  const list = (depth: number): string => {
    let at = maybe(0.8) ? a('text:style-name', pick([...listNames, 'Lx', ''])) : '';
    if (maybe(0.15)) at += a('text:continue-numbering', 'true');
    if (maybe(0.15)) at += a('text:continue-list', pick(['list1', 'list2', 'nolist']));
    if (maybe(0.3)) at += a('xml:id', pick(['list1', 'list2']));
    let s = `<text:list${at}>`;
    const n = 1 + rnd(4);
    for (let i = 0; i < n; i++) {
      const ik = maybe(0.85) ? 'text:list-item' : 'text:list-header';
      s += `<${ik}${maybe(0.1) ? a('text:start-value', num()) : ''}>`;
      const m = rnd(4);
      for (let j = 0; j < m; j++) s += depth < 5 && maybe(0.25) ? list(depth + 1) : (maybe(0.08) && depth < 3 ? table(depth + 1) : para(depth));
      s += `</${ik}>`;
    }
    return s + '</text:list>';
  };
  const cell = (depth: number, covered: boolean): string => {
    if (covered) return `<table:covered-table-cell${maybe(0.2) ? a('table:number-columns-repeated', pick(['2', '3'])) : ''}/>`;
    let at = maybe(0.7) ? a('table:style-name', pick([...cellNames, 'Cx'])) : '';
    if (maybe(0.15)) at += a('table:number-columns-spanned', pick(['2', '3', '1.5', '0', 'x', '2000']));
    if (maybe(0.15)) at += a('table:number-rows-spanned', pick(['2', '3', '1.5', '2000']));
    if (maybe(0.15)) at += a('table:number-columns-repeated', pick(['2', '3', '1.5', '1100']));
    let s = `<table:table-cell${at}>`;
    const n = rnd(3);
    for (let i = 0; i < n; i++) s += depth < 4 && maybe(0.1) ? table(depth + 1) : (maybe(0.15) ? list(depth + 1) : para(depth + 1));
    return s + '</table:table-cell>';
  };
  const table = (depth: number): string => {
    let s = `<table:table${maybe(0.7) ? a('table:style-name', pick([...tNames, 'Tx'])) : ''}>`;
    const cols = () => { let c = ''; const n = rnd(4); for (let i = 0; i < n; i++) c += `<table:table-column${maybe(0.8) ? a('table:style-name', pick([...colNames, 'Cz'])) : ''}${maybe(0.2) ? a('table:number-columns-repeated', pick(['2', '3', '1.5', '2000'])) : ''}/>`; return c; };
    s += cols();
    if (maybe(0.2)) s += `<table:table-column-group>${cols()}<table:table-columns>${cols()}</table:table-columns></table:table-column-group>`;
    if (maybe(0.1)) s += `<table:table-header-columns>${cols()}</table:table-header-columns>`;
    const row = () => {
      let r = `<table:table-row${maybe(0.6) ? a('table:style-name', pick([...rowNames, 'Rx'])) : ''}${maybe(0.15) ? a('table:number-rows-repeated', pick(['2', '3', '1.5', '200'])) : ''}>`;
      const n = 1 + rnd(4);
      for (let i = 0; i < n; i++) r += cell(depth, maybe(0.2));
      return r + '</table:table-row>';
    };
    if (maybe(0.2)) s += `<table:table-header-rows>${row()}</table:table-header-rows>`;
    const n = 1 + rnd(4);
    for (let i = 0; i < n; i++) s += maybe(0.1) ? `<table:table-row-group>${row()}${row()}</table:table-row-group>` : row();
    return s + '</table:table>';
  };
  const block = (depth: number): string => {
    const k = rnd(20);
    if (k < 9) return para(depth);
    if (k < 12) return list(depth);
    if (k === 12) return `<text:numbered-paragraph${maybe(0.8) ? a('text:list-id', 'x') + a('text:style-name', pick([...listNames, ''])) : ''}${maybe(0.7) ? a('text:level', pick(['1', '2', '3', '0', '11', 'x', ...(maybe(0.2) ? ['1.5'] : [])])) : ''}${maybe(0.3) ? a('text:start-value', num()) : ''}>${para(depth)}</text:numbered-paragraph>`;
    if (k === 13 || k === 14) return depth < 4 ? table(depth + 1) : para(depth);
    if (k === 15) {
      const src = maybe(0.5) ? `<text:section-source${a('xlink:href', pick(['../sub%20doc.odt', '../%E3%81%82.odt', '../%E3.odt', 'x.odt', '']))}/>` : '';
      const body = maybe(0.5) ? para(depth) + (maybe(0.3) ? block(depth + 1) : '') : (maybe(0.5) ? '<text:h/>' : '');
      return `<text:section${a('text:name', pick(['S1', '']))}>${src}${body}</text:section>`;
    }
    if (k === 16) return `<text:table-of-content><text:index-body><text:index-title><text:p>目次</text:p></text:index-title>${para(depth)}</text:index-body></text:table-of-content>`;
    if (k === 17) return `<text:tracked-changes/><text:deletion>${para(depth)}</text:deletion>`;
    if (k === 18) return frame(depth);
    return `<text:sequence-decls/><text:x>${word()}</text:x>`;
  };
  let body = '<office:body><office:text>';
  if (maybe(0.3)) body += '<text:sequence-decls><text:sequence-decl/></text:sequence-decls>';
  const n = 1 + rnd(12);
  for (let i = 0; i < n; i++) body += block(0);
  body += '</office:text></office:body>';
  const metaBody = `<office:meta><dc:title>${word()}</dc:title><meta:initial-creator>c</meta:initial-creator><meta:creation-date>${pick(['2026-12-19', '2026-12-19T10:00:00', 'x', ''])}</meta:creation-date><meta:generator>g</meta:generator></office:meta>`;
  const mime = maybe(0.95) ? a('office:mimetype', pick(['application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.text-master', 'application/vnd.oasis.opendocument.text-template'])) : '';
  const fodt = `<?xml version="1.0" encoding="UTF-8"?><office:document${NS}${mime}>${metaBody}${ff}${named}${auto2}${auto}${ms}${body}</office:document>`;
  const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content${NS}>${ff}${auto}${body}</office:document-content>`;
  const styles = `<?xml version="1.0" encoding="UTF-8"?><office:document-styles${NS}>${ff}${named}${auto2}${ms}</office:document-styles>`;
  const meta = `<?xml version="1.0" encoding="UTF-8"?><office:document-meta${NS}>${metaBody}</office:document-meta>`;
  return { fodt, content, styles, meta };
}
