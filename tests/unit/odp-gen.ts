// 【追加 0.9913】試験用: OpenDocument のプレゼンテーション・図形描画 (fodp と、ZIP の odp の content・styles・meta) を乱数で作る
// (wasm-kernels-9913 で 0.9912 の TypeScript と rust/kernels の odp.rs を比べる)。
// 図形・プレゼンテーション・段落・文字・ページのスタイル (親の鎖・回るもの・箇条書きの入ったもの)・グラデーション (角度の書き方)・
// 用紙・マスターページの飾りとプレースホルダー・背景・ページ (プレゼンテーション・図形描画・画像文書・無し)・図形 (枠の文字・画像・
// オブジェクト・表、四角・角丸・楕円・円・形の名前、線・つなぎ線・折れ線・多角形・パス・まとまり)・位置と回転 (transform の書き方)・
// 段落の中の空白・タブ・改行・書式・注・知らない要素・箇条書きの入れ子。
// 【変更】空白のまとめ方・割合の字の大きさ・図形の位置の読みは ODF 1.4 に合わせて変えたので、前の TypeScript と比べる資料には入れない (odf-spec.test.ts で確かめる)
export interface OdpGen { fodp: string; content: string; styles: string; meta: string }

const NS = ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"' +
  ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
  ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"' +
  ' xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"' +
  ' xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"' +
  ' xmlns:p2="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:d2="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:q="urn:x:other"';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** browser = true なら、happy-dom で読めない CDATA・属性の値のタブ・文字の CR も入れる (Chromium で比べる用) */
export function odpGen(seed0: number, browser = false): OdpGen {
  let seed = seed0 >>> 0 || 1;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const pick = <T,>(a: readonly T[]): T => a[rnd(a.length)];
  const maybe = (p: number) => rnd(1000) < p * 1000;
  const ESC = ['&amp;', '&lt;', '&gt;', '&quot;', '&#65;', '&#x3042;', '&#x1F600;'];
  const word = () => pick(['', 'a', 'B', 'abc', '題名', 'x y', '0', '\u3000全角\u3000', 'é', ESC[rnd(ESC.length)], '本文', 't', '\u00a0nb\u00a0',
    ...(browser ? ['<![CDATA[c<d]]>', 'a<![CDATA[ x ]]>b', 'a\r\nb', 'c\rd'] : [])]);
  const len = () => pick(['', '1cm', '2.5cm', '10mm', '1in', '12pt', '3pc', '20px', ' 2 cm ', 'abc', '-1cm', '1e1mm', '0', '0pt', '1.2.3cm', '28cm', '21cm', '5', '1e400cm']);
  const color = () => pick(['#FF0000', '#00ff00', '#0000FF', '#000000', '#FFFFFF', '#123456', 'transparent', '', 'red', '#12345', ' #abcdef ']);
  const a = (k: string, v: string) => ` ${k}="${browser && maybe(0.02) ? v + '\t' : v}"`;
  const fonts = ['F1', 'F2'];
  const gNames = ['gr1', 'gr2', 'gr3', 'Default'], pNames = ['pr1', 'pr2', 'Title', 'Outline1'], paraNames = ['P1', 'P2', 'P3'], textNames = ['T1', 'T2'];
  const listNames = ['L1', 'L2'], grads = ['G1', 'G2', 'G3'], dpNames = ['dp1', 'dp2', 'dp3'], masters = ['Default', 'M2'], colNames = ['co1', 'co2'];

  const textProps = () => {
    let s = '';
    if (maybe(0.3)) s += a('style:font-name', pick([...fonts, 'nofont', '']));
    if (maybe(0.2)) s += a('fo:font-family', pick(['Arial', "'Times New Roman'", '']));
    if (maybe(0.3)) s += a('fo:font-size', pick(['10pt', '18pt', '44pt', '13pt', '8pt', 'x', '', '-3pt']));
    if (maybe(0.2)) s += a('style:font-size-asian', pick(['24pt', '30pt', 'x']));
    if (maybe(0.3)) s += a('fo:font-weight', pick(['bold', 'normal', '600', 'x']));
    if (maybe(0.2)) s += a('fo:font-style', pick(['italic', 'normal']));
    if (maybe(0.2)) s += a('style:text-underline-style', pick(['solid', 'none']));
    if (maybe(0.2)) s += a('style:text-line-through-style', pick(['solid', 'none']));
    if (maybe(0.3)) s += a('fo:color', color());
    if (maybe(0.1)) s += a('style:text-position', pick(['super 58%', 'sub 58%', '33% 58%', 'x']));
    if (maybe(0.05)) s += a('text:display', 'none');
    return s ? `<style:text-properties${s}/>` : '';
  };
  const paraProps = () => {
    let s = '';
    if (maybe(0.3)) s += a('fo:text-align', pick(['start', 'center', 'end', 'justify', 'x', '']));
    if (maybe(0.2)) s += a('fo:margin-left', len());
    if (maybe(0.2)) s += a('fo:text-indent', len());
    if (maybe(0.2)) s += a('fo:margin-top', len());
    if (maybe(0.2)) s += a('fo:margin-bottom', len());
    if (maybe(0.3)) s += a('fo:line-height', pick(['100%', '150%', '1..%', 'normal', '12pt', 'x', '0%']));
    return s ? `<style:paragraph-properties${s}/>` : '';
  };
  const graphicProps = () => {
    let s = '';
    if (maybe(0.5)) s += a('draw:fill', pick(['solid', 'none', 'gradient', 'bitmap', 'hatch', '']));
    if (maybe(0.4)) s += a('draw:fill-color', color());
    if (maybe(0.3)) s += a('draw:fill-gradient-name', pick([...grads, 'Gx', '']));
    if (maybe(0.4)) s += a('draw:stroke', pick(['solid', 'none', 'dash', '']));
    if (maybe(0.3)) s += a('svg:stroke-color', color());
    if (maybe(0.3)) s += a('svg:stroke-width', pick(['0cm', '0.1cm', '1pt', 'x', '']));
    for (const side of ['top', 'right', 'bottom', 'left']) if (maybe(0.15)) s += a('fo:padding-' + side, len());
    if (maybe(0.2)) s += a('draw:textarea-vertical-align', pick(['middle', 'bottom', 'top', '']));
    return s ? `<style:graphic-properties${s}/>` : '';
  };
  const levelStyle = (lv: number) => {
    const kind = pick(['list-level-style-bullet', 'list-level-style-number', 'list-level-style-number', 'x']);
    let s = `<text:${kind}${a('text:level', maybe(0.9) ? String(lv) : pick(['x', '0', '2']))}`;
    if (kind.endsWith('bullet')) s += a('text:bullet-char', pick(['•', '◦', '', '\uF0B7', '➢']));
    if (maybe(0.9)) s += a('style:num-format', pick(['1', 'a', 'A', 'i', 'I', '①', '一', 'ア', '', 'ア, イ, ウ, ...', 'x, y']));
    if (maybe(0.3)) s += a('style:num-prefix', pick(['(', '']));
    if (maybe(0.4)) s += a('style:num-suffix', pick([')', '.', '']));
    if (maybe(0.3)) s += a('text:start-value', pick(['1', '3', '1.5', 'x', '27']));
    s += '>';
    if (maybe(0.6)) s += `<style:list-level-properties${maybe(0.4) ? a('text:space-before', len()) + a('text:min-label-width', len()) : ''}>${maybe(0.5) ? `<style:list-level-label-alignment${a('fo:margin-left', len())}${a('fo:text-indent', len())}/>` : ''}</style:list-level-properties>`;
    return s + `</text:${kind}>`;
  };
  const listStyle = (n: string) => { let s = `<text:list-style${a('style:name', n)}>`; for (let lv = 1; lv <= 3; lv++) if (maybe(0.85)) s += levelStyle(lv); return s + '</text:list-style>'; };
  const grad = (n: string) => `<draw:gradient${a('draw:name', n)}${maybe(0.8) ? a('draw:start-color', color()) : ''}${maybe(0.8) ? a('draw:end-color', color()) : ''}` +
    `${maybe(0.8) ? a('draw:angle', pick(['900', '0', '450', '90deg', '100grad', '1.5708rad', ' 30 deg ', '1e1', '1e', '-45', 'x', '', '.5deg', '1e400', '12 '])) : ''}${a('draw:style', 'linear')}/>`;
  const styleOf = (fam: string, n: string, parents: string[]) => `<style:style${a('style:name', n)}${a('style:family', fam)}${maybe(0.5) ? a('style:parent-style-name', pick([...parents, 'none'])) : ''}` +
    `${maybe(0.15) ? a('style:list-style-name', pick([...listNames, ''])) : ''}>${fam === 'graphic' || fam === 'presentation' ? graphicProps() : ''}${paraProps()}${textProps()}` +
    `${maybe(0.15) ? listStyle(pick(['L1', 'Lin', ''])) : ''}</style:style>`;
  const dpStyle = (n: string) => `<style:style${a('style:name', n)}${a('style:family', 'drawing-page')}>${maybe(0.8) ? `<style:drawing-page-properties${maybe(0.8) ? a('draw:fill', pick(['solid', 'none', 'gradient', 'bitmap', ''])) : ''}` +
    `${maybe(0.5) ? a('draw:fill-color', color()) : ''}${maybe(0.3) ? a('draw:fill-gradient-name', pick(grads)) : ''}${maybe(0.3) ? a('presentation:background-objects-visible', pick(['true', 'false'])) : ''}/>` : ''}</style:style>`;

  // ---- styles.xml ----
  let named = '<office:styles>';
  if (maybe(0.6)) named += `<style:default-style${a('style:family', 'graphic')}>${graphicProps()}${paraProps()}${textProps()}</style:default-style>`;
  for (const g of grads) if (maybe(0.6)) named += grad(g);
  for (const n of gNames) if (maybe(0.6)) named += styleOf('graphic', n, gNames);
  for (const n of pNames) if (maybe(0.6)) named += styleOf('presentation', n, pNames);
  for (const n of paraNames) if (maybe(0.5)) named += styleOf('paragraph', n, paraNames);
  for (const n of textNames) if (maybe(0.5)) named += `<style:style${a('style:name', n)}${a('style:family', 'text')}>${textProps()}</style:style>`;
  for (const n of listNames) if (maybe(0.7)) named += listStyle(n);
  named += '</office:styles>';
  let auto2 = '<office:automatic-styles>';
  for (const pm of ['PM1', 'PM2']) if (maybe(0.8)) auto2 += `<style:page-layout${a('style:name', pm)}>${maybe(0.9) ? `<style:page-layout-properties${maybe(0.8) ? a('fo:page-width', len()) : ''}${maybe(0.8) ? a('fo:page-height', len()) : ''}/>` : ''}</style:page-layout>`;
  for (const n of dpNames) if (maybe(0.5)) auto2 += dpStyle(n);
  if (maybe(0.3)) auto2 += grad(pick(grads));
  auto2 += '</office:automatic-styles>';

  // ---- 段落 ----
  const inline = (depth: number): string => {
    let s = '';
    const n = rnd(6);
    for (let i = 0; i < n; i++) {
      const k = rnd(16);
      if (k < 6) s += word();
      else if (k === 6) s += `<text:s${maybe(0.7) ? a('text:c', pick(['3', '', '1.5', '2000', '0', '-0.5', 'x', ...(maybe(0.05) ? ['-1'] : [])])) : ''}/>`;
      else if (k === 7) s += '<text:tab/>';
      else if (k === 8) s += '<text:line-break/>';
      else if (k === 9 || k === 10) s += depth < 4 ? `<text:span${maybe(0.8) ? a('text:style-name', pick([...textNames, 'zz', ''])) : ''}>${inline(depth + 1)}</text:span>` : '';
      else if (k === 11) s += depth < 4 ? `<text:a${a('xlink:href', 'http://x')}>${inline(depth + 1)}</text:a>` : '';
      else if (k === 12) s += `<office:annotation><text:p>${word()}</text:p></office:annotation><text:bookmark${a('text:name', 'b')}/>`;
      else if (k === 13) s += `<text:note><text:note-body><text:p>${word()}</text:p></text:note-body></text:note>`;
      else if (k === 14) s += '<!-- c -->';
      else s += word();   // 【変更】text:page-number はスライドの番号を出すようにした (前の TS と違う。odf-spec.test.ts で確かめる)
    }
    return s;
  };
  const para = (depth: number) => { const t = maybe(0.15) ? 'text:h' : 'text:p'; return `<${t}${maybe(0.7) ? a('text:style-name', pick([...paraNames, 'nope', ''])) : ''}>${inline(depth)}</${t}>`; };
  const list = (depth: number): string => {
    let s = `<text:list${maybe(0.7) ? a('text:style-name', pick([...listNames, 'Lin', 'Lx', ''])) : ''}>`;
    const n = 1 + rnd(4);
    for (let i = 0; i < n; i++) {
      const ik = maybe(0.85) ? 'text:list-item' : 'text:list-header';
      s += `<${ik}>`;
      const m = rnd(4);
      for (let j = 0; j < m; j++) s += depth < 4 && maybe(0.25) ? list(depth + 1) : para(depth);
      s += `</${ik}>`;
    }
    return s + '</text:list>';
  };
  const paras = (depth: number) => { let s = ''; const n = rnd(4); for (let i = 0; i < n; i++) s += maybe(0.3) ? list(depth) : para(depth); if (maybe(0.1)) s += '<text:x/>'; return s; };

  // ---- 図形 ----
  const styleAttrs = () => {
    let s = '';
    // happy-dom は属性の名前空間 (namespaceURI) を持たないので、別の接頭辞 (d2・p2・q) と接頭辞なしは Chromium で比べる用だけ
    if (maybe(0.6)) s += a(browser ? pick(['draw:style-name', 'draw:style-name', 'd2:style-name', 'style-name', 'q:style-name']) : 'draw:style-name', pick([...gNames, 'gz', '']));
    // happy-dom は局所名の同じ属性 (draw:style-name と presentation:style-name) を 1 つにしてしまうので、両方は Chromium で比べる用だけ
    if (maybe(0.4) && (browser || !s)) s += a(browser ? pick(['presentation:style-name', 'p2:style-name']) : 'presentation:style-name', pick([...pNames, '']));
    if (maybe(0.3)) s += a('draw:text-style-name', pick([...paraNames, '']));
    return s;
  };
  const place = () => {
    let s = '';
    if (maybe(0.8)) s += a('svg:x', len()) + a('svg:y', len());
    if (maybe(0.8)) s += a('svg:width', len()) + a('svg:height', len());
    if (maybe(0)) s += a('draw:transform', pick(['rotate (0.5) translate (1cm 2cm)', 'rotate(1.2.3)', 'translate(12)', 'translate(1cm,2cm)', 'rotate(-)', 'skewX(1) rotate(1e1)',
      'translate(1.5cm2cm)', 'rotate (-1.5707963) translate (2cm, 3cm)', 'rotate(x) rotate(2)', 'translate( -1cm -2cm )', 'translate(1cm)', 'rotate(+1)', 'translate(1.cm 2..mm)', 'rotate(1e400)']));
    return s;
  };
  const table = () => {
    let s = '<table:table>';
    const nc = rnd(3);
    for (let i = 0; i < nc; i++) s += `<table:table-column${maybe(0.7) ? a('table:style-name', pick([...colNames, 'cz'])) : ''}${maybe(0.3) ? a('table:number-columns-repeated', pick(['2', '3', '60', '1.5', '0', 'x'])) : ''}/>`;
    const nr = 1 + rnd(3);
    for (let r = 0; r < nr; r++) {
      s += '<table:table-row>';
      const n = 1 + rnd(4);
      for (let c = 0; c < n; c++) s += maybe(0.15) ? '<table:covered-table-cell/>' : `<table:table-cell${maybe(0.2) ? a('table:number-columns-spanned', pick(['2', '1.5', '0', '300', 'x', '-2'])) : ''}${maybe(0.2) ? a('table:number-rows-spanned', pick(['2', '3'])) : ''}>${paras(1)}</table:table-cell>`;
      s += '</table:table-row>';
    }
    return s + '</table:table>';
  };
  const shape = (depth: number): string => {
    const k = rnd(17);
    const cls = maybe(0.2) ? a('presentation:class', pick(['title', 'outline', 'subtitle', 'page-number', 'notes', 'xx', ''])) : '';
    const ph = maybe(0.1) ? a('presentation:placeholder', pick(['true', 'false'])) : '';
    const at = styleAttrs() + place() + cls + ph;
    if (k < 5) {
      let s = `<draw:frame${at}>`;
      const f = rnd(8);
      if (f < 2) s += `<draw:text-box>${paras(0)}</draw:text-box>`;
      else if (f === 2) s += `<draw:image${a('xlink:href', pick(['Pictures/a.png', './Pictures/a.png', 'Pictures/b%20c.png', 'Pictures/%zz.png', 'http://x/y.png', 'missing.png', '']))}/>`;
      else if (f === 3) s += `<draw:image><office:binary-data>${pick([PNG, '', ' ', '!!!'])}</office:binary-data></draw:image>`;
      else if (f === 4) s += `<draw:image${a('xlink:href', 'a.svm')}/><draw:image${a('xlink:href', 'Pictures/a.png')}/>`;
      else if (f === 5) s += `<draw:object${a('xlink:href', './Object 1')}/>${maybe(0.5) ? `<draw:image${a('xlink:href', 'Pictures/a.png')}/>` : ''}`;
      else if (f === 6) s += table();
      else s += maybe(0.5) ? '<draw:object-ole/>' : '';
      return s + '</draw:frame>';
    }
    if (k === 5) return `<draw:rect${at}${maybe(0.3) ? a('draw:corner-radius', pick(['0.5cm', ''])) : ''}>${paras(0)}</draw:rect>`;
    if (k === 6) return `<draw:custom-shape${at}>${paras(0)}${maybe(0.8) ? `<draw:enhanced-geometry${maybe(0.9) ? a('draw:type', pick(['ellipse', 'round-rectangle', 'isosceles-triangle', 'diamond', 'ooxml-flowChartDecision', 'rectangle', 'star5', '', 'toString', 'constructor'])) : ''}/>` : ''}</draw:custom-shape>`;
    if (k === 7) return `<draw:ellipse${at}>${paras(0)}</draw:ellipse>`;
    if (k === 8) return `<draw:circle${at}/>`;
    if (k === 9) return `<draw:${pick(['line', 'connector'])}${at}${a('svg:x1', len())}${a('svg:y1', len())}${maybe(0.8) ? a('svg:x2', len()) + a('svg:y2', len()) : ''}/>`;
    if (k === 10) { const t = pick(['polyline', 'polygon']); return `<draw:${t}${at}${maybe(0.8) ? a('draw:points', pick(['0,0 10,10 20,0', '', 'x'])) : ''}${maybe(0.5) ? a('svg:viewBox', pick(['0 0 20 10', ''])) : ''}>${paras(0)}</draw:${t}>`; }
    if (k === 11) return `<draw:path${at}${maybe(0.8) ? a('svg:d', pick(['M0 0L10 10', ''])) : ''}${maybe(0.5) ? a('svg:viewBox', '0 0 10 10') : ''}/>`;
    if (k === 12 && depth < 4) { let s = `<draw:g${at}>`; const n = rnd(4); for (let i = 0; i < n; i++) s += shape(depth + 1); return s + '</draw:g>'; }
    if (k === 13) return `<presentation:notes><draw:frame><draw:text-box><text:p>n</text:p></draw:text-box></draw:frame></presentation:notes>`;
    if (k === 14) return `<draw:x${at}/>`;
    return `<draw:frame${at}><draw:text-box>${paras(0)}</draw:text-box></draw:frame>`;
  };
  let ms = '<office:master-styles>';
  for (const m of masters) if (maybe(0.8)) {
    ms += `<style:master-page${a('style:name', m)}${a('style:page-layout-name', pick(['PM1', 'PM2', 'PMx']))}${maybe(0.5) ? a('draw:style-name', pick(dpNames)) : ''}>`;
    const n = rnd(4);
    for (let i = 0; i < n; i++) ms += shape(0);
    ms += '</style:master-page>';
  }
  ms += '</office:master-styles>';
  let auto = '<office:automatic-styles>';
  for (const n of ['A1', 'A2']) if (maybe(0.5)) auto += styleOf('graphic', n, gNames);
  for (const n of ['AP1']) if (maybe(0.5)) auto += styleOf('paragraph', n, paraNames);
  for (const n of dpNames) if (maybe(0.4)) auto += dpStyle(n);
  if (maybe(0.3)) auto += grad(pick(grads));
  if (maybe(0.2)) auto += listStyle(pick(listNames));
  auto += '</office:automatic-styles>';
  const kind = rnd(20);
  let body = '<office:body>';
  if (kind < 15) {
    const tag = kind < 12 ? 'office:presentation' : 'office:drawing';
    body += `<${tag}>`;
    const n = rnd(5);
    for (let i = 0; i < n; i++) {
      body += `<draw:page${a('draw:name', pick(['page1', 'p2', '']))}${maybe(0.6) ? a('draw:style-name', pick([...dpNames, 'dpx'])) : ''}${maybe(0.7) ? a('draw:master-page-name', pick([...masters, 'Mx', ''])) : ''}>`;
      const m = rnd(6);
      for (let j = 0; j < m; j++) body += maybe(0.05) ? '<presentation:animations/><office:forms/>' : shape(0);
      body += '</draw:page>';
    }
    body += `</${tag}>`;
  } else if (kind < 18) {
    body += '<office:image>';
    const n = rnd(3);
    for (let i = 0; i < n; i++) body += shape(0);
    body += '</office:image>';
  } else body += '<office:text/>';
  body += '</office:body>';
  const metaBody = `<office:meta><dc:title>${word()}</dc:title><meta:initial-creator>c</meta:initial-creator></office:meta>`;
  const ver = maybe(0.8) ? a('office:version', pick(['1.2', '1.3', '1.4', 'x', '1.25'])) : '';
  const mime = maybe(0.95) ? a('office:mimetype', pick(['application/vnd.oasis.opendocument.presentation', 'application/vnd.oasis.opendocument.graphics', 'application/vnd.oasis.opendocument.image', 'application/vnd.oasis.opendocument.text'])) : '';
  const ff = `<office:font-face-decls>${fonts.map(f => `<style:font-face${a('style:name', f)}${a('svg:font-family', `'${f} X'`)}/>`).join('')}</office:font-face-decls>`;
  const fodp = `<?xml version="1.0" encoding="UTF-8"?><office:document${NS}${ver}${mime}>${metaBody}${ff}${named}${auto2}${auto}${ms}${body}</office:document>`;
  const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content${NS}${maybe(0.5) ? ver : ''}>${ff}${auto}${body}</office:document-content>`;
  const styles = `<?xml version="1.0" encoding="UTF-8"?><office:document-styles${NS}${ver}>${ff}${named}${auto2}${ms}</office:document-styles>`;
  const meta = `<?xml version="1.0" encoding="UTF-8"?><office:document-meta${NS}>${metaBody}</office:document-meta>`;
  return { fodp, content, styles, meta };
}
