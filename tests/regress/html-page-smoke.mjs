// 【追加 0.3081】HTML をページの形で見る (formats/text/html-page) の煙試験: その場で作ったフォルダ (REPORT/ の下に Shift_JIS の
// ページ・CSS・画像・別のページ・フレームのページ) を開き、ツリーに出ること・文字コード (meta charset)・CSS と画像 (成果品の中だけ)・
// 消毒 (スクリプト・iframe・フォーム・外の画像・外の url( の CSS・meta refresh)・リンク (ページの中・別のファイル・外)・「文字」でソース・
// フレームのページを確かめる。
//   node tests/regress/html-page-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const enc = s => Buffer.from(s, 'utf8');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANBAEBTt0OSAAAAABJRU5ErkJggg==', 'base64');
// 「報告書」の Shift_JIS
const SJ = Buffer.from([0x95, 0xF1, 0x8D, 0x90, 0x8F, 0x91]);
const index = Buffer.concat([
  enc('<html><head><meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS">' +
    '<meta http-equiv="refresh" content="0;url=https://example.invalid/refresh"><link rel="stylesheet" href="style.css"><title>t</title>' +
    '<script>window.__htmlXss = 1</script></head><body bgcolor="#ffffee"><h1 class="bg">'), SJ,
  enc('</h1><p id="s1">top</p><img id="pic" src="img/a.png" width="20" height="20"><img src="http://example.invalid/x.png">' +
    '<p class="ext">ext</p><font color="#ff0000">red</font><iframe src="other.htm"></iframe><form action="https://example.invalid/f"><input name="q"></form>' +
    '<p onclick="window.__htmlXss = 2">click</p><a id="l-in" href="#s1">in</a> <a id="l-other" href="other.htm#s2">other</a> ' +
    '<a id="l-out" href="https://example.invalid/out">out</a> <a id="l-js" href="javascript:window.__htmlXss=3">js</a> <a id="l-none" href="none.htm">none</a>' +
    '<div style="height:2000px"></div><p id="s-end">end</p></body></html>')
]);
const files = [
  { name: 'REPORT/INDEX.HTM', b64: index.toString('base64') },
  { name: 'REPORT/style.css', b64: enc('h1 { color: rgb(0, 128, 0); } .bg { background: url(img/a.png); } .ext { background-image: url(https://example.invalid/y.png); color: rgb(1, 2, 3); }').toString('base64') },
  { name: 'REPORT/img/a.png', b64: PNG.toString('base64') },
  { name: 'REPORT/other.htm', b64: enc('<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><h2 id="s2">二つ目</h2></body></html>').toString('base64') },
  { name: 'REPORT/FRAME.HTM', b64: enc('<html><frameset cols="30%,*"><frame src="other.htm" name="左"><frame src="INDEX.HTM" title="本文"></frameset></html>').toString('base64') }
];

const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const errors = [];
const check = (label, ok, detail = '') => { console.log((ok ? 'ok ' : 'NG ') + label + (detail ? ' ' + detail : '')); if (!ok) errors.push(label); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'ja-JP' });
  const outside = [];
  await ctx.route(/^https?:/, r => { outside.push(r.request().url()); return r.abort(); });
  const page = await ctx.newPage();
  page.on('pageerror', e => check('ページのエラー', false, e.message));
  page.on('popup', p => { outside.push('popup ' + p.url()); });
  await page.addInitScript(files => {
    window.open = (u) => { window.__opened = String(u); return null; };
    const bytes = b64 => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
    // フォルダの木を作る (道筋の / で分ける)
    const dir = (name, prefix) => ({
      kind: 'directory', name,
      async *values() {
        const seen = new Set();
        for (const f of files) {
          if (!f.name.startsWith(prefix)) continue;
          const rest = f.name.slice(prefix.length), k = rest.indexOf('/');
          if (k < 0) { const file = new File([bytes(f.b64)], rest, { lastModified: 0 }); yield { kind: 'file', name: rest, getFile: async () => file }; }
          else if (!seen.has(rest.slice(0, k))) { seen.add(rest.slice(0, k)); yield dir(rest.slice(0, k), prefix + rest.slice(0, k) + '/'); }
        }
      }
    });
    window.showDirectoryPicker = async () => dir('PC', '');
  }, files);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const open = async n => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(1200); };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  const st = () => page.evaluate(() => {
    const host = document.querySelector('#view-md .html-page-host'), sh = host && host.shadowRoot;
    const q = s => sh && sh.querySelector(s);
    const cur = window.EDelivViewer && document.getElementById('statusbar') ? document.getElementById('statusbar').textContent : '';
    return {
      host: !!host, hostH: host ? Math.round(host.getBoundingClientRect().height) : 0,
      text: sh ? sh.textContent : '',
      h1: q('h1') ? getComputedStyle(q('h1')).color : '',
      h1bg: q('h1') ? getComputedStyle(q('h1')).backgroundImage.slice(0, 9) : '',
      ext: q('.ext') ? getComputedStyle(q('.ext')).backgroundImage + ' ' + getComputedStyle(q('.ext')).color : '',
      body: q('.epub-body') ? getComputedStyle(q('.epub-body')).backgroundColor : '',
      red: q('span[style]') ? getComputedStyle(q('span[style]')).color : '',
      pic: q('#pic') ? (q('#pic').getAttribute('src') || '').slice(0, 5) + ':' + (q('#pic').complete && q('#pic').naturalWidth > 0) : '',
      imgs: sh ? sh.querySelectorAll('img').length : 0,
      missing: sh ? Array.from(sh.querySelectorAll('.epub-missing')).map(e => e.textContent) : [],
      bad: sh ? ['script', 'iframe', 'form', 'input', '[onclick]', 'a[href]', 'meta', 'link', 'style'].filter(s => sh.querySelector(s)) : [],
      links: sh ? Array.from(sh.querySelectorAll('a')).map(a => a.id + '=' + (a.getAttribute('data-epub-href') || a.getAttribute('data-epub-out') || '')) : [],
      pageBtn: document.getElementById('text-mode-table').textContent + ':' + document.getElementById('text-mode-table').getAttribute('aria-pressed') + ':' + !document.getElementById('text-mode').hidden,
      viewText: getComputedStyle(document.getElementById('view-text')).display !== 'none' ? document.getElementById('view-text').textContent.slice(0, 400) : '',
      xss: window.__htmlXss, opened: window.__opened || '', sb: cur,
      scrollTop: q('.epub-scroll') ? Math.round(q('.epub-scroll').scrollTop) : -1
    };
  });
  // ツリーに出る (0.2910 までは隠していた)
  const names = await page.evaluate(() => document.getElementById('sidebar').textContent);
  check('ツリーに .HTM・.htm が出る', /INDEX\.HTM/.test(names) && /other\.htm/.test(names), names.slice(0, 200));
  await open('INDEX.HTM');
  await page.waitForTimeout(800);
  let s = await st();
  await shot('1-page');
  check('ページの形で出る (「ページ」が押された印)', s.host && s.hostH > 300 && s.pageBtn === 'ページ:true:true', s.pageBtn + ' ' + s.hostH);
  check('meta charset の Shift_JIS で読む', s.text.includes('報告書'), s.text.slice(0, 40));
  check('CSS (成果品の中) が効く', s.h1 === 'rgb(0, 128, 0)' && s.h1bg === 'url("blob', s.h1 + ' ' + s.h1bg);
  check('外の url( の宣言は捨てる (ほかの宣言は残る)', s.ext === 'none rgb(1, 2, 3)', s.ext);
  check('画像は成果品の中のものを blob: で', s.pic === 'blob::true', s.pic);
  check('外の画像は読まない', s.missing.length === 1 && s.imgs === 1, JSON.stringify(s.missing) + ' ' + s.imgs);
  check('古い書き方の bgcolor・font', s.body === 'rgb(255, 255, 238)' && s.red === 'rgb(255, 0, 0)', s.body + ' ' + s.red);
  check('スクリプト・iframe・フォーム・meta・onclick は通らない', s.bad.length === 0 && s.xss === undefined, JSON.stringify(s.bad) + ' ' + s.xss);
  check('リンクの行き先を分ける', JSON.stringify(s.links) === JSON.stringify(['l-in=root/REPORT/INDEX.HTM#s1', 'l-other=root/REPORT/other.htm#s2', 'l-out=https://example.invalid/out', 'l-js=', 'l-none=root/REPORT/none.htm#']), JSON.stringify(s.links));
  // ページの中のリンク: 下へ送ってから #s1 へ
  await page.evaluate(() => { const sc = document.querySelector('#view-md .html-page-host').shadowRoot.querySelector('.epub-scroll'); sc.scrollTop = 1500; });
  await page.evaluate(() => document.querySelector('#view-md .html-page-host').shadowRoot.getElementById('l-in').click());
  await page.waitForTimeout(300);
  s = await st();
  check('ページの中のリンクで送る', s.scrollTop < 1500, String(s.scrollTop));
  await page.evaluate(() => document.querySelector('#view-md .html-page-host').shadowRoot.getElementById('l-js').click());
  await page.evaluate(() => document.querySelector('#view-md .html-page-host').shadowRoot.getElementById('l-out').click());
  s = await st();
  check('外のリンクは押したときだけ新しいタブ (javascript: は動かない)', s.opened === 'https://example.invalid/out' && s.xss === undefined, s.opened);
  // 「文字」でソース
  await page.evaluate(() => document.getElementById('text-mode-text').click());
  await page.waitForTimeout(500);
  s = await st();
  await shot('2-source');
  check('「文字」でソースを見る', s.viewText.includes('<script>') && s.viewText.includes('報告書') && !s.host, s.viewText.slice(0, 80));
  await page.evaluate(() => document.getElementById('text-mode-table').click());
  await page.waitForTimeout(800);
  s = await st();
  check('「ページ」に戻す', s.host && s.text.includes('報告書'));
  // 別のファイルへのリンク
  await page.evaluate(() => document.querySelector('#view-md .html-page-host').shadowRoot.getElementById('l-other').click());
  await page.waitForTimeout(1500);
  s = await st();
  check('成果品の中の別のページを開く', s.text.includes('二つ目'), s.text.slice(0, 40));
  // フレームのページ
  await open('FRAME.HTM');
  await page.waitForTimeout(800);
  s = await st();
  await shot('3-frames');
  check('フレームのページはリンクの一覧に', s.text.includes('フレームで分かれています') && s.links.length === 2 && s.links[0].includes('REPORT/other.htm'), JSON.stringify(s.links));
  check('外へは読みに行かない', outside.length === 0, outside.join(' '));
} finally {
  await browser.close();
}
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
