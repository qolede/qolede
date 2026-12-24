// 【追加 0.1811】同梱の部品の文字 (Brotli + base64、【変更 0.9712】0.9711 までは gzip + base64) を、HTML の <script type="application/octet-stream" id="qd-pack-<名前>"> から読む。
// ソースの `import x from '…?pack'` が、組み立てでここを呼ぶ関数になる (tools/pack-plugin.mjs)。
// 部品は本体のスクリプトの後ろに置くので、起動の直後 (HTML を読み終える前) に呼ばれたときは、読み終えるのを待つ。
// ほかの分野を import しない。

function find(name: string): HTMLElement | null {   // 同梱の部品の入った要素を名前で引く (ページが無い・要素が無いときは null)
  return typeof document === 'undefined' ? null : document.getElementById('qd-pack-' + name);
}

/** 部品の文字を返す。見つからなければ失敗にする */
export async function packText(name: string): Promise<string> {
  let el = find(name);
  if (!el && typeof document !== 'undefined' && document.readyState === 'loading') {
    await new Promise<void>(res => document.addEventListener('DOMContentLoaded', () => res(), { once: true }));
    el = find(name);
  }
  if (!el) throw new Error('同梱の部品 (' + name + ') が見つかりません。');
  return el.textContent || '';
}
