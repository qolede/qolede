// 【追加 0.10976】点群の PLY・PCD の見出し (rust/kernels の pts_text_head.rs: ply_head・ply_face_count・pcd_head) が、
// 0.10975 の TypeScript (tests/unit/ref/points-10976/point-read.ts の readPly・plyFaceCount・plySkipBinary・readPcd) と同じ点群・例外を作るかを比べる。
// 乱数の PLY (文字・2 進・ビッグエンディアン・形式の無いもの・ほかの形式、頂点より前の要素 (リストつき・型の誤り・数の誤り)、型の名前の誤り、
// 頂点のリスト、色の型、CRLF・空白・タブ・コメント・コメントの中の end_header、切れたファイル) と乱数の PCD (DATA の行の揺れ、COUNT・POINTS・WIDTH・HEIGHT の
// 欠け・でたらめ、x y z の欠け、rgb・rgba・intensity、小文字の鍵、2 度出る鍵) を KERNELS_FUZZ 個 (既定 3000、種 KERNELS_SEED)。
// 型の名前が Object の持ち物の名前 (constructor など) のときは直したので、違うことを確かめる
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { PointRead, plyFaceCount } from '../../src/app/formats/points/point-read';
import * as Ref from './ref/points-10976/point-read';

(globalThis as unknown as { window: unknown }).window = globalThis;
const N = Number(process.env.KERNELS_FUZZ || 3000);
let seed = Number(process.env.KERNELS_SEED || 10976) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView | null) => a ? crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') : 'null';
const num = (v: number) => Object.is(v, -0) ? '-0' : String(v);
type PS = Awaited<ReturnType<typeof PointRead.read>>;
function fp(ps: PS): string {
  if (!ps) return 'null';
  return JSON.stringify({ n: ps.n, total: ps.total, pos: hex(ps.pos), col: hex(ps.col), inten: hex(ps.inten), cls: hex(ps.cls),
    org: ps.org.map(num), min: ps.min.map(num), max: ps.max.map(num), format: ps.format, notes: ps.notes, cs: ps.cs ?? null });
}
const run = async (h: () => Promise<PS>) => { try { return fp(await h()); } catch (e) { return 'ERR ' + (e as Error).constructor.name + ': ' + (e as Error).message; } };
const latin1 = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0) & 255);
const cat = (...a: Uint8Array[]) => { const u = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of a) { u.set(x, o); o += x.length; } return u; };
const randBytes = (n: number) => Uint8Array.from({ length: n }, () => rnd(256));

const PLY_SZ: Record<string, number> = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
const PLY_T = Object.keys(PLY_SZ);
const BAD_T = ['float16', 'int64', 'UCHAR', '', 'list'];
function setVal(dv: DataView, at: number, t: string, v: number, le: boolean) {
  if (at + PLY_SZ[t] > dv.byteLength) return;
  switch (PLY_SZ[t] + (t.includes('float') || t === 'double' ? 'f' : t.startsWith('u') ? 'u' : 'i')) {
    case '1i': dv.setInt8(at, v); break; case '1u': dv.setUint8(at, v); break;
    case '2i': dv.setInt16(at, v, le); break; case '2u': dv.setUint16(at, v, le); break;
    case '4i': dv.setInt32(at, v, le); break; case '4u': dv.setUint32(at, v, le); break;
    case '4f': dv.setFloat32(at, v, le); break; default: dv.setFloat64(at, v, le);
  }
}
const sp = () => pick([' ', ' ', ' ', '  ', '\t', ' \t']);
const nl = () => rnd(5) === 0 ? '\r\n' : '\n';
function makePly(): Uint8Array {
  const names = ['x', 'y', 'z'];
  if (rnd(8) === 0) names.splice(rnd(3), 1);
  if (rnd(2)) names.push(...pick([['red', 'green', 'blue'], ['r', 'g', 'b'], ['diffuse_red', 'diffuse_green', 'diffuse_blue'], ['red', 'green'], ['red', 'red', 'green', 'blue']]));
  if (rnd(2)) names.push(pick(['intensity', 'scalar_intensity', 'scalar_Intensity']));
  if (rnd(3) === 0) names.push('nx');
  for (let i = names.length - 1; i > 0; i--) { const j = rnd(i + 1); [names[i], names[j]] = [names[j], names[i]]; }
  const types = names.map(() => rnd(40) === 0 ? pick(BAD_T) : pick(PLY_T));
  const n = pick([0, 1, 3, 50, 400]);
  const fmt = rnd(15) === 0 ? pick(['binary', '', 'ASCII']) : pick(['binary_little_endian', 'binary_big_endian', 'ascii']);
  const le = fmt !== 'binary_big_endian';
  // 頂点より前の要素: [名前, 数, 項目 ([型] か [数の型, 型])]
  const pre: [string, string, string[][]][] = [];
  for (let e = rnd(4) === 0 ? 1 + rnd(2) : 0; e > 0; e--) {
    const props = Array.from({ length: 1 + rnd(3) }, () => rnd(2) ? [rnd(30) === 0 ? pick(BAD_T) : pick(PLY_T)] : [rnd(30) === 0 ? pick(BAD_T) : pick(['uchar', 'int', 'ushort', 'uint8', 'char', 'float']), pick(['int', 'float', 'uchar'])]);
    pre.push([pick(['camera', 'face', 'material', '']), rnd(15) === 0 ? pick(['-1', '1.5', 'x', '', '1e3', '0x2']) : String(rnd(4)), props]);
  }
  const vn = rnd(12) === 0 ? pick(['-3', '2.5', 'abc', '', '1e2', 'Infinity', '0x10', '-0']) : String(rnd(6) === 0 ? n + rnd(10) : n);
  let head = 'ply' + nl() + (fmt ? 'format' + sp() + fmt + ' 1.0' + nl() : '');
  if (rnd(3) === 0) head += 'comment made by test' + (rnd(4) === 0 ? nl() + 'comment end_header here' : '') + nl();
  for (const [nm, cnt, props] of pre) {
    head += 'element ' + nm + sp() + cnt + nl();
    for (const p of props) head += p.length === 1 ? 'property ' + p[0] + ' a' + nl() : 'property list ' + p[0] + ' ' + p[1] + ' vertex_indices' + nl();
  }
  head += (rnd(30) === 0 ? '' : sp().trim() + 'element vertex' + sp() + vn + nl());
  head += names.map((nm, q) => (rnd(30) === 0 ? 'property list uchar ' : 'property ') + types[q] + sp() + nm + (rnd(10) === 0 ? ' ' : '') + nl()).join('');
  if (rnd(6) === 0) head += 'element face 2' + nl() + 'property list uchar int vertex_index' + nl();
  head += 'end_header' + (rnd(8) === 0 ? ' \t' : '') + (rnd(40) === 0 ? '' : nl());
  if (rnd(40) === 0) head = head.replace('ply', 'plx');
  const h = latin1(head);
  const size = (t: string) => PLY_SZ[t] ?? 1;
  const rec = types.reduce((a, t) => a + size(t), 0);
  const val = (t: string) => t.includes('float') || t === 'double' ? (rnd(10) === 0 ? pick([NaN, Infinity, 1e39, -0]) : (rnd(2000000) - 1000000) / 37) : t.startsWith('u') ? rnd(2 ** (8 * size(t)) - 1) : rnd(2 ** (8 * size(t) - 1)) * (rnd(2) ? 1 : -1);
  if (fmt === 'ascii' || rnd(20) === 0) {
    let body = '';
    for (const [, cnt] of pre) for (let i = 0; i < (Number(cnt) | 0) && i < 5; i++) body += '1 2 3' + nl();
    for (let i = 0; i < n; i++) body += types.map(t => String(val(t))).join(rnd(10) === 0 ? '  ' : ' ') + nl();
    return cat(h, latin1(body)).subarray(0, rnd(8) === 0 ? h.length + rnd(body.length) : undefined);
  }
  // 頂点より前の要素の本体 (リストは数とその数の値)
  const preParts: Uint8Array[] = [];
  for (const [, cnt, props] of pre) for (let i = 0; i < Math.min(5, Math.max(0, Number(cnt) | 0)); i++) for (const p of props) {
    if (p.length === 1) { preParts.push(randBytes(size(p[0]))); continue; }
    const cs = size(p[0]), c = rnd(10) === 0 ? 200 : rnd(5), b = new Uint8Array(cs + c * size(p[1])), dv = new DataView(b.buffer);
    if (rnd(15) === 0) b.set(randBytes(b.length)); else if (PLY_SZ[p[0]]) setVal(dv, 0, p[0], p[0].startsWith('char') || p[0] === 'int8' ? (rnd(10) === 0 ? -1 : c) : p[0] === 'float' ? pick([c, c, 0.5, NaN]) : c, le);
    preParts.push(b);
  }
  const buf = new ArrayBuffer(n * rec), dv = new DataView(buf);
  for (let i = 0; i < n; i++) { let at = i * rec; types.forEach(t => { if (PLY_SZ[t]) setVal(dv, at, t, val(t), le); at += size(t); }); }
  const u = cat(h, ...preParts, new Uint8Array(buf));
  return u.subarray(0, u.length - (rnd(6) === 0 ? rnd(rec * 3 + 20) : 0));
}
function makePcd(): Uint8Array {
  const fields = ['x', 'y', 'z'];
  if (rnd(10) === 0) fields.splice(rnd(3), 1);
  if (rnd(2)) fields.push(pick(['rgb', 'rgba']));
  if (rnd(2)) fields.push('intensity');
  if (rnd(3) === 0) fields.push('normal_x');
  for (let i = fields.length - 1; i > 0; i--) { const j = rnd(i + 1); [fields[i], fields[j]] = [fields[j], fields[i]]; }
  const ty = fields.map(f => f === 'rgb' || f === 'rgba' ? pick([['F', 4], ['U', 4]]) : pick([['F', 4], ['F', 8], ['U', 1], ['U', 2], ['U', 4], ['I', 1], ['I', 2], ['I', 4]])) as [string, number][];
  const cnts = fields.map(() => rnd(12) === 0 ? 2 : 1);
  const n = pick([0, 1, 7, 100, 600]);
  const data = rnd(15) === 0 ? pick(['Binary', 'ASCII', 'binary_x', 'foo']) : pick(['ascii', 'binary', 'binary', 'binary_compressed']);
  const key = (k: string) => rnd(15) === 0 ? k.toLowerCase() : k;
  const lines: string[] = ['# .PCD v0.7', key('VERSION') + ' 0.7', key('FIELDS') + ' ' + fields.join(sp())];
  if (rnd(15)) lines.push(key('SIZE') + ' ' + ty.map(t => rnd(40) === 0 ? 'x' : t[1]).join(' '));
  lines.push(key('TYPE') + ' ' + ty.map(t => t[0]).join(' '));
  if (rnd(5)) lines.push(key('COUNT') + ' ' + cnts.map(c => rnd(40) === 0 ? pick(['0', '1.5', '-1']) : c).join(' '));
  if (rnd(8)) lines.push(key('WIDTH') + ' ' + (rnd(20) === 0 ? '' : n));
  if (rnd(8)) lines.push(key('HEIGHT') + ' ' + (rnd(20) === 0 ? 'q' : 1));
  if (rnd(4)) lines.push(key('POINTS') + ' ' + (rnd(10) === 0 ? pick(['', '0', '-0', 'x', String(n + 3), '1e2']) : n));
  if (rnd(20) === 0) lines.push('FIELDS x y z');
  if (rnd(20) === 0) lines.push('');
  const dl = (rnd(15) === 0 ? '\t ' : '') + 'DATA' + (rnd(20) === 0 ? '' : sp()) + data + (rnd(8) === 0 ? ' ' : '');
  let head = lines.map(l => l + nl()).join('') + dl + nl();
  if (rnd(50) === 0) head = head.replace('DATA', 'DATUM');
  const h = latin1(head);
  const rec = ty.reduce((a, t, q) => a + t[1] * cnts[q], 0);
  if (data === 'ascii' || data === 'ASCII') {
    let body = '';
    for (let i = 0; i < n; i++) body += fields.flatMap((_, q) => Array.from({ length: cnts[q] }, () => ty[q][0] === 'F' ? (rnd(2000000) - 1000000) / 64 : rnd(255))).join(' ') + (rnd(30) === 0 ? '' : '') + '\n';
    return cat(h, latin1(body));
  }
  if (data === 'binary_compressed') {
    // 圧縮は字のままだけで作る (32 バイトずつ)
    const raw = randBytes(n * rec), out: number[] = [];
    for (let i = 0; i < raw.length; i += 32) { const s = raw.subarray(i, i + 32); out.push(s.length - 1, ...s); }
    const body = new Uint8Array(8 + out.length), dv = new DataView(body.buffer);
    dv.setUint32(0, out.length, true); dv.setUint32(4, raw.length + (rnd(10) === 0 ? 5 : 0), true); body.set(out, 8);
    return cat(h, body);
  }
  const body = randBytes(n * rec);
  return cat(h, body.subarray(0, body.length - (rnd(6) === 0 ? rnd(rec * 2) : 0)));
}

describe('点群の PLY・PCD の見出しを部品で読む (0.10976)', () => {
  test('乱数の PLY・PCD ' + N + ' 個', async () => {
    const seen: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const s0 = seed, ply = i % 2 === 0, b = ply ? makePly() : makePcd(), f = new File([b as BlobPart], ply ? 'a.ply' : 'a.pcd');
      const cap = pick([50, 5000]);
      const a = await run(() => PointRead.read(f, { cap })), r = await run(() => Ref.PointRead.read(f, { cap }));
      expect(a, 'seed ' + s0).toBe(r);
      if (ply) expect(plyFaceCount(b.subarray(0, 1 << 16)), 'face seed ' + s0).toBe(Ref.plyFaceCount(b.subarray(0, 1 << 16)));
      const k = (ply ? 'ply ' : 'pcd ') + (a.startsWith('ERR') ? a.slice(0, 40) : a === 'null' ? 'null' : 'ok');
      seen[k] = (seen[k] || 0) + 1;
    }
    if (process.env.KERNELS_VERBOSE) console.log(seen);
    expect(seen['ply ok']).toBeGreaterThan(N / 8);
    expect(seen['pcd ok']).toBeGreaterThan(N / 8);
    expect(Object.keys(seen).filter(k => k.startsWith('ply ERR')).length).toBeGreaterThan(5);
    expect(Object.keys(seen).filter(k => k.startsWith('pcd ERR')).length).toBeGreaterThan(3);
  }, 600000);
  test('面の数 (plyFaceCount) の揺れ', () => {
    for (let i = 0; i < 4000; i++) {
      const parts = ['ply', 'format ascii 1.0'];
      for (let e = rnd(4); e >= 0; e--) {
        parts.push('element ' + pick(['face', 'vertex', 'edge', 'face ']) + ' ' + pick(['3', '0', '-1', 'x', '2.5', '9007199254740993', '1e3', '']));
        for (let p = rnd(3); p > 0; p--) parts.push(pick(['property list uchar int vertex_indices', 'property list uchar int vertex_index', 'property float x', 'property list int', '  property  list uchar int  vertex_indices ']));
      }
      parts.push(pick(['end_header', 'end_header  ', 'end_headerx', 'end_header\t']));
      const t = latin1(parts.join(nl()) + pick(['', '\n', '\r\n', '\r']));
      expect(plyFaceCount(t), parts.join('|')).toBe(Ref.plyFaceCount(t));
    }
  });
  test('型の名前が Object の持ち物の名前のときは「対応していない型」(直し)', async () => {
    const b = latin1('ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty constructor z\nend_header\n' + '\0'.repeat(12));
    const a = await run(() => PointRead.read(new File([b as BlobPart], 'a.ply'), {}));
    expect(a).toBe('ERR UserError: PLY の型 constructor には対応していません');
  });
});
