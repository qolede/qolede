// 【追加 0.563】エラーの種類。文言と name は Error と同じで、見分けるときだけ instanceof で見る。
//   UserError    利用者向け: 対応していない・大きすぎるなど、ファイルが壊れていなくても読めないとき
//   FormatError  形式の誤り: ファイルが壊れている、その形式ではない
//   内部のエラー (バグ) は今までどおり Error のまま。
// ほかの分野を import しない。Worker をまたぐとクラスは消えるので、またぐ所では kind ('user'・'format') を一緒に渡す (0.846)。
import { clipText } from './text-clip';   // 【追加 0.1971】
export class UserError extends Error {}   // 利用者向けの失敗
export class FormatError extends Error {}   // 形式の誤り

// 【追加 0.846】画面に出す失敗の文を、3 つの種類で揃える (リファクタリングの R8 の第 3 段)。
//   user      理由の文をそのまま出す (利用者向けに書いてある)。「できません」を含まない短い理由には、何を何できないかを頭に付ける
//   format    「ファイルが壊れているか、形式が違うようです」と添える
//   internal  利用者のせいにせず「ビューワの不具合かもしれません」と添える
// 【追加 0.848】決まり (リファクタリング提案 N5): 失敗を画面に出すときは、例外の文を直に足さず failText・failReason を通す。
//   種類を分けていない読み取り (PDF・柱状図・STEP・ファイル情報など) は、通すと壊れたファイルまで「不具合」と出るので、種類を付けてから移す。
export type ErrorKind = 'user' | 'format' | 'internal';

export function errorKind(e: unknown): ErrorKind {   // 誤りの種類 (user: 使う人への知らせ、format: 中身がおかしい、internal: そのほか)
  if (e instanceof UserError) return 'user';
  if (e instanceof FormatError) return 'format';
  const k = e && typeof e === 'object' ? (e as { kind?: unknown }).kind : undefined;
  return k === 'user' || k === 'format' ? k : 'internal';
}
/** Worker から届いた文と種類から、元の種類の分かる Error を作り直す */
export function errorWithKind(message: string, kind: unknown): Error {
  return kind === 'user' ? new UserError(message) : kind === 'format' ? new FormatError(message) : new Error(message);
}
/** 【追加 0.3751】catch で受けた値の message・name などを読む。0.3750 までは catch の変数が any 扱いで、e.message をそのまま
 *  読んでいた (useUnknownInCatchVariables を入れた。新しい書き方の 2 回目の K2)。Error でない物 (文字・null) なら undefined */
export function errProp(e: unknown, key: 'message' | 'name' | 'code' | 'svgzReason'): unknown {
  return e && typeof e === 'object' ? (e as Record<string, unknown>)[key] : undefined;
}
/** 【追加 0.3751】例外の message (無ければ undefined) */
export function errMessage(e: unknown): string | undefined {
  const m = errProp(e, 'message');
  return m === undefined || m === null ? undefined : String(m);
}
/** 【追加 0.3751】例外の name (無ければ undefined) */
export function errName(e: unknown): string | undefined {
  const n = errProp(e, 'name');
  return typeof n === 'string' ? n : undefined;
}
const messageOf = (e: unknown) => String((e && typeof e === 'object' && (e as { message?: unknown }).message) || (typeof e === 'string' ? e : '') || '').trim();   // 誤りの文 (無ければ空)
const core = (m: string) => m.replace(/。$/, '');   // 終わりの「。」を除く
/** 【追加 0.1971】知らせの括弧の中に入れる、失敗の文の先頭 max 字 (message が無ければ String(e)。fallback を渡せば、e が空のとき fallback)。0.1970 までは
 *  JPEG XL・JPEG XR・7z・画像の見分け・Office の簡易表示に同じ式 (e && e.message ? String(e.message).slice(0, n) : String(e)) の写しがあった (38 回目のレビュー RF2) */
export function errorDetail(e: unknown, max: number, fallback = ''): string {
  const m = e && typeof e === 'object' && (e as { message?: unknown }).message ? String((e as { message?: unknown }).message) : null;
  return m !== null ? clipText(m, max, '') : String(fallback ? e || fallback : e);
}
// 【追加 0.901】ファイルそのものを読めなくなった (移動・削除・変更・USB やネットワークが切れた) ときの例外か (0.877 のレビューの R4)
export function isGoneError(e: unknown): boolean {
  const name = e && typeof e === 'object' ? (e as { name?: unknown }).name : undefined;
  return name === 'NotReadableError' || name === 'NotFoundError';
}
/** 【追加 0.901】file の頭の 1 バイトを読んでみる。読めなくなっていれば、その例外を返す (読めれば null)。
 *  失敗の理由を自分では受け取れない表示 (PDF の中身の判定・動画・音声の要素) が、案内を出す前に確かめる (R4) */
export async function goneErrorOf(file: Blob): Promise<unknown> {
  try { await file.slice(0, 1).arrayBuffer(); return null; } catch (e) { return isGoneError(e) ? e : null; }
}
/** 失敗の理由の文 (種類ごとの言い回し) */
export function failReason(e: unknown): string {
  const m = messageOf(e), kind = errorKind(e);
  if (kind === 'user') return m ? (/[。)）]$/.test(m) ? m : m + '。') : '';
  const paren = m ? ' (' + core(m) + ')' : '';
  // 【追加 0.886】ファイルそのものを読めない (File.arrayBuffer などの NotReadableError・NotFoundError) ときは、ビューワの不具合とせず、
  // 移動・削除・変更を確かめてもらう文にする (外側の表示の 0.846 の扱いと同じ)。0.885 までは JPEG 2000 などの専用の catch を通ると
  // 「ビューワの不具合かもしれません」と出た (0.847 の追加レビューの JPEG 2000 読込不能の誤分類)
  if (isGoneError(e)) return 'ファイルが移動・削除・変更されたかもしれません' + paren + '。';
  return kind === 'format' ? 'ファイルが壊れているか、形式が違うようです' + paren + '。' : 'ビューワの不具合かもしれません' + paren + '。';
}
/** 「(what) を (act) できません。」+ 理由。user で理由の文が「できません」を含むときは理由だけ */
export function failText(what: string, e: unknown, act = '表示'): string {
  const head = what + 'を' + act + 'できません。';
  if (errorKind(e) === 'user' && /できません|開きません/.test(messageOf(e))) return failReason(e);
  return head + failReason(e);
}
