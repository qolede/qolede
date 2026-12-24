// 【試験のため 0.11943】0.11942 の ifc-gl.ts の spanOn・clipPlanes・alignLen・station と、ifc-view.ts の storeyLevels の計算を写したもの (IfcGl の代わりの入れ物に入れた)
export class Cut {
  bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  cut = { axis: -1, at: 0.5, flip: false, face: null as { n: number[]; p: number[] } | null, box: [0, 1, 0, 1, 0, 1], caps: true, pick: 0 };
  storeys: { name: string; z0: number; z1: number }[] = [];
  aligns: Float32Array[] = [];
  spanOn(n: number[]): [number, number] {
    const b = this.bounds;
    let lo = Infinity, hi = -Infinity;
    for (let c = 0; c < 8; c++) {
      const v = (c & 1 ? b[3] : b[0]) * n[0] + (c & 2 ? b[4] : b[1]) * n[1] + (c & 4 ? b[5] : b[2]) * n[2];
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    return [lo, hi];
  }
  clipPlanes(): number[][] {
    const a = this.cut.axis, b = this.bounds;
    if (!(b[3] >= b[0])) return [];
    const at = Math.min(1, Math.max(0, this.cut.at));
    if (a >= 0 && a <= 2) {
      const v = b[a] + (b[a + 3] - b[a]) * at;
      const n = [0, 0, 0, v];
      n[a] = 1;
      return [this.cut.flip ? [-n[0], -n[1], -n[2], -v] : n];
    }
    if (a === 3) {
      const f = this.cut.face;
      if (!f) return [];
      const [lo, hi] = this.spanOn(f.n);
      const v = lo + (hi - lo) * at;
      return [this.cut.flip ? [-f.n[0], -f.n[1], -f.n[2], -v] : [f.n[0], f.n[1], f.n[2], v]];
    }
    if (a === 5) {   // 【追加 0.10815】測点: 線の先の側を残す (線の向き t、残す側は t·x >= t·P)
      const st = this.station();
      if (!st) return [];
      const [p, t] = st;
      const v = -(t[0] * p[0] + t[1] * p[1]);
      return [this.cut.flip ? [t[0], t[1], 0, -v] : [-t[0], -t[1], 0, v]];
    }
    if (a === 6) {   // 【追加 0.10815】階: 床から高さの at の所より上と、床より 15 % 下より下を省く
      const sy = this.storeys[this.cut.pick];
      if (!sy) return [];
      const h = sy.z1 - sy.z0;
      return [[0, 0, 1, sy.z0 + h * at], [0, 0, -1, -(sy.z0 - h * 0.15)]];
    }
    if (a === 4) {
      const x = this.cut.box, out: number[][] = [];
      for (let k = 0; k < 3; k++) {
        const lo = b[k] + (b[k + 3] - b[k]) * Math.min(x[k * 2], x[k * 2 + 1]), hi = b[k] + (b[k + 3] - b[k]) * Math.max(x[k * 2], x[k * 2 + 1]);
        const n = [0, 0, 0];
        if (lo > b[k]) { n[k] = -1; out.push([...n, -lo]); }
        if (hi < b[k + 3]) { const m = [0, 0, 0]; m[k] = 1; out.push([...m, hi]); }
      }
      return out;
    }
    return [];
  }
  alignLen(d: Float32Array): Float64Array {
    const n = d.length / 3, c = new Float64Array(n);
    for (let i = 1; i < n; i++) c[i] = c[i - 1] + Math.hypot(d[i * 3] - d[i * 3 - 3], d[i * 3 + 1] - d[i * 3 - 2]);
    return c;
  }
  station(): [number[], number[], number, number] | null {
    const d = this.aligns[this.cut.pick];
    if (!d) return null;
    const c = this.alignLen(d), n = c.length, L = c[n - 1];
    if (!(L > 0)) return null;
    const s = L * Math.min(1, Math.max(0, this.cut.at));
    let i = 1;
    while (i < n - 1 && (c[i] < s || c[i] === c[i - 1])) i++;
    while (i > 1 && c[i] === c[i - 1]) i--;   // 長さ 0 の区間は飛ばす
    const k = c[i] > c[i - 1] ? (s - c[i - 1]) / (c[i] - c[i - 1]) : 0;
    const a = i - 1;
    const p = [d[a * 3] + (d[i * 3] - d[a * 3]) * k, d[a * 3 + 1] + (d[i * 3 + 1] - d[a * 3 + 1]) * k, d[a * 3 + 2] + (d[i * 3 + 2] - d[a * 3 + 2]) * k];
    const tx = d[i * 3] - d[a * 3], ty = d[i * 3 + 1] - d[a * 3 + 1], tl = Math.hypot(tx, ty) || 1;
    return [p, [tx / tl, ty / tl], s, L];
  }
}
export function levels(list: number[][][]): { name: string; z0: number; z1: number }[] {
    const out: { name: string; z0: number; z1: number; top: number }[] = [];
    for (const [id, boxes] of list.entries()) {
      if (!boxes.length) continue;
      let lo = Infinity, hi = -Infinity;
      for (const b of boxes) { lo = Math.min(lo, b[2]); hi = Math.max(hi, b[5]); }
      const q = Math.max(1e-6, (hi - lo) * 1e-3), cnt = new Map<number, number>();
      for (const b of boxes) { const k = Math.round(b[2] / q); cnt.set(k, (cnt.get(k) ?? 0) + 1); }
      let best = 0, bk = 0;
      for (const [k, c] of cnt) if (c > best || c === best && k < bk) { best = c; bk = k; }
      out.push({ name: String(id), z0: bk * q, z1: hi, top: hi });
    }
    out.sort((a, b) => a.z0 - b.z0);
    for (let i = 0; i + 1 < out.length; i++) if (out[i + 1].z0 > out[i].z0) out[i].z1 = out[i + 1].z0;
    return out.map(x => ({ name: x.name, z0: x.z0, z1: x.z1 }));
}
