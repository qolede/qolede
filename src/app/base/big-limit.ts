// 【追加 0.2871】大きなファイルの「開く」を押したかで変わる上限 (shell/big-file の BigFile が押したファイルを入れる)。
//   深い所 (TIFF の判定・復号の入口) が画面の部品を読まずに上限を引けるよう、ここは上限の台帳だけを読む (Worker の試験からも読める)
import { CAD_FILE_BYTES, CAD_FILE_MAX_BYTES, OFFICE_FILE_BYTES, OFFICE_FILE_MAX_BYTES, TIFF_FILE_BYTES, TIFF_FILE_MAX_BYTES } from '../../common/limits';

export type BigKind = 'cad' | 'tiff' | 'office';   // 大きさの上限を持つ形式の区分
/** ふだんの上限 (soft) と、「開く」を押したときの上限 (hard) */
export const BIG_LIMITS: Record<BigKind, { soft: number; hard: number }> = {
  cad: { soft: CAD_FILE_BYTES, hard: CAD_FILE_MAX_BYTES },
  tiff: { soft: TIFF_FILE_BYTES, hard: TIFF_FILE_MAX_BYTES },
  office: { soft: OFFICE_FILE_BYTES, hard: OFFICE_FILE_MAX_BYTES },
};
/** 「開く」を押したファイルの中身 */
export const bigOpened: Record<BigKind, WeakSet<Blob>> = { cad: new WeakSet(), tiff: new WeakSet(), office: new WeakSet() };
/** 中身 (Blob) から読むときの上限 (押したものは hard)。一覧の縮小画像など、押していないものは soft のまま */
export function bigLimitOf(kind: BigKind, blob: Blob): number { return bigOpened[kind].has(blob) ? BIG_LIMITS[kind].hard : BIG_LIMITS[kind].soft; }
