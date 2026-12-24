// 【追加 0.1189】CAD 製図基準の図面・SAF・ラスタのファイル名を読む (cadName)。
// 出典: CAD 製図基準 令和 7 年 12 月 (平成 29 年 3 月版から同じ形) 1-5-2 CAD データの名称・1-5-3 SAF ファイルの名称・1-5-4 ラスタ
// ファイルの名称、地質・土質調査成果電子納品要領 R8.2 の正誤表 (2026-08-27・09-04、地質平面図・断面図も同じ形に直った)。
//   図面番号 (半角数字 3 字) + ライフサイクル (S・D・C・M) + 整理番号 (0〜9・A〜Z) + 図面種類 (英大文字 2 字) + 改訂履歴 (0〜9・A〜Z。
//   ラスタは SXF Ver.3.0 からラスタの番号 1〜9) の 8 字、続けて「-」で始まるユーザ定義領域 (「-」を含めて 52 字以下。全角も可) を付けてよい。
//   全体 (拡張子まで) で 64 字以下。例 001D0PL1-○○区間平面図.P21
// 古い形 (平成 16〜20 年の基準): ライフサイクル + 整理番号 + 図面種類 + 図面番号 + 改訂履歴 の 8 字。例 D0PL001Z.P21
// 要領の「ファイル名は半角英数大文字 8 字 + 拡張子 3 字」の決まりは、図面には当てない (CAD 製図基準が決める)。
// 【変更 0.11011】読み・指摘・図面種類の表は rust/kernels の spec_tables.rs (0.11342 までの TypeScript は tests/unit/ref/spec-check-ts/cad-name.ts)。
// ここは spec-probe で引く薄い入口と、拡張子・フォルダの小さな決まり。spec-check と本体の表示の両方から使う。

import { SpecOp, specProbe } from './spec-probe';

export interface CadName {   // CAD の図面のファイル名を区切りごとに分けたもの
  form: 'new' | 'old';
  number: string;      // 図面番号 (3 字)
  life: string;        // ライフサイクル (S・D・C・M)
  seq: string;         // 整理番号
  kind: string;        // 図面種類 (2 字)
  rev: string;         // 改訂履歴 (ラスタはラスタの番号)
  user: string;        // ユーザ定義領域 (先頭の「-」を除く)。無ければ ''
  ext: string;         // 拡張子 (大文字、点なし)
}

/** 図面とその付属 (SXF・SAF) の拡張子 */
export const CAD_EXTS = new Set(['P21', 'P2Z', 'SFC', 'SFZ', 'SAF']);
/** 図面フォルダの中のラスタの拡張子 (1-5-4) */
export const CAD_RASTER_EXTS = new Set(['TIF', 'JPG']);
/** 図面を入れるフォルダ (工事の DRAWINGS・DRAWINGF、業務・地質の DRAWING) */
export const CAD_FOLDER = /^DRAWING[SF]?$/i;

/** ファイル名 (フォルダを除く) を読む。形に合わなければ null */
export function cadName(file: string): CadName | null { return specProbe<CadName | null>(SpecOp.CadName, file); }
/** 図面のファイル名の指摘 (字の数・ユーザ定義領域の字・機種依存文字)。合っていれば [] */
export function cadNameIssues(file: string): string[] { return specProbe<string[]>(SpecOp.CadIssues, file); }
/** 図面種類の名前。地質 (BORING の下) は地質の表を先に引く。無ければ '' */
export function cadKindName(kind: string, geology: boolean): string { return specProbe<string>(SpecOp.CadKind, (geology ? '1' : '0') + kind); }
/** 属性の欄に出す 1 行 (例「図面番号 001・設計 (D)・整理番号 0・平面図 (PL)・改訂履歴 1」)。名前が形に合わなければ '' */
export function cadNameLabel(file: string, geology: boolean): string { return specProbe<string>(SpecOp.CadLabel, (geology ? '1' : '0') + file); }
