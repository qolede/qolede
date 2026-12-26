// 【追加 0.12391】EPUB でない電子書籍の試験用のファイルをその場で作る (tests/unit/ebook-*.test.ts と煙試験 tests/regress/ebook-smoke.mjs)。
// 見本のファイルはリポジトリに入れない。中身は試験のために書いた短い文だけ。
import { png } from './epub-make.mjs';
import { buildTar } from './lzh-make.mjs';
import { buildRar4 } from './rar-make.mjs';
import { buildZip } from './zip-make.mjs';

const T = (s) => Buffer.from(s, 'utf8');

/** 漫画の書庫の中身。名前の数は数として並ぶ (2 が 10 より前) ことと、ComicInfo.xml を見る */
const pages = () => [
  { name: '1話/10.png', data: png(40, 60, [0, 0, 255]) },
  { name: '1話/2.png', data: png(60, 40, [0, 255, 0]) },
  { name: '1話/1.png', data: png(40, 60, [255, 0, 0]) },
  { name: '2話/1.png', data: png(40, 60, [255, 255, 0]) },
  { name: '__MACOSX/1話/._1.png', data: T('x') },
  { name: '1話/memo.txt', data: T('メモ') }
];
const comicInfo = `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Title>はじまり</Title><Series>試験の漫画</Series><Number>3</Number><Year>2026</Year><Month>1</Month>
<Writer>作者, 原作者</Writer><Publisher>試験社</Publisher><LanguageISO>ja</LanguageISO><Manga>YesAndRightToLeft</Manga>
<Pages><Page Image="0" Type="FrontCover" Bookmark="表紙"/><Page Image="1"/><Page Image="3" Bookmark="次の話"/></Pages></ComicInfo>`;
export const cbz = () => buildZip([...pages(), { name: 'ComicInfo.xml', data: T(comicInfo) }]);
export const cbt = () => Buffer.from(buildTar(pages()));
export const cbr = () => Buffer.from(buildRar4(pages()));

/** 青空文庫の書式のテキスト (Shift_JIS で書ける字だけ)。注記の種類を一通り入れる */
export const AOZORA_TEXT = [
  '試験の物語', '第一の巻', '作者', '訳者訳', '',
  '-------------------------------------------------------', '【テキスト中に現れる記号について】', '', '《》：ルビ', '（例）試験《しけん》', '',
  '｜：ルビの付く文字列の始まりを特定する記号', '-------------------------------------------------------', '',
  '［＃５字下げ］一　はじまり［＃「一　はじまり」は大見出し］', '',
  '　これは試験《しけん》の文《ぶん》で、｜青い空《あおいそら》を見た。漢字かな《かな》。',
  '　大事《だいじ》な所［＃「大事な所」に傍点］と、線の所［＃「線の所」に傍線］と、［＃太字］太い字［＃太字終わり］。',
  '　外字は※［＃「口＋世」、第3水準1-14-88、12-3］と※［＃「木＋吶のつくり」、U+67DF、12-4］と※［＃「見つからない字」、12-5］。',
  '　明治29［＃「29」は縦中横］年。〔Ve'+"'"+'zelay〕と（ただの括弧）。いろ／＼と、しげ／″＼。',
  '［＃ここから２字下げ、折り返して３字下げ］', '字下げの段落。', '［＃ここで字下げ終わり］',
  '［＃挿絵（fig1_01.png、横40×縦60）入る］',
  '［＃地付き］大正某年', '［＃改ページ］',
  '［＃５字下げ］二　おわり［＃「二　おわり」は大見出し］', '', '　<b>終わり</b> & 完。', '［＃ふしぎな注記］', '', '',
  '底本：「試験全集」試験社', '　　　2026（令和8）年1月1日初版発行', '入力：作者', '青空文庫作成ファイル：', ''
].join('\r\n');

// ---- 【追加 0.12391】Mobipocket・Kindle の本 ----
const be = (n, size) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
const varlen = (n) => { const o = [n & 0x7F | 0x80]; for (n = n >>> 7; n; n >>>= 7) o.unshift(n & 0x7F); return Buffer.from(o); };   // 前から読む可変長の数
const pdb = (recs, kind = 'BOOKMOBI') => {   // 記録を Palm のデータベースにする
  const h = Buffer.alloc(78 + recs.length * 8 + 2);
  h.write('test', 0, 'latin1'); h.write(kind, 60, 'latin1'); h.writeUInt16BE(recs.length, 76);
  let at = h.length;
  recs.forEach((r, i) => { h.writeUInt32BE(at, 78 + i * 8); at += r.length; });
  return Buffer.concat([h, ...recs]);
};
const exth = (list) => {
  const b = Buffer.concat(list.map(([t, v]) => { const d = typeof v === 'number' ? be(v, 4) : T(v); return Buffer.concat([be(t, 4), be(d.length + 8, 4), d]); }));
  return Buffer.concat([T('EXTH'), be(b.length + 12, 4), be(list.length, 4), b, Buffer.alloc(3 - (b.length + 3) % 4)]);
};
/* 記録 0。at は [位置, 値 (u32)] の並び */
const head = (o) => {
  const h = Buffer.alloc(16 + 264), x = exth(o.exth || []), t = T(o.title);
  h.writeUInt16BE(o.comp, 0); h.writeUInt32BE(o.textLen, 4); h.writeUInt16BE(o.ntext, 8); h.writeUInt16BE(4096, 10); h.writeUInt16BE(o.enc || 0, 12);
  h.write('MOBI', 16, 'latin1');
  const w = { 20: 264, 24: 2, 28: 65001, 36: o.version, 84: h.length + x.length, 88: t.length, 108: o.res, 128: 0x40, 192: 0xFFFFFFFF, 240: o.trail || 0, 244: 0xFFFFFFFF, 248: 0xFFFFFFFF, 252: 0xFFFFFFFF, ...o.at };
  for (const k in w) h.writeUInt32BE(w[k], +k);
  return Buffer.concat([h, x, t, Buffer.alloc(8)]);
};
/* 索引。tags は [印, 組の数] (マスクは 1 ビットずつ)、entries は { name, v: { 印: [値…] } } */
const indx = (tags, entries, names = []) => {
  const h = Buffer.alloc(192);
  h.write('INDX', 0, 'latin1'); h.writeUInt32BE(192, 4); h.writeUInt32BE(1, 24); h.writeUInt32BE(65001, 28); h.writeUInt32BE(names.length ? 1 : 0, 52);
  const tx = Buffer.concat([T('TAGX'), be(12 + (tags.length + 1) * 4, 4), be(1, 4), ...tags.map(([t, n], i) => Buffer.from([t, n, 1 << i, 0])), Buffer.from([0, 0, 0, 1])]);
  const d = Buffer.alloc(192), off = [], body = [];
  let at = 192;
  for (const e of entries) {
    let ctl = 0;
    const v = [];
    tags.forEach(([t], i) => { if (e.v[t]) { ctl |= 1 << i; v.push(...e.v[t].map(varlen)); } });
    const b = Buffer.concat([Buffer.from([e.name.length]), T(e.name), Buffer.from([ctl]), ...v]);
    off.push(at); body.push(b); at += b.length;
  }
  d.write('INDX', 0, 'latin1'); d.writeUInt32BE(192, 4); d.writeUInt32BE(at, 20); d.writeUInt32BE(entries.length, 24);
  const recs = [Buffer.concat([h, tx]), Buffer.concat([d, ...body, T('IDXT'), ...off.map(o => be(o, 2))])];
  if (names.length) recs.push(Buffer.concat(names.map(n => Buffer.concat([varlen(T(n).length), T(n)]))));
  return recs;
};
const nameAt = (names, i) => names.slice(0, i).reduce((s, n) => s + 1 + T(n).length, 0);   // 名前の置き場の中の位置 (128 バイトまでの名前)
const chunks = (b, n) => { const o = []; for (let i = 0; i < b.length; i += n) o.push(b.subarray(i, i + n)); return o; };
/* PalmDOC の圧縮 (前の 3〜10 バイトの繰り返しと、空白 + 英字だけを縮める) */
const palmdoc = (b) => {
  const o = [];
  for (let i = 0; i < b.length;) {
    let hit = 0;
    for (let n = Math.min(10, b.length - i); n >= 3 && !hit; n--) {
      const k = b.subarray(Math.max(0, i - 2000), i).lastIndexOf(b.subarray(i, i + n));
      if (k >= 0) { const d = i - Math.max(0, i - 2000) - k; o.push(0x80 | d >> 5, (d & 31) << 3 | n - 3); i += n; hit = 1; }
    }
    if (hit) continue;
    if (b[i] === 32 && b[i + 1] >= 0x40 && b[i + 1] < 0x80) { o.push(b[i + 1] | 0x80); i += 2; }
    else if (b[i] === 0 || b[i] >= 9 && b[i] < 0x80) o.push(b[i++]);
    else { o.push(1, b[i++]); }
  }
  return Buffer.from(o);
};
/* HUFF/CDIC。符号はどれも 8 ビットで、語 k はバイト 255 - k。ただし語 255 (バイト 0 の代わり) は、もう 1 度圧縮した「<p>」 */
const huff = () => {
  const h = Buffer.alloc(24 + 1024 + 256);
  h.write('HUFF', 0, 'latin1'); h.writeUInt32BE(24, 4); h.writeUInt32BE(24, 8); h.writeUInt32BE(1048, 12);
  for (let i = 0; i < 256; i++) h.writeUInt32BE((255 << 8 | 0x88) >>> 0, 24 + i * 4);
  const words = Array.from({ length: 256 }, (_, k) => k === 255 ? Buffer.concat([be(3, 2), T('<p>')]) : Buffer.concat([be(0x8001, 2), Buffer.from([255 - k])]));
  let at = 512;
  const off = words.map(w => { const p = at; at += w.length; return be(p, 2); });
  return [h, Buffer.concat([T('CDIC'), be(16, 4), be(256, 4), be(8, 4), ...off, ...words])];
};

const M6 = ['<html><head><guide><reference type="toc" title="目次" filepos=@toc /></guide></head><body><p height="1em" width="0pt"><font size="5"><b>第一章</b></font></p><p>一章の文。<a filepos=@s2 >二章へ</a></p><img recindex="00001"/>',
  '<mbp:pagebreak/>', '@s2:<h2>第二章</h2><p width="2em">二章の文。</p>', '<mbp:pagebreak/>', '@toc:<p>目次</p><p><a filepos=@s1 >第一章</a></p><p><a filepos=@s2 >第二章 &amp; 終わり</a></p></body></html>'].join('');
/* 版 6 の本。comp は 1・2・17480。drm なら暗号の印だけを立てる */
export const mobi = (comp = 2, drm = false) => {
  // 印 (@名前:) の位置を先に数えて、10 桁の数にする
  const src = M6, pos = {};
  const width = (s) => T(s.replace(/@\w+:/g, '').replace(/filepos=@\w+/g, 'filepos=0000000000')).length;
  for (const m of src.matchAll(/@(\w+):/g)) pos[m[1]] = width(src.slice(0, m.index));
  pos.s1 = width(src.slice(0, src.indexOf('<p height')));
  const text = T(src.replace(/@\w+:/g, '').replace(/filepos=@(\w+)/g, (_m, n) => 'filepos=' + String(pos[n]).padStart(10, '0')));
  const recs = chunks(text, 200).map(b => {
    if (comp === 2) b = palmdoc(b);
    if (comp === 17480) b = Buffer.concat(b.toString('latin1').split('<p>').flatMap((s, i) => i ? [Buffer.from([0]), Buffer.from(s, 'latin1')] : [Buffer.from(s, 'latin1')]));
    return Buffer.concat([b, Buffer.from([0]), Buffer.from([0x41, 0x42, 0x83])]);   // 終わりの余分: 文字の続きの印 1 バイトと、3 バイト (可変長の数 3)
  });
  const hu = comp === 17480 ? huff() : [];
  const n = recs.length + 1;
  return pdb([head({ comp, textLen: text.length, ntext: recs.length, enc: drm ? 2 : 0, version: 6, title: '試しの本', res: n + hu.length, trail: 3, at: hu.length ? { 112: n, 116: 2 } : {},
    exth: [[100, '作者'], [503, '試しの本 &amp; 六'], [524, 'ja'], [201, 0]] }), ...recs, ...hu, png(40, 60, [200, 80, 60])]);
};
/* 版 8 (KF8・AZW3) の本。縦書き・右開き。2 つ目の断片は 1 つ目の前に入る */
export const azw3 = (o = {}) => {
  const css = 'html{writing-mode:vertical-rl}h1{color:#a00}@font-face{font-family:x;src:url(kindle:embed:0002?mime=font/ttf)}';
  const sk = (n) => '<?xml version="1.0" encoding="shift_jis"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>' + n + '</title><link rel="stylesheet" href="kindle:flow:0001?mime=text/css"/></head><body></body></html>';
  const at = (n) => sk(n).indexOf('</body>');
  const link = (fid, off) => 'kindle:pos:fid:' + fid.toString(32).toUpperCase().padStart(4, '0') + ':off:' + off.toString(32).toUpperCase().padStart(10, '0');
  const f1 = '<p>後の段落。<ruby>試験<rt>しけん</rt></ruby> <a href="' + link(2, T('<h1 id="c2">第二章</h1>').length) + '">二章の図へ</a></p>', f0 = '<h1>第一章</h1>';
  const f2 = '<h1 id="c2">第二章</h1><p><img src="kindle:embed:0001?mime=image/png"/></p><p><img src="kindle:flow:0002?mime=image/svg+xml"/>おわり</p>';
  const parts = [sk('a'), f1, f0, sk('b'), f2], flow0 = T(parts.join('')), svg = T('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  const text = Buffer.concat([flow0, T(css), svg]);
  const L = parts.map(p => T(p).length), start2 = L[0] + L[1] + L[2];
  const recs = chunks(text, 4096).map(palmdoc), n = recs.length + 1;
  const skel = indx([[1, 1], [6, 2]], [{ name: 'SKEL0', v: { 1: [2], 6: [0, L[0]] } }, { name: 'SKEL1', v: { 1: [1], 6: [start2, L[3]] } }]);
  const frag = indx([[6, 2]], [{ name: String(at('a')).padStart(10, '0'), v: { 6: [0, L[1]] } }, { name: String(at('a')).padStart(10, '0'), v: { 6: [0, L[2]] } }, { name: String(start2 + at('b')).padStart(10, '0'), v: { 6: [0, L[4]] } }]);
  const names = ['第一章', '第二章', '図'];
  const ncx = indx([[3, 1], [6, 2], [21, 1]], [{ name: '0', v: { 3: [nameAt(names, 0)], 6: [1, 0] } }, { name: '1', v: { 3: [nameAt(names, 1)], 6: [2, 0] } }, { name: '2', v: { 3: [nameAt(names, 2)], 6: [2, T('<h1 id="c2">第二章</h1>').length], 21: [1] } }], names);
  const e = [flow0.length, flow0.length + T(css).length, text.length];
  const fdst = Buffer.concat([T('FDST'), be(12, 4), be(3, 4), be(0, 4), be(e[0], 4), be(e[0], 4), be(e[1], 4), be(e[1], 4), be(e[2], 4)]);
  const font = Buffer.concat([T('FONT'), be(8, 4), be(2, 4), be(28, 4), be(4, 4), be(24, 4), Buffer.from([1, 2, 3, 4]), Buffer.from([0 ^ 1, 1 ^ 2, 0 ^ 3, 0 ^ 4, 9 ^ 1, 9 ^ 2, 9 ^ 3, 9 ^ 4])]);
  const p = { skel: n, frag: n + 2, ncx: n + 4, fdst: n + 7, res: n + 8 };
  return pdb([head({ comp: 2, textLen: text.length, ntext: recs.length, version: 8, title: '縦書きの本', res: p.res, at: { 192: p.fdst, 244: p.ncx, 248: p.frag, 252: p.skel },
    exth: [[100, '作者'], [503, '縦書きの本'], [524, 'ja'], [525, 'vertical-rl'], [527, 'rtl'], [201, 0], ...(o.fixed ? [[122, 'true'], [126, '600x800']] : [])] }), ...recs, ...skel, ...frag, ...ncx, fdst, png(40, 60, [60, 80, 200]), font]);
};
