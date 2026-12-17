// 【追加 0.7932】パスワードで暗号化された .doc・.xls・.ppt の試験の見本を取ってくる (リポジトリには入れない)。
//   node tests/fixtures/poi-crypt-fetch.mjs      (tests/fixtures/poi-crypt/ に置く。もうあれば何もしない)
// 見本は Apache POI (https://github.com/apache/poi、Apache-2.0) のコミット e0d0cfb の test-data。パスワードは POI の試験と同じ
// (password_tika_binaryrc4.doc は tika、password_password_cryptoapi.doc・password.xls は password、xor-encryption-abc.xls は abc、
// Password_Protected-hello.ppt は hello、cryptoapi-proc2356.ppt は crypto)。
// SHA-256 が違えば置かない。取れないとき (つながらない場所) は何もせずに終わり、見本を使う試験は飛ばす。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'poi-crypt');
const BASE = 'https://raw.githubusercontent.com/apache/poi/e0d0cfbf6d2a169b2fe2f00647b43b9c4bc0a4cd/test-data/';
const FILES = {
  'document/password_tika_binaryrc4.doc': '9231e724bb17a2e5f74815728d90b06e15684cf5fb2443a6fa24deebd33be952',
  'document/password_password_cryptoapi.doc': 'f2d0dc59ad7ec2356695ad5dc550057052a4017d5f1eb46e887297f5089896fb',
  'spreadsheet/password.xls': '3ad12a829132d9c157d213c623af9c534b1449c42e93ab39b17ca53c909ac412',
  'spreadsheet/xor-encryption-abc.xls': 'c61c8714ae9cb77251235606cbfc84e5d289c7ce6bef940da57dd2518f3c90fa',
  'slideshow/Password_Protected-hello.ppt': '8d0dd9f53317a720687cf5234af0c021fab665194b09b9bb56a3f71b495bf45a',
  'slideshow/cryptoapi-proc2356.ppt': 'c97e74d7137915251df14cd5937b97de490f12fa83a46d5ae570900dec590f4d',
};

export async function fetchPoiCrypt() {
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
  fetchPoiCrypt().then(() => console.log('見本を置いた:', OUT), (e) => { console.log('見本を取れなかった (試験は飛ばす):', e.message); });
}
