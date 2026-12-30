// 【凍結】55e928e の src/cad-engine/dwg-annot.ts の写し (tools/dwg-freeze.mjs が作った。import の置き場以外そのまま)。本体からは使わず、直さない。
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
  arrowBlock?: string | null;   // 【追加 0.13901】矢印のブロック (342)
}
const MAX = 5000;
// 数が 0〜MAX でなければ壊れとして投げる
const count = (n: number) => { if (!(n >= 0 && n <= MAX)) throw new RangeError('MULTILEADER の数が正しくありません: ' + n); return n; };

// MULTILEADER (マルチ引出線) の中身を読む: 引出線の根と線の並び、内容 (文字か ブロック)、矢印・折れの大きさなどのスタイルの値
export function readDwgMLeader(r: DwgBitReader, T: () => string, v: number): DwgMLeader {
  if (v >= 24) r.readBS();   // 版 (2)
  // 引出線の根 (20.4.86)。根の始めの 2 つの B は「最後の点がある」「折れの向きがある」(仕様書は「内容が有効」「不明」と書き、
  // 点と向きをいつも読む。実物は両方 1 なので同じ読み方になる)
  const roots: DwgMLeader['roots'] = [];
  let lineHandles = 0;
  const nRoots = count(r.readBL());
  for (let i = 0; i < nRoots; i++) {
    const hasPt = r.readBit(), hasDir = r.readBit();
    const conn = hasPt ? r.read3BD() as DwgPoint3 : null;
    const dir = hasDir ? r.read3BD() as DwgPoint3 : null;
    const nb = count(r.readBL());
    for (let k = 0; k < nb; k++) { r.read3BD(); r.read3BD(); }
    r.readBL();              // 根の番号
    const doglegLen = r.readBD();
    const nl = count(r.readBL());
    const lines: DwgPoint3[][] = [];
    for (let j = 0; j < nl; j++) {
      const np = count(r.readBL());
      const pts: DwgPoint3[] = [];
      for (let k = 0; k < np; k++) pts.push(r.read3BD() as DwgPoint3);
      // 区切りの数と始め・終わりの点の組。仕様書は「区切りの数・区間の番号・組の数」の 3 つの BL と書くが、見本 (R2000〜R2013 の 4 件)
      // では BL 1 つの後に組が続き、そう読んだときだけ後ろの内容 (文字の高さ 4・矢印 4・隙間 2) が DXF と合う
      const nlb = count(r.readBL());
      for (let k = 0; k < nlb; k++) { r.read3BD(); r.read3BD(); }
      r.readBL();            // 線の番号
      if (v >= 24) {
        r.readBS();          // 線の種類
        readDwgCmc(r, T, v); // 線の色
        r.readBL();          // 線の太さ
        r.readBD();          // 矢印の大きさ
        r.readBL();          // 上書きの印
        lineHandles += 2;    // 線種・矢印
      }
      lines.push(pts);
    }
    if (v >= 24) r.readBS(); // 付く向き
    roots.push({ conn, dir, doglegLen, lines });
  }
  // 内容 (20.4.86 の Common)
  const scale = r.readBD();
  r.read3BD();               // 内容の基点
  const textHeight = r.readBD();
  const arrowSize = r.readBD();
  const landingGap = r.readBD();
  r.readBS(); r.readBS();    // 左・右の文字の付き方
  const align = r.readBS();  // 文字のそろえ方
  r.readBS();                // 付き方の種類
  let text: DwgMLeader['text'] = null, block: DwgMLeader['block'] = null;
  if (r.readBit()) {
    const content = T();
    r.read3BD();             // 法線
    const loc = r.read3BD() as DwgPoint3;
    const dir = r.read3BD() as DwgPoint3;
    const rot = r.readBD();
    const width = r.readBD();
    const height = r.readBD();
    const spacing = r.readBD();
    r.readBS();              // 行送りの方式
    const color = readDwgCmc(r, T, v);
    r.readBS();              // そろえ方
    r.readBS();              // 流れの向き
    readDwgCmc(r, T, v);     // 背景の色
    r.readBD(); r.readBL(); r.readBit(); r.readBit();   // 背景の尺度・透過・塗り・マスク
    r.readBS();              // 段の種類
    r.readBit();             // 高さの自動
    r.readBD(); r.readBD();  // 段の幅・間
    r.readBit();             // 段の流れの逆
    const nc = count(r.readBL());
    for (let k = 0; k < nc; k++) r.readBD();
    r.readBit(); r.readBit();   // 語の区切り・不明
    text = { content, loc, dir, rot, width, height, spacing, color, align };
  } else if (r.readBit()) {
    r.read3BD();             // 法線
    const loc = r.read3BD() as DwgPoint3;
    const sc = r.read3BD() as DwgPoint3;
    const rot = r.readBD();
    const color = readDwgCmc(r, T, v);
    for (let k = 0; k < 16; k++) r.readBD();   // 変換の行列
    block = { loc, scale: sc, rot, color };
  }
  r.read3BD(); r.read3BD(); r.read3BD(); r.readBit();   // 基点・基の向き・縦・法線の反転
  if (v >= 24) { r.readBS(); r.readBS(); }             // 上・下の付き方
  // 図形の欄 (20.4.48)
  r.readBL();                // 上書きの印
  const leaderType = r.readBS();
  const leaderColor = readDwgCmc(r, T, v);
  r.readBL();                // 線の太さ
  const landing = r.readBit(), dogleg = r.readBit();
  const landingDist = r.readBD();
  const styleArrowSize = r.readBD();
  return { roots, lineHandles, scale, textHeight, arrowSize, landingGap, text, block, leaderType, leaderColor, landing, dogleg, landingDist, styleArrowSize };
}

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
