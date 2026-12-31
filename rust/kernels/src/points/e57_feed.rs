// 【追加 0.11941】E57 の点の組 (データのパケット) を点にして、間引き (points/thin.rs の Sampler) に足す所。
// src/app/formats/points/point-read.ts の E57Stream (項目ごとの値の取り出し) と readE57 の emit (無効の印・球座標・走査の向きと位置・色の換算) と
// パケットの切り分け (0.503〜0.11611) をそのまま写した。移す前の TypeScript は tests/unit/ref/points-11941/point-read.ts に凍結し、
// 試験 wasm-kernels-11941 と wasm-kernels-10977 が結果を比べる。
// JS は走査ごとに e57_scan_scan で項目と位置・向き・色の範囲を渡し、ファイルから 4 MB ずつ読んだバイト (検査の 4 バイトを除いたもの) を e57_scan_feed に渡すだけ。
// 使う部品は間引きと同じもの (点群を 1 つ読むごとに openKernels で起こす)。三角関数は JS の Math を呼ぶ (最後の桁まで前と同じにするため)。
use crate::points::e57::unpack;
use crate::points::thin::{s as sampler, to_i32};
use crate::base::jsnum::js_round;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_sin(x: f64) -> f64;   // Math.sin
    fn js_cos(x: f64) -> f64;   // Math.cos
}

/// 項目 1 本の値の流れ (組をまたぐので、途中のビット・バイトは持ち越す)
struct Stream {
    kind: u32,        // 0 単精度・1 倍精度・2 整数
    bits: u32,
    min: f64, max: f64, scale: f64, offset: f64,
    scaled: bool,
    acc: u64, nb: u32,    // 整数の持ち越しのビット
    keep: Vec<u8>,        // 小数の持ち越しのバイト
    vals: Vec<f64>,       // まだ点にしていない値
}
impl Stream {
    /// 圧縮した値の塊を受けて値を取り出す (小数はそのまま、整数はビットを詰めた並び)
    fn feed(&mut self, b: &[u8]) {
        if self.kind == 2 {
            let v = &mut self.vals;
            unpack(b, self.bits, &mut self.acc, &mut self.nb, |x| v.push(x));
            return;
        }
        let size = if self.kind == 0 { 4 } else { 8 };
        let mut b = b;
        if !self.keep.is_empty() {   // 前の組の残りに足りない分だけ足して 1 つ目の値を読む
            let need = (size - self.keep.len()).min(b.len());
            self.keep.extend_from_slice(&b[..need]);
            b = &b[need..];
            if self.keep.len() < size { return; }
            let k = std::mem::take(&mut self.keep);
            self.vals.push(real(&k));
        }
        let it = b.chunks_exact(size);
        self.keep.extend_from_slice(it.remainder());
        self.vals.extend(it.map(real));
    }
    #[inline]
    fn value(&self, r: usize) -> f64 {   // r 番目の値 (整数は最小を足し、倍率つきなら倍率と足す数を当てる)
        let raw = self.vals[r];
        if self.kind != 2 { raw } else if self.scaled { (raw + self.min) * self.scale + self.offset } else { raw + self.min }
    }
    fn constant(&self) -> bool { self.kind == 2 && self.bits == 0 }   // 全部同じ値の項目 (中身が無い)
}
fn real(b: &[u8]) -> f64 {   // 4 バイトなら単精度、8 バイトなら倍精度 (小さい順)
    if b.len() == 4 { f32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64 } else { let mut a = [0u8; 8]; a.copy_from_slice(b); f64::from_le_bytes(a) }
}

struct Scan {   // 今読んでいる走査 1 つ
    st: Vec<Stream>,
    ix: [Option<usize>; 8],          // x y z 赤 緑 青 強度 無効の印 の項目の番号
    cart: bool,
    q: Option<[f64; 4]>,             // 走査の向き (四元数 w x y z)
    t: [f64; 3],
    cl: [Option<[f64; 2]>; 3],       // 色の範囲 (colorLimits の下と上)
    cmax: [f64; 3],                  // 色の最大 (整数の項目は最大 + 最小、ほかは 255。65535 なら 16 ビットとして 8 ビット下げる)
    count: f64,                      // 走査の点の数 (見出しの recordCount)
    emitted: f64,                    // 点にした数 (間引いて捨てた分も)
    buf: Vec<u8>,                    // まだ切り分けていないバイト
}
struct State { sc: Option<Scan>, k: f64, idx: f64, invalid: f64, bad: f64 }   // 点を読む状態 (走査・間引きの間隔・何番目の点か・無効な点と壊れた点の数)
static mut P: State = State { sc: None, k: 1.0, idx: 0.0, invalid: 0.0, bad: 0.0 };
#[allow(static_mut_refs)]
fn p() -> &'static mut State { unsafe { &mut P } }   // 読みの状態 (部品 1 つに 1 つ)

/// Math.min・Math.max (どちらかが NaN なら NaN)
#[inline]
pub(crate) fn js_min(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if b < a { b } else { a } }   // JS の Math.min と同じ小さい方 (どちらかが NaN なら NaN)
#[inline]
pub(crate) fn js_max(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if b > a { b } else { a } }   // JS の Math.max と同じ大きい方 (どちらかが NaN なら NaN)

impl Scan {
    fn color(&self, c: usize, r: usize) -> f64 {   // 色 c (0 赤・1 緑・2 青) を 0〜255 に。範囲 (colorLimits) があればそれで、無ければ項目の最大で割る
        let Some(j) = self.ix[3 + c] else { return 0.0 };
        let v = self.st[j].value(r);
        if let Some(l) = self.cl[c] { return js_max(0.0, js_min(255.0, js_round((v - l[0]) * 255.0 / (l[1] - l[0])))); }
        if self.cmax[c] == 65535.0 { (to_i32(v) >> 8) as f64 } else { js_min(255.0, js_round(v * 255.0 / self.cmax[c])) }
    }
    /// 溜まった値の先頭から n 点を点にする
    fn emit(&mut self, n: usize, k: f64, idx: &mut f64, invalid: &mut f64) {
        let sm = sampler();
        // 取る点は通しの番号が k で割り切れるもの。最初の 1 つを求めて k ずつ進む
        let step = if (1.0..4294967296.0).contains(&k) { k as usize } else { usize::MAX };
        let first = if k == 1.0 { 0.0 } else { let m = *idx % k; if m == 0.0 { 0.0 } else { k - m } };
        let mut r = if first < n as f64 { first as usize } else { n };
        while r < n {
            let at = r;
            r = r.saturating_add(step);
            if let Some(j) = self.ix[7] && self.st[j].value(at) != 0.0 { *invalid += 1.0; continue; }
            let g = |c: usize| self.ix[c].map_or(0.0, |j| self.st[j].value(at));
            let (mut x, mut y, mut z) = (g(0), g(1), g(2));
            if !self.cart {   // 球座標 (距離・方位・仰角)
                let (a, b, c) = (x, y, z);
                let (ce, cb, sb, sc) = unsafe { (js_cos(c), js_cos(b), js_sin(b), js_sin(c)) };
                x = a * ce * cb; y = a * ce * sb; z = a * sc;
            }
            if let Some([w, qx, qy, qz]) = self.q {
                let (tx, ty, tz) = (2.0 * (qy * z - qz * y), 2.0 * (qz * x - qx * z), 2.0 * (qx * y - qy * x));
                x += w * tx + (qy * tz - qz * ty); y += w * ty + (qz * tx - qx * tz); z += w * tz + (qx * ty - qy * tx);
            }
            x += self.t[0]; y += self.t[1]; z += self.t[2];
            sm.add(x, y, z, self.color(0, at), self.color(1, at), self.color(2, at), g(6), 0.0);
        }
        *idx += n as f64;
        self.emitted += n as f64;
        for s in &mut self.st { let m = n.min(s.vals.len()); s.vals.drain(..m); }
    }
}

/// 走査を 1 つ始める。d の並び:
///   [0] 項目の数 m、[1] 直交座標なら 1、[2] 点の数、[3] 間引きの間隔 k、[4..12] x y z 赤 緑 青 強度 無効の印 の項目の番号 (無ければ -1)、
///   [12] 向きがあれば 1、[13..17] 向き w x y z、[17..20] 位置、[20..29] 赤・緑・青ごとの [範囲があれば 1, 下, 上]、
///   [29..] 項目ごとの [種類 (0 単精度・1 倍精度・2 整数), ビット, 最小, 最大, 倍率, 足す数, 倍率つきか]
/// # Safety
/// d は n 個の f64
#[unsafe(no_mangle)]
pub unsafe extern "C" fn e57_scan_scan(d: *const f64, n: usize) { unsafe {
    let d = std::slice::from_raw_parts(d, n);
    let m = d[0] as usize;
    let st: Vec<Stream> = d[29..29 + m * 7].as_chunks::<7>().0.iter().map(|f| Stream {
        kind: f[0] as u32, bits: f[1] as u32, min: f[2], max: f[3], scale: f[4], offset: f[5], scaled: f[6] != 0.0,
        acc: 0, nb: 0, keep: Vec::new(), vals: Vec::new(),
    }).collect();
    let mut ix = [None; 8];
    for (q, v) in ix.iter_mut().enumerate() { if d[4 + q] >= 0.0 { *v = Some(d[4 + q] as usize); } }
    let mut cl = [None; 3];
    let mut cmax = [255.0; 3];
    for c in 0..3 {
        if d[20 + c * 3] != 0.0 { cl[c] = Some([d[21 + c * 3], d[22 + c * 3]]); }
        if let Some(j) = ix[3 + c] { let f: &Stream = &st[j]; if f.kind == 2 && f.max > 0.0 { cmax[c] = f.max + f.min; } }
    }
    let s = p();
    s.k = d[3];
    s.sc = Some(Scan { st, ix, cart: d[1] != 0.0, q: if d[12] != 0.0 { Some([d[13], d[14], d[15], d[16]]) } else { None }, t: [d[17], d[18], d[19]],
        cl, cmax, count: d[2], emitted: 0.0, buf: Vec::new() });
}}

/// 続きのバイトを受けて、そろった組を点にする。戻り: 0 = 渡した分を読み終えた (続きが要る)、1 = 走査の点がそろった、
/// 2 = 全部の項目が同じ値 (中身が無い) なので e57_scan_const で並べる、3 = 組の本数が項目の数と合わない (e57_scan_state(3) が本数)、4 = 組の見出しが組の長さの外
/// # Safety
/// b は n バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn e57_scan_feed(b: *const u8, n: usize) -> u32 { unsafe {
    let s = p();
    let (k, idx, invalid) = (s.k, &mut s.idx, &mut s.invalid);
    let Some(sc) = s.sc.as_mut() else { return 1 };
    let mut buf = std::mem::take(&mut sc.buf);
    buf.extend_from_slice(crate::bytes(b, n));
    let mut off = 0;
    while buf.len() - off >= 4 && sc.emitted < sc.count {
        let plen = u16::from_le_bytes([buf[off + 2], buf[off + 3]]) as usize + 1;
        if buf.len() - off < plen { break; }
        if buf[off] == 1 {   // データの組: 本数・各本の長さ・各本の中身
            if plen < 6 { return 4; }
            let cnt = u16::from_le_bytes([buf[off + 4], buf[off + 5]]) as usize;
            if cnt != sc.st.len() { s.bad = cnt as f64; return 3; }
            let mut at = 6 + 2 * cnt;
            if plen < at { return 4; }
            for j in 0..cnt {
                let l = u16::from_le_bytes([buf[off + 6 + 2 * j], buf[off + 7 + 2 * j]]) as usize;
                let (a, z) = ((off + at).min(buf.len()), (off + at + l).min(buf.len()));   // 組の外にはみ出した長さは、手元のバイトの終わりまで (前と同じ)
                sc.st[j].feed(&buf[a..z]);
                at += l;
            }
            match sc.st.iter().filter(|f| !f.constant()).map(|f| f.vals.len()).min() {
                None => { sc.buf = Vec::new(); return 2; }
                Some(ready) => {
                    for f in &mut sc.st { if f.constant() && f.vals.len() < ready { f.vals.resize(ready, 0.0); } }
                    let ready = if (ready as f64) < sc.count - sc.emitted { ready } else { (sc.count - sc.emitted) as usize };
                    if ready > 0 { sc.emit(ready, k, idx, invalid); }
                }
            }
        }
        off += plen;
    }
    buf.drain(..off);
    sc.buf = buf;
    if sc.emitted < sc.count { 0 } else { 1 }
}}

/// 全部の項目が同じ値の走査: 間引きで捨てる点は番号だけ進め、取る点を lot 個まで並べる。まだ残っていれば 1、並べ終われば 0
/// (宣言の点の数だけの配列は作らない。lot ごとに JS が中止と進み具合を見る)
#[unsafe(no_mangle)]
pub extern "C" fn e57_scan_const(lot: f64) -> u32 {
    let s = p();
    let k = s.k;
    let Some(sc) = s.sc.as_mut() else { return 0 };
    let mut since = 0.0;
    while sc.emitted < sc.count {
        if since >= lot { return 1; }
        let left = sc.count - sc.emitted;
        let skip = if k == 1.0 { 0.0 } else { let g = (k - s.idx % k) % k; if g < left { g } else { left } };
        s.idx += skip; sc.emitted += skip;
        if sc.emitted >= sc.count { break; }
        let step = if k == 1.0 { lot.min(sc.count - sc.emitted) } else { 1.0 };
        for f in &mut sc.st { f.vals.clear(); f.vals.resize(step as usize, 0.0); }
        sc.emit(step as usize, k, &mut s.idx, &mut s.invalid);
        since += step;
    }
    0
}

/// 0 = 読んだ点の通しの数 (走査をまたぐ)、1 = 無効の印の付いた点の数、2 = 今の走査で読んだ点の数、3 = 合わなかった組の本数 (e57_scan_feed が 3 を返したとき)
#[unsafe(no_mangle)]
pub extern "C" fn e57_scan_state(i: u32) -> f64 {
    let s = p();
    match i { 0 => s.idx, 1 => s.invalid, 3 => s.bad, _ => s.sc.as_ref().map_or(0.0, |c| c.emitted) }
}
