// 【追加 0.10982】3D メッシュの材質のファイル (.mtl) と貼る画像の TGA の読み。
//   ・obj_mtl_read: src/mesh/obj.ts の parseMtl・parseMapArgs (0.10981 まで) を写した。文字は JS の文字 (UTF-16) で受け取り、
//     JS の trim・split(/\s+/)・split(/\r?\n/)・toLowerCase・Number の決まりのまま読む。結果は JSON (takeResult)。
//     {"m": [[名前, 色 [r,g,b] か null (null = 既定の灰色), 不透明度か null, 画像の番号か -1, su, ou, sv, ov]…], "t": [[名前, clamp]…]}
//     同じ名前の newmtl は後の方 (Map の set と同じ)。画像は名前と clamp が同じなら 1 つ (JS は同じ物を使い回す)。
//   ・tga_pixels・tga_decode: src/app/formats/step/mesh-texture.ts の tgaPixels・decodeTga・rgbaOf (0.10981 まで) を写した。
//     画素は RGBA で RESULT (takeResult)。返り値は 幅 << 16 | 高さ (読めなければ 0)。
//   0.10981 までの TypeScript は tests/unit/ref/mesh-10982/ (試験 wasm-kernels-10982 が結果を比べる)。
use crate::base::xml::{js_number, js_ws, json_str, trim};

/// split(/\r?\n/)
fn lines(t: &[u16]) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let mut a = 0;
    for i in 0..t.len() {
        if t[i] == 10 {
            let e = if i > a && t[i - 1] == 13 { i - 1 } else { i };
            out.push(&t[a..e]);
            a = i + 1;
        }
    }
    out.push(&t[a..]);
    out
}
/// 空白を外した文字の split(/\s+/) (空なら [""])
fn ws_split(s: &[u16]) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let mut a = 0;
    let mut i = 0;
    while i < s.len() {
        if js_ws(s[i]) {
            out.push(&s[a..i]);
            while i < s.len() && js_ws(s[i]) { i += 1; }
            a = i;
        } else { i += 1; }
    }
    out.push(&s[a..]);
    out
}
/// JS の toLowerCase と小文字の ASCII の語を比べる (K の記号 U+212A も k になる)
fn lower_is(s: &[u16], w: &str) -> bool {
    let w = w.as_bytes();
    s.len() == w.len() && s.iter().zip(w).all(|(&c, &b)| {
        let l = if (65..=90).contains(&c) { c + 32 } else if c == 0x212A { 107 } else { c };
        l == b as u16
    })
}
fn is(s: &[u16], w: &str) -> bool { s.len() == w.len() && s.iter().zip(w.bytes()).all(|(&c, b)| c == b as u16) }   // s が w と同じか
/// /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i
fn num_like(s: &[u16]) -> bool {
    let d = |c: u16| (48..=57).contains(&c);
    let mut i = 0;
    if i < s.len() && (s[i] == 43 || s[i] == 45) { i += 1; }
    let a = i;
    while i < s.len() && d(s[i]) { i += 1; }
    if i > a {
        if i < s.len() && s[i] == 46 { i += 1; while i < s.len() && d(s[i]) { i += 1; } }
    } else {
        if i >= s.len() || s[i] != 46 { return false; }
        i += 1;
        let b = i;
        while i < s.len() && d(s[i]) { i += 1; }
        if i == b { return false; }
    }
    if i < s.len() && (s[i] == 101 || s[i] == 69) {
        i += 1;
        if i < s.len() && (s[i] == 43 || s[i] == 45) { i += 1; }
        let b = i;
        while i < s.len() && d(s[i]) { i += 1; }
        if i == b { return false; }
    }
    i == s.len()
}
/// map_Kd などの選択肢と、それに続く数の個数 (Wavefront の MTL の決まり。-o・-s・-t は 1〜3 個)
fn opt_range(t: &[u16]) -> Option<(usize, usize, u8)> {
    const O: &[(&str, usize, usize, u8)] = &[("-blendu", 1, 1, 0), ("-blendv", 1, 1, 0), ("-bm", 1, 1, 0), ("-boost", 1, 1, 0), ("-cc", 1, 1, 0), ("-clamp", 1, 1, 3),
        ("-imfchan", 1, 1, 0), ("-mm", 2, 2, 0), ("-o", 1, 3, 2), ("-s", 1, 3, 1), ("-t", 1, 3, 0), ("-texres", 1, 1, 0)];
    O.iter().find(|o| lower_is(t, o.0)).map(|o| (o.1, o.2, o.3))
}
struct MapArgs { name: Vec<u16>, s: [f64; 2], o: [f64; 2], clamp: bool }
/// map_Kd の行の残りを、選択肢 (-s・-o・-clamp) とファイルの名前に分ける
fn map_args(rest: &[u16]) -> MapArgs {
    let tk = ws_split(trim(rest));
    let mut r = MapArgs { name: Vec::new(), s: [1.0, 1.0], o: [0.0, 0.0], clamp: false };
    let mut i = 0;
    while i < tk.len() {
        let Some((lo, hi, kind)) = opt_range(tk[i]) else { break };
        let mut args: Vec<&[u16]> = Vec::new();
        i += 1;
        while args.len() < hi && i + 1 < tk.len() && (args.len() < lo || num_like(tk[i])) { args.push(tk[i]); i += 1; }
        let n = |j: usize, d: f64| { let v = args.get(j).map_or(f64::NAN, |a| js_number(a)); if v.is_finite() { v } else { d } };
        match kind {
            1 => r.s = [n(0, 1.0), n(1, 1.0)],
            2 => r.o = [n(0, 0.0), n(1, 0.0)],
            3 => r.clamp = args.first().is_some_and(|a| lower_is(a, "on")),
            _ => {}
        }
    }
    for (j, t) in tk[i..].iter().enumerate() { if j > 0 { r.name.push(32); } r.name.extend_from_slice(t); }
    r
}
/// Math.min(1, Math.max(0, v)) (-0 は 0)
fn clamp01(v: f64) -> f64 { if v > 1.0 { 1.0 } else if v > 0.0 { v } else { 0.0 } }
/// 数を JSON に (-0 は -0 のまま。JSON.parse('-0') は -0)
fn num(s: &mut String, v: f64) { if v == 0.0 && v.is_sign_negative() { s.push_str("-0"); } else { crate::base::xml::json_num(s, v); } }

struct Mat { color: Option<[f64; 3]>, opacity: Option<f64>, map: Option<(usize, [f64; 4])> }   // 材質 1 つ (色・不透明度・貼る画像の番号と拡大・移動)

/// 材質のファイル (.mtl) の newmtl ごとの色 (Kd) と不透明度 (d、無ければ 1 - Tr) と貼る画像 (map_Kd)。text は UTF-16 の文字
#[unsafe(no_mangle)]
pub unsafe extern "C" fn obj_mtl_read(text: *const u16, len: usize) { unsafe {
    let t: &[u16] = if len == 0 { &[] } else { std::slice::from_raw_parts(text, len) };
    let mut names: Vec<Vec<u16>> = Vec::new();
    let mut mats: Vec<Mat> = Vec::new();
    let mut texs: Vec<(Vec<u16>, bool)> = Vec::new();
    let mut name_at: std::collections::HashMap<Vec<u16>, usize> = std::collections::HashMap::new();   // 材質の名前 → 場所 (0.14101: 材質の多い MTL で並びを毎回探さない)
    let mut tex_at: std::collections::HashMap<(Vec<u16>, bool), usize> = std::collections::HashMap::new();   // 貼る画像 (名前・繰り返しの有無) → 場所
    let mut cur: Option<usize> = None;
    for raw in lines(t) {
        let tr = trim(raw);
        let tk = ws_split(tr);
        let k = tk[0];
        let arg = |j: usize| tk.get(j).map_or(f64::NAN, |a| js_number(a));
        if is(k, "newmtl") {
            let mut name: Vec<u16> = Vec::new();
            for (j, x) in tk[1..].iter().enumerate() { if j > 0 { name.push(32); } name.extend_from_slice(x); }
            // 同じ名前は前の場所を新しい材質にする (Map の set は順を変えない)
            let fresh = Mat { color: None, opacity: None, map: None };
            let at = match name_at.get(&name) {
                Some(&p) => { mats[p] = fresh; p }
                None => { name_at.insert(name.clone(), mats.len()); names.push(name); mats.push(fresh); mats.len() - 1 }
            };
            cur = Some(at);
            continue;
        }
        let Some(c) = cur else { continue };
        let m = &mut mats[c];
        if lower_is(k, "map_kd") && m.map.is_none() {
            let a = map_args(&tr[k.len()..]);
            if a.name.is_empty() { continue; }
            let ti = *tex_at.entry((a.name.clone(), a.clamp)).or_insert_with(|| { texs.push((a.name.clone(), a.clamp)); texs.len() - 1 });
            m.map = Some((ti, [a.s[0], a.o[0], a.s[1], a.o[1]]));
        } else if is(k, "Kd") && tk.len() >= 4 {
            let c = [arg(1), arg(2), arg(3)];
            if c.iter().all(|v| v.is_finite()) { m.color = Some([clamp01(c[0]), clamp01(c[1]), clamp01(c[2])]); }
        } else if is(k, "d") && arg(1).is_finite() { m.opacity = Some(clamp01(arg(1))); }
        else if is(k, "Tr") && arg(1).is_finite() && m.opacity.is_none() { m.opacity = Some(clamp01(1.0 - arg(1))); }
    }
    let mut s = String::from("{\"m\":[");
    for (i, (n, m)) in names.iter().zip(&mats).enumerate() {
        if i > 0 { s.push(','); }
        s.push('[');
        json_str(&mut s, n);
        s.push(',');
        match m.color { Some(c) => { s.push('['); for (j, v) in c.iter().enumerate() { if j > 0 { s.push(','); } num(&mut s, *v); } s.push(']'); } None => s.push_str("null") }
        s.push(',');
        match m.opacity { Some(v) => num(&mut s, v), None => s.push_str("null") }
        match m.map {
            Some((ti, x)) => { s.push(','); num(&mut s, ti as f64); for v in x { s.push(','); num(&mut s, v); } }
            None => s.push_str(",-1,0,0,0,0"),
        }
        s.push(']');
    }
    s.push_str("],\"t\":[");
    for (i, (n, cl)) in texs.iter().enumerate() {
        if i > 0 { s.push(','); }
        s.push('[');
        json_str(&mut s, n);
        s.push_str(if *cl { ",true]" } else { ",false]" });
    }
    s.push_str("]}");
    crate::set_result(s.into_bytes());
}}

/// TGA の見出しの幅 × 高さ (画素数)。見出しが短ければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tga_pixels(p: *const u8, n: usize) -> f64 { unsafe {
    if n < 18 { return 0.0; }
    let b = std::slice::from_raw_parts(p, n);
    (b[12] as u32 | (b[13] as u32) << 8) as f64 * (b[14] as u32 | (b[15] as u32) << 8) as f64
}}

/// 色の 1 つ (BGR の順。15・16 ビットは 5 ビットずつ、32 ビットは 4 つ目が α) を RGBA にする。α のビットが記述子に無ければ不透明
fn rgba_of(src: &[u8], o: usize, bits: u32, dst: &mut [u8], alpha_bits: u8) {
    if bits == 15 || bits == 16 {
        let v = src[o] as u32 | (src[o + 1] as u32) << 8;
        let c = |x: u32| (x as f64 * 255.0 / 31.0) as u8;
        dst[0] = c(v >> 10 & 31); dst[1] = c(v >> 5 & 31); dst[2] = c(v & 31);
        dst[3] = if bits == 16 && alpha_bits != 0 { if v & 0x8000 != 0 { 255 } else { 0 } } else { 255 };
    } else {
        dst[0] = src[o + 2]; dst[1] = src[o + 1]; dst[2] = src[o];
        dst[3] = if bits == 32 && alpha_bits != 0 { src[o + 3] } else { 255 };
    }
}

/// TGA を RGBA にする。型 1・2・3 (色の表・フルカラー・白黒) と RLE の 9・10・11、画素の深さ 8・15・16・24・32、
/// 原点 (左下が既定。記述子の bit 4 が右から、bit 5 が上から)。limit は画素数の上限 (MESH_TEXTURE_PIXELS)。読めなければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tga_decode(p: *const u8, n: usize, limit: f64) -> u32 { unsafe {
    if n < 18 { return 0; }
    let b = std::slice::from_raw_parts(p, n);
    match tga(b, limit) { Some((w, h, out)) => { crate::set_result(out); (w << 16 | h) as u32 } None => 0 }
}}
fn tga(b: &[u8], limit: f64) -> Option<(usize, usize, Vec<u8>)> {   // TGA を (幅, 高さ, RGBA) にする (読めない・大きすぎるときは None)
    let (id_len, cm_type, ty) = (b[0] as usize, b[1], b[2]);
    let cm_first = b[3] as i64 | (b[4] as i64) << 8;
    let cm_len = b[5] as usize | (b[6] as usize) << 8;
    let cm_depth = b[7] as u32;
    let w = b[12] as usize | (b[13] as usize) << 8;
    let h = b[14] as usize | (b[15] as usize) << 8;
    let (depth, desc) = (b[16] as u32, b[17]);
    let base = ty & !8;
    let rle = ty & 8 != 0;
    if !(1..=3).contains(&base) || w == 0 || h == 0 || w as f64 * h as f64 > limit { return None; }
    if base == 1 && (cm_type != 1 || (depth != 8 && depth != 16)) { return None; }
    if base == 2 && ![15, 16, 24, 32].contains(&depth) { return None; }
    if base == 3 && depth != 8 && depth != 16 { return None; }
    let alpha_bits = desc & 15;
    let mut p = 18 + id_len;
    // 色の表 (型 1)
    let mut pal: Option<Vec<u8>> = None;
    if cm_type == 1 {
        let cb = cm_depth.div_ceil(8) as usize;
        if !(2..=4).contains(&cb) || p + cm_len * cb > b.len() { return None; }
        if base == 1 {
            let mut v = vec![0u8; cm_len * 4];
            for i in 0..cm_len { rgba_of(b, p + i * cb, if cb == 2 { 16 } else { cb as u32 * 8 }, &mut v[i * 4..i * 4 + 4], alpha_bits); }
            pal = Some(v);
        }
        p += cm_len * cb;
    }
    let pb = if base == 3 && depth == 16 { 2 } else { depth.div_ceil(8) as usize };   // 1 画素のバイト数
    let np = w * h;
    let mut px = vec![0u8; np * pb];
    if !rle {
        if p + np * pb > b.len() { return None; }
        px.copy_from_slice(&b[p..p + np * pb]);
    } else {
        let mut k = 0;
        while k < np {
            if p >= b.len() { return None; }
            let c = b[p];
            p += 1;
            let cnt = (c & 127) as usize + 1;
            if k + cnt > np { return None; }
            if c & 128 != 0 {
                if p + pb > b.len() { return None; }
                for i in 0..cnt { px[(k + i) * pb..(k + i + 1) * pb].copy_from_slice(&b[p..p + pb]); }
                p += pb;
            } else {
                if p + cnt * pb > b.len() { return None; }
                px[k * pb..(k + cnt) * pb].copy_from_slice(&b[p..p + cnt * pb]);
                p += cnt * pb;
            }
            k += cnt;
        }
    }
    let mut out = vec![0u8; np * 4];
    let mut tmp = [0u8; 4];
    let (right, top) = (desc & 16 != 0, desc & 32 != 0);
    for y in 0..h {
        for x in 0..w {
            let s = (y * w + x) * pb;
            if base == 1 {
                let idx = (if pb == 2 { px[s] as i64 | (px[s + 1] as i64) << 8 } else { px[s] as i64 }) - cm_first;
                match &pal { Some(pl) if idx >= 0 && (idx as usize) < cm_len => tmp.copy_from_slice(&pl[idx as usize * 4..idx as usize * 4 + 4]), _ => tmp = [0; 4] }
            } else if base == 3 {
                tmp[0] = px[s]; tmp[1] = px[s]; tmp[2] = px[s];
                tmp[3] = if pb == 2 && alpha_bits != 0 { px[s + 1] } else { 255 };
            } else { rgba_of(&px, s, depth, &mut tmp, alpha_bits); }
            let dx = if right { w - 1 - x } else { x };
            let dy = if top { y } else { h - 1 - y };
            out[(dy * w + dx) * 4..(dy * w + dx) * 4 + 4].copy_from_slice(&tmp);
        }
    }
    Some((w, h, out))
}
