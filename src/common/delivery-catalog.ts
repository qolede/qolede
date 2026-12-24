// =================================================================================================
// 【追加 0.1067】成果品の目録 (他の電子納品ビューアにある機能_1011 の A8、通しの実装計画の #43e) の、画面に触らない部分。
//   成果品のファイル (成果品のフォルダからの道筋と大きさ) を、一番上のフォルダとその 1 つ下のフォルダごとにまとめ、
//   ファイルの数・大きさ・多い形式 (拡張子) を数える。紙 1〜2 枚の目録にするため、2 段より深いフォルダは 2 段目に含める。
//   印刷の紙面は app/delivery/catalog-print が作る。
// =================================================================================================
export interface CatalogFile { path: string; size: number; }
export interface CatalogRow {
  /** 成果品のフォルダからの道筋 (例 'PHOTO'、'PHOTO/PIC')。成果品のフォルダの直下のファイルは '' */
  dir: string;
  depth: 0 | 1;
  files: number;
  bytes: number;
  /** 多い順の拡張子と数 (大文字、拡張子の無いものは '(なし)') */
  exts: [string, number][];
}

const extOf = (name: string) => { const m = /\.([^./]+)$/.exec(name); return m ? m[1].toUpperCase() : '(なし)'; };   // 拡張子 (大文字。無ければ「(なし)」)

/** 拡張子の数を「JPG 120・XML 1」の形に。多い順に max 個まで、残りは「ほか n」 */
export function extText(exts: [string, number][], max = 4): string {
  const head = exts.slice(0, max).map(([e, n]) => e + ' ' + n.toLocaleString('ja-JP'));
  const rest = exts.slice(max).reduce((a, [, n]) => a + n, 0);
  return head.join('・') + (rest ? '・ほか ' + rest.toLocaleString('ja-JP') : '');
}

/**
 * ファイルをフォルダごとにまとめる。path は成果品のフォルダの名前から始まる道筋 ('R/PHOTO/PIC/P0000001.JPG')。
 * 戻り値は、一番上のフォルダの行 (depth 0) の後に、その下のフォルダの行 (depth 1) を続けた並び。名前の順。
 * 成果品のフォルダの直下のファイル (INDEX_C.XML など) は、dir '' の行にして先頭に置く。
 */
export function catalogRows(files: CatalogFile[]): CatalogRow[] {
  const top = new Map<string, { row: CatalogRow; ext: Map<string, number>; subs: Map<string, { row: CatalogRow; ext: Map<string, number> }> }>();
  const add = (r: { row: CatalogRow; ext: Map<string, number> }, f: CatalogFile, e: string) => {
    r.row.files++;
    r.row.bytes += f.size || 0;
    r.ext.set(e, (r.ext.get(e) || 0) + 1);
  };
  const mk = (dir: string, depth: 0 | 1) => ({ row: { dir, depth, files: 0, bytes: 0, exts: [] } as CatalogRow, ext: new Map<string, number>() });   // フォルダ 1 つ分の行を作る
  for (const f of files) {
    const seg = String(f.path || '').split('/').filter(Boolean).slice(1);   // 成果品のフォルダの名前を除く
    if (!seg.length) continue;
    const e = extOf(seg[seg.length - 1]);
    const t = seg.length === 1 ? '' : seg[0];
    let T = top.get(t);
    if (!T) top.set(t, T = { ...mk(t, 0), subs: new Map() });
    add(T, f, e);
    if (seg.length >= 3) {
      const s = seg[0] + '/' + seg[1];
      let S = T.subs.get(s);
      if (!S) T.subs.set(s, S = mk(s, 1));
      add(S, f, e);
    }
  }
  const sortExt = (m: Map<string, number>): [string, number][] => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));   // 拡張子を多い順 (同じ数なら名前の順) に並べる
  const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);   // 名前の順の比べ
  const out: CatalogRow[] = [];
  for (const k of [...top.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : byName(a, b)))) {
    const T = top.get(k)!;
    T.row.exts = sortExt(T.ext);
    out.push(T.row);
    for (const s of [...T.subs.keys()].sort(byName)) { const S = T.subs.get(s)!; S.row.exts = sortExt(S.ext); out.push(S.row); }
  }
  return out;
}
