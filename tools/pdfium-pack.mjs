// 【追加 0.1061】PDFium の埋め込み (src/vendor/packs/qd-pdfium-pack.b64) の中の Worker の「Qolédé の部分」を、
// src/pdfium/worker-glue.ts (JS に直したもの) と入れ替える。0.1060 までは、この部分 (PDFium に頼む仕事の一覧: open・render・meta など) は
// 埋め込みの中にしか無く、直すには埋め込みを手で開くしかなかった。
//
//   node tools/pdfium-pack.mjs            埋め込みの Qolédé の部分を src/pdfium/worker-glue.ts (JS に直したもの) に入れ替えて書き直す
//   node tools/pdfium-pack.mjs --check    入れ替え済みか (埋め込みの中と worker-glue.ts を JS に直したものが同じか) だけを見る。違えば 1 で終わる
//   node tools/pdfium-pack.mjs --extract  埋め込みの Qolédé の部分を worker-glue.extracted.js に書き出す (食い違いを調べるとき)
//   node tools/pdfium-pack.mjs --runtime  【追加 0.1130】PDFium 本体 (pdfium-worker.js の MARK より前と pdfium.wasm) を
//                                         node_modules の @embedpdf/engine-runtime-wasm32 から作り直し、Qolédé の部分も入れ替える
//
// 中身: [見出しの長さ 4 バイト LE][見出し JSON {名前: {o, n}}][部品の本文をつなげたもの] を Brotli で縮めて base64 (1 行。tools/pack-codec.mjs。0.9711 までは gzip)。
// 部品は pdfium-worker.js (@embedpdf/engine-runtime-wasm32 の glue + Qolédé の部分)・pdfium.wasm・同梱の書体 2 つ。
// 【変更 0.1130】0.1129 までは @embedpdf/pdfium 2.15.1 (MIT)。--runtime のとき以外は、MARK より前と、ほかの部品には触らない。
// 【変更 0.1242】Qolédé の部分は TypeScript (src/pdfium/worker-glue.ts) にした。ここで TypeScript 5.9 (devDependencies の ts5) の
//   transpileModule で JS に直してから入れる・比べる (型を消すだけ。注釈は残る)。--extract は worker-glue.extracted.js に書き出す。
//   worker-glue.ts の FnName (使う関数の名前) と下の SIG (cwrap で包む関数) が同じかも確かめる。
import fs from 'node:fs';
import { decodePack, encodePack } from './pack-codec.mjs';   // 【変更 0.9712】gzip → Brotli
import ts from 'ts5';

// 埋め込みの置き場、Qolédé の部分の TypeScript、--extract の書き出し先、埋め込みの中の Worker の部品の名前
const PACK = 'src/vendor/packs/qd-pdfium-pack.b64';
const GLUE = 'src/pdfium/worker-glue.ts';
const EXTRACTED = 'src/pdfium/worker-glue.extracted.js';
const NAME = 'pdfium-worker.js';
const MARK = '\n// ================================================================================================\n// Qolédé: PDFium を動かす Worker';
const mode = process.argv[2] || '';

// 埋め込みを開いて見出しを読み、部品ごとの本文を取り出せるようにする
const u8 = decodePack(fs.readFileSync(PACK, 'utf8'));
const hl = u8.readUInt32LE(0);
const head = JSON.parse(u8.subarray(4, 4 + hl).toString('utf8'));
const names = Object.keys(head);
const part = (n) => u8.subarray(4 + hl + head[n].o, 4 + hl + head[n].o + head[n].n);   // 部品 n の本文
const script = part(NAME).toString('utf8');
const at = script.indexOf(MARK);
if (at < 0) { console.error(NAME + ' に Qolédé の部分の目印がありません'); process.exit(1); }
let before = script.slice(0, at + 1);
const glueNow = script.slice(at + 1);
const replaced = {};   // 部品の名前 → 新しい中身 (--runtime)

// 【追加 0.1130】@embedpdf/engine-runtime-wasm32 (Apache-2.0) の Emscripten の glue を、Worker の古い書き方 (ES モジュールでない) に
// 直して前に置く。import.meta.url は blob: の Worker では基準にならないので self.location に、wasm の場所は名前だけに
// (wasmBinary で渡すので取りには行かない)。関数は Qolédé が使うものだけを cwrap で包む (型は @embedpdf/engine-runtime 3.8.0 の表から。3.6.0 から使う関数の型は変わらない)。
const RT = 'node_modules/@embedpdf/engine-runtime-wasm32';
// Qolédé が cwrap で包む PDFium の関数と、その引数と戻り値の型 (worker-glue.ts の FnName と同じ名前の組)
const SIG = {
  EPDFAnnot_GenerateFormFieldAP: [["number"], "boolean"],
  EPDFForm_CloseModel: [["number"], null],
  EPDFForm_GetNeedAppearances: [["number"], "boolean"],
  EPDFForm_LoadModel: [["number"], "number"],
  FPDFAnnot_GetSubtype: [["number"], "number"],
  FPDFPage_CloseAnnot: [["number"], null],
  FPDFPage_GetAnnot: [["number","number"], "number"],
  FPDFPage_GetAnnotCount: [["number"], "number"],
  FORM_OnAfterLoadPage: [["number","number"], null],
  FORM_OnBeforeClosePage: [["number","number"], null],
  FPDFAction_GetDest: [["number","number"], "number"],
  FPDFAction_GetType: [["number"], "number"],
  FPDFBitmap_Create: [["number","number","number"], "number"],
  FPDFBitmap_Destroy: [["number"], null],
  FPDFBitmap_FillRect: [["number","number","number","number","number","number"], "boolean"],
  FPDFBitmap_GetBuffer: [["number"], "number"],
  FPDFBitmap_GetStride: [["number"], "number"],
  FPDFAttachment_GetFile: [["number","number","number","number"], "boolean"],
  FPDFAttachment_GetName: [["number","number","number"], "number"],
  FPDFAttachment_GetStringValue: [["number","string","number","number"], "number"],
  FPDFBookmark_GetAction: [["number"], "number"],
  FPDFBookmark_GetDest: [["number","number"], "number"],
  FPDFBookmark_GetFirstChild: [["number","number"], "number"],
  FPDFBookmark_GetNextSibling: [["number","number"], "number"],
  FPDFBookmark_GetTitle: [["number","number","number"], "number"],
  FPDFDOC_ExitFormFillEnvironment: [["number"], null],
  FPDFDOC_InitFormFillEnvironment: [["number","number"], "number"],
  FPDFDest_GetDestPageIndex: [["number","number"], "number"],
  FPDFDoc_GetAttachment: [["number","number"], "number"],
  FPDFDoc_GetAttachmentCount: [["number"], "number"],
  FPDFDoc_GetPageMode: [["number"], "number"],
  FPDFText_ClosePage: [["number"], null],
  FPDFText_CountChars: [["number"], "number"],
  FPDFText_CountRects: [["number","number","number"], "number"],
  FPDFText_GetRect: [["number","number","number","number","number","number"], "boolean"],
  FPDFText_GetText: [["number","number","number","number"], "number"],
  FPDFText_LoadPage: [["number"], "number"],
  FPDF_CloseDocument: [["number"], null],
  FPDF_ClosePage: [["number"], null],
  FPDF_FFLDraw: [["number","number","number","number","number","number","number","number","number"], null],
  FPDF_GetDocPermissions: [["number"], "number"],
  FPDF_GetFileVersion: [["number","number"], "boolean"],
  FPDF_GetFormType: [["number"], "number"],
  FPDF_GetLastError: [[], "number"],
  FPDF_GetMetaText: [["number","string","number","number"], "number"],
  FPDF_GetPageCount: [["number"], "number"],
  FPDF_GetPageHeightF: [["number"], "number"],
  FPDF_GetPageWidthF: [["number"], "number"],
  FPDF_GetSecurityHandlerRevision: [["number"], "number"],
  FPDF_InitLibrary: [[], null],
  FPDF_LoadMemDocument: [["number","number","string"], "number"],
  FPDF_LoadPage: [["number","number"], "number"],
  FPDF_PageToDevice: [["number","number","number","number","number","number","number","number","number","number"], "boolean"],
  FPDF_RemoveFormFieldHighlight: [["number"], null],
  FPDF_RenderPageBitmap: [["number","number","number","number","number","number","number","number"], null],
  FPDF_SetSystemFontInfo: [["number"], null]
};
// --runtime: Emscripten の glue を ES モジュールでない形に直し、関数を cwrap で包む init (self.QdPdfiumInit) を後ろに足した文字を返す
function runtimePrelude() {
  const pkg = JSON.parse(fs.readFileSync(RT + '/package.json', 'utf8'));
  let js = fs.readFileSync(RT + '/lib/embedpdf.browser.js', 'utf8');
  const swap = (from, to, n) => {
    const k = js.split(from).length - 1;
    if (k !== n) { console.error('embedpdf.browser.js の「' + from + '」が ' + k + ' か所 (' + n + ' か所のはず)。版が変わった?'); process.exit(1); }
    js = js.split(from).join(to);
  };
  swap('new URL("embedpdf.wasm",import.meta.url).href', '"embedpdf.wasm"', 1);
  swap('import.meta.url', '(self.location?self.location.href:"")', 1);
  swap('export default createPdfRuntimeWasm;', '', 1);
  if (/^\s*(import|export)\s/m.test(js) || /\bimport\s*\(/.test(js)) { console.error('embedpdf.browser.js に import・export が残っている'); process.exit(1); }
  return '/*! ' + pkg.name + ' ' + pkg.version + ' (Apache-2.0) — PDFium (BSD-3-Clause / Apache-2.0) ほか。Qolédé 用に ES モジュールの書き方を外した。 */\n' + js +
    '\nconst functions = ' + JSON.stringify(SIG, null, 1) + ';\n' +
    'async function init(o) {\n' +
    '  const pdfium = await createPdfRuntimeWasm({ wasmBinary: new Uint8Array(o.wasmBinary), locateFile: (p) => p });\n' +
    '  const module = { pdfium };\n' +
    '  for (const k in functions) module[k] = pdfium.cwrap(k, functions[k][1], functions[k][0]);\n' +
    '  return module;\n' +
    '}\n' +
    'self.QdPdfiumInit = init;\n\n';
}
if (mode === '--runtime') {
  before = runtimePrelude();
  replaced['pdfium.wasm'] = fs.readFileSync(RT + '/lib/embedpdf.wasm');
}

if (mode === '--extract') { fs.writeFileSync(EXTRACTED, glueNow); console.log(EXTRACTED + ' に書き出した (' + glueNow.length + ' 文字)'); process.exit(0); }
const glueTs = fs.readFileSync(GLUE, 'utf8');
// 【追加 0.1242】FnName と SIG の名前が同じか (片方だけ足すと、型は通っても Worker で関数が無い・包んだのに使わない、になる)
const fnName = /type FnName =([\s\S]*?);/.exec(glueTs);
const typed = fnName ? [...fnName[1].matchAll(/'([A-Za-z_]+)'/g)].map(m => m[1]).sort() : [];
const sigNames = Object.keys(SIG).sort();
if (typed.join() !== sigNames.join()) {
  console.error(GLUE + ' の FnName と SIG の名前が違う: FnName だけ ' + typed.filter(n => !sigNames.includes(n)).join('・') + ' / SIG だけ ' + sigNames.filter(n => !typed.includes(n)).join('・'));
  process.exit(1);
}
const tr = ts.transpileModule(glueTs, { fileName: 'worker-glue.ts', reportDiagnostics: true,
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: false, newLine: ts.NewLineKind.LineFeed } });
if (tr.diagnostics && tr.diagnostics.length) { console.error(GLUE + ' を JS に直せない: ' + tr.diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join(' / ')); process.exit(1); }
if (/^\s*(import|export)\s/m.test(tr.outputText)) { console.error(GLUE + ' に import・export がある (クラシックなスクリプトのまま書く)'); process.exit(1); }
const glue = tr.outputText;
if (mode === '--check') {
  if (glue === glueNow) { console.log('埋め込みの Qolédé の部分は ' + GLUE + ' (JS に直したもの) と同じ'); process.exit(0); }
  console.error('埋め込みの Qolédé の部分が ' + GLUE + ' と違う。node tools/pdfium-pack.mjs で入れ替える'); process.exit(1);
}
if (glue === glueNow && mode !== '--runtime') { console.log('入れ替え済み (変更なし)'); process.exit(0); }
// 部品を並べ直して見出しを作り直し、Brotli + base64 で書く
const bodies = names.map(n => n === NAME ? Buffer.from(before + glue, 'utf8') : Buffer.from(replaced[n] || part(n)));
const newHead = {};
let o = 0;
names.forEach((n, i) => { newHead[n] = { o, n: bodies[i].length }; o += bodies[i].length; });
const h = Buffer.from(JSON.stringify(newHead), 'utf8');
const len = Buffer.alloc(4); len.writeUInt32LE(h.length, 0);
const b64 = encodePack(Buffer.concat([len, h, ...bodies])).trimEnd();
fs.writeFileSync(PACK, b64);
console.log(PACK + ' を書き直した (' + b64.length + ' 文字の Brotli + base64)');
