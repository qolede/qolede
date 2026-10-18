// 1 つのスクリプトを、中身を変えずに複数のファイルに分ける (並べ替えはしない)。
//   node tools/split-script.mjs <分けるファイル (src/ からの位置)> <分け目の定義 JSON>
// 分け目の定義: { "dir": "scripts/app", "indent": 8, "parts": [ ["00-prelude", null], ["01-cad-renderer", "class CadRenderer"], ... ] }
//   2 つ目は、その部分の始まりの宣言 (行頭の字下げ indent の後に続く文字)。直前の注釈と空行も一緒にその部分へ入れる。
// src/manifest.json の元のファイルの所を、分けたファイルの並びに置き換える。つなぐと元と同じになることを確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { srcDir } from './assemble.mjs';

const [target, defFile] = process.argv.slice(2);
const def = JSON.parse(fs.readFileSync(defFile, 'utf8'));
const text = fs.readFileSync(path.join(srcDir, target), 'utf8');
const lines = text.split('\n');   // 最後の要素は最後の改行の後 (空文字のことがある)
const pad = ' '.repeat(def.indent);

const starts = [0];
let from = 0;
for (const [name, anchor] of def.parts.slice(1)) {
  const idx = lines.findIndex((l, i) => i >= from && l.startsWith(pad + anchor) && !/^\s/.test(l.slice(def.indent)));
  if (idx < 0) throw new Error('分け目が見つからない: ' + name + ' / ' + anchor);
  // 直前の注釈 (// で始まる行・JSDoc の行) と空行を、この部分に含める
  let s = idx;
  while (s - 1 > from && /^\s*(\/\/|\/\*|\*|$)/.test(lines[s - 1])) s--;
  // 注釈の塊の前の空行は前の部分に残す (空行で始まらないように)
  while (s < idx && lines[s].trim() === '') s++;
  starts.push(s);
  from = idx + 1;
}
const files = [];
for (let k = 0; k < starts.length; k++) {
  const a = starts[k], b = k + 1 < starts.length ? starts[k + 1] : lines.length;
  let chunk = lines.slice(a, b).join('\n');
  if (k + 1 < starts.length) chunk += '\n';
  const rel = def.dir + '/' + def.parts[k][0] + path.extname(target);
  files.push([rel, chunk, b - a]);
}
if (files.map(f => f[1]).join('') !== text) throw new Error('つなぐと元と同じにならない');

const manifestPath = path.join(srcDir, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const at = manifest.files.indexOf(target);
if (at < 0) throw new Error('manifest に無い: ' + target);
for (const [rel, chunk] of files) {
  fs.mkdirSync(path.dirname(path.join(srcDir, rel)), { recursive: true });
  fs.writeFileSync(path.join(srcDir, rel), chunk);
}
manifest.files.splice(at, 1, ...files.map(f => f[0]));
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
fs.rmSync(path.join(srcDir, target));
for (const [rel, , n] of files) console.log(String(n).padStart(6) + ' 行  ' + rel);
