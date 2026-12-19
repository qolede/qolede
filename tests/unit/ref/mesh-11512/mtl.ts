// 【追加 0.11512】0.11511 までの src/mesh/obj.ts の parseMapArgs・parseMtl を凍結した写し (試験 wasm-kernels-11512 が今の読みと比べる)。import の道だけ変えた
import { DEFAULT_GREY } from '../../../../src/mesh/common';
import type { MeshTexture } from '../../../../src/mesh/types';

/** 【追加 0.2062】材質の貼る画像 (map_Kd)。uvXf は OBJ の向き (v が下から) の座標に掛ける [su, ou, sv, ov] (-s・-o) */
export interface MtlTex { tex: MeshTexture; uvXf: number[] }
export interface MtlMat { color: [number, number, number]; opacity?: number; map?: MtlTex }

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
export function parseMtl(text: string): Map<string, MtlMat> {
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

