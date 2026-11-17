// 【追加 0.594】rust/ の部品を WebAssembly に組み立て、gzip + base64 にして src/vendor/packs に置く。
//   npm run wasm          (Rust と wasm32-unknown-unknown が要る。crate は使わないのでネットもリンカーも要らない)
//   npm run wasm -- --check   (作り直して、コミットされた pack と同じバイトか確かめる。書き換えない)
// できた pack はコミットするので、Rust が無くても npm run release は通る。大きさとハッシュは docs/wasm.txt に残す。
// target は OneDrive の同期を避けて一時フォルダに置く。
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { root, srcDir } from './assemble.mjs';

const MODULES = [{ name: 'inflate', pack: 'qd-inflate-pack.b64' }, { name: 'sha256', pack: 'qd-sha256-pack.b64' }];   // 【変更 0.898】sha256 を足した
const check = process.argv.includes('--check');
const target = path.join(os.tmpdir(), 'qolede-wasm-target');
const r = spawnSync('cargo', ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown'], { cwd: path.join(root, 'rust'), stdio: 'inherit', shell: false, env: { ...process.env, CARGO_TARGET_DIR: target } });
if (r.status !== 0) { console.error('cargo build が通りませんでした: ' + (r.error ? r.error.message : '終了コード ' + r.status)); process.exit(1); }
const lines = ['# rust/ から作った wasm の記録 (tools/wasm-build.mjs が書く)。名前 / wasm のバイト数 / pack のバイト数 / wasm の SHA-256'];
let same = true;
for (const m of MODULES) {
  const wasm = fs.readFileSync(path.join(target, 'wasm32-unknown-unknown', 'release', m.name + '.wasm'));
  const b64 = zlib.gzipSync(wasm, { level: 9 }).toString('base64') + '\n';
  const out = path.join(srcDir, 'vendor', 'packs', m.pack);
  const sha = crypto.createHash('sha256').update(wasm).digest('hex');
  if (check) {
    const eq = fs.existsSync(out) && fs.readFileSync(out, 'utf8') === b64;
    console.log(m.name + ': ' + (eq ? '同じ' : '違う'));
    same &&= eq;
  } else fs.writeFileSync(out, b64);
  lines.push(`${m.name} ${wasm.length} ${b64.length} ${sha}`);
  console.log(`${m.name}: wasm ${wasm.length.toLocaleString()} バイト → pack ${b64.length.toLocaleString()} バイト  ${sha}`);
}
if (!check) fs.writeFileSync(path.join(root, 'docs', 'wasm.txt'), lines.join('\n') + '\n');
process.exit(same ? 0 : 1);
