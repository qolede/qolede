// 【追加 0.10980】FBX の読み (rust/kernels の fbx_read.rs: fbx_sniff・fbx_open・fbx_model・fbx_tex・fbx_end) が、0.10979 の TypeScript
// (tests/unit/ref/mesh-10980/fbx.ts の sniffFbx・readFbx) と同じ見分け・形・知らせ・情報・進み具合・例外を作るかを比べる。
// 乱数の場面 (2 進の 7.x (32・64 ビットの位置)・6.x・文字の FBX): 全体の設定 (軸・単位)、雛形、モデルの変換の連なり (回す順・前後の回転・
// 軸の位置・形の変換・親子の輪)、形 (圧縮した配列・壊れた圧縮・知らない符号・大きすぎる数・法線・uv・材質の層)、材質 (色・不透明度)、
// 貼る画像 (Video の生のバイト・base64・分けた base64・名前で引く・拡大と移動・端の扱い)、隠した形・形でない物・骨組み、
// 値の型のずれ (文字の番号・大きな番号・真偽・空の名前)。それぞれをバイトの書き換えや切り詰めでも壊す。KERNELS_FUZZ 個 (既定 1500) と assimp の見本
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { readFbx, sniffFbx } from '../../src/mesh/fbx';
import * as Ref from './ref/mesh-10980/fbx';
import { D, I, L, P70, S, arr, fbxAscii, fbxBinary, type FN, type FV } from './fbx-make';

const N = Number(process.env.KERNELS_FUZZ || 1500);
let seed = Number(process.env.KERNELS_SEED || 10980) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return n <= 0 ? 0 : Math.floor((seed / 4294967296) * n); };
const frac = () => rnd(1 << 30) / (1 << 30);
const pick = <T>(a: T[]): T => a[rnd(a.length)];
const hex = (a: ArrayBufferView) => crypto.createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex') + ':' + a.byteLength;
function fp(v: unknown): string {
  const walk = (x: unknown, key = ''): unknown => {
    if (key === 'ms') return 0;
    if (ArrayBuffer.isView(x)) return hex(x);
    if (typeof x === 'number') return Object.is(x, -0) ? '-0' : Number.isFinite(x) ? x : String(x);
    if (Array.isArray(x)) return x.map((y) => walk(y));
    if (x && typeof x === 'object') { const o: Record<string, unknown> = {}; for (const [k, y] of Object.entries(x)) o[k] = walk(y, k); return o; }
    return x;
  };
  return JSON.stringify(walk(v));
}
async function run(f: () => Promise<unknown>, prog: unknown[]): Promise<string> {
  try { return fp(await f()) + ' ' + JSON.stringify(prog); } catch (e) { return 'ERR ' + (e as Error).constructor.name + ': ' + (e as Error).message + ' ' + JSON.stringify(prog); }
}
// 頂点の色 (LayerElementColor) は、凍結した TypeScript の後で描くことにした (旧は読まない)。比べるときは節の名前を同じ長さの別名にして外す
const noColor = (b: Uint8Array): Uint8Array => {
  const key = new TextEncoder().encode('LayerElementColor'), out = b.slice();
  for (let i = 0; i + key.length <= out.length; i++) if (key.every((c, k) => out[i + k] === c)) out[i + key.length - 1] = 0x58;
  return out;
};
async function same(name: string, b: Uint8Array): Promise<string> {
  const pa: unknown[] = [], pb: unknown[] = [];
  const a = await run(() => readFbx(b, (s, f) => pa.push([s, f])), pa);
  const r = await run(() => Ref.readFbx(b, (s, f) => pb.push([s, f])), pb);
  if (a !== r) throw new Error(`${name} の食い違い\n新: ${a.slice(0, 4000)}\n旧: ${r.slice(0, 4000)}`);
  expect(sniffFbx(b)).toBe(Ref.sniffFbx(b));
  return a;
}

// ---- 乱数の場面 ----
const fv = () => rnd(25) === 0 ? pick([NaN, Infinity, -0, 1e30, -1e-300]) : Math.round((frac() - 0.5) * 80) / 4;
const vec = (n: string, a: number, b: number, c: number) => P70(n, D(a), D(b), D(c));
const NAMES = ['box', '', 'g', 'Ä名', 'a::b', 'x\u0000\u0001Model'];
function num(binary: boolean): FV {
  const r = rnd(12);
  if (r === 0) return S(pick(['1', 'x', '']));
  if (r === 1 && binary) return { t: 'C', v: rnd(2) === 0 };
  if (r === 2) return I(rnd(4));
  return D(fv());
}
function arrOf(t: 'd' | 'f' | 'i' | 'b' | 'l', v: number[]): FV {
  const r = rnd(30);
  const a = arr(t, v, rnd(3) === 0 ? 1 : 0) as Extract<FV, { v: number[] }>;
  if (r === 0) a.enc = 2;
  if (r === 1) { a.enc = 1; a.raw = new Uint8Array([0x78, 0x9c, rnd(256), rnd(256), rnd(256)]); }
  if (r === 2) a.count = 0x7fffffff;
  if (r === 3) a.count = v.length + 3;
  if (r === 4 && v.length) { a.enc = 1; const z = new Uint8Array(deflateSync(new Uint8Array(v.length * 8))); z[z.length - 1] ^= 0xff; a.raw = z; a.count = v.length; }
  return a;
}
interface Ctx { binary: boolean; legacy: boolean; ids: (string | bigint | number)[]; next: number }
const idv = (c: Ctx, id: string | bigint | number): FV => c.legacy ? S(String(id)) : typeof id === 'bigint' ? L(id) : typeof id === 'number' ? L(id) : S(id);
function newId(c: Ctx): string | bigint | number {
  const r = rnd(20);
  const id = r === 0 ? 'str' + c.next : r === 1 ? 2n ** 60n + BigInt(c.next) : 1000 + c.next;
  c.next++; c.ids.push(id); return id;
}
const objName = (c: Ctx, cls: string) => { const n = pick(NAMES); return c.binary && !c.legacy ? `${n}\u0000\u0001${cls}` : `${cls}::${n}`; };
function geometry(c: Ctx): FN[] {
  const nv = rnd(10) === 0 ? 0 : 3 + rnd(8);
  const V: number[] = []; for (let i = 0; i < nv * 3; i++) V.push(fv());
  const P: number[] = [];
  for (let p = 0, n = 1 + rnd(8); p < n; p++) {
    const k = rnd(8) === 0 ? 1 + rnd(2) : 3 + rnd(3);
    for (let j = 0; j < k; j++) { let vi = rnd(12) === 0 ? nv + rnd(3) : rnd(Math.max(nv, 1)); if (j === k - 1) vi = -vi - 1; P.push(vi); }
  }
  const kids: FN[] = [];
  if (rnd(15)) kids.push({ name: 'Vertices', props: [arrOf(pick(['d', 'd', 'f', 'i', 'l']), V)] });
  if (rnd(15)) kids.push({ name: 'PolygonVertexIndex', props: [arrOf(pick(['i', 'i', 'i', 'd']), P)] });
  const layer = (name: string, data: string, ix: string, w: number) => {
    const cnt = 1 + rnd(P.length + 2), a: number[] = []; for (let i = 0; i < cnt * w; i++) a.push(rnd(5) ? frac() : fv());
    const k: FN[] = [
      { name: 'MappingInformationType', props: [S(pick(['ByPolygonVertex', 'ByVertice', 'ByVertex', 'ByPolygon', 'AllSame', 'ByControlPoint', '']))] },
      { name: 'ReferenceInformationType', props: [S(pick(['Direct', 'IndexToDirect', 'Index', '']))] },
      { name: data, props: [arrOf('d', a)] },
    ];
    if (rnd(3)) { const q: number[] = []; for (let i = 0, m = rnd(P.length + 3); i < m; i++) q.push(rnd(cnt + 2) - (rnd(12) === 0 ? 2 : 0)); k.push({ name: ix, props: [arrOf('i', q)] }); }
    kids.push({ name, props: [I(0)], kids: k });
  };
  if (rnd(3)) layer('LayerElementNormal', 'Normals', 'NormalsIndex', 3);
  if (rnd(2)) layer('LayerElementUV', 'UV', 'UVIndex', 2);
  if (rnd(2)) {
    const m: number[] = []; for (let i = 0, n = rnd(10); i < n; i++) m.push(rnd(4) - (rnd(10) === 0 ? 1 : 0));
    const k: FN[] = [{ name: 'Materials', props: [arrOf('i', m)] }];
    if (rnd(4)) k.unshift({ name: 'MappingInformationType', props: [S(pick(['AllSame', 'ByPolygon', 'ByPolygon', '']))] });
    kids.push({ name: 'LayerElementMaterial', props: [I(0)], kids: k });
  }
  return kids;
}
function modelProps(c: Ctx): FN[] {
  const p: FN[] = [];
  for (const n of ['Lcl Translation', 'Lcl Rotation', 'Lcl Scaling', 'PreRotation', 'PostRotation', 'RotationPivot', 'RotationOffset', 'ScalingPivot', 'ScalingOffset', 'GeometricTranslation', 'GeometricRotation', 'GeometricScaling'])
    if (rnd(4) === 0) p.push(rnd(15) === 0 ? P70(n, D(1)) : vec(n, fv(), fv(), fv()));
  if (rnd(4) === 0) p.push(P70('RotationOrder', I(rnd(7))));
  if (rnd(8) === 0) p.push(P70('Visibility', num(c.binary)));
  return p;
}
function makeScene(): Uint8Array {
  const kind = rnd(10);
  const binary = kind < 6, legacy = kind === 5 || kind === 9;
  const version = legacy ? pick([6100, 6100, 5800]) : binary ? pick([7400, 7400, 7500, 7700, 7800]) : pick([7400, 7300]);
  const c: Ctx = { binary, legacy, ids: [], next: 0 };
  const top: FN[] = [];
  const hdrKids: FN[] = [{ name: 'FBXHeaderVersion', props: [I(1003)] }, { name: 'FBXVersion', props: [I(version)] }];
  if (rnd(20) === 0) hdrKids.push({ name: 'EncryptionType', props: [I(rnd(2))] });
  if (rnd(2)) hdrKids.push({ name: 'Creator', props: [S(pick(['FBX SDK', '', 'Blender']))] });
  if (rnd(2)) hdrKids.push({ name: 'SceneInfo', props: [S('GlobalInfo'), S('UserData')], kids: [{ name: 'Properties70', kids: [P70(pick(['LastSaved|ApplicationName', 'Original|ApplicationName']), rnd(5) ? S('Max') : I(3))] }] });
  top.push({ name: 'FBXHeaderExtension', kids: hdrKids });
  if (rnd(4)) {
    const g: FN[] = [];
    if (rnd(2)) g.push(P70('UpAxis', I(pick([0, 1, 2, 2, 3]))));
    if (rnd(3) === 0) g.push(P70('UpAxisSign', I(pick([1, -1]))));
    if (rnd(2)) g.push(P70('CoordAxis', I(pick([0, 0, 1, 2]))));
    if (rnd(3) === 0) g.push(P70('CoordAxisSign', I(pick([1, -1]))));
    if (rnd(2)) g.push(P70('UnitScaleFactor', D(pick([1, 100, 0.1, 2.54, 3, 1e-310]))));
    top.push({ name: 'GlobalSettings', kids: [{ name: rnd(8) ? 'Properties70' : 'Properties60', kids: g }] });
  }
  if (rnd(2)) {
    const tpl = (cls: string, p: FN[]) => ({ name: 'ObjectType', props: [S(cls)], kids: [{ name: 'PropertyTemplate', props: [S('Fbx' + cls)], kids: [{ name: 'Properties70', kids: p }] }] });
    top.push({ name: 'Definitions', kids: [tpl('Model', modelProps(c)), tpl('Material', rnd(2) ? [vec('DiffuseColor', frac(), frac(), frac())] : []), tpl('Texture', rnd(2) ? [P70('WrapModeU', I(1))] : [])] });
  }
  const objs: FN[] = [], cons: FN[] = [];
  const conn = (ty: string, a: FV, b: FV, prop?: string) => cons.push({ name: legacy ? 'Connect' : 'C', props: [S(ty), a, b, ...(prop !== undefined ? [S(prop)] : [])] });
  const models: (string | bigint | number)[] = [];
  for (let m = 0, nm = 1 + rnd(4); m < nm; m++) {
    const mid = legacy ? objName(c, 'Model') : newId(c);
    models.push(mid);
    const sub = pick(['Mesh', 'Mesh', 'Null', 'LimbNode', 'Camera', '']);
    const mk: FN[] = [{ name: 'Properties70', kids: modelProps(c) }];
    if (legacy && rnd(2)) mk.push(...geometry(c));
    objs.push({ name: 'Model', props: legacy ? [S(String(mid)), S(sub)] : [idv(c, mid), S(objName(c, 'Model')), S(sub)], kids: mk });
    const parent = m > 0 && rnd(2) ? models[rnd(m)] : legacy ? 'Model::Scene' : 0;
    conn('OO', idv(c, mid), typeof parent === 'number' ? L(parent) : idv(c, parent));
    if (rnd(12) === 0 && m > 0) conn('OO', idv(c, models[rnd(m)]), idv(c, mid));   // 親子の輪
    if (!legacy) for (let g = rnd(5) === 0 ? 2 : 1; g > 0; g--) {
      const gid = newId(c);
      objs.push({ name: 'Geometry', props: [idv(c, gid), S(objName(c, 'Geometry')), S(pick(['Mesh', 'Mesh', 'Mesh', 'Shape', 'Line', 'NurbsCurve', '']))], kids: geometry(c) });
      conn('OO', idv(c, gid), idv(c, mid));
    }
    for (let k = rnd(3); k > 0; k--) {
      const matId = legacy ? objName(c, 'Material') : newId(c);
      const p: FN[] = [];
      if (rnd(2)) p.push(vec(pick(['DiffuseColor', 'Diffuse']), rnd(6) ? frac() * 1.4 - 0.2 : fv(), frac(), frac()));
      if (rnd(3) === 0) p.push(P70('Opacity', D(pick([0.5, 1, 0.01, -1]))));
      if (rnd(3) === 0) p.push(P70('TransparencyFactor', D(pick([0.25, 0, 1, 0.9]))));
      const mk2: FN[] = [{ name: legacy ? 'Properties60' : 'Properties70', kids: legacy ? p.map((x) => ({ name: 'Property', props: [x.props![0], S('t'), S('A'), ...x.props!.slice(4)] })) : p }];
      if (rnd(2)) mk2.push({ name: 'ShadingModel', props: [S(pick(['phong', 'lambert']))] });
      objs.push({ name: 'Material', props: legacy ? [S(String(matId)), S('')] : [idv(c, matId), S(objName(c, 'Material')), S('')], kids: mk2 });
      conn('OO', idv(c, matId), idv(c, mid));
      if (rnd(2)) {
        const tid = legacy ? objName(c, 'Texture') : newId(c);
        const tk: FN[] = [];
        if (rnd(2)) tk.push({ name: pick(['RelativeFilename', 'FileName']), props: [S(pick(['tex.png', 'C:\\x\\Tex.PNG', '', 'a/b\nc/d.jpg']))] });
        const tp: FN[] = [];
        if (rnd(3) === 0) tp.push(P70('WrapModeU', I(rnd(2))), P70('WrapModeV', I(rnd(2))));
        if (rnd(3) === 0) tp.push(vec('Scaling', 2, fv(), 1));
        if (rnd(3) === 0) tp.push(vec('Translation', 0.5, 0.25, 0));
        tk.push({ name: 'Properties70', kids: tp });
        if (rnd(3) === 0) tk.push({ name: 'ModelUVScaling', props: [D(pick([2, NaN])), D(3)] });
        if (rnd(3) === 0) tk.push({ name: 'ModelUVTranslation', props: [D(0.5), rnd(4) ? D(0.25) : S('x')] });
        objs.push({ name: 'Texture', props: legacy ? [S(String(tid)), S('')] : [idv(c, tid), S(objName(c, 'Texture')), S('')], kids: tk });
        conn(pick(['OO', 'OP', 'OP']), idv(c, tid), idv(c, matId), pick(['DiffuseColor', 'base_color', 'Bump', 'TEX_color_map']));
        for (let v = rnd(3); v > 0; v--) {
          const vid = legacy ? objName(c, 'Video') : newId(c);
          const vk: FN[] = [];
          if (rnd(3)) vk.push({ name: pick(['RelativeFilename', 'Filename', 'FileName']), props: [S(pick(['tex.png', 'C:\\x\\tex.png', '', 'other.png']))] });
          const img = new Uint8Array(4 + rnd(30)).map(() => rnd(256));
          const b64 = Buffer.from(img).toString('base64');
          const r = rnd(6);
          if (r === 0) vk.push({ name: 'Content', props: [binary ? { t: 'R', v: img } : S(b64)] });
          else if (r === 1) vk.push({ name: 'Content', props: [S(b64.slice(0, 8)), S(b64.slice(8))] });
          else if (r === 2) { const h = Math.floor(img.length / 2); vk.push({ name: 'Content', props: [S(Buffer.from(img.subarray(0, h)).toString('base64')), S(Buffer.from(img.subarray(h)).toString('base64'))] }); }
          else if (r === 3) vk.push({ name: 'Content', props: [S(pick(['!!!!' + b64, b64 + '=', ' ' + b64 + '\n', 'QUJD']))] });
          objs.push({ name: 'Video', props: legacy ? [S(String(vid)), S('Clip')] : [idv(c, vid), S(objName(c, 'Video')), S('Clip')], kids: vk });
          if (rnd(4)) conn('OO', idv(c, vid), idv(c, tid));
        }
      }
    }
  }
  if (rnd(6) === 0) objs.push({ name: 'Deformer', props: [L(9), S('Deformer::'), S('Skin')] });
  if (rnd(10) === 0) conn('OO', L(424242), L(rnd(3) === 0 ? 1000 : 99));
  if (rnd(20) !== 0) top.push({ name: 'Objects', kids: objs });
  if (rnd(15) !== 0) top.push({ name: 'Connections', kids: cons });
  let b = binary ? fbxBinary(top, version) : new TextEncoder().encode(fbxAscii(top, rnd(10) ? `; FBX ${pick(['7.4.0', '6.1.0', '7.3.0'])} project file\n` : ''));
  const r = rnd(8);
  if (r === 0) b = b.subarray(0, 20 + rnd(b.length - 20));
  else if (r === 1) { b = b.slice(); for (let i = rnd(4) + 1; i > 0; i--) b[27 + rnd(b.length - 27)] = rnd(256); }
  return b;
}

describe('FBX の読み (0.10980) と凍結した TypeScript', () => {
  test(`乱数の ${N} 個`, async () => {
    const seen = new Map<string, number>();
    for (let i = 0; i < N; i++) {
      const b = makeScene();
      const r = await same(`FBX ${i} (seed ${seed})`, b);
      const key = r.startsWith('ERR') ? r.slice(0, 50) : /"triangles":[1-9]/.test(r) ? 'tris' : 'ok';
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    if (process.env.KERNELS_VERBOSE) console.log(seen);
    expect(seen.get('tris') ?? 0).toBeGreaterThan(N / 10);
  }, 600_000);
  test('assimp の見本とその壊したもの', async () => {
    const dir = path.resolve(__dirname, '../fixtures/assimp-mesh');
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir).filter((x) => /\.fbx$/i.test(x))) {
      const b = noColor(new Uint8Array(fs.readFileSync(path.join(dir, f))));
      await same(f, b);
      for (let m = 0; m < 20; m++) {
        const x = b.slice();
        const r = rnd(3);
        if (r === 0) await same(`${f} 切り詰め`, x.subarray(0, rnd(x.length)));
        else { for (let k = 1 + rnd(6); k > 0; k--) x[rnd(x.length)] = rnd(256); await same(`${f} 書き換え ${m}`, x); }
      }
    }
  }, 600_000);
  test('大きな圧縮した配列 (16 KB を越える。途中を壊したもの・切ったもの)', async () => {
    for (let t = 0; t < 40; t++) {
      const nv = 500 + rnd(3000), V: number[] = [], P: number[] = [];
      for (let i = 0; i < nv * 3; i++) V.push(frac() * 10);
      for (let i = 0; i + 2 < nv; i += 3) P.push(i, i + 1, -(i + 2) - 1);
      const vz = deflateSync(new Uint8Array(new Float64Array(V).buffer)), pz = deflateSync(new Uint8Array(new Int32Array(P).buffer));
      const r = rnd(4);
      if (r === 1) vz[2 + rnd(vz.length - 2)] ^= 1 << rnd(8);
      const vraw = r === 2 ? vz.subarray(0, rnd(vz.length)) : vz;
      if (r === 3) vz[vz.length - 1 - rnd(4)] ^= 0x55;   // adler-32
      const top: FN[] = [
        { name: 'FBXHeaderExtension', kids: [{ name: 'FBXVersion', props: [I(7400)] }] },
        { name: 'Objects', kids: [
          { name: 'Geometry', props: [L(1), S('g\u0000\u0001Geometry'), S('Mesh')], kids: [
            { name: 'Vertices', props: [{ t: 'd', v: V, enc: 1, raw: vraw, count: V.length - (rnd(3) === 0 ? rnd(V.length) : 0) }] },
            { name: 'PolygonVertexIndex', props: [{ t: 'i', v: P, enc: 1, raw: pz }] }] },
          { name: 'Model', props: [L(2), S('m\u0000\u0001Model'), S('Mesh')] }] },
        { name: 'Connections', kids: [{ name: 'C', props: [S('OO'), L(1), L(2)] }, { name: 'C', props: [S('OO'), L(2), L(0)] }] },
      ];
      await same(`大きな配列 ${t} (${r})`, fbxBinary(top, 7400));
    }
  }, 600_000);
  test('見分け', () => {
    for (const t of ['; FBX 7.4.0', ' \u00a0;FBX\t7', ';FBX7', 'FBXHeaderExtension : {\nFBXVersion: 7', 'FBXHeaderExtension:{', 'Kaydara FBX Binary  \0\x1a\0']) {
      const b = new Uint8Array([...t].map((ch) => ch.charCodeAt(0) & 255));
      expect(sniffFbx(b)).toBe(Ref.sniffFbx(b));
      const pad = new Uint8Array(40); pad.set(b);
      expect(sniffFbx(pad)).toBe(Ref.sniffFbx(pad));
    }
  });
});

