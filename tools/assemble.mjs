// src/manifest.json の順に src/ のファイルをつないだ HTML を返す (tools/build.mjs と vite.config.js が使う)。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const srcDir = path.join(root, 'src');

// 【追加 0.564】今の版の変更履歴のファイル (docs/changes/0NNN.md)。版は src/scripts/landing.js の APP_VERSION
export function currentChangePath() {
  const js = fs.readFileSync(path.join(srcDir, 'scripts', 'landing.js'), 'utf8');
  const ver = /const APP_VERSION = '0\.(\d+)';/.exec(js)[1];
  return path.join(root, 'docs', 'changes', ver.padStart(4, '0') + '.md');
}
export function assemble() {
  const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
  // 【変更 0.564】HTML の冒頭の注釈には、今の版の欄だけを入れる
  const change = () => Buffer.from(fs.readFileSync(currentChangePath(), 'utf8').replace(/\n+$/, '\n'), 'utf8');
  return Buffer.concat(files.map(f => {
    const b = fs.readFileSync(path.join(srcDir, f));
    if (f !== 'html/00-head-changelog.html') return b;
    const s = b.toString('utf8');
    const at = s.indexOf('@@QD_CHANGELOG@@\n');
    if (at < 0) throw new Error('00-head-changelog.html に @@QD_CHANGELOG@@ が無い');
    return Buffer.concat([Buffer.from(s.slice(0, at), 'utf8'), change(), Buffer.from(s.slice(at + '@@QD_CHANGELOG@@\n'.length), 'utf8')]);
  }));
}

// 組み立てに使ったファイル (Vite の監視用)
export function sourceFiles() {
  const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
  return [path.join(srcDir, 'manifest.json'), currentChangePath(), ...files.map(f => path.join(srcDir, f))];
}
