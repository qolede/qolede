// 【追加 0.11072】0.11071 までの TypeScript の控え (src/app/delivery/file-kinds.ts の extractFolderItems・folderShallowLeaves と、
// src/app/shell/tree-sort.ts の detectXmlProfile)。rust/kernels の scan_meta.rs の scan_items・profile_of と突き合わせる
// (tests/unit/wasm-kernels-scan.test.ts)。書き換えたのは import と XML_PROFILES の写しだけ
import { xmlParserError } from '../../../../src/common/xml-error';
import type { RecordItem } from '../../../../src/app/delivery/file-kinds';
import { namesDeliveredFile } from '../../../../src/app/delivery/file-kinds';
import type { XmlProfile } from '../../../../src/app/shell/tree-sort';
import { xmlProfileAt } from '../../../../src/app/shell/tree-sort';
// 【変更 0.449】フォルダの管理ファイル (INDEX_ 以外の XML) の、記録の外の項目もデータとして取り出してから HTML にする
// 【変更 0.1042】deep (INDEX_C・INDEX_D など成果品全体の管理ファイル) のときは深さで切らず、ルートの子の段 (基礎情報・工事件名等…) より下の
//   まとまり (工種-工法型式・水系-路線情報 › 測点情報 など) の名前を group に入れる。同じ名前のまとまりが並ぶときは (1)・(2) と番号を付ける。
//   0.1041 までは 3 段目より深い葉を捨てたので、全体情報に測点情報・距離標情報が出ず、工種-工法型式を並べると工種・工法型式が
//   どの組のものか分からなかった (使う人の目で通しで使った確認_1011 の #3)。フォルダの管理ファイル (PHOTO.XML など) は今までどおり 2 段まで
// 【変更 0.2141】フォルダの管理ファイル (deep でない) は、ファイル 1 つ分の記録 (写真情報・図面情報・打合せ簿情報など、2 段までの葉に
//   納めたファイルの名前 (namesDeliveredFile) があるルートの子) の葉を入れない (folderShallowLeaves)。0.2140 までは名前に REC・FILE を含む
//   記録しか見分けず、PHOTO フォルダの情報に写真 1 枚ごとの シリアル番号・写真ファイル名・工種… が全部並んだ (写真 3,000 枚で 3 万行。
//   3 万枚では 39 万行で、PHOTO フォルダを選ぶと属性の欄が固まり、ツリーの行の説明にも同じ HTML を持った)。44 回目のレビュー
export function extractFolderItems(xmlDoc: Document, deep = false): RecordItem[] {
  let root = xmlDoc.documentElement;
  const leaves = !deep ? folderShallowLeaves(root) : Array.from(root.querySelectorAll('*')).filter((el: any) => {
    if (el.firstElementChild) return false;   // 【変更 0.2141】children を作らない
    let p = el.parentNode;
    let depth = 0;
    while (p && p !== root) {
      depth++;
      if (p.nodeName.toUpperCase().includes('REC') || p.nodeName.toUpperCase() === 'FILE') return false;
      p = p.parentNode;
    }
    if (depth > 2 && !deep) return false;
    return true;
  });
  // 【変更 0.3851】まとまりの名前を要素ごとに覚える (0.3841 までは葉ごとに親の子を全部並べ直したので、同じ名前のまとまりが n 個並ぶと n² 回)
  const names = new Map<Element, string>();
  const blockName = (el: Element) => {
    let got = names.get(el);
    if (got === undefined) {
      const par = el.parentElement;
      const same = par ? Array.from(par.children).filter(c => c.nodeName === el.nodeName) : [el];
      same.forEach((c, i) => names.set(c, same.length > 1 ? c.nodeName + ' (' + (i + 1) + ')' : c.nodeName));
      got = names.get(el)!;
    }
    return got;
  };
  const out: RecordItem[] = [];
  for (let leaf of leaves) {
    let val = (leaf.textContent || '').trim().replaceAll(' ', ' ');
    if (!val) continue;
    const it: RecordItem = { tag: leaf.nodeName, value: val, isRef: false };
    if (deep) {
      const chain: string[] = [];
      for (let p = leaf.parentElement; p?.parentElement && p.parentElement !== root; p = p.parentElement) chain.unshift(blockName(p));
      if (chain.length) it.group = chain.join(' › ');
    }
    out.push(it);
  }
  return out;
}
/** 【追加 0.2141】フォルダの管理ファイルの、記録の外で深さ 2 までの葉 (根との間の要素が 2 つまで。名前に REC を含む要素・FILE の下は見ない)。
 *  ルートの子ごとに見て、その中の葉に納めたファイルの名前があれば、ファイルの記録として全部を除く。順は文書の順 */
export function folderShallowLeaves(root: Element): Element[] {
  const out: Element[] = [];
  for (let top: Element | null = root.firstElementChild; top; top = top.nextElementSibling) {
    const block: Element[] = [];
    let record = false;
    const visit = (el: Element, depth: number) => {   // depth: 根と el の間の要素の数
      if (!el.firstElementChild) {
        block.push(el);
        if (!record && /ファイル名$/.test(el.nodeName) && namesDeliveredFile(el.nodeName, (el.textContent || '').trim())) record = true;
        return;
      }
      const n = el.nodeName.toUpperCase();
      if (n.includes('REC') || n === 'FILE' || depth >= 2) return;
      for (let c: Element | null = el.firstElementChild; c; c = c.nextElementSibling) visit(c, depth + 1);
    };
    visit(top, 0);
    if (!record) for (const el of block) out.push(el);
  }
  return out;
}

export function detectXmlProfileRef(doc: Document | null | undefined): number {
  const p = detectXmlProfile(doc);
  for (let i = 0; i < 6; i++) if (xmlProfileAt(i) === p) return i;
  return -1;
}
/** 管理 XML の種類を見分ける。対応表に無いもの (INDEX_C.XML など) は null */
export function detectXmlProfile(doc: Document | null | undefined): XmlProfile | null {
  const root = doc && doc.documentElement;
  if (!root) return null;
  if (xmlParserError(doc!)) return null;   // 読めなかった XML
  const name = root.nodeName.toLowerCase();
  // DOCTYPE があれば DTD の名前も合うこと (無い XML もあるので、無いときはルート要素だけで決める)
  const dt = doc!.doctype;
  const sys = dt?.systemId ? String(dt.systemId).split(/[\\/]/).pop() || '' : '';
  const p = PROFILES.find(x => x.root === name) || (sys ? PROFILES.find(x => x.byDtd && x.dtd.test(sys)) : undefined);   // 【変更 0.992】
  if (!p) return null;
  if (sys && !p.dtd.test(sys)) return null;
  return p;
}

const PROFILES = Array.from({ length: 6 }, (_, i) => xmlProfileAt(i)) as XmlProfile[];
