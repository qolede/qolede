// メール (.eml)・保存した Web ページ (.mht) と、表示できない形式の案内の煙試験 (0.2951)。
//   node tests/regress/mail-smoke.mjs <Qolede0NNN.html か dist/index.html> [画面を撮るフォルダ]
//   Edge が無いときは QD_BROWSER に Chrome などの実行ファイルを入れる
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const html = process.argv[2], shots = process.argv[3];
if (shots) fs.mkdirSync(shots, { recursive: true });
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==';
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const mixed = ['From: =?UTF-8?B?' + b64('工事 太郎') + '?= <a@example.invalid>', 'To: b@example.invalid', 'Subject: =?ISO-2022-JP?B?GyRCJDMkcyRLJEEkTxsoQg==?=',
  'Date: Mon, 1 Dec 2025 10:00:00 +0900', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="X"', '',
  '--X', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64('打合せの本文です。\n2 行目。'),
  '--X', 'Content-Type: application/pdf', "Content-Disposition: attachment; filename*=UTF-8''%E5%9B%B3%E9%9D%A2.pdf", 'Content-Transfer-Encoding: base64', '', 'JVBERi0xLjQK', '--X--', ''].join('\r\n');
const htmlOnly = ['Subject: html', 'Content-Type: text/html; charset=UTF-8', '',
  '<style>body{background:red}</style><p id="p1">HTML の本文</p><script>window.__mailXss=1</script><img src="https://example.invalid/x.png" onerror="window.__mailXss=2">',
  '<div id="trap" style="position:fixed;left:0;top:0;width:3000px;height:3000px;background:#0f0">trap</div><a id="lk" href="https://example.invalid/">外</a><iframe src="https://example.invalid/"></iframe>'].join('\n');
const mht = ['MIME-Version: 1.0', 'Content-Type: multipart/related; boundary="B"; type="text/html"', '',
  '--B', 'Content-Type: text/html; charset="utf-8"', 'Content-Location: http://x.invalid/a/index.html', '', '<h1>保存したページ</h1><img id="im" src="img/p.png" width="40">',
  '--B', 'Content-Type: image/png', 'Content-Location: http://x.invalid/a/img/p.png', 'Content-Transfer-Encoding: base64', '', PNG, '--B--', ''].join('\r\n');
const files = [
  { name: 'a-mixed.eml', b64: Buffer.from(mixed).toString('base64') },
  { name: 'b-html.eml', b64: Buffer.from(htmlOnly).toString('base64') },
  { name: 'c-page.mht', b64: Buffer.from(mht).toString('base64') },
  { name: 'd-outlook.msg', b64: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 1, 2, 3, 0xff, 0xfe]).toString('base64') },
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
  await page.addInitScript(files => {
    window.showDirectoryPicker = async () => {
      const list = files.map(f => { const s = atob(f.b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new File([u], f.name, { lastModified: 0 }); });
      return { kind: 'directory', name: 'PC', async *values() { for (const f of list) yield { kind: 'file', name: f.name, getFile: async () => f }; } };
    };
  }, files);
  await page.goto(pathToFileURL(path.resolve(html)).href, { waitUntil: 'load' });
  await page.locator('#folder-btn').first().click({ timeout: 3000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('start-screen')).display === 'none', null, { timeout: 30000 });
  const open = async n => { await page.evaluate(n => window.EDelivViewer.jumpToFileName(n), n); await page.waitForTimeout(1200); };
  const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
  const st = () => page.evaluate(() => {
    const md = document.getElementById('view-md');
    const vis = getComputedStyle(md).display !== 'none';
    const trap = md.querySelector('#trap'), mr = md.getBoundingClientRect();
    const tr = trap ? trap.getBoundingClientRect() : null;
    return {
      vis, head: Array.from(md.querySelectorAll('.mail-head tr')).map(r => r.textContent),
      text: (md.querySelector('pre.mail-text') || {}).textContent || '',
      att: Array.from(md.querySelectorAll('.mail-att li')).map(l => l.textContent),
      html: (md.querySelector('.mail-html') || {}).textContent || '',
      bad: ['script', 'iframe', 'style', '[onerror]'].filter(q => md.querySelector(q)),
      imgs: Array.from(md.querySelectorAll('.mail-html img')).map(i => (i.getAttribute('src') || '').slice(0, 5) + ':' + (i.complete && i.naturalWidth > 0)),
      link: md.querySelector('#lk') ? md.querySelector('#lk').getAttribute('target') : null,
      trapIn: tr ? tr.top >= mr.top - 1 && tr.left >= mr.left - 1 && document.elementFromPoint(mr.left - 5 > 0 ? mr.left - 5 : 2, 5) !== trap : null,
      xss: window.__mailXss || 0,
      msg: getComputedStyle(document.getElementById('view-unsupported')).display !== 'none' ? document.getElementById('unsupported-main').textContent : '',
    };
  });
  await open('a-mixed.eml'); let s = await st(); await shot('a-mixed');
  check('メール: 整形で出る', s.vis);
  check('メール: 見出し (ISO-2022-JP の件名・UTF-8 の差出人・日付)', s.head.some(t => t.includes('こんにちは')) && s.head.some(t => t.includes('工事 太郎')) && s.head.some(t => t.startsWith('日付')), JSON.stringify(s.head));
  check('メール: 文字の本文', s.text.includes('打合せの本文です。') && s.text.includes('2 行目。'), JSON.stringify(s.text));
  check('メール: 添付ファイル (RFC 2231 の名前)', s.att.length === 1 && s.att[0].includes('図面.pdf'), JSON.stringify(s.att));
  await open('b-html.eml'); s = await st(); await shot('b-html');
  check('HTML だけのメール: 本文', s.html.includes('HTML の本文'), JSON.stringify(s.html.slice(0, 80)));
  check('HTML だけのメール: 消毒 (script・iframe・style・onerror)', s.bad.length === 0 && s.xss === 0, JSON.stringify(s.bad) + ' xss ' + s.xss);
  check('HTML だけのメール: リンクは新しいタブ', s.link === '_blank', String(s.link));
  check('HTML だけのメール: fixed の箱が入れ物の外に出ない', s.trapIn === true, String(s.trapIn));
  await open('c-page.mht'); s = await st(); await shot('c-page');
  check('Web ページ: 本文', s.html.includes('保存したページ'));
  check('Web ページ: 中の画像を blob: で出す', s.imgs.length === 1 && s.imgs[0] === 'blob::true', JSON.stringify(s.imgs));
  await open('d-outlook.msg'); s = await st(); await shot('d-outlook');
  check('Outlook のメール (.msg): 形式の名前と開けるソフト', /Outlook/.test(s.msg), JSON.stringify(s.msg));
  check('外への読み込みが無い', outside.length === 0, JSON.stringify(outside));
} finally { await browser.close(); }
console.log(errors.length ? 'NG ' + errors.length + ' 件' : 'すべて ok');
process.exit(errors.length ? 1 : 0);
