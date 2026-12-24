// 【追加 0.9031】EPUB の XML の読みを、部品 (rust/kernels の epub.rs) と Chrome の DOMParser (0.9030 までの道) で比べる。
//   node tests/regress/epub-wasm-compare.mjs [乱数の数 (既定 20000)] [--seed=数] [--bench]
//   見本: 試験の本 (tests/fixtures/epub-make.mjs) の XML を種に、壊し方 (記号・参照・CDATA・名前空間・制御文字など) を乱数で混ぜたもの。
//   部品が読んだものは、DOMParser でも壊れておらず、木・textContent・本文で探す文字が 1 つも違わないこと。読まないもの (前の道に任せる) は数えるだけ。
//   本: 試験の本を前の読み取り (tests/unit/ref/epub-read-ts.ts) と今の読み取りで開き、目録・目次・本文の文字・表紙が同じこと。
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';
import { chromium } from 'playwright-core';
import zlib from 'node:zlib';
import * as make from '../fixtures/epub-make.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const N = Number(process.argv.find(a => /^\d+$/.test(a)) || 20000);
const bench = process.argv.includes('--bench');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epub-cmp-'));
const bundle = await rolldown({ input: path.join(root, 'tests/regress/epub-wasm-compare-entry.ts'), platform: 'browser', logLevel: 'silent' });
const { output } = await bundle.generate({ format: 'iife' });
const code = output[0].code;
const kb64 = fs.readFileSync(path.join(root, 'src/vendor/kernels/kernels.wasm.b64.txt'), 'utf8').replace(/\s+/g, '');

// 見本の本から XML を取り出して種にする (見本の ZIP はデータ記述子を使わないので、頭から順に読む)
const books = Object.entries(make).filter(([k, f]) => typeof f === 'function' && !['png', 'buildZip'].includes(k) && f.length === 0).map(([k, f]) => [k, f()]);
const seeds = [];
const unzip = (buf) => {
  const out = [];
  for (let o = 0; o + 30 < buf.length;) {
    if (buf.readUInt32LE(o) !== 0x04034b50) break;
    const m = buf.readUInt16LE(o + 8), cs = buf.readUInt32LE(o + 18), nl = buf.readUInt16LE(o + 26), xl = buf.readUInt16LE(o + 28);
    const name = buf.subarray(o + 30, o + 30 + nl).toString('utf8');
    let data = buf.subarray(o + 30 + nl + xl, o + 30 + nl + xl + cs);
    if (m === 8) data = zlib.inflateRawSync(data);
    out.push([name, data]);
    o += 30 + nl + xl + cs;
  }
  return out;
};
for (const [, b] of books) for (const [name, data] of unzip(Buffer.from(b))) if (/\.(xml|opf|ncx|xhtml|html|svg)$/i.test(name)) seeds.push(data.toString('utf8'));
seeds.push(
  '<a/>', '<a></a>', '<?xml version="1.0"?><a>x</a>', '<?xml version="1.1"?><a/>', '<?xml version="1.0" encoding="Shift_JIS"?><a/>',
  '<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><body><p>a&nbsp;b</p></body></html>',
  '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd"><html xmlns="http://www.w3.org/1999/xhtml"><body><p>&#x3042;&#12354;&amp;&lt;</p></body></html>',
  '<!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>', '<a><![CDATA[<b>&amp;]]></a>', '<a>]]></a>', '<a b="1" b="2"/>', '<a xmlns:p="u" xmlns:q="u" p:x="1" q:x="2"/>',
  '<p:a xmlns:p="u"/>', '<p:a/>', '<a p:b="1"/>', '<a xml:lang="ja" xmlns="u"><b xmlns="">t</b></a>', '<a xmlns:p=""/>', '<a>&#0;</a>', '<a>&#xD800;</a>',
  '<a>\u0001</a>', '<a>\uFFFE</a>', '\uFEFF<a/>', '<a>t\r\nu\rv</a>', '<a b="x\ty\nz&#10;w\r\nq"/>', '<a><!-- c -- d --></a>', '<a><!-- c - --></a>', '<a><?pi x?></a>',
  '<?xml version="1.0"?><!-- top --><?pi?><a/><!-- end -->', '<a/><b/>', '<a/>x', ' <a/> ', '<a>', '</a>', '<a b=1/>', '<a b="<"/>', '<a b="&"/>', '<1a/>', '<a.b-c_d/>',
  '<日本/>', '<a 日="1"/>', '<a:b:c xmlns:a="u"/>', '<xmlns:a/>', '<a xmlns:xml="http://www.w3.org/XML/1998/namespace"/>', '<a><b></a></b>',
  '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><p>親<ruby>試験<rt>しけん</rt><rp>(</rp></ruby></p><br/><div>d<li>l</li></div><script>s</script><style>y</style><body>inner<p>q</p></body>after</body><p>out</p></html>',
  '<html><head/><p>no body</p></html>', '<x:body xmlns:x="u"><x:p>a</x:p><rt>r</rt></x:body>',
  '<a>&#x10FFFF;&#1114112;</a>', '<a>&#65534;</a>', '<a>&Amp;</a>', '<a>&#x;</a>', '<a>&#-1;</a>', '<a b=\'"\'/>', '<a\n\tb = "1"\n/>', '<a b="1"c="2"/>', '<a/ >',
  '<a></a >', '<a></ a>', '<?xml  version="1.0"?><a/>', ' <?xml version="1.0"?><a/>', '<?XML version="1.0"?><a/>', '<a><?xml x?></a>', '<!DOCTYPE a><!DOCTYPE a><a/>',
  '<!DOCTYPE a SYSTEM "x>y"><a/>', '<a>\u0085\u2028</a>', '<a>é𠮷</a>'
);

const TOKENS = ['<', '>', '&', '&amp;', '&lt;', '&#x41;', '&#65;', '&nbsp;', '&copy;', ']]>', '<![CDATA[x<y]]>', '<!--c-->', '<!-- - -->', '<?pi x?>', ' xmlns:a="u"', ' xmlns=""',
  'a:', ':b', '"', "'", '\r', '\r\n', '\n', '\t', '\u0001', '\u000B', '\uFFFE', '\uFFFD', '=', ' ', '/', '</p>', '<p>', '<br/>', '<rt>r</rt>', '<body>', '</body>', 'é', '日本',
  '\u3000', '\u00A0', '<!DOCTYPE x>', '<?xml version="1.0"?>', 'epub:type="toc"', ' x="1"', '&#xFFFF;', '&#9;', '\\', '<script>', '</script>', '\uFEFF', '<a:b>', '</a:b>'];
let seed = Number((process.argv.find(a => a.startsWith('--seed=')) || '--seed=12345').slice(7));
const rnd = (n) => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) % n; };   // mulberry32
const mutate = (s) => {
  const k = 1 + rnd(4);
  for (let i = 0; i < k; i++) {
    const p = rnd(s.length + 1), op = rnd(4);
    if (op === 0) s = s.slice(0, p) + TOKENS[rnd(TOKENS.length)] + s.slice(p);
    else if (op === 1) s = s.slice(0, p) + s.slice(p + 1 + rnd(8));
    else if (op === 2) { const q = rnd(s.length + 1); s = s.slice(0, p) + s.slice(Math.min(p, q), Math.max(p, q)) + s.slice(p); }
    else { const t = s.slice(p, p + 1 + rnd(12)); s = s.slice(0, p) + s.slice(p + t.length).replace(/^/, t.split('').reverse().join('')); }
  }
  return s;
};

const browser = await chromium.launch({ ...(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER } : { channel: 'msedge' }), headless: true, args: ['--enable-features=WebAssemblyUnlimitedSyncCompilation'] });   // 【修正】計算の部品が 8 MB を超え、この指定が無いと画面の側で同期に起こせない
let ng = 0;
try {
  const page = await browser.newPage();
  page.on('pageerror', e => { console.log('NG ページのエラー ' + e.message); ng++; });
  await page.setContent('<!DOCTYPE html><meta charset="utf-8"><title>epub</title>');
  await page.addScriptTag({ content: code });
  await page.evaluate(b => window.provide(b), kb64);
  const cases = seeds.slice();
  for (let i = 0; i < N; i++) cases.push(mutate(seeds[rnd(seeds.length)]).toWellFormed());   // 【修正】対になっていないサロゲートはファイルを読んだ文字には現れない
  const counts = { ok: 0, bail: 0 };
  for (let i = 0; i < cases.length; i += 500) {
    const res = await page.evaluate(list => list.map(s => window.cmpOne(s)), cases.slice(i, i + 500));
    res.forEach((r, j) => {
      if (r === 'ok' || r === 'bail') counts[r]++;
      else if (ng++ < 10) console.log('NG ' + JSON.stringify(cases[i + j]).slice(0, 300) + '\n  ' + r);
    });
  }
  console.log(`XML ${cases.length} 個: 部品で読んだ ${counts.ok}・前の道に任せた ${counts.bail}・違い ${ng}`);
  for (const [name, b] of books) {
    const r = await page.evaluate(b64 => window.cmpBook(b64), Buffer.from(b).toString('base64'));
    console.log((r === 'ok' ? 'ok ' : 'NG ') + '本 ' + name + (r === 'ok' ? '' : '\n' + r));
    if (r !== 'ok') ng++;
  }
  if (bench) {
    // 大きな目録 (部品 5000 個) と、大きな章 (ルビ入りの文 約 2 MB)
    const items = Array.from({ length: 5000 }, (_, i) => `<item id="i${i}" href="text/p${i}.xhtml" media-type="application/xhtml+xml" properties="svg"/>`).join('\n');
    const opf = `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>t</dc:title></metadata><manifest>${items}</manifest><spine>${Array.from({ length: 5000 }, (_, i) => `<itemref idref="i${i}"/>`).join('')}</spine></package>`;
    const para = '<p>これは<ruby>試験<rt>しけん</rt></ruby>のための文で、<span class="em">縦書き</span>の本文を長く続けます。&amp; 記号も入れます。</p>\n';
    const ch = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title></head><body>${para.repeat(12000)}</body></html>`;
    const small = seeds[0];
    for (const [label, src, n] of [['目録 5000 部品 ' + (opf.length >> 10) + ' KB', opf, 20], ['章 ' + (ch.length >> 10) + ' KB', ch, 10], ['小さな container.xml', small, 2000]]) {
      const r = await page.evaluate(([s, n]) => window.bench(s, n), [src, n]);
      console.log(`速さ ${label}: 木 DOMParser ${r.domTree.toFixed(3)} ms / 部品 ${r.kernelTree.toFixed(3)} ms (${(r.kernelTree / r.domTree).toFixed(2)} 倍)、本文の文字 DOM ${r.domText.toFixed(3)} ms / 部品 ${r.kernelText.toFixed(3)} ms (${(r.kernelText / r.domText).toFixed(2)} 倍)`);
    }
  }
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (ng) { console.log('NG ' + ng + ' 件'); process.exit(1); }
console.log('すべて ok');
