// 同梱の外部部品を npm から読み、今までと同じ置き場所に載せる。【追加 0.303】
// 0.302 までは、どちらも HTML に埋め込んだスクリプト (script#qd-dompurify・script#qd-markdown-it) だった。
// 版は埋め込んでいたものと同じにして、package.json で固定している (更新するときは npm install で版を上げ、使用許諾の注釈も直す)。
//   DOMPurify 3.4.18 → window.EDelivViewer.DOMPurify (グローバルの window.DOMPurify には出さない)
//   markdown-it 14.3.3・markdown-it-cj-friendly 0.1.1・markdown-it-task-lists 2.1.1・markdown-it-footnote 4.0.0
//     → window.QdMarkdownIt = { MarkdownIt, cjFriendly, taskLists, footnote }
import DOMPurify from 'dompurify';
import MarkdownIt from 'markdown-it';
import cjFriendly from 'markdown-it-cj-friendly';
import taskLists from 'markdown-it-task-lists';
import footnote from 'markdown-it-footnote';

window.EDelivViewer = window.EDelivViewer || {};
window.EDelivViewer.DOMPurify = DOMPurify;
window.QdMarkdownIt = { MarkdownIt, cjFriendly, taskLists, footnote };
export {};
