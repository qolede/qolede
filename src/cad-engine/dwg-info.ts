// =================================================================================================
// 【追加 0.1215】DWG のファイルの情報 (R2004 からの区画 AcDb:SummaryInfo・AcDb:AppInfo)。
// AutoCAD の「図面のプロパティ」(表題・件名・作成者・キーワード・コメント・最終保存者・改訂番号・カスタム) と、保存したアプリの名前・版。
// 並びは LibreDWG の summaryinfo.spec・appinfo.spec (GPLv3 以降、Copyright (C) 2019, 2020, 2023 Free Software Foundation, Inc.):
//   SummaryInfo: 文字 8 つ (T16)、編集時間・作成日時・更新日時 (日 RL・ミリ秒 RL)、カスタムの数 RS と (名前 T16・値 T16) の組
//   AppInfo (R2004): 名前 T16・数 RL・コメント T16・製品の情報 T16・版 T16
//   AppInfo (R2007 から): 版の印 RL・名前 T16・数 RL・16 バイト・版 T16・16 バイト・コメント T16・16 バイト・製品の情報 T16 (XML)
//   T16 は R2004 が 長さ RS + 図面の文字コードのバイト、R2007 からは 長さ RS + UTF-16LE の字
// 読めない所があれば、そこまでの値を返す (図面の表示には使わない)。
// 【変更 0.11271】読み (並び・文字コード・制御文字の除き・版と製品の名前の見分け) は rust/kernels の dwg_info.rs に移した。ここは返った字と数を
//   入れるだけ。0.11262 までの写しは tests/unit/ref/dwg-info-ts.ts
// =================================================================================================

import { DWG_INFO_CHARS, DWG_INFO_PROPS } from '../common/limits';
import { openKernels, kernelsF64 } from '../common/kernels';
import type { KernelsExports } from '../common/kernels';

export interface DwgFileInfo {
  title?: string; subject?: string; author?: string; keywords?: string; comments?: string;
  lastSavedBy?: string; revision?: string; hyperlinkBase?: string;
  /** 編集時間 (日) */
  editDays?: number;
  /** 作成・更新の日時 (ユリウス日、その PC の時刻) */
  created?: number; updated?: number;
  custom?: Array<[string, string]>;
  /** 保存したアプリ (例 AutoCAD) と版 (例 24.1s) */
  app?: string; appVersion?: string;
}


let K: KernelsExports | null = null;
/** 部品で読む。F = 数 (dwg_info.rs の説明)、S = 字を続けたもの */
function run(u8: Uint8Array, ver: number, kind: number, dec: TextDecoder | null): { F: Float64Array; S: string } {
  const kk = (K ??= openKernels()), label = dec ? dec.encoding : '';
  const nb = Math.max(8, u8.length), lb = Math.max(8, label.length * 2), p = kk.alloc8(nb) >>> 0, lp = kk.alloc8(lb) >>> 0;
  let F: Float64Array, S = '';
  try {
    new Uint8Array(kk.memory.buffer, p, u8.length).set(u8);
    const L = new Uint16Array(kk.memory.buffer, lp, label.length);
    for (let i = 0; i < label.length; i++) L[i] = label.charCodeAt(i);
    kk.dwg_info(p, u8.length, ver, kind, lp, label.length, DWG_INFO_CHARS, DWG_INFO_PROPS);
    const rp = kk.result_ptr() >>> 0, rn = kk.result_len() >>> 0, R = new Uint16Array(kk.memory.buffer.slice(rp, rp + (rn & ~1)));
    for (let i = 0; i < R.length; i += 4096) S += String.fromCharCode(...R.subarray(i, i + 4096));
    kk.result_clear();
    F = kernelsF64(kk).slice();
    kk.f64_free();
  } finally { kk.free8(p, nb); kk.free8(lp, lb); }
  if (kk.memory.buffer.byteLength > 32 << 20) K = null;
  return { F, S };
}

/** AcDb:SummaryInfo を読む (R2004 から) */
export function readDwgSummaryInfo(u8: Uint8Array, ver: number, dec: TextDecoder | null, out: DwgFileInfo = {}): DwgFileInfo {
  const { F, S } = run(u8, ver, 0, dec);
  let at = 0;
  const take = (n: number) => { const s = S.slice(at, at + n); at += n; return s; };   // 文字の並びから n 文字を取り出して進む
  const keys = ['title', 'subject', 'author', 'keywords', 'comments', 'lastSavedBy', 'revision', 'hyperlinkBase'] as const;
  keys.forEach((k, i) => { if (F[i] >= 0) out[k] = take(F[i]); });
  if (!Number.isNaN(F[8])) out.editDays = F[8];
  if (!Number.isNaN(F[9])) out.created = F[9];
  if (!Number.isNaN(F[10])) out.updated = F[10];
  const custom: Array<[string, string]> = [];
  for (let i = 0; i < F[11]; i++) { const tag = take(F[12 + 2 * i]), val = take(F[13 + 2 * i]); custom.push([tag, val]); }
  if (custom.length) out.custom = custom;
  return out;
}

/** AcDb:AppInfo を読む (R2004 から)。製品の情報 (XML) に名前があれば app に入れる */
export function readDwgAppInfo(u8: Uint8Array, ver: number, dec: TextDecoder | null, out: DwgFileInfo = {}): DwgFileInfo {
  const { F, S } = run(u8, ver, 1, dec);
  if (F[0] >= 0) out.app = S.slice(0, F[0]);
  if (F[1] >= 0) out.appVersion = S.slice(Math.max(0, F[0]), Math.max(0, F[0]) + F[1]);
  return out;
}
