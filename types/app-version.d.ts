// 起動画面のスクリプト (src/scripts/landing.js、クラシック) が置く版番号。本体のモジュールから読む (0.299、0.363 に globals.d.ts から分けた)。
// tools/typecheck.mjs のつないだ検査では landing.js そのものが const を持つので、このファイルは入れない (重なって 2 件になっていた)。
declare const APP_VERSION: string;
declare const APP_UPDATED: string;
