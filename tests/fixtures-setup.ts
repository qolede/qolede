// 【追加 0.910】試験の見本はリポジトリに入れない (tests/fixtures の中は台本だけ)。Node で作れる見本は、
// 単体試験の始めに無ければ作る (中身はいつも同じになる)。Python・LibreOffice などが要る見本は作らず、
// それを使う試験は見本が無ければ飛ばす (各台本の頭に作り方)。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FX = path.resolve(__dirname, 'fixtures');
// [台本, できるもの (これが無ければ作る)]
const MAKERS: [string, string][] = [
  ['make.mjs', 'min.dxf'],
  ['dgn-make.mjs', 'dgn'],
  ['dgn-v8-make.mjs', 'dgn/v8-min.dgn'],
  ['dwf-make.mjs', 'dwf'],
  ['fmt-make.mjs', 'fmt'],
];

// 【追加 0.4361】snapshot (tests/unit/__snapshots__。.gitignore で各自の手元にだけある) は、書いた時の版を .version に控え、版が変わっていたら
//   消して書き直させる。0.4341 までは、ずっと前に書いた snapshot が手元に残った作業場所で、その後に版で意図して変えた所 (IFC を読む間隔の
//   0.3981 など) のために data-tree-net・reader-trace・html-migrate が落ち、新しく作った作業場所では通るという食い違いが出ていた。
//   同じ版の間 (直している途中) の変化は今までどおり見つかる
const SNAPS = path.resolve(__dirname, 'unit', '__snapshots__');
export function snapshotAppVersion(): string {
  const m = /APP_VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.resolve(__dirname, '..', 'src', 'scripts', 'landing.ts'), 'utf8'));
  return m ? m[1] : '';
}
export function resetStaleSnapshots(dir = SNAPS, ver = snapshotAppVersion()) {
  if (!ver || !fs.existsSync(dir)) return false;
  const stamp = path.join(dir, '.version');
  const old = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8').trim() : '';
  if (old === ver) return false;
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.snap')) fs.rmSync(path.join(dir, f));
  fs.writeFileSync(stamp, ver + '\n');
  return true;
}

export default function setup() {
  resetStaleSnapshots();
  for (const [script, out] of MAKERS) {
    if (fs.existsSync(path.join(FX, out))) continue;
    execFileSync(process.execPath, [path.join(FX, script)], { stdio: 'ignore' });
  }
  // 【追加 0.1030】JWW・JWC の見本 (cad-geometry-test-suite、MIT) は取ってくる。つながらなければ使う試験を飛ばす (台本は失敗しない)
  if (!fs.existsSync(path.join(FX, 'cgts', 'manifest.json'))) {
    try { execFileSync(process.execPath, [path.join(FX, 'cgts-fetch.mjs')], { stdio: 'ignore', timeout: 30000 }); } catch { /* 飛ばす */ }
  }
  // 【追加 0.1081】暗号化した xls の見本 (msoffcrypto-tool、MIT) も取ってくる。つながらなければ使う試験を飛ばす
  if (!fs.existsSync(path.join(FX, 'offcrypto', 'plain.xls'))) {
    try { execFileSync(process.execPath, [path.join(FX, 'offcrypto-fetch.mjs')], { stdio: 'ignore', timeout: 60000 }); } catch { /* 飛ばす */ }
  }
  // 【追加 0.1082】.ppt の見本 (Apache POI、Apache-2.0) も取ってくる。つながらなければ使う試験を飛ばす
  // 【変更 0.7933】0.7931 で足した見本 (53446.ppt) が無いときも取ってくる (有るものは取り直さない)
  if (!fs.existsSync(path.join(FX, 'poi-ppt', '53446.ppt'))) {
    try { execFileSync(process.execPath, [path.join(FX, 'poi-ppt-fetch.mjs')], { stdio: 'ignore', timeout: 60000 }); } catch { /* 飛ばす */ }
  }
  // 【追加 0.1083】Excel 5.0 / 95・Word 6.0 / 95 の見本 (Apache POI、Apache-2.0)
  if (!fs.existsSync(path.join(FX, 'poi-old', 'hyperlink.doc'))) {
    try { execFileSync(process.execPath, [path.join(FX, 'poi-old-fetch.mjs')], { stdio: 'ignore', timeout: 60000 }); } catch { /* 飛ばす */ }
  }
  // 【追加 0.7933】パスワードで暗号化した .doc・.xls・.ppt (0.7932) と Word 6.0 / 95 のコメントの見本 (0.7933)
  if (!fs.existsSync(path.join(FX, 'poi-crypt', 'cryptoapi-proc2356.ppt'))) {
    try { execFileSync(process.execPath, [path.join(FX, 'poi-crypt-fetch.mjs')], { stdio: 'ignore', timeout: 60000 }); } catch { /* 飛ばす */ }
  }
  if (!fs.existsSync(path.join(FX, 'word6', '381233.doc'))) {
    try { execFileSync(process.execPath, [path.join(FX, 'word6-fetch.mjs')], { stdio: 'ignore', timeout: 60000 }); } catch { /* 飛ばす */ }
  }
  // 【追加 0.3231】FBX・3DS の見本 (assimp の test/models、BSD-3-Clause)
  if (!fs.existsSync(path.join(FX, 'assimp-mesh', '3DS_test1.3ds'))) {
    try { execFileSync(process.execPath, [path.join(FX, 'assimp-mesh-fetch.mjs')], { stdio: 'ignore', timeout: 120000 }); } catch { /* 飛ばす */ }
  }
}
