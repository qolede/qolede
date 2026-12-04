// 【追加 0.529】パッチの台帳。同梱ライブラリのソース文字列を書き換える所を、ここに宣言する。
//   ・実行時の書き換えは、このモジュールの関数だけが行う。ほかの場所でライブラリの文字列を書き換えない
//     (tests/unit/lib-patches.test.ts が、台帳の外の書き換えを見張る)。
//   ・ビルド時の書き換え (BUILD_PATCHES) は tools/ooxml-pack.mjs がこの宣言のとおりに行い、数が合わなければ出力せずに止まる。
//   ・置換の結果は 0.528 までと同じ。変えたのは、数が合わないときに無言で進まないことだけ。
// tools/ から node でそのまま読むので、TypeScript にせず .mjs にしている。
// ほかの分野を import しない (Worker のバンドルからも読む)。
//
// 【注記】OoxmlLib.DIR (qolede-ooxml-0.91.1.claudecode/) は、埋め込みが無いときだけ読みに行く先の名前。配る HTML は埋め込み
// (実体は下の OOXML.version) を使うので読まない。【変更 0.762】0.761 までは qolede-ooxml-0.88.0.claudecode/ のままで同梱の版と食い違っていた
// (レビュー指摘 F2) ので、同梱の版に合わせた。0.828 で 0.90.0 に、0.949 で 0.91.0 に、0.976 で 0.91.1 に合わせた。その名前のフォルダは電子成果品ビューワーのフォルダには無い (0.88.0 のフォルダだけがある)。

export const OOXML = { name: '@silurus/ooxml', legacy: '@silurus/ooxml-legacy-office', version: '0.91.1' };
export const LAZPERF = { name: 'laz-perf', version: '0.0.7' };
export const EZJWW = { name: 'ezjww', version: '0.7.13' };
export const WEBIFC = { name: 'web-ifc', version: '0.0.81' };   // 【追加 0.590】
export const JSQUASH_JXL = { name: '@jsquash/jxl', version: '1.3.0' };   // 【追加 0.736】JPEG XL の復号 (libjxl)。接続部は書き換えない
export const JXRLIB_WASM = { name: '@kreijstal/jxrlib-wasm', version: '1.1.0-build.1' };   // 【追加 0.736】JPEG XR の復号 (jxrlib 1.1)。接続部は書き換えない
export const OCCT = { name: 'occt-import-js', version: '0.0.23' };   // 【追加 0.756】STEP・IGES・BREP

// ---- 実行時の書き換え ----
// 文書の中のリンクで開いてよい先を絞る (理由は OoxmlLib.guardLinks の注釈)
export const LINK_GUARD = {
  // 【変更 0.828】0.90.0 で対象の関数が hyperlink-*.js に移り、変数の名前も変わった (中身は同じ: スキームが無ければ通す → 許す一覧にあるときだけ通す)
  // 【変更 0.949】0.91.0 で部品の本文が詰めて書かれる (空白なし) ようになり、引数の名前も n から n1 に変わった (中身は同じ)
  id: 'ooxml-link-guard', lib: OOXML, part: 'hyperlink-BOJHX05H.js',
  find: 'return i===null||r.includes(i)?n1:null}',
  replace: 'return i!==null&&r.includes(i)?n1:null}',
  expected: 1,
  onMismatch: '実行時に例外 (部品を読まない)。埋め込みは試験と tools/ooxml-pack.mjs が先に確かめる',
};

// 実行時の書き換えの一覧 (報告と試験のため)。関数は下にある
export const RUNTIME_PATCHES = [
  LINK_GUARD,
  { id: 'ooxml-dynamic-import', lib: OOXML, find: 'import("@@QD:名前@@")', replace: 'import(self.QdOoxmlUrl("名前"))', expected: '部品ごとに違う (BUILD_PATCHES の ooxml-refs の中)', onMismatch: '同梱していない部品は OoxmlLib.url が例外を投げる小さなモジュールにする' },
  { id: 'ooxml-ref-url', lib: OOXML, find: '@@QD:名前@@', replace: 'Blob URL・data: URL', expected: '部品ごとに違う (BUILD_PATCHES の ooxml-refs の中)', onMismatch: '同上' },
  { id: 'lazperf-export', lib: LAZPERF, find: '(末尾に付け足す)', replace: ';export default createLazPerf;', expected: 1, onMismatch: 'createLazPerf が無ければ読み込みの例外。試験で確かめる' },
  { id: 'webifc-export', lib: WEBIFC, find: '(末尾に付け足す)', replace: ';export default WebIFCWasm2;', expected: 1, onMismatch: 'WebIFCWasm2 が無ければ読み込みの例外。試験で確かめる' },
  { id: 'occt-eval', lib: OCCT, find: '(末尾に付け足す)', replace: ';occtimportjs;', expected: 1, onMismatch: 'occtimportjs が無ければ実行の例外。STEP の表示の Worker が失敗を知らせる' },   // 【追加 0.756】
  { id: 'ezjww-eval', lib: EZJWW, find: '(末尾に付け足す)', replace: ';JwcReader;', expected: 1, onMismatch: 'JwcReader が無ければ実行の例外。試験で確かめる' },
];

/**
 * リンクの制限を入れる。ほとんどの部品には対象が無いので、対象の部品 (LINK_GUARD.part) 以外で 0 か所なら何もしない。
 * 対象の部品で 1 か所でないとき、どの部品でも 2 か所以上あるときは例外にする。
 * @param {string} src
 * @param {string} [name] 部品の名前
 * @returns {string}
 */
export function applyLinkGuard(src, name) {
  const n = src.split(LINK_GUARD.find).length - 1;
  if (n > LINK_GUARD.expected || (name === LINK_GUARD.part && n !== LINK_GUARD.expected)) {
    throw new Error('ライブラリのリンクの制限を入れる所が ' + n + ' か所あります (部品 ' + name + ')。');
  }
  return n ? src.replace(LINK_GUARD.find, () => LINK_GUARD.replace) : src;
}
/**
 * 部品の中の「@@QD:名前@@」を実際の URL にする。import() は、動いたときに URL を作るよう self.QdOoxmlUrl を呼ぶ形にする
 * @param {string} src
 * @param {(name: string) => string} urlOf
 * @returns {string}
 */
export function resolveOoxmlRefs(src, urlOf) {
  const s = src.replace(/\bimport\(\s*"@@QD:([^@"'`]+)@@"\s*\)/g, (m, n) => 'import(self.QdOoxmlUrl(' + JSON.stringify(n) + '))');
  return s.replace(/@@QD:([^@"'`]+)@@/g, (m, n) => urlOf(n));
}
/** laz-perf の接続部を、data: URL で読めるモジュールの本文にする
 * @param {string} glue
 * @returns {string} */
export function lazGlueModule(glue) { return glue + '\n;export default createLazPerf;'; }
/** 【追加 0.590】web-ifc の接続部を、data: URL で読めるモジュールの本文にする
 * @param {string} glue
 * @returns {string} */
export function webIfcGlueModule(glue) { return glue + '\n;export default WebIFCWasm2;'; }
/** ezjww の接続部を、実行すると JwcReader を返す本文にする
 * @param {string} glue
 * @returns {string} */
export function ezjwwEvalSource(glue) { return glue + '\n;JwcReader;'; }
/** 【追加 0.756】occt-import-js の接続部 (UMD) を、実行すると factory (occtimportjs) を返す本文にする
 * @param {string} glue
 * @returns {string} */
export function occtEvalSource(glue) { return glue + '\n;occtimportjs;'; }

// ---- ビルド時の書き換え (tools/ooxml-pack.mjs。出来上がりは src/vendor/packs/qd-ooxml-pack.b64 に入っている) ----
// find: 探す形。replacer(have): 置き換えの関数を返す (have は同梱する部品の名前。null を返した所は元のままで、数えない)。
// when: これに合う部品だけ置き換える。group: 同じ印を作るものは合計で数える。
// expected: 埋め込み全体での数 (after に合う数)。gone: 埋め込みに残っていてはいけない形。合わなければ pack は出力せずに止まり、試験も落ちる。
// 旧形式 Office 用の検査の緩和は、これまで「9 か所」と言っていたが、数えると文字数の上限 4 + data: の許可 6 = 10 か所。
// 【変更 0.949】0.91.0 で部品の多くが詰めて書かれる (空白なし) ようになり、変数の名前も変わったので、空白と名前を問わない形にした
const CONFIG_CHECK = /config string is too long|moduleUrl:\s*new Set/;
export const BUILD_GROUPS = {
  'ooxml-refs': { after: /@@QD:[^@"'`]+@@/g, expected: 778, gone: [/(\bfrom\s*|\bimport\s*\(\s*)"\.\/[^"]+"/g, /"@silurus\/ooxml\/internal\/companion"/g] },
};
export const BUILD_PATCHES = [
  { id: 'ooxml-ref-module', lib: OOXML, group: 'ooxml-refs', onMismatch: 'pack を止める',
    find: /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)"\.\/([^"\/]+)"/g,
    replacer: () => (/** @type {string} */ m, /** @type {string} */ pre, /** @type {string} */ n) => pre + '"@@QD:' + n + '@@"' },
  // 【0.485】旧形式の読み手は、本体との共通部分を裸の名前で import する
  { id: 'ooxml-ref-companion', lib: OOXML, group: 'ooxml-refs', onMismatch: 'pack を止める',
    find: /(\bfrom\s*)"@silurus\/ooxml\/internal\/companion"/g,
    replacer: () => (/** @type {string} */ m, /** @type {string} */ pre) => pre + '"@@QD:internal-companion.mjs@@"' },
  // new URL("x", import.meta.url).href で指す wasm と Worker のモジュール (0.89 から)。数式の mathjax-stix2.js・assets/ の下は元のまま
  { id: 'ooxml-ref-url', lib: OOXML, group: 'ooxml-refs', onMismatch: 'pack を止める',
    find: /new URL\("(?:\.\/)?([^"\/]+)",\s*import\.meta\.url\)\.href/g,
    replacer: (/** @type {Set<string>} */ have) => (/** @type {string} */ m, /** @type {string} */ n) => (
      have.has(n) && /\.wasm$|-worker\.mjs$|^legacy-[a-z]+-source-module\.mjs$/.test(n) ? '"@@QD:' + n + '@@"' : null) },
  // Vite の ?worker&inline が作る「Blob URL で Worker を起こし、だめなら data: URL」の前半を file:// で飛ばす (file:// のページから作った Worker は Blob URL を読めない)
  { id: 'ooxml-worker-file', lib: OOXML, expected: 7, onMismatch: 'pack を止める',
    find: /if\s*\(([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\s*&&\s*\(self\.URL\s*\|\|\s*self\.webkitURL\)\.createObjectURL\(\2\),\s*!\1\)\s*throw\s*"";/g,
    after: /location\.protocol !== "file:" && [A-Za-z_$][\w$]* && \(self\.URL/g,
    replacer: () => (/** @type {string} */ m, /** @type {string} */ r, /** @type {string} */ t) => `if (${r} = location.protocol !== "file:" && ${t} && (self.URL || self.webkitURL).createObjectURL(${t}), !${r}) throw "";` },
  // 【0.485】旧形式の部品は data: URL で渡すので、読み手の設定の検査 (文字列 8192 字まで・moduleUrl の頭は http・https・file・blob) を、検査を持つ部品だけ緩める (wasm は 1 MB を超える)
  { id: 'ooxml-config-length', lib: OOXML, expected: 4, when: CONFIG_CHECK, onMismatch: 'pack を止める',
    find: /\b([A-Za-z_$][\w$]*)\s*=\s*8192,(\s*)([A-Za-z_$][\w$]*)\s*=\s*32,(\s*)([A-Za-z_$][\w$]*)\s*=\s*8192\b/,
    after: /\b[A-Za-z_$][\w$]*\s*=\s*4194304,\s*[A-Za-z_$][\w$]*\s*=\s*32,\s*[A-Za-z_$][\w$]*\s*=\s*4194304\b/g,
    replacer: () => (/** @type {string} */ m, /** @type {string} */ a, /** @type {string} */ s1, /** @type {string} */ b, /** @type {string} */ s2, /** @type {string} */ c) => a + ' = 4194304,' + s1 + b + ' = 32,' + s2 + c + ' = 4194304' },
  { id: 'ooxml-config-data', lib: OOXML, expected: 6, when: CONFIG_CHECK, onMismatch: 'pack を止める',
    find: /"file:",(\s*)"blob:"(\s*)\]/g,
    after: /"file:",\s*"blob:",\s*"data:"\s*\]/g,
    replacer: () => (/** @type {string} */ m, /** @type {string} */ a, /** @type {string} */ b) => '"file:",' + a + '"blob:",' + a + '"data:"' + b + ']' },
];
