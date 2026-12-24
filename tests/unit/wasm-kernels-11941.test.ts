// 【追加 0.11941】E57 の点の組み立て (rust/kernels の pts_e57.rs) と、【追加 0.11942】文字の PLY・PCD・OBJ・PTX の行の読み (pts_lines.rs) が、
// 0.11611 までの TypeScript (tests/unit/ref/points-11941/point-read.ts に凍結) と同じ点群・知らせ・例外を作るかを、乱数のファイルで比べる。
//   E57: 項目の型 (単精度・倍精度・1〜45 ビットの整数・全部同じ値) と順、直交・球座標、無効の印、向きと位置、色の範囲、組ごとに本の長さをばらばらに
//        (値・ビットの途中で切る)、索引と空の組、合わない本数・組の外にはみ出す長さ・途中で切れたファイル・4 MB を超えるもの、間引き
//   文字: JS の空白 (全角の空白・U+FEFF など)・BOM・正しくない UTF-8・16 進や Infinity などの数・足りない欄・CR・改行の無い終わり・小さな片に分けた流れ
// 回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { PointRead } from '../../src/app/formats/points/point-read';
import * as Ref from './ref/points-11941/point-read';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 11941) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView | null) => a ? crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') : 'null';
const num = (v: number) => Object.is(v, -0) ? '-0' : String(v);
type PS = Awaited<ReturnType<typeof PointRead.read>>;
const fp = (ps: PS) => ps ? JSON.stringify({ n: ps.n, total: ps.total, pos: hex(ps.pos), col: hex(ps.col), inten: hex(ps.inten), cls: hex(ps.cls),
  org: ps.org.map(num), min: ps.min.map(num), max: ps.max.map(num), format: ps.format, notes: ps.notes }) : 'null';
const run = async (h: () => Promise<PS>) => { try { return fp(await h()); } catch (e) { return 'ERR ' + (e as Error).constructor.name + ': ' + (e as Error).message; } };
/** 流れの片の大きさを決めた File (Node の File.stream は 64 KB ずつなので、行・文字の途中で切れる所を試す) */
function file(b: Uint8Array, name: string, chunk = 0): File {
  const f = new File([b as BlobPart], name);
  if (chunk) f.stream = () => { let at = 0; return new ReadableStream({ pull(c) { if (at >= b.length) { c.close(); return; } c.enqueue(b.slice(at, at + chunk)); at += chunk; } }) as ReturnType<File['stream']>; };
  return f;
}

// ---- E57 ----
const PAGE = 1024, PAY = 1020;
const phys = (l: number) => Math.floor(l / PAY) * PAGE + (l % PAY);
interface F { name: string; xml: string; bits: number; real: number }
function field(name: string, constant: boolean): F {
  const r = rnd(8);
  if (!constant && r < 3) { const s = rnd(2) === 0; return { name, xml: '<' + name + ' type="Float"' + (s ? ' precision="single"' : '') + '/>', bits: s ? 32 : 64, real: 1 }; }
  const bits = constant || r === 3 ? 0 : name.endsWith('InvalidState') ? pick([1, 2]) : name.startsWith('color') ? pick([8, 8, 16, 12]) : 1 + rnd(45);
  const mn = rnd(3) ? 0 : pick([-5, 1, -1000, 7]);
  const mx = bits ? mn + 2 ** bits - 1 : mn;
  const sc = rnd(2) && !name.startsWith('color') ? ' scale="' + pick(['0.001', '1e-9', '-0.5', '3']) + '" offset="' + pick(['0', '100.25', '-3']) + '"' : '';
  return { name, xml: '<' + name + ' type="' + (sc ? 'ScaledInteger' : 'Integer') + '" minimum="' + mn + '" maximum="' + mx + '"' + sc + '/>', bits, real: 0 };
}
/** 1 本の値 n 個分のバイト (小数は座標らしい値が多いが、NaN なども混ぜる) */
function streamBytesOf(f: F, n: number): Uint8Array {
  if (f.real) {
    const u = new Uint8Array(n * f.bits / 8), dv = new DataView(u.buffer);
    for (let i = 0; i < n; i++) { const v = rnd(40) === 0 ? pick([NaN, Infinity, -0, 1e300, 0]) : (rnd(2000000) - 1000000) / 777; if (f.bits === 32) dv.setFloat32(i * 4, v, true); else dv.setFloat64(i * 8, v, true); }
    return u;
  }
  const u = new Uint8Array(Math.ceil(n * f.bits / 8));
  for (let i = 0; i < u.length; i++) u[i] = f.name.endsWith('InvalidState') ? (rnd(6) ? 0 : rnd(256)) : rnd(256);
  return u;
}
function makeE57(big = false): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array(48)];
  let at = 48;
  const add = (u: Uint8Array) => { parts.push(u); at += u.length; };
  let xmlScans = '';
  const ns = big ? 1 : 1 + rnd(3), allConst = rnd(12) === 0;
  for (let s = 0; s < ns; s++) {
    let names = pick([['cartesianX', 'cartesianY', 'cartesianZ'], ['sphericalRange', 'sphericalAzimuth', 'sphericalElevation'], ['cartesianX', 'cartesianY', 'cartesianZ']]).slice();
    const sph = names[0].startsWith('sph');
    if (rnd(25) === 0) names = names.slice(1);
    if (rnd(3)) names.push('colorRed', 'colorGreen', 'colorBlue');
    if (rnd(2)) names.push('intensity');
    if (rnd(3) === 0) names.push(sph ? 'sphericalInvalidState' : 'cartesianInvalidState');
    if (rnd(4) === 0) names.push('rowIndex');
    for (let i = names.length - 1; i > 0; i--) { const j = rnd(i + 1); [names[i], names[j]] = [names[j], names[i]]; }
    const fields = names.map(n => field(n, allConst));
    const n = big ? 300000 : allConst ? pick([1, 700, 70000, 200000, 3000000]) : pick([0, 1, 9, 200, 3000]);
    const data = fields.map(f => allConst ? new Uint8Array(0) : streamBytesOf(f, n)), pos = fields.map(() => 0);
    const secAt = at, head = new Uint8Array(32), hv = new DataView(head.buffer);
    head[0] = rnd(60) === 0 ? 2 : 1; hv.setBigUint64(16, BigInt(phys(at + 32)), true);
    add(head);
    const packet = (type: number, body: Uint8Array) => {   // 種類・印・長さ - 1 と中身 (4 バイトの区切りに)
      const len = Math.ceil((4 + body.length) / 4) * 4, u = new Uint8Array(len);
      u[0] = type; u[2] = (len - 1) & 255; u[3] = (len - 1) >> 8; u.set(body, 4); add(u);
    };
    let guard = 0;
    do {
      if (rnd(12) === 0) packet(pick([0, 2]), new Uint8Array(rnd(40)));
      const lens = data.map((d, i) => Math.min(d.length - pos[i], big ? 7000 : pick([0, rnd(5), rnd(300), 1500, 1500])));
      const cnt = rnd(400) === 0 ? fields.length + 1 : fields.length;
      const body = new Uint8Array(2 + 2 * cnt + lens.reduce((a, b) => a + b, 0)), bv = new DataView(body.buffer);
      bv.setUint16(0, cnt, true);
      let p = 2 + 2 * cnt;
      lens.forEach((l, i) => { bv.setUint16(2 + 2 * i, rnd(700) === 0 ? l + rnd(3000) : l, true); body.set(data[i].subarray(pos[i], pos[i] + l), p); p += l; pos[i] += l; });
      packet(1, body);
    } while (data.some((d, i) => pos[i] < d.length) && guard++ < 5000);
    if (rnd(200) === 0) add(Uint8Array.of(1, 0, 3, 0));   // 見出しより短い組
    const v3 = (a: string[]) => '<x>' + a[0] + '</x><y>' + a[1] + '</y><z>' + a[2] + '</z>';
    const pose = rnd(3) === 0 ? '' : '<pose>' + (rnd(2) ? '<rotation><w>' + pick(['1', '0.7071', '0.5']) + '</w>' + v3([pick(['0', '0.5']), '-0.5', pick(['0.7071', '0'])]) + '</rotation>' : '') + (rnd(2) ? '<translation>' + v3(['10.5', pick(['-0', '45000.125']), '30']) + '</translation>' : '') + '</pose>';
    const lim = rnd(3) ? '' : '<colorLimits>' + ['Red', 'Green', 'Blue'].map(c => '<color' + c + 'Minimum>' + pick(['0', '10', '-5']) + '</color' + c + 'Minimum><color' + c + 'Maximum>' + pick(['255', '4095', '10', '0']) + '</color' + c + 'Maximum>').join('') + '</colorLimits>';
    const count = allConst && rnd(3) === 0 ? 2 ** 40 : rnd(15) === 0 ? n + 1 + rnd(4) : rnd(8) === 0 ? Math.max(0, n - rnd(9)) : n;
    xmlScans += '<vectorChild>' + pose + lim + '<points type="CompressedVector" fileOffset="' + phys(secAt) + '" recordCount="' + count + '"><prototype>' + fields.map(f => f.xml).join('') + '</prototype></points></vectorChild>';
  }
  const xb = new TextEncoder().encode('<?xml version="1.0"?><e57Root xmlns="http://www.astm.org/COMMIT/E57/2010-e57-v1.0"><data3D>' + xmlScans + '</data3D></e57Root>');
  const xmlAt = at; add(xb);
  const logical = new Uint8Array(at); let o = 0;
  for (const p of parts) { logical.set(p, o); o += p.length; }
  const dv = new DataView(logical.buffer);
  logical.set(new TextEncoder().encode('ASTM-E57'), 0); dv.setBigUint64(24, BigInt(phys(xmlAt)), true); dv.setBigUint64(32, BigInt(xb.length), true);
  const out = new Uint8Array(Math.ceil(at / PAY) * PAGE);
  for (let q = 0; q * PAY < at; q++) out.set(logical.subarray(q * PAY, Math.min(at, (q + 1) * PAY)), q * PAGE);
  return out;
}

// ---- 文字の形式 ----
const enc = new TextEncoder();
const WS = [' ', ' ', ' ', '\t', '  ', '\u3000', '\u00a0', '\ufeff', '\u2003', '\u2028', '\v', '\f', '\u1680', '\u202f', '\u205f'];
const ODD = ['NaN', 'nan', 'Infinity', '-Infinity', '+Infinity', '0x1F', '0b101', '0o17', '1e400', '1e-400', '-0', '.5', '5.', '+7', '1_0', '1,5', '1e', '--1', '123456789012345678', '0.1234567890123456789', '1e22', '1e23', '3.5E+2', '１', 'a', '\u0085', '\u200b'];
const nTxt = (m: number) => rnd(60) === 0 ? pick(ODD) : pick([() => String(rnd(m)), () => (rnd(m * 1000) / 1000).toFixed(3), () => '-' + rnd(m) / 7, () => String(rnd(m) / 255)])();
const join = (a: string[], odd: boolean) => a.reduce((s, x, i) => s + (i ? (odd ? pick(WS) : ' ') : '') + x, '');
const row = (a: string[], odd: boolean) => (odd && rnd(6) === 0 ? pick(WS) : '') + join(a, odd) + (odd && rnd(6) === 0 ? pick(WS) : '') + (odd && rnd(8) === 0 ? '\r' : '') + (rnd(100) === 0 ? pick(['\n', '\n \n', '\n\u3000\n']) : '');
/** 正しくない UTF-8 を混ぜる・途中で切る・BOM を付ける */
function rough(s: string): Uint8Array {
  let u = enc.encode(s);
  if (rnd(6) === 0) u = Uint8Array.from([0xEF, 0xBB, 0xBF, ...u]);
  if (rnd(3) === 0) {
    const bad = pick([[0xE3], [0xE3, 0x80], [0xFF], [0xC2], [0xF0, 0x9F, 0x98], [0xED, 0xA0, 0x80], [0xE2, 0x80], [0xC0, 0xA0], [0xE3, 0x81, 0x82], [0xF4, 0x90], [0xE0, 0x80]]), at = rnd(3) ? u.length : rnd(u.length);
    u = Uint8Array.from([...u.subarray(0, at), ...bad, ...u.subarray(at)]);
  }
  if (rnd(5) === 0) u = u.slice(0, rnd(u.length + 1));
  return u;
}
function makeText(kind: number): [Uint8Array, string] {
  const odd = rnd(3) === 0, n = pick([0, 1, 5, 60, 400]), L: string[] = [];
  const body = () => L.join('\n') + (rnd(3) ? '\n' : '');
  if (kind === 0) {   // OBJ
    const c = rnd(3), small = rnd(2) === 0;
    for (let i = 0; i < n; i++) {
      if (rnd(8) === 0) L.push(pick(['# c', 'f 1 2 3', '\tf 1 2 3', 'vn 0 0 1', 'vt 0 0', 'v', 'f', 'v\u3000 1 2 3', '', 'usemtl a', ' vp 1 2']));
      const col = c === 0 || (c === 1 && rnd(3)) ? [] : [0, 1, 2].map(() => rnd(80) === 0 ? pick(ODD) : small ? String(rnd(1001) / 1000) : String(rnd(300)));
      const v = [nTxt(5000), nTxt(5000), nTxt(90), ...col]; if (rnd(40) === 0) v.length = rnd(v.length);
      L.push((odd && rnd(5) === 0 ? pick([' ', '\t', '\u3000']) : '') + 'v' + (odd ? pick([' ', '\t', '\u3000', '\u00a0']) : ' ') + row(v, odd));
    }
    return [rough(body()), 'a.obj'];
  }
  if (kind === 1) {   // PTX
    for (let s = 1 + rnd(3); s > 0; s--) {
      const c = 1 + rnd(20), r = 1 + rnd(12);
      L.push(rnd(40) === 0 ? pick(ODD) : String(c), rnd(40) === 0 ? pick(['1 2', '2.5', 'x']) : String(r), '0 0 0', '1 0 0', '0 1 0', '0 0 1');
      const deg = rnd(4) ? 0.3 : 0;
      L.push(row([String(Math.cos(deg)), String(Math.sin(deg)), '0', '0'], odd), row([String(-Math.sin(deg)), String(Math.cos(deg)), '0', '0'], odd), rnd(30) ? '0 0 1 0' : '0 0 1', row([nTxt(900), nTxt(900), nTxt(90), '1'], odd));
      const col = rnd(2);
      for (let i = rnd(10) ? c * r : rnd(c * r); i > 0; i--) L.push(rnd(12) === 0 ? '0 0 0 0.5 0 0 0' : row([nTxt(100), nTxt(100), nTxt(50), nTxt(1), ...(col ? [rnd(256), rnd(256), rnd(256)].map(String) : [])], odd));
    }
    return [rough(body()), 'a.ptx'];
  }
  if (kind === 2) {   // PLY
    const names = ['x', 'y', 'z']; if (rnd(3)) names.push('red', 'green', 'blue'); if (rnd(2)) names.push('intensity');
    for (let i = names.length - 1; i > 0; i--) { const j = rnd(i + 1); [names[i], names[j]] = [names[j], names[i]]; }
    const ct = pick(['uchar', 'float', 'ushort', 'uchar']);
    const pre = rnd(4) === 0 ? 1 + rnd(3) : 0;
    let h = 'ply\nformat ascii 1.0\ncomment ' + pick(['x', '日本語']) + '\n';
    if (pre) h += 'element camera ' + pre + '\nproperty float a\n';
    h += 'element vertex ' + (rnd(6) ? n : Math.max(0, n + rnd(9) - 4)) + '\n' + names.map(q => 'property ' + (['red', 'green', 'blue'].includes(q) ? ct : pick(['float', 'double'])) + ' ' + q + '\n').join('') + 'element face 1\nproperty list uchar int vertex_indices\nend_header\n';
    for (let i = 0; i < pre; i++) L.push('1.5');
    for (let i = 0; i < n; i++) { const v = names.map(q => ['red', 'green', 'blue'].includes(q) ? ct === 'float' ? String(rnd(1001) / 1000) : String(rnd(ct === 'ushort' ? 65536 : 256)) : nTxt(9000)); if (rnd(50) === 0) v.length = rnd(v.length); L.push(row(v, odd)); }
    if (rnd(2)) L.push('3 0 1 2');
    const b = rough(body()), hb = enc.encode(h), u = new Uint8Array(hb.length + b.length); u.set(hb); u.set(b, hb.length);
    return [u, 'a.ply'];
  }
  const fields: [string, string, number, number][] = [['x', 'F', 4, 1], ['y', 'F', 4, 1], ['z', 'F', 8, 1]];
  if (rnd(3)) fields.push(['rgb', pick(['F', 'U', 'I']), 4, 1]); if (rnd(2)) fields.push(['intensity', 'F', 4, 1]); if (rnd(4) === 0) fields.push(['h', 'F', 4, 3]);
  for (let i = fields.length - 1; i > 0; i--) { const j = rnd(i + 1); [fields[i], fields[j]] = [fields[j], fields[i]]; }
  const h = 'VERSION .7\nFIELDS ' + fields.map(f => f[0]).join(' ') + '\nSIZE ' + fields.map(f => f[2]).join(' ') + '\nTYPE ' + fields.map(f => f[1]).join(' ') + '\nCOUNT ' + fields.map(f => f[3]).join(' ') + '\nWIDTH ' + n + '\nHEIGHT 1\nPOINTS ' + n + '\nDATA ascii\n';
  for (let i = 0; i < n; i++) {
    const v = fields.flatMap(f => Array.from({ length: f[3] }, () => f[0] === 'rgb' ? (rnd(40) === 0 ? pick(ODD) : f[1] === 'F' ? String(new Float32Array(Uint32Array.of(rnd(2 ** 24)).buffer)[0]) : String(rnd(2 ** 32))) : nTxt(700)));
    if (rnd(50) === 0) v.length = rnd(v.length);
    L.push(row(v, odd));
  }
  const b = rough(body()), hb = enc.encode(h), u = new Uint8Array(hb.length + b.length); u.set(hb); u.set(b, hb.length);
  return [u, 'a.pcd'];
}

describe('E57 と文字の点群の読みを部品に (0.11941・0.11942)', () => {
  test('乱数の E57 ' + N + ' 個', async () => {
    const seen: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const s0 = seed, b = makeE57(), cut = rnd(25) === 0 ? b.slice(0, rnd(b.length)) : b, f = file(cut, 'a.e57'), cap = pick([undefined, 7, 100, 2000]);
      if (cap === undefined && cut.length < 5000 && /1099511627776/.test(new TextDecoder('latin1').decode(cut))) continue;   // 1 兆の点を 500 万点に間引くもの (遅い前の版との比べは小さい上限だけ)
      const a = await run(() => PointRead.read(f, { cap })), r = await run(() => Ref.PointRead.read(f, { cap }));
      expect(a, 'seed ' + s0).toBe(r);
      const k = a.startsWith('ERR') ? a.slice(0, 26) : a === 'null' ? 'null' : 'ok'; seen[k] = (seen[k] || 0) + 1;
    }
    if (process.env.KERNELS_VERBOSE) process.stderr.write(JSON.stringify(seen) + '\n');
    expect(seen.ok).toBeGreaterThan(N / 3);
    expect(Object.keys(seen).length).toBeGreaterThan(3);
  }, 900000);
  test('4 MB を超える E57', async () => {
    for (const cap of [undefined, 1000]) { const f = file(makeE57(true), 'a.e57'); expect(await run(() => PointRead.read(f, { cap }))).toBe(await run(() => Ref.PointRead.read(f, { cap }))); }
  }, 120000);
  test('乱数の文字の点群 ' + N * 4 + ' 個', async () => {
    const seen: Record<string, number> = {};
    for (let i = 0; i < N * 4; i++) {
      const s0 = seed, [b, name] = makeText(i % 4), chunk = pick([0, 0, 1, 2, 3, 7, 64, 1000]), cap = pick([undefined, 7, 50]);
      const a = await run(() => PointRead.read(file(b, name, chunk), { cap })), r = await run(() => Ref.PointRead.read(file(b, name, chunk), { cap }));
      if (a !== r && process.env.KERNELS_DUMP) console.log(name, chunk, JSON.stringify(new TextDecoder().decode(b).slice(0, 1500)));
      expect(a, name + ' seed ' + s0).toBe(r);
      const k = name + ' ' + (a.startsWith('ERR') ? 'err' : a === 'null' ? 'null' : 'ok'); seen[k] = (seen[k] || 0) + 1;
    }
    if (process.env.KERNELS_VERBOSE) process.stderr.write(JSON.stringify(seen) + '\n');
    for (const e of ['obj', 'ptx', 'ply', 'pcd']) expect(seen['a.' + e + ' ok']).toBeGreaterThan(N / 3);
  }, 900000);
});
