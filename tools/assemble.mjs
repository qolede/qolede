// src/manifest.json の順に src/ のファイルをつないだ HTML を返す (tools/build.mjs と vite.config.js が使う)。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const srcDir = path.join(root, 'src');

export function assemble() {
  const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
  return Buffer.concat(files.map(f => fs.readFileSync(path.join(srcDir, f))));
}

// 組み立てに使ったファイル (Vite の監視用)
export function sourceFiles() {
  const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
  return [path.join(srcDir, 'manifest.json'), ...files.map(f => path.join(srcDir, f))];
}
