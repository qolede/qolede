// =================================================================================================
// 【追加 0.12371】TeX の文書・DVI が使うファイル (\input・\includegraphics・DVI の画像) を、成果品の中から探す。
// 書かれた道筋は文書のあるフォルダから解く。拡張子が無ければ補い、道筋の所に無ければ (\graphicspath など)、文書のフォルダの下の同じ名前のものを使う。
// =================================================================================================
import { AppState } from '../../base/app-state';
import { findDeliveryFile } from '../../base/delivery-file';

// 見つけたファイル (目録の中の名前と中身)
export type FoundFile = { id: string; file: File };
export const RASTER_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'];   // ブラウザーが描ける図
const EXT = /\.([a-z0-9]+)$/i;
const dirOf = (id: string) => id.slice(0, id.lastIndexOf('/') + 1);   // フォルダの道筋 (末尾は /)

function join(dir: string, rel: string): string | null {   // dir から見た rel の道筋 (. と .. を解く。成果品の外なら null)
  const out = dir.split('/').filter(Boolean);
  for (const p of rel.replaceAll('\\', '/').split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') { if (!out.length) return null; out.pop(); } else out.push(p);
  }
  return out.join('/');
}
/* 文書 id が書いた名前 name のファイル。exts は拡張子の候補 (無いときに補う・別の拡張子の同じ図を探す) */
export function findTexFile(id: string, name: string, exts: string[]): FoundFile | null {
  const dir = dirOf(id), rel = name.trim().replace(/^"|"$/g, '');
  if (!rel || /^[a-z]+:/i.test(rel)) return null;
  const own = (EXT.exec(rel) || [])[1]?.toLowerCase();
  const stem = own ? rel.slice(0, -own.length - 1) : rel;
  const names = [...(own && exts.includes(own) ? [rel] : []), ...exts.flatMap(e => [stem + '.' + e, ...(own ? [rel + '.' + e] : [])])];
  for (const n of names) {
    const p = join(dir, n), f = p && findDeliveryFile(p);
    if (f) return f;
  }
  const want = new Set(names.map(n => n.replaceAll('\\', '/').split('/').pop()!.toLowerCase())), low = dir.toLowerCase();
  const hit = AppState.files.find(f => {
    if (!f?.file) return false;
    const k = String(f.id).toLowerCase();
    return k.startsWith(low) && want.has(k.slice(k.lastIndexOf('/') + 1));
  });
  return hit ? { id: String(hit.id), file: hit.file as File } : null;
}
/* fromId の文書から toId のファイルへの相対の道筋 (URL の形)。同じ成果品の中なので必ず書ける */
export function relativeUrl(fromId: string, toId: string): string {
  const a = fromId.split('/').slice(0, -1), b = toId.split('/');
  let n = 0;
  while (n < a.length && n < b.length - 1 && a[n] === b[n]) n++;
  return [...a.slice(n).map(() => '..'), ...b.slice(n).map(encodeURIComponent)].join('/');
}
