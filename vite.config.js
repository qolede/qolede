// Vite での組み立て。index.html は入れ物で、中身は src/manifest.json の順につないだ HTML に差し替える。
// 出力は dist/index.html の 1 ファイル (vite-plugin-singlefile が JS と CSS を HTML に入れる)。
// 【0.288】ES モジュールの入口 (src/entry/*.js) は、HTML の断片の中の <script type="module" src> から入る。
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

export default defineConfig({
  base: './',
  plugins: [qoledeAssemble(), viteSingleFile({ removeViteModuleLoader: true })],
  worker: {
    format: 'iife',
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
