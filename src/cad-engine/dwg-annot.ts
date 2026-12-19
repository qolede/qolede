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

/** 埋め込まれた複数行の文字 (R2018 の複数行の属性。仕様書 20.4.4 の「MTEXT の欄を図形の種類 (Entmode) から」) */
export interface DwgEmbeddedMtext { ins: DwgPoint3; xdir: DwgPoint3; width: number; height: number; attachment: number; text: string; }
// R2018 の複数行の属性に埋め込んだ MTEXT の欄を読む (図形の共通の欄を読み飛ばしてから、挿入点・向き・幅・高さ・揃え・文字)
export function readDwgEmbeddedMtext(r: DwgBitReader, T: () => string): DwgEmbeddedMtext {
  // 図形の共通の部分 (データの流れの分だけ。ハンドルはハンドルの流れ)
  r.readBB();                  // 種類 (entmode)
  r.readBL();                  // 反応の数
  r.readBit();                 // 辞書なしの印
  r.readBit();                 // 追加のデータの印
  r.readBS();                  // 色
  r.readBD();                  // 線種の尺度
  r.readBB(); r.readBB();      // 線種・材質の印
  r.readUnsignedByte();        // 影の印
  r.readBB();                  // 印刷スタイルの印
  r.readBit(); r.readBit(); r.readBit();   // 表示スタイル
  r.readBS();                  // 非表示
  r.readUnsignedByte();        // 線の太さ
  // MTEXT の欄 (20.4.46 と同じ並び。R2007 からの四角の高さを含む)
  const ins = r.read3BD() as DwgPoint3;
  r.read3BD();                 // 押し出し
  const xdir = r.read3BD() as DwgPoint3;
  const width = r.readBD();
  r.readBD();                  // 四角の高さ
  const height = r.readBD();
  const attachment = r.readBS();
  r.readBS();                  // 流れの向き
  r.readBD(); r.readBD();      // 広がりの高さ・幅
  const text = T();
  return { ins, xdir, width, height, attachment, text };
}
/**
 * 【追加 0.2842】埋め込まれた複数行の文字の後ろ (文字の後から属性のタグの前まで) を読み飛ばす。データの流れの分だけ (ハンドルはハンドルの流れ)。
 * 並びは LibreDWG (GPL-3.0) の dwg_spec_shared.h の AcDbMTextObjectEmbedded_fields (2026-11-21 の 8a704bc で ODA に合わせて決まった) に従った:
 * 行間の種類 BS・倍率 BD・不明 B・背景の印 BL (17 のビットがあれば 倍率 BD・色 CMC・透過 BL)、注釈の尺度 (印 B が立てば 版 BS・既定 B・
 * 無視 BL・X 軸 3BD・挿入点 3BD・四角の幅と高さ・広がりの幅と高さ BD 4 つ・段組の種類 BS (1 = 断片の数 BL、2 = 高さの数 BL、
 * 段の幅・間 BD・自動の高さ B・流れの逆 B、自動でない 2 は高さ BD を数だけ))、注釈のデータの大きさ BS (0 でなければそのバイトと BS)
 */
export function skipDwgEmbeddedMtextTail(r: DwgBitReader, T: () => string, v: number): void {
  r.readBS(); r.readBD(); r.readBit();
  const bg = r.readBL();
  if (bg & 17) { r.readBD(); readDwgCmc(r, T, v); r.readBL(); }
  if (r.readBit()) {
    if (r.readBS() > 10) throw new RangeError('複数行の属性の注釈の尺度の版が正しくありません');
    r.readBit(); r.readBL(); r.read3BD(); r.read3BD();
    r.readBD(); r.readBD(); r.readBD(); r.readBD();
    let ct = r.readBS();
    if (ct > 2) ct = 0;
    if (ct) {
      const n = r.readBL();
      if (!(n >= 0 && n <= MAX)) throw new RangeError('複数行の属性の段の数が正しくありません: ' + n);
      r.readBD(); r.readBD();
      const auto = r.readBit();
      r.readBit();
      if (!auto && ct === 2) for (let i = 0; i < n; i++) r.readBD();
    }
  }
  const sz = r.readBS();
  if (sz > 0) { r.skip(sz * 8); r.readBS(); }
}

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
const MAX = 5000;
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
