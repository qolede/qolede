// 【追加 0.10943】LandXML の平面線形 (src/app/formats/landxml/landxml-draw.ts の前の Read.coordGeom・clothoidPoints・Read.piPlan と、
// Read.model・Thumb.collect の線形の点の選び方・測点の距離 (cum・total)。0.10871 までは TypeScript。tests/unit/ref/landxml-draw-ts.ts に凍結)。
// 文書の木 (DOMParser) を辿るのは JS に残す。JS は CoordGeom の Line・Curve・Spiral・IrregularLine (Chain の中も文書の順) の
// 要素の文字 (Start・End・Center・PI の textContent と属性) を NUL で区切って並べ、lx_plan に渡す。
// 数は JS の nums (trim・/[\s,]+/ で分け・Number) と同じに読む。三角関数・atan2・hypot は JS の Math を呼ぶ (1 ビットも違わないように)。
//
// 入力 (NUL 区切りの字): 線形の length 属性, CoordGeom があるか ("1"/"0"), 要素の並び, ["P", 交点の数, 交点の PI の字…]
//   要素: "L" 始, 終 / "C" 始, 終, 中心, rot / "S" 始, 終, PI, spiType, radiusStart, radiusEnd, length, rot, Property A の value /
//         "I" 始, 終, PntList2D の数, その字…   (属性の無いものは空の字。JS の null と空の字は、ここではどれも同じ値になる)
// 出力 (OUT_F64): 交点で描いたか (1/0), 点の数 n, (東, 北) × n, 測点の距離 × n, 長さ
// 戻り値: 0 = 済み、1 = 交点の並びが要る (JS が "P" の部を足して呼び直す)
use crate::base::jsnum::{js_number, ws_len, ws_len_back};
use crate::OUT_F64;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
}
fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin (結果を JS と同じにするため JS 側を呼ぶ)
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos (結果を JS と同じにするため JS 側を呼ぶ)
fn hypot(a: f64, b: f64) -> f64 { unsafe { js_hypot(a, b) } }   // JS の Math.hypot (結果を JS と同じにするため JS 側を呼ぶ)
const PI: f64 = std::f64::consts::PI;
type P2 = [f64; 2];   // 平面の点

/// JS の Math.min・Math.max (NaN を通す)
fn jmin(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a < b || (a == b && a.is_sign_negative()) { a } else { b } }
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b || (a == b && b.is_sign_negative()) { a } else { b } }   // JS の Math.max (NaN は NaN、+0 は -0 より大きい)

/// s.trim() (JS の空白)
pub(crate) fn trim(s: &[u8]) -> &[u8] {
    let (mut a, mut b) = (0, s.len());
    loop { let n = if a < b { ws_len(&s[..b], a) } else { 0 }; if n == 0 { break; } a += n; }
    loop { let n = if b > a { ws_len_back(&s[..b], b) } else { 0 }; if n == 0 { break; } b -= n; }
    &s[a..b]
}
/// Number(s) (前後の JS の空白を除く。空は 0)
pub(crate) fn number(s: &[u8]) -> f64 {
    let t = trim(s);
    // 中に空白が残れば NaN (js_number は空白を含まない字句を前提にする)
    let mut i = 0;
    while i < t.len() { if ws_len(t, i) > 0 { return f64::NAN; } i += 1; }
    js_number(t)
}
/// (t || '').trim().split(/[\s,]+/).filter(Boolean).map(Number)
pub(crate) fn nums(s: &[u8], out: &mut Vec<f64>) {
    out.clear();
    let mut i = 0;
    let mut st = 0;
    while i < s.len() {
        let n = if s[i] == b',' { 1 } else { ws_len(s, i) };
        if n > 0 { if i > st { out.push(js_number(&s[st..i])); } i += n; st = i; } else { i += 1; }
    }
    if s.len() > st { out.push(js_number(&s[st..])); }
}
fn fin(v: f64) -> bool { v.is_finite() }   // 有限の数か

struct Rd<'a> { f: Vec<&'a [u8]>, i: usize, abs: f64, a: Vec<f64> }   // 区切った欄を順に読む読み手 (abs は座標の大きさの上限、a は作業用の置き場)
impl<'a> Rd<'a> {
    fn next(&mut self) -> &'a [u8] { let v = self.f.get(self.i).copied().unwrap_or(&[]); self.i += 1; v }   // 次の欄 (足りなければ空) を返す
    fn crd(&self, v: f64) -> bool { fin(v) && v.abs() <= self.abs }   // 座標として使える数か (有限で上限まで)
    /// pEN: 「北 東」の並びを [東, 北] に
    fn pen(&mut self, s: &[u8]) -> Option<P2> {
        let mut a = std::mem::take(&mut self.a);
        nums(s, &mut a);
        let r = if a.len() >= 2 && self.crd(a[0]) && self.crd(a[1]) { Some([a[1], a[0]]) } else { None };
        self.a = a;
        r
    }
}

fn push(out: &mut Vec<P2>, p: P2) { if out.last().is_none_or(|l| l[0] != p[0] || l[1] != p[1]) { out.push(p); } }   // 直前と同じ点でなければ足す

/// radiusOf: 無い・空・inf… は無限大、0 や数でないものは NaN
fn radius_of(v: &[u8]) -> f64 {
    let t = trim(v);
    if t.is_empty() || (t.len() >= 3 && t[..3].eq_ignore_ascii_case(b"inf")) { return f64::INFINITY; }
    let r = number(v);
    if fin(r) && r != 0.0 { r.abs() } else { f64::NAN }
}
fn lower(v: &[u8]) -> String { String::from_utf8_lossy(v).to_lowercase() }   // UTF-8 のバイト列を小文字の文字列にする

/// clothoidPoints: 緩和曲線 (クロソイド) の点の並び。クロソイドでない・食い違うときは None
#[allow(clippy::too_many_arguments)]
fn clothoid(spi_type: &[u8], r_start: &[u8], r_end: &[u8], length: &[u8], rot: &[u8], a_val: &[u8], s: P2, pi: P2, e: P2) -> Option<Vec<P2>> {
    let ty = if spi_type.is_empty() { "clothoid".to_string() } else { lower(spi_type) };
    if ty != "clothoid" { return None; }
    let (rs, re) = (radius_of(r_start), radius_of(r_end));
    if rs.is_nan() || re.is_nan() || (rs == f64::INFINITY && re == f64::INFINITY) { return None; }
    let mut l = number(length);
    if !(l > 0.0) {
        let a = if a_val.is_empty() { f64::NAN } else { number(a_val) };
        let r = if rs == f64::INFINITY { re } else if re == f64::INFINITY { rs } else { f64::NAN };
        if !(a > 0.0) || !(r > 0.0) { return None; }
        l = a * a / r;
    }
    let rot = lower(rot);
    if rot != "cw" && rot != "ccw" { return None; }
    let sg = if rot == "ccw" { 1.0 } else { -1.0 };
    let k0 = if rs == f64::INFINITY { 0.0 } else { 1.0 / rs };
    let k1 = if re == f64::INFINITY { 0.0 } else { 1.0 / re };
    let th0 = atan2(pi[1] - s[1], pi[0] - s[0]);
    if !(hypot(pi[0] - s[0], pi[1] - s[1]) > 0.0) { return None; }
    let theta = |u: f64| th0 + sg * (k0 * u + (k1 - k0) * u * u / (2.0 * l));
    let turn = (theta(l) - th0).abs();
    let n = jmin(64.0, jmax(12.0, (turn / (PI / 72.0)).ceil()));
    const SUB: usize = 8;
    let mut pts: Vec<P2> = Vec::new();
    let (mut x, mut y) = (s[0], s[1]);
    let mut i = 1.0;
    while i <= n {
        let a = l * (i - 1.0) / n;
        let b = l * i / n;
        let h = (b - a) / SUB as f64;
        let (mut sx, mut sy) = (0.0, 0.0);
        for j in 0..=SUB {
            let w = if j == 0 || j == SUB { 1.0 } else if j % 2 == 1 { 4.0 } else { 2.0 };
            let t = theta(a + h * j as f64);
            sx += w * cos(t);
            sy += w * sin(t);
        }
        x += sx * h / 3.0;
        y += sy * h / 3.0;
        pts.push([x, y]);
        i += 1.0;
    }
    let (dx, dy) = (e[0] - x, e[1] - y);
    if hypot(dx, dy) > l * 0.02 + 0.02 { return None; }
    pts.pop();
    Some(pts.iter().enumerate().map(|(i, p)| [p[0] + dx * (i as f64 + 1.0) / n, p[1] + dy * (i as f64 + 1.0) / n]).collect())
}

/// 前の TS の Read.coordGeom: 要素の並びを点の並びにする (円弧は 5 度ごと、緩和曲線はクロソイドか 2 次曲線で 12 分割)
fn coord_geom(rd: &mut Rd) -> Vec<P2> {
    let mut out: Vec<P2> = Vec::new();
    loop {
        let kind = rd.next();
        if kind.is_empty() || kind == b"P" { rd.i -= 1; break; }
        let (st, en) = (rd.next(), rd.next());
        let (s, e) = (rd.pen(st), rd.pen(en));
        match kind {
            b"L" => if let (Some(s), Some(e)) = (s, e) { push(&mut out, s); push(&mut out, e); },
            b"C" => {
                let (cen, rot) = (rd.next(), rd.next());
                let (Some(s), Some(e)) = (s, e) else { continue };
                let m = rd.pen(cen);
                push(&mut out, s);
                if let Some(m) = m {
                    let cw = lower(rot) == "cw";
                    let a0 = atan2(s[1] - m[1], s[0] - m[0]);
                    let mut a1 = atan2(e[1] - m[1], e[0] - m[0]);
                    if cw { while a1 > a0 { a1 -= 2.0 * PI; } } else { while a1 < a0 { a1 += 2.0 * PI; } }
                    let r = hypot(s[0] - m[0], s[1] - m[1]);
                    let n = jmax(2.0, ((a1 - a0).abs() / (PI / 36.0)).ceil());
                    let mut i = 1.0;
                    while i < n { let a = a0 + (a1 - a0) * i / n; push(&mut out, [m[0] + r * cos(a), m[1] + r * sin(a)]); i += 1.0; }
                }
                push(&mut out, e);
            }
            b"S" => {
                let (pit, ty, rs, re, len, rot, av) = (rd.next(), rd.next(), rd.next(), rd.next(), rd.next(), rd.next(), rd.next());
                let (Some(s), Some(e)) = (s, e) else { continue };
                let pi = rd.pen(pit);
                push(&mut out, s);
                let cl = pi.and_then(|pi| clothoid(ty, rs, re, len, rot, av, s, pi, e));
                if let Some(cl) = cl { for p in cl { push(&mut out, p); } } else if let Some(pi) = pi {
                    for i in 1..12 {
                        let t = i as f64 / 12.0;
                        let u = 1.0 - t;
                        push(&mut out, [u * u * s[0] + 2.0 * u * t * pi[0] + t * t * e[0], u * u * s[1] + 2.0 * u * t * pi[1] + t * t * e[1]]);
                    }
                }
                push(&mut out, e);
            }
            b"I" => {
                let cnt = number(rd.next()) as usize;
                if let Some(s) = s { push(&mut out, s); }
                let mut a = Vec::new();
                for _ in 0..cnt {
                    nums(rd.next(), &mut a);
                    let mut i = 0;
                    while i + 1 < a.len() { if rd.crd(a[i]) && rd.crd(a[i + 1]) { push(&mut out, [a[i + 1], a[i]]); } i += 2; }
                }
                if let Some(e) = e { push(&mut out, e); }
            }
            _ => {}
        }
    }
    out
}

/// 平面線形の点と測点の距離。mode 0 = 図 (Read.model)、1 = 縮小画像 (Thumb.collect)。abs = LANDXML_COORD_ABS
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lx_plan(p: *const u8, n: usize, mode: u32, abs: f64) -> u32 { unsafe {
    let src = std::slice::from_raw_parts(p, n);
    let mut rd = Rd { f: src.split(|&c| c == 0).collect(), i: 0, abs, a: Vec::new() };
    let length = rd.next();
    let has_cg = rd.next() == b"1";
    let mut plan = if has_cg { coord_geom(&mut rd) } else { Vec::new() };
    let mut used_pi = false;
    if plan.len() < 2 {
        if rd.next() != b"P" { return 1; }
        let cnt = number(rd.next()) as usize;
        let mut pi = Vec::new();
        for _ in 0..cnt { let t = rd.next(); if let Some(q) = rd.pen(t) { pi.push(q); } }
        if mode == 1 || pi.len() >= 2 { plan = pi; used_pi = mode == 0; }
    }
    let mut cum = vec![0.0; plan.len().max(1)];
    for i in 1..plan.len() { cum[i] = cum[i - 1] + hypot(plan[i][0] - plan[i - 1][0], plan[i][1] - plan[i - 1][1]); }
    let mut total = if plan.is_empty() { 0.0 } else { cum[plan.len() - 1] };
    if mode == 0 {
        let len = number(length);
        if fin(len) && len > 0.0 && total > 0.0 && (len - total).abs() / len < 0.2 {
            let k = len / total;
            for c in cum.iter_mut() { *c *= k; }
            total = len;
        }
    }
    let mut out = Vec::with_capacity(3 + plan.len() * 3);
    out.push(used_pi as u32 as f64);
    out.push(plan.len() as f64);
    for q in &plan { out.push(q[0]); out.push(q[1]); }
    out.extend_from_slice(&cum);
    out.push(total);
    OUT_F64 = out;
    0
}}

/// clothoidPoints だけ (試験と、緩和曲線 1 つを見るとき)。入力は spiType, radiusStart, radiusEnd, length, rot, Property A の value を NUL で区切った字。
/// 点は OUT_F64 に (東, 北) の並び。クロソイドにできなければ 1
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn lx_clothoid(p: *const u8, n: usize, sx: f64, sy: f64, px: f64, py: f64, ex: f64, ey: f64) -> u32 { unsafe {
    let src = std::slice::from_raw_parts(p, n);
    let f: Vec<&[u8]> = src.split(|&c| c == 0).collect();
    let g = |i: usize| f.get(i).copied().unwrap_or(&[]);
    match clothoid(g(0), g(1), g(2), g(3), g(4), g(5), [sx, sy], [px, py], [ex, ey]) {
        Some(pts) => { OUT_F64 = pts.iter().flat_map(|q| [q[0], q[1]]).collect(); 0 }
        None => { OUT_F64 = Vec::new(); 1 }
    }
}}
