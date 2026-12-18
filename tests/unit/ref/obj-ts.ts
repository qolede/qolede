// 【追加 0.8871】凍結: OBJ の行の読みを rust/kernels (obj.rs) に移す前の src/mesh/obj.ts (0.8521 のまま)。
// 試験 wasm-kernels-8871 が今の readObj と結果を比べる。直さない (import の位置だけ変えた)。
// =================================================================================================
// 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/obj.ts を写した。
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。コメントを日本語に (0.6171)。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// Wavefront OBJ の読み取り。ほかのコードを見ずに、公開されている OBJ の形式の説明
// (Wavefront の「Advanced Visualizer」の説明書の付録 B1「Object Files (.obj)」) と見本の調べから書いた。
// .obj 1 つだけでは .mtl を持って来られないので、材質は `usemtl` の名前の灰色の組にする (【変更 0.1168】で .mtl があれば読む)。
// OBJ は単位が無く、たいていの書き出しは Y が上: Y が上を Z が上に直し、単位は推し量る。

import { GeomBuilder, GrowF64, MeshError, Y_UP_TO_Z_UP, decodeText, guessUnits, DEFAULT_GREY, type MeshResult, type Progress } from './mesh-common-ts';
import type { MeshTexture } from '../../../src/mesh/types';

// 中身が OBJ の文字か (2 進の字が無く、頂点と面などの行がある)
export function sniffObj(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 65536);
  for (let i = 0; i < Math.min(n, 4096); i++) { const c = bytes[i]; if (c === 0 || (c < 9) || (c > 13 && c < 32 && c !== 27)) return false; }
  const s = new TextDecoder('latin1').decode(bytes.subarray(0, n));
  // 頂点の行と (面・線・点の) 行があり、コメントでない行がどれも OBJ の言葉で始まること
  let v = 0, f = 0, other = 0;
  for (const raw of s.split(/\r?\n/).slice(0, 400)) {
    const l = raw.trim();
    if (!l || l[0] === '#') continue;
    const k = l.split(/\s+/, 1)[0];
    if (k === 'v') v++;
    else if (k === 'f' || k === 'l' || k === 'p') f++;
    else if (!/^(vn|vt|vp|g|o|s|usemtl|mtllib|usemap|maplib|cstype|deg|curv|curv2|surf|parm|trim|hole|scrv|sp|end|con|mg|bevel|c_interp|d_interp|lod|shadow_obj|trace_obj|ctech|stech|bmat|step|call|csh)$/.test(k)) other++;
  }
  return v >= 3 && other <= 2 && (f > 0 || v > 50);
}

interface Chunk {
  bucket: number;
  pos: number[]; nrm: number[]; idx: number[]; map: Map<number, number>;
  flatPos: GrowF64; // faces without normals, already triangulated, flat 【変更 0.5421】数の配列 (number[]) でなく倍精度の伸びる配列
  uvXf: number[] | null;                       // 【追加 0.2062】貼る画像のある材質: テクスチャーの座標の変換 (無ければ null で座標を持たない)
  uv: number[]; flatUv: number[]; smap: Map<string, number>;
}

/** 【追加 0.2062】材質の貼る画像 (map_Kd)。uvXf は OBJ の向き (v が下から) の座標に掛ける [su, ou, sv, ov] (-s・-o) */
interface MtlTex { tex: MeshTexture; uvXf: number[] }
interface MtlMat { color: [number, number, number]; opacity?: number; map?: MtlTex }

// 【追加 0.2062】map_Kd などの選択肢と、それに続く数の個数 (Wavefront の MTL の決まり。-o・-s・-t は 1〜3 個)。残りがファイルの名前 (空白を含んでもよい)
const MTL_OPT: Record<string, [number, number]> = {
  '-blendu': [1, 1], '-blendv': [1, 1], '-bm': [1, 1], '-boost': [1, 1], '-cc': [1, 1], '-clamp': [1, 1], '-imfchan': [1, 1],
  '-mm': [2, 2], '-o': [1, 3], '-s': [1, 3], '-t': [1, 3], '-texres': [1, 1],
};
/** 【追加 0.2062】map_Kd の行の残りを、選択肢 (-s・-o・-clamp) とファイルの名前に分ける (three.js の MTLLoader の getTextureParams を決まりどおりに広げた) */
export function parseMapArgs(rest: string): { name: string; s: number[]; o: number[]; clamp: boolean } {
  const tk = rest.trim().split(/\s+/);
  const r = { name: '', s: [1, 1], o: [0, 0], clamp: false };
  let i = 0;
  while (i < tk.length && Object.hasOwn(MTL_OPT, tk[i].toLowerCase())) {
    const opt = tk[i].toLowerCase(), [lo, hi] = MTL_OPT[opt];
    const args: string[] = [];
    i++;
    while (args.length < hi && i < tk.length - 1 && (args.length < lo || /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(tk[i]))) args.push(tk[i++]);
    const nums = args.map(Number);
    if (opt === '-s') r.s = [Number.isFinite(nums[0]) ? nums[0] : 1, Number.isFinite(nums[1]) ? nums[1] : 1];
    else if (opt === '-o') r.o = [Number.isFinite(nums[0]) ? nums[0] : 0, Number.isFinite(nums[1]) ? nums[1] : 0];
    else if (opt === '-clamp') r.clamp = /^on$/i.test(args[0] || '');
  }
  r.name = tk.slice(i).join(' ');
  return r;
}

/** 【追加 0.1168】材質のファイル (.mtl) の newmtl ごとの色 (Kd) と不透明度 (d、無ければ 1 - Tr)。色は 0〜1。【追加 0.2062】貼る画像 (map_Kd) */
function parseMtl(text: string): Map<string, MtlMat> {
  const out = new Map<string, MtlMat>();
  const texByName = new Map<string, MeshTexture>();
  let cur: MtlMat | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim().split(/\s+/);
    const k = t[0];
    if (k === 'newmtl') { cur = { color: [...DEFAULT_GREY] as [number, number, number] }; out.set(t.slice(1).join(' '), cur); }
    else if (!cur) continue;
    else if (k.toLowerCase() === 'map_kd' && !cur.map) {
      const a = parseMapArgs(raw.trim().slice(k.length));
      if (!a.name) continue;
      const key = a.name + (a.clamp ? '\u0000c' : '');
      let tex = texByName.get(key);
      if (!tex) { tex = { name: a.name, ...(a.clamp ? { wrap: [33071, 33071] as [number, number] } : {}) }; texByName.set(key, tex); }
      cur.map = { tex, uvXf: [a.s[0], a.o[0], a.s[1], a.o[1]] };
    }
    else if (k === 'Kd' && t.length >= 4) { const c = [+t[1], +t[2], +t[3]]; if (c.every(v => Number.isFinite(v))) cur.color = c.map(v => Math.min(1, Math.max(0, v))) as [number, number, number]; }
    else if (k === 'd' && Number.isFinite(+t[1])) cur.opacity = Math.min(1, Math.max(0, +t[1]));
    else if (k === 'Tr' && Number.isFinite(+t[1]) && cur.opacity === undefined) cur.opacity = Math.min(1, Math.max(0, 1 - +t[1]));
  }
  return out;
}

/** 【変更 0.1168】mtl: 同じフォルダの材質のファイル (.mtl) の中身 (Qolede が mtllib の名前で探して渡す) */
export async function readObj(bytes: Uint8Array, onProgress?: Progress, mtlText?: string | null): Promise<MeshResult> {
  const mats = mtlText ? parseMtl(mtlText) : null;
  const t0 = Date.now();
  if (!sniffObj(bytes)) throw new MeshError('not-format', 'Wavefront OBJ (文字) のファイルではありません');
  const gb = new GeomBuilder();
  const text = decodeText(bytes);
  const V: number[] = [];     // 位置
  const C: number[] = [];     // 頂点の色 (xyz の後の r g b)。あるときは V と並ぶ
  let hasColors = false, colorVaries = false;
  const N: number[] = [];
  let vtCount = 0;
  const VT: number[] = [];   // 【追加 0.2062】テクスチャーの座標 (u・v、OBJ の向き = v が下から)
  let objName: string | null = null, grpName: string | null = null;
  let mtl = '(default)';
  const mtllibs: string[] = [];
  const materialsSeen = new Set<string>();
  let el = -1;
  let chunks = new Map<string, Chunk>();
  const elByKey = new Map<string, number>();
  let faces = 0, ngons = 0, badRefs = 0, lineSegs = 0, curves = 0;
  const lines: number[] = [];

  const ensureElement = () => {
    if (el > 0) return;
    const key = `${objName ?? ''}\u0000${grpName ?? ''}`;
    const ex = elByKey.get(key);
    if (ex) { el = ex; return; }
    const name = grpName ?? objName ?? 'OBJ mesh';
    el = gb.element({ name, className: grpName ? 'ObjGroup' : objName ? 'ObjObject' : 'ObjMesh', categoryName: objName ?? 'OBJ', typeName: objName && grpName && objName !== grpName ? objName : null });
    elByKey.set(key, el);
  };
  const flush = () => {
    for (const c of chunks.values()) {
      if (c.idx.length) gb.addMesh(el, c.bucket, c.pos, c.nrm, c.idx, Y_UP_TO_Z_UP, c.uvXf ? c.uv : null);
      if (c.flatPos.n) gb.addMesh(el, c.bucket, c.flatPos.view(), null, null, Y_UP_TO_Z_UP, c.uvXf ? c.flatUv : null);
    }
    chunks = new Map();
  };
  const chunkFor = (colKey: string, col: [number, number, number] | null): Chunk => {
    const key = mtl + '\u0000' + colKey;
    let c = chunks.get(key);
    if (!c) {
      const mm = mats ? mats.get(mtl) : undefined;   // 【追加 0.1168】材質のファイルの色
      const bucket = gb.bucket(key, { name: col ? `${mtl} ${colKey}` : mtl, color: col ?? (mm ? mm.color : DEFAULT_GREY), ...(mm && mm.opacity !== undefined && mm.opacity < 1 ? { opacity: mm.opacity } : {}), ...(mm?.map ? { texture: mm.map.tex, textureName: mm.map.tex.name } : {}), schema: 'OBJ usemtl' });
      c = { bucket, pos: [], nrm: [], idx: [], map: new Map(), flatPos: new GrowF64(), uvXf: mm?.map ? mm.map.uvXf : null, uv: [], flatUv: [], smap: new Map() };
      chunks.set(key, c);
    }
    return c;
  };

  const len = text.length;
  let p = 0;
  let lineNo = 0;
  const cv: number[] = [], cn: number[] = [], ct: number[] = [];
  while (p < len) {
    let e = text.indexOf('\n', p);
    if (e < 0) e = len;
    let line = text.slice(p, e);
    p = e + 1;
    lineNo++;
    // 行末の \ で次の行へ続ける
    while (line.endsWith('\\') && p < len) { let e2 = text.indexOf('\n', p); if (e2 < 0) e2 = len; line = line.slice(0, -1) + ' ' + text.slice(p, e2); p = e2 + 1; }
    const c0 = line.charCodeAt(0);
    if (c0 === 35 /* # */ || line.length < 2) continue;
    if (c0 === 118 /* v */) {
      const c1 = line.charCodeAt(1);
      if (c1 === 32 || c1 === 9) {
        const t = line.trim().split(/\s+/);
        V.push(+t[1] || 0, +t[2] || 0, +t[3] || 0);
        if (t.length >= 7) {
          const r = +t[4], g = +t[5], b = +t[6];
          if (!hasColors && V.length > 3) { for (let i = 0; i < V.length / 3 - 1; i++) C.push(1, 1, 1); }
          hasColors = true;
          C.push(r, g, b);
          if (!colorVaries && C.length > 3 && (r !== C[0] || g !== C[1] || b !== C[2])) colorVaries = true;
        } else if (hasColors) C.push(1, 1, 1);
      } else if (c1 === 110 /* n */) { const t = line.trim().split(/\s+/); N.push(+t[1] || 0, +t[2] || 0, +t[3] || 0); }
      else if (c1 === 116 /* t */) { vtCount++; const t = line.trim().split(/\s+/); const u0 = +t[1], v0 = +t[2]; VT.push(Number.isFinite(u0) ? u0 : 0, Number.isFinite(v0) ? v0 : 0); }
      continue;
    }
    if (c0 === 102 /* f */ && (line.charCodeAt(1) === 32 || line.charCodeAt(1) === 9)) {
      ensureElement();
      const t = line.trim().split(/\s+/);
      cv.length = 0; cn.length = 0; ct.length = 0;
      const nV = V.length / 3, nN = N.length / 3, nT = VT.length / 2;
      let ok = true;
      for (let i = 1; i < t.length; i++) {
        const tok = t[i];
        const s1 = tok.indexOf('/');
        let vi = parseInt(s1 < 0 ? tok : tok.slice(0, s1), 10);
        let ni = -1;
        let ti = -1;   // 【追加 0.2062】テクスチャーの座標の番号 (v/vt/vn・v/vt の vt。負は後ろから)
        if (s1 >= 0) {
          const s2 = tok.indexOf('/', s1 + 1);
          if (s2 >= 0 && s2 + 1 < tok.length) { ni = parseInt(tok.slice(s2 + 1), 10); ni = ni < 0 ? nN + ni : ni - 1; }
          const tt = tok.slice(s1 + 1, s2 >= 0 ? s2 : undefined);
          if (tt) { ti = parseInt(tt, 10); ti = !Number.isFinite(ti) ? -1 : ti < 0 ? nT + ti : ti - 1; if (ti >= nT || ti < 0) ti = -1; }
        }
        if (!Number.isFinite(vi)) { ok = false; break; }
        vi = vi < 0 ? nV + vi : vi - 1;
        if (vi < 0 || vi >= nV) { ok = false; break; }
        if (ni >= nN || ni < -1) ni = -1;
        cv.push(vi); cn.push(ni); ct.push(ti);
      }
      if (!ok || cv.length < 3) { badRefs++; continue; }
      faces++;
      if (cv.length > 4) ngons++;
      let colKey = '', col: [number, number, number] | null = null;
      if (hasColors && colorVaries) {
        let r = 0, g = 0, b = 0;
        for (const vi of cv) { r += C[vi * 3]; g += C[vi * 3 + 1]; b += C[vi * 3 + 2]; }
        const q = (x: number) => Math.round(Math.min(1, Math.max(0, x / cv.length)) * 15) / 15;
        col = [q(r), q(g), q(b)];
        colKey = `rgb(${col.map((x) => Math.round(x * 255)).join(',')})`;
      }
      const ch = chunkFor(colKey, col);
      const allN = cn.every((x) => x >= 0);
      // 【追加 0.2062】貼る画像のある材質は、テクスチャーの座標も頂点に持たせる (-s・-o を掛け、v を上からの向きに返す)
      const X = ch.uvXf;
      const uvAt = (k: number, out: number[]) => {
        const ti = ct[k];
        if (ti < 0) { out.push(0, 0); return; }
        out.push(X![0] * VT[ti * 2] + X![1], 1 - (X![2] * VT[ti * 2 + 1] + X![3]));
      };
      if (X) {
        if (allN) {
          const ids: number[] = [];
          for (let i = 0; i < cv.length; i++) {
            const key = cv[i] + '/' + ct[i] + '/' + cn[i];
            let id = ch.smap.get(key);
            if (id === undefined) {
              id = ch.pos.length / 3; ch.smap.set(key, id);
              ch.pos.push(V[cv[i] * 3], V[cv[i] * 3 + 1], V[cv[i] * 3 + 2]);
              ch.nrm.push(N[cn[i] * 3], N[cn[i] * 3 + 1], N[cn[i] * 3 + 2]);
              uvAt(i, ch.uv);
            }
            ids.push(id);
          }
          for (let i = 1; i + 1 < ids.length; i++) ch.idx.push(ids[0], ids[i], ids[i + 1]);
        } else {
          for (let i = 1; i + 1 < cv.length; i++) for (const k of [0, i, i + 1]) { const vi = cv[k]; ch.flatPos.push3(V[vi * 3], V[vi * 3 + 1], V[vi * 3 + 2]); uvAt(k, ch.flatUv); }
        }
      } else if (allN) {
        const ids: number[] = [];
        for (let i = 0; i < cv.length; i++) {
          const key = cn[i] * 67108864 + cv[i];
          let id = ch.map.get(key);
          if (id === undefined) {
            id = ch.pos.length / 3; ch.map.set(key, id);
            ch.pos.push(V[cv[i] * 3], V[cv[i] * 3 + 1], V[cv[i] * 3 + 2]);
            ch.nrm.push(N[cn[i] * 3], N[cn[i] * 3 + 1], N[cn[i] * 3 + 2]);
          }
          ids.push(id);
        }
        for (let i = 1; i + 1 < ids.length; i++) ch.idx.push(ids[0], ids[i], ids[i + 1]);
      } else {
        // 【変更 0.5421】三角形ごとに番号の並びを作らない
        const fp = ch.flatPos, v0 = cv[0] * 3;
        for (let i = 1; i + 1 < cv.length; i++) { const v1 = cv[i] * 3, v2 = cv[i + 1] * 3; fp.push3(V[v0], V[v0 + 1], V[v0 + 2]); fp.push3(V[v1], V[v1 + 1], V[v1 + 2]); fp.push3(V[v2], V[v2 + 1], V[v2 + 2]); }
      }
      if ((faces & 0xffff) === 0 && onProgress) onProgress('faces', p / len);
      continue;
    }
    const t = line.trim().split(/\s+/);
    const k = t[0];
    if (k === 'o') { flush(); objName = t.slice(1).join(' ') || null; grpName = null; el = -1; }
    else if (k === 'g') { flush(); grpName = t.slice(1).join(' ') || null; el = -1; }
    else if (k === 'usemtl') { mtl = t.slice(1).join(' ') || '(default)'; materialsSeen.add(mtl); }
    else if (k === 'mtllib') mtllibs.push(t.slice(1).join(' '));
    else if (k === 'l') {
      const nV = V.length / 3;
      const ids = t.slice(1).map((x) => { const v = parseInt(x, 10); return v < 0 ? nV + v : v - 1; }).filter((v) => v >= 0 && v < nV);
      for (let i = 0; i + 1 < ids.length; i++) { lines.push(V[ids[i] * 3], V[ids[i] * 3 + 1], V[ids[i] * 3 + 2], V[ids[i + 1] * 3], V[ids[i + 1] * 3 + 1], V[ids[i + 1] * 3 + 2]); lineSegs++; }
    } else if (k === 'curv' || k === 'surf' || k === 'curv2') curves++;
  }
  flush();
  if (lines.length) gb.addLines(lines, Y_UP_TO_Z_UP);
  if (V.length === 0) throw new MeshError('corrupt', 'OBJ に頂点がありません');

  const ext = gb.extents();
  const u = guessUnits(ext, null);
  if (u.why) gb.warn(`OBJ は単位を持たないので、${u.why} (上は Y とみなしました)`);   // 【変更 0.5541】形が無ければ出さない
  if (mtllibs.length && !mats) gb.warn(`材質のファイル (${mtllibs.join(', ')}) が同じフォルダに無いので、灰色で描きました`);
  if (badRefs) gb.warn(`頂点の番号が正しくない面 ${badRefs} 個を描いていません`);
  if (curves) gb.warn(`自由曲線・自由曲面 ${curves} 個は描いていません`);
  if (faces === 0 && lineSegs === 0) gb.warn('OBJ に頂点はありますが面がありません (「点群」で見られます)');
  const geometry = gb.finish({ postScale: u.scale });
  geometry.stats.ms = Date.now() - t0;
  const info: Record<string, string | number> = {
    format: 'Wavefront OBJ', vertices: V.length / 3, normals: N.length / 3, texcoords: vtCount, faces, ngons,
    lineSegments: lineSegs, groups: elByKey.size, materials: materialsSeen.size,
    units: u.unit, unitAssumption: u.why, upAxis: 'Y (assumed, converted to Z-up)', triangles: geometry.stats.triangles,
  };
  if (mtllibs.length) info.mtllib = mtllibs.join(', ');
  if (hasColors) info.vertexColors = colorVaries ? 'yes (faces bucketed by average colour)' : 'yes (uniform, ignored)';
  const m = /^#\s*(.+)$/m.exec(text.slice(0, 500));
  if (m) info.comment = m[1].trim().slice(0, 120);
  return { kind: '3d', geometry, info };
}
