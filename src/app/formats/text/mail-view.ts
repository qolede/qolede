// =================================================================================================
// 【追加 0.2951】メール (.eml) と保存した Web ページ (.mht・.mhtml) の整形表示 (MailView)。読み取りは common/mime。
// TextView の「整形」で出す (「文字」では元の文字のまま)。
//
// ・メール: 件名・差出人・宛先・CC・日付の表、本文 (文字の本文があればそれ。HTML だけなら消毒して出す)、添付ファイルの一覧 (押すと保存)。
// ・Web ページ: いちばん初めの HTML の部分 (Content-Type の start があればそれ) を消毒して出し、画像は同じファイルの中の部分
//   (Content-Location・cid:) を blob: の URL にして見せる。外 (http: など) を指す画像は読まない (CSP もそのまま効く)。
// ・安全: HTML は DOMParser で解析し (スクリプトは動かない)、EPUB と同じ消毒 (safeSanitizeEpub。style 要素は中身ごと捨て、style 属性は
//   url( などの無いものだけ) を通す。入れ物は contain: layout paint で、position: fixed なども入れ物の外に出ない。
//   リンク (http・https・mailto) は新しいタブで開く (アプリの画面を置き換えない)。
// =================================================================================================
import { safeSanitizeEpub } from '../../base/prelude';
import { headerText, ownParts, parseMime, partText } from '../../../common/mime';
import type { MimePart } from '../../../common/mime';
import { bytesText } from '../../../common/size-text';

const HTML_PARTS = /^text\/html$/;

export const MailView = {
  urls: [] as string[],
  dispose() {   // 添付と画像の URL を放す
    for (const u of MailView.urls) URL.revokeObjectURL(u);
    MailView.urls = [];
  },
  url(p: MimePart): string {   // 部分の中身の URL を作る
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(p.type) ? p.type : 'application/octet-stream';
    const u = URL.createObjectURL(new Blob([p.body as BlobPart], { type }));
    MailView.urls.push(u);
    return u;
  },
  /** bytes を読んで整形した要素を作る。notes に知らせを足す */
  render(bytes: Uint8Array, mht: boolean, notes: string[]): HTMLElement {
    MailView.dispose();
    const root = parseMime(bytes);
    const body = document.createElement('div');
    body.className = 'md-body mail-body';
    // 【修正 0.8491】包んだメール (転送など) の中の部分は外のメールの本文・添付・画像に数えない (ownParts)。0.8481 までは木を全部たどったので、
    //   HTML だけのメールに転送したメールを付けると転送したほうの文字の本文を本文に出し、その添付も外の添付として二重に並べた
    const all = Array.from(ownParts(root));
    if (!mht) body.appendChild(MailView.headerTable(root));
    // 本文の部分を選ぶ
    const leaves = all.filter(p => !p.children.length && !p.type.startsWith('multipart/'));
    const isAttach = (p: MimePart) => p.disposition === 'attachment' || (!!p.filename && !/^text\/(plain|html)$/.test(p.type) && p.disposition !== 'inline');   // 添付として出す部分か
    let main: MimePart | null = null;
    if (mht) {
      const start = (root.params.get('start') || '').replace(/^<|>$/g, '');
      main = (start && leaves.find(p => p.contentId === start)) || leaves.find(p => HTML_PARTS.test(p.type)) || leaves.find(p => p.type === 'text/plain') || null;
    } else {
      // 文字の本文があればそれ (添付でないもの)。無ければ HTML
      const cand = leaves.filter(p => !isAttach(p) && !p.filename);
      main = cand.find(p => p.type === 'text/plain') || cand.find(p => HTML_PARTS.test(p.type)) || null;
      if (!main && leaves.length === 1 && root.type.startsWith('text/')) main = leaves[0]!;
    }
    const used = new Set<MimePart>();
    if (main) {
      used.add(main);
      if (HTML_PARTS.test(main.type)) body.appendChild(MailView.htmlBox(main, all, used));
      else {
        const pre = document.createElement('pre');
        pre.className = 'mail-text';
        pre.textContent = partText(main);
        body.appendChild(pre);
      }
    } else notes.push(mht ? 'Web ページの本文 (HTML) が見つかりません' : 'メールの本文が見つかりません');
    // 添付ファイル (本文と、HTML から参照した画像を除く)
    const att = leaves.filter(p => !used.has(p) && p !== main && (isAttach(p) || (!mht && p.type !== 'text/plain' && !HTML_PARTS.test(p.type))));
    // 包んだメール (message/rfc822) も添付として出す
    for (const p of all) if (p.type === 'message/rfc822' && !att.includes(p)) att.push(p);
    if (att.length && !mht) body.appendChild(MailView.attachList(att));
    if (mht && att.length) notes.push('ページの中で使われていない部分が ' + att.length.toLocaleString('ja-JP') + ' 個あります');
    return body;
  },
  headerTable(root: MimePart): HTMLElement {   // 差出人・件名などの表を作る
    const t = document.createElement('table');
    t.className = 'mail-head';
    const rows: [string, string][] = [['件名', 'subject'], ['差出人', 'from'], ['宛先', 'to'], ['CC', 'cc'], ['日付', 'date']];
    for (const [label, k] of rows) {
      let v = headerText(root, k);
      if (!v) continue;
      if (k === 'date') { const d = new Date(v); if (!Number.isNaN(d.getTime())) v = d.toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' }) + ' (' + v + ')'; }
      const tr = t.insertRow();
      const th = document.createElement('th'); th.textContent = label; tr.appendChild(th);
      const td = tr.insertCell(); td.textContent = v;
    }
    return t;
  },
  // HTML のメールの本文を出す (同じファイルの中の画像は Content-Location と cid: で引き、外は読まない)
  htmlBox(main: MimePart, all: MimePart[], used: Set<MimePart>): HTMLElement {
    const box = document.createElement('div');
    box.className = 'mail-html';
    const doc = new DOMParser().parseFromString(partText(main), 'text/html');
    // 同じファイルの中の部分を、Content-Location (ページの場所からの相対も解く) と cid: で引く
    const base = main.location;
    const abs = (u: string) => { try { return new URL(u, base || undefined).href; } catch { return u; } };   // 相対の URL を絶対にする
    const byLoc = new Map<string, MimePart>();
    const byCid = new Map<string, MimePart>();
    for (const p of all) {
      if (p.children.length) continue;
      if (p.location) { byLoc.set(p.location, p); byLoc.set(abs(p.location), p); }
      if (p.contentId) byCid.set(p.contentId, p);
    }
    const parts: MimePart[] = [];
    const find = (src: string): MimePart | null => {   // cid: や Content-Location で指した部分を探す
      const s = src.trim();
      if (/^cid:/i.test(s)) { let id = s.slice(4); try { id = decodeURIComponent(id); } catch { /* そのまま */ } return byCid.get(id) || null; }
      return byLoc.get(s) || byLoc.get(abs(s)) || null;
    };
    // 消毒の前に、中の部分を指す画像を「qd-part-番号」(相対の参照。消毒を通る) に書き換え、ほかの画像の参照は外す
    for (const im of Array.from(doc.querySelectorAll('img'))) {
      const p = find(im.getAttribute('src') || '');
      im.removeAttribute('srcset');
      if (p && p.type.startsWith('image/')) { parts.push(p); im.setAttribute('src', 'qd-part-' + (parts.length - 1)); }
      else { im.removeAttribute('src'); im.setAttribute('alt', '[画像: ' + (im.getAttribute('alt') || '外の画像') + ']'); }
    }
    // 本文は inert な文書 (表示されない文書。画像は読まれず、スクリプトも動かない) に写して消毒し、それから画面の文書に写す (EPUB と同じ)
    const bodyEl = doc.body || doc.documentElement;
    const inert = document.implementation.createHTMLDocument('');
    const work = inert.createElement('div');
    for (const c of Array.from(bodyEl.childNodes)) work.appendChild(inert.importNode(c, true));
    safeSanitizeEpub(work);
    const inner = document.importNode(work, true) as HTMLDivElement;
    for (const im of Array.from(inner.querySelectorAll('img'))) {
      const m = /^qd-part-(\d+)$/.exec(im.getAttribute('src') || '');
      im.removeAttribute('src');
      const p = m ? parts[+m[1]!] : undefined;
      if (p) { used.add(p); im.setAttribute('src', MailView.url(p)); }
    }
    for (const a of Array.from(inner.querySelectorAll('a[href]'))) {
      const href = (a.getAttribute('href') || '').trim();
      if (/^(https?:|mailto:)/i.test(href)) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); a.setAttribute('title', href); }
      else if (!href.startsWith('#')) a.removeAttribute('href');
    }
    box.appendChild(inner);
    return box;
  },
  // 添付ファイルの一覧 (名前・大きさ・保存のボタン) を作る
  attachList(att: MimePart[]): HTMLElement {
    const sec = document.createElement('div');
    sec.className = 'mail-att';
    const h = document.createElement('h3');
    h.textContent = '添付ファイル (' + att.length.toLocaleString('ja-JP') + ')';
    sec.appendChild(h);
    const ul = document.createElement('ul');
    att.forEach((p, i) => {
      const li = document.createElement('li');
      const name = p.filename || (p.type === 'message/rfc822' ? (headerText(p.children[0] || p, 'subject') || 'メール') + '.eml' : '添付' + (i + 1));
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mail-save';
      b.textContent = '保存';
      b.title = '「' + name + '」をパソコンに保存します';
      b.addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = MailView.url(p);
        a.download = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
        a.click();
      });
      li.append(b, ' ' + name + ' (' + p.type + '・' + bytesText(p.body.length) + ')');
      ul.appendChild(li);
    });
    sec.appendChild(ul);
    return sec;
  },
};
