// src/manifest.json の順に src/ のファイルをつないだ HTML を返す (tools/build.mjs と vite.config.js が使う)。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';   // 【追加 0.3757】Node 22.13 から
import { parseSync } from 'vite';   // 【追加 0.17002】説明の場所を調べる

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const srcDir = path.join(root, 'src');

// 【追加 0.3757】版番号を置く起動画面のスクリプト (0.3756 までは landing.js)
export const landingPath = path.join(srcDir, 'scripts', 'landing.ts');
// 今の版の番号 (src/scripts/landing.ts の APP_VERSION の「0.」の後ろ。例: '945')
export function currentVersion() {
  const js = fs.readFileSync(landingPath, 'utf8');
  return /const APP_VERSION = '0\.(\d+)';/.exec(js)[1];
}
// 【追加 0.564】今の版の変更履歴のファイル (docs/changes/0NNN.md)
export function currentChangePath() {
  return path.join(root, 'docs', 'changes', currentVersion().padStart(4, '0') + '.md');
}
// 【追加 0.945】配る HTML のファイル名。GitHub の Releases が é を e に直すので、é を使わない (0.944 までは Qolédé0NNN.html)
export const releaseName = (ver) => 'Qolede' + String(ver).padStart(4, '0') + '.html';
// 【追加 0.945】HTML の冒頭の注釈の数行 (版・著作権・使用許諾・ソースの置き場)。0.944 までは今の版の変更点を入れていた
export function headerLines(ver = currentVersion()) {
  return [
    ' Qolédé 0.' + ver + ' (電子成果品/電子納品物ビューワ)',
    ' Copyright (c) 2026 Osamu Sato',
    ' License: GNU General Public License v3.0 (GPL-3.0)',
    ' Source: https://github.com/qolede/qolede',
  ].join('\n') + '\n';
}
// 【追加 0.3757】起動画面のスクリプト (src/scripts/*.ts) の型を消して JS にする (新しい書き方の 2 回目の K12)。
//   モジュールでなく、ページに直に入るスクリプトなので Vite を通らない。型を消すだけで JS になる書き方 (erasableSyntaxOnly) に限っているので、
//   Node の stripTypeScriptTypes で型の所を空白に置き換え、その空白を詰める。字下げ・改行は元のまま残る (説明は下の dropComments が除く)。
//   詰め方: 型の所 (元は空白でない文字が、空白になった所。間の空白も含む) を消し、消した後ろが空白か ) ; , ] } . なら、前の空白も 1 つ消す
//   (「x as T;」→「x;」、「a: string = 1」→「a = 1」)。改行をまたぐ型は書かない (詰めると行が変わる)
export function stripTs(code, file = 'script.ts') {
  const warn = process.emitWarning;
  process.emitWarning = (w, ...rest) => { if (!/stripTypeScriptTypes/.test(String(w))) warn.call(process, w, ...rest); };
  let out;
  try { out = stripTypeScriptTypes(code, { mode: 'strip' }); } finally { process.emitWarning = warn; }
  if (out.length !== code.length) throw new Error(file + ': 型を消すと長さが変わりました (詰められません)');
  const blank = (c) => c === ' ' || c === '\t';
  let r = '', i = 0;
  while (i < code.length) {
    if (out[i] === code[i]) { r += code[i++]; continue; }
    let j = i;
    for (;;) {
      while (j < code.length && out[j] !== code[j]) {
        if (code[j] === '\n' || out[j] === '\n') throw new Error(file + ': 型が改行をまたいでいます (' + (code.slice(0, j).split('\n').length) + ' 行目)');
        j++;
      }
      let k = j;
      while (k < code.length && out[k] === code[k] && blank(code[k])) k++;
      if (k < code.length && k > j && out[k] !== code[k]) { j = k; continue; }
      break;
    }
    if (blank(r.at(-1) ?? '') && (blank(code[j] ?? '') || ');,]}.'.includes(code[j] ?? '\n'))) r = r.slice(0, -1);
    i = j;
  }
  return r;
}
// 【追加 0.17002】起動画面のスクリプトの説明を除く (Vite を通らないので、// の説明も HTML に残っていた)。使用許諾などの残す説明 (/*! */) は残す。
//   説明だけの行は行ごと、コードの後ろの説明は前の空白ごと消す。文字列の中の // を説明と間違えないよう、場所は構文の読み取り (vite の parseSync) で決める
export function dropComments(js, file = 'script.js') {
  const { comments, errors } = parseSync(file, js);
  if (errors.length) throw new Error(file + ': 読めません (' + errors[0].message + ')');
  return cut(js, comments.filter(c => !c.value.startsWith('!')).map(c => [c.start, c.end]));
}
// 文字列から [始め, 終わり] の並びを除く。説明だけの行は行ごと、行の終わりの説明は前の空白ごと消す
function cut(s, ranges) {
  let r = '', at = 0;
  for (const [from, to] of ranges) {
    let a = from, b = to;
    while (a > at && (s[a - 1] === ' ' || s[a - 1] === '\t')) a--;
    const head = a === 0 || s[a - 1] === '\n', tail = b >= s.length || s[b] === '\n';
    if (head && tail) b = Math.min(s.length, b + 1);   // 説明だけの行
    else if (!tail) a = from;   // 後ろに中身が続く
    r += s.slice(at, a); at = b;
  }
  return r + s.slice(at);
}
// 【追加 0.17002】CSS の説明を除く (/*! */ は残す)。文字列と url( ) の中は見ない
export function dropCssComments(css, file = 'style.css') {
  const ranges = [];
  for (const m of css.matchAll(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|url\([^)"']*\)|\/\*[\s\S]*?\*\//g)) {
    if (!m[0].startsWith('/*') || m[0].startsWith('/*!')) continue;
    const end = m.index + m[0].length;
    if (/[\w-]/.test(css[m.index - 1] ?? '') && /[\w-]/.test(css[end] ?? '')) throw new Error(file + ': 説明を除くと前後の語がつながります (' + m[0].slice(0, 40) + ')');
    ranges.push([m.index, end]);
  }
  return cut(css, ranges);
}
// 【追加 0.17002】HTML の説明を除く。残すもの: <!--! … -->、冒頭の 4 行 (@@QD_HEADER@@)、モジュールを入れる印 (qd-main-module。Vite が置き換える)。
//   使用許諾の注釈のファイル (LICENSE_NOTES) は丸ごと残すので、ここを通さない。<script> の中は見ない
export function dropHtmlComments(html) {
  const ranges = [];
  for (const m of html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>|<!--[\s\S]*?-->/g)) {
    if (/^<script|^<!--!|^<!--qd-main-module-->|@@QD_HEADER@@/.test(m[0])) continue;
    ranges.push([m.index, m.index + m[0].length]);
  }
  return cut(html, ranges);
}
// 使用許諾・著作権の表示とソースの入手先を書いた注釈のファイル
const LICENSE_NOTES = /^html\/(18|23|26|28|30)-/;
// src/manifest.json の順に src/ のファイルをつないで HTML を作る。scripts/ の .ts は型の注記を除き、
// 冒頭の注釈 (00-head-changelog.html の @@QD_HEADER@@) は版・著作権・使用許諾・ソースの置き場の 4 行にする
export function assemble() {
  const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
  // 【変更 0.945】HTML の冒頭の注釈には、版・著作権・使用許諾・ソースの置き場だけを入れる (変更点は docs/changes/ に残す)
  const header = () => Buffer.from(headerLines(), 'utf8');
  return Buffer.concat(files.map(f => {
    const b = fs.readFileSync(path.join(srcDir, f));
    if (f.startsWith('scripts/') && f.endsWith('.ts')) return Buffer.from(dropComments(stripTs(b.toString('utf8'), f), f.replace(/\.ts$/, '.js')), 'utf8');   // 【追加 0.3757】K12 【変更 0.17002】dropComments
    if (f.endsWith('.css')) return Buffer.from(dropCssComments(b.toString('utf8'), f), 'utf8');   // 【追加 0.17002】
    if (!f.endsWith('.html') || LICENSE_NOTES.test(f)) return b;
    const s = dropHtmlComments(b.toString('utf8'));   // 【変更 0.17002】説明を除く
    if (f !== 'html/00-head-changelog.html') return Buffer.from(s, 'utf8');
    const at = s.indexOf('@@QD_HEADER@@\n');
    if (at < 0) throw new Error('00-head-changelog.html に @@QD_HEADER@@ が無い');
    return Buffer.concat([Buffer.from(s.slice(0, at), 'utf8'), header(), Buffer.from(s.slice(at + '@@QD_HEADER@@\n'.length), 'utf8')]);
  }));
}

// 組み立てに使ったファイル (Vite の監視用)
export function sourceFiles() {
  const { files } = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8'));
  return [path.join(srcDir, 'manifest.json'), currentChangePath(), ...files.map(f => path.join(srcDir, f))];
}
