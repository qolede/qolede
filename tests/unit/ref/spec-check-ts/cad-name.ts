// 【0.11011】凍結: 0.11342 の src/common/cad-name.ts (簡易整合確認の管理ファイルの中身を rust/kernels の spec_xml.rs・spec_tables.rs に移す前)。突き合わせ (wasm-kernels-spec.test.ts) の答え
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

const CAD_NAME_MAX = 64;        // 全体の字数 (拡張子まで)
const CAD_USER_MAX = 52;        // ユーザ定義領域の字数 (「-」を含む)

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

// ---- 【追加 0.1190】図面種類の 2 字と名前 -------------------------------------------------------------
// 出典: CAD 製図基準 令和 7 年 12 月 付属資料 1「ファイル名一覧」(2-1 道路〜2-9 ダム)。同じ略語が分野で違う図を指すもの (DP・GP など) は
// 名前を「・」で並べる。国の基準の表の値を書き写したもの。図面管理ファイルの 対象工種 で分野を絞る作りにはしていない
const CAD_KINDS: Record<string, string> = {
  AE: 'その他施設図付帯設備用', AL: '線形図', AR: '道路線形図', AS: '付帯構造物図・付帯工詳細図・付帯物詳細図・付属物設計図',
  BR: '支承図', CB: '横げた図', CE: '掘削横断図', CM: '製作キャンバー図', CP: '施工計画図・基礎工処理計画図', CR: '堆砂地横断図',
  CS: '横断図・標準横断図', DD: '堤体下流面図', DF: '用排水工詳細図・排水設備詳細図', DH: '立坑構造詳細図', DL: '細部構造図・細部詳細図',
  DP: '用排水系統図・基礎工詳細図・堤体平面図', DR: '排水装置図・堤体横断面図', DS: '構造物詳細図・堤体標準断面図', DT: '立坑仮設構造物詳細図',
  DU: '堤体上流面図', DW: '水替え工法図', EJ: '伸縮装置図', EW: '土工図', FB: '床組図', GA: '橋台構造一般図', GF: '基礎工一般図・基礎構造一般図',
  GP: '橋脚構造一般図', GS: '構造一般図・本体工一般図・特殊部構造図', GT: '立坑仮設構造物一般図', GV: '一般図・全体一般図', HR: '高欄防護柵図',
  IP: '交差点位置図', IW: '検査路図', JN: '継手詳細図', LC: '位置図', LH: '立坑位置図', LR: 'セグメント配置図', LS: '小構造物図・打設順序図',
  LT: '横構図', MC: '土積図', MG: '主げた図', MM: '主構図', NB: '遮音壁図', PF: '縦断図・一般縦断図', PL: '平面図・一般平面図・全体平面図',
  PR: '埋設物件平面図', PS: '管路部構造図', PV: '舗装工詳細図', RA: '橋台配筋図', RB: '配筋図・支保工詳細図・特殊部配筋図', RF: '基礎配筋図',
  RH: '立坑配筋図', RL: '二次覆工配筋図', RP: '橋脚配筋図', RR: 'セグメント配筋図', RS: '本体工補強鉄筋図', SH: '立坑構造一般図',
  SL: '床版図・系統図', SS: '標準横断図・標準断面図', ST: '応力図', SW: '対傾構図', TC: '仮設横断図', TF: '仮設全体縦断図',
  TL: '仮設全体平面図', TP: '全体図', TS: '仮設図・仮設構造図・仮設工詳細図', VP: '坑門工一般図', VS: '構造図・本体工詳細図・立坑全体一般図',
  WP: '施工要領図・防水工図',
};
// 地質・土質調査成果電子納品要領 R8.2 の第 3 編 (地質平面図)・第 4 編 (地質断面図) の表 (2026-08-27・09-04 の正誤表の後)
const GEO_KINDS: Record<string, string> = {
  GP: '地質平面図', GF: '地質縦断図', GC: '地質断面図', GH: '地質水平断面図', GT: '地質斜め断面図', GD: '地質展開図',
};
const CAD_LIFE: Record<string, string> = { S: '測量', D: '設計', C: '施工', M: '維持管理' };

/** 図面種類の名前。地質 (BORING の下) は地質の表を先に引く。無ければ '' */
export function cadKindName(kind: string, geology: boolean): string {
  return (geology && GEO_KINDS[kind]) || CAD_KINDS[kind] || (!geology && GEO_KINDS[kind]) || '';
}

/** 属性の欄に出す 1 行 (例「図面番号 001・設計 (D)・整理番号 0・平面図 (PL)・改訂履歴 1」)。名前が形に合わなければ '' */
export function cadNameLabel(file: string, geology: boolean): string {
  const n = cadName(file);
  if (!n) return '';
  const raster = CAD_RASTER_EXTS.has(n.ext);
  const kind = cadKindName(n.kind, geology);
  return '図面番号 ' + n.number + '・' + (CAD_LIFE[n.life] || n.life) + ' (' + n.life + ')・整理番号 ' + n.seq + '・' +
    (kind ? kind + ' (' + n.kind + ')' : '図面種類 ' + n.kind + ' (基準の表に無い略語)') + '・' +
    (raster && n.form === 'new' ? '改訂履歴またはラスタの番号 ' + n.rev : '改訂履歴 ' + n.rev + (n.rev === 'Z' ? ' (最終成果)' : '')) +
    (n.form === 'old' ? ' [旧基準の名前]' : '');
}
