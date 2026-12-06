// 【追加 0.1189】CAD 製図基準の図面・SAF・ラスタのファイル名を読む (cadName)。
// 出典: CAD 製図基準 令和 7 年 12 月 (平成 29 年 3 月版から同じ形) 1-5-2 CAD データの名称・1-5-3 SAF ファイルの名称・1-5-4 ラスタ
// ファイルの名称、地質・土質調査成果電子納品要領 R8.2 の正誤表 (2026-08-27・09-04、地質平面図・断面図も同じ形に直った)。
//   図面番号 (半角数字 3 字) + ライフサイクル (S・D・C・M) + 整理番号 (0〜9・A〜Z) + 図面種類 (英大文字 2 字) + 改訂履歴 (0〜9・A〜Z。
//   ラスタは SXF Ver.3.0 からラスタの番号 1〜9) の 8 字、続けて「-」で始まるユーザ定義領域 (「-」を含めて 52 字以下。全角も可) を付けてよい。
//   全体 (拡張子まで) で 64 字以下。例 001D0PL1-○○区間平面図.P21
// 古い形 (平成 16〜20 年の基準): ライフサイクル + 整理番号 + 図面種類 + 図面番号 + 改訂履歴 の 8 字。例 D0PL001Z.P21
// 要領の「ファイル名は半角英数大文字 8 字 + 拡張子 3 字」の決まりは、図面には当てない (CAD 製図基準が決める)。
// ほかの分野を import しない (spec-check と本体の表示の両方から使う)。

export interface CadName {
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

export const CAD_NAME_MAX = 64;        // 全体の字数 (拡張子まで)
export const CAD_USER_MAX = 52;        // ユーザ定義領域の字数 (「-」を含む)

const NEW_RE = /^(\d{3})([SDCM])([0-9A-Z])([A-Z]{2})([0-9A-Z])(?:-(.*))?$/;
const OLD_RE = /^([SDCM])([0-9A-Z])([A-Z]{2})(\d{3})([0-9A-Z])$/;

/** ファイル名 (フォルダを除く) を読む。形に合わなければ null */
export function cadName(file: string): CadName | null {
  const dot = file.lastIndexOf('.');
  if (dot <= 0) return null;
  const base = file.slice(0, dot), ext = file.slice(dot + 1).toUpperCase();
  let m = NEW_RE.exec(base);
  if (m) return { form: 'new', number: m[1], life: m[2], seq: m[3], kind: m[4], rev: m[5], user: m[6] ?? '', ext };
  m = OLD_RE.exec(base);
  if (m) return { form: 'old', number: m[4], life: m[1], seq: m[2], kind: m[3], rev: m[5], user: '', ext };
  return null;
}

/** 文字の数え方: 全角も半角も 1 字 (基準の「文字数」は図面ファイル名では対象外の注があるので、字の数で数える) */
const len = (s: string) => Array.from(s).length;

/** 図面のファイル名の指摘。合っていれば []。machineDep は機種依存文字の最初の 1 字を返す関数 (spec-check のもの) */
export function cadNameIssues(file: string, machineDep: (v: string) => string): string[] {
  const out: string[] = [];
  const n = cadName(file);
  if (!n) {
    out.push('図面のファイル名が CAD 製図基準の形 (図面番号 3 字・ライフサイクル・整理番号・図面種類 2 字・改訂履歴、続けて「-」とユーザ定義領域。例 001D0PL1-平面図.P21) に合いません');
    return out;
  }
  if (len(file) > CAD_NAME_MAX) out.push('図面のファイル名が ' + CAD_NAME_MAX + ' 字を超えています (' + len(file) + ' 字)');
  if (n.form === 'new' && file.includes('-')) {
    const u = '-' + n.user;
    if (len(u) > CAD_USER_MAX) out.push('図面のファイル名のユーザ定義領域が「-」を含めて ' + CAD_USER_MAX + ' 字を超えています (' + len(u) + ' 字)');
    if (!n.user) out.push('図面のファイル名の「-」の後ろが空です');
    if (/[a-z]/.test(n.user)) out.push('図面のファイル名のユーザ定義領域に半角の英小文字があります (半角は英数大文字)');
    if (/[\s　]/.test(n.user)) out.push('図面のファイル名のユーザ定義領域に空白があります');
    if (/[｡-ﾟ]/.test(n.user)) out.push('図面のファイル名のユーザ定義領域に半角カナがあります');
    else if (/[!-,./:-@[-^`{-~]/.test(n.user)) out.push('図面のファイル名のユーザ定義領域に半角の記号があります (半角は英数大文字。- と _ は使える)');
    else { const c = machineDep(n.user); if (c) out.push('図面のファイル名のユーザ定義領域に機種依存文字「' + c + '」があります'); }
  }
  return out;
}
