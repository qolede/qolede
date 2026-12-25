// 【追加 0.9781】点群の読み取りの芯: 間引き (Sampler) と、決まった長さの記録 (LAS・LAZ の点・PLY・PCD の 2 進) を数にする所と、PCD の LZF の展開。
// src/app/formats/points/point-read.ts の Sampler (add・useHeaderRange・finish)・lasPointRaw・ColShift・PLY と PCD の 2 進の読み・lzfDecompress
// (0.503〜0.9780) をそのまま写した。移す前の TypeScript は tests/unit/ref/point-read-ts.ts に凍結し、試験 wasm-kernels-9781 が結果を比べる。
// 間引きの状態と取った点の並びは部品の中に置いたまま (点群を 1 つ読むごとに JS が openKernels で部品を起こし、読み終わったら捨てる)。
// 値の型の換え方は JS と同じにする: Float32Array へは f64 → f32 の丸め、Uint8Array へは ToUint8 (小数は 0 の方へ切り、256 で割った余り、
// 数でなければ 0)、Math.round は 0.5 を上へ丸める。乱数 (xorshift) も同じ並び。
use crate::bytes;

/// 間引き。JS の Sampler と同じ: 上限 cap を超えないよう等間隔 (stride は JS が決めて渡す) で取り、上限を超えたら一様な乱数で入れ替える
pub(crate) struct Sampler {
    cap: f64,
    n: usize,              // 取った数
    taken: f64,            // stride で受け取った数
    rng: u32,
    org: Option<[f64; 3]>, // 最初に取った点 (座標はここからの差で持つ)
    min: [f64; 3],
    max: [f64; 3],
    pos: Vec<f32>,
    col: Option<Vec<u8>>,
    inten: Option<Vec<f32>>,
    cls: Option<Vec<u8>>,
    has_col: bool,
    has_inten: bool,
    has_cls: bool,
    i_min: f64,
    i_max: f64,
    wh_seen: f64,          // 除外の印 (withheld) を確かめた点の数 (LAS)
    wh_n: f64,             // 除外の印の付いた点の数
    out_org: [f64; 3],     // finish で決めた原点
    out_flags: u32,        // finish の結果: 1 色・2 強度・4 分類
}

static mut S: Option<Sampler> = None;

#[allow(static_mut_refs)]
pub(crate) fn s() -> &'static mut Sampler { unsafe { S.as_mut().expect("pts_new が先") } }   // 標本の取り出し口 (pts_new が先に呼ばれていること)

/// JS の ToUint8 (Uint8Array に入れるときの換え方)
#[inline]
pub(crate) fn to_u8(v: f64) -> u8 {
    if (0.0..256.0).contains(&v) { return v as u8; }   // よくある所は割り算なしで (as は 0 の方へ切る)
    if !v.is_finite() { return 0; }
    v.trunc().rem_euclid(256.0) as u8
}
/// JS の ToInt32
#[inline]
pub(crate) fn to_i32(v: f64) -> i32 {
    if v > -2147483649.0 && v < 2147483648.0 { return v as i32; }   // よくある所は割り算なしで
    if !v.is_finite() { return 0; }
    v.trunc().rem_euclid(4294967296.0) as u64 as u32 as i32
}
/// JS の Math.round (0.5 は大きい方へ。-0.5〜-0 は -0)
#[inline]
fn js_round(v: f64) -> f64 {
    if !v.is_finite() { return v; }
    let f = v.floor();
    let r = if v - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && v.is_sign_negative() { -0.0 } else { r }   // -0.5 以上で負の数・-0 は -0 (JS と同じ)
}
#[inline]
fn fin(v: f64) -> bool { v.is_finite() }   // 有限の数か

impl Sampler {
    fn rand(&mut self) -> f64 {   // 0 以上 1 未満の乱数 (xorshift。種が同じなら同じ並び)
        let mut x = self.rng;
        x ^= x << 13; x ^= x >> 17; x ^= x << 5;
        self.rng = x;
        x as f64 / 4294967296.0
    }
    /// JS の Sampler.add と同じ
    #[inline]
    pub(crate) fn add(&mut self, x: f64, y: f64, z: f64, r: f64, g: f64, b: f64, i: f64, c: f64) {
        if !(fin(x) && fin(y) && fin(z)) { return; }
        if let Some(o) = self.org
            && !(fin(((x - o[0]) as f32) as f64) && fin(((y - o[1]) as f32) as f64) && fin(((z - o[2]) as f32) as f64)) { return; }
        if x < self.min[0] { self.min[0] = x; }
        if x > self.max[0] { self.max[0] = x; }
        if y < self.min[1] { self.min[1] = y; }
        if y > self.max[1] { self.max[1] = y; }
        if z < self.min[2] { self.min[2] = z; }
        if z > self.max[2] { self.max[2] = z; }
        if self.org.is_none() { self.org = Some([x, y, z]); }
        let at: usize;
        if (self.n as f64) < self.cap {
            at = self.n;
            self.n += 1;
            self.taken += 1.0;
        } else {
            self.taken += 1.0;
            let a = (self.rand() * self.taken).floor();
            if a >= self.cap { return; }
            at = a as usize;
        }
        let o = self.org.unwrap();
        let p = [(x - o[0]) as f32, (y - o[1]) as f32, (z - o[2]) as f32];
        if at * 3 == self.pos.len() { self.pos.extend_from_slice(&p); } else { self.pos[at * 3..at * 3 + 3].copy_from_slice(&p); }
        if let Some(col) = self.col.as_mut() {
            let q = [to_u8(r), to_u8(g), to_u8(b)];
            if at * 3 == col.len() { col.extend_from_slice(&q); } else { col[at * 3..at * 3 + 3].copy_from_slice(&q); }
            self.has_col = true;
        }
        if let Some(inten) = self.inten.as_mut() {
            if at == inten.len() { inten.push(i as f32); } else { inten[at] = i as f32; }
            self.has_inten = true;
            if i < self.i_min { self.i_min = i; }
            if i > self.i_max { self.i_max = i; }
        }
        if let Some(cls) = self.cls.as_mut() {
            if at == cls.len() { cls.push(to_u8(c)); } else { cls[at] = to_u8(c); }
            self.has_cls = true;
        }
    }
}

/// 間引きを始める (前のものは捨てる)。alloc は JS の Sampler と同じ見積もりの点の数 (受け皿の大きさ。結果には効かない)
#[unsafe(no_mangle)]
pub extern "C" fn pts_new(cap: f64, alloc: f64, with_col: u32, with_inten: u32, with_cls: u32) {
    let a = if alloc.is_finite() && alloc > 0.0 { alloc.min(1.0e8) as usize } else { 16 };
    unsafe {
        S = Some(Sampler {
            cap, n: 0, taken: 0.0, rng: 0x2545F491, org: None,
            min: [f64::INFINITY; 3], max: [f64::NEG_INFINITY; 3],
            pos: Vec::with_capacity(a * 3),
            col: if with_col != 0 { Some(Vec::with_capacity(a * 3)) } else { None },
            inten: if with_inten != 0 { Some(Vec::with_capacity(a)) } else { None },
            cls: if with_cls != 0 { Some(Vec::with_capacity(a)) } else { None },
            has_col: false, has_inten: false, has_cls: false,
            i_min: f64::INFINITY, i_max: f64::NEG_INFINITY,
            wh_seen: 0.0, wh_n: 0.0, out_org: [0.0; 3], out_flags: 0,
        });
    }
}

/// JS が並べた点 (1 点 8 つの f64: x y z r g b 強度 分類) を順に足す (文字の点群・E57 など、JS が値を作る形式)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_add(p: *const f64, count: usize) { unsafe {
    let v = if count == 0 { &[][..] } else { std::slice::from_raw_parts(p, count * 8) };
    let sm = s();
    for q in v.as_chunks::<8>().0 { sm.add(q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7]); }
}}

// 記録の欄の型 (desc の型の番号)
const T_NONE: u32 = 0;
const T_I8: u32 = 1;
const T_U8: u32 = 2;
const T_I16: u32 = 3;
const T_U16: u32 = 4;
const T_I32: u32 = 5;
const T_U32: u32 = 6;
const T_F32: u32 = 7;
const T_F64: u32 = 8;

#[inline]
fn tsize(t: u32) -> usize { match t { T_I8 | T_U8 => 1, T_I16 | T_U16 => 2, T_I32 | T_U32 | T_F32 => 4, T_F64 => 8, _ => 0 } }   // 型 t 1 つ分のバイト数

/// DataView の get… と同じに 1 つの値を読む (範囲の外なら None = JS の RangeError)
#[inline]
fn rd(b: &[u8], at: usize, t: u32, le: bool) -> Option<f64> {
    let n = tsize(t);
    if n == 0 { return Some(0.0); }
    if at.checked_add(n)? > b.len() { return None; }
    let s = &b[at..at + n];
    macro_rules! g { ($ty:ty, $k:expr) => {{ let mut a = [0u8; $k]; a.copy_from_slice(s); if le { <$ty>::from_le_bytes(a) } else { <$ty>::from_be_bytes(a) } }} }
    Some(match t {
        T_I8 => s[0] as i8 as f64,
        T_U8 => s[0] as f64,
        T_I16 => g!(i16, 2) as f64,
        T_U16 => g!(u16, 2) as f64,
        T_I32 => g!(i32, 4) as f64,
        T_U32 => g!(u32, 4) as f64,
        T_F32 => g!(f32, 4) as f64,
        _ => g!(f64, 8),
    })
}

/// 決まった長さの記録を読んで足す (data・len。data が 0 なら pts_lzf の結果)。desc (f64 の並び、point-read.ts の recDesc が作る):
///   [0] 小さい順 (little endian) なら 1
///   [1 + 3f .. 3 + 3f] 欄 f (0 x・1 y・2 z・3 赤・4 緑・5 青・6 強度・7 分類) の 型・先頭の位置・記録ごとの間隔 (型 0 は欄なし = 0)
///   [25] x y z に 倍率と足す数を当てるなら 1 (LAS)、[26..32] x の倍率・足す数、y、z
///   [32] 色の換え方: 0 そのまま、1 欄ごと ([33..36] 0 そのまま・1 Math.round(v × 255)・2 v >> 8)、2 LAS (ColShift、[36] ずらすビット数)、
///        3 PCD の詰めた色 (赤の欄の u32 から (u >> 16) & 255 ほか)
///   [37] 分類の欄に掛ける印 (&。LAS の点形式 0〜5 は 0x1f)
///   [38] 除外の印 (withheld) を見る位置 (記録の頭から。負なら見ない)、[39] その印のビット
///   [40] 記録の数、[41] 最初の記録の通しの番号、[42] 間引きの間隔 k (通しの番号が k で割り切れる記録だけを読む)
/// 戻り: 0 = できた、-1 = 範囲の外を読んだ (JS の DataView の RangeError と同じ所で止まる)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_records(data: *const u8, len: usize, desc: *const f64) -> i32 { unsafe {
    // data が 0 なら、pts_lzf が結果の置き場に残した展開の結果を読む (1 GB までの PCD を JS へ写して戻さないため)
    let b: &[u8] = if data.is_null() { &*(&raw const crate::RESULT) } else { bytes(data, len) };
    let d = std::slice::from_raw_parts(desc, 43);
    let le = d[0] != 0.0;
    let mut ft = [0u32; 8];
    let mut fb = [0usize; 8];
    let mut fs = [0usize; 8];
    for f in 0..8 { ft[f] = d[1 + 3 * f] as u32; fb[f] = d[2 + 3 * f] as usize; fs[f] = d[3 + 3 * f] as usize; }
    let affine = d[25] != 0.0;
    let (sx, ox, sy, oy, sz, oz) = (d[26], d[27], d[28], d[29], d[30], d[31]);
    let cmode = d[32] as u32;
    let cm = [d[33] as u32, d[34] as u32, d[35] as u32];
    let shift = d[36] as u32;
    let cls_mask = d[37] as u32;
    let wh_at = d[38];
    let wh_bit = d[39] as u32;
    let nrec = d[40] as usize;
    let i0 = d[41];
    let k = d[42];
    let sm = s();
    // 読む記録: 通しの番号 (i0 + j) が k で割り切れるもの。k が 1 以上の整数なら最初の 1 つを求めて k ずつ進む (割り算の結果は同じ)
    let int_k = k.is_finite() && k >= 1.0 && k.fract() == 0.0 && k < 9.0e15 && i0.fract() == 0.0 && (0.0..9.0e15).contains(&i0);
    let mut j: usize = 0;
    let step: usize;
    if int_k {
        let kk = k as u64;
        let r = (i0 as u64) % kk;
        j = if r == 0 { 0 } else { (kk - r) as usize };
        step = kk as usize;
    } else { step = 1; }
    // LAS の速い道: 欄の並びが LAS の決まり (x y z は int32、色・強度は uint16、分類は uint8、すべて小さい順で間隔が同じ) で、
    // 記録が全部 data の中にあるとき。読む値と順は下の一般の道と同じ
    let rl = fs[0];
    let las = affine && cmode == 2 && le && int_k && rl > 0
        && ft[0] == T_I32 && ft[1] == T_I32 && ft[2] == T_I32 && ft[6] == T_U16 && ft[7] == T_U8
        && (0..8).all(|f| ft[f] == T_NONE || fs[f] == rl)
        && (ft[3] == T_NONE || (ft[3] == T_U16 && ft[4] == T_U16 && ft[5] == T_U16))
        && nrec.checked_mul(rl).is_some_and(|e| e <= b.len())
        && (0..8).all(|f| ft[f] == T_NONE || fb[f] + tsize(ft[f]) <= rl)
        && (wh_at < 0.0 || (wh_at as usize) < rl);
    if las {
        let rd32 = |o: usize| i32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as f64;
        let rd16 = |o: usize| u16::from_le_bytes([b[o], b[o + 1]]) as f64;
        let col = ft[3] != T_NONE;
        let wh = wh_at >= 0.0;
        let wa = if wh { wh_at as usize } else { 0 };
        while j < nrec {
            let o = j * rl;
            if wh {
                sm.wh_seen += 1.0;
                if (b[o + wa] as u32) & wh_bit != 0 { sm.wh_n += 1.0; j += step; continue; }
            }
            let x = rd32(o + fb[0]) * sx + ox;
            let y = rd32(o + fb[1]) * sy + oy;
            let z = rd32(o + fb[2]) * sz + oz;
            let (mut r, mut g, mut bl) = (0.0, 0.0, 0.0);
            if col {
                let f = |v: f64| { let vi = v as i32; if shift != 0 { (vi >> shift) as f64 } else if v > 255.0 { (vi >> 8) as f64 } else { v } };
                r = f(rd16(o + fb[3])); g = f(rd16(o + fb[4])); bl = f(rd16(o + fb[5]));
            }
            let it = rd16(o + fb[6]);
            let c = ((b[o + fb[7]] as u32) & cls_mask) as f64;
            sm.add(x, y, z, r, g, bl, it, c);
            j += step;
        }
        return 0;
    }
    while j < nrec {
        if !int_k && (i0 + j as f64) % k != 0.0 { j += 1; continue; }
        let rec = |f: usize| fb[f] + j * fs[f];
        // 除外の印 (LAS): 確かめた点を数え、印があれば足さない
        if wh_at >= 0.0 {
            sm.wh_seen += 1.0;
            let at = fs[0] * j + wh_at as usize;   // 記録の頭 = x の欄の間隔 × j (LAS は x が頭)
            let Some(v) = rd(b, at, T_U8, le) else { return -1; };
            if (v as u32) & wh_bit != 0 { sm.wh_n += 1.0; j += step; continue; }
        }
        let Some(mut x) = rd(b, rec(0), ft[0], le) else { return -1; };
        let Some(mut y) = rd(b, rec(1), ft[1], le) else { return -1; };
        let Some(mut z) = rd(b, rec(2), ft[2], le) else { return -1; };
        if affine { x = x * sx + ox; y = y * sy + oy; z = z * sz + oz; }
        let (mut r, mut g, mut bl) = (0.0, 0.0, 0.0);
        let (mut it, mut c) = (0.0, 0.0);
        match cmode {
            3 => {
                // PCD: 赤の欄に詰めた色 (u32)。欄が無ければ 0
                if ft[3] != T_NONE {
                    let Some(u) = rd(b, rec(3), T_U32, le) else { return -1; };
                    let u = u as u32 as i32;
                    r = ((u >> 16) & 255) as f64; g = ((u >> 8) & 255) as f64; bl = (u & 255) as f64;
                }
            }
            _ => {
                let mut ch = [0.0f64; 3];
                for q in 0..3 {
                    if ft[3 + q] == T_NONE { continue; }
                    let Some(v) = rd(b, rec(3 + q), ft[3 + q], le) else { return -1; };
                    ch[q] = match cmode {
                        1 => match cm[q] { 1 => js_round(v * 255.0), 2 => (to_i32(v) >> 8) as f64, _ => v },
                        2 => { let vi = to_i32(v); if shift != 0 { (vi >> shift) as f64 } else if v > 255.0 { (vi >> 8) as f64 } else { v } }
                        _ => v,
                    };
                }
                r = ch[0]; g = ch[1]; bl = ch[2];
            }
        }
        if ft[6] != T_NONE { let Some(v) = rd(b, rec(6), ft[6], le) else { return -1; }; it = v; }
        if ft[7] != T_NONE { let Some(v) = rd(b, rec(7), ft[7], le) else { return -1; }; c = ((v as u32) & cls_mask) as f64; }
        sm.add(x, y, z, r, g, bl, it, c);
        j += step;
    }
    0
}}

/// 状態の値: 0 取った数、1〜3 範囲の最小、4〜6 最大、7 除外の印を確かめた数、8 除外の印の付いた数、9〜11 finish の原点
#[unsafe(no_mangle)]
pub extern "C" fn pts_state(i: u32) -> f64 {
    let sm = s();
    match i {
        0 => sm.n as f64,
        1..=3 => sm.min[(i - 1) as usize],
        4..=6 => sm.max[(i - 4) as usize],
        7 => sm.wh_seen,
        8 => sm.wh_n,
        9..=11 => sm.out_org[(i - 9) as usize],
        _ => f64::NAN,
    }
}
/// 範囲を置き換える (useHeaderRange が見出しの範囲を採るとき)
#[unsafe(no_mangle)]
pub extern "C" fn pts_set_range(a0: f64, a1: f64, a2: f64, b0: f64, b1: f64, b2: f64) {
    let sm = s();
    sm.min = [a0, a1, a2];
    sm.max = [b0, b1, b2];
}

/// JS の Sampler.finish の数の所: 原点を範囲の中心へ寄せ、強度を 0〜1 にそろえる。点が無ければ 0、あれば 1 (中身は pts_ptr で読む)
#[unsafe(no_mangle)]
pub extern "C" fn pts_finish() -> u32 {
    let sm = s();
    let n = sm.n;
    let Some(o0) = sm.org else { return 0; };
    if n == 0 { return 0; }
    let mid = [(sm.min[0] + sm.max[0]) / 2.0, (sm.min[1] + sm.max[1]) / 2.0, (sm.min[2] + sm.max[2]) / 2.0];
    let org = [js_round(mid[0]), js_round(mid[1]), js_round(mid[2])];
    let d = [o0[0] - org[0], o0[1] - org[1], o0[2] - org[2]];
    sm.pos.truncate(n * 3);
    for p in sm.pos.as_chunks_mut::<3>().0 {
        p[0] = (p[0] as f64 + d[0]) as f32; p[1] = (p[1] as f64 + d[1]) as f32; p[2] = (p[2] as f64 + d[2]) as f32;
    }
    let mut flags = 0;
    if sm.col.is_some() && sm.has_col { flags |= 1; }
    if let Some(inten) = sm.inten.as_mut() {
        if sm.has_inten && sm.i_max > sm.i_min {
            let k = 1.0 / (sm.i_max - sm.i_min);
            for v in inten.iter_mut() { *v = ((*v as f64 - sm.i_min) * k) as f32; }
            flags |= 2;
        } else if sm.has_inten && sm.i_max == sm.i_min {
            for v in inten.iter_mut() { *v = 0.5; }
            flags |= 2;
        }
    }
    if sm.cls.is_some() && sm.has_cls { flags |= 4; }
    sm.out_org = org;
    sm.out_flags = flags;
    1
}
/// finish の後の並び: 0 位置 (f32 × 3n)、1 色 (u8 × 3n)、2 強度 (f32 × n)、3 分類 (u8 × n)。無いものは 0
#[unsafe(no_mangle)]
pub extern "C" fn pts_ptr(kind: u32) -> usize {
    let sm = s();
    match kind {
        0 => sm.pos.as_ptr() as usize,
        1 if sm.out_flags & 1 != 0 => sm.col.as_ref().unwrap().as_ptr() as usize,
        2 if sm.out_flags & 2 != 0 => sm.inten.as_ref().unwrap().as_ptr() as usize,
        3 if sm.out_flags & 4 != 0 => sm.cls.as_ref().unwrap().as_ptr() as usize,
        _ => 0,
    }
}

/// PCD の LZF の展開 (lzfDecompress と同じ。大きさの確かめは JS)。できれば 0 (結果は result_ptr)、壊れていれば 1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pts_lzf(src: *const u8, len: usize, out_len: usize) -> u32 { unsafe {
    let s = bytes(src, len);
    let mut out = vec![0u8; out_len];
    let (mut i, mut o) = (0usize, 0usize);
    while i < s.len() {
        let ctrl = s[i] as usize; i += 1;
        if ctrl < 32 {
            let n = ctrl + 1;
            if o + n > out_len || i + n > s.len() { return 1; }
            out[o..o + n].copy_from_slice(&s[i..i + n]); i += n; o += n;
        } else {
            let mut l = ctrl >> 5;
            if i + (if l == 7 { 2 } else { 1 }) > s.len() { return 1; }
            if l == 7 { l += s[i] as usize; i += 1; }
            let back = ((ctrl & 0x1f) << 8) + 1 + s[i] as usize; i += 1;
            l += 2;
            if back > o || o + l > out_len { return 1; }
            let mut r = o - back;
            for _ in 0..l { out[o] = out[r]; o += 1; r += 1; }
        }
    }
    if o != out_len { return 1; }
    crate::set_result(out);
    0
}}
