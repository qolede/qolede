// 【追加 0.973】DWG の注記の図形 (MULTILEADER・属性の中の複数行の文字・寸法スタイル) の読み取り。
// 並びは Open Design Specification for .dwg files 5.4.1 の 20.4.48 MLEADER・20.4.86 MLeaderAnnotContext・20.4.4 ATTRIB・
// 20.4.68 DIMSTYLE。仕様書の書き方があいまいな所は、公開の参照の実装の読み方と見本の DXF の値で確かめた (コードは写していない)。
// ハンドル (H) はオブジェクトの後ろのハンドルの流れにあるので、ここでは読まない (数だけ返し、呼ぶ側がハンドルの流れから読む)。

type DwgPoint3 = [number, number, number];   // 点 [x, y, z]
// 【変更 0.10896】CMC の読み (readDwgCmc) は rust/kernels (図形は dwg_ent.rs の cmc_rec、表は dwg_tbl.rs の cmc) に移した

// 【変更 0.10821】埋め込まれた複数行の文字 (readDwgEmbeddedMtext) と後ろの欄 (skipDwgEmbeddedMtextTail) の読みは rust/kernels の dwg/ent.rs
// (embedded_mtext・att_tail) に移した

/* MULTILEADER の読み取りの結果 (描くのに使う分だけ) */
export interface DwgMLeader {
  roots: { conn: DwgPoint3 | null; dir: DwgPoint3 | null; doglegLen: number; lines: DwgPoint3[][] }[];
  lineHandles: number;          // 線ごとのハンドル (R2010 から 線種・矢印の 2 つずつ) の数
  scale: number; textHeight: number; arrowSize: number; landingGap: number;
  text: { content: string; loc: DwgPoint3; dir: DwgPoint3; rot: number; width: number; height: number; spacing: number; color: { index: number; rgb: number | null; raw?: number }; align: number } | null;
  block: { loc: DwgPoint3; scale: DwgPoint3; rot: number; color: { index: number; rgb: number | null; raw?: number } } | null;
  /* 文字・ブロックの後ろの、図形の欄 */
  leaderType: number; leaderColor: { index: number; rgb: number | null; raw?: number }; landing: boolean; dogleg: boolean; landingDist: number; styleArrowSize: number;
  arrowBlock?: string | null;   // 【追加 0.13901】矢印のブロック (342)
}
// 【変更 0.10721】MULTILEADER の読み (readDwgMLeader) は rust/kernels の dwg_ent.rs に移した (読み終えた形は上の DwgMLeader)

// 【変更 0.10895】寸法スタイル (DIMSTYLE、20.4.68) の文字の高さ・尺度・隙間の読み (readDwgDimStyleSizes) は rust/kernels の dwg_tbl.rs (dimstyle) に移した
