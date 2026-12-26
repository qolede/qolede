// 【追加 0.1140】EPUB の試験用の本をその場で作る (単体試験 tests/unit/epub-1140.test.ts と煙試験 tests/regress/epub-smoke.mjs が使う)。
// 見本のファイルはリポジトリに入れない。中身は試験のために書いた短い文だけ。
import { crc32, deflateSync } from 'node:zlib';
import { buildZip } from './zip-make.mjs';

/** 単色の PNG (w × h) */
export function png(w, h, rgb) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2]; }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const T = (s) => Buffer.from(s, 'utf8');
const mimetype = { name: 'mimetype', data: T('application/epub+zip'), method: 0 };
const container = (opf) => ({ name: 'META-INF/container.xml', data: T(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${opf}" media-type="application/oebps-package+xml"/></rootfiles></container>`) });
const xhtml = (title, body, head = '') => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="ja" lang="ja" class="vrtl">
<head><title>${title}</title>${head}</head>
<body>${body}</body></html>`;

/** EPUB 3・縦書き・ルビ・目次 (nav)・画像・CSS (@import と url( と -epub- 付き)・危ないものを混ぜた本 */
export function vertical() {
  const head = '<link rel="stylesheet" type="text/css" href="../style/book.css"/><style>.lead{color:#123456}</style>';
  const ch1 = xhtml('第一章', `
<h1 id="c1">第一章　はじまり</h1>
<p class="lead">これは<ruby>試験<rt>しけん</rt></ruby>のための<ruby>文<rp>(</rp><rt>ぶん</rt><rp>)</rp></ruby>です。<span class="tcy">12</span>月<span class="tcy">5</span>日。</p>
<p><img src="../images/red.png" alt="赤い四角"/></p>
<p><a href="ch2.xhtml#s2">第二章の二節へ</a>・<a href="https://example.invalid/x">外のリンク</a>・<a href="javascript:alert(1)">悪いリンク</a></p>
<p id="evil" onclick="window.__epubXss=1" style="color: red; background: url(https://example.invalid/bg.png)">悪い属性</p>
<script>window.__epubXss = 2;</script>
<iframe src="https://example.invalid/"></iframe>
<form action="https://example.invalid/"><input name="q"/></form>
<img src="https://example.invalid/track.png" alt="外の画像"/>
<img src="../images/none.png" alt="無い画像"/>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><image xlink:href="../images/blue.png" width="10" height="10"/></svg>
${'<p>本文の行です。縦書きで右から左へ読みます。</p>'.repeat(60)}
<p id="end">第一章の終わり</p>`, head);
  const ch2 = xhtml('第二章', `<h1>第二章</h1>${'<p>第二章の文。</p>'.repeat(40)}<div class="trap"></div><h2 id="s2">二節</h2><p>二節の文。<a href="ch1.xhtml#c1">第一章へ戻る</a></p>`, head);
  const nav = xhtml('目次', `<nav epub:type="toc" id="toc"><h1>目次</h1><ol>
<li><a href="ch1.xhtml">第一章　はじまり</a></li>
<li><a href="ch2.xhtml">第二章</a><ol><li><a href="ch2.xhtml#s2">二節</a></li></ol></li></ol></nav>`);
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="ja">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">urn:uuid:00000000-0000-4000-8000-000000001140</dc:identifier>
<dc:title id="t1">縦書きの試験本</dc:title><meta refines="#t1" property="title-type">main</meta>
<dc:creator>作者</dc:creator><dc:language>ja</dc:language><dc:publisher>試験</dc:publisher><dc:date>2026-12-05</dc:date>
<meta property="dcterms:modified">2026-12-05T00:00:00Z</meta>
</metadata>
<manifest>
<item id="nav" href="text/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml" properties="svg"/>
<item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
<item id="css" href="style/book.css" media-type="text/css"/>
<item id="css2" href="style/base.css" media-type="text/css"/>
<item id="red" href="images/red.png" media-type="image/png" properties="cover-image"/>
<item id="blue" href="images/blue.png" media-type="image/png"/>
<item id="bg" href="images/bg.png" media-type="image/png"/>
</manifest>
<spine page-progression-direction="rtl"><itemref idref="ch1"/><itemref idref="ch2"/></spine>
</package>`;
  const base = `.vrtl { -epub-writing-mode: vertical-rl; writing-mode: vertical-rl; }
.tcy { -epub-text-combine: horizontal; }
h1 { background: url("../images/bg.png"); }
.bad { background: \\75 rl(https://example.invalid/esc.png); }
.bad2 { --u: url(https://example.invalid/var.png); background-image: var(--u); }
@font-face { font-family: X; src: url(https://example.invalid/f.woff2); }
.trap { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; background: rgba(255, 0, 0, 0.2); }`;
  return buildZip([mimetype, container('OEBPS/content.opf'),
    { name: 'OEBPS/content.opf', data: T(opf) },
    { name: 'OEBPS/text/nav.xhtml', data: T(nav) },
    { name: 'OEBPS/text/ch1.xhtml', data: T(ch1) },
    { name: 'OEBPS/text/ch2.xhtml', data: T(ch2) },
    { name: 'OEBPS/style/book.css', data: T('@charset "utf-8";\n@import url("base.css");\nbody { margin: 0; }\np { line-height: 1.8; }') },
    { name: 'OEBPS/style/base.css', data: T(base) },
    { name: 'OEBPS/images/red.png', data: png(40, 30, [220, 20, 20]) },
    { name: 'OEBPS/images/blue.png', data: png(20, 20, [20, 20, 220]) },
    { name: 'OEBPS/images/bg.png', data: png(4, 4, [240, 240, 200]) }]);
}

/** EPUB 2 (NCX の目次)・横書き */
export function epub2() {
  const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>Two</text></docTitle><navMap>
<navPoint id="n1" playOrder="1"><navLabel><text>Chapter One</text></navLabel><content src="one.html"/>
<navPoint id="n1a" playOrder="2"><navLabel><text>Part A</text></navLabel><content src="one.html#a"/></navPoint></navPoint>
<navPoint id="n2" playOrder="3"><navLabel><text>Chapter Two</text></navLabel><content src="two%20b.html"/></navPoint>
</navMap></ncx>`;
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>Two</dc:title><dc:creator>A</dc:creator><dc:creator>B</dc:creator><dc:language>en</dc:language><dc:identifier id="id">x</dc:identifier></metadata>
<manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="one" href="one.html" media-type="application/xhtml+xml"/><item id="two" href="two%20b.html" media-type="application/xhtml+xml"/></manifest>
<spine toc="ncx"><itemref idref="one"/><itemref idref="two" linear="no"/></spine></package>`;
  const page = (t, b) => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${t}</title></head><body><h1>${t}</h1>${b}</body></html>`;
  return buildZip([mimetype, container('content.opf'), { name: 'content.opf', data: T(opf) }, { name: 'toc.ncx', data: T(ncx) },
    { name: 'one.html', data: T(page('One', '<p>first</p><br><p id="a">part a</p>')) },
    { name: 'two b.html', data: T(page('Two', '<p>second</p>')) }]);
}

/** 著作権保護のかかった本 (encryption.xml に書体の難読化でない暗号) */
export function drm() {
  const enc = `<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
<enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/ch.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>`;
  return buildZip([mimetype, container('OEBPS/content.opf'), { name: 'META-INF/encryption.xml', data: T(enc) },
    { name: 'OEBPS/content.opf', data: T('<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata/><manifest><item id="c" href="ch.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>') },
    { name: 'OEBPS/ch.xhtml', data: Buffer.alloc(64, 0xA5) }]);
}

/** 書体の難読化だけの本 (開ける) */
export function obfuscatedFont() {
  const enc = `<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
<enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/><enc:CipherData><enc:CipherReference URI="OEBPS/f.otf"/></enc:CipherData></enc:EncryptedData></encryption>`;
  return buildZip([mimetype, container('OEBPS/content.opf'), { name: 'META-INF/encryption.xml', data: T(enc) },
    { name: 'OEBPS/content.opf', data: T('<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata/><manifest><item id="c" href="ch.xhtml" media-type="application/xhtml+xml"/><item id="f" href="f.otf" media-type="font/otf"/></manifest><spine><itemref idref="c"/></spine></package>') },
    { name: 'OEBPS/ch.xhtml', data: T(xhtml('c', '<p>ok</p>')) }, { name: 'OEBPS/f.otf', data: Buffer.alloc(64, 1) }]);
}

/** 固定レイアウト (viewport 600 × 800 の 2 ページ、画像) */
export function fixed() {
  const page = (n, img) => `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>p${n}</title>
<meta name="viewport" content="width=600, height=800"/><style>body{margin:0}img{width:600px;height:800px;display:block}</style></head><body><img src="${img}" alt="ページ ${n}"/></body></html>`;
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="u" prefix="rendition: http://www.idpf.org/vocab/rendition/#">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>固定の本</dc:title><dc:language>ja</dc:language><dc:identifier id="u">f</dc:identifier>
<meta property="rendition:layout">pre-paginated</meta></metadata>
<manifest><item id="p1" href="p1.xhtml" media-type="application/xhtml+xml"/><item id="p2" href="p2.xhtml" media-type="application/xhtml+xml"/>
<item id="i1" href="i1.png" media-type="image/png"/><item id="i2" href="i2.png" media-type="image/png"/></manifest>
<spine page-progression-direction="rtl"><itemref idref="p1" properties="page-spread-left"/><itemref idref="p2"/></spine></package>`;
  return buildZip([mimetype, container('item/standard.opf'), { name: 'item/standard.opf', data: T(opf) },
    { name: 'item/p1.xhtml', data: T(page(1, 'i1.png')) }, { name: 'item/p2.xhtml', data: T(page(2, 'i2.png')) },
    { name: 'item/i1.png', data: png(60, 80, [30, 160, 60]) }, { name: 'item/i2.png', data: png(60, 80, [160, 60, 30]) }]);
}

/** 【追加 0.12325】図と数式の本: 1 は SVG だけのページ (固定)、2 は本文の中の SVG と MathML (危ないものを混ぜる) */
export function figures() {
  const cover = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/css" href="fig.css"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100%" height="100%" viewBox="0 0 300 400" onload="window.__epubXss=1">
<script>document.documentElement.appendChild(document.createElementNS('http://www.w3.org/2000/svg','rect')).setAttribute('width','300')</script>
<rect class="box" x="0" y="0" width="300" height="200"/><image x="0" y="200" width="150" height="200" xlink:href="red.png"/>
<image x="150" y="200" width="150" height="200" xlink:href="https://example.invalid/t.png"/></svg>`;
  const body = xhtml('図と数式', `<p>図 <svg class="fig" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10" onload="window.__epubXss=2" aria-label="青い箱"><script>window.__epubXss=3</script>
<style>@import url(https://example.invalid/i.css); .b{fill:#0000ff}</style><rect class="b" width="20" height="10"/><a href="https://example.invalid/a"><text y="8">字</text></a></svg>
<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"><foreignObject width="5" height="5"><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://example.invalid/f"></iframe></foreignObject></svg></p>
<p id="m">式 <m:math xmlns:m="http://www.w3.org/1998/Math/MathML" display="inline" onclick="window.__epubXss=4"><m:semantics><m:mrow><m:mfrac href="https://example.invalid/m"><m:mi>a</m:mi><m:mn>2</m:mn></m:mfrac>
<m:mfenced open="[" close=")" separators=";,"><m:mi>x</m:mi><m:mi>y</m:mi><m:mi>z</m:mi></m:mfenced></m:mrow><m:annotation encoding="application/x-tex">TEXSOURCE</m:annotation>
<m:annotation-xml encoding="text/html"><img xmlns="http://www.w3.org/1999/xhtml" src="https://example.invalid/x.png" onerror="window.__epubXss=5"/></m:annotation-xml></m:semantics></m:math></p>`,
  '<style>svg.fig { width: 200px; }</style>');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="u"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>図と数式</dc:title><dc:language>ja</dc:language><dc:identifier id="u">g</dc:identifier></metadata>
<manifest><item id="c" href="cover.svg" media-type="image/svg+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml" properties="svg mathml"/><item id="s" href="fig.css" media-type="text/css"/><item id="r" href="red.png" media-type="image/png"/></manifest>
<spine><itemref idref="c" properties="rendition:layout-pre-paginated"/><itemref idref="b"/></spine></package>`;
  return buildZip([mimetype, container('p.opf'), { name: 'p.opf', data: T(opf) }, { name: 'cover.svg', data: T(cover) }, { name: 'b.xhtml', data: T(body) },
    { name: 'fig.css', data: T('.box { fill: #00ff00; }') }, { name: 'red.png', data: png(15, 20, [255, 0, 0]) }]);
}
