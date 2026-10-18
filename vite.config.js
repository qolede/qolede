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

// 【追加 0.288】CAD の読み取り (src/cad-engine/ の index.json の順) をつないで 1 つの ES モジュールにする。
// 元は 1 つのクラシックなスクリプトだったので、ファイルの間で名前を import し合わず、同じ有効範囲のまま使う。
// 行頭 6 字下げのトップレベルの宣言 (class・function・const・let) を、すべて export する。
const CAD_ID = 'virtual:qd-cad-engine';
function qoledeCadEngine() {
  const dir = path.join(srcDir, 'cad-engine');
  return {
    name: 'qolede-cad-engine',
    resolveId(id) { return id === CAD_ID ? '\0' + CAD_ID : null; },
    load(id) {
      if (id !== '\0' + CAD_ID) return null;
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
  plugins: [qoledeCadEngine(), qoledeAssemble(), viteSingleFile({ removeViteModuleLoader: true })],
  worker: {
    format: 'iife',
    plugins: () => [qoledeCadEngine()],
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
