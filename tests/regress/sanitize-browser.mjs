// 【追加 0.542】本物のブラウザ (Edge) と本物の DOMPurify で、Markdown の消毒と #view-doc の種類の固定を確かめる。
//   node tests/regress/sanitize-browser.mjs <HTML>
// 試験用の DOM (happy-dom) では DOMPurify が正しく動かないので、ここで見る。最後に「エラーなし」と出す。
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
// 【変更 0.10001】Markdown の整形は rust/md (comrak) に替え、window.QdMarkdownIt は無くなった。消毒に渡す HTML は、同じ HTML を出す
// markdown-it (devDependencies に残した比べる用の版) で Node 側で作って渡す (tests/unit/wasm-md-10001.test.ts が同じ HTML になることを確かめている)
import MarkdownIt from 'markdown-it';
import cjkFriendly from 'markdown-it-cjk-friendly';
import taskLists from 'markdown-it-task-lists';
import footnote from 'markdown-it-footnote';

const html = process.argv[2];
if (!html) { console.error('使い方: node tests/regress/sanitize-browser.mjs <HTML>'); process.exit(1); }
const browser = await chromium.launch(process.env.QD_BROWSER ? { executablePath: process.env.QD_BROWSER, headless: true } : { channel: 'msedge', headless: true });
const ctx = await browser.newContext();
await ctx.route(/^https?:/, r => r.abort());
const page = await ctx.newPage();
await page.goto(pathToFileURL(path.resolve(html)).href);
await page.waitForFunction(() => window.EDelivViewer && window.EDelivViewer.sanitizeMarkdown);
const rich = ['# 見出し', '', '[外](https://example.jp/a) [メール](mailto:a@example.jp) <https://example.jp/b>', '',
  '- [x] 済み', '- [ ] まだ', '', '本文[^1]', '', '[^1]: 脚注', '',
  '| 左 | 中 | 右 |', '|:---|:--:|--:|', '| a | b | c |', '', '3. 三', '4. 四', '',
  '```js', 'const a = 1;', '```', '', '> 引用 **太** *斜* ~~消~~ `符`', '', '---'].join('\n');
const richHtml = new MarkdownIt({ html: false, linkify: true }).use(cjkFriendly).use(taskLists).use(footnote).render(rich);

const res = await page.evaluate(async (richHtml) => {
  const out = {};
  const S = window.EDelivViewer.HtmlSanitizer;
  out.engine = S.engine();
  const dom = (h) => { const d = document.createElement('div'); d.innerHTML = h; return d; };
  const before = dom(richHtml.replaceAll('<a href="http', '<a target="_blank" rel="noopener noreferrer" href="http'));
  const after = dom(S.sanitizeMarkdown(before.innerHTML));
  out.same = after.innerHTML === before.innerHTML;
  if (!out.same) { out.before = before.innerHTML; out.after = after.innerHTML; }
  out.parts = {
    link: !!after.querySelector('a[href="https://example.jp/a"][target="_blank"]'), mail: !!after.querySelector('a[href^="mailto:"]'),
    check: after.querySelectorAll('input[type="checkbox"]').length, foot: !!after.querySelector('section.footnotes a[href^="#"]'),
    align: !!after.querySelector('th[style*="text-align"]'), start: !!after.querySelector('ol[start="3"]'),
  };
  const evil = dom(S.sanitizeMarkdown('<a href="javascript:alert(1)">x</a><img src=x onerror=a><script>a()<\/script><svg onload=a></svg><iframe src="https://e.jp"></iframe>' +
    '<input type="text" onfocus=a><form action=x></form><p style="background:url(https://e.jp/x)" onclick=a>y</p><a href="//evil.example/x">z</a>' +
    '<table><tr><td style="text-align:left;color:red">w</td></tr></table>'));
  out.evil = {
    tags: evil.querySelectorAll('img,script,svg,iframe,form,input').length, on: evil.querySelectorAll('[onclick],[onerror],[onload],[onfocus]').length,
    style: evil.querySelectorAll('[style]').length, hrefs: Array.from(evil.querySelectorAll('a')).map(a => a.getAttribute('href')),
  };
  // 属性パネル用の一覧は広がっていない
  const panel = dom(window.EDelivViewer.sanitize('<a href="https://e.jp/">x</a><input type="checkbox"><section>y</section><p style="text-align:left">z</p>'));
  out.panel = { href: panel.querySelector('a') && panel.querySelector('a').getAttribute('href'), extra: panel.querySelectorAll('input,section,[style]').length };
  // 中身が HTML の Blob を iframe に入れて、スクリプトが動くかを見る (0.542 の pdfBlob と同じ作り方)
  const probe = async (mk) => {
    window.__ran = false;
    window.addEventListener('message', function on(e) { if (e.data === 'ran') { window.__ran = true; window.removeEventListener('message', on); } });
    const f = document.createElement('iframe');
    document.body.appendChild(f);
    const url = URL.createObjectURL(mk());
    f.src = url;
    await new Promise(r => setTimeout(r, 1500));
    f.remove(); URL.revokeObjectURL(url);
    return window.__ran;
  };
  const body = ['<!doctype html><script>parent.postMessage("ran","*")<\/script>'];
  out.ranHtml = await probe(() => new Blob(body, { type: 'text/html' }));   // 試験の仕掛けが効いている印 (動く)
  out.ranEmpty = await probe(() => new Blob(body));                          // 参考 (種類が空のとき)
  out.ranPdf = await probe(() => new File(body, 'a.pdf', { type: '' }).slice(0, body[0].length, 'application/pdf'));
  return out;
}, richHtml);
await browser.close();
console.log(JSON.stringify({ ...res, before: undefined, after: undefined }, null, 1));
const bad = [];
if (!/^DOMPurify/.test(res.engine)) bad.push('DOMPurify を使っていない: ' + res.engine);
if (!res.same) { bad.push('Markdown の表示が変わる'); console.log(res.before + '\n----\n' + res.after); }
const p = res.parts;
if (!(p.link && p.mail && p.check === 2 && p.foot && p.align && p.start)) bad.push('Markdown の部品が消えた');
if (res.evil.tags || res.evil.on || res.evil.style || res.evil.hrefs.some(Boolean)) bad.push('悪意のある値が残った');
if (res.panel.href !== null || res.panel.extra) bad.push('属性パネル用の許可が広がった');
if (!res.ranHtml) bad.push('試験の仕掛けが動いていない');
if (res.ranPdf) bad.push('種類を固定した Blob でスクリプトが動いた');
if (bad.length) { console.log('NG: ' + bad.join('、')); process.exit(1); }
console.log('エラーなし');
