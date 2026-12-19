// 【追加 0.973】DWG の注記の図形 (MULTILEADER・属性の中の複数行の文字・寸法スタイル) の読み取り。
// 並びは Open Design Specification for .dwg files 5.4.1 の 20.4.48 MLEADER・20.4.86 MLeaderAnnotContext・20.4.4 ATTRIB・
// 20.4.68 DIMSTYLE。仕様書の書き方があいまいな所は、公開の参照の実装の読み方と見本の DXF の値で確かめた (コードは写していない)。
// ハンドル (H) はオブジェクトの後ろのハンドルの流れにあるので、ここでは読まない (数だけ返し、呼ぶ側がハンドルの流れから読む)。
import type { DwgBitReader } from './dwg-bits';

type DwgPoint3 = [number, number, number];
/** CMC (仕様書 2.11)。R2004 から 番号 BS・値 BL・種類 RC (1 色の名前・2 色見本の名前が続く)。R2000 までは番号 BS だけ */
export function readDwgCmc(r: DwgBitReader, T: () => string, v: number): { index: number; rgb: number | null; raw?: number } {
  const idx = r.readBS();
  if (v < 18) return { index: idx, rgb: null };
  const val = r.readBL();
  const fl = r.readUnsignedByte();
  if (fl & 1) T();
  if (fl & 2) T();
  const kind = (val >>> 24) & 0xFF;
  return { index: kind === 0xC3 ? (val & 0xFF) : idx, rgb: kind === 0xC2 ? (val & 0xFFFFFF) : null, raw: val >>> 0 };
}

// 【変更 0.10821】埋め込まれた複数行の文字 (readDwgEmbeddedMtext) と後ろの欄 (skipDwgEmbeddedMtextTail) の読みは rust/kernels の dwg_ent.rs
// (embedded_mtext・att_tail) に移した

/** MULTILEADER の読み取りの結果 (描くのに使う分だけ) */
export interface DwgMLeader {
  roots: { conn: DwgPoint3 | null; dir: DwgPoint3 | null; doglegLen: number; lines: DwgPoint3[][] }[];
  lineHandles: number;          // 線ごとのハンドル (R2010 から 線種・矢印の 2 つずつ) の数
  scale: number; textHeight: number; arrowSize: number; landingGap: number;
  text: { content: string; loc: DwgPoint3; dir: DwgPoint3; rot: number; width: number; height: number; spacing: number; color: { index: number; rgb: number | null; raw?: number }; align: number } | null;
  block: { loc: DwgPoint3; scale: DwgPoint3; rot: number; color: { index: number; rgb: number | null; raw?: number } } | null;
  /** 文字・ブロックの後ろの、図形の欄 */
  leaderType: number; leaderColor: { index: number; rgb: number | null; raw?: number }; landing: boolean; dogleg: boolean; landingDist: number; styleArrowSize: number;
}
// 【変更 0.10721】MULTILEADER の読み (readDwgMLeader) は rust/kernels の dwg_ent.rs に移した (読み終えた形は上の DwgMLeader)

/** 寸法スタイル (DIMSTYLE、20.4.68) の文字の高さ・尺度・文字の隙間。名前などの共通の部分を読んだ後から */
export function readDwgDimStyleSizes(r: DwgBitReader, T: () => string, v: number): { scale: number; txt: number; gap: number; asz: number } {
  if (v <= 14) {
    for (let i = 0; i < 11; i++) r.readBit();   // DIMTOL〜DIMSOXD
    r.readUnsignedByte(); r.readUnsignedByte();   // DIMALTD・DIMZIN
    r.readBit(); r.readBit();                     // DIMSD1・DIMSD2
    for (let i = 0; i < 3; i++) r.readUnsignedByte();   // DIMTOLJ・DIMJUST・DIMFIT
    r.readBit();                                  // DIMUPT
    for (let i = 0; i < 4; i++) r.readUnsignedByte();   // DIMTZIN・DIMALTZ・DIMALTTZ・DIMTAD
    for (let i = 0; i < 6; i++) r.readBS();       // DIMUNIT〜DIMALTTD
    const scale = r.readBD();
    const asz = r.readBD();                       // 【追加 0.1211】DIMASZ (引出線の矢印)
    for (let i = 0; i < 7; i++) r.readBD();       // DIMEXO〜DIMTM
    const txt = r.readBD();
    for (let i = 0; i < 6; i++) r.readBD();       // DIMCEN〜DIMTFAC
    const gap = r.readBD();
    return { scale, txt, gap, asz };
  }
  T(); T();                                       // DIMPOST・DIMAPOST
  const scale = r.readBD();
  const asz = r.readBD();                         // 【追加 0.1211】DIMASZ (引出線の矢印)
  for (let i = 0; i < 7; i++) r.readBD();         // DIMEXO〜DIMTM
  if (v >= 21) { r.readBD(); r.readBD(); r.readBS(); readDwgCmc(r, T, v); }   // DIMFXL・DIMJOGANG・DIMTFILL・DIMTFILLCLR
  for (let i = 0; i < 6; i++) r.readBit();        // DIMTOL〜DIMSE2
  r.readBS(); r.readBS(); r.readBS();             // DIMTAD・DIMZIN・DIMAZIN
  if (v >= 21) r.readBS();                        // DIMARCSYM
  const txt = r.readBD();
  for (let i = 0; i < 6; i++) r.readBD();         // DIMCEN〜DIMTFAC
  const gap = r.readBD();
  return { scale, txt, gap, asz };
}
