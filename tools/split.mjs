// Qolédé の単一 HTML を src/ のファイルに切り分ける。中身は 1 バイトも変えない。
//   node tools/split.mjs <Qolede0NNN.html>
// src/manifest.json の順に src/ のファイルをつなぐと、元の HTML に戻る (tools/build.mjs)。
// 切り分けの単位は、トップレベルの <style> と <script> の中身。それ以外 (HTML と注釈) は
// その間の断片として残す。<!-- --> の中の <script> は HTML の読み方どおり飛ばす。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const input = process.argv[2];
if (!input) { console.error('usage: node tools/split.mjs <Qolede0NNN.html>'); process.exit(1); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');
const html = fs.readFileSync(input, 'utf8');
if (html.includes('\r')) throw new Error('CR が含まれている (改行は LF のはず)');

const parts = [];   // { kind: 'html' | 'style' | 'script', text, attrs }
let pos = 0, last = 0;
// トップレベルの <script>・<style> の始まりと、注釈の始まりを探す
const open = /<!--|<(script|style)\b([^>]*)>/gi;
while (true) {
  open.lastIndex = pos;
  const m = open.exec(html);
  if (!m) break;
  if (m[0] === '<!--') {
    const e = html.indexOf('-->', m.index + 4);
    if (e < 0) throw new Error('閉じていない注釈: ' + m.index);
    pos = e + 3;
    continue;
  }
  const tag = m[1].toLowerCase();
  const bodyStart = m.index + m[0].length;
  const close = html.toLowerCase().indexOf('</' + tag, bodyStart);
  if (close < 0) throw new Error('閉じていない <' + tag + '>: ' + m.index);
  parts.push({ kind: 'html', text: html.slice(last, bodyStart) });
  parts.push({ kind: tag, text: html.slice(bodyStart, close), attrs: m[2] });
  last = pos = close;
}
parts.push({ kind: 'html', text: html.slice(last) });

// 属性の値を取る
const attr = (a, n) => { const m = new RegExp('\\b' + n + '="([^"]*)"').exec(a || ''); return m ? m[1] : null; };
// 切り分けたものの置き場と名前を、種類・id・中身の決まった文字で決める
function nameOf(p) {
  if (p.kind === 'style') return { dir: 'styles', base: 'app', ext: '.css' };
  const id = attr(p.attrs, 'id'), type = attr(p.attrs, 'type');
  if (type === 'application/octet-stream') return { dir: 'vendor/packs', base: id, ext: '.b64' };
  if (id === 'qd-dompurify' || id === 'qd-markdown-it') return { dir: 'vendor', base: id.replace(/^qd-/, ''), ext: '.js' };
  if (id) return { dir: 'scripts', base: id, ext: '.js' };
  if (p.text.includes("const APP_VERSION =")) return { dir: 'scripts', base: 'landing', ext: '.js' };
  if (p.text.includes('(function(global)')) return { dir: 'scripts', base: 'app', ext: '.js' };
  if (p.text.includes('currentCadRenderer')) return { dir: 'scripts', base: 'cad-renderer-global', ext: '.js' };
  if (p.text.includes('EDelivViewer')) return { dir: 'scripts', base: 'sanitize', ext: '.js' };
  return { dir: 'scripts', base: 'script', ext: '.js' };
}

// 今の manifest と区切りの数が同じなら、今のファイル名をそのまま使う (名前を付け直した分を保つ)
let keep = null;
try {
  const prev = JSON.parse(fs.readFileSync(path.join(srcDir, 'manifest.json'), 'utf8')).files;
  if (prev.length === parts.length) keep = prev;
} catch { /* 初めて */ }
fs.rmSync(srcDir, { recursive: true, force: true });
const manifest = [];
const used = new Set();
parts.forEach((p, i) => {
  const no = String(i).padStart(3, '0');
  let rel;
  if (keep) rel = keep[i];
  else if (p.kind === 'html') rel = 'html/' + no + '.html';
  else {
    const n = nameOf(p);
    let base = n.base;
    while (used.has(n.dir + '/' + base)) base += '-2';
    used.add(n.dir + '/' + base);
    rel = n.dir + '/' + base + n.ext;
  }
  const file = path.join(srcDir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, p.text);
  manifest.push(rel);
});
fs.writeFileSync(path.join(srcDir, 'manifest.json'), JSON.stringify({ from: path.basename(input), files: manifest }, null, 2) + '\n');
console.log(parts.length + ' files from ' + path.basename(input));
