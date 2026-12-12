// Vite で組み立てて、版の HTML (../Qolede0NNN.html。0.944 までは ../Qolédé0NNN.html) を出す。既にあるファイルは上書きしない。
//   node tools/release.mjs
//   node tools/release.mjs --verify   (【追加 0.3541】先に npm run verify -- --quick (型の検査・import の向き・単体試験・組み立て) を走らせ、通らなければ出さない)
// 版番号は src/scripts/landing.js の APP_VERSION から取る (先に node tools/bump.mjs で上げておく)。
// 先頭の変更履歴の一番上の版が APP_VERSION と合っているかも確かめる。
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { currentChangePath, releaseName, root, srcDir } from './assemble.mjs';
import { addToManifest, hashLine, manifestEntry, manifestLine, sha256Of } from './release-hash.mjs';

const js = fs.readFileSync(path.join(srcDir, 'scripts', 'landing.js'), 'utf8');
const ver = /const APP_VERSION = '0\.(\d+)';/.exec(js)[1];
const nnnn = ver.padStart(4, '0');
const head = fs.readFileSync(path.join(srcDir, 'html', '00-head-changelog.html'), 'utf8');
// 【変更 0.564】変更履歴は docs/changes/0NNN.md
if (!fs.existsSync(currentChangePath())) { console.error('変更点のファイルが無い: ' + currentChangePath()); process.exit(1); }
const change = fs.readFileSync(currentChangePath(), 'utf8');
const top = /Qolédé 0\.(\d+) \(/.exec(change);
if (!top || top[1] !== ver) { console.error(`変更点のファイルの版 (0.${top && top[1]}) と APP_VERSION (0.${ver}) が合わない`); process.exit(1); }
if (change.includes('-->')) { console.error('変更点のファイルに注釈の閉じる記号がある (HTML の注釈が途中で閉じる)'); process.exit(1); }
// 【追加 0.454】タブの題名 (<title>) も同じ版か。bump が書き換えるので、手で APP_VERSION だけ直したときに止まる
const title = /<title>([^<]*)<\/title>/.exec(head);
if (!title || title[1] !== 'Qolédé 0.' + ver) { console.error(`<title> (${title && title[1]}) が「Qolédé 0.${ver}」と合わない (src/html/00-head-changelog.html)`); process.exit(1); }
if (change.includes('(ここに、何をなぜ変えたかを書く。')) { console.error('変更点の欄がまだ書かれていない (' + currentChangePath() + ')'); process.exit(1); }

const dest = path.resolve(root, '..', releaseName(nnnn));
// 【変更 0.945】é の付いた前の名前 (Qolédé0NNN.html) で同じ版があっても止める
const others = [path.resolve(root, '..', '..', '一太郎文書ファイル解析', releaseName(nnnn)), path.resolve(root, '..', 'Qolédé' + nnnn + '.html')];
if ([dest, ...others].some(f => fs.existsSync(f))) { console.error('既にある: ' + releaseName(nnnn) + ' (版を上げてください)'); process.exit(1); }
// 【追加 0.948】docs/releases.txt に同じ版が既にあれば、HTML と .sha256 を書く前に止める。0.946 までは書いた後で止まり、
// 記録と違うハッシュの HTML が残った
if (manifestEntry(path.join(root, 'docs', 'releases.txt'), ver)) { console.error('docs/releases.txt に 0.' + ver + ' が既にある (版を上げてください)'); process.exit(1); }

// 【追加 0.3541】--verify を付けると、出す前に型の検査・import の向き・単体試験などを通す (npm run verify -- --quick。0.418 のレビューの S1)。
// 既定にしなかったのは、時間で決まる単体試験 (2 乗の時間にならないことを測るもの) が、全部を並べて走らせる重い時に時々落ち、
// 通るはずの版まで出せなくなったため (0.3541 で試した)
if (process.argv.includes('--verify')) {
  const { spawnSync } = await import('node:child_process');
  console.log('出す前の確かめ (npm run verify -- --quick) を走らせます');
  const r = spawnSync(process.execPath, [path.join(root, 'tools', 'verify.mjs'), '--quick'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) { console.error('出す前の確かめが通らなかったので、版の HTML は出しません'); process.exit(1); }
}
await build({ root, logLevel: 'warn' });
const out = fs.readFileSync(path.join(root, 'dist', 'index.html'));
if (out.includes(13)) { console.error('CR が含まれている (改行は LF のはず)'); process.exit(1); }
// 【追加 0.289】スクリプトの中に「<!--」があり、その後に「<script」の文字があると、HTML の読み方で
// その </script> ではスクリプトが閉じず、後ろの HTML までスクリプトとして読まれて止まる (0.289 の試作で起きた)。
{
  const html = out.toString('utf8');
  // スクリプトの外の <!-- --> は飛ばして、本物の <script> だけを見る (tools/split.mjs と同じ読み方)
  const re = /<!--|<script\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (m[0] === '<!--') { const e = html.indexOf('-->', m.index + 4); re.lastIndex = e < 0 ? html.length : e + 3; continue; }
    const start = m.index + m[0].length, end = html.toLowerCase().indexOf('</script', start);
    re.lastIndex = end < 0 ? html.length : end;
    const body = html.slice(start, end), k = body.indexOf('<!--');
    if (k >= 0 && /<script/i.test(body.slice(k))) {
      const line = html.slice(0, m.index).split('\n').length;
      console.error(`${line} 行目からのスクリプトの中に「<!--」の後の「<script」がある。注釈の中の <script は script# などに書き換える`);
      process.exit(1);
    }
  }
}
// 【追加 0.3541】JS の文字列や注釈の中の「</script」で、スクリプトが途中で閉じていないか (tools/script-close.mjs)
{
  const { scriptCloseProblems } = await import('./script-close.mjs');
  const hits = scriptCloseProblems(out.toString('utf8'));
  if (hits.length) {
    console.error('スクリプトが途中の「</script」で閉じている所が ' + hits.length + ' か所ある。JS の中の </script は <\\/script と書く');
    for (const h of hits.slice(0, 10)) console.error('  ' + h.line + ' 行目: ' + h.around);
    process.exit(1);
  }
}
// 【追加 0.849】名前の無い上限の式 (「512 * MB;」など) が残っていれば止める (N2・F1。tools/unnamed-limits.mjs)
{
  const { unnamedLimits } = await import('./unnamed-limits.mjs');
  const hits = unnamedLimits(out.toString('utf8'));
  if (hits.length) {
    console.error('名前の無い上限の式が ' + hits.length + ' 件ある。src/common/limits.ts の上限は mb(N) で書く');
    for (const h of hits.slice(0, 10)) console.error('  ' + h.line + ' 行目: ' + h.around);
    process.exit(1);
  }
}
fs.writeFileSync(dest, out, { flag: 'wx' });
console.log(dest + ' ' + out.length + ' バイト');
// 【追加 0.565】版の HTML のハッシュを残す。npm run repro で組み立て直して確かめられる
const hash = sha256Of(out);
fs.writeFileSync(dest + '.sha256', hashLine(hash, path.basename(dest)), { flag: 'wx' });
const day = /const APP_UPDATED = '([^']*)';/.exec(js)[1];
addToManifest(path.join(root, 'docs', 'releases.txt'), manifestLine(ver, hash, out.length, day));
console.log('sha256 ' + hash);
// 【追加 0.847】レビューの ID と変更点の照合 (取り込み漏れの警告。止めはしない)
{
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [path.join(root, 'tools', 'change-ids.mjs')], { encoding: 'utf8' });
  process.stdout.write((r.stdout || '') + (r.stderr || ''));
}
console.log('次: 回帰試験 (node tests/regress/run.mjs ...) で前の版と比べ、git commit する');
