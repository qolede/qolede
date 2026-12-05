// @vitest-environment happy-dom
// 【追加 0.689】0.653 のレビューの X15・X16・X17・X21・X28・X50 と、0.680 のレビューの PLY 色の型・PLY ストリーム分割。点群の読み取り。
// 入力はレビューの台本 (reports/review-0653-*・review-0680-ply-*) と同じ形。
import { describe, expect, test } from 'vitest';
import { PointRead, PointSet } from '../../src/app/formats/points/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const file = (b: Uint8Array | string, name: string) => new File([b as BlobPart], name);
/** stream() が小さな片 (size バイト) ずつ返す File (見出しが最初の片より長いときを試す) */
class SmallChunks extends File {
  constructor(parts: BlobPart[], name: string, private size0: number) { super(parts, name); }
  stream(): ReadableStream<Uint8Array> {
    const self = this, n = this.size0;
    let at = 0, all: Uint8Array | null = null;
    return new ReadableStream<Uint8Array>({
      async pull(c) {
        if (!all) all = new Uint8Array(await self.arrayBuffer());
        if (at >= all.length) { c.close(); return; }
        c.enqueue(all.slice(at, at + n)); at += n;
      }
    }) as ReadableStream<Uint8Array>;
  }
}
const pts = (ps: PointSet | null) => {
  const out: number[][] = [];
  if (!ps) return out;
  for (let i = 0; i < ps.n; i++) out.push([0, 1, 2].map(k => Math.round((ps.org[k] + ps.pos[i * 3 + k]) * 1000) / 1000));
  return out;
};
const cols = (ps: PointSet | null) => (ps && ps.col ? Array.from(ps.col) : null);
const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

// LAS 1.2 (点形式 2: 色つき)。vlrs は [user, id, 長さ, 中身を書く関数]
function las(points: { x: number; rgb: [number, number, number] }[], vlrs: { user: string; id: number; len: number; fill?: (dv: DataView, at: number) => void }[] = []) {
  const recLen = 26, vlrBytes = vlrs.reduce((n, v) => n + 54 + v.len, 0), dataOff = 227 + vlrBytes;
  const buf = new ArrayBuffer(dataOff + points.length * recLen), dv = new DataView(buf);
  'LASF'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint8(24, 1); dv.setUint8(25, 2); dv.setUint16(94, 227, true); dv.setUint32(96, dataOff, true); dv.setUint32(100, vlrs.length, true);
  dv.setUint8(104, 2); dv.setUint16(105, recLen, true); dv.setUint32(107, points.length, true);
  [1, 1, 1].forEach((v, i) => dv.setFloat64(131 + i * 8, v, true));
  dv.setFloat64(179, points.length, true); dv.setFloat64(195, 1, true); dv.setFloat64(211, 1, true);
  let at = 227;
  for (const v of vlrs) {
    v.user.split('').forEach((c, i) => dv.setUint8(at + 2 + i, c.charCodeAt(0)));
    dv.setUint16(at + 18, v.id, true); dv.setUint16(at + 20, v.len, true);
    if (v.fill) v.fill(dv, at + 54);
    at += 54 + v.len;
  }
  points.forEach((p, i) => {
    const o = dataOff + i * recLen;
    dv.setInt32(o, p.x, true);
    dv.setUint16(o + 20, p.rgb[0], true); dv.setUint16(o + 22, p.rgb[1], true); dv.setUint16(o + 24, p.rgb[2], true);
  });
  return new Uint8Array(buf);
}

describe('X15 LAS の 16 ビットの色が、先頭の見本に出なくても丸まらない', () => {
  test('先頭 2 万点が (1,1,1) で、最後に (256,32768,65535) があっても 8 ビットへ縮める', async () => {
    const p = Array.from({ length: 20001 }, (_, i) => ({ x: i, rgb: (i < 20000 ? [1, 1, 1] : [256, 32768, 65535]) as [number, number, number] }));
    const c = cols(await PointRead.read(file(las(p), 'a.las'), { cap: 30000 }));
    expect(c && c.slice(-3)).toEqual([1, 128, 255]);
  });
  test('8 ビットの色の LAS は今までどおり', async () => {
    const c = cols(await PointRead.read(file(las([{ x: 0, rgb: [200, 100, 50] }]), 'a.las')));
    expect(c).toEqual([200, 100, 50]);
  });
});

describe('X16 LAS の後ろの VLR にある座標系', () => {
  test('先頭の 64 KB より後ろの GeoKey (EPSG:6674) も読む', async () => {
    const geo = { user: 'LASF_Projection', id: 34735, len: 16, fill: (dv: DataView, at: number) => { dv.setUint16(at, 1, true); dv.setUint16(at + 6, 1, true); dv.setUint16(at + 8, 3072, true); dv.setUint16(at + 14, 6674, true); } };
    const ps = await PointRead.read(file(las([{ x: 0, rgb: [0, 0, 0] }], [{ user: 'pad', id: 1, len: 65535 }, { user: 'pad', id: 2, len: 500 }, geo]), 'a.las'));
    expect(ps?.cs).toBe('EPSG:6674');
  });
});

const plyHead = (props: string, n: number, fmt = 'ascii 1.0', comment = '') => 'ply\nformat ' + fmt + '\n' + (comment ? 'comment ' + comment + '\n' : '') + 'element vertex ' + n + '\nproperty float x\nproperty float y\nproperty float z\n' + props + 'end_header\n';

describe('X17・PLY 色の型 成分ごとの型で色を変換する', () => {
  test('float64 の色も 0〜1 として 255 倍にする (double と同じ)', async () => {
    for (const t of ['double', 'float64']) {
      const ply = plyHead(['red', 'green', 'blue'].map(c => 'property ' + t + ' ' + c + '\n').join(''), 1) + '0 0 0 1 0.5 0\n';
      expect(cols(await PointRead.read(file(ply, 'a.ply')))).toEqual([255, 128, 0]);
    }
  });
  test('赤 uchar・緑青 ushort、赤 ushort・緑青 uchar (ASCII とバイナリ)', async () => {
    const a = plyHead('property uchar red\nproperty ushort green\nproperty ushort blue\n', 1) + '0 0 0 255 32768 32768\n';
    expect(cols(await PointRead.read(file(a, 'a.ply')))).toEqual([255, 128, 128]);
    const b = plyHead('property ushort red\nproperty uchar green\nproperty uchar blue\n', 1) + '0 0 0 65535 128 128\n';
    expect(cols(await PointRead.read(file(b, 'a.ply')))).toEqual([255, 128, 128]);
    const bh = enc(plyHead('property uchar red\nproperty ushort green\nproperty ushort blue\n', 1, 'binary_little_endian 1.0'));
    const body = new DataView(new ArrayBuffer(12 + 1 + 4));
    body.setUint8(12, 255); body.setUint16(13, 32768, true); body.setUint16(15, 32768, true);
    expect(cols(await PointRead.read(file(cat(bh, new Uint8Array(body.buffer)), 'a.ply')))).toEqual([255, 128, 128]);
  });
});

describe('X21・PLY ストリーム分割 見出しを飛ばすのはバイトの数', () => {
  const body = '123456 34 56\n78 90 12\n';
  test('見出しに日本語のコメントがあっても先頭の点が変わらない (PLY・PCD)', async () => {
    for (const c of ['abc', '日本']) {
      expect(pts(await PointRead.read(file(plyHead('', 2, 'ascii 1.0', c) + body, 'a.ply')))).toEqual([[123456, 34, 56], [78, 90, 12]]);
      const pcd = '# ' + c + '\nVERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH 2\nHEIGHT 1\nPOINTS 2\nDATA ascii\n' + body;
      expect(pts(await PointRead.read(file(pcd, 'a.pcd')))).toEqual([[123456, 34, 56], [78, 90, 12]]);
    }
  });
  test('見出しが最初の片より長くても読む', async () => {
    const ps = await PointRead.read(new SmallChunks([plyHead('', 2, 'ascii 1.0', '日本語のコメント') + body], 'a.ply', 7));
    expect(pts(ps)).toEqual([[123456, 34, 56], [78, 90, 12]]);
  });
});

describe('X50 PLY の見出しの終わりは end_header の行だけ', () => {
  test('コメントの中の end_header で見出しを終えない', async () => {
    const ply = 'ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\ncomment end_header in comment\nend_header\n1 2 3\n4 5 6\n';
    expect(pts(await PointRead.read(file(ply, 'a.ply')))).toEqual([[1, 2, 3], [4, 5, 6]]);
    const crlf = ply.replace(/\n/g, '\r\n');
    expect(pts(await PointRead.read(file(crlf, 'a.ply')))).toEqual([[1, 2, 3], [4, 5, 6]]);
  });
});

// ---- X28: E57 (tests/unit/point-e57.test.ts と同じ組み立て。無効の印の欄を足す) ----
const PAGE = 1024, PAY = 1020;
const phys = (l: number) => Math.floor(l / PAY) * PAGE + (l % PAY);
function pack(values: number[], bits: number) {
  const out = new Uint8Array(Math.ceil(values.length * bits / 8));
  let bitPos = 0;
  for (const v of values) for (let b = 0; b < bits; b++, bitPos++) if (Math.floor(v / Math.pow(2, b)) % 2 === 1) out[bitPos >> 3] |= 1 << (bitPos & 7);
  return out;
}
const u16 = (v: number) => [v & 255, v >> 8];
function packet(streams: Uint8Array[]) {
  const body = streams.reduce((a, s) => a + s.length, 0);
  let len = 6 + 2 * streams.length + body; len += (4 - len % 4) % 4;
  const out = new Uint8Array(len);
  out[0] = 1; out.set(u16(len - 1), 2); out.set(u16(streams.length), 4);
  streams.forEach((s, i) => out.set(u16(s.length), 6 + 2 * i));
  let at = 6 + 2 * streams.length;
  for (const s of streams) { out.set(s, at); at += s.length; }
  return out;
}
function e57(xs: number[], inv: number[] | null) {
  const n = xs.length;
  const streams = [pack(xs, 20), pack(xs, 20), pack(xs, 20), ...(inv ? [pack(inv, 2)] : [])];
  const p1 = packet(streams), headLogical = 48, dataLogical = headLogical + 32, xmlLogical = dataLogical + p1.length;
  const xml = '<?xml version="1.0" encoding="UTF-8"?><e57Root type="Structure" xmlns="http://www.astm.org/COMMIT/E57/2010-e57-v1.0"><formatName type="String">ASTM E57 3D Imaging Data File</formatName>' +
    '<data3D type="Vector" allowHeterogeneousChildren="1"><vectorChild type="Structure"><name type="String">scan1</name>' +
    '<points type="CompressedVector" fileOffset="' + phys(headLogical) + '" recordCount="' + n + '"><prototype type="Structure">' +
    ['X', 'Y', 'Z'].map(a => '<cartesian' + a + ' type="ScaledInteger" minimum="0" maximum="1000000" scale="1" offset="0"/>').join('') +
    (inv ? '<cartesianInvalidState type="Integer" minimum="0" maximum="2"/>' : '') +
    '</prototype><codecs type="Vector" allowHeterogeneousChildren="1"/></points></vectorChild></data3D></e57Root>';
  const xb = enc(xml), total = xmlLogical + xb.length, logical = new Uint8Array(total), dv = new DataView(logical.buffer);
  logical.set(enc('ASTM-E57'), 0); dv.setUint32(8, 1, true);
  const physLen = Math.ceil(total / PAY) * PAGE;
  dv.setBigUint64(16, BigInt(physLen), true); dv.setBigUint64(24, BigInt(phys(xmlLogical)), true); dv.setBigUint64(32, BigInt(xb.length), true); dv.setBigUint64(40, BigInt(PAGE), true);
  logical[headLogical] = 1; dv.setBigUint64(headLogical + 8, BigInt(32 + p1.length), true); dv.setBigUint64(headLogical + 16, BigInt(phys(dataLogical)), true);
  logical.set(p1, dataLogical); logical.set(xb, xmlLogical);
  const out = new Uint8Array(physLen);
  for (let p = 0; p * PAY < total; p++) out.set(logical.subarray(p * PAY, Math.min(total, (p + 1) * PAY)), p * PAGE);
  return new File([out], 'scan.e57');
}
describe('X28 E57 の無効の印の付いた座標は描かない', () => {
  test('cartesianInvalidState が 0 でない点を除き、数を知らせる', async () => {
    const ps = await PointRead.read(e57([1, 1000, 2], [0, 2, 1]));
    expect(pts(ps)).toEqual([[1, 1, 1]]);
    expect(ps?.notes.join('/')).toMatch(/無効の印の付いた座標 2 点/);
  });
  test('印の欄が無いときは今までどおり全部', async () => {
    expect(pts(await PointRead.read(e57([1, 1000], null)))).toEqual([[1, 1, 1], [1000, 1000, 1000]]);
  });
});
