// 【追加 0.9801】3D メッシュの形式ごとの読み (OBJ の行・PLY の要素・3DS・FBX・glTF の数の並び) を rust/kernels に移したものが、
// 0.9800 までの TypeScript (tests/unit/ref/*-ts.ts に凍結) と同じ形と情報を返すかを比べる。乱数で作ったファイル (壊れた数・番号・
// 空白・続き行・色・材質・画像の座標など) を両方で読み、finish の結果 (型付き配列は hash) と info・知らせ・例外の文を 1 ビットまで比べる。
// 回数は KERNELS_FUZZ (既定 400)、種は KERNELS_SEED。
import crypto from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { readObj } from '../../src/mesh/obj';
import * as RefObj from './ref/obj-ts';
import { readPly } from '../../src/mesh/ply';
import * as RefPly from './ref/ply-ts';
import { read3ds } from '../../src/mesh/tds';
import * as RefTds from './ref/tds-ts';
import { readFbx } from '../../src/mesh/fbx';
import * as RefFbx from './ref/fbx-ts';
import { readGltf } from '../../src/mesh/gltf';
import * as RefGltf from './ref/gltf-ts';
import fs from 'node:fs';
import path from 'node:path';

const N = Number(process.env.KERNELS_FUZZ || 400);
let seed = Number(process.env.KERNELS_SEED || 9801) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const frac = () => rnd(1 << 30) / (1 << 30);
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') + ':' + a.byteLength;
export function fp(g: unknown): string {
  const walk = (v: unknown, key = ''): unknown => {
    if (key === 'ms') return 0;
    if (ArrayBuffer.isView(v)) return hex(v);
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : Number.isFinite(v) ? v : String(v);
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') { const o: Record<string, unknown> = {}; for (const [k, x] of Object.entries(v)) o[k] = walk(x, k); return o; }
    return v;
  };
  return JSON.stringify(walk(g));
}
// 頂点の色 (LayerElementColor) は、凍結した TypeScript の後で描くことにした (旧は読まない)。比べるときは節の名前を同じ長さの別名にして外す
const noColor = (b: Uint8Array): Uint8Array => {
  const key = new TextEncoder().encode('LayerElementColor'), out = b.slice();
  for (let i = 0; i + key.length <= out.length; i++) if (key.every((c, k) => out[i + k] === c)) out[i + key.length - 1] = 0x58;
  return out;
};
async function same(name: string, f: () => Promise<unknown>, g: () => Promise<unknown>) {
  const run = async (h: () => Promise<unknown>) => { try { return fp(await h()); } catch (e) { return 'ERR ' + (e as Error).constructor.name + ': ' + (e as Error).message; } };
  const a = await run(f), b = await run(g);
  if (a !== b) throw new Error(`${name} の食い違い\n新: ${a.slice(0, 3000)}\n旧: ${b.slice(0, 3000)}`);
  return a;
}

// ---- OBJ ----
const SP = [' ', ' ', ' ', '\t', '  ', '\u3000', '\u00a0', '\u2003', '\ufeff'];
function num(): string {
  const r = rnd(60);
  if (r === 0) return pick(['1e3', '-0', '+5', '.5', '5.', '0x1F', '0b101', '0o17', 'Infinity', '-Infinity', 'nan', 'inf', '１', '1_0', '', '1e400', '0x' + 'f'.repeat(40), '1e', '--1', '0.1e-5']);
  return String(Math.round((frac() - 0.5) * 2000) / pick([1, 8, 100, 3]));
}
function idx(nv: number, nt: number, nn: number, form: number): string {
  const one = (n: number) => { const r = rnd(30); if (r === 0) return pick(['0', 'x', '', '-0', String(n + 1), '1.5', '99999999999999999999', '+2', '-' + (n + 2)]); if (r === 1 && n > 0) return String(-(1 + rnd(n))); return String(1 + rnd(Math.max(n, 1))); };
  const v = one(nv);
  if (form === 0) return v;
  if (form === 1) return `${v}//${one(nn)}`;
  if (form === 2) return `${v}/${one(nt)}`;
  return `${v}/${one(nt)}/${one(nn)}`;
}
function makeObj(): string {
  const L: string[] = [];
  const nv = 3 + rnd(30), nn = rnd(3) ? 1 + rnd(20) : 0, nt = rnd(2) ? 1 + rnd(20) : 0;
  const colors = rnd(3);
  const sp = () => (rnd(8) === 0 ? pick(SP) : ' ');
  for (let i = 0; i < 3; i++) L.push(`v ${num()} ${num()} ${num()}`);
  for (let i = 3; i < nv; i++) {
    const c = colors && rnd(colors === 1 ? 10 : 1) === 0 ? `${sp()}${pick(['1', '0.5', String(frac()), 'nan'])} ${frac()} ${frac()}` : '';
    L.push(`v${sp()}${num()}${sp()}${num()} ${num()}${c}`);
  }
  for (let i = 0; i < nn; i++) L.push(`vn ${num()} ${num()} ${num()}`);
  for (let i = 0; i < nt; i++) L.push(`vt ${num()} ${num()}`);
  const form = rnd(4);
  const nf = rnd(40);
  for (let i = 0; i < nf; i++) {
    const r = rnd(30);
    if (r === 0) L.push(pick(['o ' + pick(['a', 'b', '箱']), 'g ' + pick(['g1', 'g2', '']), 'usemtl ' + pick(['red', 'tex', 'none']), 'mtllib m.mtl', '# c', 'l 1 2 ' + (nv + 5), 'curv 0 1', 's 1', 'vp 1 2', '  ', 'f', 'あい', 'fo 1 2 3', 'v', '\\']));
    else if (r === 1) L.push(`v ${num()} ${num()} ${num()}`);
    const k = 3 + (rnd(4) === 0 ? rnd(4) : 0);
    const toks = Array.from({ length: k }, () => idx(nv, nt, nn, rnd(10) === 0 ? rnd(4) : form));
    let line = `f${sp()}${toks.join(sp())}`;
    if (rnd(15) === 0) { const cut = 2 + rnd(line.length - 2); line = line.slice(0, cut) + '\\\n' + line.slice(cut); }
    L.push(line + (rnd(6) === 0 ? sp() : ''));
  }
  const eol = rnd(4) === 0 ? '\r\n' : '\n';
  return L.join(eol) + (rnd(2) ? eol : '');
}
// ---- PLY ----
const PT = ['char', 'uchar', 'short', 'ushort', 'int', 'uint', 'float', 'double', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'float32', 'float64'];
function makePly(): Uint8Array {
  const fmt = pick(['ascii', 'binary_little_endian', 'binary_big_endian', 'ascii', 'binary_little_endian']);
  const nv = rnd(20), nf = rnd(25);
  const vt = pick(['float', 'double', 'int', 'short', 'uchar']);
  const vcol = rnd(3) === 0 ? pick(['uchar', 'float', 'ushort']) : '';
  const fcol = rnd(5) === 0 ? pick(['uchar', 'float']) : '';
  const ct = pick(['uchar', 'uchar', 'int', 'float', 'ushort']), it = pick(['int', 'int', 'uint', 'short', 'float', 'double']);
  type P = { name: string; t: string; list?: [string, string] };
  const vprops: P[] = [{ name: 'x', t: vt }, { name: 'y', t: vt }, { name: 'z', t: vt }];
  if (rnd(4) === 0) vprops.splice(rnd(3), 0, { name: 'nx', t: pick(PT) });
  if (vcol) vprops.push({ name: 'red', t: vcol }, { name: 'green', t: vcol }, { name: 'blue', t: vcol });
  if (rnd(10) === 0) vprops.push({ name: 'junk', t: 'list', list: ['uchar', pick(PT)] });
  if (rnd(30) === 0) vprops.splice(0, 1);   // x が無い
  const fprops: P[] = [{ name: pick(['vertex_indices', 'vertex_indices', 'vertex_index']), t: 'list', list: [ct, it] }];
  if (fcol) fprops.push({ name: 'red', t: fcol }, { name: 'green', t: fcol }, { name: 'blue', t: fcol });
  if (rnd(20) === 0) fprops.push({ name: 'w', t: pick(['bogus', 'int64']) });
  const els: Array<{ name: string; n: number; props: P[] }> = [];
  if (rnd(6) === 0) els.push({ name: 'camera', n: 1 + rnd(2), props: [{ name: 'a', t: 'float' }] });
  const vel = { name: 'vertex', n: nv, props: vprops }, fel = { name: 'face', n: nf, props: fprops };
  if (rnd(8) === 0) els.push(fel, vel); else els.push(vel, fel);
  let head = `ply\nformat ${fmt} 1.0\n`;
  for (const e of els) { head += `element ${e.name} ${e.n}\n`; for (const p of e.props) head += p.list ? `property list ${p.list[0]} ${p.list[1]} ${p.name}\n` : `property ${p.t} ${p.name}\n`; }
  head += 'end_header\n';
  const val = (t: string, role: string): number => {
    if (role === 'idx') { const r = rnd(25); return r === 0 ? pick([-1, nv, 1.5, 1e9]) : rnd(Math.max(nv, 1)); }
    if (role === 'cnt') { const r = rnd(30); return r === 0 ? pick([0, 1, 2, 5, 255]) : 3 + (rnd(4) === 0 ? 1 : 0); }
    if (t.includes('float') || t === 'double') return rnd(40) === 0 ? pick([NaN, Infinity, -0]) : Math.round((frac() - 0.5) * 2000) / 8;
    if (role === 'col') return rnd(256);
    return rnd(200) - (t.startsWith('u') ? 0 : 100);
  };
  const parts: number[][] = [];   // [型の番号, 値]
  const TC: Record<string, number> = { char: 1, int8: 1, uchar: 2, uint8: 2, short: 3, int16: 3, ushort: 4, uint16: 4, int: 5, int32: 5, uint: 6, uint32: 6, float: 7, float32: 7, double: 8, float64: 8 };
  for (const e of els) for (let r = 0; r < e.n; r++) for (const p of e.props) {
    if (p.list) { const c = val(p.list[0], p.name.startsWith('vertex') ? 'cnt' : 'cnt'); parts.push([TC[p.list[0]] ?? 5, c]); for (let k = 0; k < c; k++) parts.push([TC[p.list[1]] ?? 5, val(p.list[1], p.name.startsWith('vertex') ? 'idx' : 'x')]); }
    else parts.push([TC[p.t] ?? 5, val(p.t, ['red', 'green', 'blue'].includes(p.name) ? 'col' : 'x')]);
  }
  let body: Uint8Array;
  if (fmt === 'ascii') body = new TextEncoder().encode(parts.map((x) => (rnd(80) === 0 ? pick(['nan', '0x10', 'Infinity', '1e2', '-']) : String(x[1]))).join(rnd(5) === 0 ? '\t' : pick([' ', '\n', '  '])) + '\n');
  else {
    const S = [0, 1, 1, 2, 2, 4, 4, 4, 8], le = fmt.includes('little');
    const out = new Uint8Array(parts.reduce((a, x) => a + S[x[0]], 0)), dv = new DataView(out.buffer);
    let o = 0;
    for (const [t, v] of parts) {
      const set = ['', 'setInt8', 'setUint8', 'setInt16', 'setUint16', 'setInt32', 'setUint32', 'setFloat32', 'setFloat64'][t] as 'setInt16';
      (dv[set] as (o: number, v: number, le?: boolean) => void).call(dv, o, Number.isFinite(v) ? v : t >= 7 ? v : 0, le);
      o += S[t];
    }
    body = out;
  }
  const all = new Uint8Array([...new TextEncoder().encode(head), ...body]);
  return rnd(6) === 0 ? all.subarray(0, head.length + rnd(body.length + 1)) : all;
}

// ---- 3DS ----
function chunk(id: number, body: Uint8Array[]): Uint8Array {
  const n = body.reduce((a, b) => a + b.length, 0), out = new Uint8Array(6 + n), dv = new DataView(out.buffer);
  dv.setUint16(0, id, true); dv.setUint32(2, 6 + n, true);
  let o = 6; for (const b of body) { out.set(b, o); o += b.length; }
  return out;
}
const u16 = (...v: number[]) => { const a = new Uint8Array(v.length * 2), d = new DataView(a.buffer); v.forEach((x, i) => d.setUint16(i * 2, x, true)); return a; };
const u32 = (...v: number[]) => { const a = new Uint8Array(v.length * 4), d = new DataView(a.buffer); v.forEach((x, i) => d.setUint32(i * 4, x, true)); return a; };
const f32 = (...v: number[]) => { const a = new Uint8Array(v.length * 4), d = new DataView(a.buffer); v.forEach((x, i) => d.setFloat32(i * 4, x, true)); return a; };
const cs = (t: string) => new TextEncoder().encode(t + '\0');
function make3ds(): Uint8Array {
  const parts: Uint8Array[] = [chunk(0x3d3e, [u32(3)])];
  const mats = ['red', 'tex'];
  parts.push(chunk(0xafff, [chunk(0xa000, [cs('red')]), chunk(0xa020, [chunk(0x0011, [new Uint8Array([255, 0, 0])])])]));
  parts.push(chunk(0xafff, [chunk(0xa000, [cs('tex')]), chunk(0xa200, [chunk(0xa300, [cs('T.PNG')]), chunk(0xa354, [f32(2)])])]));
  for (let o = 1 + rnd(3); o > 0; o--) {
    const nv = 3 + rnd(25), nf = rnd(30);
    const verts: number[] = []; for (let i = 0; i < nv * 3; i++) verts.push(rnd(40) === 0 ? pick([NaN, 1e30]) : Math.round((frac() - 0.5) * 200) / 4);
    const faces: number[] = []; for (let i = 0; i < nf; i++) faces.push(rnd(nv + (rnd(20) === 0 ? 3 : 0)), rnd(nv), rnd(nv), rnd(8));
    const sub: Uint8Array[] = [];
    const groups = rnd(3);
    for (let g = 0; g < groups; g++) { const list = Array.from({ length: rnd(nf + 2) }, () => rnd(nf + 2)); sub.push(chunk(0x4130, [cs(pick([...mats, 'none'])), u16(list.length, ...list)])); }
    if (rnd(2)) sub.push(chunk(0x4150, [u32(...Array.from({ length: nf }, () => pick([0, 1, 2, 3, 0x80000000])))]));
    const tri: Uint8Array[] = [chunk(0x4110, [u16(nv), f32(...verts)]), chunk(0x4120, [u16(nf, ...faces), ...sub])];
    if (rnd(2)) tri.push(chunk(0x4140, [u16(nv - rnd(2)), f32(...Array.from({ length: (nv - 0) * 2 }, () => frac()))]));
    parts.push(chunk(0x4000, [cs('obj' + o), chunk(0x4100, tri)]));
  }
  const all = chunk(0x4d4d, [chunk(0x0002, [u32(3)]), chunk(0x3d3d, parts)]);
  return rnd(8) === 0 ? all.subarray(0, 20 + rnd(all.length - 20)) : all;
}

const MTL = 'newmtl red\nKd 1 0 0\nd 0.5\nnewmtl tex\nKd 0 1 0\nmap_Kd -s 2 1 1 -o 0.5 0.25 0 tex.png\n';

// ---- FBX (文字の 7.4。多角形・法線・uv・材質の層の決まりを乱数で) ----
const MAPS = ['ByPolygonVertex', 'ByVertice', 'ByVertex', 'ByPolygon', 'AllSame', 'ByControlPoint', 'ByEdge', ''];
const REFS = ['Direct', 'IndexToDirect', 'Index', ''];
function fnum(): string { return pick(['0', '1', '-1', '0.5', '-0', '1e3', '2.25', String(frac() * 20 - 10), String(rnd(9))]); }
function arrTxt(name: string, v: string[]): string { return `\t\t${name}: *${v.length} {\n\t\t\ta: ${v.join(',')}\n\t\t}\n`; }
function makeFbx(): Uint8Array {
  const nv = 1 + rnd(12);
  const V: string[] = []; for (let i = 0; i < nv * 3 + (rnd(5) === 0 ? 1 : 0); i++) V.push(fnum());
  const P: string[] = []; let np = 0;
  for (let p = 0, n = 1 + rnd(10); p < n; p++) {
    const c = rnd(8) === 0 ? 1 + rnd(2) : 3 + rnd(4);
    for (let j = 0; j < c; j++) { let vi = rnd(10) === 0 ? nv + rnd(3) : rnd(nv); if (j === c - 1 && rnd(9) !== 0) vi = -vi - 1; P.push(String(vi)); }
    np++;
  }
  if (rnd(6) === 0 && P.length) P[P.length - 1] = String(Math.abs(Number(P[P.length - 1])));
  let geo = arrTxt('Vertices', V) + arrTxt('PolygonVertexIndex', P);
  const layer = (name: string, data: string, idxName: string, w: number, cnt: number) => {
    const map = pick(MAPS), ref = pick(REFS);
    let t = `\t\t${name}: 0 {\n\t\t\tMappingInformationType: "${map}"\n\t\t\tReferenceInformationType: "${ref}"\n`;
    const a: string[] = []; for (let i = 0; i < cnt * w + (rnd(6) === 0 ? 1 : 0); i++) a.push(fnum());
    t += arrTxt(data, a).replaceAll('\t\t', '\t\t\t');
    if (rnd(4) !== 0) { const ix: string[] = []; for (let i = 0, m = rnd(P.length + 3); i < m; i++) ix.push(String(rnd(cnt + 2) - (rnd(12) === 0 ? 1 : 0))); t += arrTxt(idxName, ix).replaceAll('\t\t', '\t\t\t'); }
    return t + '\t\t}\n';
  };
  if (rnd(4) !== 0) geo += layer('LayerElementNormal', 'Normals', 'NormalsIndex', 3, 1 + rnd(P.length + 2));
  if (rnd(3) !== 0) geo += layer('LayerElementUV', 'UV', 'UVIndex', 2, 1 + rnd(P.length + 2));
  const nm = rnd(4);
  if (rnd(3) !== 0) {
    const mm: string[] = []; for (let i = 0, m = rnd(np + 2); i < m; i++) mm.push(pick(['0', '1', '2', '-0', String(rnd(4)), '5']));
    geo += `\t\tLayerElementMaterial: 0 {\n\t\t\tMappingInformationType: "${pick(['AllSame', 'ByPolygon', 'ByPolygon', ''])}"\n` + arrTxt('Materials', mm).replaceAll('\t\t', '\t\t\t') + '\t\t}\n';
  }
  let objs = `\tGeometry: 100, "Geometry::g", "Mesh" {\n${geo}\t}\n\tModel: 200, "Model::m", "Mesh" {\n\t}\n`;
  let con = '\tC: "OO",200,0\n\tC: "OO",100,200\n';
  for (let i = 0; i < nm; i++) {
    objs += `\tMaterial: ${300 + i}, "Material::m${i}", "" {\n\t\tProperties70:  {\n\t\t\tP: "DiffuseColor", "Color", "", "A",${frac()},${frac()},${frac()}\n\t\t}\n\t}\n`;
    con += `\tC: "OO",${300 + i},200\n`;
  }
  const txt = `; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXHeaderVersion: 1003\n\tFBXVersion: 7400\n}\nObjects:  {\n${objs}}\nConnections:  {\n${con}}\n`;
  return new TextEncoder().encode(txt);
}

// ---- glTF (accessor の型・間隔・normalized・疎な値・mode を乱数で) ----
const CT = [5120, 5121, 5122, 5123, 5125, 5126, 5126, 5126];
function makeGltf(): Uint8Array {
  const blen = 64 + rnd(400);
  const buf = new Uint8Array(blen), dv = new DataView(buf.buffer);
  for (let i = 0; i < blen; i++) buf[i] = rnd(256);
  for (let i = 0; i + 4 <= blen; i += 4) if (rnd(3) !== 0) dv.setFloat32(i, pick([frac() * 4 - 2, rnd(12), -0, 0.5, 1e30, NaN, -1]), true);
  const views: Record<string, number>[] = [];
  for (let i = 0, n = 1 + rnd(5); i < n; i++) {
    const off = rnd(blen / 2), len = rnd(blen - off + 8);
    const v: Record<string, number> = { buffer: 0, byteOffset: off, byteLength: Math.min(len, blen - off) };
    if (rnd(3) === 0) v.byteStride = pick([4, 8, 12, 16, 6, 3, 20]);
    views.push(v);
  }
  const accs: Record<string, unknown>[] = [];
  const acc = (type: string, idx = false) => {
    const a: Record<string, unknown> = { componentType: idx ? pick([5121, 5123, 5125, 5125, 5126]) : pick(CT), type, count: rnd(14) };
    if (rnd(8) !== 0) a.bufferView = rnd(views.length);
    if (rnd(3) === 0) a.byteOffset = rnd(9);
    if (rnd(3) === 0) a.normalized = true;
    if (rnd(4) === 0) {
      const n = rnd(5);
      a.sparse = { count: n, indices: { bufferView: rnd(views.length), componentType: pick([5121, 5123, 5125, 5126, 5120]), byteOffset: rnd(5) }, values: { bufferView: rnd(views.length), byteOffset: rnd(5) } };
    }
    accs.push(a); return accs.length - 1;
  };
  const prims: Record<string, unknown>[] = [];
  for (let p = 0, n = 1 + rnd(4); p < n; p++) {
    const at: Record<string, number> = { POSITION: acc('VEC3') };
    if (rnd(3) === 0) at.NORMAL = acc('VEC3');
    if (rnd(3) === 0) at.COLOR_0 = acc(pick(['VEC3', 'VEC4']));
    if (rnd(2) === 0) at.TEXCOORD_0 = acc('VEC2');
    if (rnd(4) === 0) at.TEXCOORD_1 = acc('VEC2');
    const pr: Record<string, unknown> = { attributes: at, mode: pick([0, 1, 2, 3, 4, 4, 5, 6]) };
    if (rnd(2) === 0) pr.indices = acc('SCALAR', true);
    if (rnd(3) !== 0) pr.material = rnd(3);
    prims.push(pr);
  }
  const tt = () => rnd(2) === 0 ? {} : { extensions: { KHR_texture_transform: { offset: [frac(), frac()], rotation: frac() * 3, scale: [frac() * 2, 1 + frac()], ...(rnd(3) === 0 ? { texCoord: 1 } : {}) } } };
  const mats = [0, 1, 2].map(() => ({ pbrMetallicRoughness: { baseColorFactor: [frac(), frac(), frac(), 1], ...(rnd(2) === 0 ? { baseColorTexture: { index: 0, ...tt() } } : {}) } }));
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, ...(rnd(2) === 0 ? { translation: [1, 2, 3] } : {}) }],
    meshes: [{ name: 'm', primitives: prims }], materials: mats, textures: [{ source: 0 }], images: [{ uri: 'data:image/png;base64,AAAA' }],
    buffers: [{ byteLength: blen, uri: 'data:application/octet-stream;base64,' + Buffer.from(buf).toString('base64') }], bufferViews: views, accessors: accs,
  };
  return new TextEncoder().encode(JSON.stringify(json));
}

describe('形式ごとの読み (0.9801) と凍結した TypeScript', () => {
  test(`OBJ: 乱数の ${N} 個`, async () => {
    seed = Number(process.env.KERNELS_SEED || 9801) >>> 0;
    for (let i = 0; i < N; i++) {
      const s = makeObj(), b = new TextEncoder().encode(s), m = rnd(2) ? MTL : null;
      await same(`OBJ ${i}`, () => readObj(b, undefined, m), () => RefObj.readObj(b, undefined, m));
    }
  });
  test(`PLY: 乱数の ${N} 個`, async () => {
    seed = (Number(process.env.KERNELS_SEED || 9801) * 31) >>> 0;
    const seen = new Map<string, number>();
    for (let i = 0; i < N; i++) {
      const b = makePly();
      const r = await same(`PLY ${i}`, () => readPly(b), () => RefPly.readPly(b));
      const k = r.startsWith('ERR') ? r.slice(0, 60) : r.includes('切れて') ? 'cut' : 'ok';
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    if (process.env.KERNELS_VERBOSE) console.log(seen);
    expect(seen.get('ok') ?? 0).toBeGreaterThan(N / 4);
  });
  test(`3DS: 乱数の ${N} 個と assimp の見本`, async () => {
    seed = (Number(process.env.KERNELS_SEED || 9801) * 37) >>> 0;
    for (let i = 0; i < N; i++) { const b = make3ds(); await same(`3DS ${i}`, () => read3ds(b), () => RefTds.read3ds(b)); }
    const dir = path.resolve(__dirname, '../fixtures/assimp-mesh');
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((x) => /\.3ds$/i.test(x))) {
      const b = new Uint8Array(fs.readFileSync(path.join(dir, f)));
      await same(f, () => read3ds(b), () => RefTds.read3ds(b));
    }
  });
  test(`FBX: 乱数の ${N} 個と assimp の見本`, async () => {
    const kinds = new Set<string>();
    for (let i = 0; i < N; i++) {
      const b = makeFbx();
      const r = await same(`FBX ${i}\n${new TextDecoder().decode(b)}`, () => readFbx(b), () => RefFbx.readFbx(b));
      kinds.add(r.startsWith('ERR') ? r.slice(0, 40) : 'ok');
    }
    expect(kinds.has('ok')).toBe(true);
    const dir = path.resolve(__dirname, '../fixtures/assimp-mesh');
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((x) => /\.fbx$/i.test(x))) {
      const b = noColor(new Uint8Array(fs.readFileSync(path.join(dir, f))));
      await same(f, () => readFbx(b), () => RefFbx.readFbx(b));
    }
  });
  test(`glTF: 乱数の ${N} 個`, async () => {
    let tris = 0, lines = 0;
    for (let i = 0; i < N; i++) {
      const b = makeGltf();
      const r = await same(`glTF ${i}\n${new TextDecoder().decode(b).slice(0, 4000)}`, () => readGltf(b), () => RefGltf.readGltf(b));
      if (/"triangles":[1-9]/.test(r)) tris++;
      if (/"lines":[1-9]|"edges"/.test(r)) lines++;
    }
    if (process.env.KERNELS_VERBOSE) console.log({ tris, lines });
    expect(tris).toBeGreaterThan(N / 10);
  });
  test('OBJ: 大きなもの (法線・画像の座標・続き行)', async () => {
    seed = 3;
    const L: string[] = [];
    for (let i = 0; i < 30000; i++) L.push(`v ${frac()} ${frac()} ${frac()}`, `vn ${frac()} ${frac()} 1`, `vt ${frac()} ${frac()}`);
    L.push('mtllib m.mtl', 'usemtl tex');
    for (let i = 0; i < 40000; i++) { const a = 1 + rnd(30000), b2 = 1 + rnd(30000), c = 1 + rnd(30000); L.push(`f ${a}/${a}/${a} ${b2}/${b2}/${b2} ${c}/${c}/${c}`); if (i === 20000) L.push('usemtl red', 'g x'); }
    const b = new TextEncoder().encode(L.join('\n'));
    await same('OBJ 大', () => readObj(b, undefined, MTL), () => RefObj.readObj(b, undefined, MTL));
  });
});
