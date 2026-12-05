// 【追加 0.1012】試験の見本 (tests/fixtures/ の下) をまとめて作る。
//   npm run fixtures
// 0.910 から見本はリポジトリに入れず、作る台本だけを入れている。取り出したばかりの作業ツリーでは見本が無く、
// 見本を使う単体試験 (約 100 件) と煙試験は黙って飛ぶか、ファイルが無いと止まる (0.1012 のレビュー T5)。
// Node.js の台本 (*-make.mjs・make.mjs) は必ず走らせる。Python の台本は python (Windows は py) と、要る部品
// (numpy・Pillow・tifffile・imagecodecs) があるときだけ走らせ、無ければ入れ方を出す。
// LibreOffice が要る lo-samples.py と、手元の見本 (電子成果品CADsample など) は対象にしない。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { root } from './assemble.mjs';

const dir = path.join(root, 'tests', 'fixtures');
const ok = [], ng = [];
for (const n of fs.readdirSync(dir).filter(n => /(^|-)make\.mjs$/.test(n)).sort()) {
  const r = spawnSync(process.execPath, [path.join(dir, n)], { cwd: root, encoding: 'utf8' });
  (r.status === 0 ? ok : ng).push(n + (r.status === 0 ? '' : ': ' + ((r.stderr || r.stdout || '').trim().split('\n').pop() || '終了コード ' + r.status)));
}
const py = ['python3', 'python', 'py'].find(c => spawnSync(c, ['--version'], { encoding: 'utf8' }).status === 0);
const PY_SCRIPTS = ['tiff-pdf-make.py', 'jxl-jxr-make.py'];
if (!py) ng.push(PY_SCRIPTS.join('・') + ': Python が見つからない (TIFF・JPEG XL/XR の見本を使う試験は飛ぶ)');
else {
  const mods = spawnSync(py, ['-c', 'import numpy, PIL, tifffile, imagecodecs'], { encoding: 'utf8' });
  if (mods.status !== 0) ng.push(PY_SCRIPTS.join('・') + ': 部品が足りない。' + py + ' -m pip install numpy pillow tifffile imagecodecs');
  else for (const n of PY_SCRIPTS) {
    const r = spawnSync(py, ['-I', path.join(dir, n)], { cwd: root, encoding: 'utf8' });
    (r.status === 0 ? ok : ng).push(n + (r.status === 0 ? '' : ': ' + ((r.stderr || '').trim().split('\n').pop() || '')));
  }
}
console.log('作った: ' + ok.length + ' 本 (' + ok.join('・') + ')');
for (const s of ng) console.log('!! ' + s);
process.exitCode = ng.length ? 1 : 0;
