// 【追加 0.8513】Word 6.0 / 95 のコメント (注釈) とヘッダーの試験の見本を取ってくる (リポジトリには入れない)。
//   node tests/fixtures/word6-fetch.mjs      (tests/fixtures/word6/ に置く。もうあれば何もしない)
// 見本は litchi (https://github.com/DevExzh/litchi、Apache-2.0) のコミット a430d5a の test-data にある GovDocs1 の文書
// (米国の政府の文書で、米国ではパブリックドメイン)。SHA-256 が違えば置かない。取れないときは何もせずに終わり、見本を使う試験は飛ばす。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'word6');
const BASE = 'https://raw.githubusercontent.com/DevExzh/litchi/a430d5a28291aafb89f3d10f88732dec27af56ed/test-data/govdocs1/';
const FILES = {
  'doc/381233.doc': '8bfbb93baf8332c7f118d5c97bda0f8ead508b5a0431f7bea59f5354d5d1ad15',
};

export async function fetchWord6() {
  for (const [rel, sum] of Object.entries(FILES)) {
    const to = path.join(OUT, path.basename(rel));
    if (fs.existsSync(to)) continue;
    const res = await fetch(BASE + rel, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + rel);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got !== sum) throw new Error('SHA-256 が違う: ' + rel + ' ' + got);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(to, buf);
  }
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchWord6().then(() => console.log('見本を置いた:', OUT), (e) => { console.log('見本を取れなかった (試験は飛ばす):', e.message); });
}
