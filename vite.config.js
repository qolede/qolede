// Vite での組み立て。index.html は入れ物で、中身は src/manifest.json の順につないだ HTML に差し替える。
// 出力は dist/index.html の 1 ファイル (vite-plugin-singlefile が JS と CSS を HTML に入れる)。
// 【0.288】ES モジュールの入口 (src/entry/*.ts。0.288 のころは .js) は、HTML の断片の中の <script type="module" src> から入る。
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { assemble, sourceFiles, srcDir } from './tools/assemble.mjs';
import { qoledePacks } from './tools/pack-plugin.mjs';   // 【追加 0.1811】
import { mdbShims } from './tools/mdb-shim-plugin.mjs';   // 【追加 0.2821】Access の読み取りの部品の差し替え

// HTML を src/ のファイルから組み立てる部品 (組み立て・開発の両方。開発ではソースが変わったら読み直させる)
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

// 【追加 0.380】vite-plugin-singlefile が <head> に入れた 1 つのモジュールを、HTML の qd-main-module の印の所へ移して async にする。
// モジュールは HTML を読み終えてから動くので、後ろの埋め込み (約 14 MB) を読む間 (この PC で 0.18 秒) 本体が待っていた。
// 印の所なら、本体の画面の HTML は読み終えていて、埋め込みはまだ読んでいない。
function moveMainModule() {
  return {
    name: 'qolede-move-main-module',
    enforce: 'post',
    // vite-plugin-singlefile も order: 'post' で JS を HTML に入れるので、その後に動くよう plugins の並びで後ろに置く
    generateBundle: { order: 'post', handler(_, bundle) {
      for (const f of Object.values(bundle)) {
        if (f.type !== 'asset' || !f.fileName.endsWith('.html')) continue;
        let html = String(f.source);
        const m = /<script type="module" crossorigin>([\s\S]*?)<\/script>/.exec(html);
        const mark = /<!-- 【追加 0\.380】qd-main-module:[\s\S]*?-->/.exec(html);
        if (!m || !mark || m.index > mark.index) throw new Error('qolede-move-main-module: モジュールか印が見つからない');
        html = html.slice(0, mark.index) + mark[0] + '\n    <script type="module" async>' + m[1] + '</script>' + html.slice(mark.index + mark[0].length);
        html = html.slice(0, m.index) + html.slice(m.index + m[0].length);
        f.source = html;
      }
    } },
  };
}

const packs = qoledePacks();   // ?pack を読む部品 (load) と、HTML に置く部品 (inject)

export default defineConfig({
  base: './',
  plugins: [qoledeAssemble(), mdbShims(), packs.load, viteSingleFile({ removeViteModuleLoader: true }), moveMainModule(), packs.inject],
  worker: {
    format: 'iife',
  },
  build: {
    // 【追加 0.1241】対応するブラウザの下限を書いておく (Edge・Chrome 134 = 2025-03。<dialog closedby> などがここから)。
    // 0.1240 までは書いておらず Vite の既定 (baseline-widely-available) だった。今の書き方では、下限を変えても出力は同じ。
    // 下限より新しい書き方 (using など) を使うと、Vite が古い書き方に直すか止まるので、上げるときは README の動作環境も直す。
    target: ['chrome134', 'edge134'],
    outDir: 'dist',
    emptyOutDir: true,
    minify: false,
    cssMinify: false,
    modulePreload: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 100000,
  },
});
