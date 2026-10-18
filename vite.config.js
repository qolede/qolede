// Vite での組み立て。index.html は入れ物で、中身は src/manifest.json の順につないだ HTML に差し替える。
// 出力は dist/index.html の 1 ファイル (vite-plugin-singlefile が JS と CSS を HTML に入れる)。
// 【0.288】ES モジュールの入口 (src/entry/*.js) は、HTML の断片の中の <script type="module" src> から入る。
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { assemble, sourceFiles, srcDir } from './tools/assemble.mjs';

function qoledeAssemble() {
  return {
    name: 'qolede-assemble',
    enforce: 'pre',
    transformIndexHtml: {
      order: 'pre',
      handler() {
        for (const f of sourceFiles()) this.addWatchFile?.(f);
        const out = assemble().toString('utf8');
        // QD_PROBE=1 のときだけ、下調べ用のモジュールを最後の </body> の前に差し込む (V3 の準備)
        if (!process.env.QD_PROBE) return out;
        const k = out.lastIndexOf('</body>');
        return out.slice(0, k) + '<script type="module" src="/src/entry/probe.ts"></script>\n' + out.slice(k);
      },
    },
    configureServer(server) {
      server.watcher.add(sourceFiles());
      server.watcher.on('change', (f) => {
        if (f.includes('src')) server.ws.send({ type: 'full-reload' });
      });
    },
  };
}

// 【追加 0.288】クラシックなスクリプトだったものを、そのフォルダの index.json の順につないで 1 つの ES モジュールにする。
// ファイルの間で名前を import し合わず、同じ有効範囲のまま使う。
// 行頭 6 字下げのトップレベルの宣言 (class・function・const・let) を、すべて export する。
//   virtual:qd-cad-engine   … src/cad-engine/ (0.288 から)
//   virtual:qd-office-core  … src/office-core/ (0.291 から)
//   virtual:qd-app          … src/app/ (0.292 から。即時実行関数 1 つで、export するものは無い)
const CONCAT = { 'virtual:qd-cad-engine': 'cad-engine', 'virtual:qd-office-core': 'office-core', 'virtual:qd-app': 'app' };
function concatModules() {
  return {
    name: 'qolede-concat-modules',
    resolveId(id) { return CONCAT[id] ? '\0' + id : null; },
    load(id) {
      if (!id.startsWith('\0') || !CONCAT[id.slice(1)]) return null;
      const dir = path.join(srcDir, CONCAT[id.slice(1)]);
      const { files } = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
      let code = '';
      for (const f of files) {
        const p = path.join(dir, f);
        this.addWatchFile(p);
        code += fs.readFileSync(p, 'utf8');
      }
      const names = [...code.matchAll(/^ {6}(?:async function|class|function|const|let|var) ([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);
      return code + '\nexport { ' + names.join(', ') + ' };\n';
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [concatModules(), qoledeAssemble(), viteSingleFile({ removeViteModuleLoader: true })],
  worker: {
    format: 'iife',
    plugins: () => [concatModules()],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    minify: false,
    cssMinify: false,
    modulePreload: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 100000,
  },
});
