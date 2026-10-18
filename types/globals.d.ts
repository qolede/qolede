// 型検査 (tools/typecheck.mjs) のための、ページの中で作るグローバルの宣言。
// window に後から足す名前 (EDelivViewer・currentCadRenderer など) は、ひとまず any にしておく。
interface Window { [name: string]: any; }
declare var pdfjsLib: any;

// vite.config.js の concatModules が作る仮想モジュール (0.291・0.292)
declare module 'virtual:qd-office-core' { export const OfficeCore: any; }
declare module 'virtual:qd-app' {}

// 起動画面のスクリプト (src/scripts/landing.js、クラシック) と、本体が window に載せる関数 (0.299)
declare const APP_VERSION: string;
declare const APP_UPDATED: string;
declare function jumpToFileName(fileName: string): void;
