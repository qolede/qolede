// 【追加 0.3501】Access の読み取り (mdb-reader、MIT) の中の 2 つの部品を、Qolédé の物に差し替える Vite の部品。
//   ・environment/index.js: 展開 (pako) と暗号の解除 (browserify-aes・create-hash)。展開は common/inflate64 (rust/kernels) を使い、
//     暗号の解除は持たない (パスワードで暗号化した .accdb は「パスワードで保護されています」と断る)。ブラウザー向けの暗号の部品
//     (60 個ほどの npm の部品) を HTML に入れないため。
//   ・dependencies/iconv-lite/index.js: Access 97 (Jet 3) の文字。mdb-reader は Windows-1252 と決めて読むので、日本語の Access 97 の
//     文字 (Shift_JIS) が化ける。Shift_JIS として正しく読めれば Shift_JIS、読めなければ Windows-1252 で読む (office-core/mdb/iconv.ts)。
//   ・fast-xml-parser: 暗号化した .accdb の説明の XML を読む部品。暗号の解除は持たないので、断るだけの物にする (office-core/mdb/xml-parser.ts)。
// 組み立て (vite.config.js) と単体試験 (vitest.config.ts) の両方で使う。
import path from 'node:path';

const BARE = { 'fast-xml-parser': 'src/office-core/mdb/xml-parser.ts' };
const SHIMS = {
  'environment/index.js': 'src/office-core/mdb/environment.ts',
  'dependencies/iconv-lite/index.js': 'src/office-core/mdb/iconv.ts',
};

export function mdbShims() {
  const root = path.resolve(import.meta.dirname, '..');
  return {
    name: 'qolede-mdb-shims',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !/[\\/]mdb-reader[\\/]lib[\\/]/.test(importer)) return null;
      if (Object.hasOwn(BARE, source)) return path.join(root, BARE[source]);
      if (!source.startsWith('.')) return null;
      const abs = path.resolve(path.dirname(importer), source).replaceAll('\\', '/');
      for (const [tail, shim] of Object.entries(SHIMS)) {
        if (abs.endsWith('/mdb-reader/lib/browser/' + tail) || abs.endsWith('/mdb-reader/lib/node/' + tail)) return path.join(root, shim);
      }
      return null;
    },
  };
}
