// 【追加 0.9801】Wavefront OBJ の読みの芯: 行を分け、v・vn・vt・f の行を数にし、面を材質と色の組 (chunk) の位置・法線・添字・uv に並べる。
// src/mesh/obj.ts の readObj (0.1168〜0.9800) の行の回りをそのまま写した。移す前の TypeScript は tests/unit/ref/obj-ts.ts に凍結し、試験 wasm-kernels-9801 が比べる。
// 文字は JS が decodeText で読んだ文字列を UTF-8 にして置く。o・g・usemtl・mtllib・l などの行は JS に返して JS が読む (obj_next が 1 を返す)。
// 要素 (o・g の後の最初の面) と入れ物 (材質と色の組の最初の面) は JS が作るので、要るときは行を進めずに 2・3 を返し、JS が作ってから同じ行を読み直す。
// 数の読みは JS と同じ (単項の + は Number、番号は parseInt、空白は \s。jsnum.rs)。
use crate::jsnum::{js_number, js_parse_int, split_ws, FxMap, OpenMap};

struct Chunk {
    col: Option<[f64; 3]>,     // 面の色 (平均を 15 段に丸めたもの。数でなければ NaN)
    uvxf: Option<[f64; 4]>,    // 貼る画像の -s・-o (u の倍率・ずらし、v の倍率・ずらし)
    pos: Vec<f64>, nrm: Vec<f64>, idx: Vec<u32>, uv: Vec<f64>,
    map: OpenMap<u64>,                 // 法線つきの頂点 (鍵 = cn × 67108864 + cv の f64 のビット)
    smap: OpenMap<(u32, i64, u32)>,    // 画像つきの頂点 (cv, ct, cn)
    flat: Vec<f64>, flat_uv: Vec<f64>,
}
struct Obj {   // OBJ を読む作業の状態 (頂点・色・法線・貼り付けの座標・材質ごとの塊・数)
    text: Vec<u8>,
    p: usize,
    v: Vec<f64>, c: Vec<f64>, n: Vec<f64>, vt: Vec<f64>,
    has_colors: bool, color_varies: bool,
    vt_count: f64, faces: f64, ngons: f64, bad_refs: f64,
    chunks: Vec<Chunk>,
    chunk_of: FxMap<(u32, [u64; 3], bool), usize>,
    mtls: Vec<Option<[f64; 4]>>,
    cur: u32,
    need_el: bool,
    line: Vec<u8>,     // 続き行 (\) をつないだ行・JS に返す行
    tok: Vec<(usize, usize)>,
    cv: Vec<usize>, cn: Vec<f64>, ct: Vec<i64>,
    ids: Vec<u32>,
}
static mut O: Option<Obj> = None;
#[allow(static_mut_refs)]
fn o() -> &'static mut Obj { unsafe { O.as_mut().expect("obj_begin が先") } }   // 読んでいる途中の OBJ (obj_begin が先に呼ばれていること)

/// 文字 (UTF-8) を置く場所を作る (JS が len バイトを書き込む)。前の読みは捨てる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn obj_begin(len: usize) -> *mut u8 { unsafe {
    O = None;
    crate::reserve_heap(len.saturating_mul(4));   // 位置・法線・入れ物の並びの分 (文字の 4 倍のおよそ)
    O = Some(Obj {
        text: vec![0u8; len], p: 0, v: Vec::new(), c: Vec::new(), n: Vec::new(), vt: Vec::new(),
        has_colors: false, color_varies: false, vt_count: 0.0, faces: 0.0, ngons: 0.0, bad_refs: 0.0,
        chunks: Vec::new(), chunk_of: FxMap::default(), mtls: Vec::new(), cur: 0, need_el: true,
        line: Vec::new(), tok: Vec::new(), cv: Vec::new(), cn: Vec::new(), ct: Vec::new(), ids: Vec::new(),
    });
    o().text.as_mut_ptr()
}}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn obj_free() { unsafe { O = None; }}   // 読んだ物を放す
/// 材質を登録する (番号は 0 から順)。has なら貼る画像の -s・-o
#[unsafe(no_mangle)]
pub extern "C" fn obj_mtl(has: u32, x0: f64, x1: f64, x2: f64, x3: f64) -> u32 {
    let s = o();
    s.mtls.push(if has != 0 { Some([x0, x1, x2, x3]) } else { None });
    (s.mtls.len() - 1) as u32
}
/// 今の材質 (usemtl)
#[unsafe(no_mangle)]
pub extern "C" fn obj_use(id: u32) { o().cur = id; }
/// o・g の後: 次の面で要素を作る (JS の el = -1)
#[unsafe(no_mangle)]
pub extern "C" fn obj_need_el(v: u32) { o().need_el = v != 0; }
/// JS に返した行 (obj_next が 1 のとき) の位置と長さ
#[unsafe(no_mangle)]
pub extern "C" fn obj_line_ptr() -> *const u8 { o().line.as_ptr() }
#[unsafe(no_mangle)]
pub extern "C" fn obj_line_len() -> usize { o().line.len() }   // JS に返した行の長さ
/// 数: 0 頂点・1 法線・2 vt の行・3 面・4 5 角以上の面・5 番号の正しくない面・6 色あり・7 色が変わる・8 位置の並びの場所・9 今の位置 (バイト)
#[unsafe(no_mangle)]
pub extern "C" fn obj_stat(k: u32) -> f64 {
    let s = o();
    match k {
        0 => (s.v.len() / 3) as f64, 1 => (s.n.len() / 3) as f64, 2 => s.vt_count, 3 => s.faces, 4 => s.ngons, 5 => s.bad_refs,
        6 => s.has_colors as u32 as f64, 7 => s.color_varies as u32 as f64, 8 => s.v.as_ptr() as usize as f64, _ => s.p as f64,
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn obj_chunk_count() -> usize { o().chunks.len() }   // 入れ物 (材質・要素ごとの面のまとまり) の数
/// 入れ物 i の色 (k = 0〜2。色が無ければ 3 で 0 を返す)
#[unsafe(no_mangle)]
pub extern "C" fn obj_chunk_col(i: usize, k: u32) -> f64 {
    match o().chunks[i].col { Some(c) if k < 3 => c[k as usize], Some(_) => 1.0, None => 0.0 }
}
/// 入れ物 i の並び (0 位置・1 法線・2 添字 (u32)・3 uv・4 平らな位置・5 平らな uv) の場所と長さ
#[unsafe(no_mangle)]
pub extern "C" fn obj_chunk_ptr(i: usize, kind: u32) -> usize {
    let c = &o().chunks[i];
    match kind { 0 => c.pos.as_ptr() as usize, 1 => c.nrm.as_ptr() as usize, 2 => c.idx.as_ptr() as usize, 3 => c.uv.as_ptr() as usize, 4 => c.flat.as_ptr() as usize, _ => c.flat_uv.as_ptr() as usize }
}
#[unsafe(no_mangle)]
pub extern "C" fn obj_chunk_len(i: usize, kind: u32) -> usize {   // 塊 i の並びの長さ (種類 0 位置・1 法線・2 番号・3 UV・4 平らな面の位置・ほか平らな面の UV)
    let c = &o().chunks[i];
    match kind { 0 => c.pos.len(), 1 => c.nrm.len(), 2 => c.idx.len(), 3 => c.uv.len(), 4 => c.flat.len(), _ => c.flat_uv.len() }
}
/// o・g の前の flush の後: 入れ物を空に
#[unsafe(no_mangle)]
pub extern "C" fn obj_flush() { let s = o(); s.chunks.clear(); s.chunk_of.clear(); }

/// JS の Math.round
#[inline]
fn js_round(v: f64) -> f64 {
    if !v.is_finite() { return v; }
    let f = v.floor();
    let r = if v - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && v.is_sign_negative() { -0.0 } else { r }
}
/// (x) => Math.round(Math.min(1, Math.max(0, x)) * 15) / 15
#[inline]
fn q15(x: f64) -> f64 {
    let a = if x.is_nan() { f64::NAN } else if x > 0.0 { x } else { 0.0 };
    let b = if a.is_nan() { f64::NAN } else if a < 1.0 { a } else { 1.0 };
    js_round(b * 15.0) / 15.0
}
#[inline]
fn num_or0(v: f64) -> f64 { if v.is_nan() || v == 0.0 { 0.0 } else { v } }   // +t || 0

/// 次の行へ進む。0 終わり、1 JS が読む行 (obj_line_ptr)、2 要素が要る (JS が作り obj_need_el(0) の後に呼び直す)、3 入れ物ができた (最後の入れ物。JS が gb.bucket を作る)
#[unsafe(no_mangle)]
pub extern "C" fn obj_next() -> u32 {
    let s = o();
    let len = s.text.len();
    loop {
        if s.p >= len { return 0; }
        // 1 行 (行末の \ で次の行へ続ける)
        let p0 = s.p;
        let mut e = s.text[p0..].iter().position(|&c| c == b'\n').map_or(len, |k| p0 + k);
        let mut np = e + 1;
        let joined = s.text[p0..e].last() == Some(&b'\\') && np < len;
        if joined {
            s.line.clear();
            s.line.extend_from_slice(&s.text[p0..e]);
            while s.line.last() == Some(&b'\\') && np < len {
                s.line.pop();
                s.line.push(b' ');
                e = s.text[np..].iter().position(|&c| c == b'\n').map_or(len, |k| np + k);
                s.line.extend_from_slice(&s.text[np..e]);
                np = e + 1;
            }
        }
        // 行の切れ端 (s の借りと切り離す。text・line はこの行を読み終わるまで書き換えない)
        let line: &[u8] = unsafe { let l: &[u8] = if joined { &s.line } else { &s.text[p0..e] }; std::slice::from_raw_parts(l.as_ptr(), l.len()) };
        let c0 = line.first().copied().unwrap_or(0);
        if c0 == b'#' || line.len() < 2 { s.p = np; continue; }
        if c0 >= 0x80 { if !joined { s.line.clear(); s.line.extend_from_slice(&s.text[p0..e]); } s.p = np; return 1; }
        let c1 = line[1];
        if c0 == b'v' {
            if c1 == b' ' || c1 == b'\t' || c1 == b'n' || c1 == b't' {
                split_ws(line, 0, line.len(), &mut s.tok);
                let t = |i: usize, s: &Obj| s.tok.get(i).map_or(f64::NAN, |&(a, b)| js_number(&line[a..b]));
                if c1 == b'n' {
                    let (x, y, z) = (num_or0(t(1, s)), num_or0(t(2, s)), num_or0(t(3, s)));
                    s.n.push(x); s.n.push(y); s.n.push(z);
                } else if c1 == b't' {
                    s.vt_count += 1.0;
                    let (u0, v0) = (t(1, s), t(2, s));
                    s.vt.push(if u0.is_finite() { u0 } else { 0.0 }); s.vt.push(if v0.is_finite() { v0 } else { 0.0 });
                } else {
                    let (x, y, z) = (num_or0(t(1, s)), num_or0(t(2, s)), num_or0(t(3, s)));
                    s.v.push(x); s.v.push(y); s.v.push(z);
                    if s.tok.len() >= 7 {
                        let (r, g, b) = (t(4, s), t(5, s), t(6, s));
                        if !s.has_colors && s.v.len() > 3 { for _ in 0..(s.v.len() / 3 - 1) { s.c.push(1.0); s.c.push(1.0); s.c.push(1.0); } }
                        s.has_colors = true;
                        s.c.push(r); s.c.push(g); s.c.push(b);
                        if !s.color_varies && s.c.len() > 3 && (r != s.c[0] || g != s.c[1] || b != s.c[2]) { s.color_varies = true; }
                    } else if s.has_colors { s.c.push(1.0); s.c.push(1.0); s.c.push(1.0); }
                }
            }
            s.p = np;
            continue;
        }
        if c0 == b'f' && (c1 == b' ' || c1 == b'\t') {
            if s.need_el { return 2; }
            match face(s, line) {
                Some(r) => return r,   // 入れ物ができた (同じ行を読み直す)
                None => { s.p = np; continue; }
            }
        }
        // JS が読む行
        if !joined { s.line.clear(); s.line.extend_from_slice(&s.text[p0..e]); }
        s.p = np;
        return 1;
    }
}

/// f の行。入れ物を作ったら Some(3) (行は進めない)、ほかは None
fn face(s: &mut Obj, line: &[u8]) -> Option<u32> {
    split_ws(line, 0, line.len(), &mut s.tok);
    let n_v = (s.v.len() / 3) as f64;
    let n_n = (s.n.len() / 3) as f64;
    let n_t = (s.vt.len() / 2) as f64;
    s.cv.clear(); s.cn.clear(); s.ct.clear();
    let mut ok = true;
    for k in 1..s.tok.len() {
        let (a, b) = s.tok[k];
        let tok = &line[a..b];
        let s1 = tok.iter().position(|&c| c == b'/');
        let mut vi = js_parse_int(match s1 { Some(i) => &tok[..i], None => tok });
        let mut ni = -1.0f64;
        let mut ti = -1.0f64;
        if let Some(i1) = s1 {
            let s2 = tok[i1 + 1..].iter().position(|&c| c == b'/').map(|k| i1 + 1 + k);
            if let Some(i2) = s2 && i2 + 1 < tok.len() { ni = js_parse_int(&tok[i2 + 1..]); ni = if ni < 0.0 { n_n + ni } else { ni - 1.0 }; }
            let tt = &tok[i1 + 1..s2.unwrap_or(tok.len())];
            if !tt.is_empty() {
                ti = js_parse_int(tt);
                ti = if !ti.is_finite() { -1.0 } else if ti < 0.0 { n_t + ti } else { ti - 1.0 };
                if ti >= n_t || ti < 0.0 { ti = -1.0; }
            }
        }
        if !vi.is_finite() { ok = false; break; }
        vi = if vi < 0.0 { n_v + vi } else { vi - 1.0 };
        if vi < 0.0 || vi >= n_v { ok = false; break; }
        if ni >= n_n || ni < -1.0 { ni = -1.0; }
        s.cv.push(vi as usize); s.cn.push(ni); s.ct.push(ti as i64);
    }
    if !ok || s.cv.len() < 3 { s.bad_refs += 1.0; return None; }
    // 色と入れ物
    let mut col: Option<[f64; 3]> = None;
    if s.has_colors && s.color_varies {
        let (mut r, mut g, mut b) = (0.0f64, 0.0f64, 0.0f64);
        for &vi in &s.cv { r += s.c[vi * 3]; g += s.c[vi * 3 + 1]; b += s.c[vi * 3 + 2]; }
        let l = s.cv.len() as f64;
        col = Some([q15(r / l), q15(g / l), q15(b / l)]);
    }
    let bits = |x: f64| if x.is_nan() { u64::MAX } else { x.to_bits() };
    let key = (s.cur, col.map_or([0; 3], |c| [bits(c[0]), bits(c[1]), bits(c[2])]), col.is_some());
    let ci = match s.chunk_of.get(&key) {
        Some(&i) => i,
        None => {
            let uvxf = s.mtls.get(s.cur as usize).copied().flatten();
            s.chunks.push(Chunk { col, uvxf, pos: Vec::new(), nrm: Vec::new(), idx: Vec::new(), uv: Vec::new(), map: OpenMap::new(), smap: OpenMap::new(), flat: Vec::new(), flat_uv: Vec::new() });
            s.chunk_of.insert(key, s.chunks.len() - 1);
            return Some(3);
        }
    };
    s.faces += 1.0;
    if s.cv.len() > 4 { s.ngons += 1.0; }
    let all_n = s.cn.iter().all(|&x| x >= 0.0);
    let mut ids = std::mem::take(&mut s.ids);
    ids.clear();
    let (v, n, vt) = (&s.v, &s.n, &s.vt);
    let ch = &mut s.chunks[ci];
    let cv = &s.cv; let cn = &s.cn; let ct = &s.ct;
    if let Some(x) = ch.uvxf {
        let uv_at = |k: usize, out: &mut Vec<f64>| {
            let ti = ct[k];
            if ti < 0 { out.push(0.0); out.push(0.0); return; }
            let ti = ti as usize;
            out.push(x[0] * vt[ti * 2] + x[1]); out.push(1.0 - (x[2] * vt[ti * 2 + 1] + x[3]));
        };
        if all_n {
            for i in 0..cv.len() {
                let key = (cv[i] as u32, ct[i], cn[i] as u32);
                let h = (key.0 as u64) ^ ((key.1 as u64) << 21) ^ ((key.2 as u64) << 42) ^ ((key.2 as u64) >> 22);
                let id = match ch.smap.get_or_insert(key, h, (ch.pos.len() / 3) as u32) {
                    Some(id) => id,
                    None => {
                        let id = (ch.pos.len() / 3) as u32;
                        ch.pos.extend_from_slice(&v[cv[i] * 3..cv[i] * 3 + 3]);
                        let ni = cn[i] as usize;
                        ch.nrm.extend_from_slice(&n[ni * 3..ni * 3 + 3]);
                        uv_at(i, &mut ch.uv);
                        id
                    }
                };
                ids.push(id);
            }
            for i in 1..ids.len().saturating_sub(1) { ch.idx.push(ids[0]); ch.idx.push(ids[i]); ch.idx.push(ids[i + 1]); }
        } else {
            for i in 1..cv.len() - 1 {
                for k in [0, i, i + 1] { let vi = cv[k]; ch.flat.extend_from_slice(&v[vi * 3..vi * 3 + 3]); uv_at(k, &mut ch.flat_uv); }
            }
        }
    } else if all_n {
        for i in 0..cv.len() {
            let key = (cn[i] * 67108864.0 + cv[i] as f64).to_bits();
            let id = match ch.map.get_or_insert(key, key, (ch.pos.len() / 3) as u32) {
                Some(id) => id,
                None => {
                    let id = (ch.pos.len() / 3) as u32;
                    ch.pos.extend_from_slice(&v[cv[i] * 3..cv[i] * 3 + 3]);
                    let ni = cn[i] as usize;
                    ch.nrm.extend_from_slice(&n[ni * 3..ni * 3 + 3]);
                    id
                }
            };
            ids.push(id);
        }
        for i in 1..ids.len().saturating_sub(1) { ch.idx.push(ids[0]); ch.idx.push(ids[i]); ch.idx.push(ids[i + 1]); }
    } else {
        let v0 = cv[0] * 3;
        for i in 1..cv.len() - 1 {
            let (v1, v2) = (cv[i] * 3, cv[i + 1] * 3);
            ch.flat.extend_from_slice(&v[v0..v0 + 3]); ch.flat.extend_from_slice(&v[v1..v1 + 3]); ch.flat.extend_from_slice(&v[v2..v2 + 3]);
        }
    }
    s.ids = ids;
    None
}
