// @vitest-environment happy-dom
// 【追加 0.10993】合言葉つきの OpenDocument の META-INF/manifest.xml の読み (暗号の記録・encryption-data を外す所) を部品 (rust/kernels の
// odf_manifest.rs) に移した道が、0.10992 の道 (tests/unit/ref/odf-10993/odf-crypt.ts、DOMParser と正規表現) と同じ記録・文字になるかを比べる。
// 乱数の manifest (接頭辞・loext・属性の順・base64 の書き方・欠けた要素・数の書き方) で両方を呼ぶ。回数は KERNELS_FUZZ (既定 3000)
import { describe, expect, test } from 'vitest';
import { parseOdfManifest } from '../../src/office-core/odf/crypt';
import { withKernels, takeResult, u16String, utf16Bytes } from '../../src/common/wasm/kernels';
import { parseOdfManifest as refParse, stripEncryption as refStrip } from './ref/odf-10993/odf-crypt';

const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10993);
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const int = (n: number) => Math.floor(rnd() * n);
const many = (n: number, f: () => string) => Array.from({ length: int(n + 1) }, f).join('');
const fp = (v: unknown) => JSON.stringify(v, (_k, x) => x instanceof Uint8Array ? 'u8:' + Array.from(x).join(',') : typeof x === 'number' && !Number.isFinite(x) ? String(x) : x);
const run = (f: () => unknown) => { try { return fp(f()); } catch (e) { return 'ERR ' + (e as Error).message; } };
const strip = (t: string) => withKernels((k, put) => { k.odf_manifest_strip(put(utf16Bytes(t)).ptr, t.length); const r = takeResult(k); return u16String(new Uint16Array(r.buffer, r.byteOffset, r.byteLength >> 1)); });

const b64 = () => pick(['', 'AAAA', 'AAECAwQFBgcICQoLDA0ODw==', 'AAE=', ' AA EC\nAw== ', 'AA=', 'A', 'AA==AA', '!!!!', 'QUJD', 'qrvM3e7/', 'AAA=', 'A===', 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=']);
const num = () => pick(['', '0', '-0', '16', '32', '100000', '1e3', 'x', ' 7 ', '1e999', '-5', '0x10', '2.5']);
const P = () => pick(['manifest:', 'manifest:', 'loext:', 'm:', '']);
function attr(n: string, v: string) { return rnd() < 0.85 ? ` ${P()}${n}="${v}"` : ''; }
function entry(): string {
  const p = 'manifest:';
  const path = pick(['content.xml', '/styles.xml', '//meta.xml', 'encrypted-package', 'Pictures/a.png', '']);
  const ed = () => {
    const alg = `<${p}algorithm${attr('algorithm-name', pick(['http://www.w3.org/2001/04/xmlenc#aes256-cbc', 'http://www.w3.org/2009/xmlenc11#aes256-gcm', 'Blowfish CFB', '']))}${attr('initialisation-vector', b64())}/>`;
    const kdf = pick(['PBKDF2', 'urn:org:documentfoundation:names:experimental:office:manifest:argon2id', 'ARGON2ID', '']);
    const kd = `<${p}key-derivation${attr('key-derivation-name', kdf)}${attr('key-size', num())}${attr('iteration-count', num())}${attr('salt', b64())}${attr('argon2-iterations', num())}${attr('argon2-memory', num())}${attr('argon2-lanes', num())}/>`;
    const sk = rnd() < 0.5 ? `<${p}start-key-generation${attr('start-key-generation-name', pick(['http://www.w3.org/2000/09/xmldsig#sha256', 'SHA1', 'sha256', '']))}${attr('key-size', num())}/>` : '';
    const kids = [alg, kd, sk, rnd() < 0.2 ? '<other/>' : ''].filter(() => rnd() < 0.9);
    const ep = pick(['manifest:', 'manifest:', 'x:']);
    return `<${ep}encryption-data${attr('checksum-type', pick(['SHA1/1K', 'urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k', '']))}${attr('checksum', b64())}>${kids.join('')}</${ep}encryption-data>`;
  };
  const body = rnd() < 0.75 ? ed() : rnd() < 0.5 ? '<manifest:encryption-data/>' : '';
  return `<${pick(['manifest:', 'manifest:', 'loext:'])}file-entry${attr('full-path', path)}${attr('media-type', 'text/xml')}${attr('size', num())}>${body}${rnd() < 0.1 ? ed() : ''}</${'E'}>`;
}
function makeManifest(): string {
  const entries = many(5, entry).replace(/<(manifest:|loext:)file-entry([^>]*)>(.*?)<\/E>/gs, (_m, pre, at, b) => `<${pre}file-entry${at}>${b}</${pre}file-entry>`);
  return `<?xml version="1.0" encoding="UTF-8"?>${pick(['', '\n'])}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" xmlns:m="urn:x" xmlns:x="urn:y" manifest:version="1.3">${entries}${rnd() < 0.2 ? '<manifest:encryption-data   ></manifest:encryption-data >' : ''}</manifest:manifest>`;
}

describe('OpenDocument の manifest を部品で読む (0.10993)', () => {
  test('乱数の manifest で前の TS と同じ暗号の記録と、encryption-data を外した文字', () => {
    let diff = 0, some = 0;
    for (let i = 0; i < N; i++) {
      const m = makeManifest();
      const a = run(() => parseOdfManifest(m)), b = run(() => refParse(m));
      if (b !== 'null') some++;
      if (a !== b && diff++ < 3) console.log('parse', m, '\nNEW', a, '\nREF', b);
      const s = rnd() < 0.3 ? m.replaceAll('encryption-data', () => pick(['encryption-data', 'encryption-dataX', 'Encryption-data'])) + pick(['<a:encryption-data x="1"/>', '<encryption-data/>', '<encryption-data//>', '<b:c:encryption-data/>', '']) : m;
      const x = strip(s), y = refStrip(s);
      if (x !== y && diff++ < 3) console.log('strip', s, '\nNEW', x, '\nREF', y);
    }
    expect(diff).toBe(0);
    expect(some).toBeGreaterThan(N / 3);
  });
});
