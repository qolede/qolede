// 版を上げる。src/scripts/landing.ts の APP_VERSION・APP_UPDATED を書き換え、
// docs/changes/0NNN.md に、その版の変更点を書く欄を作る (0.563 までは src/html/00-head-changelog.html の先頭)。
// 【追加 0.454】同じファイルの <title> も「Qolédé 0.NNN」に書き換える (release が APP_VERSION と照らし合わせる)。
//   node tools/bump.mjs          (両フォルダにある Qolede0NNN.html・Qolédé0NNN.html と今の版のうち、最も大きい版 + 1)
//   node tools/bump.mjs 0290     (版を指定する。割り当てられた版番号があるときはこちら)
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';

const landing = path.join(srcDir, 'scripts', 'landing.ts');
const head = path.join(srcDir, 'html', '00-head-changelog.html');
let js = fs.readFileSync(landing, 'utf8');
const cur = Number(/const APP_VERSION = '0\.(\d+)';/.exec(js)[1]);

const dirs = [path.resolve(root, '..'), path.resolve(root, '..', '..', '一太郎文書ファイル解析')];
let max = cur;
for (const d of dirs) {
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) {
    const m = /^Qol(?:édé|ede)(\d{4,5})\.html$/   /* 【変更 0.10021】0.10000 から 5 桁 */.exec(f.normalize('NFC'));
    if (m) max = Math.max(max, Number(m[1]));
  }
}
const arg = process.argv[2];
const next = arg ? Number(arg) : max + 1;
if (!(next > cur)) { console.error('今の版 0.' + cur + ' より大きい版を指定してください'); process.exit(1); }
const ver = '0.' + next, nnnn = String(next).padStart(4, '0');
if (dirs.some(d => ['Qolede', 'Qolédé'].some(n => fs.existsSync(path.join(d, n + nnnn + '.html'))))) {
  console.error('Qolede' + nnnn + '.html は既にある。別の版を指定してください'); process.exit(1);
}
// 【追加 0.953】変更点のファイルが既にあれば、何も書き換える前に止まる。0.952 までは版番号を書き換えた後で止まり、
// もう一度動かすと版が 1 つ飛んだ (0.952 のレビュー T-4)
if (fs.existsSync(path.join(root, 'docs', 'changes', nnnn + '.md'))) {
  console.error('docs/changes/' + nnnn + '.md は既にある。消すか、別の版を指定してください'); process.exit(1);
}

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
js = js.replace(/const APP_VERSION = '[^']*';/, `const APP_VERSION = '${ver}';`)
       .replace(/const APP_UPDATED = '[^']*';/, `const APP_UPDATED = '${today}';`);
fs.writeFileSync(landing, js);

let h = fs.readFileSync(head, 'utf8');
h = h.replace(/<title>[^<]*<\/title>/, `<title>Qolédé ${ver}</title>`);
fs.writeFileSync(head, h);
// 【変更 0.564】変更点の欄は docs/changes/0NNN.md に作る (HTML の冒頭へは組み立てのときに入る)。既にあれば止まる
const changes = path.join(root, 'docs', 'changes');
fs.mkdirSync(changes, { recursive: true });
fs.writeFileSync(path.join(changes, nnnn + '.md'), ` Qolédé ${ver} (電子成果品/電子納品物ビューワ)\n\n ■ ${ver} での変更点 (ここに、何をなぜ変えたかを書く。0.${cur} が土台)\n   ・版番号を ${ver} にした。\n\n`, { flag: 'wx' });
console.log(`0.${cur} → ${ver} (更新日 ${today})。docs/changes/${nnnn}.md に変更点を書いてください。`);
