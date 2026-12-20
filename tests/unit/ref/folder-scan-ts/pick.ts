// 【追加 0.11311】0.11291 までの folder-scan.ts の pickXmlTargetHints (同じ名前のファイルが複数あるとき記録の付く先を選ぶ)。凍結した控え。
// 書き換えたのは、成果品の数 (AppState.deliveryRoots.length >= 2) と成果品の引き (deliveryOfPath) を引数にしたことだけ。
// いまは rust/kernels の scan_meta.rs の scan_pick (tests/unit/wasm-kernels-pick.test.ts が突き合わせる)
export interface PickFile { name: string; customPath?: string | null; delivery?: string }
export function pickXmlTargetHints<T extends PickFile>(cands: T[], xmlDirLower: string, folderLower: string, hintsOf: (() => string[]) | null, xmlDelivery: string | undefined, relPath = '', multi = false): T | null | undefined {
  if (xmlDelivery !== undefined && multi) {
    cands = cands.filter(c => c.delivery === xmlDelivery);
    if (!cands.length) return null;
  }
  const lp = (c: T) => (c.customPath || c.name).toLowerCase();
  if (relPath.includes('/')) {
    const hit = cands.filter(c => lp(c).endsWith('/' + relPath));
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) cands = hit;
  }
  if (cands.length === 1) return cands[0];
  let pool = cands.filter(c => lp(c).startsWith(xmlDirLower));
  if (!pool.length) pool = cands;
  if (pool.length > 1 && hintsOf) {
    const hints = hintsOf();
    if (hints.length) {
      const h = pool.filter(c => hints.some(x => lp(c).includes(x)));
      if (h.length) pool = h;
    }
  }
  return pool.find(c => lp(c).includes('/' + folderLower + '/')) || pool[0];
}
