// 型検査のための、ページの中で作るグローバルの宣言。
// 【変更 0.304】window に後から足す名前を 1 つずつ宣言した (0.303 までは window のどの名前も any にしていた)。
// window に新しい名前を足すときは、ここにも足す。
interface Window {
  /** 外に出す窓口 (本体・サニタイザ・DOMPurify)。src/app/shell/dynamic-clicks.ts・src/common/sanitize.ts・src/common/vendor.ts */
  EDelivViewer: any;
  /** いま表示している図面の描き手 (src/entry/globals.ts で null にする) */
  currentCadRenderer: import('../src/app/formats/cad/cad-renderer').CadRenderer | null;
  /** Vite が組み立てた Worker (src/entry/cad-main.ts・tiff-main.ts) */
  QdCadWorker: new () => Worker;
  QdTiffWorker: new () => Worker;
  /** 【追加 0.2161】JPEG XL の復号の Worker (src/entry/tiff-main.ts) */
  QdJxlWorker?: new () => Worker;
  /** markdown-it と追加部品 (src/common/vendor.ts) */
  QdMarkdownIt: { MarkdownIt: any; cjkFriendly: any; taskLists: any; footnote: any };
  /** PDF の描画 (src/pdfium/loader.ts。pdf.js と同じ形の窓口) */
  QdPdfium: any;
  pdfjsLib: any;
  ensurePdfJs: () => Promise<any>;
  createPdfWorker: () => any;
  disposePdfWorker: (w?: any) => void;
  PdfCMapReaderFactory: any;
  /** 本体が window に載せる関数 (src/app/shell/start.ts) */
  jumpToFileName: (fileName: string) => void;
  resetImageTransform: () => void;
  /** 自動の確かめ用の入口 (?test を付けて開いたとき。src/app/shell/start.ts) */
  QoledeTest: any;
  /** モジュールの下調べ用 (src/entry/probe.ts) */
  __qdProbe: any;
  /** フォルダを選ぶ (File System Access API。TypeScript の dom の型に無い) */
  showDirectoryPicker?: (options?: any) => Promise<any>;
  /** 【追加 0.1811】本体が動き出す前に押された「電子成果品フォルダを開く」「ZIP を開く」(src/scripts/landing.js が作り、src/app/shell/start.ts が受け取る) */
  QdEarlyFolder?: { ready: boolean; pick: Promise<any> | null; folderAt: number; zipAt: number; recent?: { at: number; i: number; name: string } | null;
    /** 【追加 0.2701】本体が動き出す前に起動画面へ落とした物 (drop の処理の中で取り出したもの) */
    drop?: { count: number; entry: any; file: File | null; handle: Promise<any> | null } | null };   // 【変更 0.1821】recent = 押した仮の履歴の行
}
declare var pdfjsLib: any;

// vite.config.js の concatModules が作る仮想モジュール (0.291・0.292)
declare module 'virtual:qd-office-core' { export const OfficeCore: any; }
declare module 'virtual:qd-app' {}

// 型の宣言を持たない npm の部品 (src/common/vendor.ts。【追加 0.330】中身は window.QdMarkdownIt から any で使う)
declare module 'markdown-it' { const MarkdownIt: any; export default MarkdownIt; }
declare module 'markdown-it-task-lists' { const taskLists: any; export default taskLists; }
declare module 'markdown-it-footnote' { const footnote: any; export default footnote; }

// 本体が window に載せる関数 (0.299)。起動画面のスクリプトの版番号 (APP_VERSION・APP_UPDATED) は app-version.d.ts (0.363)
declare function jumpToFileName(fileName: string): void;

// 【追加 0.370】clearTimeout・clearInterval は null も受ける (ブラウザは何もしない)。タイマーの控えを「無いときは null」にしているため
declare function clearTimeout(id: number | null | undefined): void;
declare function clearInterval(id: number | null | undefined): void;
// 【追加 0.1193】common/sevenz.ts が ?raw で読む 7z の部品 (rust/sevenz)。組み立てた JS の検査 (vite/client の型が無い) でも引けるように
declare module '*/sevenz.wasm.gz.b64.txt?raw' { const b64: string; export default b64; }
// 【追加 0.1713】formats/media/mpeg1.ts が ?raw で読む MPEG-1 の部品 (rust/mpeg1)
declare module '*/mpeg1.wasm.gz.b64.txt?raw' { const b64: string; export default b64; }
// 【追加 0.1591】common/kernels.ts が ?raw で読む計算の芯 (rust/kernels、gzip にしない base64)
declare module '*/kernels.wasm.b64.txt?raw' { const b64: string; export default b64; }
// 【追加 0.1811】?pack で読む同梱の部品 (tools/pack-plugin.mjs)。文字を返す関数になる
declare module '*?pack' { const text: () => Promise<string>; export default text; }
