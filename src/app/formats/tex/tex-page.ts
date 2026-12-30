// =================================================================================================
// 【追加 0.12371】LaTeX の文書 (.tex) と MathML のファイル (.mml) を、HTML のページにする。出すのは HTML と同じ所 (formats/text/html-page) で、
// 消毒・画像の読み方・リンクの扱いもそのまま使う。
//
// ・LaTeX: 変換は rust/tex。\\input で読むファイルは、部品が欲しがるものを成果品の中から渡して、増えなくなるまでやり直す。
//   TeX の組版ではないので、改行・改ページ・図の位置は紙と違う (DVI・PDF がその役)。
// ・MathML: 名前空間の付いた書き方 (m:math など) を、HTML が読む書き方に直す。描くのはブラウザー (MathML Core)。
// =================================================================================================
import { escapeHtml } from '../../base/prelude';
import { TEX_INPUT_BYTES, TEX_INPUT_FILES } from '../../../common/limits';
import { detectTextEncoding } from '../../../common/text/encoding';
import { ignored } from '../../../common/ignore';
import { latexToHtml } from './tex-wasm';
import { findTexFile, RASTER_EXTS, relativeUrl } from './tex-files';

/* LaTeX の文書として「ページ」で見る拡張子・MathML の拡張子 */
export const TEX_EXTS = ['tex', 'ltx', 'latex'];
export const MATHML_EXTS = ['mml', 'mathml'];

// 文書らしい見た目 (幅を決めた 1 段。数式は OS の数式の書体)
const CSS = `
body { max-width: 46em; margin: 1.5em auto; padding: 0 1.2em; line-height: 1.7; font-family: "Latin Modern Roman", "Times New Roman", "Yu Mincho", "Hiragino Mincho ProN", "BIZ UDMincho", serif; }
p { margin: 0.5em 0; }
h1, h2, h3, h4, h5 { font-family: "Yu Gothic", "Hiragino Sans", "BIZ UDGothic", Arial, sans-serif; line-height: 1.4; margin: 1.3em 0 0.5em; }
h1 { font-size: 1.7em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; } h4, h5 { font-size: 1em; }
.tx-num { margin-inline-end: 1em; }
.tx-title { text-align: center; margin: 1.5em 0; } .tx-title h1 { margin: 0 0 0.6em; }
.tx-c { text-align: center; } .tx-l { text-align: left; } .tx-r { text-align: right; }
.tx-b { font-weight: bold; } .tx-i { font-style: italic; } .tx-tt { font-family: monospace; } .tx-sf, .tx-gt { font-family: "Yu Gothic", "Hiragino Sans", "BIZ UDGothic", Arial, sans-serif; } .tx-sc { font-variant-caps: small-caps; }
.tx-ul { text-decoration: underline; } .tx-st { text-decoration: line-through; } .tx-sup { vertical-align: super; font-size: 0.75em; } .tx-sub { vertical-align: sub; font-size: 0.75em; }
.tx-zm4 { font-size: 0.5em; } .tx-zm3 { font-size: 0.7em; } .tx-zm2 { font-size: 0.8em; } .tx-zm1 { font-size: 0.9em; } .tx-z1 { font-size: 1.2em; } .tx-z2 { font-size: 1.44em; } .tx-z3 { font-size: 1.73em; } .tx-z4 { font-size: 2.07em; }
.tx-math { margin: 0.7em 0; overflow-x: auto; overflow-y: hidden; }
math { font-family: "Latin Modern Math", "STIX Two Math", "Cambria Math", math; }
.tx-src { background: #f4f4f4; font-family: monospace; white-space: pre-wrap; }
.tx-list { list-style: none; padding-inline-start: 1em; margin: 0.4em 0; } .tx-list > li { display: flex; gap: 0.6em; margin: 0.2em 0; } .tx-list > li > div { flex: 1; min-width: 0; } .tx-mark { flex: none; min-width: 1.2em; text-align: right; } .tx-list p { margin: 0.1em 0; }
dt { font-weight: bold; } dd { margin-inline-start: 2em; }
.tx-float { margin: 1.2em 0; text-align: center; } .tx-float p { text-align: center; } .tx-cap { margin: 0.4em 0; text-align: center; font-size: 0.95em; }
.tx-tabs { overflow-x: auto; margin: 0.6em 0; } .tx-tab { border-collapse: collapse; } .tx-c > .tx-tab, .tx-float .tx-tab { margin-inline: auto; } .tx-r > .tx-tab { margin-inline-start: auto; }
.tx-tab td { padding: 0.1em 0.6em; vertical-align: top; } .tx-bl { border-left: 1px solid; } .tx-br { border-right: 1px solid; } .tx-bt { border-top: 1px solid; } .tx-bb { border-bottom: 1px solid; }
pre { background: #f6f6f6; padding: 0.6em 0.8em; overflow-x: auto; line-height: 1.4; font-size: 0.9em; } code { font-size: 0.95em; }
.tx-img { max-width: 100%; height: auto; } .tx-nofig { display: inline-block; padding: 1em 2em; border: 1px dashed #999; color: #666; }
.tx-notes { border-top: 1px solid #999; margin-top: 2em; padding-top: 0.5em; font-size: 0.85em; }
.tx-thm { margin: 0.8em 0; } .tx-abs { margin: 1em 2em; font-size: 0.95em; } .tx-frame { border: 1px solid #999; padding: 0.3em 1em; margin: 0.8em 0; }
.tx-box { border: 1px solid; padding: 0.1em 0.3em; } .tx-ib { display: inline-block; vertical-align: middle; } .tx-p { display: block; } .tx-mini { display: inline-block; vertical-align: top; max-width: 98%; }
.tx-toc { margin: 1em 0; } .tx-t3 { padding-inline-start: 1.5em; } .tx-t4 { padding-inline-start: 3em; } .tx-t0, .tx-t1 { font-weight: bold; } .tx-margin { font-size: 0.85em; color: #555; }
.mml-page { margin: 1em 0; font-size: 1.3em; overflow-x: auto; overflow-y: hidden; }
`;
// 表示に使う HTML の文書 1 枚を組む
const page = (title: string, body: string) => '<!DOCTYPE html><html lang="ja"><head><title>' + escapeHtml(title) + '</title><style>' + CSS + '</style></head><body>' + body + '</body></html>';
const list = (a: string[], n: number) => a.slice(0, n).join('、') + (a.length > n ? ' ほか ' + (a.length - n) + ' 件' : '');   // 先頭の n 件と残りの数

async function textOf(file: File): Promise<string> {   // 読み込むファイルを文字にする
  const u8 = new Uint8Array(await file.arrayBuffer());
  const { enc } = detectTextEncoding(u8);
  try { return new TextDecoder(enc).decode(u8); } catch (e) { ignored('知らない文字コードは UTF-8 で', e); return new TextDecoder().decode(u8); }
}
/* LaTeX の文書 text (成果品の中の道筋は id) をページの HTML にする。notes は知らせ */
export async function latexPage(text: string, id: string, stale: () => boolean): Promise<{ html: string; notes: string[] } | null> {
  const files = new Map<string, string>(), tried = new Set<string>();
  let bytes = 0, r = await latexToHtml(text, files);
  for (;;) {
    let more = false;
    for (const n of r.info.need || []) {
      if (tried.has(n)) continue;
      tried.add(n);
      const name = n === '\u0001bbl' ? id.slice(id.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '') + '.bbl' : n;   // 参考文献の一覧 (文書と同じ名前の .bbl)
      const f = findTexFile(id, name, [(/\.([^./]+)$/.exec(name) || ['', 'tex'])[1].toLowerCase()]);
      if (!f || files.size >= TEX_INPUT_FILES || (bytes += f.file.size) > TEX_INPUT_BYTES) continue;
      files.set(n, await textOf(f.file));
      more = true;
    }
    if (stale()) return null;
    if (!more) break;
    r = await latexToHtml(text, files);
    if (stale()) return null;
  }
  // 図: 成果品の中の画像に結ぶ。PDF・EPS などは枠と名前にする
  const lost: string[] = [], names = r.info.image || [];
  const html = r.html.replace(/<img src="tex-image:(\d+)"([^>]*)>/g, (_m, k: string, rest: string) => {
    const name = names[Number(k)] || '', f = findTexFile(id, name, RASTER_EXTS);
    if (f) return '<img src="' + escapeHtml(relativeUrl(id, f.id)) + '"' + rest + '>';
    lost.push(name);
    return '<span class="tx-nofig">図: ' + escapeHtml(name) + '</span>';
  });
  const flags = Number(r.info.flags?.[0] || 0), notes: string[] = [];
  if (flags & 4) notes.push('長いため途中までを表示しています');
  const missing = (r.info.need || []).filter(n => n !== '\u0001bbl' && !files.has(n));
  if (missing.length) notes.push('読み込むファイルが見つかりません: ' + list(missing, 3));
  if (lost.length) notes.push('表示できない図があります (PDF・EPS か、見つからないもの): ' + list(lost, 3));
  if (flags & 1) notes.push('TikZ などで描いた図は表示できません');
  if (flags & 2) notes.push('読めない数式は元の書き方のまま出しています');
  return { html: page(r.info.title?.[0] || '', html), notes };
}

const NS_MATH = 'http://www.w3.org/1998/Math/MathML';
// 1 つの要素を、名前空間の印の無い書き方にする。注釈 (TeX の元の式など) は出さない
function mathHtml(e: Element): string {
  const tag = e.localName;
  if (!/^[a-z][a-z0-9-]*$/i.test(tag) || tag === 'annotation' || tag === 'annotation-xml') return '';
  if (tag === 'mo' && e.textContent!.trim() === '-') return '<mo>−</mo>';   // ハイフンで書いた引き算の記号は、幅のある − に
  let s = '<' + tag;
  for (const a of Array.from(e.attributes)) if (!a.name.includes(':') && a.name !== 'xmlns') s += ' ' + a.name + '="' + escapeHtml(a.value) + '"';
  s += '>';
  for (const c of Array.from(e.childNodes)) s += c.nodeType === 1 ? mathHtml(c as Element) : c.nodeType === 3 || c.nodeType === 4 ? escapeHtml(c.nodeValue || '') : '';
  return s + '</' + tag + '>';
}
/* MathML のファイルの中身 text をページの HTML にする */
export function mathmlPage(text: string): { html: string; notes: string[] } {
  const src = text.replace(/^\uFEFF/, '').replace(/<!DOCTYPE[^>[]*(\[[^\]]*\])?[^>]*>/i, '');   // 外の DTD は読まない
  let d = new DOMParser().parseFromString(src, 'application/xml');
  const bad = !!d.getElementsByTagName('parsererror').length;
  if (bad) d = new DOMParser().parseFromString(src, 'text/html');   // &alpha; のような名前の文字があると XML では読めない。HTML として読む
  const all = Array.from(d.getElementsByTagName('*')).filter(e => e.localName === 'math' && (bad || !e.namespaceURI || e.namespaceURI === NS_MATH));
  const notes: string[] = [];
  if (!all.length) notes.push('MathML の数式 (math 要素) が見つかりません');
  if (all.some(e => e.querySelector('apply, ci, cn') && !e.querySelector('mi, mn, mo'))) notes.push('意味だけを書いた MathML (Content MathML) は、数式の形にできません。中の文字だけを出しています');
  const body = all.map(e => { e.setAttribute('display', 'block'); return '<div class="mml-page">' + mathHtml(e) + '</div>'; }).join('');
  return { html: page('', body), notes };
}
