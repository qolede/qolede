// 【追加 0.11257】図面で測る・文字を探す所の計算 (src/cad-engine/common/measure.ts の collectSnaps の点の組み立て・textFrame・plainMtext・findTexts・
// polyLength・polyArea・fmtLen・fmtArea・fmtSigned・fmtAngle・scaleLabel)。0.11256 までの TypeScript は tests/unit/ref/cad-measure-11257-ts.ts に凍結し、
// wasm-kernels-11257 が比べる。図形の物 (CadLine など) から数を取り出すのは TypeScript、数から点・枠・文字・書式を作るのは Rust。
// 三角関数は JS の Math.cos・Math.sin・Math.atan2 を呼ぶ (部品の外から渡す js_cos など。V8 と同じ値)。
// 数の見た目 (toLocaleString('ja-JP')) は最短の 10 進の桁を、半分は大きい方へ丸める (ICU と同じ)。
use crate::base::jsutil::{js_num_str, js_trim, js_ws, js_sort_by};
use crate::office::common::numfmt::to_precision;
use crate::{bytes, set_result, OUT_F64};

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
    fn js_sin(a: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(a: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
}
fn jcos(a: f64) -> f64 { unsafe { js_cos(a) } }   // JS の Math.cos・Math.sin・Math.atan2 を呼ぶ (V8 と同じ値にするため)
fn jsin(a: f64) -> f64 { unsafe { js_sin(a) } }   // JS の Math.sin (結果を JS と同じにするため JS 側を呼ぶ)
fn jatan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn hyp(a: f64, b: f64) -> f64 { unsafe { js_hypot(a, b) } }   // JS の Math.hypot (結果を JS と同じにするため JS 側を呼ぶ)
#[inline]
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a >= b { a } else { b } }   // JS の Math.max (NaN は NaN)
fn jround(x: f64) -> f64 { if !x.is_finite() { return x; } let r = x.floor(); if x - r >= 0.5 { r + 1.0 } else { r } }   // JS の Math.round
fn truthy(x: f64) -> bool { x != 0.0 && !x.is_nan() }   // JS の真偽 (0・NaN は偽)
fn or(x: f64, d: f64) -> f64 { if truthy(x) { x } else { d } }   // x が 0 や NaN なら既定値 d にする
unsafe fn f64s<'a>(p: *const f64, n: usize) -> &'a [f64] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS から渡された (位置, 個数) を数の並びとして見る

// ---- 吸い付く点 ----
const END: f64 = 0.0; const MID: f64 = 1.0; const CENTER: f64 = 2.0; const VERTEX: f64 = 3.0; const NODE: f64 = 4.0; const QUAD: f64 = 6.0; const BASE: f64 = 8.0; const DIM: f64 = 9.0;
/// 図形ごとの数の並び [種類, 倍率 f, …] から吸い付く点を作る。種類 0 = 数えるだけ (隠れた図形・点の無い図形)、1 線 (ax ay bx by)、
/// 2 折れ線 (閉じか, 頂点の数, 頂点ごとに x y 丸みの有無)、3 円弧 (cx cy sx sy tx ty r a0 a1 時計回りか)、4 円 (cx cy r)、5 点 (x y)、
/// 6 楕円 (cx cy mx my 比 開始 終わり)、7 スプライン (閉じか, 通る点の数, 点…, 近似点の数, 点…)、8 SOLID (4 点)、9 ハッチング (点の数, 点…)、
/// 10 文字の基点 (x y)、11 寸法 (有無 3 つ, 点…)。F64 = [切り詰めたか, 点ごとに (x, y, 種類, f)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_snaps(p: *const f64, n: usize, max: f64) { unsafe {
    let g = f64s(p, n);
    let mut out: Vec<f64> = vec![0.0];
    let add = |out: &mut Vec<f64>, x: f64, y: f64, k: f64, f: f64| { if x.is_finite() && y.is_finite() { out.extend_from_slice(&[x, y, k, f]); } };
    let mut i = 0usize;
    while i < g.len() {
        if ((out.len() - 1) / 4) as f64 >= max { out[0] = 1.0; OUT_F64 = out; return; }
        let (kind, f) = (g[i] as i32, g[i + 1]);
        i += 2;
        match kind {
            1 => { let (ax, ay, bx, by) = (g[i], g[i + 1], g[i + 2], g[i + 3]); i += 4; add(&mut out, ax, ay, END, f); add(&mut out, bx, by, END, f); add(&mut out, (ax + bx) / 2.0, (ay + by) / 2.0, MID, f); }
            2 => {
                let closed = g[i] != 0.0; let nv = g[i + 1] as usize; i += 2;
                let v = &g[i..i + nv * 3]; i += nv * 3;
                for j in 0..nv {
                    let (x, y, bulge) = (v[j * 3], v[j * 3 + 1], v[j * 3 + 2] != 0.0);
                    add(&mut out, x, y, if j == 0 || j == nv - 1 { END } else { VERTEX }, f);
                    let nx = if j + 1 < nv { Some(j + 1) } else if closed { Some(0) } else { None };
                    if let Some(q) = nx && !bulge { add(&mut out, (x + v[q * 3]) / 2.0, (y + v[q * 3 + 1]) / 2.0, MID, f); }
                }
            }
            3 => {
                let (cx, cy, sx, sy, tx, ty, r, a0, a1, cw) = (g[i], g[i + 1], g[i + 2], g[i + 3], g[i + 4], g[i + 5], g[i + 6], g[i + 7], g[i + 8], g[i + 9] != 0.0);
                i += 10;
                add(&mut out, cx, cy, CENTER, f); add(&mut out, sx, sy, END, f); add(&mut out, tx, ty, END, f);
                let mut sw = if cw { a0 - a1 } else { a1 - a0 };
                sw = ((sw % 360.0) + 360.0) % 360.0;
                if !truthy(sw) { sw = 360.0; }
                let dir = if cw { -1.0 } else { 1.0 };
                let am = (a0 + dir * sw / 2.0) * std::f64::consts::PI / 180.0;
                add(&mut out, cx + r * jcos(am), cy + r * jsin(am), MID, f);
                let mut q = 0.0;
                while q < 360.0 {
                    let rel = ((dir * (q - a0)) % 360.0 + 360.0) % 360.0;
                    if rel > 1e-9 && rel < sw - 1e-9 { add(&mut out, cx + r * jcos(q * std::f64::consts::PI / 180.0), cy + r * jsin(q * std::f64::consts::PI / 180.0), QUAD, f); }
                    q += 90.0;
                }
            }
            4 => { let (cx, cy, r) = (g[i], g[i + 1], g[i + 2]); i += 3; add(&mut out, cx, cy, CENTER, f); add(&mut out, cx + r, cy, QUAD, f); add(&mut out, cx, cy + r, QUAD, f); add(&mut out, cx - r, cy, QUAD, f); add(&mut out, cx, cy - r, QUAD, f); }
            5 => { let (x, y) = (g[i], g[i + 1]); i += 2; add(&mut out, x, y, NODE, f); }
            6 => {
                let (cx, cy, mx, my, k, s0, mut s1) = (g[i], g[i + 1], g[i + 2], g[i + 3], g[i + 4], g[i + 5], g[i + 6]);
                i += 7;
                let tau = std::f64::consts::PI * 2.0;
                if !(s1 > s0) { s1 += tau; }
                let full = s1 - s0 >= tau - 1e-9;
                let at = |t: f64| (cx + mx * jcos(t) - my * k * jsin(t), cy + my * jcos(t) + mx * k * jsin(t));
                add(&mut out, cx, cy, CENTER, f);
                for q in 0..4 {
                    let t = q as f64 * std::f64::consts::PI / 2.0;
                    let rel = ((t - s0) % tau + tau) % tau;
                    if full || (rel > 1e-9 && rel < s1 - s0 - 1e-9) { let (x, y) = at(t); add(&mut out, x, y, QUAD, f); }
                }
                if !full { let (ax, ay) = at(s0); let (bx, by) = at(s1); add(&mut out, ax, ay, END, f); add(&mut out, bx, by, END, f); }
            }
            7 => {
                let closed = g[i] != 0.0; let ne = g[i + 1] as usize; i += 2;
                let ev = &g[i..i + ne * 2]; i += ne * 2;
                let nf = g[i] as usize; i += 1;
                let fit = &g[i..i + nf * 2]; i += nf * 2;
                if ne > 0 { add(&mut out, ev[0], ev[1], END, f); if !closed { add(&mut out, ev[ne * 2 - 2], ev[ne * 2 - 1], END, f); } }
                for j in 0..nf { add(&mut out, fit[j * 2], fit[j * 2 + 1], VERTEX, f); }
            }
            8 => { for j in 0..4 { add(&mut out, g[i + j * 2], g[i + j * 2 + 1], VERTEX, f); } i += 8; }
            9 => { let np = g[i] as usize; i += 1; for j in 0..np { add(&mut out, g[i + j * 2], g[i + j * 2 + 1], VERTEX, f); } i += np * 2; }
            10 => { let (x, y) = (g[i], g[i + 1]); i += 2; add(&mut out, x, y, BASE, f); }
            11 => { let has = [g[i] != 0.0, g[i + 1] != 0.0, g[i + 2] != 0.0]; i += 3; for j in 0..3 { if has[j] { add(&mut out, g[i + j * 2], g[i + j * 2 + 1], DIM, f); } } i += 6; }
            _ => {}
        }
    }
    OUT_F64 = out;
}}

// ---- 文字の枠 ----
fn half_width(c: u32) -> bool { c < 0x1100 || (0xff61..=0xff9f).contains(&c) }   // 半角の幅で描く字か (半角カナを含む)
/// 先頭 400 の UTF-16 の符号の中の字の数 (半角 0.5・全角 1)
fn units(s: &str) -> f64 {
    let u: Vec<u16> = s.encode_utf16().take(400).collect();
    let mut t = 0.0; let mut i = 0;
    while i < u.len() {
        let c = u[i] as u32;
        if (0xd800..0xdc00).contains(&c) && i + 1 < u.len() && (0xdc00..0xe000).contains(&(u[i + 1] as u32)) { t += 1.0; i += 2; continue; }
        t += if half_width(c) { 0.5 } else { 1.0 };
        i += 1;
    }
    t
}
/// 文字 1 つの数の並び (20 個): 文字か MTEXT か (1 = MTEXT)・高さ・基点の有無・x・y・角度・ap・行間 (無ければ 0)・ha・va・wf・fitW・縦書きか・
/// 揃えの点の有無・x・y・描く基点 x・y・(予備 2 個)。plain は枠に使う文字 (MTEXT は plainText())。左下・右下・右上・左上の順の 8 個、無ければ None
fn frame(a: &[f64], plain: &str) -> Option<[f64; 8]> {
    let h = a[1].abs();
    let h = if h.is_nan() { 0.0 } else { h };
    if !(h > 0.0) || a[2] == 0.0 { return None; }
    let is_m = a[0] != 0.0;
    let lines: Vec<&str> = plain.split('\n').collect();
    let max_u = lines.iter().fold(0.5, |m, l| jmax(m, units(l)));
    let (mut px, mut py) = (a[3], a[4]);
    let mut rot = or(a[5], 0.0);
    let (mut u0, mut u1, mut v0, mut v1) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    if is_m {
        let ap = or(a[6], 1.0);
        let h_ap = if ap % 3.0 == 0.0 { 3.0 } else { ap % 3.0 };
        let v_ap = ((ap - 1.0) / 3.0).floor();
        let w = max_u * h;
        let tot = h * or(a[7], 1.2) * lines.len() as f64;
        u0 = if h_ap == 2.0 { -w / 2.0 } else if h_ap == 3.0 { -w } else { 0.0 }; u1 = u0 + w;
        v1 = if v_ap == 0.0 { 0.0 } else if v_ap == 1.0 { tot / 2.0 } else { tot }; v0 = v1 - tot;
    } else {
        let ha = or(a[8], 0.0);
        let va = if ha == 4.0 { 2.0 } else { or(a[9], 0.0) };
        let wf = if a[10] > 0.0 && a[10].is_finite() { a[10] } else { 1.0 };
        let fit = if a[11].is_finite() && a[11] > 0.0 { a[11].abs() } else { 0.0 };
        let is_vert = a[12] != 0.0;
        if (ha == 3.0 || ha == 5.0) && a[13] != 0.0 && !is_vert {
            let (dx, dy) = (a[14] - a[3], a[15] - a[4]);
            let l = hyp(dx, dy);
            if l > 0.0 { rot = jatan2(dy, dx) * 180.0 / std::f64::consts::PI; u1 = l; v0 = -0.2 * h; v1 = h; }
        }
        if !truthy(u1) {
            px = a[16]; py = a[17];
            if is_vert && lines.len() <= 1 {
                let t = if truthy(fit) { fit } else { units(lines[0]) * h };
                u0 = if ha == 0.0 { 0.0 } else if ha == 2.0 { -h } else { -h / 2.0 }; u1 = u0 + h;
                v0 = if va == 3.0 { -t } else if va == 2.0 { -t / 2.0 } else { 0.0 }; v1 = v0 + t;
            } else {
                let w = (if truthy(fit) && lines.len() <= 1 { fit } else { max_u * h }) * wf;
                u0 = if ha == 1.0 || ha == 4.0 { -w / 2.0 } else if ha == 2.0 { -w } else { 0.0 }; u1 = u0 + w;
                if lines.len() <= 1 {
                    v0 = if va == 1.0 { 0.0 } else if va == 2.0 { -h / 2.0 } else if va == 3.0 { -h } else { -0.2 * h };
                    v1 = v0 + if va == 0.0 { 1.2 * h } else { h };
                } else {
                    let lh = h * 1.2; let tot = lh * (lines.len() - 1) as f64;
                    let first = if va == 1.0 { tot } else if va == 2.0 { tot / 2.0 } else { 0.0 };
                    v1 = first + h; v0 = first - tot - 0.2 * h;
                }
            }
        }
    }
    let ang = rot * std::f64::consts::PI / 180.0;
    let (c, s) = (jcos(ang), jsin(ang));
    let mut out = [0.0; 8];
    for (k, (u, v)) in [(u0, v0), (u1, v0), (u1, v1), (u0, v1)].iter().enumerate() { out[k * 2] = px + u * c - v * s; out[k * 2 + 1] = py + u * s + v * c; }
    Some(out)
}
/// 文字の枠 (textFrame) を 1 つ。a は 20 個の数、plain は枠に使う文字。F64 = [枠があるか (1・0), 8 個の座標]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_text_frame(a: *const f64, p: *const u8, n: usize) { unsafe {
    let a = f64s(a, 20);
    let s = String::from_utf8_lossy(bytes(p, n)).into_owned();
    OUT_F64 = match frame(a, &s) { Some(b) => { let mut v = vec![1.0]; v.extend_from_slice(&b); v } None => vec![0.0; 9] };
}}

/// 【追加 0.12243】文字の枠をまとめて (textFrames)。a は文字ごとに 20 個の数 (cad_text_frame と同じ)、p は枠に使う文字を NUL でつないだもの。
/// F64 = 文字ごとに [枠があるか (1・0), 8 個の座標]。1 つずつ cad_text_frame を呼ぶのと同じ値 (文字の多い図面で「測る・探す」を開くのが速い)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_text_frames(a: *const f64, n: usize, p: *const u8, sn: usize) { unsafe {
    let a = f64s(a, n);
    let s = String::from_utf8_lossy(bytes(p, sn)).into_owned();
    let mut parts = s.split('\0');
    let mut out = Vec::with_capacity(n / 20 * 9);
    for k in 0..n / 20 {
        match frame(&a[k * 20..k * 20 + 20], parts.next().unwrap_or("")) { Some(b) => { out.push(1.0); out.extend_from_slice(&b); } None => out.extend_from_slice(&[0.0; 9]) }
    }
    OUT_F64 = out;
}}

/// MTEXT の書式 (\P・\f…;・{} など) を外した文字 (plainMtext)
fn plain_mtext(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let sp = |ch: char| ch == '\u{2028}' || ch == '\u{2029}' || ch == '\n' || ch == '\r';
    // 1〜3: \P \p → ' '、\X…; → ''、\~ → ' ' (順に)
    let mut a: Vec<char> = Vec::new();
    let mut i = 0;
    while i < c.len() { if c[i] == '\\' && i + 1 < c.len() && (c[i + 1] == 'P' || c[i + 1] == 'p') { a.push(' '); i += 2; } else { a.push(c[i]); i += 1; } }
    let mut b: Vec<char> = Vec::new();
    i = 0;
    while i < a.len() {
        if a[i] == '\\' && i + 1 < a.len() && a[i + 1].is_ascii_alphabetic() {
            let mut j = i + 2;
            while j < a.len() && !matches!(a[j], ';' | '\\' | '{' | '}') { j += 1; }
            if j < a.len() && a[j] == ';' { i = j + 1; continue; }
        }
        b.push(a[i]); i += 1;
    }
    let mut d: Vec<char> = Vec::new();
    i = 0;
    while i < b.len() { if b[i] == '\\' && i + 1 < b.len() && b[i + 1] == '~' { d.push(' '); i += 2; } else { d.push(b[i]); i += 1; } }
    let mut e: Vec<char> = Vec::new();
    i = 0;
    while i < d.len() { if d[i] == '\\' && i + 1 < d.len() && !sp(d[i + 1]) { e.push(d[i + 1]); i += 2; } else { e.push(d[i]); i += 1; } }
    let f: String = e.into_iter().filter(|&ch| ch != '{' && ch != '}').collect();
    // \s+ → ' ' と trim
    let mut out = String::new();
    let mut ws = false;
    for ch in f.chars() { if js_ws(ch) { ws = true; } else { if ws { out.push(' '); ws = false; } out.push(ch); } }
    if ws { out.push(' '); }
    js_trim(&out).to_string()
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_plain_mtext(p: *const u8, n: usize) { unsafe { set_result(plain_mtext(&String::from_utf8_lossy(bytes(p, n))).into_bytes()); }}   // MTEXT の書式の印を除いた文字を結果に出す

/// 文字を集める (collectTexts の枠と文字)。a は文字ごとに 20 個の数、strs は NUL でつなぐ (文字ごとに 元の文字・枠に使う文字)。
/// F64 = [残した数, 残した文字ごとに (元の番号, 8 個の座標)]、RESULT = 残した文字ごとの text を NUL でつないだもの
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_texts(a: *const f64, n: usize, p: *const u8, sn: usize, max: f64) { unsafe {
    let a = f64s(a, n);
    let s = String::from_utf8_lossy(bytes(p, sn)).into_owned();
    let parts: Vec<&str> = s.split('\0').collect();
    let mut out = vec![0.0];
    let mut texts: Vec<String> = Vec::new();
    for k in 0..n / 20 {
        if out[0] >= max { break; }
        let r = &a[k * 20..k * 20 + 20];
        let raw = parts.get(k * 2).copied().unwrap_or("");
        let plain = parts.get(k * 2 + 1).copied().unwrap_or("");
        let text = if r[0] != 0.0 { plain_mtext(raw) } else { raw.to_string() };
        if js_trim(&text).is_empty() { continue; }
        if let Some(b) = frame(r, plain) { out[0] += 1.0; out.push(k as f64); out.extend_from_slice(&b); texts.push(text); }
    }
    OUT_F64 = out;
    set_result(texts.join("\0").into_bytes());
}}

/// 探す文字に当たる文字の番号を、上から下・左から右の順に (findTexts)。texts は NUL でつなぐ、ys・xs は文字ごとの y・x。F64 = 番号の並び
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_find_texts(p: *const u8, sn: usize, ys: *const f64, xs: *const f64, n: usize, q: *const u8, qn: usize) { unsafe {
    use unicode_normalization::UnicodeNormalization;
    let norm = |s: &str| -> String { s.nfkc().collect::<String>().to_lowercase().chars().filter(|&c| !js_ws(c)).collect() };
    let key = norm(&String::from_utf8_lossy(bytes(q, qn)));
    if key.is_empty() { OUT_F64 = Vec::new(); return; }
    let s = String::from_utf8_lossy(bytes(p, sn)).into_owned();
    let (ys, xs) = (f64s(ys, n), f64s(xs, n));
    let mut hit: Vec<usize> = s.split('\0').enumerate().take(n).filter(|(_, t)| norm(t).contains(&key)).map(|(i, _)| i).collect();
    js_sort_by(&mut hit, |a, b| { let d = ys[b] - ys[a]; if truthy(d) { d } else { xs[a] - xs[b] } });
    OUT_F64 = hit.into_iter().map(|i| i as f64).collect();
}}

/// 折れ線の長さ・多角形の面積 (polyLength・polyArea)。xy は x, y の並び。F64 = [長さ, 面積]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_poly(p: *const f64, n: usize) { unsafe {
    let g = f64s(p, n * 2);
    let mut len = 0.0;
    for i in 1..n { len += hyp(g[i * 2] - g[i * 2 - 2], g[i * 2 + 1] - g[i * 2 - 1]); }
    let mut area = 0.0;
    if n >= 3 { let mut s = 0.0; for i in 0..n { let j = (i + 1) % n; s += g[i * 2] * g[j * 2 + 1] - g[j * 2] * g[i * 2 + 1]; } area = s.abs() / 2.0; }
    OUT_F64 = vec![len, area];
}}

// ---- 書式 ----
fn group3(s: &str) -> String {   // 数字の並びに 3 桁ごとの , を入れる
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() { if i > 0 && (s.len() - i).is_multiple_of(3) { out.push(','); } out.push(c); }
    out
}
/// (x).toLocaleString('ja-JP', { minimumFractionDigits: minf, maximumFractionDigits: maxf })
pub(crate) fn ja_fmt(x: f64, minf: usize, maxf: usize) -> String {
    if x.is_nan() { return "NaN".into(); }
    if x.is_infinite() { return if x < 0.0 { "-∞".into() } else { "∞".into() }; }
    // 【修正 0.11946】1e11 以上は {} の最後の桁が JS の桁と違うことがある (…584.25 を JS は …584.2、{} は …584.3) ので、JS と同じ桁の js_num_str で
    let t = if (1e11..1e21).contains(&x.abs()) { crate::base::jsutil::js_num_str(x.abs()) } else { format!("{}", x.abs()) };
    let (ip, fp) = t.split_once('.').unwrap_or((&t, ""));
    let mut digits: Vec<u8> = ip.bytes().chain(fp.bytes().take(maxf)).collect();
    let mut ilen = ip.len();
    let fb: Vec<u8> = fp.bytes().collect();
    if fb.len() > maxf && fb[maxf] >= b'5' {
        let mut k = digits.len();
        loop { if k == 0 { digits.insert(0, b'1'); ilen += 1; break; } k -= 1; if digits[k] == b'9' { digits[k] = b'0'; } else { digits[k] += 1; break; } }
    }
    let ipart = String::from_utf8(digits[..ilen].to_vec()).unwrap();
    let mut fpart = String::from_utf8(digits[ilen..].to_vec()).unwrap();
    while fpart.len() > minf && fpart.ends_with('0') { fpart.pop(); }
    while fpart.len() < minf { fpart.push('0'); }
    format!("{}{}{}{}", if x.is_sign_negative() { "-" } else { "" }, group3(&ipart), if fpart.is_empty() { "" } else { "." }, fpart)
}
fn fmt_len(mm: f64) -> String {   // 長さ (mm) を表示の文字にする (1000 以上は m)
    if !mm.is_finite() { return "—".into(); }
    if mm.abs() >= 1000.0 { ja_fmt(mm / 1000.0, 3, 3) + " m" } else { ja_fmt(mm, 1, 1) + " mm" }
}
fn fmt_area(mm2: f64) -> String {   // 面積 (mm²) を表示の文字にする
    if !mm2.is_finite() { return "—".into(); }
    if mm2 < 1_000_000.0 / 100.0 { return ja_fmt(mm2, 0, 1) + " mm²"; }
    let m2 = mm2 / 1_000_000.0;
    format!("{} m² ({} 坪)", ja_fmt(m2, 3, 3), ja_fmt(m2 / (400.0 / 121.0), 2, 2))
}
/// 書式の文字を RESULT に。kind 0 = fmtLen、1 = fmtArea、2 = fmtSigned、3 = fmtAngle (a = dx, b = dy)、4 = scaleLabel (a = f, b = mm/単位)
#[unsafe(no_mangle)]
pub extern "C" fn cad_fmt(kind: i32, a: f64, b: f64) {
    let s = match kind {
        0 => fmt_len(a),
        1 => fmt_area(a),
        2 => { if !a.is_finite() { "—".into() } else { format!("{}{}", if a > 0.0 { "+" } else if a < 0.0 { "−" } else { "" }, fmt_len(a.abs())) } }
        3 => {
            if !(truthy(a) || truthy(b)) { "—".into() } else {
                let mut d = jatan2(b, a) * 180.0 / std::f64::consts::PI;
                if d < 0.0 { d += 360.0; }
                d = jround(d * 1000.0) / 1000.0;
                if d >= 360.0 { d = 0.0; }
                ja_fmt(d, 0, 3) + "°"
            }
        }
        _ => {
            let n = a / or(b, 1.0);
            if !(n > 0.0) || !n.is_finite() { String::new() }
            else if (n - 1.0).abs() < 1e-6 { "1:1".into() }
            else { let r = jround(n); if (n - r).abs() < 1e-6 * n { format!("1:{}", js_num_str(r)) } else { format!("1:{}", js_num_str(to_precision(n, 4).parse().unwrap_or(f64::NAN))) } }
        }
    };
    set_result(s.into_bytes());
}
