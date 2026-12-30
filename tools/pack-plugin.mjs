// 【追加 0.1811】同梱の部品の文字 (Brotli + base64 の *.br.b64.txt、【変更 0.9712】0.9711 までは gzip + base64 の *.gz.b64.txt) を、本体のスクリプトの外に置く Vite の部品。
// ソースで `import x from '…/foo.wasm.br.b64.txt?pack'` と書くと、x は「その文字を返す関数」(() => Promise<string>) になる。
//   ・組み立て (vite build): 本体のスクリプトには名前だけを残し、文字は HTML の本体のスクリプトの直後に
//     <script type="application/octet-stream" id="qd-pack-<名前>"> として置く。読むのは src/common/wasm/packs.ts。
//   ・単体試験 (Vitest) と開発 (vite): 文字をそのまま JS に入れる (HTML が無いので)。
// 0.1781 までは ?raw で読み、約 12 MB の文字が本体のスクリプト (約 18.7 MB) の中にあった。ブラウザーはスクリプトを全部読んで
// 解析し終えるまで本体を動かせないので、起動画面のボタンが使えるようになるまで (作者の PC の Edge で約 1.1 秒) の多くをこれが占めていた。
// Worker の中で読む部品 (occt の接続部・Draco) は、Worker に HTML が無いので ?raw のまま。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// ?pack で読んだモジュールの id の頭 (\0 は Vite の決まりで、ほかの部品に触らせない印)
const PREFIX = '\0qd-pack:';
/** 部品の名前 (id の後ろ)。foo.wasm.br.b64.txt → foo.wasm.br */
export const packName = (file) => path.basename(file).replace(/\.b64\.txt$/, '').replace(/[^A-Za-z0-9._-]/g, '_');

// ?pack を読む部品と HTML に置く部品の 2 つを返す。inline なら組み立てでも文字を JS に入れる (Worker の中から読むものなど)
export function qoledePacks({ inline = false } = {}) {
  const used = new Map();   // 名前 → ファイル
  let build = false;
  // load: ?pack を読む (plugins の前の方に置く)。inject: HTML に部品を置く (vite-plugin-singlefile と qolede-move-main-module の後ろに置く)
  const load = {
    name: 'qolede-packs',
    enforce: 'pre',
    configResolved(config) { build = config.command === 'build'; },
    resolveId(source, importer) {
      if (!source.endsWith('?pack')) return null;
      const file = path.resolve(path.dirname(importer || '.'), source.slice(0, -'?pack'.length));
      // id には組み立てたフォルダーからの相対の名前を使う (出力の注釈に残るので、組み立てた PC のパスを入れない)
      return PREFIX + path.relative(process.cwd(), file).replaceAll('\\', '/') + '.js';   // 名前が .txt で終わると、文字のモジュールとして読まれる (rolldown の moduleTypes)
    },
    load(id) {
      if (!id.startsWith(PREFIX)) return null;
      const file = path.resolve(id.slice(PREFIX.length, -'.js'.length));
      const name = packName(file);
      const prev = used.get(name);
      if (prev && prev !== file) throw new Error('qolede-packs: 同じ名前の部品が 2 つある: ' + prev + ' / ' + file);
      used.set(name, file);
      if (inline || !build) {
        return { code: 'const s = ' + JSON.stringify(fs.readFileSync(file, 'utf8')) + ';\nexport default () => Promise.resolve(s);\n', moduleType: 'js' };
      }
      const helper = path.resolve(import.meta.dirname, '../src/common/wasm/packs.ts').replaceAll('\\', '/');
      return { code: 'import { packText } from ' + JSON.stringify(helper) + ';\nexport default () => packText(' + JSON.stringify(name) + ');\n', moduleType: 'js' };
    },
  };
  const inject = {
    name: 'qolede-packs-inject',
    enforce: 'post',
    generateBundle: { order: 'post', handler(_, bundle) {
      if (inline || !build || !used.size) return;
      for (const f of Object.values(bundle)) {
        if (f.type !== 'asset' || !f.fileName.endsWith('.html')) continue;
        let html = String(f.source);
        const open = html.indexOf('<script type="module" async>');
        const end = open < 0 ? -1 : html.indexOf('</script>', open);
        if (end < 0) throw new Error('qolede-packs: 本体のスクリプトが見つからない');
        // 【追加 0.3362】Worker の中身 (?worker&inline の文字) を本体のスクリプトの前に出す
        const moved = moveWorkerCode(html.slice(open, end));
        let blocks = '';
        for (const name of [...used.keys()].sort()) {
          const text = fs.readFileSync(used.get(name), 'utf8');
          if (/<\/script/i.test(text) || !/^[A-Za-z0-9+/=\s]*$/.test(text)) throw new Error('qolede-packs: base64 でない文字がある: ' + name);
          blocks += '\n    <script type="application/octet-stream" id="qd-pack-' + name + '">' + text + '</script>';
        }
        const at = end + '</script>'.length;
        f.source = html.slice(0, open) + moved.blocks + moved.script + html.slice(end, at) + blocks + html.slice(at);
      }
    } },
  };
  return { load, inject };
}

// 【追加 0.3362】?worker&inline は Worker の中身 (CAD・3D・IFC・TIFF など約 1.3 MB) を本体のスクリプトの中に文字で置き、
// 起動のたびにその文字を解析して Blob まで作っていた。使うのは図面などを開いたときだけなので、文字を JSON の文字列にして (< は \\u003c にするので </script> や <!-- にならない)
// 本体のスクリプトの直前の <script type="application/octet-stream" id="qd-worker-…"> に移し、Worker を初めて作るときに読む。
// 本体より前に置くので、本体が動くときには必ずある (packs.ts のように DOMContentLoaded を待たなくてよい)。
const WORKER_RE = /\nvar (jsContent(?:\$\d+)?) = ("[^\n]*");\nvar (blob(?:\$\d+)?) = (typeof self !== "undefined" && self\.Blob && new Blob\(\[[^\n]*\], \{ type: "text\/javascript;charset=utf-8" \}\));\nfunction (WorkerWrapper(?:\$\d+)?)\(options\) \{\n/g;
// 【追加 0.9611】?worker&inline の Worker を作る所 (作った後、失敗したときだけ URL を手放す)
const WORKER_REVOKE_RE = /(const worker = new Worker\(objURL,\s*\{\s*name:\s*options\?\.name\s*\}\);)\s*worker\.addEventListener\("error", \(\) => \{\s*\(self\.URL \|\| self\.webkitURL\)\.revokeObjectURL\(objURL\);\s*\}\);\s*return worker;/g;
// Vite の ?worker&inline が出した Worker の中身の文字を、本体のスクリプトの前の <script> に移す (上の説明)。
// 移した <script> の並び (blocks) と、書き換えた本体のスクリプト (script) を返す
export function moveWorkerCode(script) {
  let blocks = '';
  let n = 0;
  const out = script.replace(WORKER_RE, (_, js, lit, blob, blobExpr, wrapper) => {
    const id = 'qd-worker-' + (n++);
    const code = vm.runInNewContext(lit);
    if (typeof code !== 'string') throw new Error('qolede-packs: Worker の中身が文字でない: ' + js);
    blocks += '<script type="application/octet-stream" id="' + id + '">' + JSON.stringify(code).replaceAll('<', '\\u003c') + '</script>\n    ';
    return '\nvar ' + js + ', ' + blob + ';\nfunction ' + wrapper + '(options) {\n\tif (' + js + ' === undefined) { ' + js + ' = qdWorkerCode(' + JSON.stringify(id) + '); ' + blob + ' = ' + blobExpr + '; }\n';
  });
  if (!n) return { script, blocks: '' };
  if (/jsContent(?:\$\d+)? = "/.test(out)) throw new Error('qolede-packs: 移せなかった Worker の中身がある (?worker&inline の出力の形が変わった?)');
  // 【修正 0.9611】Worker の中身の Blob の URL は、Worker を作った直後に本体で手放す。Vite は Worker の中で自分の URL
  //   (self.location.href) を手放させるが、file:// で開いたこの HTML では Worker の中からは手放せず (Chrome で確かめた)、
  //   Worker を作るたびに中身 (CAD 1.1 MB・3D 0.3 MB など) の Blob が残った。Worker は作った時点で URL を読み終えているので、すぐ手放してよい
  let revoked = 0;
  const out2 = out.replace(WORKER_REVOKE_RE, (_, make) => { revoked++; return make + '\n\t\t(self.URL || self.webkitURL).revokeObjectURL(objURL);\n\t\treturn worker;'; });
  if (revoked !== n) throw new Error('qolede-packs: Worker の URL を手放す所を書き換えられなかった (' + revoked + '/' + n + '。?worker&inline の出力の形が変わった?)');
  const head = '<script type="module" async>';
  const helper = 'const qdWorkerCode = (id) => { const el = document.getElementById(id); if (!el) throw new Error("Worker の中身が見つからない: " + id); '
    + 'const s = JSON.parse(el.textContent); el.remove(); return s; };\n';
  return { script: head + helper + out2.slice(head.length), blocks };
}
