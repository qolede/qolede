// =================================================================================================
// 【追加 0.12391】青空文庫の書式のテキスト (.txt) を本の形で見る。
//
// ルビ《》・注記［＃…］・外字※［＃…］を読んで章ごとの HTML にするのは rust/kernels の aozora.rs (注記の一覧は青空文庫の公開の
// 「注記一覧」)。ここは、青空文庫の書式かどうかの見分け・文字コード・見た目の CSS・同じフォルダーの挿絵の結び付けをする。
// ふつうのテキストを本にしてしまわないように、書式の印がそろったものだけを本にする (「文字のまま」でいつでも元の字を見られる)。
// =================================================================================================
import { AOZORA_HEAD_BYTES, AOZORA_IMAGE_PARTS, AOZORA_TEXT_BYTES } from '../../../common/limits';
import { UserError } from '../../../common/errors';
import { takeJson, takeResult, withKernels } from '../../../common/wasm/kernels';
import { mbText } from '../../../common/size-text';
import { detectTextEncoding, textDecoder } from '../../../common/text/encoding';
import { MemBook } from './mem-book';

interface Out { title: string; creators: string[]; sections: string[]; toc: { label: string; sec: number; id: string; depth: number }[]; images: string[] }   // aozora.rs の返す形

/* 青空文庫の書式の文章か。ルビだけのもの (小説の投稿サイトの原稿など) は、漢字に付いたルビが 3 つ以上あるとき */
export function looksAozora(t: string): boolean {
  if (!/[《［]/.test(t)) return false;
  if (/【テキスト中に現れる記号について】/.test(t)) return true;
  const ruby = (t.match(/[一-龠々〆ヶ｜][^\s《》]{0,20}?《[ぁ-ゖァ-ヺー]{1,24}》/g) || []).length;
  const note = /［＃(?:改ページ|改丁|ここから|[０-９]+字下げ|地付き|地から|「[^」]*」(?:は|に)|[^］]*(?:見出し|傍点|挿絵|入る))/.test(t);
  if (/^底本[：:]/m.test(t)) return ruby > 0 || note || /青空文庫/.test(t);
  return ruby >= 3 || (note && ruby > 0);
}
/* ファイルの頭 (と、奥付のある終わり) を見て決める */
export async function isAozoraFile(file: Blob): Promise<boolean> {
  if (!file.size || file.size > AOZORA_TEXT_BYTES) return false;
  const u8 = new Uint8Array(await file.slice(0, AOZORA_HEAD_BYTES).arrayBuffer());
  if (u8.includes(0)) return false;
  const enc = detectTextEncoding(u8).enc;
  if (!/^(shift_jis|utf-8|euc-jp)/i.test(enc)) return false;
  const tail = file.size > AOZORA_HEAD_BYTES ? new Uint8Array(await file.slice(Math.max(AOZORA_HEAD_BYTES, file.size - 4096)).arrayBuffer()) : new Uint8Array(0);
  const dec = textDecoder(enc);
  return looksAozora((dec.decode(u8) + '\n' + dec.decode(tail)).replaceAll('\r\n', '\n'));
}

/* 注記の見た目。vertical は縦書きか */
const css = (vertical: boolean) => `
html { writing-mode: ${vertical ? 'vertical-rl' : 'horizontal-tb'}; line-height: 1.9; }
p { margin: 0; text-indent: inherit; }
rt { font-size: 0.5em; }
.az-title { margin-block-end: 3em; }
.az-t0 { font-size: 1.7em; font-weight: bold; }
.az-t1 { font-size: 1.15em; }
.az-t2 { text-align: end; margin-inline-end: 2em; }
.az-h1, .az-h2, .az-h3 { font-weight: bold; }
.az-h1 { font-size: 1.5em; }
.az-h2 { font-size: 1.25em; }
.az-h3 { font-size: 1.1em; }
.az-bottom { text-align: end; }
.az-gap { block-size: 3em; }
.az-bold { font-weight: bold; }
.az-ital { font-style: italic; }
.az-box { border: 1px solid currentColor; padding: 0.3em; }
span.az-box { padding: 0 0.15em; }
.az-tcy { text-combine-upright: all; }
.az-yoko { writing-mode: horizontal-tb; display: inline-block; text-indent: 0; }
.az-caption { font-size: 0.85em; }
.az-warichu { font-size: 0.7em; }
.az-em { font-style: normal; text-emphasis: filled sesame; }
.az-osesame { text-emphasis: open sesame; }
.az-dot { text-emphasis: filled dot; }
.az-odot { text-emphasis: open dot; }
.az-tri { text-emphasis: filled triangle; }
.az-otri { text-emphasis: open triangle; }
.az-circle { text-emphasis: open double-circle; }
.az-fisheye { text-emphasis: filled double-circle; }
.az-batsu { text-emphasis: "×"; }
.az-em.az-left { text-emphasis-position: under left; }
.az-line { text-decoration: underline; text-underline-position: right; text-underline-offset: 0.1em; }
.az-line.az-left { text-underline-position: left; }
.az-double { text-decoration-style: double; }
.az-dotted { text-decoration-style: dotted; }
.az-dashed { text-decoration-style: dashed; }
.az-wavy { text-decoration-style: wavy; }
.az-kaeri, .az-side { font-size: 0.5em; }
.az-note { font-size: 0.7em; color: #777; }
.az-gaiji { cursor: help; }
.az-colophon { font-size: 0.85em; color: #444; }
`;

export class AozoraBook extends MemBook {   // 青空文庫の 1 作品
  constructor(file: Blob) { super(file, '青空文庫の書式のテキスト'); this.pkg.meta.language = 'ja'; }
  override plainText = true;   // 「縦書き・横書き」「文字のまま」のボタンを出す
  parse(src: string): Document { return new DOMParser().parseFromString(src, 'text/html'); }   // 部品が作った HTML を読む
  override setVertical(v: boolean) { this.pkg.rtl = v; this.put('book.css', 'text/css', css(v)); }   // 縦書き・横書きを替える
}

/* 本にする。near は同じフォルダーのファイルを名前で引く (挿絵。無ければ null) */
export async function openAozora(file: Blob, near?: (name: string) => Blob | null, vertical = true): Promise<AozoraBook> {
  if (file.size > AOZORA_TEXT_BYTES) throw new UserError('大きすぎるため本の形では表示しません (' + mbText(AOZORA_TEXT_BYTES) + ' まで)。');
  const u8 = new Uint8Array(await file.arrayBuffer());
  const text = textDecoder(detectTextEncoding(u8).enc).decode(u8);
  const o = withKernels((k, put) => { const p = put(new TextEncoder().encode(text)); k.aozora_book(p.ptr, p.len); return takeJson<Out>(k); });
  const b = new AozoraBook(file);
  b.pkg.meta.title = o.title;
  b.pkg.meta.creators = o.creators;
  b.setVertical(vertical);
  o.sections.forEach((h, i) => {
    b.put('sec' + (i + 1) + '.html', 'text/html', '<html lang="ja"><head><link rel="stylesheet" href="book.css"></head><body>' + h + '</body></html>');
    b.page('sec' + (i + 1) + '.html');
  });
  for (const t of o.toc) b.tocAdd({ label: t.label, path: 'sec' + (t.sec + 1) + '.html', frag: t.id, depth: t.depth });
  const lost: string[] = [];
  for (const n of o.images.slice(0, AOZORA_IMAGE_PARTS)) {
    const f = near?.(n);
    const type = /\.png$/i.test(n) ? 'image/png' : /\.jpe?g$/i.test(n) ? 'image/jpeg' : /\.gif$/i.test(n) ? 'image/gif' : '';
    if (f && type) b.put(n, type, async () => new Uint8Array(await f.arrayBuffer()));
    else lost.push(n);
  }
  if (lost.length) b.notes.push('同じフォルダーに挿絵のファイルが見つかりません: ' + lost.slice(0, 5).join('、') + (lost.length > 5 ? ' ほか ' + (lost.length - 5) + ' 個' : ''));
  return b;
}

/* 外字の説明 (「第3水準1-84-14」「U+6677」など) を字にする。分からなければ空 */
export function gaijiChar(note: string): string {
  return withKernels((k, put) => { const p = put(new TextEncoder().encode(note)); k.aozora_gaiji(p.ptr, p.len); return new TextDecoder().decode(takeResult(k)); });
}
