// 【追加 0.1018】rust/jxl (JPEG XL の復号) が使う crate の使用許諾を集めて rust/jxl/LICENSES.txt に書く。
//   node tools/jxl-licenses.mjs      (Rust が要る。crate の写しは cargo が ~/.cargo に取ってきたものを読む)
// crate の版を変えたら (rust/Cargo.lock)、npm run wasm -- --only jxl の後にこれを走らせ、node tools/jxl-jxr-pack.mjs で注釈に写す。
// 二つ以上から選べる許諾は、GPL-3.0 と両立する MIT (無ければ BSD-3-Clause) を選ぶ。同じ文のものはまとめる。
// alloc-stdlib は包みに許諾の文が無いので、同じ作者・同じ許諾の alloc-no-stdlib の文を使う。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { root } from './assemble.mjs';

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: path.join(root, 'rust'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: false });
  if (r.status !== 0) { console.error(cmd + ' が通りませんでした: ' + (r.stderr || r.error)); process.exit(1); }
  return r.stdout;
};
const meta = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'wasm32-unknown-unknown']));
const byId = new Map(meta.packages.map(p => [p.id, p]));
const nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]));
// jxl から通常の依存 (build・dev を除く) でたどれる crate
const jxl = meta.packages.find(p => p.name === 'jxl' && p.source == null);
const seen = new Set(), stack = [jxl.id];
while (stack.length) {
  const id = stack.pop();
  for (const d of nodes.get(id).deps) {
    if (!d.dep_kinds.some(k => k.kind == null)) continue;
    if (!seen.has(d.pkg)) { seen.add(d.pkg); stack.push(d.pkg); }
  }
}
const pkgs = [...seen].map(id => byId.get(id)).sort((a, b) => a.name.localeCompare(b.name));
const FILES = ['LICENSE-MIT', 'LICENSE', 'LICENSE.md', 'LICENSE.txt'];
const groups = new Map();
for (const p of pkgs) {
  let dir = path.dirname(p.manifest_path);
  if (p.name === 'alloc-stdlib') dir = path.dirname(pkgs.find(q => q.name === 'alloc-no-stdlib').manifest_path);
  const f = FILES.map(n => path.join(dir, n)).find(x => fs.existsSync(x));
  if (!f) { console.error(p.name + ' の許諾の文が見つかりません'); process.exit(1); }
  const text = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').trim() + '\n';
  const lic = p.license || '';
  const multi = / OR |\//.test(lic);
  const chosen = path.basename(f) === 'LICENSE-MIT' || !/BSD/.test(lic) ? 'MIT' : 'BSD-3-Clause';
  const authors = (p.authors || []).map(a => a.replace(/\s*<[^>]*>/, '')).join(', ');
  const label = `${p.name} ${p.version} (${lic}${authors ? '。作者: ' + authors : ''}${multi ? '。' + chosen + ' を選ぶ' : ''})`;
  if (!groups.has(text)) groups.set(text, []);
  groups.get(text).push(label);
}
const sysroot = run('rustc', ['--print', 'sysroot']).trim();
const stdMit = fs.readFileSync(path.join(sysroot, 'share', 'doc', 'rust', 'licenses', 'MIT.txt'), 'utf8').replace(/\r\n/g, '\n').trim() + '\n';
if (!groups.has(stdMit)) groups.set(stdMit, []);
groups.get(stdMit).push('Rust の標準ライブラリ (core・alloc・std と、その中のメモリーの割り当て dlmalloc。MIT OR Apache-2.0。MIT を選ぶ。The Rust Project Contributors)');

const out = ['# 【追加 0.1018】rust/jxl (JPEG XL の復号) が使う crate の使用許諾。tools/jxl-licenses.mjs が書き、tools/jxl-jxr-pack.mjs が src/html/23-jxl-jxr-note.html に写す。',
  '# 版は rust/Cargo.lock のとおり。二つ以上から選べるものは、GPL-3.0 と両立する MIT か BSD-3-Clause を選んだ。同じ文のものはまとめた。', ''];
for (const [text, names] of groups) out.push('---- ' + names.join(' / ') + ' ----', '', text);
fs.writeFileSync(path.join(root, 'rust', 'jxl', 'LICENSES.txt'), out.join('\n'));
console.log('rust/jxl/LICENSES.txt を書きました (crate ' + pkgs.length + ' 個、文 ' + groups.size + ' 種)');
