// 【追加 0.1249】後始末を using で漏れなく (検討 modern-js-1206 の J10)。Chrome・Edge 134 から使える明示的な資源の管理
// (using 宣言・Symbol.dispose)。using で受けた値は、ブロックを抜けるとき (return・例外も) に [Symbol.dispose]() が呼ばれる。
// try { … } finally { URL.revokeObjectURL(url) } と同じだが、作った所で後始末も決まるので、finally の書き忘れ・別の道での漏れが無い。
//   using tmp = blobUrl(blob);    … tmp.url を使う …   (抜けると revokeObjectURL)
//   using own = ownedUrl(url);    既にある Blob URL をこのブロックで手放す
//   using w = ownedWorker(new Worker(…));   抜けると terminate
// 使い終わりがブロックの外 (画像の読み込みの後・印刷の後など) の Blob URL は、今までどおり各所が後で手放す。

/** Blob から Blob URL を作り、ブロックを抜けるときに手放す */
export function blobUrl(blob: Blob): { readonly url: string } & Disposable {
  return ownedUrl(URL.createObjectURL(blob));
}
/** 作ってある Blob URL を、ブロックを抜けるときに手放す */
export function ownedUrl<U extends string>(url: U): { readonly url: U } & Disposable {
  return { url, [Symbol.dispose]() { URL.revokeObjectURL(url); } };
}
/** Worker を、ブロックを抜けるときに止める */
export function ownedWorker<W extends { terminate(): void }>(worker: W): { readonly worker: W } & Disposable {
  return { worker, [Symbol.dispose]() { worker.terminate(); } };
}
/**
 * Blob を名前を付けて保存させる (a 要素の download)。Blob URL は 1 秒後に手放す (すぐ手放すと保存が始まる前に消えることがある)。
 * 0.1248 までは同じ 6 行が 9 か所にあった
 */
export function downloadBlob(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
