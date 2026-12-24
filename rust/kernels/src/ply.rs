// 【追加 0.9801】PLY の面 (メッシュ) の読みの芯: 要素を順に読み (ascii・2 進の両向き)、頂点の位置と色を持ち、面を色の組ごとの三角形の位置に並べる。
// src/mesh/ply.ts の readPly の要素の回り (0.6073〜0.9800) をそのまま写した。移す前の TypeScript は tests/unit/ref/ply-ts.ts に凍結し、試験 wasm-kernels-9801 が比べる。
// 見出しは JS が読み (plyHeader)、要素と欄の型・役目を表 (desc) にして渡す。色の組は JS が gb.bucket にし、位置を addMesh に渡す。
// 値の扱いは JS と同じ: 2 進は DataView の get*、ascii は /\S+/ の語を Number (jsnum.rs)、頂点の色は Float32Array に入れて平均する。
use crate::jsnum::{js_number, OpenMap};

struct Group { col: Option<[f64; 3]>, pos: Vec<f64> }   // 色の同じ面の組 (色と、三角形の点)
struct Ply { groups: Vec<Group>, faces: f64, bad: f64, nv: f64, has_v: bool, trunc: i32, err: [i32; 3] }   // PLY を読んだ結果 (色ごとの組・面と壊れた面の数・途中で切れているか・誤り)
static mut P: Option<Ply> = None;
#[allow(static_mut_refs)]
fn st() -> &'static mut Ply { unsafe { P.as_mut().expect("ply_read が先") } }   // 読み込んだ PLY の置き場 (ply_read が先に呼ばれていること)

const SIZE: [usize; 9] = [0, 1, 1, 2, 2, 4, 4, 4, 8];

struct Rd<'a> { d: &'a [u8], p: usize, ascii: bool, little: bool, over: bool }   // 値を順に読む読み手 (文字か 2 進か・バイトの順・終わりを超えたか)
impl Rd<'_> {
    /// 1 つの値 (ty は 1 i8・2 u8・3 i16・4 u16・5 i32・6 u32・7 f32・8 f64、0 は知らない型)。知らない型の 2 進は Err
    #[inline]
    fn num(&mut self, ty: u32) -> Result<f64, ()> {
        if self.ascii {
            // 次の語 (空白は 09〜0D・20・A0。latin1 の \s)
            let d = self.d;
            let mut i = self.p;
            while i < d.len() && is_ws(d[i]) { i += 1; }
            // 語が無い: JS の正規表現 (g) は失敗すると lastIndex を 0 に戻すので、次はファイルの頭 (見出し) から読む
            if i >= d.len() { self.p = 0; self.over = true; return Ok(f64::NAN); }
            let a = i;
            while i < d.len() && !is_ws(d[i]) { i += 1; }
            self.p = i;
            return Ok(js_number(&d[a..i]));
        }
        if ty == 0 || ty > 8 { return Err(()); }
        let n = SIZE[ty as usize];
        if self.p + n > self.d.len() { self.over = true; self.p += n; return Ok(f64::NAN); }
        let b = &self.d[self.p..self.p + n];
        self.p += n;
        let le = self.little;
        macro_rules! g { ($t:ty, $n:expr) => {{ let mut a = [0u8; $n]; a.copy_from_slice(b); if le { <$t>::from_le_bytes(a) } else { <$t>::from_be_bytes(a) } }} }
        Ok(match ty {
            1 => b[0] as i8 as f64, 2 => b[0] as f64,
            3 => g!(i16, 2) as f64, 4 => g!(u16, 2) as f64,
            5 => g!(i32, 4) as f64, 6 => g!(u32, 4) as f64,
            7 => g!(f32, 4) as f64, _ => g!(f64, 8),
        })
    }
}
#[inline]
fn is_ws(c: u8) -> bool { c == 32 || (9..=13).contains(&c) || c == 0xA0 }   // 空白の文字か
#[inline]
fn js_round(v: f64) -> f64 {   // JS の Math.round と同じ丸め
    if !v.is_finite() { return v; }
    let f = v.floor();
    let r = if v - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && v.is_sign_negative() { -0.0 } else { r }
}
/// (x) => Math.round(Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0.72)) * 15) / 15
#[inline]
fn qz(x: f64) -> f64 {
    let x = if x.is_finite() { x } else { 0.72 };
    let a = if x > 0.0 { x } else { 0.0 };
    let b = if a < 1.0 { a } else { 1.0 };
    js_round(b * 15.0) / 15.0
}

/// 本体を読む。desc: 要素ごとに [種類 (0 ほか・1 vertex・2 face), 数, 欄の数, ix, iy, iz, ir, ig, ib, iIdx, 色の倍率 r g b] の 13 個と、
/// 欄ごとに [リストか, 型 (リストは数の型), リストの中の型] の 3 個。返り: 0 読めた、1 リストの数が正しくない (ply_state(1) が要素)、
/// 2 知らない型 (ply_state(1) 要素・(2) 欄・(3) 0 型・1 数の型・2 中の型)、3 頂点の要素に x y z が無い
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ply_read(data: *const u8, len: usize, ascii: u32, little: u32, body_at: usize, desc: *const f64, nel: usize) -> u32 { unsafe {
    P = Some(Ply { groups: Vec::new(), faces: 0.0, bad: 0.0, nv: 0.0, has_v: false, trunc: -1, err: [-1; 3] });
    let s = st();
    let d = crate::bytes(data, len);
    let mut rd = Rd { d, p: body_at, ascii: ascii != 0, little: little != 0, over: false };
    // 表を読む
    let mut at = 0usize;
    let dv = |k: usize| *desc.add(k);
    let mut v: Vec<f64> = Vec::new();
    let mut vc: Option<Vec<f32>> = None;
    let mut gmap: OpenMap<[u64; 3]> = OpenMap::new();
    let mut none_group: Option<usize> = None;
    for e in 0..nel {
        let (kind, n, np) = (dv(at) as u32, dv(at + 1), dv(at + 2) as usize);
        let ix = dv(at + 3) as i32; let iy = dv(at + 4) as i32; let iz = dv(at + 5) as i32;
        let ir = dv(at + 6) as i32; let ig = dv(at + 7) as i32; let ib = dv(at + 8) as i32; let i_idx = dv(at + 9) as i32;
        let (sr, sg, sb) = (dv(at + 10), dv(at + 11), dv(at + 12));
        at += 13;
        let props: Vec<(bool, u32, u32)> = (0..np).map(|q| (dv(at + q * 3) != 0.0, dv(at + q * 3 + 1) as u32, dv(at + q * 3 + 2) as u32)).collect();
        at += np * 3;
        let has_col = ir >= 0 && ig >= 0 && ib >= 0;
        let is_v = kind == 1; let is_f = kind == 2;
        if is_v && (ix < 0 || iy < 0 || iz < 0) { s.err = [e as i32, -1, -1]; return 3; }   // 頂点に x y z が無い (JS が断る)
        if is_v {
            // 【修正 0.11931】見出しの数が大きすぎる (壊れた・途中で切れた) ときは、残りのバイトに入りうる数までの置き場にする (足りなくなる前に
            // rd.over で抜ける)。前は 40 億などで掛け算があふれるか確保に失敗し、部品が止まった
            let row: usize = if ascii != 0 { np * 2 } else { props.iter().map(|&(list, t1, _)| SIZE.get(t1 as usize).copied().unwrap_or(0).max(list as usize)).sum() };
            let fit = d.len().saturating_sub(rd.p) / row.max(1) + 2;
            let nn = if n < fit as f64 { n as usize } else { fit };
            crate::reserve_heap(nn * 40);
            s.nv = n; s.has_v = true;
            v = vec![0.0; nn * 3];
            vc = if has_col { Some(vec![0f32; nn * 3]) } else { None };
        }
        if np == 0 { continue; }   // 【修正 0.11931】欄の無い要素は読む物が無い (前は見出しの数だけ空で回り、大きな数だと終わらなかった)
        let mut row = vec![0f64; np];
        let mut idx: Vec<f64> = Vec::new();
        let rowv = |row: &Vec<f64>, q: i32| if q >= 0 { row[q as usize] } else { f64::NAN };
        let mut r = 0f64;
        while r < n {
            for (q, &(list, t1, t2)) in props.iter().enumerate() {
                if list {
                    let cnt = match rd.num(t1) { Ok(x) => x, Err(()) => { s.err = [e as i32, q as i32, 1]; return 2; } };
                    if !(cnt >= 0.0 && cnt < (1 << 20) as f64) { s.err = [e as i32, -1, -1]; return 1; }
                    if q as i32 == i_idx {
                        idx.clear();
                        let mut k = 0f64;
                        while k < cnt { match rd.num(t2) { Ok(x) => idx.push(x), Err(()) => { s.err = [e as i32, q as i32, 2]; return 2; } } k += 1.0; }
                    } else {
                        let mut k = 0f64;
                        while k < cnt { if rd.num(t2).is_err() { s.err = [e as i32, q as i32, 2]; return 2; } k += 1.0; }
                    }
                } else {
                    row[q] = match rd.num(t1) { Ok(x) => x, Err(()) => { s.err = [e as i32, q as i32, 0]; return 2; } };
                }
            }
            if rd.over { s.trunc = e as i32; break; }
            let ri = r as usize;
            if is_v {
                v[ri * 3] = rowv(&row, ix); v[ri * 3 + 1] = rowv(&row, iy); v[ri * 3 + 2] = rowv(&row, iz);
                if let Some(c) = vc.as_mut() { c[ri * 3] = (rowv(&row, ir) * sr) as f32; c[ri * 3 + 1] = (rowv(&row, ig) * sg) as f32; c[ri * 3 + 2] = (rowv(&row, ib) * sb) as f32; }
            } else if is_f && s.has_v && i_idx >= 0 {
                let nvf = s.nv;
                if idx.len() < 3 || idx.iter().any(|&i| !(i >= 0.0 && i < nvf && i.fract() == 0.0)) { s.bad += 1.0; r += 1.0; continue; }
                s.faces += 1.0;
                let col: Option<[f64; 3]> = if has_col {
                    Some([rowv(&row, ir) * sr, rowv(&row, ig) * sg, rowv(&row, ib) * sb])
                } else if let Some(c) = vc.as_ref() {
                    let mut a = [0f64; 3];
                    for &i in &idx { let i = i as usize; a[0] += c[i * 3] as f64; a[1] += c[i * 3 + 1] as f64; a[2] += c[i * 3 + 2] as f64; }
                    let l = idx.len() as f64;
                    Some([a[0] / l, a[1] / l, a[2] / l])
                } else { None };
                let gi = match col {
                    Some(c) => {
                        let q = [qz(c[0]), qz(c[1]), qz(c[2])];
                        let key = [q[0].to_bits(), q[1].to_bits(), q[2].to_bits()];
                        let h = key[0] ^ key[1].rotate_left(21) ^ key[2].rotate_left(42);
                        match gmap.get_or_insert(key, h, s.groups.len() as u32) {
                            Some(g) => g as usize,
                            None => { s.groups.push(Group { col: Some(q), pos: Vec::new() }); s.groups.len() - 1 }
                        }
                    }
                    None => match none_group { Some(g) => g, None => { s.groups.push(Group { col: None, pos: Vec::new() }); none_group = Some(s.groups.len() - 1); s.groups.len() - 1 } },
                };
                let g = &mut s.groups[gi].pos;
                let i0 = idx[0] as usize;
                for k in 1..idx.len() - 1 {
                    for vi in [i0, idx[k] as usize, idx[k + 1] as usize] { g.extend_from_slice(&v[vi * 3..vi * 3 + 3]); }
                }
            }
            r += 1.0;
        }
        if rd.over { break; }
    }
    0
}}
/// 0 面の数・1 誤りの要素・2 誤りの欄・3 誤りの種類・4 切れた要素 (無ければ -1)・5 番号の正しくない面・6 頂点の数・7 頂点の要素があったか・8 色の組の数
#[unsafe(no_mangle)]
pub extern "C" fn ply_state(k: u32) -> f64 {
    let s = st();
    match k { 0 => s.faces, 1 => s.err[0] as f64, 2 => s.err[1] as f64, 3 => s.err[2] as f64, 4 => s.trunc as f64, 5 => s.bad, 6 => s.nv, 7 => s.has_v as u32 as f64, _ => s.groups.len() as f64 }
}
/// 色の組 g の色 (k = 0〜2)、k = 3 は色があれば 1
#[unsafe(no_mangle)]
pub extern "C" fn ply_group_col(g: usize, k: u32) -> f64 {
    match st().groups[g].col { Some(c) if k < 3 => c[k as usize], Some(_) => 1.0, None => 0.0 }
}
#[unsafe(no_mangle)]
pub extern "C" fn ply_group_ptr(g: usize) -> usize { st().groups[g].pos.as_ptr() as usize }   // グループ g の位置の並びの先頭の位置
#[unsafe(no_mangle)]
pub extern "C" fn ply_group_len(g: usize) -> usize { st().groups[g].pos.len() }   // グループ g の位置の並びの長さ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ply_free() { unsafe { P = None; }}   // 読み込んだ PLY を捨てる
