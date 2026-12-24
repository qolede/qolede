// =================================================================================================
// 【追加 0.1215】DWG のファイルの情報を属性の欄に出す (DwgInfo)。
//   ・図面のプロパティ (AcDb:SummaryInfo、R2004 から): 表題・件名・作成者・キーワード・コメント・最終保存者・改訂番号・カスタム
//   ・作成日時・更新日時・編集時間 (R2004 からは SummaryInfo、R2000 以前はヘッダーの変数)
//   ・保存したアプリ (AcDb:AppInfo) と図面の単位 ($INSUNITS、R2000 から)
//   読み取りは cad-engine/dwg-info (LibreDWG の summaryinfo.spec・appinfo.spec の並び)。描く前 (preview-strategies) に呼ぶ
// =================================================================================================
import type { CadDocument } from '../../../cad-engine/index';
import { escapeHtml } from '../../base/prelude';

const row = (tag: string, val: string) => '<div class="attr-row"><span class="attr-tag">' + escapeHtml(tag) + '</span> ' + escapeHtml(val) + '</div>';   // 属性の行の HTML

/** $INSUNITS の名前 (DXF Reference の表) */
const UNITS = ['単位なし', 'インチ', 'フィート', 'マイル', 'ミリメートル', 'センチメートル', 'メートル', 'キロメートル', 'マイクロインチ', 'ミル',
  'ヤード', 'オングストローム', 'ナノメートル', 'ミクロン', 'デシメートル', 'デカメートル', 'ヘクトメートル', 'ギガメートル', '天文単位', '光年', 'パーセク',
  '米国測量フィート', '米国測量インチ', '米国測量ヤード', '米国測量マイル'];

const pad = (n: number) => String(n).padStart(2, '0');   // 2 桁の数の字
/** ユリウス日を「年-月-日 時:分」に。local = その PC の時刻のまま (SummaryInfo・R14 までのヘッダー)、そうでなければ世界時をこの PC の時刻に直す */
export function julianText(jd: number, local: boolean): string {
  if (!(jd > 2e6 && jd < 3e6)) return '';
  const d = new Date(Math.round((jd - 2440587.5) * 864e5));
  if (local) return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
/** 編集時間 (日) を「時間・分」に */
export function editText(days: number): string {
  const min = Math.round(days * 1440);
  if (!(min >= 0)) return '';
  return min >= 60 ? Math.floor(min / 60) + ' 時間 ' + (min % 60) + ' 分' : min > 0 ? min + ' 分' : '1 分未満';   // 【変更 0.4612】30 秒未満は「0 分」と出していた
}

export const DwgInfo = {
  // DWG の情報 (版・作ったソフト・単位・保存した日時など) を情報の欄の行 (HTML) にする
  rows(doc: CadDocument): string {
    const info = doc._dwgInfo;
    const h: any = doc.header();
    const get = (k: string) => (h && typeof h.variable === 'function' ? h.variable(k) : h && (h.variables || h)[k]);   // ヘッダーの変数を引く
    let out = '';
    if (info) {
      // 版の文字にアプリの名前が入っているときは重ねない (ODA の「Teigha®」と「Teigha(R) 4.3.2.0」)
      const base = (x: string) => x.replace(/®|\(R\)/g, '').trim().toLowerCase();
      const app = info.app && info.appVersion && base(info.appVersion).startsWith(base(info.app)) ? info.appVersion : [info.app, info.appVersion].filter(Boolean).join(' ');
      if (app) out += row('保存したアプリ', app);
      const text: Array<[keyof typeof info, string]> = [['title', '表題'], ['subject', '件名'], ['author', '作成者'], ['keywords', 'キーワード'],
        ['comments', 'コメント'], ['lastSavedBy', '最終保存者'], ['revision', '改訂番号'], ['hyperlinkBase', 'ハイパーリンクの基点']];
      for (const [k, tag] of text) { const v = info[k]; if (typeof v === 'string' && v) out += row(tag, v); }
      for (const [tag, val] of info.custom || []) out += row(tag || '(名前なし)', val);
    }
    // 日時: R2004 からは図面のプロパティ (その PC の時刻)。無ければヘッダーの変数 (R2000 は世界時、R13・R14 はその PC の時刻)
    const num = (v: unknown) => (v === undefined || v === null || v === '' ? NaN : Number(v));
    const cre = info?.created ? julianText(info.created, true)
      : (Number.isFinite(num(get('$TDUCREATE'))) ? julianText(num(get('$TDUCREATE')), false) : julianText(num(get('$TDCREATE')), true));
    const upd = info?.updated ? julianText(info.updated, true)
      : (Number.isFinite(num(get('$TDUUPDATE'))) ? julianText(num(get('$TDUUPDATE')), false) : julianText(num(get('$TDUPDATE')), true));
    if (cre) out += row('作成日時', cre);
    if (upd) out += row('更新日時', upd);
    if (info && info.editDays !== undefined && info.editDays > 0) out += row('編集時間', editText(info.editDays));
    const iu = num(get('$INSUNITS'));
    if (Number.isInteger(iu) && UNITS[iu]) out += row('図面の単位', UNITS[iu] + ' ($INSUNITS ' + iu + ')');
    return out;
  }
};
