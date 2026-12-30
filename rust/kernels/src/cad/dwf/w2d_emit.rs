// 【追加 0.11260】DWF の W2D の形 (線・折れ線・塗り・楕円・文字・画像) を、紙への変換 (a b c d e f: x' = a x + c y + e) をかけた図形の記録にする所と、
// 形の並び全体の範囲 (src/cad-engine/dwf/reader.ts の shapesToEntities の計算と shapesBounds)。0.11259 までの TypeScript は tests/unit/ref/dwf-11260-ts.ts に凍結し、
// wasm-kernels-11260 が同じ図形になるかを比べる。図形の物を作る (CadLine など)・画層と属性・画像の中身・文字の文字列は TypeScript。
// 入力 g = [a, b, c, d, e, f, 書式の数, (透明な白か, 太さ, 文字の高さ, 文字の回転, 文字の幅係数) × 書式の数, 形の並び…]。形は
//   線 1・複数の線 2・折れ線 3・ベジエ 4・点 5・三角 6: [種類, 書式, 数の数 n, 数…]、塗り 7: [7, 書式, 輪の数, (数の数, 数…)…]、
//   楕円 8: [8, 書式, cx, cy, a, b, start, end, tilt]、画像 9: [9, 書式, x0, y0, x1, y1]、文字 10: [10, 書式, x, y, 高さ]
// 出力 (OUT_F64) は書式が変わるたびの [1, 書式, 太さ mm] のあとに: 線 [10, x1, y1, x2, y2]・折れ線 [11, n, 数…] (ベジエは 16 分割の点にして)・
//   塗り [12, 輪の数, (n, 数…)…]・点 [13, x, y]・三角 [14, 6 つの数]・楕円 [15, cx, cy, ux, uy, vx, vy, start, sweep]・
//   画像 [16, 形の番号, 8 つの数 (四隅)]・文字 [17, x, y, 高さ, 回転(度), 幅係数, 形の番号]。
// 三角関数・hypot は JS の Math を部品の外から呼ぶ (V8 と同じ値)。
use crate::OUT_F64;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
    fn js_sin(a: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(a: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
}
fn jcos(a: f64) -> f64 { unsafe { js_cos(a) } }   // JS の Math.cos (結果を JS と同じにするため JS 側を呼ぶ)
fn jsin(a: f64) -> f64 { unsafe { js_sin(a) } }   // JS の Math.sin (結果を JS と同じにするため JS 側を呼ぶ)
fn jatan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn hyp(a: f64, b: f64) -> f64 { unsafe { js_hypot(a, b) } }   // JS の Math.hypot (結果を JS と同じにするため JS 側を呼ぶ)
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a >= b { a } else { b } }   // JS の Math.max (NaN は NaN)
const PI: f64 = std::f64::consts::PI;

unsafe fn f64s<'a>(p: *const f64, n: usize) -> &'a [f64] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS から渡された (位置, 個数) を数の並びとして見る

fn bez(p: &[f64]) -> Vec<f64> {   // ベジェ曲線の制御点の並びから折れ線の点の並びを作る
    if p.len() < 2 { return Vec::new(); }
    let mut out = vec![p[0], p[1]];
    let mut i = 0;
    while i + 7 < p.len() {
        for k in 1..=16 {
            let t = k as f64 / 16.0; let u = 1.0 - t;
            let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
            out.push(a * p[i] + b * p[i + 2] + c * p[i + 4] + d * p[i + 6]);
            out.push(a * p[i + 1] + b * p[i + 3] + c * p[i + 5] + d * p[i + 7]);
        }
        i += 6;
    }
    out
}

struct Walk<'a> { g: &'a [f64], i: usize }   // 図形の並びを先頭から読む読み手
impl Walk<'_> {
    fn f(&mut self) -> f64 { let v = self.g.get(self.i).copied().unwrap_or(f64::NAN); self.i += 1; v }   // 次の数を 1 つ読む (足りなければ NaN)
    fn take(&mut self, n: usize) -> &[f64] { let a = self.i.min(self.g.len()); let b = (self.i + n).min(self.g.len()); self.i += n; &self.g[a..b] }   // 次の n 個の数を取り出す
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn w2d_emit(p: *const f64, n: usize) { unsafe {   // W2D の図形の並び g (先頭 6 つは変換) を描画命令にして結果に出す
    let g = f64s(p, n);
    let (ma, mb, mc, md, me, mf) = (g[0], g[1], g[2], g[3], g[4], g[5]);
    let nominal = (ma * md - mb * mc).abs().sqrt();
    let ns = g[6] as usize;
    let styles: Vec<&[f64]> = (0..ns).map(|i| &g[7 + i * 5..12 + i * 5]).collect();
    let mut w = Walk { g, i: 7 + ns * 5 };
    let tr = |p: &[f64]| -> Vec<f64> { let mut o = vec![f64::NAN; p.len()]; let mut i = 0; while i + 1 < p.len() { o[i] = ma * p[i] + mc * p[i + 1] + me; o[i + 1] = mb * p[i] + md * p[i + 1] + mf; i += 2; } o };
    let vec2 = |x: f64, y: f64| (ma * x + mc * y, mb * x + md * y);
    let mut out: Vec<f64> = Vec::new();
    let mut last: f64 = -1.0;
    let mut idx = 0.0f64;
    while w.i < g.len() {
        let k = w.f() as i32;
        let s = w.f();
        let st = styles[s as usize];
        if s != last { last = s; out.extend_from_slice(&[1.0, s, st[1].abs() * nominal]); }
        let white = st[0] != 0.0;
        match k {
            1..=6 => {
                let n = w.f() as usize;
                let p = w.take(n);
                match k {
                    1 => {
                        let q = |i: usize| p.get(i).copied().unwrap_or(f64::NAN);
                        out.extend_from_slice(&[10.0, ma * q(0) + mc * q(1) + me, mb * q(0) + md * q(1) + mf, ma * q(2) + mc * q(3) + me, mb * q(2) + md * q(3) + mf]);
                    }
                    2 => { let mut i = 0; while i + 3 < p.len() { out.extend_from_slice(&[10.0, ma * p[i] + mc * p[i + 1] + me, mb * p[i] + md * p[i + 1] + mf, ma * p[i + 2] + mc * p[i + 3] + me, mb * p[i + 2] + md * p[i + 3] + mf]); i += 4; } }
                    3 => { let t = tr(p); let m = t.len() & !1; out.push(11.0); out.push(m as f64); out.extend_from_slice(&t[..m]); }
                    4 => { let b = bez(&tr(p)); let m = b.len() & !1; out.push(11.0); out.push(m as f64); out.extend_from_slice(&b[..m]); }
                    5 => { let t = tr(p); let mut i = 0; while i + 1 < t.len() { out.extend_from_slice(&[13.0, t[i], t[i + 1]]); i += 2; } }
                    _ => { if !white { let t = tr(p); let mut i = 0; while i + 5 < t.len() { out.push(14.0); out.extend_from_slice(&t[i..i + 6]); i += 2; } } }
                }
            }
            7 => {
                let nl = w.f() as usize;
                let mut loops: Vec<Vec<f64>> = Vec::new();
                for _ in 0..nl { let n = w.f() as usize; let p = w.take(n); loops.push(tr(p)); }
                if !white { out.push(12.0); out.push(nl as f64); for l in &loops { let m = l.len() & !1; out.push(m as f64); out.extend_from_slice(&l[..m]); } }
            }
            8 => {
                let (cx, cy, a, b, start, end, tilt) = (w.f(), w.f(), w.f(), w.f(), w.f(), w.f(), w.f());
                let t = tilt * 360.0 / 65536.0 * PI / 180.0;
                let c = tr(&[cx, cy]);
                let u = vec2(a * jcos(t), a * jsin(t));
                let v = vec2(-b * jsin(t), b * jcos(t));
                let full = start == end || end - start >= 65536.0;
                let mut sweep = (end - start) * 360.0 / 65536.0;
                if sweep < 0.0 { sweep += 360.0; }
                out.extend_from_slice(&[15.0, c[0], c[1], u.0, u.1, v.0, v.1, if full { 0.0 } else { start * 360.0 / 65536.0 }, if full { 360.0 } else { sweep }]);
            }
            9 => {
                let (x0, y0, x1, y1) = (w.f(), w.f(), w.f(), w.f());
                out.push(16.0); out.push(idx);
                out.extend_from_slice(&tr(&[x0, y0, x0, y1, x1, y1, x1, y0]));
            }
            _ => {
                let (x, y, h) = (w.f(), w.f(), w.f());
                let pp = tr(&[x, y]);
                let r = st[3] * PI / 180.0;
                let dir = vec2(jcos(r), jsin(r));
                let up = vec2(-jsin(r), jcos(r));
                let hh = if st[2] != 0.0 && !st[2].is_nan() { st[2].abs() * hyp(up.0, up.1) } else { h * nominal };
                let (dl, ul) = (hyp(dir.0, dir.1), hyp(up.0, up.1));
                let wf = st[4] * if dl > 0.0 && ul > 0.0 { dl / ul } else { 1.0 };
                out.extend_from_slice(&[17.0, pp[0], pp[1], hh, jatan2(dir.1, dir.0) * 180.0 / PI, wf, idx]);
            }
        }
        idx += 1.0;
    }
    OUT_F64 = out;
}}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn w2d_bounds(p: *const f64, n: usize) { unsafe {   // W2D の図形の並びの外枠 (範囲) を求めて結果に出す
    let g = f64s(p, n);
    let ns = g[6] as usize;
    let mut w = Walk { g, i: 7 + ns * 5 };
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut add = |p: &[f64]| { let mut i = 0; while i + 1 < p.len() { if p[i] < x0 { x0 = p[i]; } if p[i] > x1 { x1 = p[i]; } if p[i + 1] < y0 { y0 = p[i + 1]; } if p[i + 1] > y1 { y1 = p[i + 1]; } i += 2; } };
    while w.i < g.len() {
        let k = w.f() as i32;
        w.f();
        match k {
            1..=6 => { let n = w.f() as usize; let p = w.take(n).to_vec(); add(&p); }
            7 => { let nl = w.f() as usize; for _ in 0..nl { let n = w.f() as usize; let p = w.take(n).to_vec(); add(&p); } }
            8 => { let (cx, cy, a, b) = (w.f(), w.f(), w.f(), w.f()); w.take(3); let r = jmax(a, b); add(&[cx - r, cy - r, cx + r, cy + r]); }
            9 => { let p = w.take(4).to_vec(); add(&p); }
            _ => { let p = w.take(2).to_vec(); w.take(1); add(&p); }
        }
    }
    OUT_F64 = if x0 <= x1 { vec![1.0, x0, y0, x1, y1] } else { vec![0.0, 0.0, 0.0, 0.0, 0.0] };
}}
