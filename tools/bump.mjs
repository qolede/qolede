// 版を上げる。src/scripts/landing.js の APP_VERSION・APP_UPDATED を書き換え、
// src/html/00-head-changelog.html の先頭に、その版の変更点を書く欄を足す。
// 【追加 0.454】同じファイルの <title> も「Qolédé 0.NNN」に書き換える (release が APP_VERSION と照らし合わせる)。
//   node tools/bump.mjs          (両フォルダにある Qolédé0NNN.html と今の版のうち、最も大きい版 + 1)
//   node tools/bump.mjs 0290     (版を指定する。割り当てられた版番号があるときはこちら)
import fs from 'node:fs';
import path from 'node:path';
import { root, srcDir } from './assemble.mjs';

const landing = path.join(srcDir, 'scripts', 'landing.js');
const head = path.join(srcDir, 'html', '00-head-changelog.html');
let js = fs.readFileSync(landing, 'utf8');
const cur = Number(/const APP_VERSION = '0\.(\d+)';/.exec(js)[1]);

const dirs = [path.resolve(root, '..'), path.resolve(root, '..', '..', '一太郎文書ファイル解析')];
let max = cur;
for (const d of dirs) {
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d)) {
    const m = /^Qolédé(\d{4})\.html$/.exec(f.normalize('NFC'));
    if (m) max = Math.max(max, Number(m[1]));
  }
}
const arg = process.argv[2];
const next = arg ? Number(arg) : max + 1;
if (!(next > cur)) { console.error('今の版 0.' + cur + ' より大きい版を指定してください'); process.exit(1); }
const ver = '0.' + next, nnnn = String(next).padStart(4, '0');
if (dirs.some(d => fs.existsSync(path.join(d, 'Qolédé' + nnnn + '.html')))) {
  console.error('Qolédé' + nnnn + '.html は既にある。別の版を指定してください'); process.exit(1);
}

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
js = js.replace(/const APP_VERSION = '[^']*';/, `const APP_VERSION = '${ver}';`)
       .replace(/const APP_UPDATED = '[^']*';/, `const APP_UPDATED = '${today}';`);
fs.writeFileSync(landing, js);

let h = fs.readFileSync(head, 'utf8');
h = h.replace(/<title>[^<]*<\/title>/, `<title>Qolédé ${ver}</title>`);
const SEP = '='.repeat(80);
const at = h.indexOf(SEP + '\n') + SEP.length + 1;
const entry = ` Qolédé ${ver} (電子成果品/電子納品物ビューワ)\n\n ■ ${ver} での変更点 (ここに、何をなぜ変えたかを書く。0.${cur} が土台)\n   ・版番号を ${ver} にした。\n\n${SEP}\n`;
h = h.slice(0, at) + entry + h.slice(at);
fs.writeFileSync(head, h);
console.log(`0.${cur} → ${ver} (更新日 ${today})。src/html/00-head-changelog.html の先頭に変更点を書いてください。`);
