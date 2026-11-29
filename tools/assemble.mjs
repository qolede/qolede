// src/manifest.json の順に src/ のファイルをつないだ HTML を返す (tools/build.mjs と vite.config.js が使う)。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const srcDir = path.join(root, 'src');

// 今の版の番号 (src/scripts/landing.js の APP_VERSION の「0.」の後ろ。例: '945')
export function currentVersion() {
  const js = fs.readFileSync(path.join(srcDir, 'scripts', 'landing.js'), 'utf8');
  return /const APP_VERSION = '0\.(\d+)';/.exec(js)[1];
}
// 【追加 0.564】今の版の変更履歴のファイル (docs/changes/0NNN.md)
export function currentChangePath() {
  return path.join(root, 'docs', 'changes', currentVersion().padStart(4, '0') + '.md');
}
// 【追加 0.945】配る HTML のファイル名。GitHub の Releases が é を e に直すので、é を使わない (0.944 までは Qolédé0NNN.html)
export const releaseName = (ver) => 'Qolede' + String(ver).padStart(4, '0') + '.html';
// 【追加 0.945】HTML の冒頭の注釈の数行 (版・著作権・使用許諾・ソースの置き場)。0.944 までは今の版の変更点を入れていた
export function headerLines(ver = currentVersion()) {
  return [
    ' Qolédé 0.' + ver + ' (電子成果品/電子納品物ビューワ)',
    ' Copyright (c) 2026 Osamu Sato',
    ' License: GNU General Public License v3.0 (GPL-3.0)',
    ' Source: https://github.com/qolede/qolede',
  ].join('\n') + '\n';
}
export function assemble() {
  const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
  // 【変更 0.945】HTML の冒頭の注釈には、版・著作権・使用許諾・ソースの置き場だけを入れる (変更点は docs/changes/ に残す)
  const header = () => Buffer.from(headerLines(), 'utf8');
  return Buffer.concat(files.map(f => {
    const b = fs.readFileSync(path.join(srcDir, f));
    if (f !== 'html/00-head-changelog.html') return b;
    const s = b.toString('utf8');
    const at = s.indexOf('@@QD_HEADER@@\n');
    if (at < 0) throw new Error('00-head-changelog.html に @@QD_HEADER@@ が無い');
    return Buffer.concat([Buffer.from(s.slice(0, at), 'utf8'), header(), Buffer.from(s.slice(at + '@@QD_HEADER@@\n'.length), 'utf8')]);
  }));
}

// 組み立てに使ったファイル (Vite の監視用)
export function sourceFiles() {
  const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
  return [path.join(srcDir, 'manifest.json'), currentChangePath(), ...files.map(f => path.join(srcDir, f))];
}
