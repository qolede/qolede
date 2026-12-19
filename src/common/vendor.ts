// 同梱の外部部品を npm から読み、今までと同じ置き場所に載せる。【追加 0.303】
// 0.302 までは、どちらも HTML に埋め込んだスクリプト (script#qd-dompurify・script#qd-markdown-it) だった。
// 版は埋め込んでいたものと同じにして、package.json で固定している (更新するときは npm install で版を上げ、使用許諾の注釈も直す)。
//   DOMPurify 3.5.1 → window.EDelivViewer.DOMPurify (グローバルの window.DOMPurify には出さない)
//   【削除 0.10001】markdown-it 15.1.0・markdown-it-cjk-friendly 3.0.0・markdown-it-task-lists 2.1.1・markdown-it-footnote 4.1.0
//     (window.QdMarkdownIt、0.303〜0.9992)。Markdown は rust/md (comrak) の WebAssembly で整形する (formats/text/md-render.ts)
import DOMPurify from 'dompurify';

window.EDelivViewer = window.EDelivViewer || {};
window.EDelivViewer.DOMPurify = DOMPurify;
export {};
