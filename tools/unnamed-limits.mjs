// 【追加 0.849】組み立てた HTML に、名前の無い上限の式 (「512 * MB;」「mb(64);」) が残っていないかを見る (リファクタリング提案 N2・F1)。
//   node tools/unnamed-limits.mjs ../Qolede0NNN.html     見つかれば 1 で終わる
// release.mjs も、版の HTML を書く前にこれで確かめ、見つかれば止める。
//
// なぜ: 上限の台帳 (src/common/limits.ts) の定数のうち、その画面のバンドルで使わないものは、組み立てが宣言を落として
// 式だけを文として残すことがあった (0.766 の配布 HTML で 21 件。F1)。0.817 で台帳を副作用の無い mb(N) にして 0 件にした。
// その形が崩れたとき (台帳に「N * MB」を書き戻したとき、組み立ての部品が変わったとき) に、ここで気づく。
// 組み立ては名前を MB$1・mb$1 のように付け直すので、それも拾う。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 数 (小数・指数つきも)、文の頭に「N * MB;」「mb(N);」だけが残った所
const NUM = String.raw`\d+(?:\.\d+)?(?:e\d+)?`;
const UNNAMED = new RegExp(String.raw`(?:^|(?<=[;{}]))\s*(${NUM}\s*\*\s*MB(?:\$\d+)?|mb(?:\$\d+)?\(\s*${NUM}\s*\))\s*;`, 'gm');

/** 名前の無い上限の式を、前後の文字と一緒に返す */
export function unnamedLimits(html) {
  const out = [];
  for (const m of html.matchAll(UNNAMED)) {
    const at = m.index + m[0].indexOf(m[1]);
    out.push({ expr: m[1], line: html.slice(0, at).split('\n').length, around: html.slice(Math.max(0, at - 60), at + m[1].length + 40).replace(/\s+/g, ' ') });
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) { console.error('使い方: node tools/unnamed-limits.mjs ../Qolede0NNN.html'); process.exit(2); }
  const hits = unnamedLimits(fs.readFileSync(file, 'utf8'));
  if (!hits.length) { console.log('名前の無い上限の式: 0 件'); process.exit(0); }
  console.error('名前の無い上限の式が ' + hits.length + ' 件あります (src/common/limits.ts は mb(N) で書く)');
  for (const h of hits.slice(0, 30)) console.error('  ' + h.line + ' 行目: ' + h.around);
  process.exit(1);
}
