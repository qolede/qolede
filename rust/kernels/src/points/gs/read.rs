// 【追加 0.11081】3D Gaussian Splatting (3DGS) の読み取りの芯と、描く前の計算 (並べ替え・canvas 用の 2 次元への射影)。
//   ・形式: PLY (3DGS の学習結果。x y z・f_dc_0〜2 (球面調和関数の 0 次の色)・opacity (ロジット)・scale_0〜2 (対数)・rot_0〜3 (w x y z) を持つ 2 進の little endian)
//     と .splat (1 点 32 バイト: 位置 f32×3・大きさ f32×3 (指数を取った後)・色と不透明度 u8×4・回転 u8×4 (w x y z。(b - 128) / 128))。
//   ・出力は 1 つのガウスごとに f32 を 16 個 (4 テクセル): [x y z 不透明度][r g b 共分散 xx][xy xz yy yz][zz 0 0 0]。
//     共分散は R S Sᵀ Rᵀ (R は回転、S は大きさの対角)。WebGL2 の再生器・WebGPU の再生器は同じ並びを GPU に送り、同じ式で 2 次元に射影する (gs-render.ts)。
//   ・【0.11206】球面調和関数の高次 (PLY は f_rest_*) は 1 つの係数を 8 ビット (±2 を 127 刻み) にして取っておき、
//     【0.12021】描き手が目の位置ごとに見る向きの色を作る (canvas は gs_project の sh_color。GPU で作れないときは gs_colors の RGBA8)。圧縮 PLY・SOG・GLB・SPZ・.ksplat の高次も読む。.splat は 0 次だけ (向きで色は変わらない)。
//   ・読みは 8 MB ほどずつの塊で呼ぶ (gs_begin → gs_chunk を繰り返す)。点が多すぎれば step 個おきに間引く。
//   ・並べ替えは視線の向き (dx dy dz) への距離を 16 ビットに丸めた数え上げの整列 (奥から手前の順)。
use crate::{bytes, OUT_F64};

const SH0: f32 = 0.282_094_8;
const PLY_PROPS: [&str; 14] = ["x", "y", "z", "f_dc_0", "f_dc_1", "f_dc_2", "opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"];

struct Gs {   // 3D Gaussian Splatting の点を読む作業の状態 (並びの形・項目の位置・残した点)
    splat: bool,
    compressed: bool,
    chunks: Vec<f32>,
    rec: usize,
    off: [usize; 14],
    step: usize,
    out: Vec<f32>,
    idx: Vec<u32>,
    proj: Vec<f32>,
    kk: usize,            // 1 チャンネルの高次の係数の数 (0・3・8・15)
    rest: [usize; 45],    // f_rest_i の記録の中の位置
    sh: Vec<u8>,          // 残した点ごとに 3×kk バイト (チャンネルごと)
    cols: Vec<u8>,        // 残した点ごとに RGBA の 4 バイト (見る向きの色。GPU で色を作れないときの控え)
    keep: Vec<u8>,        // 【0.11207】切り出しの印 (1 = 描く)。空は全部描く
    acc: Acc,             // 【0.11371】複数の塊 (LOD の SOG の組) を 1 つにつなぐ入れ物
    shbuf: (usize, usize), // 【0.11301】圧縮 PLY の sh の塊 (場所, 長さ)。gs_chunk が同じ範囲の点について読む
    chunk_w: usize,       // 圧縮 PLY の範囲の表の欄の数 (18。色の範囲が無い古い形は 12)
    aa: bool,             // にじみ止め (mip) を掛けて学習したもの。描くときに同じ小さなぼかしを掛け、その分薄くする
    linear: bool,         // PLY の不透明度が opacity_linear (そのままの値。1 を超えてよい)
}
struct Acc { on: bool, kk: usize, out: Vec<f32>, sh: Vec<u8> }   // 複数の塊を 1 つにつなぐ入れ物 (使っているか・高次の係数の数・点・係数)
static mut G: Gs = Gs { splat: false, compressed: false, chunks: Vec::new(), rec: 0, off: [0; 14], step: 1, out: Vec::new(), idx: Vec::new(), proj: Vec::new(), kk: 0, rest: [0; 45], sh: Vec::new(), cols: Vec::new(), keep: Vec::new(), acc: Acc { on: false, kk: 0, out: Vec::new(), sh: Vec::new() }, shbuf: (0, 0), chunk_w: 18, linear: false, aa: false };
fn st() -> &'static mut Gs { unsafe { &mut *(&raw mut G) } }   // 静的な G を返す

/// PLY の見出しの注記から、にじみ止めを掛けて学習したものかを読む (Brush の SplatRenderMode: mip、Postshot の postshot.anti_aliasing=1)。後の行が優先
fn antialiased(head: &str) -> bool {
    let mut aa = false;
    for line in head.lines() {
        let Some(c) = line.trim().strip_prefix("comment ") else { continue };
        let c = c.trim().to_ascii_lowercase();
        if let Some(m) = c.strip_prefix("splatrendermode:") { match m.trim() { "mip" => aa = true, "default" | "2dgs" => aa = false, _ => {} } }
        if let Some(v) = c.strip_prefix("postshot.anti_aliasing=") { match v.trim() { "1" => aa = true, "0" => aa = false, _ => {} } }
    }
    aa
}
pub(crate) fn set_antialiased(v: bool) { st().aa = v; }   // アンチエイリアスの指定を置く
#[unsafe(no_mangle)]
pub extern "C" fn gs_antialiased() -> u32 { u32::from(st().aa) }   // アンチエイリアスの指定があるか (JS が引く)

fn type_size(t: &str) -> usize {   // PLY の型名 t のバイト数
    match t {
        "char" | "int8" | "uchar" | "uint8" => 1,
        "short" | "int16" | "ushort" | "uint16" => 2,
        "int" | "int32" | "uint" | "uint32" | "float" | "float32" => 4,
        "double" | "float64" => 8,
        _ => 0,
    }
}

/// PLY の見出し (頭の 64 KB まで) を見て、3DGS の PLY かを確かめる。返り: 0 そう (OUT_F64 = [点の数, 本体の位置, 1 点のバイト数, 種類, 塊の表の位置, 塊の数, sh の位置, sh の 1 点のバイト数, 塊の表の 1 行のバイト数])、
/// 1 PLY でない、2 3DGS の欄が足りない、3 対応しない形式 (ascii・big endian・欄の型・頂点が先頭の要素でない)、4 見出しが終わらない。
/// 種類: 1 = 普通の 3DGS の PLY (欄の位置から読む)、2 = SuperSplat の圧縮 PLY (chunk の表 + vertex の packed_*。256 点ごとの範囲に
/// 位置・大きさ・色を量子化して詰めたもの。【0.11301】sh の要素 (uchar の f_rest_*) があれば高次の係数も読む)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_head(data: *const u8, len: usize) -> u32 { unsafe {
    let d = bytes(data, len.min(1 << 16));
    if !d.starts_with(b"ply") { return 1; }
    let Some(end) = d.windows(11).position(|w| w == b"end_header\n" || w == b"end_header\r") else { return 4; };
    let mut at = end + 10;
    if d.get(at) == Some(&b'\r') { at += 1; }
    if d.get(at) == Some(&b'\n') { at += 1; }
    let txt = String::from_utf8_lossy(&d[..end]);
    let mut little = false;
    // 要素ごとに (名前, 個数, 欄の (型, 名前) の並び)
    let mut elems: Vec<(String, usize, Vec<(String, String)>)> = Vec::new();
    let mut bad_type = false;
    for line in txt.lines() {
        let t: Vec<&str> = line.split_whitespace().collect();
        match t.first().copied() {
            Some("format") => { little = t.get(1) == Some(&"binary_little_endian"); }
            Some("element") => elems.push((t.get(1).unwrap_or(&"").to_string(), t.get(2).and_then(|s| s.parse().ok()).unwrap_or(0), Vec::new())),
            Some("property") => {
                let Some(e) = elems.last_mut() else { continue };
                if t.get(1) == Some(&"list") { bad_type = true; continue; }
                let ty = t.get(1).copied().unwrap_or("");
                if type_size(ty) == 0 { bad_type = true; }
                e.2.push((ty.to_string(), t.get(2).copied().unwrap_or("").to_string()));
            }
            _ => {}
        }
    }
    let g = st();
    g.aa = antialiased(&txt);
    let o = &mut *(&raw mut OUT_F64);
    // SuperSplat の圧縮 PLY: chunk (f32 × 18) の表 → vertex (u32 × 4) → sh
    if elems.len() >= 2 && elems[0].0 == "chunk" && elems[1].0 == "vertex" {
        let (c, v) = (&elems[0], &elems[1]);
        let names: Vec<&str> = v.2.iter().map(|p| p.1.as_str()).collect();
        if !little || (c.2.len() != 18 && c.2.len() != 12) || c.2.iter().any(|p| p.0 != "float" && p.0 != "float32")
            || names != ["packed_position", "packed_rotation", "packed_scale", "packed_color"] || v.2.iter().any(|p| p.0 != "uint" && p.0 != "uint32") { return 3; }
        if c.1 == 0 || v.1 > c.1 * 256 { return 3; }
        g.splat = false; g.compressed = true; g.rec = 16; g.chunks = Vec::new(); g.kk = 0; g.chunk_w = c.2.len(); g.linear = false;
        let row = g.chunk_w * 4;
        // 【0.11301】sh の要素 (uchar の f_rest_0〜n-1。9・24・45 個 = 1〜3 次) があれば、高次の係数も読む
        let mut sh_at = 0usize;
        if let Some(e) = elems.get(2) {
            let ok_names = e.2.iter().enumerate().all(|(i, p)| p.1 == format!("f_rest_{i}") && (p.0 == "uchar" || p.0 == "uint8"));
            if e.0 == "sh" && e.1 == v.1 && ok_names {
                g.kk = match e.2.len() { 9 => 3, 24 => 8, 45 => 15, _ => 0 };
                sh_at = at + c.1 * row + v.1 * 16;
            }
        }
        o.clear();
        o.extend_from_slice(&[v.1 as f64, (at + c.1 * row) as f64, 16.0, 2.0, at as f64, c.1 as f64, sh_at as f64, (3 * g.kk) as f64, row as f64]);
        return 0;
    }
    let v = match elems.first() { Some(e) if e.0 == "vertex" => e, _ => return if elems.iter().any(|e| e.0 == "vertex") { 3 } else { 2 } };
    let mut off = [usize::MAX; 14];
    let mut rest = [usize::MAX; 45];
    let mut rec = 0usize;
    let mut linear_at = None;   // splat-transform の opacity_linear (そのままの不透明度)。あれば opacity より優先
    for (ty, name) in &v.2 {
        if name == "opacity_linear" && (ty == "float" || ty == "float32") { linear_at = Some(rec); }
        if let Some(k) = PLY_PROPS.iter().position(|p| *p == name) {
            if ty != "float" && ty != "float32" { bad_type = true; }
            off[k] = rec;
        } else if let Some(i) = name.strip_prefix("f_rest_").and_then(|t| t.parse::<usize>().ok())
            && i < 45 && (ty == "float" || ty == "float32") { rest[i] = rec; }
        rec += type_size(ty);
    }
    // 高次の係数: 45 (3 次) か 24 (2 次) か 9 (1 次) がそろっているときだけ使う
    let kk = [15usize, 8, 3].into_iter().find(|&k| (0..3 * k).all(|i| rest[i] != usize::MAX)).unwrap_or(0);
    if let Some(a) = linear_at { off[6] = a; }
    // 2DGS (大きさが scale_0・scale_1 の 2 つだけの平たい形) は、3 つ目の大きさを 0 にする
    if off.iter().enumerate().any(|(k, &v)| v == usize::MAX && k != 9) { return 2; }
    if !little || bad_type || rec == 0 { return 3; }
    g.splat = false; g.compressed = false; g.rec = rec; g.off = off; g.kk = kk; g.rest = rest; g.linear = linear_at.is_some();
    o.clear();
    o.extend_from_slice(&[v.1 as f64, at as f64, rec as f64, 1.0, 0.0, 0.0]);
    0
}}

/// 圧縮 PLY の chunk の表 (f32 × 18 × 塊の数) を置く。返り 0 = できた、1 = 大きさが合わない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_set_chunks(data: *const u8, len: usize) -> u32 { unsafe {
    let w = st().chunk_w;
    if len == 0 || !len.is_multiple_of(w * 4) { return 1; }
    let d = bytes(data, len);
    let v: Vec<f32> = d.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    // 色の範囲が無い表 (12 欄) は、色の範囲を 0〜1 として 18 欄にそろえる
    st().chunks = if w == 12 { v.chunks(12).flat_map(|c| c.iter().copied().chain([0.0, 0.0, 0.0, 1.0, 1.0, 1.0])).collect() } else { v };
    0
}}

/// .splat (32 バイト / 点) の点の数。返り 0 = できた (OUT_F64 = [点の数, 0, 32])、1 = 大きさが 32 の倍数でない
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_head_splat(len: usize) -> u32 { unsafe {
    if len == 0 || !len.is_multiple_of(32) { return 1; }
    let g = st();
    g.splat = true; g.compressed = false; g.rec = 32; g.kk = 0; g.aa = false;
    let o = &mut *(&raw mut OUT_F64);
    o.clear();
    o.extend_from_slice(&[(len / 32) as f64, 0.0, 32.0, 0.0, 0.0, 0.0]);
    0
}}

/// 読みを始める。total 点のうち max 点ほどを残す (step 個おき)。返り: 間引きの step
#[unsafe(no_mangle)]
pub extern "C" fn gs_begin(total: usize, max: usize) -> usize { begin(total, max) }
pub(crate) fn begin(total: usize, max: usize) -> usize {   // 読み込みを始める (全体の数 total が上限 max を超えるときの間引きの step を返す)
    let g = st();
    g.step = if max == 0 || total <= max { 1 } else { total.div_ceil(max) };
    g.out = Vec::with_capacity(total.min(max.max(1)) * 16);
    g.idx = Vec::new();
    g.sh = Vec::new();
    g.cols = Vec::new();
    g.keep = Vec::new();
    g.step
}
/// gs_sog_build が作った並びを出力に置く
pub(crate) fn set_out(v: Vec<f32>) { let g = st(); g.out = v; g.idx = Vec::new(); g.kk = 0; g.sh = Vec::new(); g.cols = Vec::new(); g.keep = Vec::new(); }
/// 【0.11371】つなぐ入れ物を空にして始める
#[unsafe(no_mangle)]
pub extern "C" fn gs_accum_begin() { st().acc = Acc { on: true, kk: usize::MAX, out: Vec::new(), sh: Vec::new() }; }
/// 直前に作った 1 つの塊を入れ物の後ろに足す。球面調和関数の次数が違う塊は、少ない方の高次を 0 にして多い方にそろえる。返り: 入れ物の個数
#[unsafe(no_mangle)]
pub extern "C" fn gs_accum_push() -> usize {
    let g = st();
    if !g.acc.on { return 0; }
    let n = g.out.len() / 16;
    let kk = if g.kk > 0 && g.sh.len() == n * 3 * g.kk { g.kk } else { 0 };
    let a = &mut g.acc;
    let had = a.out.len() / 16;
    let prev = if a.kk == usize::MAX { 0 } else { a.kk };
    let wide = prev.max(kk);
    if wide > prev { a.sh = widen_sh(&a.sh, had, prev, wide); }
    a.kk = wide;
    if wide > 0 { a.sh.extend_from_slice(&widen_sh(&g.sh, n, kk, wide)); }
    a.out.extend_from_slice(&g.out);
    a.out.len() / 16
}
/// 高次の係数の並び (点ごとにチャンネル × from 個) を、チャンネルごと to 個に広げる (足りない分は 0 = 128)。from = 0 は係数が無い
pub(crate) fn widen_sh(sh: &[u8], n: usize, from: usize, to: usize) -> Vec<u8> {
    let mut out = vec![128u8; n * 3 * to];
    if from > 0 && sh.len() >= n * 3 * from {
        for i in 0..n * 3 { out[i * to..i * to + from].copy_from_slice(&sh[i * from..(i + 1) * from]); }
    }
    out
}
/// 直前に作った塊を step 個おきに間引く (段階が上限より大きい時に、つなぐ前に)。返り: 残った個数
#[unsafe(no_mangle)]
pub extern "C" fn gs_thin(step: usize) -> usize {
    let g = st();
    let n = g.out.len() / 16;
    if step > 1 {
        let w = if g.kk > 0 && g.sh.len() == n * 3 * g.kk { 3 * g.kk } else { 0 };
        g.sh = if w > 0 { g.sh.chunks(w).step_by(step).flatten().copied().collect() } else { Vec::new() };
        if w == 0 { g.kk = 0; }
        g.out = g.out.chunks(16).step_by(step).flatten().copied().collect();
    }
    g.out.len() / 16
}
/// 入れ物を出力にする (gs_count・gs_ptr で読める)
#[unsafe(no_mangle)]
pub extern "C" fn gs_accum_end() -> usize {
    let g = st();
    let a = std::mem::replace(&mut g.acc, Acc { on: false, kk: 0, out: Vec::new(), sh: Vec::new() });
    g.step = 1; g.out = a.out; g.idx = Vec::new(); g.cols = Vec::new(); g.keep = Vec::new();
    g.kk = if a.kk == usize::MAX { 0 } else { a.kk }; g.sh = if g.kk > 0 { a.sh } else { Vec::new() };
    g.out.len() / 16
}
/// 【0.11302】SOG の shN: 1 チャンネルの係数の数と、点ごとに 3×kk バイト (set_out の後に呼ぶ)
pub(crate) fn set_sh(kk: usize, sh: Vec<u8>) { let g = st(); g.kk = kk; g.sh = sh; }
/// 高次の係数の 8 ビット化 (points/gs/sog.rs も使う)
pub(crate) fn quant_sh_pub(v: f32) -> u8 { quant_sh(v) }
/// gs_sog_build 用 (push の公開)
pub(crate) fn push_into(out: &mut Vec<f32>, p: [f32; 3], col: [f32; 3], op: f32, s: [f32; 3], q: [f32; 4]) -> bool { push(out, p, col, op, s, q) }

fn f32le(b: &[u8], at: usize) -> f32 { f32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) }   // 位置 at の 32 ビット浮動小数 (リトルエンディアン)

/// 1 点の (位置・色・不透明度・大きさ・回転) を出力の 16 個にする。壊れた値 (有限でない) の点は false
fn push(out: &mut Vec<f32>, p: [f32; 3], col: [f32; 3], op: f32, s: [f32; 3], q: [f32; 4]) -> bool {
    let all = [p[0], p[1], p[2], col[0], col[1], col[2], op, s[0], s[1], s[2], q[0], q[1], q[2], q[3]];
    if all.iter().any(|v| !v.is_finite()) { return false; }
    let (mut w, mut x, mut y, mut z) = (q[0], q[1], q[2], q[3]);
    let l = (w * w + x * x + y * y + z * z).sqrt();
    if l > 1e-12 { w /= l; x /= l; y /= l; z /= l; } else { w = 1.0; x = 0.0; y = 0.0; z = 0.0; }
    // 回転行列 R (行 r0・r1・r2)
    let r = [
        [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - w * z), 2.0 * (x * z + w * y)],
        [2.0 * (x * y + w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - w * x)],
        [2.0 * (x * z - w * y), 2.0 * (y * z + w * x), 1.0 - 2.0 * (x * x + y * y)],
    ];
    let s2 = [s[0] * s[0], s[1] * s[1], s[2] * s[2]];
    let c = |i: usize, j: usize| r[i][0] * r[j][0] * s2[0] + r[i][1] * r[j][1] * s2[1] + r[i][2] * r[j][2] * s2[2];
    out.extend_from_slice(&[p[0], p[1], p[2], op, col[0], col[1], col[2], c(0, 0), c(0, 1), c(0, 2), c(1, 1), c(1, 2), c(2, 2), 0.0, 0.0, 0.0]);
    true
}

/// 先頭の点が全体の何番目 (first) かを渡して、whole 個の記録を読む。返り: ここまでに残した点の数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_chunk(data: *const u8, len: usize, first: usize) -> usize { unsafe {
    let g = st();
    let d = bytes(data, len);
    let n = len / g.rec.max(1);
    let (rec, step, splat, off) = (g.rec, g.step, g.splat, g.off);
    for i in 0..n {
        if !(first + i).is_multiple_of(step) { continue; }
        let b = &d[i * rec..(i + 1) * rec];
        if g.compressed {
            let c = (first + i) / 256;
            if (c + 1) * 18 > g.chunks.len() { continue; }
            let ch: [f32; 18] = g.chunks[c * 18..c * 18 + 18].try_into().unwrap();
            let u = |k: usize| u32::from_le_bytes([b[k * 4], b[k * 4 + 1], b[k * 4 + 2], b[k * 4 + 3]]);
            let lerp = |a: f32, b: f32, t: f32| a + (b - a) * t;
            let (pp, pr, ps, pc) = (u(0), u(1), u(2), u(3));
            let t3 = |v: u32| [((v >> 21) & 0x7ff) as f32 / 2047.0, ((v >> 11) & 0x3ff) as f32 / 1023.0, (v & 0x7ff) as f32 / 2047.0];
            let (tp, ts) = (t3(pp), t3(ps));
            let p = [lerp(ch[0], ch[3], tp[0]), lerp(ch[1], ch[4], tp[1]), lerp(ch[2], ch[5], tp[2])];
            let s = [lerp(ch[6], ch[9], ts[0]).exp(), lerp(ch[7], ch[10], ts[1]).exp(), lerp(ch[8], ch[11], ts[2]).exp()];
            let col = [lerp(ch[12], ch[15], ((pc >> 24) & 255) as f32 / 255.0).clamp(0.0, 1.0), lerp(ch[13], ch[16], ((pc >> 16) & 255) as f32 / 255.0).clamp(0.0, 1.0), lerp(ch[14], ch[17], ((pc >> 8) & 255) as f32 / 255.0).clamp(0.0, 1.0)];
            // 回転: 一番大きい成分 (上 2 ビットの番号) を除いた 3 つを 10 ビットずつ。順番は w x y z (rot_0〜3)
            let sq = std::f32::consts::SQRT_2;
            let cm = [((pr >> 20) & 1023) as f32 / 1023.0 - 0.5, ((pr >> 10) & 1023) as f32 / 1023.0 - 0.5, (pr & 1023) as f32 / 1023.0 - 0.5].map(|v| v * sq);
            let m = (1.0 - (cm[0] * cm[0] + cm[1] * cm[1] + cm[2] * cm[2])).max(0.0).sqrt();
            let mut q = [0f32; 4];
            let (mut k, big) = (0, (pr >> 30) as usize);
            for (j, qj) in q.iter_mut().enumerate() { if j == big { *qj = m; } else { *qj = cm[k]; k += 1; } }
            if push(&mut g.out, p, col, (pc & 255) as f32 / 255.0, s, q) && g.kk > 0 {
                let w = 3 * g.kk;
                let (sp, sl) = g.shbuf;
                if sp != 0 && (i + 1) * w <= sl {
                    let sb = std::slice::from_raw_parts((sp + i * w) as *const u8, w);
                    // SuperSplat の sh: u = 0 → 0、255 → 1、それ以外 (u + 0.5) / 256 を 0〜1 とし、(n - 0.5) × 8 (±4)
                    for &u in sb { let n = if u == 0 { 0.0 } else if u == 255 { 1.0 } else { (u as f32 + 0.5) / 256.0 }; g.sh.push(quant_sh((n - 0.5) * 8.0)); }
                } else { for _ in 0..w { g.sh.push(128); } }
            }
            continue;
        }
        if splat {
            let p = [f32le(b, 0), f32le(b, 4), f32le(b, 8)];
            let s = [f32le(b, 12), f32le(b, 16), f32le(b, 20)];
            let col = [b[24] as f32 / 255.0, b[25] as f32 / 255.0, b[26] as f32 / 255.0];
            let q = [(b[28] as f32 - 128.0) / 128.0, (b[29] as f32 - 128.0) / 128.0, (b[30] as f32 - 128.0) / 128.0, (b[31] as f32 - 128.0) / 128.0];
            push(&mut g.out, p, col, b[27] as f32 / 255.0, s, q);
        } else {
            let v = |k: usize| f32le(b, off[k]);
            let p = [v(0), v(1), v(2)];
            let col = [(0.5 + SH0 * v(3)).clamp(0.0, 1.0), (0.5 + SH0 * v(4)).clamp(0.0, 1.0), (0.5 + SH0 * v(5)).clamp(0.0, 1.0)];
            let op = if g.linear { v(6).clamp(0.0, 1.5625) } else { 1.0 / (1.0 + (-v(6)).exp()) };
            let s = [v(7).exp(), v(8).exp(), if off[9] == usize::MAX { 0.0 } else { v(9).exp() }];
            if push(&mut g.out, p, col, op, s, [v(10), v(11), v(12), v(13)]) && g.kk > 0 {
                for i in 0..3 * g.kk { g.sh.push(quant_sh(f32le(b, g.rest[i]))); }
            }
        }
    }
    g.out.len() / 16
}}

#[unsafe(no_mangle)]
pub extern "C" fn gs_ptr() -> *const f32 { st().out.as_ptr() }   // 出力の先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn gs_count() -> usize { st().out.len() / 16 }   // 出力の点の数 (1 点は f32 が 16 個)
/// 読んだ点・並び・射影を放す
#[unsafe(no_mangle)]
pub extern "C" fn gs_free() { let g = st(); g.acc = Acc { on: false, kk: 0, out: Vec::new(), sh: Vec::new() }; g.out = Vec::new(); g.idx = Vec::new(); g.proj = Vec::new(); g.sh = Vec::new(); g.cols = Vec::new(); g.keep = Vec::new(); g.kk = 0; }

/// 中心と広がり (中央値と 85 % 点の距離)。OUT_F64 = [cx, cy, cz, 半径]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_bounds() { unsafe {
    // 外れた遠い粒 (空・背景) に引かれないよう、中心は軸ごとの中央値、半径は中心からの距離の 85 % 点 (0.11082: SOG の見本で全体が霞んだため)
    let o = &st().out;
    let n = o.len() / 16;
    let mut c = [0f64; 3];
    if n > 0 {
        for a in 0..3 {
            let mut v: Vec<f32> = (0..n).map(|i| o[i * 16 + a]).collect();
            let k = v.len() / 2;
            c[a] = *v.select_nth_unstable_by(k, |x, y| x.total_cmp(y)).1 as f64;
        }
    }
    let mut d: Vec<f32> = (0..n).map(|i| {
        let (x, y, z) = (o[i * 16] as f64 - c[0], o[i * 16 + 1] as f64 - c[1], o[i * 16 + 2] as f64 - c[2]);
        (x * x + y * y + z * z).sqrt() as f32
    }).collect();
    let rad = if n > 0 { let len = d.len(); let k = (len * 85 / 100).min(len - 1); *d.select_nth_unstable_by(k, |x, y| x.total_cmp(y)).1 as f64 } else { 1.0 };
    let o = &mut *(&raw mut OUT_F64);
    o.clear();
    o.extend_from_slice(&[c[0], c[1], c[2], if rad.is_finite() && rad > 0.0 { rad } else { 1.0 }]);
}}

/// 視線の向き (dx dy dz) への距離で奥から手前に並べた番号を作る。返り: 点の数
#[unsafe(no_mangle)]
pub extern "C" fn gs_sort(dx: f32, dy: f32, dz: f32) -> usize { sort_by(|p| p[0] * dx + p[1] * dy + p[2] * dz) }
/// 目 (x y z) から遠い順に並べる (glTF の KHR_gaussian_splatting の sortingMethod "cameraDistance")
#[unsafe(no_mangle)]
pub extern "C" fn gs_sort_eye(x: f32, y: f32, z: f32) -> usize { sort_by(|p| ((p[0] - x).powi(2) + (p[1] - y).powi(2) + (p[2] - z).powi(2)).sqrt()) }
fn sort_by(key_of: impl Fn([f32; 3]) -> f32) -> usize {   // key_of が点の位置に返す値で、残っている点の番号を並べる (gs_sort・gs_sort_eye の共通)
    let g = st();
    let o = &g.out;
    let total = o.len() / 16;
    let all = g.keep.len() != total;
    let ids: Vec<u32> = (0..total as u32).filter(|&i| all || g.keep[i as usize] != 0).collect();
    let n = ids.len();
    let mut key = Vec::with_capacity(n);
    let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
    for &i in &ids {
        let i = i as usize;
        let k = key_of([o[i * 16], o[i * 16 + 1], o[i * 16 + 2]]);
        lo = lo.min(k); hi = hi.max(k);
        key.push(k);
    }
    let sc = if hi > lo { 65535.0 / (hi - lo) } else { 0.0 };
    let bucket = |k: f32| 65535 - (((k - lo) * sc) as usize).min(65535);   // 遠い (キーが大きい) ほど先
    let mut cnt = vec![0u32; 65537];
    for &k in &key { cnt[bucket(k) + 1] += 1; }
    for i in 0..65536 { cnt[i + 1] += cnt[i]; }
    g.idx.clear();
    g.idx.resize(n, 0);
    for (j, &k) in key.iter().enumerate() {
        let b = bucket(k);
        g.idx[cnt[b] as usize] = ids[j];
        cnt[b] += 1;
    }
    n
}
#[unsafe(no_mangle)]
pub extern "C" fn gs_idx_ptr() -> *const u32 { st().idx.as_ptr() }   // 並べ替えた番号の先頭の位置

/// canvas の描き手のために、並べた順の every 個おきの点を画面の 2 次元の楕円にする (gs-render.ts のシェーダーと同じ式。高次があれば色もその場で作る)。
/// view は目の座標への 4×4 (WebGL の並び)、fx fy は画素の焦点距離、vw vh は画素の大きさ、near はこれより手前を描かない距離。1 個ごとに 10 個の f32:
/// [中心 x y (画素。上が 0)、長軸 x y、短軸 x y (画素)、r g b 不透明度]。返り: 作った数
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_project(view: *const f32, fx: f32, fy: f32, vw: f32, vh: f32, near: f32, every: usize, max: usize) -> usize { unsafe {
    let g = st();
    let m = std::slice::from_raw_parts(view, 16);
    g.proj.clear();
    let every = every.max(1);
    let n = g.idx.len();
    let kk = g.kk;
    let sh_on = kk > 0 && g.sh.len() >= g.out.len() / 16 * 3 * kk;
    let lut = if sh_on { sh_lut() } else { [0f32; 256] };
    let eye: [f32; 3] = std::array::from_fn(|a| -(m[a * 4] * m[12] + m[a * 4 + 1] * m[13] + m[a * 4 + 2] * m[14]));   // 目の位置 = -Wᵀ t
    let mut k = 0;
    while k < n {
        let i = g.idx[k] as usize;
        k += every;
        let o = &g.out[i * 16..i * 16 + 16];
        let (px, py, pz) = (o[0], o[1], o[2]);
        let cx = m[0] * px + m[4] * py + m[8] * pz + m[12];
        let cy = m[1] * px + m[5] * py + m[9] * pz + m[13];
        let cz = m[2] * px + m[6] * py + m[10] * pz + m[14];
        let tz = -cz;
        if tz < near { continue; }
        let sx = fx * cx / tz;
        let sy = fy * cy / tz;
        if sx.abs() > vw * 1.5 || sy.abs() > vh * 1.5 { continue; }
        // 【変更 0.12021】高次があれば、今の目の位置から見た色をその場で作る (0.12011 までは止まってから作った色の表を引いた)
        let rgb = if sh_on { sh_color(o, &g.sh[i * 3 * kk..(i + 1) * 3 * kk], kk, &lut, eye) } else { [o[4], o[5], o[6]] };
        // J W Σ Wᵀ Jᵀ (W は view の左上の 3×3)
        let w = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]];
        let cov = [[o[7], o[8], o[9]], [o[8], o[10], o[11]], [o[9], o[11], o[12]]];
        let j = [[fx / tz, 0.0, fx * cx / (tz * tz)], [0.0, fy / tz, fy * cy / (tz * tz)]];
        let mut t = [[0f32; 3]; 2];   // J W
        for a in 0..2 { for b in 0..3 { t[a][b] = j[a][0] * w[0][b] + j[a][1] * w[1][b] + j[a][2] * w[2][b]; } }
        let mut tc = [[0f32; 3]; 2];  // J W Σ
        for a in 0..2 { for b in 0..3 { tc[a][b] = t[a][0] * cov[0][b] + t[a][1] * cov[1][b] + t[a][2] * cov[2][b]; } }
        let a = tc[0][0] * t[0][0] + tc[0][1] * t[0][1] + tc[0][2] * t[0][2] + 0.3;
        let b = tc[0][0] * t[1][0] + tc[0][1] * t[1][1] + tc[0][2] * t[1][2];
        let c = tc[1][0] * t[1][0] + tc[1][1] * t[1][1] + tc[1][2] * t[1][2] + 0.3;
        let mid = 0.5 * (a + c);
        let rad = (((a - c) * 0.5).powi(2) + b * b).sqrt();
        let l1 = mid + rad;
        let l2 = (mid - rad).max(0.1);
        let dv = { let (x, y) = (b, l1 - a); let l = (x * x + y * y).sqrt(); if l > 1e-9 { (x / l, y / l) } else { (1.0, 0.0) } };
        let (ma, mi) = ((2.0 * l1).sqrt().min(1024.0), (2.0 * l2).sqrt().min(1024.0));
        // 中心が画面の外でも楕円が画面にかかれば描く
        if sx.abs() - 1.7 * (dv.0.abs() * ma + dv.1.abs() * mi) > vw * 0.5 || sy.abs() - 1.7 * (dv.1.abs() * ma + dv.0.abs() * mi) > vh * 0.5 { continue; }
        // 画面は上が 0 なので y を反転する
        g.proj.extend_from_slice(&[vw * 0.5 + sx, vh * 0.5 - sy, dv.0 * ma, -dv.1 * ma, dv.1 * mi, dv.0 * mi, rgb[0], rgb[1], rgb[2], o[3]]);
        if g.proj.len() >= max * 10 { break; }
    }
    g.proj.len() / 10
}}
#[unsafe(no_mangle)]
pub extern "C" fn gs_proj_ptr() -> *const f32 { st().proj.as_ptr() }   // 射影した値の先頭の位置

/// 高次の係数の 8 ビット化: ±2 を 127 刻み (128 が 0。向きの色への誤差は多くて 0.01 ほど)
fn quant_sh(v: f32) -> u8 {
    if !v.is_finite() { return 128; }
    ((v.clamp(-2.0, 2.0) * (127.0 / 2.0)).round() as i32 + 128).clamp(1, 255) as u8
}
fn dequant_sh(b: u8) -> f32 { (b as i32 - 128) as f32 * (2.0 / 127.0) }   // 量子化した球面調和係数 (0〜255) を元の値にする

/// 高次の次数 (0 = 向きで色が変わらない、1〜3)
#[unsafe(no_mangle)]
pub extern "C" fn gs_sh_degree() -> usize { match st().kk { 3 => 1, 8 => 2, 15 => 3, _ => 0 } }

/// 【0.12021】量子化した係数 (0〜255) を元の値にする表
fn sh_lut() -> [f32; 256] { std::array::from_fn(|i| dequant_sh(i as u8)) }
/// 単位の向き d での高次の基底 15 個 (1 次 3・2 次 5・3 次 7)
fn sh_basis(d: [f32; 3]) -> [f32; 15] {
    let [x, y, z] = d;
    let (xx, yy, zz, xy, yz, xz) = (x * x, y * y, z * z, x * y, y * z, x * z);
    [
        -0.488_602_5 * y, 0.488_602_5 * z, -0.488_602_5 * x,
        1.092_548_4 * xy, -1.092_548_4 * yz, 0.315_391_6 * (2.0 * zz - xx - yy), -1.092_548_4 * xz, 0.546_274_2 * (xx - yy),
        -0.590_043_6 * y * (3.0 * xx - yy), 2.890_611_4 * xy * z, -0.457_045_8 * y * (4.0 * zz - xx - yy),
        0.373_176_3 * z * (2.0 * zz - 3.0 * xx - 3.0 * yy), -0.457_045_8 * x * (4.0 * zz - xx - yy),
        1.445_305_7 * z * (xx - yy), -0.590_043_6 * x * (xx - 3.0 * yy),
    ]
}
/// 【0.12021】1 つのガウス (o = 位置・不透明度・0 次の色、sh = チャンネルごとに kk 個の係数) を目の位置 e から見た色 (0〜1)。
/// 同じ式が WebGL2 のシェーダーと WGSL (gs-render.ts の SH_SUM) にもある。直すときは両方直す
fn sh_color(o: &[f32], sh: &[u8], kk: usize, lut: &[f32; 256], e: [f32; 3]) -> [f32; 3] {
    let (mut x, mut y, mut z) = (o[0] - e[0], o[1] - e[1], o[2] - e[2]);
    let l = (x * x + y * y + z * z).sqrt();
    if l > 1e-12 { x /= l; y /= l; z /= l; }
    let bs = sh_basis([x, y, z]);
    std::array::from_fn(|c| {
        let mut v = o[4 + c];
        for j in 0..kk { v += lut[sh[c * kk + j] as usize] * bs[j]; }
        v.clamp(0.0, 1.0)
    })
}
/// 【0.12021】量子化した高次の係数の並び (1 つのガウスに 3 × 係数の数 バイト)。GPU の描き手が載せて、色を GPU で作る
#[unsafe(no_mangle)]
pub extern "C" fn gs_sh_ptr() -> *const u8 { st().sh.as_ptr() }

/// 出力の色が線形 (glTF の lin_rec709_display) のとき、画面の sRGB に直す。高次の係数は 0 次の色のまわりの傾きで合わせる (近似)
#[unsafe(no_mangle)]
pub extern "C" fn gs_linear_colors() {
    let g = st();
    let (kk, n) = (g.kk, g.out.len() / 16);
    let has = kk > 0 && g.sh.len() >= n * 3 * kk;
    let lut = sh_lut();
    let srgb = |v: f32| if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
    for i in 0..n {
        for c in 0..3 {
            let v = g.out[i * 16 + 4 + c].clamp(0.0, 1.0);
            g.out[i * 16 + 4 + c] = srgb(v);
            if has {
                let slope = if v <= 0.003_130_8 { 12.92 } else { (1.055 / 2.4 * v.powf(1.0 / 2.4 - 1.0)).min(12.92) };
                for b in &mut g.sh[(i * 3 + c) * kk..(i * 3 + c + 1) * kk] { *b = quant_sh(lut[*b as usize] * slope); }
            }
        }
    }
}

/// 出力の全ガウスを p' = A p + t で動かす (m = A の 9 個 (行ごと) と t の 3 個)。共分散は A Σ Aᵀ、高次の球面調和関数は A の回転 (と鏡映) の分だけ回す。
/// glTF の節の変換と、SPZ の座標系の拡張に使う
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_transform(m: *const f32) { unsafe {
    let v = std::slice::from_raw_parts(m, 12);
    transform(&[[v[0], v[1], v[2]], [v[3], v[4], v[5]], [v[6], v[7], v[8]]], [v[9], v[10], v[11]]);
}}
pub(crate) fn transform(a: &[[f32; 3]; 3], t: [f32; 3]) {   // 読んだ点を行列 a と移動 t で置き直す (位置・広がり・高次の係数)
    if *a == [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] && t == [0.0; 3] { return; }
    let g = st();
    let mul = |p: [f32; 3]| -> [f32; 3] { std::array::from_fn(|r| a[r][0] * p[0] + a[r][1] * p[1] + a[r][2] * p[2]) };
    for o in g.out.as_chunks_mut::<16>().0 {
        let p = mul([o[0], o[1], o[2]]);
        for c in 0..3 { o[c] = p[c] + t[c]; }
        let s = [[o[7], o[8], o[9]], [o[8], o[10], o[11]], [o[9], o[11], o[12]]];
        // A S は列ごと、A (A S)ᵀ で A S Aᵀ
        let cols: [[f32; 3]; 3] = std::array::from_fn(|c| mul([s[0][c], s[1][c], s[2][c]]));
        let r: [[f32; 3]; 3] = std::array::from_fn(|i| mul([cols[0][i], cols[1][i], cols[2][i]]));
        o[7] = r[0][0]; o[8] = r[0][1]; o[9] = r[0][2]; o[10] = r[1][1]; o[11] = r[1][2]; o[12] = r[2][2];
    }
    let kk = g.kk;
    if kk == 0 || g.sh.len() < g.out.len() / 16 * 3 * kk { return; }
    let Some(rot) = sh_rotation(a, kk) else { g.kk = 0; g.sh = Vec::new(); return; };
    let lut = sh_lut();
    for ch in g.sh.chunks_exact_mut(kk) {
        let old: [f32; 15] = std::array::from_fn(|j| if j < kk { lut[ch[j] as usize] } else { 0.0 });
        // 回しても次数は混ざらないので、同じ次数の中だけを掛ける
        for (j, b) in ch.iter_mut().enumerate() {
            let (lo, hi) = if j < 3 { (0, 3) } else if j < 8 { (3, 8) } else { (8, 15) };
            *b = quant_sh((lo..hi.min(kk)).map(|k| rot[j][k] * old[k]).sum());
        }
    }
}

/// A の向きの部分 (拡大を除く) で高次の係数を回す行列。新しい係数 = M × 元の係数。帯 (1〜3 次) ごとに、多くの向きでの値が合うように最小二乗で求める
fn sh_rotation(a: &[[f32; 3]; 3], kk: usize) -> Option<[[f32; 15]; 15]> {
    // 列を正規直交にする (グラム・シュミット)。鏡映はそのまま残る
    let mut q = [[0f64; 3]; 3];   // q[c] = 列 c
    for c in 0..3 {
        let mut v: [f64; 3] = std::array::from_fn(|r| a[r][c] as f64);
        for p in q.iter().take(c) { let d: f64 = (0..3).map(|i| v[i] * p[i]).sum(); for i in 0..3 { v[i] -= d * p[i]; } }
        let l = v.iter().map(|x| x * x).sum::<f64>().sqrt();
        if !(l > 1e-12 && l.is_finite()) { return None; }
        q[c] = v.map(|x| x / l);
    }
    const N: usize = 64;
    let dirs: [[f32; 3]; N] = std::array::from_fn(|i| {   // 球面に均等に散らした向き (フィボナッチ)
        let z = 1.0 - (2.0 * i as f64 + 1.0) / N as f64;
        let (r, th) = ((1.0 - z * z).sqrt(), i as f64 * 2.399_963_229_728_653);
        [(r * th.cos()) as f32, (r * th.sin()) as f32, z as f32]
    });
    let mut m = [[0f32; 15]; 15];
    for (lo, hi) in [(0usize, 3usize), (3, 8), (8, 15)] {
        if hi > kk { break; }
        let w = hi - lo;
        // (BᵀB) M = Bᵀ B'。B は元の向き d での基底、B' は Qᵀ d での基底 (回した後の色 = 元の色を逆に回した向きで見た色)
        let mut eq = vec![vec![0f64; 2 * w]; w];
        for d in dirs {
            let back: [f32; 3] = std::array::from_fn(|c| (q[c][0] * d[0] as f64 + q[c][1] * d[1] as f64 + q[c][2] * d[2] as f64) as f32);
            let (b, bq) = (sh_basis(d), sh_basis(back));
            for i in 0..w {
                for j in 0..w { eq[i][j] += b[lo + i] as f64 * b[lo + j] as f64; eq[i][w + j] += b[lo + i] as f64 * bq[lo + j] as f64; }
            }
        }
        for c in 0..w {   // ガウスの消去法 (BᵀB は正定値なので軸の入れ替えは要らない)
            let d = eq[c][c];
            if d.abs() < 1e-12 { return None; }
            for x in eq[c].iter_mut() { *x /= d; }
            let row = eq[c].clone();
            for (r, e) in eq.iter_mut().enumerate() {
                if r != c { let f = e[c]; for (x, y) in e.iter_mut().zip(&row) { *x -= f * y; } }
            }
        }
        for i in 0..w { for j in 0..w { m[lo + i][lo + j] = eq[i][w + j] as f32; } }
    }
    Some(m)
}

/// 目の位置 (ex ey ez) から見た向きの色を、全ガウスについて作る (0 次の色 + 高次の和、0〜1 に丸める)。返り: 点の数 (高次が無いときは 0)
#[unsafe(no_mangle)]
pub extern "C" fn gs_colors(ex: f32, ey: f32, ez: f32) -> usize {
    let g = st();
    let kk = g.kk;
    let n = g.out.len() / 16;
    if kk == 0 || g.sh.len() < n * 3 * kk { return 0; }
    let lut = sh_lut();
    g.cols.clear();
    g.cols.resize(n * 4, 255);
    for i in 0..n {
        let v = sh_color(&g.out[i * 16..i * 16 + 7], &g.sh[i * 3 * kk..(i + 1) * 3 * kk], kk, &lut, [ex, ey, ez]);
        for c in 0..3 { g.cols[i * 4 + c] = (v[c] * 255.0 + 0.5) as u8; }
    }
    n
}
#[unsafe(no_mangle)]
pub extern "C" fn gs_cols_ptr() -> *const u8 { st().cols.as_ptr() }   // 色の先頭の位置

/// 【0.11207】軸ごとの分位 (0〜100 %、101 個ずつ。外れた粒に引かれない) を OUT_F64 に置く: [x の 101 個, y の 101 個, z の 101 個]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn gs_extent() { unsafe {
    let o = &st().out;
    let n = o.len() / 16;
    let out = &mut *(&raw mut OUT_F64);
    out.clear();
    for a in 0..3 {
        let mut v: Vec<f32> = (0..n).map(|i| o[i * 16 + a]).collect();
        v.sort_unstable_by(|x, y| x.total_cmp(y));
        for q in 0..=100usize { out.push(if n == 0 { 0.0 } else { v[(q * (n - 1)) / 100] as f64 }); }
    }
}}

/// 【0.11207】切り出し: 箱 (x0..x1, y0..y1, z0..z1) の中で、不透明度が min_op 以上のものだけを描く。返り: 残る数。全部残るなら印は持たない
#[unsafe(no_mangle)]
pub extern "C" fn gs_crop(x0: f32, x1: f32, y0: f32, y1: f32, z0: f32, z1: f32, min_op: f32) -> usize {
    let g = st();
    let n = g.out.len() / 16;
    let mut keep = vec![0u8; n];
    let mut c = 0;
    for i in 0..n {
        let o = &g.out[i * 16..i * 16 + 4];
        if o[0] >= x0 && o[0] <= x1 && o[1] >= y0 && o[1] <= y1 && o[2] >= z0 && o[2] <= z1 && o[3] >= min_op { keep[i] = 1; c += 1; }
    }
    g.keep = if c == n { Vec::new() } else { keep };
    c
}

/// 【0.11301】圧縮 PLY の sh の塊 (今の gs_chunk の範囲の点ごとに 3×kk バイト) の場所を教える。gs_chunk の前に呼ぶ。len 0 で外す
#[unsafe(no_mangle)]
pub extern "C" fn gs_sh_pending(data: *const u8, len: usize) { st().shbuf = (data as usize, len); }
