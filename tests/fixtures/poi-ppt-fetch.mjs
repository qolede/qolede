// 【追加 0.1082】.ppt の予備の読み取りの試験の見本を取ってくる (リポジトリには入れない)。
//   node tests/fixtures/poi-ppt-fetch.mjs      (tests/fixtures/poi-ppt/ に置く。もうあれば何もしない)
// 見本は Apache POI (https://github.com/apache/poi、Apache-2.0) のコミット dfa0854 の test-data/slideshow。
// どれも表示用ライブラリの旧形式の読みが断り、@file-viewer/ppt なら読めるもの。
// SHA-256 が違えば置かない。取れないとき (つながらない場所) は何もせずに終わり、見本を使う試験は飛ばす。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'poi-ppt');
const BASE = 'https://raw.githubusercontent.com/apache/poi/dfa08541f18c3d11c0202d6f5887060329b55330/test-data/slideshow/';
const FILES = {
  '42486.ppt': '062b8d3d95c3b333e3cca89578dcac9b99ed1a642dd07b8c0bd3033f9ef99ce9',
  'backgrounds.ppt': '24698a3a6043b5e6a894a74908033c796d37997a3fdb5a26bcb94061f9030ac0',
  'bug55902-mixedFontChineseCharacters.ppt': '759589fca3060cf1b4237682f2707f6a6e037de6f25c4e3a2e7d0ee9efdb475d',
};

export async function fetchPoiPpt() {
  for (const [name, sum] of Object.entries(FILES)) {
    const to = path.join(OUT, name);
    if (fs.existsSync(to)) continue;
    const res = await fetch(BASE + name, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + name);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got !== sum) throw new Error('SHA-256 が違う: ' + name + ' ' + got);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(to, buf);
  }
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchPoiPpt().then(() => console.log('見本を置いた:', OUT), (e) => { console.log('見本を取れなかった (試験は飛ばす):', e.message); });
}
