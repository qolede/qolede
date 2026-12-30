// @vitest-environment happy-dom
// 【追加 0.7551】合言葉つきの OpenDocument の暗号を解く (src/office-core/odf-crypt.ts・src/common/argon2.ts・src/common/blowfish.ts)。
//   ・Argon2id は RFC 9106 の 5.3 の試験値と、TypeScript の版 (tests/unit/ref/argon2-ts.ts) との突き合わせ。
//   ・Blowfish CFB は Python の cryptography (decrepit の Blowfish・CFB) で作った値。
//   ・3 つの形 (部品ごとの AES-256-CBC・Blowfish CFB、丸ごとの AES-256-GCM + Argon2id) を Node で作って解く。
//   ・LibreOffice 24.2 で作った見本 (tests/fixtures/odf-crypt-make.py。無ければ飛ばす) を解いて内蔵の読み取りで開く。
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import nodeCrypto from 'node:crypto';
import zlib from 'node:zlib';
import { argon2id } from '../../src/common/argon2';
import { argon2id as argon2idTs } from './ref/argon2-ts';
import { blowfishCfbDecrypt, blowfishCfbEncrypt } from '../../src/common/blowfish';
import { odfDecryptZip, odfEncryptionOf, parseOdfManifest } from '../../src/office-core/odf/crypt';
import { storedZip } from '../../src/office-core/ooxml/flat-opc';
import { ODF_LOCKED_MSG, openOfficeFile } from '../../src/office-core/office-open';
import { ZipReader } from '../../src/common/archive/zip';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const enc = new TextEncoder();
const ab = (u8: Uint8Array) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
const b64 = (u8: Uint8Array) => Buffer.from(u8).toString('base64');

describe('Argon2id と Blowfish', () => {
  it('Argon2id: RFC 9106 の 5.3 の試験値', () => {
    const tag = argon2id(new Uint8Array(32).fill(1), new Uint8Array(16).fill(2), { iterations: 3, memoryKiB: 32, lanes: 4, tagLength: 32 }, new Uint8Array(8).fill(3), new Uint8Array(12).fill(4));
    expect(hex(tag)).toBe('0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659');
  });
  it('Argon2id: WebAssembly と TypeScript の版が同じ値 (筋の数・回数・メモリーを変えて)', () => {
    for (const [t, m, p, len] of [[1, 8, 1, 16], [2, 256, 2, 32], [3, 1024, 4, 64], [1, 600, 3, 100]]) {
      const pw = enc.encode('合言葉' + t), salt = new Uint8Array(16).map((_, i) => i * 7 + m);
      expect(hex(argon2id(pw, salt, { iterations: t, memoryKiB: m, lanes: p, tagLength: len }))).toBe(hex(argon2idTs(pw, salt, { iterations: t, memoryKiB: m, lanes: p, tagLength: len })));
    }
  });
  it('Argon2id: 範囲の外の値は断る', () => {
    expect(() => argon2id(new Uint8Array(1), new Uint8Array(16), { iterations: 0, memoryKiB: 64, lanes: 1, tagLength: 32 })).toThrow(RangeError);
    expect(() => argon2id(new Uint8Array(1), new Uint8Array(16), { iterations: 1, memoryKiB: 4 << 20, lanes: 1, tagLength: 32 })).toThrow(RangeError);
  });
  it('Blowfish CFB: Python の cryptography の値', () => {
    const k = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
    const ct = Uint8Array.from(Buffer.from('3f8e4aa0e9039e288e28cd3bfea078ce961def71c7aa7bf428647c56ca', 'hex'));
    expect(new TextDecoder().decode(blowfishCfbDecrypt(k, new Uint8Array(8), ct))).toBe('Hello Blowfish CFB test 12345');
    expect(hex(blowfishCfbEncrypt(k, new Uint8Array(8), enc.encode('Hello Blowfish CFB test 12345')))).toBe(hex(ct));
  });
});

// ---- Node で作る合言葉つきの OpenDocument ----
const MIME = 'application/vnd.oasis.opendocument.text';
const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"';
const CONTENT = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ' office:version="1.3"><office:body><office:text><text:p>合言葉で守った本文</text:p></office:text></office:body></office:document-content>';
const STYLES = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + ' office:version="1.3"/>';
const MANIFEST_HEAD = '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" manifest:version="1.3">';
const sha = (alg: string, b: Uint8Array) => new Uint8Array(nodeCrypto.createHash(alg).update(b).digest());

/** 部品ごとの暗号 (AES-256-CBC か Blowfish CFB) の odt */
function perPartOdt(password: string, kind: 'aes' | 'bf'): Uint8Array {
  const parts: [string, string][] = [['content.xml', CONTENT], ['styles.xml', STYLES]];
  const files: { name: string; data: Uint8Array }[] = [{ name: 'mimetype', data: enc.encode(MIME) }];
  let man = MANIFEST_HEAD + '<manifest:file-entry manifest:full-path="/" manifest:media-type="' + MIME + '"/>';
  parts.forEach(([name, xml], i) => {
    const plain = enc.encode(xml);
    const packed = new Uint8Array(zlib.deflateRawSync(plain));
    const salt = new Uint8Array(16).fill(i + 1);
    let data: Uint8Array, iv: Uint8Array, entry: string;
    if (kind === 'aes') {
      const start = sha('sha256', enc.encode(password));
      const key = nodeCrypto.pbkdf2Sync(start, salt, 1000, 32, 'sha1');
      iv = new Uint8Array(16).fill(0x30 + i);
      const n = 16 - packed.length % 16;   // W3C の詰め物: 乱数 + 長さ
      const padded = new Uint8Array(packed.length + n);
      padded.set(packed); padded.fill(0xa5, packed.length); padded[padded.length - 1] = n;
      const c = nodeCrypto.createCipheriv('aes-256-cbc', key, iv); c.setAutoPadding(false);
      data = new Uint8Array(Buffer.concat([c.update(padded), c.final()]));
      entry = '<manifest:encryption-data manifest:checksum-type="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0#sha256-1k" manifest:checksum="' + b64(sha('sha256', packed.subarray(0, 1024))) + '">' +
        '<manifest:algorithm manifest:algorithm-name="http://www.w3.org/2001/04/xmlenc#aes256-cbc" manifest:initialisation-vector="' + b64(iv) + '"/>' +
        '<manifest:start-key-generation manifest:start-key-generation-name="http://www.w3.org/2000/09/xmldsig#sha256" manifest:key-size="32"/>' +
        '<manifest:key-derivation manifest:key-derivation-name="PBKDF2" manifest:key-size="32" manifest:iteration-count="1000" manifest:salt="' + b64(salt) + '"/></manifest:encryption-data>';
    } else {
      const key = nodeCrypto.pbkdf2Sync(sha('sha1', enc.encode(password)), salt, 1024, 16, 'sha1');
      iv = new Uint8Array(8).fill(0x40 + i);
      data = blowfishCfbEncrypt(new Uint8Array(key), iv, packed);
      entry = '<manifest:encryption-data manifest:checksum-type="SHA1/1K" manifest:checksum="' + b64(sha('sha1', packed.subarray(0, 1024))) + '">' +
        '<manifest:algorithm manifest:algorithm-name="Blowfish CFB" manifest:initialisation-vector="' + b64(iv) + '"/>' +
        '<manifest:key-derivation manifest:key-derivation-name="PBKDF2" manifest:iteration-count="1024" manifest:salt="' + b64(salt) + '"/></manifest:encryption-data>';
    }
    files.push({ name, data });
    man += '<manifest:file-entry manifest:full-path="' + name + '" manifest:media-type="text/xml" manifest:size="' + plain.length + '">' + entry + '</manifest:file-entry>';
  });
  files.push({ name: 'META-INF/manifest.xml', data: enc.encode(man + '</manifest:manifest>') });
  return storedZip(files);
}

/** 丸ごとの暗号 (encrypted-package、AES-256-GCM + Argon2id。データは初期化ベクトル + 暗号 + 認証の札) の odt */
function wholeOdt(password: string): Uint8Array {
  const inner = storedZip([{ name: 'mimetype', data: enc.encode(MIME) }, { name: 'content.xml', data: enc.encode(CONTENT) }, { name: 'styles.xml', data: enc.encode(STYLES) },
    { name: 'META-INF/manifest.xml', data: enc.encode(MANIFEST_HEAD + '<manifest:file-entry manifest:full-path="/" manifest:media-type="' + MIME + '"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>') }]);
  const packed = new Uint8Array(zlib.deflateRawSync(inner));
  const salt = new Uint8Array(16).fill(9), iv = new Uint8Array(12).fill(7);
  const key = argon2id(sha('sha256', enc.encode(password)), salt, { iterations: 2, memoryKiB: 64, lanes: 2, tagLength: 32 });
  const c = nodeCrypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(packed), c.final(), c.getAuthTag()]);
  const data = new Uint8Array(12 + ct.length);
  data.set(iv); data.set(ct, 12);
  const man = MANIFEST_HEAD + '<manifest:file-entry manifest:full-path="encrypted-package" manifest:media-type="' + MIME + '" manifest:size="' + inner.length + '"><manifest:encryption-data>' +
    '<manifest:algorithm manifest:algorithm-name="http://www.w3.org/2009/xmlenc11#aes256-gcm" manifest:initialisation-vector="' + b64(iv) + '"/>' +
    '<manifest:start-key-generation manifest:start-key-generation-name="http://www.w3.org/2001/04/xmlenc#sha256" manifest:key-size="32"/>' +
    '<manifest:key-derivation manifest:key-derivation-name="urn:org:documentfoundation:names:experimental:office:manifest:argon2id" loext:argon2-iterations="2" loext:argon2-memory="64" loext:argon2-lanes="2" manifest:salt="' + b64(salt) + '" manifest:key-size="32"/>' +
    '</manifest:encryption-data></manifest:file-entry></manifest:manifest>';
  return storedZip([{ name: 'mimetype', data: enc.encode(MIME) }, { name: 'encrypted-package', data }, { name: 'META-INF/manifest.xml', data: enc.encode(man) }]);
}

async function openPlain(zip: Uint8Array) {
  const d: any = await openOfficeFile(new File([zip as BlobPart], 'x.odt'), ab(zip));
  const host = document.createElement('div');
  await d.render(host);
  const text = host.textContent || '';
  d.destroy();
  return { kind: d.kind, text };
}

describe('合言葉つきの OpenDocument (Node で作った見本)', () => {
  for (const [label, make] of [['AES-256-CBC (部品ごと)', () => perPartOdt('ひみつ pw', 'aes')], ['Blowfish CFB (部品ごと)', () => perPartOdt('ひみつ pw', 'bf')], ['AES-256-GCM + Argon2id (丸ごと)', () => wholeOdt('ひみつ pw')]] as const) {
    it(label + ': 合う合言葉で解け、違う合言葉は null', async () => {
      const z = make();
      const info = (await odfEncryptionOf(ab(z)))!;
      expect(info).not.toBeNull();
      expect(await odfDecryptZip(ab(z), info, 'ちがう')).toBeNull();
      const plain = (await odfDecryptZip(ab(z), info, 'ひみつ pw'))!;
      expect(plain).not.toBeNull();
      // mimetype が先頭、manifest から暗号の記録が消えている
      const names = ZipReader.listEntries(ab(plain)).map(e => e.name);
      expect(names[0]).toBe('mimetype');
      expect(await odfEncryptionOf(ab(plain))).toBeNull();
      const o = await openPlain(plain);
      expect(o.kind).toBe('word');
      expect(o.text).toContain('合言葉で守った本文');
    });
  }
  it('暗号化したまま内蔵の読み取りに渡すと、合言葉が要ると知らせる (0.7550 までは「XML として壊れています」)', async () => {
    const z = perPartOdt('pw', 'aes');
    await expect(openOfficeFile(new File([z as BlobPart], 'x.odt'), ab(z))).rejects.toThrow(ODF_LOCKED_MSG);
  });
  it('暗号化していない ZIP・ZIP でないものは null', async () => {
    expect(await odfEncryptionOf(ab(storedZip([{ name: 'mimetype', data: enc.encode(MIME) }])))).toBeNull();
    expect(await odfEncryptionOf(ab(enc.encode('<?xml version="1.0"?><x/>')))).toBeNull();
  });
  it('manifest の読み: loext: と manifest: の Argon2 の値、扱えない暗号の形は断る', async () => {
    const info = parseOdfManifest(MANIFEST_HEAD + '<manifest:file-entry manifest:full-path="encrypted-package" manifest:size="10"><manifest:encryption-data>' +
      '<manifest:algorithm manifest:algorithm-name="http://www.w3.org/2009/xmlenc11#aes256-gcm" manifest:initialisation-vector="AAAAAAAAAAAAAAAA"/>' +
      '<manifest:key-derivation manifest:key-derivation-name="urn:oasis:names:tc:opendocument:xmlns:manifest:1.5#argon2id" manifest:argon2-iterations="3" manifest:argon2-memory="65536" manifest:argon2-lanes="4" manifest:salt="AAAAAAAAAAAAAAAAAAAAAA==" manifest:key-size="32"/>' +
      '</manifest:encryption-data></manifest:file-entry></manifest:manifest>')!;
    expect(info.whole).toBe(true);
    expect(info.entries[0].argon2).toEqual({ iterations: 3, memoryKiB: 65536, lanes: 4 });
    expect(info.entries[0].startKey).toBe('SHA1');   // start-key-generation が無ければ SHA-1 (ODF 1.2 の既定)
    const des = parseOdfManifest(MANIFEST_HEAD + '<manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data>' +
      '<manifest:algorithm manifest:algorithm-name="http://www.w3.org/2001/04/xmlenc#tripledes-cbc" manifest:initialisation-vector="AAAAAAAAAAA="/>' +
      '<manifest:key-derivation manifest:key-derivation-name="PBKDF2" manifest:iteration-count="1" manifest:salt="AA=="/></manifest:encryption-data></manifest:file-entry></manifest:manifest>')!;
    const z = perPartOdt('pw', 'aes');
    await expect(odfDecryptZip(ab(z), des, 'pw')).rejects.toThrow(/対応していない/);
  });
  it('Argon2 の回数 × メモリーが上限を超える文書は、鍵を作り始める前に断る', async () => {
    const z = wholeOdt('pw');
    const info = (await odfEncryptionOf(ab(z)))!;
    const big = { ...info, entries: info.entries.map(e => ({ ...e, argon2: { iterations: 1_000_000, memoryKiB: 65536, lanes: 4 } })) };
    const t0 = Date.now();
    await expect(odfDecryptZip(ab(z), big, 'pw')).rejects.toThrow(/扱えません/);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

// ---- LibreOffice 24.2 で作った見本 (tests/fixtures/odf-crypt-make.py。無ければ飛ばす) ----
const FX = path.resolve(__dirname, '..', 'fixtures', 'odf-crypt');
const lo = ['aes-cbc', 'blowfish', 'gcm-argon2'].flatMap(n => ['odt', 'ods'].map(x => n + '.' + x)).filter(f => fs.existsSync(path.join(FX, f)));
describe.skipIf(!lo.length)('合言葉つきの OpenDocument (LibreOffice の見本)', () => {
  for (const f of lo) {
    it(f, async () => {
      const b = new Uint8Array(fs.readFileSync(path.join(FX, f)));
      const info = (await odfEncryptionOf(ab(b)))!;
      expect(info.whole).toBe(f.startsWith('gcm'));
      expect(await odfDecryptZip(ab(b), info, 'abc12')).toBeNull();
      const plain = (await odfDecryptZip(ab(b), info, 'abc123'))!;
      const d: any = await openOfficeFile(new File([plain as BlobPart], f), ab(plain));
      expect(d.kind).toBe(f.endsWith('.ods') ? 'sheet' : 'word');
      d.destroy?.();
    });
  }
});
