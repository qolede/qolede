// 【追加 0.447】版を出す前の確かめを、まとめて走らせる。
//   npm run verify                         型の検査・import の向き・単体試験・組み立て・回帰試験・煙試験
//   npm run verify -- --base <フォルダ>     回帰試験の結果を、前の版の結果 (tests/regress/out/<前の版> など) と比べる
//   npm run verify -- --quick              回帰試験と煙試験を飛ばす (ブラウザを使わないものだけ)
// 0.446 までは、この 6 つを手で順に回していた。どれかが通らなければ、最後に 1 で終わる。
// 組み立てた HTML は dist/index.html (版の HTML は今までどおり npm run release で出す)。
// 回帰試験の画面は tests/regress/out/verify に撮る。前の版と比べたとき、起動画面 (start) は版番号の欄の分だけ必ず違うので、
// start だけが違うときは「通った」とする。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { root } from './assemble.mjs';

const args = process.argv.slice(2);
const quick = args.includes('--quick');
const bi = args.indexOf('--base');
const base = bi >= 0 ? path.resolve(args[bi + 1] || '') : null;
if (base && !fs.existsSync(path.join(base, 'results.json'))) { console.error('比べる結果が見つからない: ' + base); process.exit(1); }

const node = process.execPath;
const results = [];
// 1 つの確かめを走らせ、judge で通ったかを決めて results に残す
function run(name, cmd, cmdArgs, judge) {
  const t0 = Date.now();
  console.log('\n== ' + name);
  const r = spawnSync(cmd, cmdArgs, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, shell: false });
  const out = (r.stdout || '') + (r.stderr || '');
  const res = judge(r.status, out);
  console.log(res.show.trimEnd());
  results.push({ name, ok: res.ok, note: res.note || '', sec: ((Date.now() - t0) / 1000).toFixed(0) });
  return res.ok;
}
// 出力の最後の n 行
const tail = (s, n) => s.trimEnd().split('\n').slice(-n).join('\n');

run('型の検査 (typecheck)', node, ['tools/typecheck.mjs'], (code, out) => {
  const ok = code === 0 && /^エラー 0 件/m.test(out) && /モジュール \(tsconfig\.json\): エラー 0 件/.test(out);   // 【変更 0.1516】厳しい検査 (strict-check) の「指摘 0 件」は見ない (モジュールの検査と同じだったので外した)
  return { ok, show: ok ? tail(out, 2) : out };
});
run('import の向き (deps-check)', node, ['tools/deps-check.mjs'], (code, out) => ({ ok: code === 0, show: out }));
// 【追加 0.874】(0.848 のレビュー D9) 対応形式の一覧の正本 (md) と、画面が読むデータ (src/scripts/format-catalog.ts) が合っているか。
// 0.873 までは --check をどこからも呼ばず、片方だけ直してもずれに気付けなかった
run('PDFium の Worker の Qolédé の部分 (pdfium-pack --check)', node, ['tools/pdfium-pack.mjs', '--check'], (code, out) => ({ ok: code === 0, show: tail(out, 2) }));   // 【追加 0.1061】
run('対応形式の一覧 (format-catalog --check)', node, ['tools/format-catalog.mjs', '--check'], (code, out) => ({ ok: code === 0, show: tail(out, 4) }));
run('単体試験 (vitest)', node, [path.join('node_modules', 'vitest', 'vitest.mjs'), 'run', '--reporter=verbose'], (code, out) => {
  out = out.replace(/\x1b\[[0-9;]*m/g, '');
  const m = /Tests\s+(.*)/.exec(out);
  // 【追加 0.448】外の見本をいくつ試したか (tests/unit の「外の見本」の試験の名前)
  const samples = out.split('\n').filter(l => /外の見本/.test(l)).map(l => l.replace(/^.*> /, '').replace(/\s+\d+ms$/, '').trim());
  const show = (code === 0 ? (m ? 'Tests ' + m[1] : 'ok') : out.split('\n').filter(l => /FAIL|×|Error|expected/.test(l)).slice(0, 40).join('\n')) +
    (samples.length ? '\n' + samples.join('\n') : '');
  return { ok: code === 0, note: m ? m[1].trim() : '', show };
});
const built = run('組み立て (vite build)', node, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'error'], (code, out) => {
  const ok = code === 0 && fs.existsSync(path.join(root, 'dist', 'index.html'));
  return { ok, show: ok ? 'dist/index.html ' + fs.statSync(path.join(root, 'dist', 'index.html')).size + ' バイト' : out };
});
if (!quick && built) {
  const outDir = path.join(root, 'tests', 'regress', 'out', 'verify');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const html = path.join(outDir, 'qolede.html');
  fs.copyFileSync(path.join(root, 'dist', 'index.html'), html);
  run('回帰試験 (画面を撮る)', node, ['tests/regress/run.mjs', html, outDir], (code, out) => {
    const skipped = (out.match(/飛ばし|読めない/g) || []).length;
    return { ok: code === 0 || code === null, note: skipped ? '飛ばした見本あり' : '', show: tail(out, 3) };
  });
  if (base) {
    run('前の版と比べる (compare)', node, ['tests/regress/compare.mjs', base, outDir], (code, out) => {
      const diff = out.split('\n').filter(l => l.trim() && !/同じ$/.test(l));
      const ok = diff.every(l => /^start\s/.test(l));
      return { ok, note: diff.length ? diff.map(l => l.trim()).join('; ') : '全部同じ', show: diff.join('\n') || '全部同じ' };
    });
  }
  run('煙試験 (smoke)', node, ['tests/regress/smoke.mjs', html], (code, out) => ({ ok: /エラーなし/.test(out), show: tail(out, 4) }));
  run('早押しと外に置いた部品 (Edge)', node, ['tests/regress/early-click-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /エラーなし/.test(out), show: tail(out, 4) }));   // 【追加 0.1811】
  run('消毒と iframe (Edge)', node, ['tests/regress/sanitize-browser.mjs', html], (code, out) => ({ ok: code === 0 && /エラーなし/.test(out), show: tail(out, 4) }));   // 【追加 0.542】
  run('TIFF を PDFium で (Edge)', node, ['tests/regress/tiff-pdf-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /エラーなし/.test(out), show: tail(out, 4) }));   // 【追加 0.685】
  run('TIFF を窓で (Edge)', node, ['tests/regress/tiff-pane-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /エラーなし/.test(out), show: tail(out, 4) }));   // 【追加 0.687】
  run('JPEG XL・JPEG XR (Edge)', node, ['tests/regress/jxl-jxr-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /エラーなし/.test(out), show: tail(out, 4) }));   // 【追加 0.736】
  run('画像のブラウザ・自前の振り分け (Edge)', node, ['tests/regress/native-img-smoke.mjs', html, 'msedge'], (code, out) => ({ ok: code === 0 && /エラーなし/.test(out), show: tail(out, 4) }));   // 【追加 0.802】
  run('使う人の目の直し (Edge)', node, ['tests/regress/usability-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /エラーなし/.test(out), show: tail(out, 4) }));   // 【追加 0.1040】
  run('ツールバーの欄のポップオーバー (Edge)', node, ['tests/regress/popover-1244.mjs', html], (code, out) => ({ ok: code === 0 && /すべて合格/.test(out), show: tail(out, 4) }));   // 【追加 0.1244】
  run('全面の窓の <dialog> (Edge)', node, ['tests/regress/dialog-1245.mjs', html], (code, out) => ({ ok: code === 0 && /すべて合格/.test(out), show: tail(out, 4) }));   // 【追加 0.1245】
  run('窓の中の知らせ・選択欄の一覧のキー (Edge)', node, ['tests/regress/review-1261.mjs', html], (code, out) => ({ ok: code === 0 && /すべて合格/.test(out), show: tail(out, 4) }));   // 【追加 0.1261】
  run('SIMA の画地番号・壊れた数の glTF (Edge)', node, ['tests/regress/review-1281.mjs', html], (code, out) => ({ ok: code === 0 && /すべて合格/.test(out), show: tail(out, 4) }));   // 【追加 0.1281】
  run('2 つのメンバーの gzip・壊れた図面の知らせ (Edge)', node, ['tests/regress/review-1301.mjs', html], (code, out) => ({ ok: code === 0 && /すべて合格/.test(out), show: tail(out, 4) }));   // 【追加 0.1301】
  run('XML の文字コードの宣言・検索の NFKC (Edge)', node, ['tests/regress/review-1321.mjs', html], (code, out) => ({ ok: code === 0 && /すべて合格/.test(out), show: tail(out, 4) }));   // 【追加 0.1321】
  run('点群の拡大ボタン (Edge)', node, ['tests/regress/review-1891.mjs', html], (code, out) => ({ ok: code === 0 && /すべて合格/.test(out), show: tail(out, 4) }));   // 【追加 0.1891】
  run('右回転・左回転 (Edge)', node, ['tests/regress/rotate-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /すべて ok/.test(out), show: tail(out, 4) }));   // 【追加 0.2221】
  run('Office の数式・新しいグラフ (Edge)', node, ['tests/regress/ooxml-extras-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /エラーなし/.test(out), show: tail(out, 4) }));   // 【追加 0.1106】
  run('EPUB の表示 (Edge)', node, ['tests/regress/epub-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /すべて ok/.test(out), show: tail(out, 4) }));   // 【追加 0.9031】
  run('電子書籍 (漫画の書庫・青空文庫・MOBI・AZW3) の表示 (Edge)', node, ['tests/regress/ebook-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /すべて ok/.test(out), show: tail(out, 4) }));   // 【追加 0.12391】
  run('EPUB の XML を部品と DOMParser で (Edge)', node, ['tests/regress/epub-wasm-compare.mjs', '20000'], (code, out) => ({ ok: code === 0 && /すべて ok/.test(out), show: tail(out, 4) }));   // 【追加 0.9031】
  run('ZIP の展開を部品と内蔵の展開で (Edge)', node, ['tests/regress/zip-wasm-compare.mjs', '20000'], (code, out) => ({ ok: code === 0 && /すべて ok/.test(out), show: tail(out, 4) }));   // 【追加 0.9401】
  run('IFC の流し読みの部品と前の道 (Edge)', node, ['tests/regress/ifc-wasm-compare.mjs', '2000'], (code, out) => ({ ok: code === 0 && /すべて ok/.test(out), show: tail(out, 6) }));   // 【追加 0.9441】
  run('標準PDFの「全体」と 1 ページ目の大きさ (Edge)', node, ['tests/regress/pdf-fit-smoke.mjs', html], (code, out) => ({ ok: code === 0 && /すべて ok/.test(out), show: tail(out, 4) }));   // 【追加 0.9462】
  run('試験の Shift_JIS の表とブラウザ (Edge)', node, ['tests/regress/sjis-compare.mjs', '20000'], (code, out) => ({ ok: code === 0 && /すべて ok/.test(out), show: tail(out, 2) }));   // 【追加 0.9741】DM・SIMA 【変更 0.10041】表は試験だけのもの
  run('部品の文字コード (encoding_rs) とブラウザ (Edge)', node, ['tests/regress/textdec-compare.mjs', '5000'], (code, out) => ({ ok: code === 0 && /すべて ok/.test(out), show: tail(out, 2) }));   // 【追加 0.10041】
}

console.log('\n-- まとめ');
for (const r of results) console.log((r.ok ? '  ok  ' : '  NG  ') + r.name.padEnd(28) + r.sec.padStart(4) + ' 秒  ' + r.note);
if (quick) console.log('  (--quick: 回帰試験と煙試験は飛ばした)');
else if (!base) console.log('  (--base を付けると、前の版の回帰試験の結果と比べる)');
process.exit(results.every(r => r.ok) ? 0 : 1);
