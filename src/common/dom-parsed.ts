// 【追加 0.380】HTML を読み終えたら (DOMContentLoaded) 解決する。
// 本体のモジュールを、後ろにある大きな埋め込み (Office・PDFium のライブラリ) より先に動かすようにしたので、
// 埋め込みを読む所は、HTML を読み終えるまで待ってから読む (読みかけの埋め込みを読まないように)。
export function whenParsed(): Promise<void> {
  if (document.readyState !== 'loading') return Promise.resolve();
  return new Promise(res => document.addEventListener('DOMContentLoaded', () => res(), { once: true }));
}
