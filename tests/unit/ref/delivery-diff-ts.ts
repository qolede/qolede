// 【追加 0.10713】0.10712 までの src/common/delivery-diff.ts を凍結した (違いの文を rust/kernels/src/office_diff.rs に移した前の版)。import の位置だけ直した。直さない。
// =================================================================================================
// 【追加 0.993】2 つの納品の比べ合わせ (参考の電子納品ビューアを読んで取り入れるとよいものの補足 11)。
// 完了の後に訂正が出て納め直したときなどに、訂正前と訂正後の成果品を並べ、増えた・無くなった・中身の変わったファイルと、
// 管理ファイルの項目の違いを出す。ここは画面に触らない (並べ方と、管理ファイルの項目の違いの計算だけ)。DOMParser だけを使う。
// =================================================================================================
import { specRoots } from '../../../src/common/delivery/spec-check';
import { bareXml } from '../../../src/common/text/xml-prolog';
import { xmlParserError } from '../../../src/common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)

interface DiffSide<T> { path: string; key: string; item: T; }
// 【追加 0.994】outA・outB: 基準のフォルダの外にあって比べなかったファイルの数 (0.994 のレビュー R3。0.993 は黙って比べず、
//   メディアごとに根のある成果品 (DISK1/INDEX_C.XML・DISK2/INDEX_C.XML) では 2 枚目からが比べられないまま「違いなし」に見えた)
export interface DiffPairs<T> { onlyA: DiffSide<T>[]; onlyB: DiffSide<T>[]; both: [DiffSide<T>, DiffSide<T>][]; baseA: string; baseB: string; outA: number; outB: number; }

/** 比べるときの基準のフォルダ (末尾 /)。INDEX_C.XML などのある成果品の根があればそこ (いちばん浅いもの)、無ければ全部に共通の先頭のフォルダ */
export function diffBase(paths: string[]): string {
  const roots = specRoots(paths).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b, 'ja'));
  if (roots.length) return roots[0];
  if (!paths.length) return '';
  const first = paths[0].split('/');
  let n = first.length - 1;
  for (const p of paths) {
    const s = p.split('/');
    let k = 0;
    while (k < n && k < s.length - 1 && s[k] === first[k]) k++;
    n = k;
  }
  return n ? first.slice(0, n).join('/') + '/' : '';
}
/** 基準のフォルダから下の道筋で、大文字・小文字を区別せずに組にする。基準の外のファイルは比べない */
export function pairFiles<T>(a: { path: string; item: T }[], b: { path: string; item: T }[]): DiffPairs<T> {
  const baseA = diffBase(a.map(x => x.path)), baseB = diffBase(b.map(x => x.path));
  const side = (list: { path: string; item: T }[], base: string) => {
    const m = new Map<string, DiffSide<T>>();
    let out = 0;
    for (const x of list) if (x.path.startsWith(base)) { const key = x.path.slice(base.length).toUpperCase(); if (!m.has(key)) m.set(key, { path: x.path, key, item: x.item }); } else out++;
    return { m, out };
  };
  const sa = side(a, baseA), sb = side(b, baseB), ma = sa.m, mb = sb.m;
  const coll = new Intl.Collator('ja', { numeric: true });
  const out: DiffPairs<T> = { onlyA: [], onlyB: [], both: [], baseA, baseB, outA: sa.out, outB: sb.out };
  for (const [k, x] of ma) { const y = mb.get(k); if (y) out.both.push([x, y]); else out.onlyA.push(x); }
  for (const [k, y] of mb) if (!ma.has(k)) out.onlyB.push(y);
  // 鍵 (パス) の日本語の順
  const by = (p: DiffSide<T>, q: DiffSide<T>) => coll.compare(p.key, q.key);
  out.onlyA.sort(by); out.onlyB.sort(by); out.both.sort((p, q) => by(p[0], q[0]));
  return out;
}
// 【削除 0.1012】isManagementXml の中継の export (使う側は common/spec-check から読む。0.1012 のレビュー R2)

// ---- 管理ファイルの項目の違い --------------------------------------------------------------------
/** 葉の要素を「親の名前[何番目]/…/名前」の道筋と値に (同じ名前の兄弟は 1 から数える)。読めなければ null。
 *  allIdx が真なら、兄弟が 1 つだけの要素にも [1] を付ける (xmlDiff が 2 つの文書の道筋をそろえるのに使う) */
export function xmlLeaves(text: string, allIdx = false): Map<string, string> | null {
  const clean = bareXml(text, true);   // 【変更 0.1911】common/xml-prolog (RF1)
  const doc = new DOMParser().parseFromString(clean, 'text/xml');
  if (xmlParserError(doc) || !doc.documentElement) return null;
  const out = new Map<string, string>();
  // 【変更 0.5831】子は兄弟でたどり、同じ名前の数 (total) は [何番目] をいつも付けない (allIdx でない) ときだけ数える。名前ごとの番号は、
  //   子が 1 つなら Map を作らない。0.5821 までは要素ごとに子を配列に写して Map を 2 つ作ったので、写真 3,000 枚の PHOTO.XML 2 つの比べで 0.27 秒かかった。道筋は同じ
  const walk = (el: Element, path: string) => {
    const first = el.firstElementChild;
    if (!first) { out.set(path, (el.textContent || '').trim()); return; }
    if (!first.nextElementSibling) {   // 子が 1 つ
      const n = first.localName || first.nodeName;
      walk(first, path + '/' + n + (allIdx ? '[1]' : ''));
      return;
    }
    let total: Map<string, number> | null = null;
    if (!allIdx) {
      total = new Map<string, number>();
      for (let c: Element | null = first; c; c = c.nextElementSibling) { const n = c.localName || c.nodeName; total.set(n, (total.get(n) || 0) + 1); }
    }
    const seen = new Map<string, number>();
    for (let c: Element | null = first; c; c = c.nextElementSibling) {
      const n = c.localName || c.nodeName;
      const i = (seen.get(n) || 0) + 1;
      seen.set(n, i);
      walk(c, path + '/' + n + (allIdx || (total!.get(n) || 0) > 1 ? '[' + i + ']' : ''));
    }
  };
  walk(doc.documentElement, doc.documentElement.localName || doc.documentElement.nodeName);
  return out;
}
export interface XmlDiffLine { path: string; a: string | null; b: string | null; }
/** 2 つの管理ファイルの項目の違い (a: 今の値、b: 相手の値、無ければ null)。max 件まで。読めなければ null */
export function xmlDiff(textA: string, textB: string, max = 50): { lines: XmlDiffLine[]; more: number } | null {
  // 【修正 0.5571】道筋はどちらの文書でも [何番目] を付けてそろえ、見せるときにどちらにも 2 つ目の無い要素の [1] を外す。0.5561 までは
  // 文書ごとに「兄弟が 2 つ以上なら [何番目]」としたので、片方で 1 つ・相手で 2 つの要素 (図面情報を 1 枚足した訂正など) は、
  // 1 つ目の中身が同じでも道筋が違い、全部の項目が「無い」と「足された」の両方に並んだ
  const a = xmlLeaves(textA, true), b = xmlLeaves(textB, true);
  if (!a || !b) return null;
  const multi = new Set<string>();
  for (const m of [a, b]) for (const k of m.keys()) for (let r = /\[(\d+)\]/g, x; (x = r.exec(k));) if (x[1] !== '1') multi.add(k.slice(0, x.index));
  const show = (k: string) => k.replaceAll('[1]', (all, at: number) => multi.has(k.slice(0, at)) ? all : '');
  const lines: XmlDiffLine[] = [];
  let more = 0;
  const push = (l: XmlDiffLine) => { if (lines.length < max) lines.push({ ...l, path: show(l.path) }); else more++; };
  for (const [k, v] of a) { const w = b.get(k); if (w === undefined) push({ path: k, a: v, b: null }); else if (w !== v) push({ path: k, a: v, b: w }); }
  for (const [k, w] of b) if (!a.has(k)) push({ path: k, a: null, b: w });
  return { lines, more };
}
/** 道筋を読みやすく (先頭のルート要素を落とす) */
export function shortPath(p: string): string { return p.replace(/^[^/]+\//, ''); }
