// 【追加 0.17112】成果品の中のファイルを道筋で引く (0.12291 までは formats/text/html-page にあった)。HTML のページ・青空文庫の挿絵で使う
import { AppState } from './app-state';

/* 成果品の中のファイルを道筋で引く (大文字・小文字の違いは許す。Windows で作った成果品の参照のため) */
export function findDeliveryFile(path: string): { id: string; file: File } | null {
  const pick = (i: number | undefined) => {   // 番号のファイルを、番号と中身の組にする (無ければ null)
    const f = i !== undefined && i >= 0 ? AppState.files[i] : null;
    return f && f.file ? { id: String(f.id), file: f.file as File } : null;
  };
  const hit = pick(AppState.fileIdMap.get(path));
  if (hit) return hit;
  const w = path.toLowerCase();
  return pick(AppState.files.findIndex(f => String(f.id).toLowerCase() === w));
}
