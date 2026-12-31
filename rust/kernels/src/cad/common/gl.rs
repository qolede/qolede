// 【追加 0.10742】図面の線・円・円弧・折れ線・SOLID・WIPEOUT を GPU (WebGL2) に送る並びを作る所 (作者の決定 2026-12-19
// 「③ の GPU の再生器を ② の前に、自前で」。報告 描画のRust・WASM化の検討_10631.md の ③)。
// 場面 (cad/common/draw.rs の cad_draw_scene が置いたもの) を 1 度なめ、図形を図面の座標の「かけら」(線分 1 本・塗りの四角 1 つ) の並びにする。
// 画面の倍率・ずらし・回転・レイヤの表示・色・線の太さの換算は GPU の側 (cad-gl.ts のシェーダー) が 1 コマごとに当てるので、
// 並びは図面を開いたときと、円弧を細かく割り直すとき (倍率が 4 倍変わったとき) だけ作り直す。
// まだ GPU で描かない図形 (文字・寸法・ハッチングなど) は「JS で描く図形」として、描く順のどこに挟まるかを返す。
use std::vec::Vec;
use crate::cad::common::draw::{scene_ref, Scene, HEAD, K_ARC, K_CIRCLE, K_GROUP, K_JS, K_SKIP, K_LINE, K_POLY, K_SOLID, K_WIPEOUT};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ
}
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin (結果を JS と同じにするため JS 側を呼ぶ)
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos (結果を JS と同じにするため JS 側を呼ぶ)
const PI: f64 = std::f64::consts::PI;
const TAU: f64 = PI * 2.0;

/// かけら 1 つの数の個数
pub const STRIDE: usize = 16;
/// かけらの種類: 線分 (両端は切りっぱなし)・塗り (4 点の扇)・背景の色で塗る (WIPEOUT)
const T_SEG: f32 = 0.0;
const T_FILL: f32 = 2.0;
const T_BGFILL: f32 = 3.0;
/// 線分の端がつなぎ目である印 (折れ線・円弧の中。GPU は端を滑らかにせず、隣と重ねて塗らない)
const X_START: f32 = 1.0;
const X_END: f32 = 2.0;
/// 円弧を割るときの、画面の上の弦と弧の隔たり (画素)
const TOL_PX: f64 = 0.2;
const MAX_PIECES: f64 = 4096.0;

static mut INST: Vec<f32> = Vec::new();
static mut JS: Vec<u32> = Vec::new();
fn inst() -> &'static mut Vec<f32> { unsafe { &mut *(&raw mut INST) } }   // 静的な INST を返す
fn js() -> &'static mut Vec<u32> { unsafe { &mut *(&raw mut JS) } }   // 静的な JS を返す

#[unsafe(no_mangle)]
pub extern "C" fn cad_gl_inst_ptr() -> *const f32 { inst().as_ptr() }   // 描画用の実体データの先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn cad_gl_inst_len() -> usize { inst().len() }   // 描画用の実体データの長さ
#[unsafe(no_mangle)]
pub extern "C" fn cad_gl_js_ptr() -> *const u32 { js().as_ptr() }   // JS へ渡す番号の並びの先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn cad_gl_js_len() -> usize { js().len() }   // JS へ渡す番号の並びの長さ
/// 作った並びを放す (大きいので、GPU に送った後は持たない)
#[unsafe(no_mangle)]
pub extern "C" fn cad_gl_release() { *inst() = Vec::new(); *js() = Vec::new(); }

struct B<'a> {   // GPU に渡す並びを作る道具 (引く原点と、今の図形のレイヤ・色・線種・太さ)
    o: &'a mut Vec<f32>,
    ox: f64, oy: f64,
    layer: f32, color: f32, pat: f32, lw: f32, lts: f32,
}
impl B<'_> {
    fn seg(&mut self, x0: f64, y0: f64, x1: f64, y1: f64, dash: f64, ext: f32) {   // 線分 1 本を出力へ足す (原点 ox,oy を引いた座標・破線・端の延長つき)
        self.o.extend_from_slice(&[T_SEG, self.layer, self.color, self.pat,
            (x0 - self.ox) as f32, (y0 - self.oy) as f32, (x1 - self.ox) as f32, (y1 - self.oy) as f32, 0.0, 0.0, 0.0, 0.0,
            self.lw, dash as f32, self.lts, ext]);
    }
    fn fill(&mut self, t: f32, p: [(f64, f64); 4]) {   // 塗り (四角形) 1 つを出力へ足す (原点を引いた 4 点)
        self.o.extend_from_slice(&[t, self.layer, self.color, -1.0,
            (p[0].0 - self.ox) as f32, (p[0].1 - self.oy) as f32, (p[1].0 - self.ox) as f32, (p[1].1 - self.oy) as f32,
            (p[2].0 - self.ox) as f32, (p[2].1 - self.oy) as f32, (p[3].0 - self.ox) as f32, (p[3].1 - self.oy) as f32,
            0.0, 0.0, 1.0, 0.0]);
    }
}

/// canvas の arc と同じ回る量 (図面の向きで。ccw は図面で左回り)。描かないなら None
fn sweep_of(sa: f64, ea: f64, ccw: bool) -> Option<f64> {
    let d = if ccw { ea - sa } else { sa - ea };
    if !d.is_finite() { return None; }
    if d >= TAU { return Some(TAU); }
    let mut s = d % TAU;
    if s < 0.0 { s += TAU; }
    Some(s)
}
/// 円弧を割る数
fn pieces(r: f64, sweep: f64, lod: f64) -> usize {
    let rp = (r * lod).abs();
    if !(rp > TOL_PX) { return 1; }
    let step = 2.0 * (1.0 - TOL_PX / rp).acos();
    let n = (sweep / step).ceil();
    if !(n >= 1.0) { 1 } else if n > MAX_PIECES { MAX_PIECES as usize } else { n as usize }
}
/// 円弧を線分にする。始まりの点から arc の点へは線を引く (canvas の arc と同じ)。返すのは終わりの点と、たどった長さ
fn arc(b: &mut B, from: Option<(f64, f64)>, cx: f64, cy: f64, r: f64, sa: f64, sweep: f64, ccw: bool, lod: f64, mut dash: f64, ext_first: bool, ext_last: bool) -> ((f64, f64), f64) {
    let r = r.abs();
    let n = pieces(r, sweep, lod);
    let dir = if ccw { 1.0 } else { -1.0 };
    let mut px = cx + r * cos(sa);
    let mut py = cy + r * sin(sa);
    let start = dash;
    if let Some((fx, fy)) = from {
        let l = ((px - fx) * (px - fx) + (py - fy) * (py - fy)).sqrt();
        if l > 0.0 { b.seg(fx, fy, px, py, dash, X_START + X_END); dash += l; }
    }
    for i in 1..=n {
        let a = sa + dir * sweep * (i as f64) / (n as f64);
        let x = cx + r * cos(a);
        let y = cy + r * sin(a);
        let mut ext = 0.0;
        if i > 1 || ext_first { ext += X_START; }
        if i < n || ext_last { ext += X_END; }
        let l = ((x - px) * (x - px) + (y - py) * (y - py)).sqrt();
        b.seg(px, py, x, y, dash, ext);
        dash += l;
        px = x; py = y;
    }
    ((px, py), dash - start)
}

/// 場面のかけらを作る。lod は円弧を割るときの倍率 (画面の画素/図面の単位)、(ox, oy) は図面の座標から引く値 (f32 の桁を保つ)。
/// 返すのはかけらの数 (-1 は場面が無い)。JS で描く図形は [かけらの番号, 図形の番号] の対で cad_gl_js に並ぶ
#[unsafe(no_mangle)]
pub extern "C" fn cad_gl_build(id: usize, lod: f64, ox: f64, oy: f64) -> i32 {
    let s: &Scene = match scene_ref(id) { Some(s) => s, None => return -1 };
    let o = inst();
    o.clear();
    let j = js();
    j.clear();
    let eps = 1.5 / lod;
    let mut ent = 0usize;
    for (li, &end) in s.layer_end.iter().enumerate() {
        let end = end as usize;
        // 破線のつながり (canvas の _dashLastPoint と同じ考え。図面の座標で比べる)
        let mut last: Option<(f64, f64, f64, f64)> = None;   // (x, y, 線種の名前の番号, たどった長さ)
        while ent < end {
            let i = ent;
            ent += 1;
            let e = &s.data[s.starts[i] as usize..];
            let k = e[0] as u32;
            // 【追加 0.10844】寸法の頭は描かない (子は後に続く図形として描く)
            if k == K_GROUP { last = None; continue; }
            if k == K_SKIP { continue; }   // 【追加 0.11173】描かない図形 (canvas の renderEntity が何もしないのと同じに、破線のつながりは切らない)
            // 【追加 0.12991】負の尺度 (画面の値の無い Jw_cad の点線・鎖線) は直線の伸び縮みが要るので canvas で描く
            if k == K_JS || k > K_WIPEOUT || (e[7] >= 0.0 && e[8] < 0.0 && e[8] != crate::cad::common::draw::JWW_SCREEN_FIT) {
                j.push((o.len() / STRIDE) as u32); j.push(i as u32);
                last = None;
                continue;
            }
            let g = &e[HEAD..];
            let pat = e[7];
            let mut b = B { o, ox, oy, layer: li as f32, color: s.colors[i] as f32, pat: pat as f32, lw: e[6] as f32, lts: e[8] as f32 };
            let lt = e[9];
            let dashed = pat >= 0.0;
            match k {
                K_LINE => {
                    let (x0, y0, x1, y1) = (g[0], g[1], g[2], g[3]);
                    let mut d0 = 0.0;
                    if dashed && e[8] != crate::cad::common::draw::JWW_SCREEN_FIT && let Some((lx, ly, llt, ld)) = last && llt == lt && ((x0 - lx).powi(2) + (y0 - ly).powi(2)).sqrt() < eps { d0 = ld; }
                    b.seg(x0, y0, x1, y1, d0, 0.0);
                    let l = ((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)).sqrt();
                    last = if dashed { Some((x1, y1, lt, d0 + l)) } else { None };
                }
                K_CIRCLE => {
                    arc(&mut b, None, g[0], g[1], g[2], 0.0, TAU, true, lod, 0.0, true, true);
                    last = None;
                }
                K_ARC => {
                    let (cx, cy, r) = (g[0], g[1], g[2]);
                    let sa = g[3] * PI / 180.0;
                    let ea = g[4] * PI / 180.0;
                    let ccw = g[5] == 0.0;
                    let sx = cx + r * cos(sa);
                    let sy = cy + r * sin(sa);
                    let mut d0 = 0.0;
                    if dashed && let Some((lx, ly, llt, ld)) = last && llt == lt && ((sx - lx).powi(2) + (sy - ly).powi(2)).sqrt() < eps { d0 = ld; }
                    last = None;
                    if let Some(sw) = sweep_of(sa, ea, ccw) {
                        let full = sw >= TAU;
                        let (pe, len) = arc(&mut b, None, cx, cy, r, sa, sw, ccw, lod, d0, full, full);
                        let _ = pe;
                        if dashed { last = Some((cx + r * cos(ea), cy + r * sin(ea), lt, d0 + len)); }
                    }
                }
                K_POLY => { poly(&mut b, g, dashed, lod); last = None; }
                K_SOLID => {
                    quad(&mut b, T_FILL, [(g[0], g[1]), (g[2], g[3]), (g[4], g[5]), (g[6], g[7])]);
                    last = None;
                }
                K_WIPEOUT => {
                    let frame = g[0] != 0.0;
                    let n = g[1] as usize;
                    if n >= 3 {
                        let p = |q: usize| (g[2 + 2 * q], g[3 + 2 * q]);
                        for q in 1..n - 1 { b.fill(T_BGFILL, [p(0), p(q), p(q + 1), p(q + 1)]); }
                        if frame {
                            let mut d = 0.0;
                            for q in 0..n {
                                let (a, c) = (p(q), p((q + 1) % n));
                                b.seg(a.0, a.1, c.0, c.1, d, X_START + X_END);
                                d += ((c.0 - a.0).powi(2) + (c.1 - a.1).powi(2)).sqrt();
                            }
                        }
                    }
                    last = None;
                }
                _ => {}
            }
        }
    }
    (o.len() / STRIDE) as i32
}

/// ふくらみのある折れ線 (_paintPolyline と同じ道。間引きはしない)
fn poly(b: &mut B, g: &[f64], dashed: bool, lod: f64) {
    let closed = g[0] != 0.0;
    let restart = g[1] != 0.0 && dashed;
    let n = g[2] as usize;
    if n == 0 { return; }
    let v = &g[3..3 + 3 * n];
    let px = |j: usize| v[3 * j];
    let py = |j: usize| v[3 * j + 1];
    let pb = |j: usize| v[3 * j + 2];
    let segs = if closed { n } else { n - 1 };
    let mut cur = (px(0), py(0));
    let mut dash = 0.0;
    for i in 0..segs {
        let jn = if i + 1 < n { i + 1 } else { 0 };
        if restart { cur = (px(i), py(i)); dash = 0.0; }
        let first = i == 0 && !closed;
        let lastseg = i + 1 == segs && !closed;
        let xs = if first || restart { 0.0 } else { X_START };
        let xe = if lastseg || restart { 0.0 } else { X_END };
        let bl = pb(i);
        if bl.abs() > 1e-10 {
            let dx = px(jn) - px(i);
            let dy = py(jn) - py(i);
            let dist = (dx * dx + dy * dy).sqrt();
            if dist > 1e-10 {
                let r = (dist * (1.0 + bl * bl) / (4.0 * bl)).abs();
                let h = dist * (1.0 - bl * bl) / (4.0 * bl);
                let ca = dy.atan2(dx);
                let cx = (px(i) + px(jn)) / 2.0 - h * sin(ca);
                let cy = (py(i) + py(jn)) / 2.0 + h * cos(ca);
                let sa = (py(i) - cy).atan2(px(i) - cx);
                let ea = (py(jn) - cy).atan2(px(jn) - cx);
                let ccw = bl >= 0.0;
                if let Some(sw) = sweep_of(sa, ea, ccw) {
                    let (pe, len) = arc(b, Some(cur), cx, cy, r, sa, sw, ccw, lod, dash, xs != 0.0, xe != 0.0);
                    cur = pe; dash += len;
                }
                continue;
            }
        }
        let (x, y) = (px(jn), py(jn));
        b.seg(cur.0, cur.1, x, y, dash, xs + xe);
        dash += ((x - cur.0).powi(2) + (y - cur.1).powi(2)).sqrt();
        cur = (x, y);
    }
}

/// 4 点の多角形 (a→b→c→d) を、canvas の塗り (nonzero) と同じ所を覆う三角形にする。
/// 交わらない 4 角形は内側を通る対角線で 2 つに分け、辺が交わる 4 角形 (蝶の形) は交点から 2 つの三角形にする
fn quad(b: &mut B, t: f32, p: [(f64, f64); 4]) {
    let cross = |o: (f64, f64), u: (f64, f64), v: (f64, f64)| (u.0 - o.0) * (v.1 - o.1) - (u.1 - o.1) * (v.0 - o.0);
    let hit = |p1: (f64, f64), p2: (f64, f64), q1: (f64, f64), q2: (f64, f64)| -> Option<(f64, f64)> {
        let d1 = cross(q1, q2, p1);
        let d2 = cross(q1, q2, p2);
        let d3 = cross(p1, p2, q1);
        let d4 = cross(p1, p2, q2);
        if ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0)) && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0)) {
            let k = d1 / (d1 - d2);
            Some((p1.0 + (p2.0 - p1.0) * k, p1.1 + (p2.1 - p1.1) * k))
        } else { None }
    };
    let [a, bb, c, d] = p;
    if let Some(x) = hit(a, bb, c, d) {
        b.fill(t, [x, bb, c, c]);
        b.fill(t, [x, d, a, a]);
        return;
    }
    if let Some(x) = hit(bb, c, d, a) {
        b.fill(t, [a, bb, x, x]);
        b.fill(t, [x, c, d, d]);
        return;
    }
    // 対角線 a-c の両側に b・d があれば a-c で、そうでなければ b-d で分ける (へこんだ 4 角形)
    let sb = cross(a, c, bb);
    let sd = cross(a, c, d);
    if (sb > 0.0 && sd < 0.0) || (sb < 0.0 && sd > 0.0) || sb == 0.0 || sd == 0.0 {
        b.fill(t, [a, bb, c, d]);
    } else {
        b.fill(t, [bb, c, d, a]);
    }
}
