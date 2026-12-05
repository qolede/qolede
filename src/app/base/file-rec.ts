// 【追加 0.408】読み込んだファイルの一覧の型と、ファイルの中身を取り出す fileOf。0.407 までは 02-app-state にあった
//   (状態の部品が表示の部品を読んでいたため、型を使いたいだけの所も表示の部品まで引き込んでいた)
import type { RecordItem } from '../11-file-types-records';
// -------------------------------------------------------------------------------------------------
// 【追加 0.331】型。読み込んだファイル (customPath は成果品の根からの道筋)
export type ScanFile = File & { customPath?: string; parsedDoc?: Document; xmlRoot?: string };   // parsedDoc: 管理 XML を読んだもの (読み込みの間だけ持つ)。xmlRoot: 【追加 0.938】XML の根の要素名 (大きくて読まなかったものは '#large')
/** ツリー・一覧の 1 件 (ファイルかフォルダ。type は image・pdf・cad・office・text・folder など) */
export interface FileRec {
  id: string; name: string; type: string; file: ScanFile | null; attrHtml: string; tooltip: string;
  hasRef: boolean; refFiles: string[]; smartLabel: string;
  group?: { key: string; values: string[] } | null;   // 分類表示モード用 (v0.95)
  fields?: [string, string][] | null;                // 管理項目一覧表用 (v0.98)
  title?: string;                                     // 表題 (v1.00)
  groupMembers?: string[];                            // 分類のまとまりに入るものの id
  attrs?: RecordItem[] | null;                        // 【追加 0.449】管理ファイルの項目 (attrHtml はここから作った HTML)
}
/** 縮小画像を作る予約 1 件 */
export interface ThumbTask { url: string | null; canvas: HTMLCanvasElement; fileData: FileRec; px: number; gen: number; }
// 【追加 0.386】ファイルの中身 (File)。フォルダの記録には無いので、無ければどのファイルかを出す
// (0.385 までは fileData.file! で「必ずある」として使い、無ければ分かりにくい例外になっていた)
export function fileOf(fd: FileRec): ScanFile {
  if (!fd.file) throw new Error('ファイルの中身がありません: ' + fd.name);
  return fd.file;
}
