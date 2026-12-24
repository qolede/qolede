// 【追加 0.408】読み込んだファイルの一覧の型と、ファイルの中身を取り出す fileOf。0.407 までは 02-app-state にあった
//   (状態の部品が表示の部品を読んでいたため、型を使いたいだけの所も表示の部品まで引き込んでいた)
import type { RecordItem } from '../delivery/file-kinds';
// -------------------------------------------------------------------------------------------------
// 【追加 0.331】型。読み込んだファイル (customPath は成果品の根からの道筋)
export type ScanFile = File & { customPath?: string; xmlRoot?: string; scanIdx?: number; xmlProfile?: number };   // scanIdx・xmlProfile: 【変更 0.11241】後の走査が使う管理 XML の番号 (部品の会での番号) と種類 (読み込みの間だけ持つ)。xmlRoot: 【追加 0.938】XML の根の要素名 (大きくて読まなかったものは '#large')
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
export interface ThumbTask {
  url: string | null; canvas: HTMLCanvasElement; fileData: FileRec; px: number; gen: number;
  cadDoc?: Promise<unknown>;   // 【追加 0.2081】先に始めた図面の読み取り (shell/thumbnails の CadThumbAhead)
  cadSlot?: string;            // 【追加 0.2081】その読み取りを取り消す枠の名前
}
// 【追加 0.386】ファイルの中身 (File)。フォルダの記録には無いので、無ければどのファイルかを出す
// (0.385 までは fileData.file! で「必ずある」として使い、無ければ分かりにくい例外になっていた)
export function fileOf(fd: FileRec): ScanFile {
  if (!fd.file) throw new Error('ファイルの中身がありません: ' + fd.name);
  return fd.file;
}
// 【追加 0.1040】管理ファイルに書かれているのに成果品に無いファイルの行の材料 (中身は無い。ツリー・一覧に「ファイルなし」で出すためだけ)。
// FileRec にするときは file を null にし、type を 'missing' にする (delivery/folder-scan)
const MISSING = Symbol('missing');
export function missingScanFile(name: string, customPath: string): ScanFile {   // 見つからなかったファイルの代わりの記録 (大きさ 0・印つき) を作る
  return { name, customPath, size: 0, lastModified: 0, [MISSING]: true } as unknown as ScanFile;
}
export function isMissingScanFile(f: unknown): boolean {   // missingScanFile で作った記録か
  return !!f && typeof f === 'object' && (f as Record<symbol, unknown>)[MISSING] === true;
}
