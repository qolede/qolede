// 単体試験 (Vitest) の設定。【追加 0.302 のころ】組み立て (vite.config.js) とは別に、Node の上で src/ のモジュールを試す。
import { defineConfig } from 'vitest/config';
import { qoledePacks } from './tools/pack-plugin.mjs';   // 【追加 0.1811】?pack の部品は、試験では文字をそのまま入れる
import { mdbShims } from './tools/mdb-shim-plugin.mjs';   // 【追加 0.2821】Access の読み取りの部品の差し替え (組み立てと同じ)

export default defineConfig({
  plugins: [mdbShims(), qoledePacks({ inline: true }).load],
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['tests/unit/setup-kernels.ts'],   // 【追加 0.1601】計算の部品 (rust/kernels) を渡す。HTML の埋め込みの代わり
    testTimeout: 60000,
    globalSetup: ['tests/fixtures-setup.ts'],   // 【追加 0.910】Node で作れる試験の見本を、無ければ作る
    // 【追加 0.9824】mdb-reader (0.9823 までの Access の読み取り。凍結した tests/unit/ref/mdb-ts.ts が使う) を変換に通し、差し替え (mdbShims) を
    // 効かせる。外部のままだと Node 向けの mdb-reader (zlib・Windows-1252) で読み、配った HTML の読み方と違っていた
    server: { deps: { inline: ['mdb-reader'] } },
  },
});
