// 【追加 0.11281】0.11241 までの TypeScript の控え (src/app/delivery/file-kinds.ts の findRecordNode・recordLeaves・extractGroupPath・extractRecordItems・
// extractAttributesHtml・extractRecordFields。DOM の記録をたどって項目・分類を取り出す所)。rust/kernels の scan_meta.rs の scan_record と突き合わせる
// (tests/unit/wasm-kernels-scan.test.ts)。管理ファイルの読みは Rust に移し、src からは呼ばなくなったので、ここに移した。書き換えたのは import だけ
import { GROUP_SPECS, groupSpecForFolder, recordFieldsOf, recordItemsHtml, type GroupSpec, type RecordItem } from '../../../../src/app/delivery/file-kinds';
// -------------------------------------------------------------------------------------------------
export function findRecordNode(startNode: Node, folderName: string): ParentNode | null {
  let p = startNode.parentNode;
  let fileNode = null;
  for (let i = 0; i < 6; i++) {
    if (!p || p.nodeType !== 1) break;
    let nName = p.nodeName.toUpperCase();
    if (nName.includes("REC")) return p;
    if (nName.includes("FILE") || nName.includes("ファイル")) fileNode = p;
    const targetNames = [
      "ALIGNMENT_GEOMETRY", "BIMCIM", "BORING", "BRG", "B_CHECK", "B_DEVICE",
      "B_EXAM", "B_INST", "B_MANUAL", "B_SPC", "CHIKEI", "DATA", "DOC", "DOCUMENT",
      "DRA", "DRAWING", "FACILITY", "GEOLOGICAL", "ICON", "IMAGE", "INSPECT",
      "KASEN", "KITEN", "K_BOOK", "LANDSCAPING", "LOG", "MAINT", "MATERIAL",
      "MEET", "MODEL", "NNICT", "ORG", "OTHRS", "OTHRSOYO", "PHOTO", "PIC", "PLAN",
      "PROCESS", "REPORT", "REQUIREMENT", "REGISTER", "ROSEN", "SALVAGE",
      "SCHEDULE", "SGTN", "SIT", "STRUCTURAL_MODEL", "SUIJUN", "SURVEY", "TEST",
      "TS", "YOUCHI", "WORK"
    ];
    if (targetNames.includes(nName) || nName === folderName.toUpperCase()) {
      if (fileNode?.parentNode) return fileNode.parentNode;
      return p;
    }
    p = p.parentNode;
  }
  // 【変更 0.953】「…ファイル情報」が管理ファイルのいちばん外の要素のすぐ下にあるとき (REPORT.XML の 報告書ファイル情報) は、それ自身が
  // 1 件の記録。0.952 まではその親 (文書の全体) を返したので、報告書が 2 件以上あると、どのファイルにも全部の報告書の項目が付き、
  // ツリーの表題も別の報告書のものになった (0.952 のレビュー D-01)
  if (fileNode?.parentNode && fileNode.parentNode === (fileNode.ownerDocument && fileNode.ownerDocument.documentElement)) return fileNode as ParentNode;
  return fileNode ? fileNode.parentNode : startNode.parentNode;
}
// 【性能改善 0.104】レコード配下の葉ノード列は、属性HTML・表題・分類パス・
// 管理項目一覧の 4〜5 か所で同じものを作り直していた。1 レコードにつき
// querySelectorAll を 5 回走らせることになり、写真 1 万枚規模では
// 読み込み時間に効く。レコードノードごとに 1 回だけ作って使い回す。
// WeakMap なので XML を捨てたときの解放を妨げない。
const recordLeafCache = new WeakMap<ParentNode, Element[]>();
export function recordLeaves(node: ParentNode | null): Element[] {
  if (!node) return [];
  let v = recordLeafCache.get(node);
  if (v === undefined) {
    v = Array.from(node.querySelectorAll('*')).filter(el => !el.firstElementChild);   // 【変更 0.2141】children を作らない
    recordLeafCache.set(node, v);
  }
  return v;
}
// タグ名の大文字化も、同じ葉に対して階層数×タグ候補数だけ繰り返していた。
// 葉の配列ごとに 1 回だけ作る (recordLeaves は同じ配列を返すのでヒットする)。
const upperNameCache = new WeakMap<Element[], string[]>();
function leafUpperNames(leaves: Element[]) {
  let u = upperNameCache.get(leaves);
  if (u === undefined) {
    u = leaves.map(l => l.nodeName.toUpperCase());
    upperNameCache.set(leaves, u);
  }
  return u;
}

// レコードから 1 階層分の値を取り出す (完全一致 → 部分一致)
function pickLevelValue(leaves: Element[], tags: string[]) {
  const names = leafUpperNames(leaves);
  for (const t of tags) {
    const up = t.toUpperCase();
    for (let i = 0; i < leaves.length; i++) {
      if (names[i] === up) {
        const v = leaves[i].textContent.trim().replaceAll(' ', ' ');
        if (v) return v;
      }
    }
  }
  // 部分一致は誤ヒットしやすいので、タグ名が短いものを優先する
  let best = null;
  for (const t of tags) {
    const up = t.toUpperCase();
    for (let i = 0; i < leaves.length; i++) {
      const nn = names[i];
      if (nn !== up && nn.includes(up)) {
        const v = leaves[i].textContent.trim().replaceAll(' ', ' ');
        if (v && (!best || nn.length < best.len)) best = { val: v, len: nn.length };
      }
    }
  }
  return best ? best.val : '';
}

// レコード 1 件から分類パスを作る。空の階層は詰める。
export function extractGroupPath(recordNode: ParentNode | null, folderName: string) {
  if (!recordNode) return null;
  let hit = groupSpecForFolder(folderName);
  const leaves = recordLeaves(recordNode);
  const run = (key: string, spec: GroupSpec) => {
    const vals = spec.levels.map(lv => pickLevelValue(leaves, lv.tags));
    return vals.some(v => v) ? { key: key, values: vals } : null;
  };
  if (hit) {
    const r = run(hit.key, hit.spec);
    if (r) return r;
  }
  // フォルダ名で決まらない場合 (要領外の構成) は全定義を試す
  for (const key in GROUP_SPECS) {
    if (hit && key === hit.key) continue;
    const r = run(key, GROUP_SPECS[key]);
    if (r) return r;
  }
  return null;
}

// 1 件分の要素の葉を、出てくる順に取り出す。空の値は飛ばす。同じ名前の項目もそのまま並べる
export function extractRecordItems(recordNode: ParentNode | null, actualFileName: string): RecordItem[] {
  const out: RecordItem[] = [];
  for (const leaf of recordLeaves(recordNode)) {
    const val = (leaf.textContent || '').trim().replaceAll(' ', ' ');
    if (!val) continue;
    const upperNodeName = leaf.nodeName.toUpperCase();
    const pName = leaf.parentNode ? leaf.parentNode.nodeName.toUpperCase() : "";
    let isRef = false;
    // 【変更 0.953】別のファイルを指す値とするのは、拡張子で終わる値だけ。日本語名・タイトルの項目は、ファイルの名前ではないので除く。
    // 0.952 までは「.」を含むだけで参考図とみなし、「No.5 付近 位置図」のような題や「位置図.JPG」と書いた日本語名を
    // 「成果品に含まれていない参考図」と知らせた (0.952 のレビュー D-02)
    if (/\.[A-Za-z0-9]{1,5}$/.test(val) && val.toLowerCase() !== actualFileName.toLowerCase() && !/日本語名|タイトル|JPN|TITLE/.test(upperNodeName)) {
      if (upperNodeName.includes('REF') || upperNodeName.includes('参考') || pName.includes('REF') || pName.includes('参考')) {
        isRef = true;
      }
    }
    out.push({ tag: leaf.nodeName, value: val, isRef });
  }
  return out;
}
export function extractAttributesHtml(recordNode: ParentNode | null, actualFileName: string) {
  if (!recordNode) return "";
  return recordItemsHtml(actualFileName, extractRecordItems(recordNode, actualFileName));
}
// -------------------------------------------------------------------------------------------------
// 【v0.98】管理項目一覧表のために、レコードを [タグ名, 値] の配列で取り出す (【変更 0.449】recordFieldsOf で作る)
export function extractRecordFields(recordNode: ParentNode | null) {
  if (!recordNode) return null;
  return recordFieldsOf(extractRecordItems(recordNode, ''));
}
