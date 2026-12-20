// 【追加 0.11151】0.11091 までの TypeScript の控え (src/app/delivery/file-kinds.ts の ownLeaves・extractSmartLabel)。
// rust/kernels の scan_meta.rs の scan_smart と突き合わせる (tests/unit/wasm-kernels-scan.test.ts)。書き換えたのは import だけ
import { namesDeliveredFile } from '../../../../src/app/delivery/file-kinds';
import { recordLeaves } from './records';
// -------------------------------------------------------------------------------------------------
// 【追加 0.557】1 つの記録に同じ形の塊がいくつもあるとき (打合せ簿のオリジナルファイル情報など)、ほかのファイルの塊の葉を除く。
// 0.552 までは記録の葉を前から見ていたので、2 つ目以降のファイルにも 1 つ目の日本語名と内容が付いていた
function ownLeaves(recordNode: ParentNode, actualFileName: string) {
  const leaves = recordLeaves(recordNode);
  const self = leaves.find(l => (l.textContent || '').trim() === actualFileName);
  const own = self ? self.parentNode as Element | null : null;
  if (!own || own === recordNode || !own.parentNode) return leaves;
  const others = Array.from(own.parentNode.children).filter(c => c !== own && c.nodeName === own.nodeName);
  return others.length ? leaves.filter(l => !others.some(o => o.contains(l))) : leaves;
}
// 管理ファイルの記録から、ツリーに出す名前 (表題・図面名など日本語の名前) を選ぶ
export function extractSmartLabel(recordNode: ParentNode | null, actualFileName: string) {
  if (!recordNode) return null;
  let leaves = ownLeaves(recordNode, actualFileName);
  // 【追加 0.953】記録の中の、ほかのファイルを名指しする塊 (報告書の中の 報告書オリジナルファイル情報 など) の葉は、このファイルの表題に
  // 使わない。自分の塊に日本語名があれば、それを先に使う (0.952 のレビュー D-01)
  const selfLeaf = leaves.find(l => (l.textContent || '').trim() === actualFileName);
  const ownBlock = selfLeaf ? selfLeaf.parentNode as Element | null : null;
  const foreign = new Set<Node>();
  for (const l of leaves) {
    const v = (l.textContent || '').trim(), par = l.parentNode;
    if (par && par !== recordNode && par !== ownBlock && v !== actualFileName && namesDeliveredFile(l.nodeName, v) && !(selfLeaf && par.contains(selfLeaf))) foreign.add(par);
  }
  if (foreign.size) leaves = leaves.filter(l => { for (const f of foreign) if (f.contains(l)) return false; return true; });
  const typeTags = ["CLASS", "TYPE", "種類", "区分", "工種"];
  const titleTags = ["TITLE", "名称", "タイトル", "DRAWING", "図面", "SUBJECT", "被写体", "件名", "品名", "報告書名"];   // 【変更 0.953】報告書名 (D-01)
  const jpnNameTags = ["JPN", "日本語名"];
  const contTags = ["CONT", "内容", "DESC", "説明", "概要", "副題"];   // 【変更 0.953】報告書副題 (同じ報告書名の「本編」「数量計算編」を見分ける。D-01)
  let foundType = "";
  let foundTitle = "";
  let foundJpnName = "";
  let foundCont = "";
  if (ownBlock && ownBlock !== recordNode) {
    for (const leaf of leaves) {
      if (leaf.parentNode !== ownBlock) continue;
      const v = (leaf.textContent || '').trim().replaceAll(' ', ' ');
      if (v && v !== actualFileName && leaf.nodeName.includes('日本語名') && !leaf.nodeName.includes('参考')) { foundJpnName = v; break; }
    }
  }
  for (let leaf of leaves) {
    let nName = leaf.nodeName.toUpperCase();
    let val = leaf.textContent.trim().replaceAll(' ', ' ');
    if (!val || val === actualFileName) continue;
    let lowerVal = val.toLowerCase();
    const exts = ['tif', 'tiff', 'jpg', 'jpeg', 'jpe', 'jfif', 'jif', 'pjpeg', 'pjp',
      'webp', 'gif', 'png', 'apng', 'svg', 'svgz', 'bmp', 'ico', 'cur', 'jxl',
      'heic', 'heif', 'heifs', 'heics', 'avci', 'avcs', 'hif', 'avif', 'jp2', 'j2k', 'j2c', 'jpx', 'jpf', 'jpc',   // 【変更 0.606】
      'jxr', 'hdp', 'wdp',   // 【追加 0.736】
      '.pdf', '.sfc', '.sxf', '.p21', '.dxf', '.dwg', '.jww', 'jwc', '.jws', '.jwk', '.dgn', '.dwf', '.dwfx'
    ];
    if (exts.some(ext => lowerVal.endsWith(ext))) continue;
    if (!foundType && typeTags.some(t => nName.includes(t))) {
      foundType = val;
      continue;
    }
    // 【変更 0.953】参考図の日本語名 (写真の 付加情報 の 参考図ファイル日本語名) は、写真そのものの名前ではないので使わない (0.952 のレビュー D-04)
    if (jpnNameTags.some(t => nName.includes(t)) && (nName.includes('参考') || nName.includes('REF'))) continue;
    if (!foundJpnName && jpnNameTags.some(t => nName.includes(t))) {
      foundJpnName = val;
      continue;
    }
    if (!foundTitle && (titleTags.some(t => nName.includes(t)) || (nName.includes("NAME") && !nName.includes("FILE_NAME") && !nName.includes("DIR_NAME")))) {
      foundTitle = val;
      continue;
    }
    if (!foundCont && contTags.some(t => nName.includes(t))) {
      foundCont = val;
      continue;
    }
  }
  let descParts = [];
  if (foundTitle) descParts.push(foundTitle);
  if (foundJpnName && !descParts.includes(foundJpnName)) descParts.push(foundJpnName);
  if (foundCont && !descParts.includes(foundCont)) descParts.push(foundCont);
  const title = descParts.join("：");
  // 【v1.00】種類と表題を分けて返す。呼び出し側で使い分けるため。
  //   ・ツリー(フォルダ表示)      … [種類] 表題
  //   ・ツリー(分類表示)          … 表題だけ (種類は親ノードが示している)
  //   ・サムネイルのキャプション  … 表題だけ (幅が狭い)
  return { type: foundType, title: title,
    full: (foundType ? '[' + foundType + ']' : '') + (foundType && title ? ' ' : '') + title };
}
