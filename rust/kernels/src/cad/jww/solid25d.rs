//! 【追加 0.10991】Jw_cad の 2.5D (高さ・奥行の文字) から立体の線を作る所 (src/cad-engine/jww/solid25d.ts の Jww25dBuilder.build・jww25dValues・
//! curvePoints から移した。0.10990 の TypeScript は tests/unit/ref/jww25d-10991/jww-25d.ts)。
//!
//! 入力は JS が図形を詰めた数の並び (図形 1 つに 13 個: 種類 0 線・1 円・2 円弧・3 楕円・4 点, レイヤの番号, 線色, R, G, B, 形の値 7 個) と、
//! 文字 (レイヤの番号, x, y, 字数) と UTF-16 の中身、レイヤごとの縮尺。三角関数と hypot は JS の Math を import する。
//! 結果 (OUT_F64): 無ければ空。あれば [レイヤの数, 原点 x, 原点 y, 使った文字の数, 描けない文字の数, 見本の数, 見本の文字の番号…,
//!   レイヤごとに (レイヤの番号, 立面か, 文字のある線の数, 線の数, 線 (始点・終点の x・y・z (m、原点を引いた値), R, G, B)…)]

use crate::cad::common::acis::{cos, hypot2, sin};
use crate::base::xml::{js_number, js_ws, trim};
use std::collections::{HashMap, HashSet};

const PI: f64 = std::f64::consts::PI;
const ARC_STEP: f64 = PI / 24.0;
const W: usize = 13;

/// JS の Math.round (端数 0.5 は +∞ の側、-0 も保つ)
fn js_round(x: f64) -> f64 {
    if !x.is_finite() { return x; }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && (x < 0.0 || (x == 0.0 && x.is_sign_negative())) { -0.0 } else { r }
}
/// JS の String(Math.round(v)) を鍵に (-0 と 0 は同じ "0"、NaN はどれも "NaN")
fn rkey(v: f64) -> u64 {
    let r = js_round(v);
    if r.is_nan() { f64::NAN.to_bits() } else if r == 0.0 { 0 } else { r.to_bits() }
}
/// JS の Math.min・Math.max (NaN は NaN、-0 と 0 も見分ける)
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { return f64::NAN; }
    if a == 0.0 && b == 0.0 { return if a.is_sign_negative() { a } else { b }; }
    if a < b { a } else { b }
}
fn js_max(a: f64, b: f64) -> f64 {   // JS の Math.max と同じ (NaN があれば NaN、0 は -0 より大きい)
    if a.is_nan() || b.is_nan() { return f64::NAN; }
    if a == 0.0 && b == 0.0 { return if a.is_sign_negative() { b } else { a }; }
    if a > b { a } else { b }
}

fn dig(c: u16) -> bool { (0x30..=0x39).contains(&c) }   // 数字か
/// NUM = [-+]?(?:\d+\.?\d*|\.\d+) を i から読む。終わりの位置
fn num_at(s: &[u16], i: usize) -> Option<usize> {
    let mut j = i;
    if j < s.len() && (s[j] == 0x2D || s[j] == 0x2B) { j += 1; }
    if j < s.len() && dig(s[j]) {
        while j < s.len() && dig(s[j]) { j += 1; }
        if j < s.len() && s[j] == 0x2E { j += 1; while j < s.len() && dig(s[j]) { j += 1; } }
        Some(j)
    } else if j + 1 < s.len() && s[j] == 0x2E && dig(s[j + 1]) {
        j += 1;
        while j < s.len() && dig(s[j]) { j += 1; }
        Some(j)
    } else { None }
}
fn ws_run(s: &[u16], mut i: usize) -> usize { while i < s.len() && js_ws(s[i]) { i += 1; } i }   // 位置 i から続く空白の終わり
/// 「a , b」・「a」を [a, b] (mm) に (jww25dValues)。描けない書き方は None
pub(crate) fn values(text: &[u16], unit_mm: f64, max_mm: f64) -> Option<[f64; 2]> {
    let s: Vec<u16> = text.iter().map(|&c| if c == 0xFF0C { 0x2C } else { c }).collect();
    // ^\s*(NUM)\s*(?:,\s*(NUM)\s*)?$ (NUM の中は後戻りしても同じ所で終わる: 数字の並びは貪欲に読み切る形しか合わない)
    let i = ws_run(&s, 0);
    let e1 = num_at(&s, i)?;
    let a0 = js_number(&s[i..e1]);
    let mut j = ws_run(&s, e1);
    let mut b0 = None;
    if j < s.len() && s[j] == 0x2C {
        let k = ws_run(&s, j + 1);
        let e2 = num_at(&s, k)?;
        b0 = Some(js_number(&s[k..e2]));
        j = ws_run(&s, e2);
    }
    if j != s.len() { return None; }
    let a = a0 * unit_mm;
    let b = match b0 { Some(v) => v * unit_mm, None => a };
    if a.is_finite() && b.is_finite() && a.abs() < max_mm && b.abs() < max_mm { Some([a, b]) } else { None }
}

/// 円・円弧・楕円を折れ線 (用紙の mm) に。縦の線を引く点の番号も
fn curve_points(e: &[f64]) -> (Vec<[f64; 2]>, Vec<usize>) {
    let kind = e[0];
    let p = &e[6..];
    let (cx, cy, ax, ay, ratio, mut t0, mut t1, mut full);
    if kind == 3.0 {
        cx = p[0]; cy = p[1]; ax = p[2]; ay = p[3]; ratio = p[4]; t0 = p[5]; t1 = p[6];
        full = (t1 - t0 - PI * 2.0).abs() < 1e-9;
    } else {
        cx = p[0]; cy = p[1]; ax = p[2]; ay = 0.0; ratio = 1.0;
        if kind == 2.0 {
            t0 = p[3] * PI / 180.0; t1 = p[4] * PI / 180.0;
            if t1 <= t0 { t1 += PI * 2.0; }
            full = false;
        } else { t0 = 0.0; t1 = PI * 2.0; full = true; }
    }
    if !t0.is_finite() || !t1.is_finite() { t0 = 0.0; t1 = PI * 2.0; full = true; }
    let k = (t0 / (PI * 2.0)).floor() * PI * 2.0;
    t0 -= k; t1 -= k;
    if t1 - t0 > PI * 2.0 { t1 = t0 + PI * 2.0; }
    let n = { let c = ((t1 - t0) / ARC_STEP).ceil(); if c.is_nan() { f64::NAN } else if c > 2.0 { c } else { 2.0 } };
    let n = if n.is_nan() { 2usize } else { n as usize };   // t0・t1 は有限なので NaN にはならない
    let bx = -ay * ratio; let by = ax * ratio;
    let mut pts = Vec::with_capacity(n + 1);
    for i in 0..=n {
        let t = t0 + (t1 - t0) * i as f64 / n as f64;
        let (c, s) = (cos(t), sin(t));
        pts.push([cx + ax * c + bx * s, cy + ay * c + by * s]);
    }
    let mut marks: Vec<usize> = Vec::new();
    if !full { marks.push(0); marks.push(n); }
    let mut q = (t0 / (PI / 2.0) - 1e-9).ceil();
    while q * PI / 2.0 <= t1 + 1e-9 {
        let i = js_round((q * PI / 2.0 - t0) / (t1 - t0) * n as f64);
        if i >= 0.0 && i <= n as f64 {
            let iu = i as usize;
            if !marks.contains(&iu) && !(full && iu == n) { marks.push(iu); }
        }
        q += 1.0;
    }
    (pts, marks)
}

type V3 = [f64; 3];   // 3 次元の点か向き

/// 文字 1 つの値 (jww25dValues) → OUT_F64 [a, b] か空
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jww_25d_values(t: *const u16, n: usize, unit_mm: f64, max_mm: f64) { unsafe {
    let s: &[u16] = if n == 0 { &[] } else { std::slice::from_raw_parts(t, n) };
    crate::OUT_F64 = match values(s, unit_mm, max_mm) { Some(v) => v.to_vec(), None => Vec::new() };
}}
/// ents: 図形 (W 個ずつ)、ne は図形の数。labs: 文字 (4 個ずつ)、nl は文字の数。txt: 文字の中身 (UTF-16)。scales: レイヤの縮尺 (nlay 個)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jww_25d(ents: *const f64, ne: usize, labs: *const f64, nl: usize, txt: *const u16, nt: usize, scales: *const f64, nlay: usize, unit_mm: f64, max_mm: f64) { unsafe {
    let sl = |p: *const f64, n: usize| if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n) };
    let ents = sl(ents, ne * W);
    let labs = sl(labs, nl * 4);
    let txt: &[u16] = if nt == 0 { &[] } else { std::slice::from_raw_parts(txt, nt) };
    let scales = sl(scales, nlay);
    crate::OUT_F64 = build(ents, labs, txt, scales, unit_mm, max_mm);
}}

fn build(ents: &[f64], labs: &[f64], txt: &[u16], scales: &[f64], unit_mm: f64, max_mm: f64) -> Vec<f64> {   // 高さの文字を図形に当てて 2.5D の形を作る (入力の並びは上の説明)
    let nl = labs.len() / 4;
    if nl == 0 { return Vec::new(); }
    let nlay = scales.len();
    // 文字: レイヤごとの位置 → 値
    let mut skipped = 0.0f64;
    let mut samples: Vec<usize> = Vec::new();
    let mut sample_txt: Vec<&[u16]> = Vec::new();
    let mut labels_of: Vec<HashMap<(u64, u64), [f64; 2]>> = vec![HashMap::new(); nlay];
    let mut used = 0.0f64;
    let mut off = 0usize;
    for i in 0..nl {
        let l = &labs[i * 4..i * 4 + 4];
        let len = l[3] as usize;
        let t = &txt[off..off + len];
        off += len;
        match values(t, unit_mm, max_mm) {
            None => {
                skipped += 1.0;
                let tt = trim(t);
                if samples.len() < 5 && !sample_txt.contains(&tt) { samples.push(i); sample_txt.push(tt); }
            }
            Some(v) => {
                if l[0] >= 0.0 && (l[0] as usize) < nlay { labels_of[l[0] as usize].insert((rkey(l[1] * 1000.0), rkey(l[2] * 1000.0)), v); }
                used += 1.0;
            }
        }
    }
    // レイヤごとの図形 (出てきた順)
    let ne = ents.len() / W;
    let mut by_layer: Vec<Vec<usize>> = vec![Vec::new(); nlay];
    for i in 0..ne { let li = ents[i * W + 1] as usize; if li < nlay { by_layer[li].push(i); } }
    struct Out { li: usize, segs: Vec<[f64; 9]>, elevation: bool, labels: f64 }   // レイヤ 1 つ分の 2.5D の線 (立面か・寸法などの文字の数)
    let mut out: Vec<Out> = Vec::new();
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for (li, list) in by_layer.iter().enumerate() {
        if list.is_empty() { continue; }
        let e = |i: usize| &ents[i * W..i * W + W];
        let sc = scales[li];
        let lab = &labels_of[li];
        let at = |x: f64, y: f64| lab.get(&(rkey(x * 1000.0), rkey(y * 1000.0))).copied();
        let base = list.iter().copied().find(|&i| e(i)[0] == 0.0 && e(i)[2] == 5.0);
        let p6 = list.iter().copied().find(|&i| e(i)[0] == 4.0 && e(i)[2] == 6.0);
        let p5 = list.iter().copied().find(|&i| e(i)[0] == 4.0 && e(i)[2] == 5.0);
        let elevation = base.is_some() && p6.is_some();
        // 立面: 平面の原点 o と向き (dx, dy)、立面図の原点 q
        let mut el = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
        if let (true, Some(b), Some(p6)) = (elevation, base, p6) {
            let b = e(b);
            let (sx, sy, tx, ty) = (b[6], b[7], b[8], b[9]);
            let (ox, oy) = match p5 { Some(p) => (e(p)[6], e(p)[7]), None => (sx, sy) };
            let (fx, fy) = if hypot2(tx - ox, ty - oy) >= hypot2(sx - ox, sy - oy) { (tx, ty) } else { (sx, sy) };
            let (mut dx, mut dy) = (fx - ox, fy - oy);
            let len = { let h = hypot2(dx, dy); if h == 0.0 || h.is_nan() { 1.0 } else { h } };
            dx /= len; dy /= len;
            el = (ox, oy, dx, dy, e(p6)[6], e(p6)[7]);
        }
        let map = |x: f64, y: f64, h: f64| -> V3 {
            if elevation {
                let (ox, oy, dx, dy, qx, qy) = el;
                let u = (x - qx) * sc; let v = (y - qy) * sc;
                [ox * sc + u * dx + h * dy, oy * sc + u * dy - h * dx, v]
            } else { [x * sc, y * sc, h] }
        };
        let mut segs: Vec<[f64; 9]> = Vec::new();
        let mut seen: HashSet<[u64; 6]> = HashSet::new();
        let mut add = |a: V3, b: V3, c: [f64; 3], segs: &mut Vec<[f64; 9]>| {
            if a[0] == b[0] && a[1] == b[1] && a[2] == b[2] { return; }
            let ka = [rkey(a[0] * 10.0), rkey(a[1] * 10.0), rkey(a[2] * 10.0)];
            let kb = [rkey(b[0] * 10.0), rkey(b[1] * 10.0), rkey(b[2] * 10.0)];
            let k = if ka <= kb { [ka[0], ka[1], ka[2], kb[0], kb[1], kb[2]] } else { [kb[0], kb[1], kb[2], ka[0], ka[1], ka[2]] };
            if !seen.insert(k) { return; }
            segs.push([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
        };
        let mut n = 0.0f64;
        for &i in list {
            let g = e(i);
            let kind = g[0];
            if kind == 4.0 { continue; }
            if elevation && Some(i) == base { continue; }
            let col = [g[3], g[4], g[5]];
            if kind == 0.0 {
                let (sx, sy, tx, ty) = (g[6], g[7], g[8], g[9]);
                let (hs0, ht0) = (at(sx, sy), at(tx, ty));
                if hs0.is_some() || ht0.is_some() { n += 1.0; }
                let hs = hs0.or(ht0).unwrap_or([0.0, 0.0]);
                let ht = ht0.unwrap_or(hs);
                add(map(sx, sy, hs[0]), map(tx, ty, ht[0]), col, &mut segs);
                if hs[1] != hs[0] || ht[1] != ht[0] { add(map(sx, sy, hs[1]), map(tx, ty, ht[1]), col, &mut segs); }
                if hs[1] != hs[0] { add(map(sx, sy, hs[0]), map(sx, sy, hs[1]), col, &mut segs); }
                if ht[1] != ht[0] { add(map(tx, ty, ht[0]), map(tx, ty, ht[1]), col, &mut segs); }
            } else {
                let (cx, cy) = (g[6], g[7]);
                let h0 = at(cx, cy);
                let h = h0.unwrap_or([0.0, 0.0]);
                if h0.is_some() { n += 1.0; }
                let (pts, marks) = curve_points(g);
                let zs: Vec<f64> = if h[1] != h[0] { vec![h[0], h[1]] } else { vec![h[0]] };
                for z in zs { for i in 1..pts.len() { add(map(pts[i - 1][0], pts[i - 1][1], z), map(pts[i][0], pts[i][1], z), col, &mut segs); } }
                if h[1] != h[0] { for &i in &marks { add(map(pts[i][0], pts[i][1], h[0]), map(pts[i][0], pts[i][1], h[1]), col, &mut segs); } }
            }
        }
        if segs.is_empty() { continue; }
        for s in &segs { for k in [0usize, 3] { x0 = js_min(x0, s[k]); x1 = js_max(x1, s[k]); y0 = js_min(y0, s[k + 1]); y1 = js_max(y1, s[k + 1]); } }
        out.push(Out { li, segs, elevation, labels: n });
    }
    if out.is_empty() { return Vec::new(); }
    let ox = (x0 + x1) / 2.0; let oy = (y0 + y1) / 2.0;
    let mut r: Vec<f64> = vec![out.len() as f64, ox / 1000.0, oy / 1000.0, used, skipped, samples.len() as f64];
    r.extend(samples.iter().map(|&i| i as f64));
    for l in &out {
        r.extend([l.li as f64, if l.elevation { 1.0 } else { 0.0 }, l.labels, l.segs.len() as f64]);
        for s in &l.segs {
            r.extend([(s[0] - ox) / 1000.0, (s[1] - oy) / 1000.0, s[2] / 1000.0, (s[3] - ox) / 1000.0, (s[4] - oy) / 1000.0, s[5] / 1000.0, s[6], s[7], s[8]]);
        }
    }
    r
}
