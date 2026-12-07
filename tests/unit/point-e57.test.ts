// @vitest-environment happy-dom
// 【追加 0.521】E57 の読み取り (src/app/formats/points/point-read.ts の readE57) の単体試験。XML は DOMParser で読むので happy-dom の上で動かす。
// E57 の試験ファイルは、ここで組み立てる (ページごとの CRC は 0 で埋める。読み取り側は検査しない)。
import { describe, expect, test } from 'vitest';
import { PointRead } from '../../src/app/formats/points/point-read';

const PAGE = 1024, PAY = 1020;
const phys = (l: number) => Math.floor(l / PAY) * PAGE + (l % PAY);

// 整数を下の桁から詰める
function pack(values: number[], bits: number): Uint8Array {
  const out = new Uint8Array(Math.ceil(values.length * bits / 8));
  let bitPos = 0;
  for (const v of values) {
    for (let b = 0; b < bits; b++, bitPos++) if (Math.floor(v / Math.pow(2, b)) % 2 === 1) out[bitPos >> 3] |= 1 << (bitPos & 7);
  }
  return out;
}
const u16 = (v: number) => [v & 255, v >> 8];
function packet(streams: Uint8Array[]): Uint8Array {
  const body = streams.reduce((a, s) => a + s.length, 0);
  let len = 6 + 2 * streams.length + body;
  const pad = (4 - len % 4) % 4;
  len += pad;
  const out = new Uint8Array(len);
  out[0] = 1; out[1] = 0; out.set(u16(len - 1), 2); out.set(u16(streams.length), 4);
  streams.forEach((s, i) => out.set(u16(s.length), 6 + 2 * i));
  let at = 6 + 2 * streams.length;
  for (const s of streams) { out.set(s, at); at += s.length; }
  return out;
}

function buildE57(n: number, opts: { rgb16?: boolean; image?: Uint8Array } = {}): File {
  const xi = Array.from({ length: n }, (_, i) => i * 500), yi = Array.from({ length: n }, (_, i) => i * 250), zi = Array.from({ length: n }, (_, i) => (i % 10) * 100);
  const cr = Array.from({ length: n }, () => 200), cg = Array.from({ length: n }, () => 100), cb = Array.from({ length: n }, () => 50);
  const inten = new Float32Array(Array.from({ length: n }, (_, i) => i / n));
  const cbits = opts.rgb16 ? 16 : 8;
  const cm = opts.rgb16 ? 65535 : 255;
  const streams = [pack(xi, 20), pack(yi, 20), pack(zi, 20), pack(cr.map(v => opts.rgb16 ? v * 256 : v), cbits), pack(cg.map(v => opts.rgb16 ? v * 256 : v), cbits), pack(cb.map(v => opts.rgb16 ? v * 256 : v), cbits), new Uint8Array(inten.buffer)];
  // 2 つの組に割る (各本の途中で切る: 桁の持ち越しを試す)
  const cut = streams.map(s => Math.floor(s.length * 0.4));
  const p1 = packet(streams.map((s, i) => s.subarray(0, cut[i]))), p2 = packet(streams.map((s, i) => s.subarray(cut[i])));
  const headLogical = 48;
  const dataLogical = headLogical + 32;
  const dataLen = p1.length + p2.length;
  const blobLogical = dataLogical + dataLen;   // 【追加 0.1426】写真の Blob の区画 (見出し 16 バイト + 中身)
  const blobLen = opts.image ? 16 + opts.image.length : 0;
  const xmlLogical = blobLogical + blobLen;
  const img2d = opts.image ? '<images2D type="Vector" allowHeterogeneousChildren="1"><vectorChild type="Structure"><name type="String">cam1</name>' +
    '<pinholeRepresentation type="Structure"><jpegImage type="Blob" fileOffset="' + phys(blobLogical) + '" length="' + opts.image.length + '"/><imageWidth type="Integer">4</imageWidth><imageHeight type="Integer">3</imageHeight></pinholeRepresentation></vectorChild></images2D>' : '';
  const prefix = '<?xml version="1.0" encoding="UTF-8"?><e57Root type="Structure" xmlns="http://www.astm.org/COMMIT/E57/2010-e57-v1.0"><formatName type="String">ASTM E57 3D Imaging Data File</formatName>';
  const xml = (secPhys: number) => prefix + '<data3D type="Vector" allowHeterogeneousChildren="1"><vectorChild type="Structure"><name type="String">scan1</name>' +
    '<pose type="Structure"><rotation type="Structure"><w type="Float">1</w><x type="Float">0</x><y type="Float">0</y><z type="Float">0</z></rotation><translation type="Structure"><x type="Float">10</x><y type="Float">20</y><z type="Float">30</z></translation></pose>' +
    '<points type="CompressedVector" fileOffset="' + secPhys + '" recordCount="' + n + '"><prototype type="Structure">' +
    '<cartesianX type="ScaledInteger" minimum="0" maximum="1000000" scale="0.001" offset="100"/><cartesianY type="ScaledInteger" minimum="0" maximum="1000000" scale="0.001" offset="200"/><cartesianZ type="ScaledInteger" minimum="0" maximum="1000000" scale="0.001" offset="5"/>' +
    '<colorRed type="Integer" minimum="0" maximum="' + cm + '"/><colorGreen type="Integer" minimum="0" maximum="' + cm + '"/><colorBlue type="Integer" minimum="0" maximum="' + cm + '"/><intensity type="Float" precision="single"/>' +
    '</prototype><codecs type="Vector" allowHeterogeneousChildren="1"/></points></vectorChild></data3D>' + img2d + '</e57Root>';
  const xmlBytes = new TextEncoder().encode(xml(phys(headLogical)));
  const total = xmlLogical + xmlBytes.length;
  const logical = new Uint8Array(total);
  const dv = new DataView(logical.buffer);
  // 見出し 48 バイト (署名・版・物理の長さ・XML の物理位置・XML の論理の長さ・頁の大きさ)
  logical.set(new TextEncoder().encode('ASTM-E57'), 0);
  dv.setUint32(8, 1, true); dv.setUint32(12, 0, true);
  const physLen = Math.ceil(total / PAY) * PAGE;
  dv.setBigUint64(16, BigInt(physLen), true); dv.setBigUint64(24, BigInt(phys(xmlLogical)), true); dv.setBigUint64(32, BigInt(xmlBytes.length), true); dv.setBigUint64(40, BigInt(PAGE), true);
  // 点の区画の見出し 32 バイト
  logical[headLogical] = 1;
  dv.setBigUint64(headLogical + 8, BigInt(32 + dataLen), true);
  dv.setBigUint64(headLogical + 16, BigInt(phys(dataLogical)), true);
  dv.setBigUint64(headLogical + 24, BigInt(0), true);
  logical.set(p1, dataLogical); logical.set(p2, dataLogical + p1.length);
  if (opts.image) { logical[blobLogical] = 0; dv.setBigUint64(blobLogical + 8, BigInt(blobLen), true); logical.set(opts.image, blobLogical + 16); }
  logical.set(xmlBytes, xmlLogical);
  // 頁に分け、各頁の最後に 4 バイトの CRC (0) を付ける
  const out = new Uint8Array(physLen);
  for (let p = 0; p * PAY < total; p++) out.set(logical.subarray(p * PAY, Math.min(total, (p + 1) * PAY)), p * PAGE);
  return new File([out], 'scan.e57');
}

describe('E57', () => {
  test('ScaledInteger の座標・Integer の色・Float の強度を読み、走査の位置を足す', async () => {
    const n = 300;   // 1 頁 (1020 バイト) を超える大きさにして、頁の境目も通す
    const ps = await PointRead.read(buildE57(n));
    expect(ps).not.toBeNull();
    expect(ps!.n).toBe(n);
    expect(ps!.format).toContain('E57');
    // x = 100 + 0.5 i + 走査の位置 10
    expect(ps!.min[0]).toBeCloseTo(110, 3);
    expect(ps!.max[0]).toBeCloseTo(110 + 0.5 * (n - 1), 3);
    expect(ps!.min[1]).toBeCloseTo(220, 3);
    expect(ps!.max[1]).toBeCloseTo(220 + 0.25 * (n - 1), 3);
    expect(Array.from(ps!.col!.slice(0, 3))).toEqual([200, 100, 50]);
    expect(ps!.inten).not.toBeNull();
    const x7 = ps!.pos[7 * 3] + ps!.org[0];
    expect(x7).toBeCloseTo(110 + 3.5, 2);
  });
  test('16 ビットの色は 8 ビットにそろえる', async () => {
    const ps = await PointRead.read(buildE57(100, { rgb16: true }));
    expect(Array.from(ps!.col!.slice(0, 3))).toEqual([200, 100, 50]);
  });
  test('上限を超える点は間引く', async () => {
    const ps = await PointRead.read(buildE57(300), { cap: 100 });
    expect(ps!.n).toBeLessThanOrEqual(100);
    expect(ps!.n).toBeGreaterThan(80);
    expect(ps!.total).toBe(300);
  });
  test('E57 でないものは、わかりやすく断る', async () => {
    await expect(PointRead.read(new File([new Uint8Array(100)], 'a.e57'))).rejects.toThrow('ASTM-E57');
  });
});

describe('E57 の写真 (0.1426)', () => {
  test('images2D の JPEG を一覧にし、頁の境目をまたいで中身を取り出す', async () => {
    const img = new Uint8Array(2500); img[0] = 0xff; img[1] = 0xd8; for (let i = 2; i < img.length; i++) img[i] = i % 251; img[img.length - 1] = 0xd9;
    const f = buildE57(20, { image: img });
    const ps = await PointRead.read(f);
    expect(ps!.n).toBe(20);
    expect(ps!.images).toHaveLength(1);
    const im = ps!.images![0];
    expect(im).toMatchObject({ name: 'cam1', type: 'jpeg', rep: 'ピンホール', w: 4, h: 3, len: 2500 });
    expect(ps!.notes.join()).toContain('写真 1 枚');
    const b = await PointRead.e57Image(f, im);
    expect(b.type).toBe('image/jpeg');
    expect(Array.from(new Uint8Array(await b.arrayBuffer()))).toEqual(Array.from(img));
  });
  test('写真が無ければ images は付けない', async () => {
    const ps = await PointRead.read(buildE57(5));
    expect(ps!.images).toBeUndefined();
  });
});
