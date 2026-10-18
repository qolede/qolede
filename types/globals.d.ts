// 型検査 (tools/typecheck.mjs) のための、ページの中で作るグローバルの宣言。
// window に後から足す名前 (EDelivViewer・currentCadRenderer など) は、ひとまず any にしておく。
interface Window { [name: string]: any; }
declare var pdfjsLib: any;
