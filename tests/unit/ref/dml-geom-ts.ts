// 【凍結 0.10102】0.10101 の src/office-core/dml-geom.ts (形の計算は rust/kernels/src/dml_geom.rs に移した)。wasm-kernels-10102 の突き合わせに使う。直さない
// 【追加 0.3484】DrawingML の形の計算 (ECMA-376 第 1 部 20.1.9 の調整値 avLst・計算式 gdLst・経路 pathLst)。
//   既定図形 (prstGeom。定義は office-core/preset-shapes) と自由曲線 (custGeom) の両方をここで SVG の経路にする。
//   0.3483 までは既定図形のうち約 60 種だけを手で描き (残りは四角)、自由曲線は計算式を読まずに 0 とした
//   (OOXML を OSS と比べた結果_20261212 の I7。LibreOffice・Apache POI は定義の式どおりに描く)。
//   角度は 60000 分の 1 度。arcTo の中心は今の点から媒介変数の角度で戻る (Apache POI の ArcToCommand と同じ)
import { PRESET_SHAPES } from './preset-shapes-ts';

/** 定義: a = 調整値 [名前, 式]、g = 計算式 [名前, 式]、p = 経路 ([属性, コマンド] か [コマンド]) */
export interface PresetDef { a?: [string, string][]; g?: [string, string][]; p: ([Record<string, string>, string] | [string])[]; }
/** 経路 1 本 (fill: norm・none・lighten・lightenLess・darken・darkenLess、stroke: 線を引くか) */
export interface GeomPart { d: string; fill: string; stroke: boolean; }

const f = (n: number) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : 0);
const RAD = Math.PI / 180 / 60000;

/** 形の大きさ w・h (px) の既定の値 (20.1.9.11 の「既定の計算式」) */
function builtins(w: number, h: number): Map<string, number> {
  const ss = Math.min(w, h), ls = Math.max(w, h);
  const m = new Map<string, number>([
    ['l', 0], ['t', 0], ['r', w], ['b', h], ['w', w], ['h', h], ['hc', w / 2], ['vc', h / 2], ['ss', ss], ['ls', ls],
    ['cd2', 10800000], ['cd4', 5400000], ['cd8', 2700000], ['3cd4', 16200000], ['3cd8', 8100000], ['5cd8', 13500000], ['7cd8', 18900000],
  ]);
  for (const k of [2, 3, 4, 5, 6, 8, 10, 12, 32]) { m.set('wd' + k, w / k); m.set('hd' + k, h / k); }
  for (const k of [2, 4, 6, 8, 16, 32]) m.set('ssd' + k, ss / k);
  return m;
}
/** 計算式 1 つ (20.1.9.11)。引数は数か、前に決めた名前 */
function evalFmla(fmla: string, v: Map<string, number>): number {
  const t = fmla.trim().split(/\s+/);
  const n = (i: number) => { const s = t[i]; if (s === undefined) return 0; const x = Number(s); return Number.isFinite(x) ? x : (v.get(s) ?? 0); };
  const x = n(1), y = n(2), z = n(3);
  switch (t[0]) {
    case 'val': return x;
    case '*/': return z === 0 ? 0 : x * y / z;
    case '+-': return x + y - z;
    case '+/': return z === 0 ? 0 : (x + y) / z;
    case '?:': return x > 0 ? y : z;
    case 'abs': return Math.abs(x);
    case 'at2': return Math.atan2(y, x) / RAD;
    case 'cat2': return x * Math.cos(Math.atan2(z, y));
    case 'sat2': return x * Math.sin(Math.atan2(z, y));
    case 'cos': return x * Math.cos(y * RAD);
    case 'sin': return x * Math.sin(y * RAD);
    case 'tan': return x * Math.tan(y * RAD);
    case 'max': return Math.max(x, y);
    case 'min': return Math.min(x, y);
    case 'mod': return Math.sqrt(x * x + y * y + z * z);
    case 'pin': return y < x ? x : y > z ? z : y;
    case 'sqrt': return Math.sqrt(Math.max(0, x));
  }
  return 0;
}
/** 経路のコマンドの並び (M x y;L x y;A wR hR st sw;Q …;C …;Z) を SVG の d にする。sx・sy は経路の座標から px への倍率 */
function pathD(cmds: string, v: Map<string, number>, sx: number, sy: number): string {
  const out: string[] = [];
  let cx = 0, cy = 0, sx0 = 0, sy0 = 0;
  const num = (s: string) => { const x = Number(s); return Number.isFinite(x) ? x : (v.get(s) ?? 0); };
  for (const c of cmds.split(';')) {
    const a = c.trim().split(/\s+/), op = a[0];
    const pts = (k: number) => { const r: number[][] = []; for (let i = 0; i < k; i++) r.push([num(a[1 + i * 2]) * sx, num(a[2 + i * 2]) * sy]); return r; };
    if (op === 'M') { const [p] = pts(1); out.push('M' + f(p[0]) + ',' + f(p[1])); [cx, cy] = p; sx0 = cx; sy0 = cy; }
    else if (op === 'L') { const [p] = pts(1); out.push('L' + f(p[0]) + ',' + f(p[1])); [cx, cy] = p; }
    else if (op === 'Q') { const p = pts(2); out.push('Q' + p.map(q => f(q[0]) + ',' + f(q[1])).join(' ')); [cx, cy] = p[1]; }
    else if (op === 'C') { const p = pts(3); out.push('C' + p.map(q => f(q[0]) + ',' + f(q[1])).join(' ')); [cx, cy] = p[2]; }
    else if (op === 'Z') { out.push('Z'); cx = sx0; cy = sy0; }
    else if (op === 'A') {
      const wr = num(a[1]) * sx, hr = num(a[2]) * sy, st = num(a[3]) * RAD, sw = num(a[4]) * RAD;
      if (!sw) continue;
      const ox = cx - wr * Math.cos(st), oy = cy - hr * Math.sin(st);
      // 1 周以上の弧は SVG の弧 1 つで描けないので、半分ずつに分ける
      const steps = Math.abs(sw) > Math.PI * 1.5 ? 2 : 1;
      for (let i = 1; i <= steps; i++) {
        const e = st + sw * i / steps;
        const ex = ox + wr * Math.cos(e), ey = oy + hr * Math.sin(e);
        out.push('A' + f(Math.abs(wr)) + ',' + f(Math.abs(hr)) + ' 0 ' + (Math.abs(sw / steps) > Math.PI ? 1 : 0) + ' ' + (sw > 0 ? 1 : 0) + ' ' + f(ex) + ',' + f(ey));
        cx = ex; cy = ey;
      }
    }
  }
  return out.join(' ');
}
/** 定義を大きさ w・h (px) で計算する。av は文書に書いた調整値 (名前 → 式。無ければ定義の既定) */
export function geomParts(def: PresetDef, w: number, h: number, av: Map<string, string> | null): GeomPart[] {
  const v = builtins(w, h);
  for (const [k, fm] of def.a || []) v.set(k, evalFmla(av?.get(k) ?? fm, v));
  for (const [k, fm] of def.g || []) v.set(k, evalFmla(fm, v));
  const out: GeomPart[] = [];
  for (const e of def.p) {
    const at = e.length === 2 ? e[0] : {}, cmds = e.length === 2 ? e[1] : e[0];
    const pw = Number(at.w) || 0, ph = Number(at.h) || 0;
    const d = pathD(cmds, v, pw ? w / pw : 1, ph ? h / ph : 1);
    if (d) out.push({ d, fill: at.fill || 'norm', stroke: at.stroke !== 'false' && at.stroke !== '0' });
  }
  return out;
}
/** 既定図形の名前の経路。定義に無い名前は null */
export function presetParts(name: string, w: number, h: number, av: Map<string, string> | null): GeomPart[] | null {
  const def = PRESET_SHAPES[name];
  return def ? geomParts(def, w, h, av) : null;
}
