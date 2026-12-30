// 【凍結 0.11111】0.11056 (060e624) の src/cad-engine/transform.ts の SplineEvaluator.fromFitPoints の写し (static を関数にした以外そのまま)。
//   本体からは使わず、直さない。本体は rust/kernels の cad_spline.rs (transform.ts の fromFitPoints はそれを呼ぶだけ)。
import { Point2D } from '../../../src/cad-engine/common/model';

export function fromFitPointsRef(fit: Point2D[], t0: Point2D | null, t1: Point2D | null, closed: boolean, opt?: { z?: number[]; t0z?: number; t1z?: number; param?: number }): { knots: number[]; ctrl: Point2D[] } | null {
    const Q: Point2D[] = [], Z: number[] = [];
    const zin = opt?.z && opt.z.length === fit.length ? opt.z : null;
    fit.forEach((p, i) => {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      const z = zin && Number.isFinite(zin[i]) ? zin[i] : 0;
      const l = Q[Q.length - 1];
      if (!l || l.x !== p.x || l.y !== p.y || Z[Z.length - 1] !== z) { Q.push(p); Z.push(z); }   // 続けて同じ点は 1 つにする (弦の長さ 0 で割らない)
    });
    if (closed && Q.length >= 3 && (Q[0].x !== Q[Q.length - 1].x || Q[0].y !== Q[Q.length - 1].y || Z[0] !== Z[Z.length - 1])) { Q.push(Q[0]); Z.push(Z[0]); }
    const n = Q.length - 1;
    if (n < 1) return null;
    let total = 0, chord = 0;
    const u: number[] = [0], param = opt?.param || 0;
    for (let k = 1; k <= n; k++) {
      const d = Math.hypot(Q[k].x - Q[k - 1].x, Q[k].y - Q[k - 1].y, Z[k] - Z[k - 1]);
      chord += d;
      total += param === 1 ? Math.sqrt(d) : param === 2 ? 1 : d;
      u.push(total);
    }
    if (!(total > 0) || !Number.isFinite(total) || !(chord > 0)) return null;
    for (let k = 1; k < n; k++) u[k] /= total;
    u[n] = 1;
    const unit = (v: Point2D | null, vz = 0) => { if (!v) return null; const l = Math.hypot(v.x, v.y, Number.isFinite(vz) ? vz : 0); return l > 1e-12 && Number.isFinite(l) ? new Point2D(v.x / l, v.y / l) : null; };
    let s = unit(t0, opt?.t0z), e = unit(t1, opt?.t1z);
    if (closed && n >= 3 && !s && !e) { s = e = unit(new Point2D(Q[1].x - Q[n - 1].x, Q[1].y - Q[n - 1].y), Z[1] - Z[n - 1]); }   // 閉じたもの: 頭の前後の点を通る向き
    total = chord;   // 端の接線の大きさは弦の長さの合計 (ezdxf の estimate_end_tangent_magnitude の chord と同じ)
    // ノット: 0 0 0 0 u1 … u(n-1) 1 1 1 1。制御点 P_0 … P_(n+2)
    const knots = [0, 0, 0, 0, ...u.slice(1, n), 1, 1, 1, 1];
    const P: Point2D[] = new Array(n + 3);
    P[0] = Q[0];
    P[n + 2] = Q[n];
    // 端の決まり: 接線があれば P_1 (P_(n+1)) が決まる。無ければ 2 階微分 0 で P_1 = α·P_0 + β·P_2 (P_(n+1) = α·P_(n+2) + β·P_n)
    const k4 = knots[4], k5 = knots[5], kA = 1 - knots[n + 2], kB = 1 - knots[n + 1];
    if (s) P[1] = new Point2D(Q[0].x + s.x * total * k4 / 3, Q[0].y + s.y * total * k4 / 3);
    if (e) P[n + 1] = new Point2D(Q[n].x - e.x * total * kA / 3, Q[n].y - e.y * total * kA / 3);
    const sA = k5 / (k4 + k5), sB = k4 / (k4 + k5);   // 自然な頭: P_1 = sA·P_0 + sB·P_2
    const eA = kB / (kA + kB), eB = kA / (kA + kB);   // 自然な尻: P_(n+1) = eA·P_(n+2) + eB·P_n
    if (n === 1) {
      // 2 点: 中の未知は無い。自然な端は直線の 1/3・2/3
      if (!P[1]) P[1] = new Point2D(Q[0].x + (Q[1].x - Q[0].x) / 3, Q[0].y + (Q[1].y - Q[0].y) / 3);
      if (!P[2]) P[2] = new Point2D(Q[0].x + 2 * (Q[1].x - Q[0].x) / 3, Q[0].y + 2 * (Q[1].y - Q[0].y) / 3);
      return { knots, ctrl: P };
    }
    // Q_k (k = 1 … n-1) = N0·P_k + N1·P_(k+1) + N2·P_(k+2)。未知は P_2 … P_n (n - 1 個)
    const basis = (span: number, t: number) => {   // 3 次の基底関数 (Piegl・Tiller A2.2。knots[span] <= t < knots[span+1])
      const N = [1, 0, 0, 0], left = [0, 0, 0, 0], right = [0, 0, 0, 0];
      for (let j = 1; j <= 3; j++) {
        left[j] = t - knots[span + 1 - j]; right[j] = knots[span + j] - t;
        let saved = 0;
        for (let r = 0; r < j; r++) { const den = right[r + 1] + left[j - r]; const tmp = den !== 0 ? N[r] / den : 0; N[r] = saved + right[r + 1] * tmp; saved = left[j - r] * tmp; }
        N[j] = saved;
      }
      return N;
    };
    const m = n - 1;
    const a = new Float64Array(m), b = new Float64Array(m), c = new Float64Array(m), rx = new Float64Array(m), ry = new Float64Array(m);
    for (let k = 1; k <= n - 1; k++) {
      const N = basis(k + 3, u[k]);   // knots[k+3] = u_k。0 でない基底は P_k・P_(k+1)・P_(k+2)
      const i = k - 1;
      a[i] = N[0]; b[i] = N[1]; c[i] = N[2];
      let x = Q[k].x, y = Q[k].y;
      if (k === 1) {   // P_1 は既知か、P_0 と P_2 で書ける
        if (P[1]) { x -= N[0] * P[1].x; y -= N[0] * P[1].y; }
        else { x -= N[0] * sA * Q[0].x; y -= N[0] * sA * Q[0].y; b[i] += N[0] * sB; }
        a[i] = 0;
      }
      if (k === n - 1) {   // P_(n+1) は既知か、P_(n+2) と P_n で書ける
        if (P[n + 1]) { x -= N[2] * P[n + 1].x; y -= N[2] * P[n + 1].y; }
        else { x -= N[2] * eA * Q[n].x; y -= N[2] * eA * Q[n].y; b[i] += N[2] * eB; }
        c[i] = 0;
      }
      rx[i] = x; ry[i] = y;
    }
    // 三重対角 (Thomas 法。補間の行列は対角が優位で、軸の入れ替えは要らない)
    for (let i = 1; i < m; i++) {
      if (b[i - 1] === 0) return null;
      const w = a[i] / b[i - 1];
      b[i] -= w * c[i - 1]; rx[i] -= w * rx[i - 1]; ry[i] -= w * ry[i - 1];
    }
    if (b[m - 1] === 0) return null;
    const xs = new Float64Array(m), ys = new Float64Array(m);
    xs[m - 1] = rx[m - 1] / b[m - 1]; ys[m - 1] = ry[m - 1] / b[m - 1];
    for (let i = m - 2; i >= 0; i--) { xs[i] = (rx[i] - c[i] * xs[i + 1]) / b[i]; ys[i] = (ry[i] - c[i] * ys[i + 1]) / b[i]; }
    for (let i = 0; i < m; i++) {
      if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i])) return null;
      P[i + 2] = new Point2D(xs[i], ys[i]);
    }
    if (!P[1]) P[1] = new Point2D(sA * Q[0].x + sB * P[2].x, sA * Q[0].y + sB * P[2].y);
    if (!P[n + 1]) P[n + 1] = new Point2D(eA * Q[n].x + eB * P[n].x, eA * Q[n].y + eB * P[n].y);
    return { knots, ctrl: P };
  }
