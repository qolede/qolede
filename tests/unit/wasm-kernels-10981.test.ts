// 【追加 0.10981】glTF の JSON・GLB の入れ物・バッファー・accessor・材質と画像・場面と節の木・GPU の並べ・meshopt・Draco の当てはめを
// rust/kernels (gltf_read.rs) に移したものが、0.10980 までの TypeScript (tests/unit/ref/mesh-10981/gltf.ts に凍結) と同じ形・情報・知らせ・
// 進み具合・例外を返すかを比べる。乱数で作った glTF (型の違う値・-0・大きすぎる数・同じ鍵・数の鍵の順・壊れた data URI・別のファイル・
// GLB の切れ・meshopt と Draco の圧縮・輪の節) を両方で読む。前の TypeScript が英語の TypeError で止まった所は、新しい方が
// MeshError (corrupt) で止まれば良いとする (直し)。回数は KERNELS_FUZZ (既定 1500)、種は KERNELS_SEED。
import { beforeAll, describe, expect, test } from 'vitest';
import { createRequire } from 'node:module';
import { MeshoptEncoder } from 'meshoptimizer';
import { readGltf, sniffGltf } from '../../src/mesh/gltf';
import * as Ref from './ref/mesh-10981/gltf';
import crypto from 'node:crypto';
import fs from 'node:fs';

/* eslint-disable @typescript-eslint/no-explicit-any */
const hex = (a: ArrayBufferView) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') + ':' + a.byteLength;
function fp(g: unknown): string {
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
const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10981) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const frac = () => rnd(1 << 30) / (1 << 30);
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const chance = (n: number) => rnd(n) === 0;

let E: any = null;
beforeAll(async () => {
  await MeshoptEncoder.ready;
  E = await createRequire(import.meta.url)('draco3dgltf').createEncoderModule({});
});

// ---- JSON を書く (-0・1e400 などの字句、同じ鍵をそのまま書ける)
class Tok { constructor(public t: string) {} }
class Dup { constructor(public e: [string, unknown][]) {} }
function ser(v: unknown): string {
  if (v instanceof Tok) return v.t;
  if (v instanceof Dup) return '{' + v.e.map(([k, x]) => JSON.stringify(k) + ':' + ser(x)).join(',') + '}';
  if (Array.isArray(v)) return '[' + v.map(ser).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ':' + ser(x)).join(',') + '}';
  return JSON.stringify(v ?? null);
}
const WEIRD = (): unknown => pick<unknown>([null, true, false, 0, 1, 2, -1, 1.5, '0', '1', 'abc', '', [], [0], [1, 2], {}, { a: 1 }, new Tok('-0'), new Tok('1e400'),
  new Tok('-1e400'), 2 ** 32, 'NONE', '5126', ['VEC3'], ' 1 ', '0x10', 'VEC3', 5126, 'BLEND', 'MASK', '\ud800', 'TRIANGLES', 1e21, [[1]], 'data:,x']);
function mutate(v: unknown, rate: number): unknown {
  if (rnd(1000) < rate) return WEIRD();
  if (Array.isArray(v)) return v.map((x) => mutate(x, rate));
  if (v && typeof v === 'object' && !(v instanceof Tok) && !(v instanceof Dup)) {
    const e = Object.entries(v).map(([k, x]) => [k, mutate(x, rate)] as [string, unknown]);
    if (rnd(1000) < rate && e.length) e.push([e[rnd(e.length)][0], WEIRD()]);   // 同じ鍵
    if (rnd(1000) < rate) e.push([pick(['1', '0', '10', '01', '-0', '4294967295', '4294967294']), WEIRD()]);   // 数の鍵
    return new Dup(e);
  }
  return v;
}
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const pct = (b: Uint8Array) => Array.from(b, (x) => '%' + x.toString(16).padStart(2, '0')).join('');

function glbOf(jsonText: string, bin: Uint8Array | null): Uint8Array {
  const pad4 = (n: number) => (4 - n % 4) % 4;
  const s = new TextEncoder().encode(jsonText);
  const chunks: [number, Uint8Array][] = [];
  if (chance(8)) chunks.push([0x4e4f534a, new TextEncoder().encode(pick(['0', 'null', '""', 'false', '{x']))]);
  chunks.push([0x4e4f534a, s]);
  if (bin) chunks.push([0x004e4942, bin]);
  if (chance(10)) chunks.push([0x12345678, new Uint8Array(5)]);
  let len = 12;
  for (const [, c] of chunks) len += 8 + c.length + pad4(c.length);
  const out = new Uint8Array(len), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, chance(40) ? 1 : 2, true); dv.setUint32(8, chance(15) ? len + 100 : len, true);
  let o = 12;
  for (const [t, c] of chunks) {
    dv.setUint32(o, chance(40) ? c.length + 7 : c.length, true); dv.setUint32(o + 4, t, true); out.set(c, o + 8);
    if (t === 0x4e4f534a) out.fill(0x20, o + 8 + c.length, o + 8 + c.length + pad4(c.length));
    o += 8 + c.length + pad4(c.length);
  }
  return chance(15) ? out.subarray(0, rnd(out.length)) : out;
}

function dracoBlob(): { buf: Uint8Array; pid: number; cid: number; nf: number } {
  const mb = new E.MeshBuilder(), mesh = new E.Mesh();
  const nf = 1 + rnd(3);
  const faces = new Uint32Array(nf * 3); for (let i = 0; i < faces.length; i++) faces[i] = rnd(5);
  mb.AddFacesToMesh(mesh, nf, faces);
  const pos = new Float32Array(15); for (let i = 0; i < 15; i++) pos[i] = frac() * 2 - 1;
  const pid = mb.AddFloatAttributeToMesh(mesh, E.POSITION, 5, 3, pos);
  const col = new Uint8Array(20); for (let i = 0; i < 20; i++) col[i] = rnd(256);
  const cid = mb.AddUInt8Attribute(mesh, E.COLOR, 5, 4, col);
  if (chance(2)) mb.SetNormalizedFlagForAttribute(mesh, cid, true);
  const enc = new E.Encoder(), arr = new E.DracoInt8Array();
  const len = enc.EncodeMeshToDracoBuffer(mesh, arr);
  const buf = new Uint8Array(len); for (let i = 0; i < len; i++) buf[i] = arr.GetValue(i) & 255;
  E.destroy(arr); E.destroy(enc); E.destroy(mesh); E.destroy(mb);
  if (chance(6) && buf.length) buf[rnd(buf.length)] ^= 1 << rnd(8);
  return { buf, pid, cid, nf };
}

const CT = [5120, 5121, 5122, 5123, 5125, 5126, 5126, 5126];
function makeGltf(): { b: Uint8Array; ext: Record<string, Uint8Array> | null } {
  const blen = 64 + rnd(600);
  const buf = new Uint8Array(blen), dv = new DataView(buf.buffer);
  for (let i = 0; i < blen; i++) buf[i] = rnd(256);
  for (let i = 0; i + 4 <= blen; i += 4) if (rnd(3) !== 0) dv.setFloat32(i, pick([frac() * 4 - 2, rnd(12), -0, 0.5, 1e30, NaN, -1, frac()]), true);
  const asGlb = chance(4);
  const buffers: any[] = [];
  const extra: Uint8Array[] = [];   // 後ろの buffer の中身
  const ext: Record<string, Uint8Array> = {};
  const bufMain: any = { byteLength: blen };
  if (asGlb && !chance(8)) { /* GLB の BIN */ }
  else {
    const r = rnd(10);
    if (r < 6) bufMain.uri = 'data:application/octet-stream;base64,' + (chance(5) ? b64(buf).replace(/(.{7})/g, pick(['$1\n', '$1 ', '$1\u3000'])) : b64(buf));
    else if (r === 6) bufMain.uri = 'data:,' + pct(buf);
    else if (r === 7) bufMain.uri = pick(['data:;base64,@@@', 'data:,%zz', 'data:x;BASE64,' + b64(buf), 'data:', 'data:,%e3%81']);
    else { const nm = pick(['a.bin', 'b%20c.bin', 'd%zz.bin', '日本.bin']); bufMain.uri = nm; if (chance(3) === false) ext[pick([nm, decodeURIComponentSafe(nm)])] = buf; }
  }
  buffers.push(bufMain);
  // ---- bufferView
  const views: any[] = [{ buffer: 0, byteLength: blen }];
  for (let i = 0, n = 1 + rnd(6); i < n; i++) {
    const off = rnd(blen / 2), len = rnd(blen - off + 8);
    const v: any = { buffer: chance(15) ? rnd(3) : 0, byteOffset: off, byteLength: Math.min(len, blen - off) };
    if (chance(3)) v.byteStride = pick([4, 8, 12, 16, 6, 3, 20]);
    views.push(v);
  }
  const used: unknown[] = [], required: unknown[] = [];
  // meshopt で縮めた bufferView
  if (chance(5)) {
    const count = 1 + rnd(20), stride = pick([4, 8, 12, 16]);
    const src = new Uint8Array(count * stride); for (let i = 0; i < src.length; i++) src[i] = rnd(256);
    for (let i = 0; i + 4 <= src.length; i += 4) new DataView(src.buffer).setFloat32(i, frac() * 2, true);
    const mode = pick(['ATTRIBUTES', 'ATTRIBUTES', 'TRIANGLES', 'INDICES']);
    let enc: Uint8Array;
    if (mode === 'ATTRIBUTES') enc = MeshoptEncoder.encodeGltfBuffer(src, count, stride, 'ATTRIBUTES');
    else { const c3 = count - count % 3 || 3; const ix = new Uint8Array(c3 * 4); const d = new DataView(ix.buffer); for (let i = 0; i < c3; i++) d.setUint32(i * 4, i % 7, true); enc = MeshoptEncoder.encodeGltfBuffer(ix, c3, 4, mode); }
    if (chance(6) && enc.length) enc[rnd(enc.length)] ^= 0xff;
    extra.push(enc);
    buffers.push({ byteLength: enc.length, uri: 'data:application/octet-stream;base64,' + b64(enc) });
    buffers.push({ byteLength: count * stride, extensions: { [pick(['EXT_meshopt_compression', 'KHR_meshopt_compression'])]: { fallback: true } } });
    const name = pick(['EXT_meshopt_compression', 'KHR_meshopt_compression']);
    views.push({ buffer: buffers.length - 1, byteLength: count * stride, ...(chance(2) ? { byteStride: stride } : {}),
      extensions: { [name]: { buffer: buffers.length - 2, byteOffset: 0, byteLength: enc.length, byteStride: chance(10) ? 300 : stride, count: mode === 'ATTRIBUTES' ? count : (count - count % 3 || 3), mode: chance(15) ? 'X' : mode, ...(chance(3) ? { filter: pick(['NONE', 'OCTAHEDRAL', 'toString', 'X']) } : {}) } } });
    if (!chance(4)) (chance(2) ? used : required).push(name);
  }
  // Draco
  let draco: { buf: Uint8Array; pid: number; cid: number; nf: number } | null = null;
  if (E && chance(6)) {
    draco = dracoBlob();
    buffers.push({ byteLength: draco.buf.length, uri: 'data:application/octet-stream;base64,' + b64(draco.buf) });
    views.push({ buffer: buffers.length - 1, byteLength: draco.buf.length });
    used.push('KHR_draco_mesh_compression');
    if (chance(2)) required.push('KHR_draco_mesh_compression');
  }
  // ---- accessor
  const accs: any[] = [];
  const NC: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const acc = (type: string, idx = false) => {
    if (chance(2)) {   // 読める accessor
      const ct = idx ? pick([5121, 5123, 5125]) : pick([5126, 5126, 5126, 5121, 5123]);
      const es = (ct === 5126 || ct === 5125 ? 4 : ct === 5123 ? 2 : 1) * NC[type];
      const a: any = { componentType: ct, type, count: Math.min(idx ? 3 * (1 + rnd(8)) : 3 + rnd(30), Math.floor(blen / es)), bufferView: 0 };
      if (idx) a.count = Math.min(a.count, 18);
      if (!idx && ct !== 5126) a.normalized = true;
      accs.push(a); return accs.length - 1;
    }
    const a: any = { componentType: idx ? pick([5121, 5123, 5125, 5125, 5126]) : pick(CT), type, count: rnd(14) };
    if (!chance(8)) a.bufferView = rnd(views.length);
    if (chance(3)) a.byteOffset = rnd(9);
    if (chance(3)) a.normalized = true;
    if (chance(4)) a.sparse = { count: rnd(5), indices: { bufferView: rnd(views.length), componentType: pick([5121, 5123, 5125, 5126, 5120]), byteOffset: rnd(5) }, values: { bufferView: rnd(views.length), byteOffset: rnd(5) } };
    accs.push(a); return accs.length - 1;
  };
  // ---- 形
  const meshes: any[] = [];
  for (let m = 0, nm = rnd(4); m < nm; m++) {
    const prims: any[] = [];
    for (let p = 0, n = rnd(4); p < n; p++) {
      const at: any = {};
      if (!chance(10)) at.POSITION = acc(pick(['VEC3', 'VEC3', 'VEC3', 'VEC2']));
      if (chance(3)) at.NORMAL = acc('VEC3');
      if (chance(3)) at.COLOR_0 = acc(pick(['VEC3', 'VEC4']));
      if (chance(2)) at.TEXCOORD_0 = acc('VEC2');
      if (chance(4)) at.TEXCOORD_1 = acc('VEC2');
      const pr: any = { attributes: at };
      if (!chance(3)) pr.mode = pick([0, 1, 2, 3, 4, 4, 5, 6, 7]);
      if (chance(2)) pr.indices = acc('SCALAR', true);
      if (!chance(3)) pr.material = rnd(4);
      if (chance(12)) pr.targets = [{}];
      if (draco && chance(2)) {
        const ids: any = { POSITION: draco.pid, COLOR_0: draco.cid };
        if (chance(4)) ids.NORMAL = 9;
        at.POSITION ??= acc('VEC3');
        at.COLOR_0 = chance(4) ? acc('VEC3') : acc('VEC4');
        pr.extensions = { KHR_draco_mesh_compression: { bufferView: chance(10) ? 99 : views.length - 1, attributes: ids } };
      }
      prims.push(pr);
    }
    const me: any = { primitives: prims };
    if (!chance(3)) me.name = pick(['m', 'mesh', '箱', 'm']);
    meshes.push(me);
  }
  // ---- 材質と画像
  const images: any[] = [];
  for (let i = 0, n = rnd(3); i < n; i++) {
    const r = rnd(8);
    const im: any = {};
    if (r < 3) im.uri = pick(['data:image/png;base64,AAAA', 'data:image/jpeg;BASE64,QUJD', 'data:,%41%42', 'data:image/png;base64,@@', 'data:;x,%zz', 'data:image/png,abc']);
    else if (r < 5) { im.bufferView = rnd(views.length); if (chance(2)) im.mimeType = pick(['image/png', 5]); }
    else if (r < 7) im.uri = pick(['tex.png', 'a%20b.jpg', 'c%zz.png']);
    if (chance(3)) im.name = pick(['画像', 'img', 3]);
    if (chance(3)) im.mimeType ??= 'image/png';
    images.push(im);
  }
  const textures: any[] = [];
  for (let i = 0, n = rnd(3); i < n; i++) {
    const t: any = {};
    const r = rnd(6);
    if (r < 3) t.source = rnd(images.length + 1);
    else if (r === 3) t.extensions = { KHR_texture_basisu: { source: rnd(2) } };
    else if (r === 4) t.extensions = { EXT_texture_webp: { source: rnd(2) } };
    if (chance(2)) t.sampler = rnd(2);
    textures.push(t);
  }
  const samplers = [{ wrapS: 33071, wrapT: 10497 }, {}];
  const tt = () => chance(2) ? {} : { extensions: { KHR_texture_transform: { offset: [frac(), frac()], rotation: frac() * 3, scale: [frac() * 2, 1 + frac()], ...(chance(3) ? { texCoord: 1 } : {}) } } };
  const materials: any[] = [];
  for (let i = 0, n = rnd(4); i < n; i++) {
    const m: any = {};
    if (chance(2)) m.name = pick(['赤', 'mat', '']);
    if (!chance(5)) m.pbrMetallicRoughness = { baseColorFactor: [frac(), frac(), frac(), frac()], ...(chance(2) ? { baseColorTexture: { index: rnd(textures.length + 1), ...tt(), ...(chance(5) ? { texCoord: 1 } : {}) } } : {}),
      ...(chance(3) ? { roughnessFactor: frac() } : {}), ...(chance(3) ? { metallicFactor: frac() } : {}) };
    if (chance(3)) m.alphaMode = pick(['BLEND', 'MASK', 'OPAQUE']);
    if (chance(5)) m.extensions = { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [frac(), 1, 1, frac()], ...(chance(2) ? { diffuseTexture: { index: rnd(textures.length + 1) } } : {}) } };
    if (chance(5)) m.extensions = { ...(m.extensions ?? {}), KHR_materials_transmission: { transmissionFactor: frac() } };
    materials.push(m);
  }
  // ---- 節と場面
  const nodes: any[] = [];
  for (let i = 0, n = rnd(7); i < n; i++) {
    const nd: any = {};
    if (chance(2)) nd.name = pick(['root', 'n', '節']);
    if (meshes.length && !chance(4)) nd.mesh = rnd(meshes.length + 1);
    const r = rnd(5);
    if (r === 0) nd.matrix = Array.from({ length: chance(6) ? 15 : 16 }, () => pick([0, 1, frac() * 2]));
    else if (r === 1) { nd.translation = [frac(), frac(), frac()]; nd.rotation = [0, frac(), 0, 1]; nd.scale = [1, 2, 1]; }
    if (chance(3)) nd.children = Array.from({ length: 1 + rnd(2) }, () => rnd(n + 1));
    if (chance(8) && meshes.length) nd.extensions = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: acc('VEC3'), ...(chance(2) ? { ROTATION: acc('VEC4') } : {}), ...(chance(3) ? { SCALE: acc('VEC3') } : {}) } } };
    nodes.push(nd);
  }
  if (chance(5)) required.push(pick(['KHR_materials_unlit', 'EXT_foo', 'KHR_foo_draco', 'MESHOPT_x', 3]));
  if (chance(8)) used.push('KHR_texture_transform');
  const json: any = { asset: { version: chance(30) ? pick(['1.0', 2, '', [2]]) : '2.0', ...(chance(3) ? { generator: pick(['gen', 5, ['a']]) } : {}), ...(chance(5) ? { copyright: pick(['(c)', 7]) } : {}) } };
  if (used.length) json.extensionsUsed = used;
  if (required.length) json.extensionsRequired = required;
  const sr = rnd(5);
  if (sr === 0) { json.scenes = [{ nodes: nodes.length ? [0] : [] }]; json.scene = 0; }
  else if (sr === 1) { json.scenes = [{ nodes: [rnd(nodes.length + 1)] }, { nodes: [0] }]; json.scene = rnd(3); }
  else if (sr === 2) json.scenes = [{}];
  if (nodes.length || !chance(3)) json.nodes = nodes;
  json.meshes = meshes;
  if (materials.length) json.materials = materials;
  if (textures.length) { json.textures = textures; json.samplers = samplers; }
  if (images.length) json.images = images;
  json.buffers = buffers;
  json.bufferViews = views;
  json.accessors = accs;
  if (chance(10)) json.skins = [{}];
  const rate = chance(2) ? 0 : pick([2, 5, 10, 25]);
  let text = ser(rate ? mutate(json, rate) : json);
  if (chance(40)) { const k = rnd(text.length); text = text.slice(0, k) + pick(['', '}', ',', '"', '\u0001']) + text.slice(k + 1); }
  let b = new TextEncoder().encode(text);
  if (chance(20)) b = new Uint8Array([0xef, 0xbb, 0xbf, ...b]);
  if (asGlb) b = glbOf(text, buf) as Uint8Array<ArrayBuffer>;
  return { b, ext: Object.keys(ext).length ? ext : null };
}
function decodeURIComponentSafe(s: string) { try { return decodeURIComponent(s); } catch { return s; } }

const corruptMsg = 'MeshError: glTF の JSON の作りが読めません (思っていたのと違う種類の値があります)';
async function run(f: (p: (s: string, v: number) => void) => Promise<unknown>) {
  const prog: string[] = [];
  try { const r = fp(await f((s, v) => prog.push(s + ':' + v))); return r + '\nprogress ' + prog.join(' '); }
  catch (e) { return 'ERR ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
}

describe('glTF の読み (0.10981) と凍結した TypeScript', () => {
  test(`乱数の ${N} 個`, async () => {
    const seen = new Map<string, number>();
    for (let i = 0; i < N; i++) {
      const { b, ext } = makeGltf();
      const a = await run((p) => readGltf(b, p, ext)), r = await run((p) => Ref.readGltf(b, p, ext));
      let kind = a.startsWith('ERR') ? a.slice(0, 50) : /"triangles":[1-9]/.test(a) ? 'tris' : 'ok';
      if (a !== r) {
        if (r.startsWith('ERR TypeError') && a === 'ERR ' + corruptMsg) kind = 'TypeError → corrupt';
        else throw new Error(`glTF ${i} の食い違い\n新: ${a.slice(0, 4000)}\n旧: ${r.slice(0, 4000)}\n${new TextDecoder().decode(b).slice(0, 6000)}`);
      }
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      for (const [k, re] of [['draco', /KHR_draco_mesh_compression/], ['draco-fail', /Draco の形を戻せません/], ['meshopt', /meshopt_compression/], ['meshopt-warn', /meshopt/], ['img', /"bytes"/], ['inst', /gpuInstances/]] as const) {
        if (re.test(k === 'draco' || k === 'meshopt' ? new TextDecoder().decode(b) : a)) seen.set(k, (seen.get(k) ?? 0) + 1);
      }
      if (/KHR_draco_mesh_compression/.test(new TextDecoder().decode(b)) && /"triangles":[1-9]/.test(a) && !/Draco の形を戻せません|Draco で圧縮されていて/.test(a)) seen.set('draco-drawn', (seen.get('draco-drawn') ?? 0) + 1);
    }
    if (process.env.KERNELS_VERBOSE) fs.writeFileSync(process.env.KERNELS_VERBOSE, JSON.stringify([...seen].sort((a, b) => b[1] - a[1]), null, 1));
    expect(seen.get('tris') ?? 0).toBeGreaterThan(N / 10);
  }, 600_000);
  test('見分け (sniffGltf)', () => {
    const cases = ['{"asset":{"version":"2.0"}}', ' \n{"asset" :{"version" : "2"}}', '\ufeff{"asset":1,"version":"20"}', '{"asset"\u00a0:1,"version":\u00a0"2"}', '{"asset"\u0085:1,"version":"2"}',
      '{"version":"2"}', '[{"asset":1,"version":"2"}]', 'glTF', 'glTF\u0002\u0000\u0000\u0000\u0010\u0000\u0000\u0000', '{"asset":{"version":"1.0"}}', '', '{', ' '.repeat(100) + '{"asset":{},"version":"2'];
    for (const c of cases) {
      const b = Uint8Array.from(Buffer.from(c, 'latin1'));
      expect([c, sniffGltf(b)]).toEqual([c, Ref.sniffGltf(b)]);
    }
    for (let i = 0; i < 300; i++) {
      const s = '{' + Array.from({ length: rnd(8) }, () => pick(['"asset"', '"version"', ':', ' ', '\t', '"2', '"1', '\u00a0', '\u0085', '\u000b', 'x'])).join('');
      const b = Uint8Array.from(Buffer.from(s, 'latin1'));
      expect([s, sniffGltf(b)]).toEqual([s, Ref.sniffGltf(b)]);
    }
  });
});
