// =================================================================================================
// 【追加 0.1067】成果品の目録 (他の電子納品ビューアにある機能_1011 の A8、通しの実装計画の #43e) の、画面に触らない部分。
//   成果品のファイル (成果品のフォルダからの道筋と大きさ) を、一番上のフォルダとその 1 つ下のフォルダごとにまとめ、
//   ファイルの数・大きさ・多い形式 (拡張子) を数える。紙 1〜2 枚の目録にするため、2 段より深いフォルダは 2 段目に含める。
//   印刷の紙面は app/delivery/catalog-print が作る。
// =================================================================================================
// 【変更 0.11946】まとめるのは rust/kernels の file_lists.rs (0.11945 までの TypeScript は tests/unit/ref/small-11946/delivery-catalog.ts)
import { takeResult } from '../wasm/kernels';
import { DiffArgs } from './office-diff';

export interface CatalogFile { path: string; size: number; }   // 数えるファイル 1 つ
export interface CatalogRow {   // 目録の 1 行 (フォルダごとの数と大きさ)
  /* 成果品のフォルダからの道筋 (例 'PHOTO'、'PHOTO/PIC')。成果品のフォルダの直下のファイルは '' */
  dir: string;
  depth: 0 | 1;
  files: number;
  bytes: number;
  /* 多い順の拡張子と数 (大文字、拡張子の無いものは '(なし)') */
  exts: [string, number][];
}

/* 拡張子の数を「JPG 120・XML 1」の形に。多い順に max 個まで、残りは「ほか n」 */
export function extText(exts: [string, number][], max = 4): string {
  const g = new DiffArgs().num(max).num(exts.length);
  for (const [e, n] of exts) g.str(e).num(n);
  return g.run((k, ...v) => { k.catalog_exts(...v); return new TextDecoder().decode(takeResult(k)); });
}

/*
 * ファイルをフォルダごとにまとめる。path は成果品のフォルダの名前から始まる道筋 ('R/PHOTO/PIC/P0000001.JPG')。
 * 戻り値は、一番上のフォルダの行 (depth 0) の後に、その下のフォルダの行 (depth 1) を続けた並び。名前の順。
 * 成果品のフォルダの直下のファイル (INDEX_C.XML など) は、dir '' の行にして先頭に置く。
 */
export function catalogRows(files: CatalogFile[]): CatalogRow[] {
  const g = new DiffArgs().num(files.length);
  for (const f of files) g.str(String(f.path || '')).num(f.size || 0);
  return g.call((k, ...v) => k.catalog_rows(...v), (_r, f, text) => {
    const out: CatalogRow[] = [];
    for (let i = 0; i < f.length;) {
      const row: CatalogRow = { dir: text(f[i], f[i + 1]), depth: f[i + 2] as 0 | 1, files: f[i + 3], bytes: f[i + 4], exts: [] };
      const n = f[i + 5];
      i += 6;
      for (let k = 0; k < n; k++, i += 3) row.exts.push([text(f[i], f[i + 1]), f[i + 2]]);
      out.push(row);
    }
    return out;
  });
}
