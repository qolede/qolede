// 【追加 0.11181】0.11171 までの TypeScript の控え (src/app/delivery/folder-scan.ts の、全体の管理ファイルから projectInfo と根の名前を取る所)。
// rust/kernels の scan_meta.rs の scan_info と突き合わせる (tests/unit/wasm-kernels-scan.test.ts)。書き換えたのは入れ物の形だけ
export function projectInfoRef(doc: Document) {
  const pi: Record<string, string> = { name: '', nameLabel: '工事名称', orderer: '', contractor: '' };
  const pick = (tags: string[]) => {
    for (const t of tags) {
      const els = doc.getElementsByTagName(t);
      for (const e of els) { const v = e.textContent.replace(/\s+/g, ' ').trim(); if (v) return v; }
    }
    return '';
  };
  pi.name = pick(['工事名称', 'KOUJI_NAME']);
  if (!pi.name) { pi.name = pick(['業務名称', 'GYOUMU_NAME']); if (pi.name) pi.nameLabel = '業務名称'; }
  const ord: string[] = [];
  ['発注者-大分類', '発注者-中分類', '発注者-小分類'].forEach(t => { const v = pick([t]); if (v && !ord.includes(v)) ord.push(v); });
  pi.orderer = ord.length ? ord.join(' ') : pick(['発注者機関事務所名', '発注者名', '発注者機関名']);
  pi.contractor = pick(['受注者名', '請負者名', '受注者-名称']);
  pi.no = pick(['工事番号']);
  pi.year = pick(['発注年度']);
  pi.start = pick(['工期開始日']);
  pi.end = pick(['工期終了日']);
  const addr: string[] = [];
  for (const e of doc.getElementsByTagName('住所')) { const v = e.textContent.replace(/\s+/g, ' ').trim(); if (v && !addr.includes(v)) addr.push(v); }
  pi.place = addr.join('、');
  let rootName: string | null = null;
  for (const tag of ['KOUJI_NAME', '工事名称', 'GYOUMU_NAME', '業務名称']) {
    const els = doc.getElementsByTagName(tag);
    if (els.length > 0) {
      const val = els[0].textContent.trim().replaceAll(' ', ' ');
      if (val) { rootName = val; break; }
    }
  }
  return { ...pi, rootName };
}
