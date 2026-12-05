// 【追加 0.1081】暗号化した xls の試験の見本を取ってくる (リポジトリには入れない)。
//   node tests/fixtures/offcrypto-fetch.mjs      (tests/fixtures/offcrypto/ に置く。もうあれば何もしない)
// 見本は msoffcrypto-tool (https://github.com/nolze/msoffcrypto-tool、MIT、Copyright (c) 2015 nolze) の
// コミット bdb71ea の tests/inputs・tests/outputs。パスワードは RC4 CryptoAPI が "Password1234_"、XOR が "123456789012345"。
// SHA-256 が違えば置かない。取れないとき (つながらない場所) は何もせずに終わり、見本を使う試験は飛ばす。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'offcrypto');
const BASE = 'https://raw.githubusercontent.com/nolze/msoffcrypto-tool/bdb71ea5dfbdee2f3cd86f8852e74be7a6f15667/tests/';
const FILES = {
  'inputs/rc4cryptoapi_password.xls': 'b804cba40c27ea88f2ea994b6b7d75145661532f9356e7246d2499f63d58abfe',
  'outputs/rc4cryptoapi_password_plain.xls': 'ccaf6545a3abe5b42ca48b6513239d3fcda5ee900d8623eb20e5d604f4702f43',
  'inputs/xor_password_123456789012345.xls': 'c75375186933e2413325c4e64ce76903452d51413816d0df1d5fd677ea4dd76d',
  'outputs/xor_password_123456789012345_plain.xls': '59eda76e923e7147dc584f93641f7c829180838e2642c97af1324450cdb3d527',
  'inputs/plain.xls': '0d57ed3cb8f9e09b0986a7d8d76407de6cb2dce84a2f30048eab9103225437f5',
};

export async function fetchOffcrypto() {
  for (const [name, sum] of Object.entries(FILES)) {
    const to = path.join(OUT, path.basename(name));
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
  fetchOffcrypto().then(() => console.log('見本を置いた:', OUT), (e) => { console.log('見本を取れなかった (試験は飛ばす):', e.message); });
}
