// 【追加 0.565】版の HTML の SHA-256 の記録。release.mjs と repro.mjs が使う。
//   ../Qolede0NNN.html.sha256   sha256sum と同じ書式の 1 行 (ハッシュ、空白 2 つ、ファイル名)
//   docs/releases.txt           版ごとの 1 行 (版、ハッシュ、バイト数、日付。空白区切り)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const sha256Of = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const hashLine = (hash, name) => hash + '  ' + name + '\n';
export const manifestLine = (ver, hash, bytes, date) => '0.' + ver + ' ' + hash + ' ' + bytes + ' ' + date + '\n';

// 同じ版が既に書いてあれば止める (HTML を上書きしないのと同じ考え)
export function addToManifest(file, line) {
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const head = line.split(' ')[0] + ' ';
  if (old.split('\n').some(l => l.startsWith(head))) throw new Error(file + ' に ' + head + 'が既にある');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, old + line);
}
