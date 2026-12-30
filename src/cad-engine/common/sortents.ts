// =================================================================================================
// 【追加 0.1184】描く順 (SORTENTSTABLE。AutoCAD の「表示順序」DRAWORDER で変えた順) を読んで、図形の列を並べ替える。
//   ・表は空間 (モデル・レイアウト) かブロックごとに 1 つ。図形のハンドルと「並べ替えのハンドル」の組を持つ。
//     描く順は並べ替えのハンドルの小さい順。表に無い図形は自分のハンドルで並べる (acad-ts の SortEntitiesTable と同じ考え)。
//   ・DXF: OBJECTS の SORTENTSTABLE (330 が空間・ブロックの BLOCK_RECORD、331 図形・5 並べ替えのハンドルの組)。【変更 0.10860】読みは rust/kernels の dxf/objects.rs
//   ・DWG: クラス名 SORTENTSTABLE。本体に組の数 (BL) と並べ替えのハンドル、ハンドル部に空間と図形のハンドル (acad-ts の _readSortentsTable)。
//   ・並べ替えた図面は doc._drawOrder を立て、本体はそれを見て画層ごとでなく図形の列の順に描く。
// =================================================================================================
import { takeI32 } from '../../common/wasm/kernels';   // 【追加 0.11973】
import { DiffArgs } from '../../common/delivery/office-diff';   // 【追加 0.11973】
import type { CadEntity } from './model';

/* 1 つの表。owner は空間・ブロックの BLOCK_RECORD のハンドル、sort は図形のハンドル → 並べ替えのハンドル (どれも大文字の 16 進) */
export interface SortTable { owner: string; sort: Map<string, bigint> }

export const SortEnts = {
  /* 図形の列を描く順に並べ替える (その場で)。順が変わったら true。ハンドルの無い図形 (寸法の展開など) は前の図形に付いて動く */
  apply(list: CadEntity[], t: SortTable): boolean {
    if (!list.length || !t.sort.size) return false;
    const g = new DiffArgs().num(t.sort.size);
    for (const [h, v] of t.sort) g.str(h).num(Number(v >> 32n)).num(Number(v & 0xFFFFFFFFn));
    g.num(list.length);
    for (const e of list) {
      const pr = typeof e.properties === 'function' ? e.properties() : (e as { _props?: { handle?: string } })._props;   // 用紙空間の列にはビューポート (properties を持たない) も入る
      g.str(String(pr?.handle ?? ''));
    }
    const idx = g.run((k, ...v) => { k.sort_ents(...v); return takeI32(k); });   // 【変更 0.11973】順を決めるのは rust/kernels の text_calc.rs
    if (!idx.length) return false;
    const copy = list.slice();
    for (let i = 0; i < idx.length; i++) list[i] = copy[idx[i]!]!;
    return true;
  }
};
