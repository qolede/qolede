// 【追加 0.10771】FFmpeg の部品 (rust/ffmpeg) に要るソースだけを、FFmpeg の配布物から rust/ffmpeg/c/ffmpeg に写す。
//   node tools/ffmpeg-vendor.mjs <FFmpeg 9.1 を展開した所> <configure して make した所>
// configure の引数は rust/ffmpeg/README_qolede.txt にある (wasi-sdk 30 の clang で組む)。make が作った .d (依存の一覧) から
// 使った .c・.h を拾って写し、configure が作った config.h などは絶対パスを消して写す。組む .c の一覧は c/sources.txt。
// FFmpeg の版や選びを変えたときだけ使う (普段は写したものをそのまま npm run wasm -- --only ffmpeg で組む)。
import fs from 'node:fs';
import path from 'node:path';
import { root } from './assemble.mjs';

const [srcDir, buildDir] = process.argv.slice(2).map(p => p && path.resolve(p));
if (!srcDir || !buildDir) { console.error('使い方: node tools/ffmpeg-vendor.mjs <FFmpeg のソース> <組み立てた所>'); process.exit(1); }
const out = path.join(root, 'rust', 'ffmpeg', 'c', 'ffmpeg');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);   // フォルダーの中のファイルを下まで集める
const all = walk(buildDir).filter(f => !f.includes(path.sep + 'src' + path.sep));
const objs = all.filter(f => f.endsWith('.o')).map(f => path.relative(buildDir, f).split(path.sep).join('/')).sort();
const deps = new Set();
for (const d of all.filter(f => f.endsWith('.d'))) {
  for (const w of fs.readFileSync(d, 'utf8').replaceAll('\\\n', ' ').split(/\s+/)) if (w && !w.endsWith(':')) deps.add(w);
}
// glue.c が使う見出しも足す (make の .d には無い)
for (const h of ['libavformat/avformat.h', 'libavcodec/avcodec.h', 'libavutil/channel_layout.h', 'libavutil/mem.h', 'libswresample/swresample.h']) deps.add('src/' + h);
fs.rmSync(out, { recursive: true, force: true });
let n = 0;
const gen = [];
for (const w of [...deps].sort()) {
  if (path.isAbsolute(w)) continue;   // wasi-sdk の見出し
  if (w.startsWith('src/')) {
    const rel = w.slice(4), to = path.join(out, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(srcDir, rel), to);
    n++;
  } else gen.push(w);
}
// configure・make が作ったもの。config.h の FFMPEG_CONFIGURATION は置き場の絶対パスを含むので、引数だけに直す
for (const w of gen) {
  let t = fs.readFileSync(path.join(buildDir, w), 'utf8');
  if (w === 'config.h') {
    t = t.replace(/^#define FFMPEG_CONFIGURATION .*$/m, '#define FFMPEG_CONFIGURATION "' + fs.readFileSync(path.join(root, 'rust', 'ffmpeg', 'configure-args.txt'), 'utf8').trim().replaceAll('"', '\\"') + '"');
    if (/\/(home|Users|tmp)\//.test(t)) { console.error('config.h に置き場のパスが残っています'); process.exit(1); }
  }
  fs.mkdirSync(path.dirname(path.join(out, w)), { recursive: true });
  fs.writeFileSync(path.join(out, w), t);
}
for (const f of ['COPYING.LGPLv2.1', 'CREDITS', 'LICENSE.md', 'VERSION', 'RELEASE']) if (fs.existsSync(path.join(srcDir, f))) fs.copyFileSync(path.join(srcDir, f), path.join(out, f));
fs.writeFileSync(path.join(root, 'rust', 'ffmpeg', 'c', 'sources.txt'), objs.map(o => o.replace(/\.o$/, '.c')).join('\n') + '\n');
console.log('写した: ' + n + ' 本 + 作ったもの ' + gen.length + ' 本。組む .c: ' + objs.length + ' 本');
