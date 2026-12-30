//! 【追加 0.11055】多重線 (MLINE) を多重線スタイル (MLINESTYLE) どおりに線・円弧・塗りに組み立てる (DXF・DWG で共通の後始末)。
//!   0.11054 までの src/cad-engine/common/mline.ts の buildMline の計算をそのまま写した (凍結した写しは tests/unit/ref/mline-ts.ts)。
//!   決まり (要素の線の値・切れ目・留め継ぎ・端の閉じ) の説明は mline.ts の頭の注釈。TypeScript は答えの記録から図形と属性を作るだけ。
//!   要素の並べ替えは JS の Array.prototype.sort と同じ (jsutil.rs の js_sort_by。オフセットに NaN があっても同じ並び)。
//!
//! 入力 (f64): [頂点の数 n, 要素の数 (71、生の値), 多重線の 71, スタイルの要素の数 (無ければ −1), スタイルの 70, オフセット × 要素の数,
//!   頂点 × n: (位置 x, y, 線の向き x, y, 留め継ぎの向き x, y, 線の値の組の数 q, (値の数 m, 値 × m) × q)]
//! 結果 (OUT_F64): [スタイルの要素を使うか] の後に記録:
//!   [1, m, 点 × m] 塗り / [2, 要素, 閉じ, m, 点 × m] 折れ線 / [3, 要素, 点, 点] 線 (要素の属性は要素ごとに 1 つを分け合う) /
//!   [4, 要素, 点, 点] 留め継ぎの線 (属性は 1 本ごと) / [5, 要素, 中心, 半径, 始め, 終わり] 端の円弧 (属性は 1 つごと)。
//!   点は [id, x, y] (同じ id は同じ物。前の TypeScript は留め継ぎの線の真ん中・端の円弧の中心を 2 つの図形で分け合った)
use crate::cad::common::acis::{atan2, cos, hypot2, js_max, js_min, sin};
use crate::cad::dxf::tables::to_i32;
use crate::base::jsutil::js_sort_by;

const PI: f64 = std::f64::consts::PI;
const FILL: i32 = 1; const MITERS: i32 = 2; const START_SQUARE: i32 = 16; const START_INNER: i32 = 32; const START_ROUND: i32 = 64;
const END_SQUARE: i32 = 256; const END_INNER: i32 = 512; const END_ROUND: i32 = 1024;

#[derive(Clone, Copy)]
struct P { x: f64, y: f64, id: f64 }   // 点 (id は作った順の通し番号)
struct Ids(f64);   // 点の番号を順に付ける数え手
impl Ids { fn p(&mut self, x: f64, y: f64) -> P { self.0 += 1.0; P { x, y, id: self.0 } } }
fn put(o: &mut Vec<f64>, q: P) { o.push(q.id); o.push(q.x); o.push(q.y); }   // 点を (id, x, y) で足す
struct V<'a> { px: f64, py: f64, dx: f64, dy: f64, mx: f64, my: f64, params: Vec<&'a [f64]> }   // 頂点 1 つ (位置・線の向き・留め継ぎの向き・線ごとの値の並び)

fn build(d: &[f64], o: &mut Vec<f64>) {   // 多重線を線・円弧・塗りの記録にする (入力と結果の並びは頭の説明)
    o.push(0.0);
    if d.len() < 5 { return; }
    let n = if d[0] >= 0.0 { d[0] as usize } else { 0 };
    let ne_f = js_max(0.0, js_min(64.0, d[1]));
    let flags71 = to_i32(d[2]);
    let els_len = d[3];
    let has_els = els_len >= 0.0 && els_len == ne_f;
    let sf = if has_els { to_i32(d[4]) } else { 0 };
    let mut at_i = 5;
    let offs: &[f64] = if els_len > 0.0 { let m = els_len as usize; at_i += m; &d[5..5 + m] } else { &[] };
    let mut verts: Vec<V> = Vec::with_capacity(n);
    for _ in 0..n {
        let q = d[at_i + 6] as usize;
        let mut v = V { px: d[at_i], py: d[at_i + 1], dx: d[at_i + 2], dy: d[at_i + 3], mx: d[at_i + 4], my: d[at_i + 5], params: Vec::with_capacity(q) };
        at_i += 7;
        for _ in 0..q { let m = d[at_i] as usize; v.params.push(&d[at_i + 1..at_i + 1 + m]); at_i += 1 + m; }
        verts.push(v);
    }
    if n < 2 || ne_f == 0.0 || ne_f.is_nan() { return; }
    o[0] = if has_els { 1.0 } else { 0.0 };
    let ne_loop = ne_f.ceil() as usize;   // for (k = 0; k < ne; k++) (ne が整数でなくても)
    let ne = ne_f as usize;   // Array.from({ length: ne })
    let closed = flags71 & 2 != 0;
    let mut ids = Ids(0.0);
    let at = |ids: &mut Ids, i: usize, k: usize| {
        let v = &verts[i];
        let dd = v.params.get(k).and_then(|p| p.first().copied()).unwrap_or(0.0);
        ids.p(v.px + v.mx * dd, v.py + v.my * dd)
    };
    let mut order: Vec<usize> = (0..ne).collect();
    if has_els { js_sort_by(&mut order, |a, b| offs[a] - offs[b]); }
    let (bot, top) = (order.first().copied().unwrap_or(0), order.last().copied().unwrap_or(0));
    if sf & FILL != 0 {
        let mut ring = Vec::new();
        for i in 0..n { ring.push(at(&mut ids, i, bot)); }
        for i in (0..n).rev() { ring.push(at(&mut ids, i, top)); }
        o.push(1.0); o.push(ring.len() as f64);
        for q in ring { put(o, q); }
    }
    let segs = if closed { n } else { n - 1 };
    let flush = |o: &mut Vec<f64>, run: &mut Vec<P>, k: usize| {
        if run.len() >= 2 { o.push(2.0); o.push(k as f64); o.push(0.0); o.push(run.len() as f64); for q in run.iter() { put(o, *q); } }
        run.clear();
    };
    for k in 0..ne_loop {
        let mut run: Vec<P> = vec![at(&mut ids, 0, k)];
        let mut whole = true;
        for i in 0..segs {
            let j = (i + 1) % n;
            let a = at(&mut ids, i, k);
            let b = at(&mut ids, j, k);
            let v = &verts[i];
            let brk: &[f64] = match v.params.get(k) { Some(p) if p.len() > 1 => &p[1..], _ => &[] };
            let b0 = brk.first().copied().unwrap_or(0.0);
            if brk.len() <= 1 && (if b0.is_nan() { 0.0 } else { b0 }).abs() < 1e-12 {
                if run.is_empty() { run.push(a); }
                run.push(b);
                continue;
            }
            whole = false;
            flush(o, &mut run, k);
            let (mut dx, mut dy) = (v.dx, v.dy);
            let mut dl = hypot2(dx, dy);
            if !(dl > 0.0) { dx = b.x - a.x; dy = b.y - a.y; dl = hypot2(dx, dy); }
            if !(dl > 0.0) { continue; }
            dx /= dl; dy /= dl;
            let l = (b.x - a.x) * dx + (b.y - a.y) * dy;
            let mut m = 0;
            while m < brk.len() {
                let s = js_max(0.0, brk[m]);
                let e = js_min(l, if m + 1 < brk.len() { brk[m + 1] } else { l });
                if e > s {
                    o.push(3.0); o.push(k as f64);
                    let ps = ids.p(a.x + dx * s, a.y + dy * s); put(o, ps);
                    let pe = ids.p(a.x + dx * e, a.y + dy * e); put(o, pe);
                }
                m += 2;
            }
            run = if brk.len() % 2 == 1 { vec![b] } else { Vec::new() };
        }
        if closed && whole && run.len() >= 2 {
            run.pop();
            o.push(2.0); o.push(k as f64); o.push(1.0); o.push(run.len() as f64);
            for q in run.iter() { put(o, *q); }
            run.clear();
        }
        flush(o, &mut run, k);
    }
    if !has_els { return; }
    let miter_line = |o: &mut Vec<f64>, ids: &mut Ids, i: usize| {
        let t = at(ids, i, top);
        let b = at(ids, i, bot);
        let mid = ids.p((t.x + b.x) / 2.0, (t.y + b.y) / 2.0);
        o.push(4.0); o.push(top as f64); put(o, t); put(o, mid);
        o.push(4.0); o.push(bot as f64); put(o, b); put(o, mid);
    };
    if sf & MITERS != 0 {
        let (s, e) = if closed { (0, n) } else { (1, n - 1) };
        for i in s..e { miter_line(o, &mut ids, i); }
    }
    if closed { return; }
    let arc_cap = |o: &mut Vec<f64>, ids: &mut Ids, i: usize, k1: usize, k2: usize, ox: f64, oy: f64| {
        let s = at(ids, i, k1);
        let e = at(ids, i, k2);
        let c = ids.p((s.x + e.x) / 2.0, (s.y + e.y) / 2.0);
        let r = hypot2(s.x - c.x, s.y - c.y);
        if !(r > 0.0) { return; }
        let a = atan2(s.y - c.y, s.x - c.x) * 180.0 / PI;
        let m = (a + 90.0) * PI / 180.0;
        let ccw = cos(m) * ox + sin(m) * oy >= 0.0;
        let (a1, b1, a2, b2) = if ccw { (a, a + 90.0, a + 90.0, a + 180.0) } else { (a - 90.0, a, a - 180.0, a - 90.0) };
        o.push(5.0); o.push(k1 as f64); put(o, c); o.extend_from_slice(&[r, a1, b1]);
        o.push(5.0); o.push(k2 as f64); put(o, c); o.extend_from_slice(&[r, a2, b2]);
    };
    let cap = |o: &mut Vec<f64>, ids: &mut Ids, i: usize, sq: i32, inner: i32, round: i32, ox: f64, oy: f64| {
        if sf & sq != 0 { miter_line(o, ids, i); }
        if sf & round != 0 { arc_cap(o, ids, i, top, bot, ox, oy); }
        if sf & inner != 0 { let mut j = 1; while j + 1 + j < ne { arc_cap(o, ids, i, order[ne - 1 - j], order[j], ox, oy); j += 1; } }
    };
    let (d0x, d0y) = (verts[0].dx, verts[0].dy);
    let (dnx, dny) = (verts[n - 2].dx, verts[n - 2].dy);
    if flags71 & 4 == 0 { cap(o, &mut ids, 0, START_SQUARE, START_INNER, START_ROUND, -d0x, -d0y); }
    if flags71 & 8 == 0 { cap(o, &mut ids, n - 1, END_SQUARE, END_INNER, END_ROUND, dnx, dny); }
}

/// 【追加 0.11055】多重線を組み立てる (並びは頭の注釈)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_mline(ptr: *const f64, n: usize) { unsafe {
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let o = &mut *(&raw mut crate::OUT_F64);
    o.clear();
    build(d, o);
}}
