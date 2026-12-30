// 【追加 DWG を Rust へ 段 0 (2026-12-19)】DWG の読み取りを Rust (rust/kernels) に移す前に、今の TypeScript の DWG の読み取り一式を
// tests/unit/ref/dwg-ts/ に写して凍結する (計画: 読みは Rust だけ、TS は物を作るだけ。移した所の TS は同じ版で消す)。
// 凍結したものは本体から使わず、直さない。tests/unit/dwg-ref-compare.test.ts が「凍結した TS の結果 = 今の結果」を見本で確かめる。
// 写すのは FILES のファイルだけ。その中どうしの import はそのまま、ほかの import は src/ を指すように書き換える。
//   node tools/dwg-freeze.mjs          写す (既にあれば止まる)
//   node tools/dwg-freeze.mjs --force  写し直す (段 6 で組み立ても移すときなど。前の写しは消える)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'src/cad-engine');
const OUT = path.join(ROOT, 'tests/unit/ref/dwg-ts');
// R13 以降の DWG の読み取り (R12 以前の cad-engine/dwg/r12.ts は別に移すので写さず src/ を使う)
const FILES = ['dwg.ts', 'dwg-base.ts', 'dwg-bits.ts', 'dwg-2000.ts', 'dwg-2004.ts', 'dwg-2007.ts', 'dwg-2010.ts', 'dwg-container.ts',
  'dwg-helpers.ts', 'dwg-hatch.ts', 'dwg-annot.ts', 'dwg-info.ts', 'dwg-acds.ts', 'proxy-graphics.ts'];   // 【変更 0.11004】geodata.ts は消した (凍結した写しは前のまま)

const force = process.argv.includes('--force');
if (fs.existsSync(OUT) && !force) { console.error('既に ' + path.relative(ROOT, OUT) + ' があります (写し直すときは --force)'); process.exit(1); }
// 読み取りの置き場が変わった後 (src/cad-engine/dwg/ など) は FILES が合わないので、前の写しを消す前に止める
const missing = FILES.filter((f) => !fs.existsSync(path.join(SRC, f)));
if (missing.length) { console.error('写す元が無いので何もしません (FILES を今の置き場に直してから): ' + missing.join(' ')); process.exit(1); }
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
let commit = '';
try { commit = execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* git が無い */ }
const own = new Set(FILES.map(f => f.replace(/\.ts$/, '')));
const rel = (spec) => {   // 写した先から見た import の場所 (npm の部品と、写したものどうしはそのまま)
  if (!spec.startsWith('.')) return spec;   // npm の部品
  const target = path.resolve(SRC, spec);
  if (path.dirname(target) === SRC && own.has(path.basename(target))) return spec;   // 写したものどうし
  let r = path.relative(OUT, target).split(path.sep).join('/');
  if (!r.startsWith('.')) r = './' + r;
  return r;
};
for (const f of FILES) {
  let s = fs.readFileSync(path.join(SRC, f), 'utf8');
  s = s.replace(/(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"]+)\2/g, (m, a, q, spec) => a + q + rel(spec) + q);
  const head = `// 【凍結】${commit || '?'} の src/cad-engine/${f} の写し (tools/dwg-freeze.mjs が作った。import の置き場以外そのまま)。本体からは使わず、直さない。\n`;
  fs.writeFileSync(path.join(OUT, f), head + s);
}
console.log(FILES.length + ' 個を ' + path.relative(ROOT, OUT) + ' に写した (' + (commit || '?') + ')');
