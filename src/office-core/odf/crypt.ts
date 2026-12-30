// =================================================================================================
// 【追加 0.7551】合言葉 (パスワード) つきの OpenDocument (odt・ods・odp・odg など、ZIP の形) の暗号を解く。
// 0.7550 までは暗号化した content.xml をそのまま XML として読み、「content.xml を読めませんでした (XML として壊れています)」と出ていた。
// OpenDocument を読むオープンソースとの突き合わせ (OpenDocument.core (MPL-2.0) の odf_crypto.cpp・odf_manifest.cpp が、LibreOffice の
// 書く 3 つの形の読み方を示す。計算は ODF 1.2 の Part 3 の 3.8・ODF 1.3 の Part 2 の 4.8 と RFC から書いた) の 1。
//
// 暗号の形 (META-INF/manifest.xml の manifest:encryption-data に書いてある):
//   ・部品ごと (ODF 1.2〜1.3。LibreOffice 3.4〜24.2 の既定): 部品ごとに Deflate で縮めてから AES-256-CBC (PBKDF2-HMAC-SHA1 10 万回、
//     はじめの鍵は合言葉の SHA-256)。詰め物は W3C の形 (最後のバイトが長さ、ほかは乱数) なので、WebCrypto の PKCS#7 の確かめに
//     通らない。そのため、最後に「PKCS#7 の詰め物 1 ブロック」を暗号化して足してから解く (aesCbcNoPad)。
//   ・部品ごと、古い形 (OpenOffice.org 3.3 まで、ODF 1.1 の形で保存したもの): Blowfish CFB (はじめの鍵は合言葉の SHA-1、PBKDF2 1,024 回)。
//   ・丸ごと (LibreOffice 24.2 から。ODF 1.5 の案): 全体の ZIP を encrypted-package 1 つにして AES-256-GCM、鍵は Argon2id。
//     解いたものがそのまま ZIP の OpenDocument になる。
// 合言葉は、部品ごとの形は最も小さい部品の確かめの値 (manifest:checksum。縮めた中身の先頭 1 KB などの SHA-1・SHA-256) で、丸ごとの形は
// GCM の認証で確かめる。解いた部品は、圧縮しない ZIP (mimetype が先頭) に入れ直し、manifest から暗号の記録を外す。呼ぶ側はこれを
// ふつうの OpenDocument として表示用ライブラリ・内蔵の読み取りに渡す。
// 合言葉はどこにも保存しない。
// =================================================================================================
import { argon2id } from '../../common/argon2';
import { blowfishCfbDecrypt } from '../../common/blowfish';
import { inflate64 } from '../../common/archive/inflate64';
import { ODF_ARGON2_WORK_KIB, ODF_KEY_ITERATIONS, OFFICE_PART_BYTES } from '../../common/limits';
import { ZipReader } from '../../common/archive/zip';
import { decodeXmlBytes } from '../../common/text/encoding';
import { storedZip } from '../ooxml/flat-opc';
import { OfficeError, openZip } from '../common/prelude';
import { takeResult, u16String, utf16Bytes, withKernels } from '../../common/wasm/kernels';   // 【追加 0.10993】

export interface OdfCryptEntry {   // 暗号化したファイル 1 つの解き方
  path: string;                 // ZIP の中の名前 (manifest:full-path)
  size: number;                 // 解いて広げた大きさ (manifest:size)
  checksumType: string; checksum: Uint8Array | null;
  algorithm: string; iv: Uint8Array;
  kdf: string; salt: Uint8Array; iterations: number; keySize: number;
  argon2: { iterations: number; memoryKiB: number; lanes: number } | null;
  startKey: string; startKeySize: number;
}
export interface OdfCryptInfo { entries: OdfCryptEntry[]; whole: boolean; }   // 暗号化の情報の全体

const AES_CBC = 'http://www.w3.org/2001/04/xmlenc#aes256-cbc';
const AES_GCM = 'http://www.w3.org/2009/xmlenc11#aes256-gcm';
const BLOWFISH = 'Blowfish CFB';
/* 解ける暗号か (三重 DES (xmlenc#tripledes-cbc) は WebCrypto に無く、書くソフトも見当たらないので扱わない) */
const decryptable = (e: OdfCryptEntry) => [AES_CBC, AES_GCM, BLOWFISH].includes(e.algorithm) && (e.kdf === 'PBKDF2' || /argon2id$/i.test(e.kdf));

/* 【追加 0.8411】鍵と初期化ベクトルの長さが暗号の方式に合うか */
const cryptShapeOk = (e: OdfCryptEntry) => {
  const k = e.keySize;
  if (!Number.isInteger(k) || (e.algorithm === BLOWFISH ? k < 1 || k > 56 : k !== 16 && k !== 32)) return false;
  return e.algorithm === AES_CBC ? e.iv.length === 16 : e.algorithm === BLOWFISH ? e.iv.length === 8 : true;
};

const isZip = (u8: Uint8Array) => u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 3 && u8[3] === 4;   // ZIP の始まりか

/* ZIP の OpenDocument の manifest に暗号の記録があれば、その中身。無ければ (暗号化していない・OpenDocument でない) null */
export async function odfEncryptionOf(buf: ArrayBuffer): Promise<OdfCryptInfo | null> {
  if (!isZip(new Uint8Array(buf, 0, Math.min(4, buf.byteLength)))) return null;
  let text: string | null;
  try {
    const z = await openZip(buf);
    if (!z.has('META-INF/manifest.xml')) return null;
    text = await z.text('META-INF/manifest.xml');
  } catch { return null; }   // ZIP として読めないものは呼ぶ側の読み取りに任せる
  if (!text || !/encryption-data/.test(text)) return null;
  return parseOdfManifest(text);
}

/* manifest.xml の暗号の記録を読む。暗号化した部品が無ければ null。
 *  【変更 0.10993】読みは計算の部品 (rust/kernels の odf_manifest.rs の odf_manifest。XML は xml.rs、base64 も部品)。0.10992 までの TS は
 *  tests/unit/ref/odf-10993/odf-crypt.ts */
export function parseOdfManifest(text: string): OdfCryptInfo | null {
  type J = { err?: 1; entries: (Omit<OdfCryptEntry, 'checksum' | 'iv' | 'salt'> & { checksum: number[] | null; iv: number[]; salt: number[] })[]; whole: boolean } | null;   // 部品の返す形 (バイト列は数の並び)
  const j = withKernels((k, put) => { k.odf_manifest(put(utf16Bytes(text)).ptr, text.length); return JSON.parse(new TextDecoder().decode(takeResult(k))) as J; });
  if (j?.err) throw new OfficeError('META-INF/manifest.xml を読めませんでした (XML として壊れています)。');
  if (!j) return null;
  return {
    entries: j.entries.map(e => ({ ...e, checksum: e.checksum ? new Uint8Array(e.checksum) : null, iv: new Uint8Array(e.iv), salt: new Uint8Array(e.salt) })),
    whole: j.whole
  };
}

/* 種類を見分ける名前の言い回し (確かめの値・はじめの鍵) */
const isSha256 = (name: string) => /sha256/i.test(name);
async function digest(name: string, data: Uint8Array): Promise<Uint8Array> {   // 指定の名前のハッシュ (SHA-256 か、そうでなければ SHA-1) を求める
  return new Uint8Array(await crypto.subtle.digest(isSha256(name) ? 'SHA-256' : 'SHA-1', data as BufferSource));
}

/* はじめの鍵 (合言葉の UTF-8 の SHA-1・SHA-256 を key-size に切る) から、部品の鍵を作る */
async function deriveKey(e: OdfCryptEntry, password: string, cache: Map<string, Uint8Array>): Promise<Uint8Array> {
  const id = [e.startKey, e.startKeySize, e.kdf, e.iterations, e.keySize, Array.from(e.salt).join(','), JSON.stringify(e.argon2)].join('|');
  const hit = cache.get(id);
  if (hit) return hit;
  const start = (await digest(e.startKey, new TextEncoder().encode(password))).subarray(0, e.startKeySize);
  let key: Uint8Array;
  if (e.argon2) {
    const a = e.argon2;
    if (a.iterations < 1 || a.lanes < 1 || a.memoryKiB < 8 * a.lanes || a.iterations * a.memoryKiB > ODF_ARGON2_WORK_KIB) throw new OfficeError('この文書の暗号の設定 (鍵を作る回数・メモリー) は扱えません。');
    // 【変更 0.8411】部品の断り (メモリー 1 GB を超える・筋の数が多すぎるなど、RangeError) も同じ知らせにする (0.8401 までは「ビューワの不具合」と出た)
    try { key = argon2id(start, e.salt, { iterations: e.argon2.iterations, memoryKiB: e.argon2.memoryKiB, lanes: e.argon2.lanes, tagLength: e.keySize }); }
    catch (err) { throw new OfficeError('この文書の暗号の設定 (鍵を作る回数・メモリー) は扱えません。', { cause: err }); }
  } else {
    if (e.iterations < 1 || e.iterations > ODF_KEY_ITERATIONS) throw new OfficeError('この文書の暗号の設定 (鍵を作る回数) は扱えません。');
    const base = await crypto.subtle.importKey('raw', start as BufferSource, 'PBKDF2', false, ['deriveBits']);
    key = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: e.salt as BufferSource, iterations: e.iterations, hash: 'SHA-1' }, base, e.keySize * 8));
  }
  cache.set(id, key);
  return key;
}

/*
 * AES-CBC を詰め物の確かめなしで解く (詰め物も含めて返す)。WebCrypto は PKCS#7 の詰め物しか通さないので、最後の暗号ブロックを
 * 初期化ベクトルにして空のデータを暗号化した 1 ブロック (= PKCS#7 の詰め物 16 バイトの暗号) を後ろに足してから解く
 */
async function aesCbcNoPad(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (data.length === 0 || data.length % 16) throw new OfficeError('暗号化された部品の長さが合いません。');
  const k = await crypto.subtle.importKey('raw', key as BufferSource, 'AES-CBC', false, ['encrypt', 'decrypt']);
  const pad = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: data.subarray(data.length - 16) as BufferSource }, k, new Uint8Array(0))).subarray(0, 16);
  const ext = new Uint8Array(data.length + 16);
  ext.set(data); ext.set(pad, data.length);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: iv as BufferSource }, k, ext));
}

/* 部品 1 つを解く (縮めたまま)。合言葉が違えば null (GCM の認証で分かるとき) */
async function decryptPart(e: OdfCryptEntry, key: Uint8Array, data: Uint8Array): Promise<Uint8Array | null> {
  if (e.algorithm === AES_GCM) {
    // XML Encryption 1.1 の AES-GCM は、データが「初期化ベクトル 12 バイト + 暗号 + 認証の札 16 バイト」(LibreOffice もこの形で書き、
    // manifest の initialisation-vector と同じ値を先頭に置く)。先頭に無い書き手に備えて、manifest の値でデータ全体も試す
    const k = await crypto.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, ['decrypt']);
    const tryGcm = async (iv: Uint8Array, ct: Uint8Array) => {   // AES-GCM で解いてみる (合わなければ null)
      try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, tagLength: 128 }, k, ct as BufferSource)); } catch { return null; }
    };
    if (data.length < 12 + 16) return null;
    return await tryGcm(data.subarray(0, 12), data.subarray(12)) ?? (e.iv.length ? await tryGcm(e.iv, data) : null);
  }
  if (e.algorithm === AES_CBC) {
    const d = await aesCbcNoPad(key, e.iv, data);
    const n = d[d.length - 1];   // W3C の詰め物: 最後のバイトが詰め物の長さ (1〜16)
    return n >= 1 && n <= 16 ? d.subarray(0, d.length - n) : null;
  }
  return blowfishCfbDecrypt(key, e.iv, data);
}

/* 解いた中身 (縮めたまま) が確かめの値に合うか。確かめの値が無ければ合うとする (GCM は認証で確かめ済み) */
async function checksumOk(e: OdfCryptEntry, plain: Uint8Array): Promise<boolean> {
  if (!e.checksum) return true;
  const part = /1k$/i.test(e.checksumType) ? plain.subarray(0, 1024) : plain;
  const h = await digest(e.checksumType, part);
  return h.length === e.checksum.length && h.every((v, i) => v === e.checksum![i]);
}

/* 縮めた中身 (Deflate) を広げる。縮めていないもの (広げられず、大きさが記録と同じ) はそのまま */
function inflatePart(e: OdfCryptEntry, plain: Uint8Array): Uint8Array {
  const cap = Math.min(OFFICE_PART_BYTES, e.size > 0 ? e.size : OFFICE_PART_BYTES);
  try {
    const out = inflate64(plain, cap, false);
    if (e.size > 0 && out.length !== e.size && plain.length === e.size) return plain;
    return out;
  } catch (err) {
    if (plain.length === e.size) return plain;
    throw new OfficeError('暗号を解いた部品 (' + e.path + ') を展開できませんでした。ファイルが壊れているおそれがあります。', { cause: err });
  }
}

/*
 * 暗号を解いた OpenDocument の ZIP (圧縮しない) を返す。合言葉が違えば null。
 * 扱えない暗号の形は OfficeError (知らせの文に形の名前を出す)
 */
export async function odfDecryptZip(buf: ArrayBuffer, info: OdfCryptInfo, password: string): Promise<Uint8Array | null> {
  if (!globalThis.crypto?.subtle) throw new OfficeError('この環境では合言葉つきの文書を開けません (WebCrypto が使えません。file:// でなく https:// で開くか、新しいブラウザーで開いてください)。');
  const bad = info.entries.find(e => !decryptable(e));
  if (bad) throw new OfficeError('この文書の暗号の形 (' + (bad.algorithm || '不明') + ' / ' + (bad.kdf || '不明') + ') には対応していないため表示できません。');
  // 【追加 0.8411】鍵と初期化ベクトルの長さを先に確かめる。0.8401 までは manifest の値のまま WebCrypto・Blowfish に渡し、壊れた (細工した) manifest で
  //   DOMException・RangeError がそのまま出て「ビューワの不具合かもしれません」と知らせた。鍵の長さ (key-size) は PBKDF2 の繰り返しの回数にも掛かる
  //   (SHA-1 の 20 バイトごとに 1 回り) ので、大きな値は合言葉を入れた後に何分も止まった。AES は 16・32 バイト (Chrome は 24 バイトの AES を扱えない)、
  //   Blowfish は 1〜56 バイト。初期化ベクトルは AES-CBC が 16、Blowfish が 8 バイト (AES-GCM はデータの頭にもあるので見ない)
  const shape = info.entries.find(e => !cryptShapeOk(e));
  if (shape) throw new OfficeError('この文書の暗号の設定 (鍵の長さ ' + shape.keySize + ' バイト・初期化ベクトル ' + shape.iv.length + ' バイト) が正しくないため表示できません。ファイルが壊れているおそれがあります。');
  const z = await openZip(buf);
  const list = ZipReader.listEntries(buf);
  const partOf = async (path: string) => {   // 書庫の中の部品のバイト
    const ent = list.find(x => x.name.replaceAll('\\', '/').replace(/^\/+/, '') === path);
    if (!ent) return null;
    if (ent.method !== 0) return z.bytes(path);   // 暗号化した部品は縮めずに入れるのが決まり (縮めてあれば広げてから解く)
    return ZipReader.extract(buf, ent, 0, OFFICE_PART_BYTES);
  };
  const keys = new Map<string, Uint8Array>();
  if (info.whole) {
    const e = info.entries.find(x => x.path === 'encrypted-package')!;
    const data = await partOf(e.path);
    if (!data) throw new OfficeError('暗号化された中身 (encrypted-package) が見つかりません。ファイルが壊れているおそれがあります。');
    const plain = await decryptPart(e, await deriveKey(e, password, keys), data);
    if (!plain || !(await checksumOk(e, plain))) return null;
    const zip = inflatePart({ ...e, size: 0 }, plain);
    if (!isZip(zip)) return null;
    return zip;
  }
  // 部品ごと: まず最も小さい部品で合言葉を確かめる (間違いのとき、鍵の計算を何度もしない)
  const probe = info.entries.filter(e => e.checksum).sort((a, b) => a.size - b.size)[0];
  if (probe) {
    const data = await partOf(probe.path);
    if (data) {
      const plain = await decryptPart(probe, await deriveKey(probe, password, keys), data);
      if (!plain || !(await checksumOk(probe, plain))) return null;
    }
  }
  const enc = new Map(info.entries.map(e => [e.path, e]));
  const files: { name: string; data: Uint8Array }[] = [];
  let mime: Uint8Array | null = null;
  for (const ent of list) {
    const name = ent.name.replaceAll('\\', '/').replace(/^\/+/, '');
    if (!name || name.endsWith('/')) continue;
    const e = enc.get(name);
    if (name === 'mimetype') { mime = await partOf(name); continue; }
    if (name === 'META-INF/manifest.xml') {
      const m = decodeXmlBytes((await z.bytes(name))!);
      files.push({ name, data: new TextEncoder().encode(stripEncryption(m)) });
      continue;
    }
    if (!e) { const b = await z.bytes(name); if (b) files.push({ name, data: b }); continue; }
    const data = await partOf(name);
    if (!data) continue;
    const plain = await decryptPart(e, await deriveKey(e, password, keys), data);
    if (!plain || !(await checksumOk(e, plain))) {
      if (e === probe) return null;
      throw new OfficeError('暗号を解いた部品 (' + name + ') の確かめの値が合いません。ファイルが壊れているおそれがあります。');
    }
    files.push({ name, data: inflatePart(e, plain) });
  }
  if (mime) files.unshift({ name: 'mimetype', data: mime });
  return storedZip(files);
}

/* manifest から暗号の記録 (manifest:encryption-data) を外す。外した file-entry の大きさの記録は残す。【変更 0.10993】部品の odf_manifest_strip */
function stripEncryption(text: string): string {
  return withKernels((k, put) => { k.odf_manifest_strip(put(utf16Bytes(text)).ptr, text.length); const r = takeResult(k); return u16String(new Uint16Array(r.buffer, r.byteOffset, r.byteLength >> 1)); });
}
