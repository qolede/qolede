// 後から値を足すオブジェクト (export const X: any = { … }) に型を付ける (0.306 で使った)。動きは変えない (型だけ)。
//   node tools/ts-object-types.mjs src/app/06-preview.ts:OfficeView src/app/06-preview.ts:TextView …
// 書き換え:
//   const X_ = { … };                                    (中身はそのまま。名前だけ X_ にする)
//   type XType = typeof X_ & { 後から足す値: any; … };  (後から足す値は、型検査の指摘から集める)
//   export const X: XType = X_ as XType;                 (同じオブジェクトを指す。外からは今までどおり X で使う)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root } from './assemble.mjs';

const targets = process.argv.slice(2).map(s => { const [f, n] = s.split(':'); return { file: path.resolve(f), name: n }; });
const tsc = () => { try { execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.json'), '--pretty', 'false'], { encoding: 'utf8', maxBuffer: 1 << 26 }); return []; } catch (e) { return ((e.stdout || '') + (e.stderr || '')).split('\n').filter(l => / error TS/.test(l)); } };

for (const t of targets) {
  let s = fs.readFileSync(t.file, 'utf8');
  const head = `export const ${t.name}: any = {`;
  if (!s.includes(head)) { console.log('見つからない: ' + t.name); continue; }
  // 閉じ括弧 (行頭の "};") を探す
  const a = s.indexOf(head), b = s.indexOf('\n};', a);
  s = s.slice(0, a) + `const ${t.name}_ = {` + s.slice(a + head.length, b) + `\n};\n// 【追加 0.306】型 (中身は ${t.name}_ のとおり。後から足す値はここに足す)\nexport type ${t.name}Type = typeof ${t.name}_ & {\n};\nexport const ${t.name}: ${t.name}Type = ${t.name}_ as ${t.name}Type;` + s.slice(b + 3);
  fs.writeFileSync(t.file, s);
}
// 足りない値を、指摘から集めて足す (回す)
for (let round = 1; round <= 12; round++) {
  const errs = tsc();
  const add = new Map();   // 名前 → Set(値)
  for (const l of errs) {
    const m = /^(.+?)\((\d+),(\d+)\): error TS2339: Property '([^']+)' does not exist on type/.exec(l);
    if (!m) continue;
    const line = fs.readFileSync(path.resolve(root, m[1]), 'utf8').split('\n')[+m[2] - 1];
    const before = line.slice(0, +m[3] - 1);
    for (const t of targets) if (new RegExp(`\\b${t.name}_?\\.$`).test(before) || new RegExp(`\\b${t.name}_?\\)?\\.$`).test(before)) {
      if (!add.has(t.name)) add.set(t.name, new Set());
      add.get(t.name).add(m[4]);
    }
  }
  console.log(`回 ${round}: 指摘 ${errs.length}、足す値 ${[...add.values()].reduce((n, x) => n + x.size, 0)}`);
  if (!add.size) break;
  for (const t of targets) {
    const props = add.get(t.name);
    if (!props) continue;
    let s = fs.readFileSync(t.file, 'utf8');
    const k = s.indexOf(`export type ${t.name}Type = typeof ${t.name}_ & {\n`) + `export type ${t.name}Type = typeof ${t.name}_ & {\n`.length;
    s = s.slice(0, k) + [...props].sort().map(p => `  ${p}: any;\n`).join('') + s.slice(k);
    fs.writeFileSync(t.file, s);
  }
}
const left = tsc();
console.log('残りの指摘 ' + left.length);
for (const l of left.slice(0, 20)) console.log('  ' + l.slice(0, 200));
