// 【追加 0.1030】JWW・JWC の試験の見本を取ってくる (リポジトリには入れない。作者の決定 2026-12-05)。
//   node tests/fixtures/cgts-fetch.mjs      (tests/fixtures/cgts/ に置く。もうあれば何もしない)
// 見本は cad-geometry-test-suite v0.2.0 (https://github.com/Coreyk888/cad-geometry-test-suite、MIT。
// q070.jwc は ezjww の見本で、これも MIT) の「JWW/JWC」の ZIP。期待値は同じ ZIP の manifest.json にある。
// ZIP の SHA-256 が違えば置かない (中身が変わったら試験の期待値も見直すため)。
// 取れないとき (つながらない場所) は何もせずに終わり、見本を使う試験は飛ばす。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'cgts');
const URL = 'https://github.com/Coreyk888/cad-geometry-test-suite/releases/download/v0.2.0/cad-geometry-jww-jwc-v0.2.0.zip';
const SHA256 = '6d60530b389b6df7e12e82d222594bd24687e0f4c6212238a8b2c26329c40dff';

// ZIP の中身を名前ごとに取り出す (中央ディレクトリを読む。格納と Deflate だけ)
function unzip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('ZIP の終わりの記録が無い');
  const n = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP の中央ディレクトリが壊れている');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    const body = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(body, body + csize);
    if (!name.endsWith('/')) out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

export async function fetchCgts() {
  if (fs.existsSync(path.join(OUT, 'manifest.json'))) return true;
  const res = await fetch(URL, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const sum = crypto.createHash('sha256').update(buf).digest('hex');
  if (sum !== SHA256) throw new Error('ZIP の SHA-256 が違う: ' + sum);
  for (const [name, data] of unzip(buf)) {
    if (name.includes('..') || path.isAbsolute(name)) continue;
    const to = path.join(OUT, name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
  }
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchCgts().then(() => console.log('見本を置いた:', OUT), (e) => { console.log('見本を取れなかった (試験は飛ばす):', e.message); });
}
