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
// 【追加 0.8511】@file-viewer/ppt も断り、2 番目の予備 (@web-ppt/core) なら読めるもの (POI のコミット e0d0cfb)
const BASE2 = 'https://raw.githubusercontent.com/apache/poi/e0d0cfbf6d2a169b2fe2f00647b43b9c4bc0a4cd/test-data/slideshow/';
const FILES2 = {
  '41246-2.ppt': '6204faae7bcaf1f1a30263e71f19b2a169dd3dd424cc62e85ae6cd45152ce8ec',
  '53446.ppt': 'a324c8db7fd6244b6f7fc5034bc3a870584406caddfac22b4d7b74b67fb0d95f',
};

// 【追加 0.10755】自前の .ppt の描き (rust/ppt) の試験: Mac の PICT の図・Symbol の字・円弧・自動の番号 (POI のコミット e34e5aa)
const BASE3 = 'https://raw.githubusercontent.com/apache/poi/e34e5aa20f91862c692afa6f5da86c5f1f32083f/test-data/slideshow/';
const FILES3 = {
  'pictures.ppt': '5318e8486f47c7d9e838eaa4edfe385ba27d7d0ce145364792df53488430e98c',
  'bug60345_paperfigures.ppt': 'c588a4d9a6b7f657be7c06aa7f087218e60ce2c99799f36c2ad298b17452584b',
  'numbers.ppt': '6ca95b01e247ce1ae210f4cb936ab50ea39b8a3ab28d797a8d24148e38b0f218',
  '23884_defense_FINAL_OOimport_edit.ppt': 'bdfdb2d76c352fff3ac922a8c56cfd9ba7ed166d9e5a9e88fe43f818ff7b7a2b',
};

export async function fetchPoiPpt() {
  for (const [base, name, sum] of [...Object.entries(FILES).map(([n, h]) => [BASE, n, h]), ...Object.entries(FILES2).map(([n, h]) => [BASE2, n, h]), ...Object.entries(FILES3).map(([n, h]) => [BASE3, n, h])]) {
    const to = path.join(OUT, name);
    if (fs.existsSync(to)) continue;
    const res = await fetch(base + name, { signal: AbortSignal.timeout(20000) });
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
