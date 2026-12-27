// 【追加 0.1012】試験の見本 (tests/fixtures/ の下) をまとめて作る。
//   npm run fixtures
// 0.910 から見本はリポジトリに入れず、作る台本だけを入れている。取り出したばかりの作業ツリーでは見本が無く、
// 見本を使う単体試験 (約 100 件) と煙試験は黙って飛ぶか、ファイルが無いと止まる (0.1012 のレビュー T5)。
// Node.js の台本 (*-make.mjs・make.mjs) は必ず走らせる。Python の台本は python (Windows は py) と、要る部品
// (numpy・Pillow・tifffile・imagecodecs) があるときだけ走らせ、無ければ入れ方を出す (【変更 0.1821】失敗にはしない)。
// LibreOffice が要る lo-samples.py と、手元の見本 (電子成果品CADsample など) は対象にしない。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { root } from './assemble.mjs';

const dir = path.join(root, 'tests', 'fixtures');
const ok = [], ng = [], skipped = [];
// 【追加 0.1791】開発の部品 (package.json) に無い道具が要る台本。道具が入っていれば走らせ、無ければ飛ばして入れ方を出す (失敗にしない)。
//   0.1422〜0.1790 は gltf-compress-make.mjs を必ず走らせ、取り出したばかりの作業ツリーではいつも失敗して 1 で終わった
//   (表示は「!! gltf-compress-make.mjs: Node.js v22…」で理由も分からなかった。30 回目のレビュー T1)
const OPTIONAL = {
  'gltf-compress-make.mjs': { need: ['@gltf-transform/core', '@gltf-transform/extensions', '@gltf-transform/functions', 'meshoptimizer'], args: ['tests/fixtures/mesh'],
    how: 'glTF の圧縮の見本 (tests/fixtures/mesh) は作らない (試験は飛ぶ)。作るには npm i --no-save @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer' },
};
const requireHere = createRequire(path.join(root, 'package.json'));
// 部品が入っているか (package.json の置き場から探せるか)
const resolvable = name => { try { requireHere.resolve(name); return true; } catch { return false; } };
for (const n of fs.readdirSync(dir).filter(n => /(^|-)make\.mjs$/.test(n)).sort()) {
  const opt = OPTIONAL[n];
  if (opt && !opt.need.every(resolvable)) { skipped.push(n + ': ' + opt.how); continue; }
  const r = spawnSync(process.execPath, [path.join(dir, n), ...(opt ? opt.args : [])], { cwd: root, encoding: 'utf8' });
  // 失敗の理由は、最後の行 (Node.js の版のことが多い) でなく、例外の行を出す
  const why = () => { const ls = (r.stderr || r.stdout || '').trim().split('\n'); return ls.find(l => /Error|エラー/.test(l)) || ls.pop() || '終了コード ' + r.status; };
  (r.status === 0 ? ok : ng).push(n + (r.status === 0 ? '' : ': ' + why()));
}
const py = ['python3', 'python', 'py'].find(c => spawnSync(c, ['--version'], { encoding: 'utf8' }).status === 0);
// Python で見本を作る台本 (numpy・Pillow・tifffile・imagecodecs が要る)
const PY_SCRIPTS = ['tiff-pdf-make.py', 'jxl-jxr-make.py', 'tiff-jpeg-make.py', 'tiff-jxl-make.py', 'tiff-codec-make.py'];   // 【変更 0.7972】tiff-jpeg-make.py 【変更 0.8521】tiff-jxl-make.py
// 【変更 0.1821】Python や部品が無いときも、glTF の圧縮の見本 (OPTIONAL) と同じく「飛ばした」にする (失敗にしない)。
//   0.1820 までは 1 で終わり、取り出したばかりの作業ツリーでは、ほかの見本を全部作れても失敗に見えた (31 回目のレビュー T1)
if (!py) skipped.push(PY_SCRIPTS.join('・') + ': Python が見つからない (TIFF・JPEG XL/XR の見本は作らない。試験は飛ぶ)');
else {
  const mods = spawnSync(py, ['-c', 'import numpy, PIL, tifffile, imagecodecs'], { encoding: 'utf8' });
  if (mods.status !== 0) skipped.push(PY_SCRIPTS.join('・') + ': TIFF・JPEG XL/XR の見本は作らない (試験は飛ぶ)。作るには ' + py + ' -m pip install numpy pillow tifffile imagecodecs');
  else for (const n of PY_SCRIPTS) {
    const r = spawnSync(py, ['-I', path.join(dir, n)], { cwd: root, encoding: 'utf8' });
    (r.status === 0 ? ok : ng).push(n + (r.status === 0 ? '' : ': ' + ((r.stderr || '').trim().split('\n').pop() || '')));
  }
}
console.log('作った: ' + ok.length + ' 本 (' + ok.join('・') + ')');
for (const s of skipped) console.log('-- 飛ばした: ' + s);
for (const s of ng) console.log('!! ' + s);
process.exitCode = ng.length ? 1 : 0;
