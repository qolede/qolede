// 単体試験 (Vitest) の設定。【追加 0.302 のころ】組み立て (vite.config.js) とは別に、Node の上で src/ のモジュールを試す。
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
    setupFiles: ['tests/setup-inflate.ts'],   // 【追加 0.876】inflate の WASM を入れておく
    globalSetup: ['tests/fixtures-setup.ts'],   // 【追加 0.910】Node で作れる試験の見本を、無ければ作る
  },
});
