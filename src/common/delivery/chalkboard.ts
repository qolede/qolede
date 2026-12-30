// =================================================================================================
// 【追加 0.1070】小黒板の記入内容 (他の電子納品ビューアにある機能_1011 の C1、通しの実装計画の #49c)。画面に触らない部分。
//   電子小黒板で撮った写真 (JPEG。レイヤ化した SVG は写真レイヤの JPEG) の中に入っている、黒板に書いた項目を読む。
//   格納の形を定めた公開の仕様書は見ていない。公開されていた見本写真 (2 社・J-COMSIA Ver.1.1 の撮影アプリ) の中身から推定した:
//   ・APP1 の XMP (http://ns.adobe.com/xap/1.0/) に、名前空間 http://dcpadv.org/schema/<版>/photoinfo の要素で
//     工事名 (ConstructionName)・写真-大分類 (LargeClassification)・写真区分 (PhotoClassification)・工種 (ConstructionType)・
//     種別 (MiddleClassification)・細別 (SmallClassification)・写真タイトル (Title)・撮影箇所 (ShootingSpot) など。
//     要素名と PHOTO.XML の項目の対応は、同じ写真の作成ソフト独自の記録 (日本語の項目名付き) と突き合わせて決めた。
//   ・施工管理値は photo:Measurements の中に、測定ごとに measurement:Classification と、項目ごとに
//     item:Name (名前)・item:DesignedValue (設計)・item:MeasuredValue (実測)・item:UnitName (単位)。Classification の意味は分からない。
//   ・作成ソフト独自の記録 (APP7 の KuraemonConnectPhotoInfo の黒板の欄) も、項目名の付いたものは添える。
//   XML は小さく形が決まっているので、DOMParser を使わずに読む (読めない所は飛ばす)。
// 【変更 0.10992】読み (XMP・独自の記録・JPEG の区画) は計算の部品 (rust/kernels の chalkboard.rs) に移した。前の正規表現と同じ所で切る。
//   TS は部品を呼ぶだけ。0.10991 までの TS は tests/unit/ref/chalk-10992/chalkboard.ts。直し: 要素名が constructor など Object の持ち物の名前でも普通の名前に
// =================================================================================================

import { DiffArgs } from './office-diff';   // 【追加 0.11946】
import { takeResult, utf16Bytes, withKernels } from '../wasm/kernels';   // 【追加 0.10992】
/* PHOTO.XML と見比べる項目 (黒板と管理ファイルの両方に値があるときだけ比べる) */
export const BOARD_COMPARE = ['写真-大分類', '写真区分', '工種', '種別', '細別', '撮影箇所', '写真タイトル'];

export interface BoardMeasure { cls: string; name: string; design: string; measured: string; unit: string; }   // 測定の項目 1 つ (設計値と実測値)
export interface Board {   // 電子小黒板の記入内容
  items: [string, string][];          // [画面の名前, 値] (値の無い項目は入れない)
  terms: Record<string, string>;      // 画面の名前 → 値 (見比べ用。値の無い項目も入れる)
  measures: BoardMeasure[];
  vendor: [string, string][];         // 作成ソフト独自の記録の欄 [欄の名前, 値] (値の無いものは入れない)
  vendorName: string;                 // 独自の記録の名前 (例: 蔵衛門)
}

type BoardJson = Omit<Board, 'terms'> & { terms: [string, string][] };   // 部品の返す形 (terms は組の並び)
/* 部品の答え (Board の JSON か null) を Board に。terms は組の並びで来る */
function boardOf(j: BoardJson | null): Board | null {
  return j ? { ...j, terms: Object.fromEntries(j.terms) } : null;
}
const runJson = <T>(f: (k: import('../wasm/kernels').KernelsExports, put: (b: Uint8Array) => import('../wasm/kernels').Placed) => void): T =>   // 部品を呼び、答えの JSON を物にする
  withKernels((k, put) => { f(k, put); return JSON.parse(new TextDecoder().decode(takeResult(k))) as T; });

/* XMP の文字から黒板の項目を読む。黒板の名前空間が無ければ null */
export function boardFromXmp(xmp: string): Board | null {
  return boardOf(runJson<BoardJson | null>((k, put) => k.chalk_xmp(put(utf16Bytes(xmp)).ptr, xmp.length)));
}
/* 作成ソフト独自の記録 (蔵衛門の APP7 の XML) の黒板の欄。無ければ null */
export function boardVendorRows(xml: string): { name: string; rows: [string, string][] } | null {
  const rows = runJson<[string, string][] | null>((k, put) => k.chalk_vendor(put(utf16Bytes(xml)).ptr, xml.length));
  return rows ? { name: '蔵衛門', rows } : null;
}
/* JPEG の APP 区画 ({ m: マーカー, seg: 中身 }) から黒板の項目を読む。黒板の記録が無ければ null */
export function boardFromJpegApps(appn: { m: number; seg: Uint8Array }[]): Board | null {
  // [マーカー, 長さ (4 バイト LE), 中身]… に並べて渡す
  const out = new Uint8Array(appn.reduce((n, a) => n + 5 + a.seg.length, 0));
  let o = 0;
  for (const a of appn) {
    out[o] = a.m; new DataView(out.buffer).setUint32(o + 1, a.seg.length, true);
    out.set(a.seg, o + 5); o += 5 + a.seg.length;
  }
  return boardOf(runJson<BoardJson | null>((k, put) => { const p = put(out); k.chalk_board(p.ptr, out.length, 1); }));
}
/* JPEG の頭 (SOS まで) の APP 区画から黒板の項目を読む。JPEG でないか黒板の記録が無ければ null */
export function boardFromJpeg(u8: Uint8Array): Board | null {
  return boardOf(runJson<BoardJson | null>((k, put) => { const p = put(u8); k.chalk_board(p.ptr, u8.length, 0); }));
}

/* 施工管理値の 1 行 (例: 間隔 設計 125 mm・実測 124 mm (差 -1 mm)) */
export function measureText(m: BoardMeasure): string {
  const u = m.unit ? ' ' + m.unit : '';
  const parts: string[] = [];
  if (m.design) parts.push('設計 ' + m.design + u);
  if (m.measured) parts.push('実測 ' + m.measured + u);
  let s = parts.join('・');
  const d = Number(m.design), r = Number(m.measured);
  if (m.design && m.measured && Number.isFinite(d) && Number.isFinite(r)) {
    const diff = Number((r - d).toFixed(6));   // 0.29 - 0.3 の端数を消す
    s += ' (差 ' + (diff > 0 ? '+' : '') + diff + u + ')';
  }
  return s;
}

/* 黒板と管理ファイル (PHOTO.XML) の項目の食い違い。両方に値があって違うものだけ */
export function boardDiffs(terms: Record<string, string>, xml: (name: string) => string): { name: string; board: string; xml: string }[] {
  const g = new DiffArgs();   // 【変更 0.11946】比べは rust/kernels の photo_check.rs の board_diffs (写真の確かめと同じ 1 か所)
  for (const n of BOARD_COMPARE) g.str(terms[n] || '');
  for (const n of BOARD_COMPARE) g.str(xml(n) || '');
  return g.json<[number, string, string][]>((k, ...v) => k.board_diffs(...v)).map(([i, board, x]) => ({ name: BOARD_COMPARE[i], board, xml: x }));
}
