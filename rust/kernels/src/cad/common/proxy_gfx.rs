// 【追加 0.9481】代理図形 (proxy entity graphics) の項目を読み、描く図形の数の並びにする所。DWG と DXF で共通。
// 0.9480 までの TypeScript (src/cad-engine/common/proxy-graphics.ts、tests/unit/ref/proxy-graphics-ts.ts に凍結) をそのまま写した。
// 項目の読み・変換の行列の積み重ね・円と円弧 (3 点の円も)・面の組 (SHELL) の辺・格子 (MESH)・文字の置き方まで全部ここで行う。
// 型 33 (LWPOLYLINE のビットの並び) もここで読む (DwgBitReader は使わない。要る形だけを Bits に書いた)。
// JS に残したもの: 文字の解読 (TextDecoder。Shift_JIS など)、図形を作ること・図形の数の上限 (CAD_PROXY_GFX_PRIMS) と知らせ。
// 三角関数と Math.hypot は JS の Math を import して呼ぶ (acis.rs と同じ)。
//
// 結果 (OUT_F64) は命令の並び (先頭の数が種類):
//   1 線 [x1 y1 x2 y2]、2 円 [cx cy r]、3 円弧 [cx cy r 始まり 終わり (度)]、4 折れ線 [閉じる 0/1, 点の数 n, x y × n]、
//   5 塗り (SOLID のハッチング) [点の数 n, x y × n]、6 構築線 [x y dx dy 半直線 0/1]、
//   7 文字 [文字の種類 0 = コードページ・1 = UTF-16LE, 位置, バイト数, 長さ (-1 = 書かれていない), raw が 0 か, x y 高さ 角度 幅の比 旗 傾き (ラジアン)]、
//   15 膨らみつきの折れ線 (型 33 の LWPOLYLINE) [閉じる 0/1, 点の数 n, x y 膨らみ × n]、9 色 [0 = 無し (図形の色)・1 = 色番号 a・2 = ByLayer・3 = RGB, a b c]、
//   10 線の太さ [0 = 無し・1 = ByLayer・2 = 既定・3 = 値 v, v]、11 線種 [0 = 無し・1 = ByLayer ('')]、
//   8 画層 [画層の表の何番目か (0 から)]、16 線種の尺度 [値]、17 切り抜きの始まり [境界の線を描く 0/1, 点の数 n, x y × n (図の座標)]、18 切り抜きの終わり、
//   12 項目の始まり [型] (JS が図形の数の上限をここで見る)、13 項目の途中で壊れていた [型, 理由]、14 項目の大きさがおかしい [大きさ] (ここで終わり)
use crate::cad::common::acis::{atan2, cos, hypot2, hypot3, js_max, js_min, sin};
use std::collections::HashSet;
use std::f64::consts::PI;
use std::vec;
use std::vec::Vec;

type Mat = [f64; 12];   // 3×4 の変換の行列
const IDENT: Mat = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];
fn mul(a: &Mat, b: &[f64]) -> Mat {   // 3x4 の変換 a に b を掛ける
    let mut o = [0.0; 12];
    for i in 0..3 {
        for j in 0..4 {
            o[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + (if j == 3 { a[i * 4 + 3] } else { 0.0 });
        }
    }
    o
}
type V = [f64; 3];   // 3 次元の点か向き
fn xp(m: &Mat, p: V) -> V { [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]] }   // 変換 m を点 p にかける (移動を含む)
fn xv(m: &Mat, v: V) -> V { [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]] }   // 変換 m を向き v にかける (移動を含まない)
fn cross(a: V, b: V) -> V { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }   // 3 次元ベクトルの外積
fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }   // 3 次元ベクトルの内積
fn unit(a: V) -> Option<V> { let l = hypot3(a[0], a[1], a[2]); if l > 0.0 { Some([a[0] / l, a[1] / l, a[2] / l]) } else { None } }   // 単位ベクトルにする (長さ 0 なら None)
fn fin(v: &[f64]) -> bool { v.iter().all(|x| x.is_finite()) }   // 全部有限の数か
fn arb_x(n: V) -> V {   // 法線 n から任意の X 軸の向きを決める (AutoCAD の任意軸の決め方)
    let ax = if n[0].abs() < 1.0 / 64.0 && n[1].abs() < 1.0 / 64.0 { cross([0.0, 1.0, 0.0], n) } else { cross([0.0, 0.0, 1.0], n) };
    unit(ax).unwrap_or([1.0, 0.0, 0.0])
}

/// 読みの壊れ: 1 途中で切れている、2 点の数、3 SHELL の頂点の数、4 SHELL の面の数、5 MESH の大きさ、6 入れ子が深すぎる、7 LWPOLYLINE の大きさ、
/// 8 扇形・弦の点が無い (TypeScript の TypeError)、9 LWPOLYLINE のビットが足りない、10 LWPOLYLINE の件数が大きすぎる
struct Rd<'a> { u: &'a [u8], p: usize, end: usize }
impl<'a> Rd<'a> {
    fn has(&self, n: f64) -> bool { n >= 0.0 && self.p as f64 + n <= self.end as f64 }   // あと n バイト読めるか
    fn rl(&mut self) -> Result<i32, u32> { if !self.has(4.0) { return Err(1); } let v = i32::from_le_bytes(self.u[self.p..self.p + 4].try_into().unwrap()); self.p += 4; Ok(v) }   // 32 ビット整数を読む (足りなければエラー 1)
    fn rd(&mut self) -> Result<f64, u32> { if !self.has(8.0) { return Err(1); } let v = f64::from_le_bytes(self.u[self.p..self.p + 8].try_into().unwrap()); self.p += 8; Ok(v) }   // 64 ビット浮動小数を読む (足りなければエラー 1)
    fn p3(&mut self) -> Result<V, u32> { Ok([self.rd()?, self.rd()?, self.rd()?]) }   // 点 (実数 3 つ) を読む
    /// PS: 0 で終わり 4 バイトに詰めた文字。[位置, バイト数]
    fn ps(&mut self) -> (usize, usize) {
        let mut n = 0;
        while self.p + n < self.end && self.u[self.p + n] != 0 { n += 1; }
        let r = (self.p, n);
        self.p = self.end.min(self.p + ((n + 1 + 3) & !3));
        r
    }
    /// PUS: 2 バイトずつ、0 0 で終わり 4 バイトに詰めた文字 (UTF-16LE)。[位置, バイト数]
    fn pus(&mut self) -> (usize, usize) {
        let mut n = 0;
        while self.p + 2 * n + 1 < self.end && (self.u[self.p + 2 * n] != 0 || self.u[self.p + 2 * n + 1] != 0) { n += 1; }
        let r = (self.p, 2 * n);
        self.p = self.end.min(self.p + ((2 * n + 2 + 3) & !3));
        r
    }
}


static mut MAX_PTS: f64 = 0.0;
/// LWPOLYLINE のビットの並びを読む (型 33 だけで使う)。足りなければ理由 9 (0.9480 までの DwgBitReader の FormatError と同じ文)
struct Bits<'a> { d: &'a [u8], p: usize, end: usize }
impl<'a> Bits<'a> {
    fn bit(&mut self) -> Result<u32, u32> {   // ビットを 1 つ読む (終わりならエラー 9)
        if self.p >= self.end { return Err(9); }
        let b = (self.d[self.p >> 3] >> (7 - (self.p & 7))) & 1;
        self.p += 1;
        Ok(b as u32)
    }
    fn bits2(&mut self) -> Result<u32, u32> { let a = self.bit()?; let b = self.bit()?; Ok((a << 1) | b) }   // ビットを 2 つ読む
    fn byte(&mut self) -> Result<u32, u32> {   // 1 バイト (8 ビット) を読む
        let p = self.p;
        if p + 8 > self.end { return Err(9); }
        let (i, s) = (p >> 3, p & 7);
        self.p = p + 8;
        Ok(if s == 0 { self.d[i] as u32 } else { (((self.d[i] as u32) << s) | ((self.d[i + 1] as u32) >> (8 - s))) & 0xFF })
    }
    fn rs(&mut self) -> Result<i32, u32> { let v = self.byte()? | (self.byte()? << 8); Ok(if v >= 0x8000 { v as i32 - 0x10000 } else { v as i32 }) }   // 16 ビットの符号つき整数を読む
    fn rl(&mut self) -> Result<i32, u32> { let a = self.byte()?; let b = self.byte()?; let c = self.byte()?; let d = self.byte()?; Ok((a | (b << 8) | (c << 16) | (d << 24)) as i32) }   // 32 ビットの符号つき整数を読む
    fn rd(&mut self) -> Result<f64, u32> { let mut b = [0u8; 8]; for x in b.iter_mut() { *x = self.byte()? as u8; } Ok(f64::from_le_bytes(b)) }   // 64 ビット浮動小数を読む
    fn bs(&mut self) -> Result<i32, u32> { Ok(match self.bits2()? { 0 => self.rs()?, 1 => self.byte()? as i32, 2 => 0, _ => 256 }) }   // ビット短整数を読む (符号 0=16 ビット・1=8 ビット・2=0・3=256)
    fn bl(&mut self) -> Result<i32, u32> { Ok(match self.bits2()? { 0 => self.rl()?, 1 => self.byte()? as i32, _ => 0 }) }   // ビット長整数を読む (符号 0=32 ビット・1=8 ビット・それ以外=0)
    fn bd(&mut self) -> Result<f64, u32> { Ok(match self.bits2()? { 0 => self.rd()?, 1 => 1.0, _ => 0.0 }) }   // ビット倍精度を読む (符号 0=そのまま・1=1.0・ほか=0)
    /// DD: 前の値を元にした実数 (0 = そのまま、1 = 下の 4 バイトを替える、2 = 下の 6 バイトを決まった順で替える、3 = RD)
    fn dd(&mut self, def: f64) -> Result<f64, u32> {
        let code = self.bits2()?;
        if code == 0 { return Ok(def); }
        if code == 3 { return self.rd(); }
        // 前の値が NaN のとき、0.9480 までの TypeScript は点を JS の配列 ([x, y]) に入れてから DataView に書き戻したので、V8 では信号の NaN が
        // 静かな NaN になっていた (仮数の一番上のビットが立つ。ほかのビットはそのまま)。壊れた図形で前の点が NaN のときに同じ値にするため、同じにする
        let def = if def.is_nan() { f64::from_bits(def.to_bits() | (1u64 << 51)) } else { def };
        let mut b = def.to_le_bytes();
        if code == 1 { for i in 0..4 { b[i] = self.byte()? as u8; } return Ok(f64::from_le_bytes(b)); }
        let mut r = [0u64; 6];
        for x in r.iter_mut() { *x = self.byte()? as u64; }
        let lower48 = (r[1] << 40) | (r[0] << 32) | (r[5] << 24) | (r[4] << 16) | (r[3] << 8) | r[2];
        let bits = lower48 | (u64::from_le_bytes(b) & 0xFFFF_0000_0000_0000);
        Ok(f64::from_bits(bits))
    }
}

struct G { o: Vec<f64>, m: Mat, stack: Vec<Mat>, fill: bool }   // 代理図形を読む作業 (出力・今の変換とその積み重ね・塗るか)
impl G {
    fn pt(&self, q: V) -> (f64, f64) { let t = xp(&self.m, q); (t[0], t[1]) }   // 3 次元の点 q を変換して画面の (x, y) にする
    fn push_xy(&mut self, pts: &[[f64; 2]], closed: bool) {   // 2 次元の折れ線を出力に足す (有限でない点は除く。2 点未満なら足さない)
        let v: Vec<&[f64; 2]> = pts.iter().filter(|q| q[0].is_finite() && q[1].is_finite()).collect();
        if v.len() < 2 { return; }
        self.o.extend_from_slice(&[4.0, if closed { 1.0 } else { 0.0 }, v.len() as f64]);
        for q in v { self.o.push(q[0]); self.o.push(q[1]); }
    }
    fn hatch(&mut self, pts: &[[f64; 2]]) {   // 塗りつぶしの輪郭を出力に足す
        self.o.extend_from_slice(&[5.0, pts.len() as f64]);
        for q in pts { self.o.push(q[0]); self.o.push(q[1]); }
    }
    fn poly(&mut self, pts: &[V], closed: bool) {   // 3 次元の折れ線を変換して出力に足す
        let v: Vec<[f64; 2]> = pts.iter().filter(|q| fin(&q[..])).map(|q| { let (x, y) = self.pt(*q); [x, y] }).collect();
        if v.len() < 2 { return; }
        self.o.extend_from_slice(&[4.0, if closed { 1.0 } else { 0.0 }, v.len() as f64]);
        for q in v { self.o.push(q[0]); self.o.push(q[1]); }
    }
    fn solid(&mut self, pts: &[V]) {   // 3 次元の面 (3 点以上) を変換して塗りとして出力に足す
        let v: Vec<[f64; 2]> = pts.iter().filter(|q| fin(&q[..])).map(|q| { let (x, y) = self.pt(*q); [x, y] }).collect();
        if v.len() >= 3 { self.hatch(&v); }
    }
    /// 円・円弧。kind は 0 = 弧だけ・1 = 扇形・2 = 弦で閉じる
    fn arc(&mut self, c: V, r: f64, n: V, s: Option<V>, sw: f64, kind: i32, full: bool) -> Result<(), u32> {
        let nu = unit(n).unwrap_or([0.0, 0.0, 1.0]);
        let mut su = match s { Some(s) => unit([s[0] - dot(s, nu) * nu[0], s[1] - dot(s, nu) * nu[1], s[2] - dot(s, nu) * nu[2]]), None => None };
        if su.is_none() { su = Some(arb_x(nu)); }
        let su = su.unwrap();
        let vu = cross(nu, su);
        let m = self.m;
        let uu = xv(&m, [su[0] * r, su[1] * r, su[2] * r]);
        let vv = xv(&m, [vu[0] * r, vu[1] * r, vu[2] * r]);
        let cc = xp(&m, c);
        let uxy = hypot2(uu[0], uu[1]);
        let vxy = hypot2(vv[0], vv[1]);
        let tol = 1e-9 * js_max(js_max(1.0, uxy), vxy);
        let flat = uu[2].abs() <= tol * 1e3 && vv[2].abs() <= tol * 1e3 && (uu[0] * vv[0] + uu[1] * vv[1]).abs() <= 1e-7 * uxy * vxy && (uxy - vxy).abs() <= 1e-7 * js_max(uxy, vxy);
        let ccw = uu[0] * vv[1] - uu[1] * vv[0] >= 0.0;
        let pt_at = |t: f64| -> [f64; 2] { [cc[0] + cos(t) * uu[0] + sin(t) * vv[0], cc[1] + cos(t) * uu[1] + sin(t) * vv[1]] };
        if full {
            if self.fill {
                let mut lp = Vec::with_capacity(72);
                for i in 0..72 { lp.push(pt_at(i as f64 / 72.0 * PI * 2.0)); }
                self.hatch(&lp);
            }
            if flat { self.o.extend_from_slice(&[2.0, cc[0], cc[1], uxy]); }
            else { let mut pts = Vec::with_capacity(73); for i in 0..=72 { pts.push(pt_at(i as f64 / 72.0 * PI * 2.0)); } self.push_xy(&pts, false); }
            return Ok(());
        }
        let seg = js_max(2.0, js_min(256.0, (sw.abs() / (PI * 2.0) * 72.0).ceil()));
        let mut ring: Vec<[f64; 2]> = Vec::new();
        let mut i = 0.0;
        while i <= seg { ring.push(pt_at(sw * i / seg)); i += 1.0; }
        if self.fill && kind != 0 {
            let lp: Vec<[f64; 2]> = if kind == 1 { let mut v = vec![[cc[0], cc[1]]]; v.extend_from_slice(&ring); v } else { ring.clone() };
            if lp.len() >= 3 { self.hatch(&lp); }
        }
        if flat {
            let a0 = atan2(uu[1], uu[0]) * 180.0 / PI;
            let sweep = sw * 180.0 / PI * (if ccw { 1.0 } else { -1.0 });
            let sa = if sweep >= 0.0 { a0 } else { a0 + sweep };
            let ea = if sweep >= 0.0 { a0 + sweep } else { a0 };
            self.o.extend_from_slice(&[3.0, cc[0], cc[1], uxy, sa, ea]);
        } else { self.push_xy(&ring, false); }
        // seg が NaN のときは点が無い。TypeScript は扇形・弦で ring[-1] (undefined) の [0] を読み TypeError で止まる (理由 8)
        if ring.is_empty() { return if kind == 1 || kind == 2 { Err(8) } else { Ok(()) }; }
        let last = ring[ring.len() - 1];
        if kind == 1 { self.push_xy(&[last, [cc[0], cc[1]], ring[0]], false); }
        else if kind == 2 { self.push_xy(&[last, ring[0]], false); }
        Ok(())
    }
    /// 3 点を通る円・円弧 (図面の面に写してから求める)
    fn arc3(&mut self, a: V, b: V, c: V, kind: i32, full: bool) -> Result<(), u32> {
        let m = self.m;
        let aa = xp(&m, a); let bb = xp(&m, b); let c3 = xp(&m, c);
        let d = 2.0 * (aa[0] * (bb[1] - c3[1]) + bb[0] * (c3[1] - aa[1]) + c3[0] * (aa[1] - bb[1]));
        let abx = bb[0] - aa[0]; let aby = bb[1] - aa[1]; let acx = c3[0] - aa[0]; let acy = c3[1] - aa[1];
        if !(d.abs() > 1e-12) || !((abx * acy - aby * acx).abs() > 1e-9 * hypot2(abx, aby) * hypot2(acx, acy)) {
            self.push_xy(&[[aa[0], aa[1]], [bb[0], bb[1]], [c3[0], c3[1]]], false);
            return Ok(());
        }
        let s1 = aa[0] * aa[0] + aa[1] * aa[1]; let s2 = bb[0] * bb[0] + bb[1] * bb[1]; let s3 = c3[0] * c3[0] + c3[1] * c3[1];
        let ux = (s1 * (bb[1] - c3[1]) + s2 * (c3[1] - aa[1]) + s3 * (aa[1] - bb[1])) / d;
        let uy = (s1 * (c3[0] - bb[0]) + s2 * (aa[0] - c3[0]) + s3 * (bb[0] - aa[0])) / d;
        let r = hypot2(aa[0] - ux, aa[1] - uy);
        let saved = self.m;
        self.m = IDENT;
        let res = if full { self.arc([ux, uy, 0.0], r, [0.0, 0.0, 1.0], None, PI * 2.0, 0, true) }
        else {
            let ccw = d > 0.0;
            let t0 = atan2(aa[1] - uy, aa[0] - ux); let t2 = atan2(c3[1] - uy, c3[0] - ux);
            let mut sw = if ccw { t2 - t0 } else { t0 - t2 };
            while sw <= 0.0 { sw += PI * 2.0; }
            self.arc([ux, uy, 0.0], r, [0.0, 0.0, if ccw { 1.0 } else { -1.0 }], Some([aa[0] - ux, aa[1] - uy, 0.0]), sw, kind, false)
        };
        self.m = saved;   // TypeScript の finally
        res
    }
    /// 文字の置き方。文字そのものは JS が解読し、空なら描かない
    fn text(&mut self, pos: V, n: V, dir: V, s: (usize, usize), kind: u32, declared: f64, h: f64, wf: f64, obl: f64, flags: u32, raw0: bool) {
        if !(h > 0.0) || !fin(&[h, pos[0], pos[1], pos[2]]) { return; }
        let du = unit(dir).unwrap_or([1.0, 0.0, 0.0]);
        let nu = unit(n).unwrap_or([0.0, 0.0, 1.0]);
        let up = cross(nu, du);
        let m = self.m;
        let dd = xv(&m, du);
        let upv = xv(&m, [up[0] * h, up[1] * h, up[2] * h]);
        let hh = hypot2(upv[0], upv[1]);
        if !(hh > 0.0) { return; }
        let rot = atan2(dd[1], dd[0]) * 180.0 / PI;
        let (x, y) = self.pt(pos);
        let wfv = if wf > 0.0 && wf.is_finite() { wf } else { 1.0 };
        self.o.extend_from_slice(&[7.0, kind as f64, s.0 as f64, s.1 as f64, declared, if raw0 { 1.0 } else { 0.0 }, x, y, hh, rot, wfv, flags as f64, obl]);
    }
    /// 型 27: 切り抜きの始まり (仕様書 29 章 PUSH_CLIP)。境界の点は切り抜きの座標にあり、「切り抜きの境界の変換」(図の座標 → 切り抜きの座標) を
    /// 戻して図の座標にする。点が 2 つなら対角の矩形。境界にできないとき (行列が潰れている・点が無い) は点の数 0 で出す (何も切らない)。
    /// 前後の面の切り抜きは平面の表示では使わない
    fn push_clip(&mut self, rd: &mut Rd) -> Result<(), u32> {
        rd.p3()?; rd.p3()?;   // 押し出しの向きと原点 (変換の行列に含まれる)
        let n = rd.rl()?;
        if !(n >= 0 && (n as f64) <= (rd.end as f64 - rd.p as f64) / 16.0) { return Err(2); }
        let mut pts: Vec<[f64; 2]> = Vec::with_capacity(n as usize);
        for _ in 0..n { pts.push([rd.rd()?, rd.rd()?]); }
        let mut a = [0.0f64; 16];
        for x in a.iter_mut() { *x = rd.rd()?; }
        for _ in 0..16 { rd.rd()?; }   // 挿入の逆の変換
        rd.rl()?; rd.rl()?; rd.rd()?; rd.rd()?;   // 前後の面
        let draw = if rd.has(4.0) { rd.rl()? } else { 0 };
        if pts.len() == 2 { let (p, q) = (pts[0], pts[1]); pts = vec![p, [q[0], p[1]], q, [p[0], q[1]]]; }
        let det = a[0] * a[5] - a[1] * a[4];
        if pts.len() < 3 || !(det.abs() > 1e-12) || !a[..12].iter().all(|x| x.is_finite()) || !pts.iter().all(|q| fin(q)) { pts.clear(); }
        self.o.extend_from_slice(&[17.0, if draw != 0 { 1.0 } else { 0.0 }, pts.len() as f64]);
        for q in &pts {
            let (u, v) = (q[0] - a[3], q[1] - a[7]);
            let w = self.pt([(a[5] * u - a[1] * v) / det, (a[0] * v - a[4] * u) / det, 0.0]);
            self.o.push(w.0); self.o.push(w.1);
        }
        Ok(())
    }
    /// 面の組 (SHELL) の辺。同じ辺は 1 回だけ引く。見えない辺は引かない
    fn shell(&mut self, rd: &mut Rd) -> Result<(), u32> {
        let nv = rd.rl()?;
        if !(nv >= 0 && (nv as f64) <= (rd.end as f64 - rd.p as f64) / 24.0) { return Err(3); }
        let mut vs: Vec<V> = Vec::with_capacity(nv as usize);
        for _ in 0..nv { vs.push(rd.p3()?); }
        let nf = rd.rl()?;
        if !(nf >= 0 && (nf as f64) <= (rd.end as f64 - rd.p as f64) / 4.0) { return Err(4); }
        let mut faces: Vec<Vec<i32>> = Vec::new();
        let mut i: i64 = 0;
        while i < nf as i64 {
            let k = (rd.rl()? as i64).abs();
            i += 1;
            let mut f = Vec::new();
            let mut j = 0;
            while j < k && i < nf as i64 { f.push(rd.rl()?); j += 1; i += 1; }
            faces.push(f);
        }
        let mut edges: Vec<(i32, i32)> = Vec::new();
        for f in &faces { for j in 0..f.len() { edges.push((f[j], f[(j + 1) % f.len()])); } }
        let mut vis: Option<Vec<i32>> = None;
        let r: Result<(), u32> = (|| {
            let ef = rd.rl()?;
            if ef & 0xFFFF != 0 {
                for bit in [1, 2, 4, 0x20] { if ef & bit != 0 { for _ in 0..edges.len() { rd.rl()?; } } }
                if ef & 0x40 != 0 { let mut v = Vec::with_capacity(edges.len()); for _ in 0..edges.len() { v.push(rd.rl()?); } vis = Some(v); }
            }
            Ok(())
        })();
        if r.is_err() { vis = None; }
        let mut seen: HashSet<(i32, i32)> = HashSet::new();
        for (i, &(a, b)) in edges.iter().enumerate() {
            if let Some(v) = &vis && v[i] != 0 { continue; }
            if !(a >= 0 && a < nv && b >= 0 && b < nv) || a == b { continue; }
            let key = if a < b { (a, b) } else { (b, a) };
            if !seen.insert(key) { continue; }
            let pa = self.pt(vs[a as usize]); let pb = self.pt(vs[b as usize]);
            if fin(&[pa.0, pa.1, pb.0, pb.1]) { self.o.extend_from_slice(&[1.0, pa.0, pa.1, pb.0, pb.1]); }
        }
        Ok(())
    }
    /// 格子の面 (MESH)。行と列の線を引く
    fn mesh(&mut self, rd: &mut Rd) -> Result<(), u32> {
        let rows = rd.rl()?; let cols = rd.rl()?;
        if !(rows >= 1 && cols >= 1 && (rows as f64) * (cols as f64) <= (rd.end as f64 - rd.p as f64) / 24.0) { return Err(5); }
        let (rows, cols) = (rows as usize, cols as usize);
        let mut g: Vec<V> = Vec::with_capacity(rows * cols);
        for _ in 0..rows * cols { g.push(rd.p3()?); }
        for i in 0..rows { let row = g[i * cols..i * cols + cols].to_vec(); self.poly(&row, false); }
        for j in 0..cols { let c: Vec<V> = (0..rows).map(|i| g[i * cols + j]).collect(); self.poly(&c, false); }
        Ok(())
    }

    /// 型 33: LWPOLYLINE の本体のビットの並び (仕様書 20.4.85 の flag から幅の並びまで)。ver は DWG の版の下 2 桁 (R13・R14 は 14 以下)。
    /// 【変更 0.9481】0.9480 までは DwgBitReader で読んだ。DWG の本体のビットの読みとは別に、ここで要る形 (BS・BL・BD・RD・DD) だけを読む
    fn lwpoly(&mut self, b: &[u8], ver: f64) -> Result<(), u32> {
        let mut r = Bits { d: b, p: 0, end: b.len() * 8 };
        let f = r.bs()?;
        if f & 4 != 0 { r.bd()?; }
        if f & 8 != 0 { r.bd()?; }
        if f & 2 != 0 { r.bd()?; }
        let ex = if f & 1 != 0 { Some([r.bd()?, r.bd()?, r.bd()?]) } else { None };
        let np = r.bl()?;
        let nb = if f & 0x10 != 0 { r.bl()? } else { 0 };
        let nv = if ver >= 24.0 && f & 0x400 != 0 { r.bl()? } else { 0 };
        let mx = unsafe { MAX_PTS };
        if !(np >= 0 && np as f64 <= mx && nb >= 0 && nb as f64 <= mx && nv >= 0 && nv as f64 <= mx) { return Err(10); }
        if f & 0x20 != 0 { r.bl()?; }
        let mut pts: Vec<[f64; 2]> = Vec::with_capacity(np as usize);
        for i in 0..np as usize {
            let q = if i == 0 || ver <= 14.0 { [r.rd()?, r.rd()?] } else { let (px, py) = (pts[i - 1][0], pts[i - 1][1]); [r.dd(px)?, r.dd(py)?] };
            pts.push(q);
        }
        let mut bulges: Vec<f64> = Vec::with_capacity(nb as usize);
        for _ in 0..nb { bulges.push(r.bd()?); }
        let neg = matches!(ex, Some(e) if e[2] < 0.0);   // 押し出しが下向きなら X を裏返す
        let m = self.m;
        let det = m[0] * m[5] - m[1] * m[4];
        if pts.len() < 2 { return Ok(()); }
        self.o.extend_from_slice(&[15.0, if f & 0x200 != 0 { 1.0 } else { 0.0 }, pts.len() as f64]);
        for (i, q) in pts.iter().enumerate() {
            let x = if neg { -q[0] } else { q[0] };
            let y = q[1];
            self.o.push(m[0] * x + m[1] * y + m[2] * 0.0 + m[3]);
            self.o.push(m[4] * x + m[5] * y + m[6] * 0.0 + m[7]);
            let bv = match bulges.get(i) { Some(&v) if v != 0.0 && !v.is_nan() => v, _ => 0.0 };   // bulges[i] || 0
            self.o.push((if neg { -1.0 } else { 1.0 }) * bv * (if det < 0.0 { -1.0 } else { 1.0 }));
        }
        Ok(())
    }
    fn item(&mut self, u: &[u8], rd: &mut Rd, ty: i32, depth: usize, ver: f64) -> Result<(), u32> {   // 図形 1 つ (種類 ty) を読んで出力に描く (depth は入れ子の深さ)
        match ty {
            2 => { let c = rd.p3()?; let r = rd.rd()?; let n = rd.p3()?; if r > 0.0 && fin(&[r, c[0], c[1], c[2], n[0], n[1], n[2]]) { self.arc(c, r, n, None, PI * 2.0, 0, true)?; } }
            3 => { let a = rd.p3()?; let b = rd.p3()?; let c = rd.p3()?; self.arc3(a, b, c, 0, true)?; }
            4 => {
                let c = rd.p3()?; let r = rd.rd()?; let n = rd.p3()?; let s = rd.p3()?; let sw = rd.rd()?;
                let kind = if rd.has(4.0) { rd.rl()? } else { 0 };
                if r > 0.0 && fin(&[r, sw, c[0], c[1], c[2], n[0], n[1], n[2], s[0], s[1], s[2]]) && sw != 0.0 { self.arc(c, r, n, Some(s), sw, kind, sw.abs() >= PI * 2.0 - 1e-12)?; }
            }
            5 => { let a = rd.p3()?; let b = rd.p3()?; let c = rd.p3()?; let kind = if rd.has(4.0) { rd.rl()? } else { 0 }; self.arc3(a, b, c, kind, false)?; }
            6 | 7 | 32 => {
                let n = rd.rl()?;
                if !(n >= 0 && (n as f64) <= (rd.end as f64 - rd.p as f64) / 24.0) { return Err(2); }
                let mut pts = Vec::with_capacity(n as usize);
                for _ in 0..n { pts.push(rd.p3()?); }
                if ty == 7 && self.fill { self.solid(&pts); } else { self.poly(&pts, ty == 7); }
            }
            8 => self.mesh(rd)?,
            9 => self.shell(rd)?,
            10 | 36 => {
                let pos = rd.p3()?; let n = rd.p3()?; let dir = rd.p3()?; let h = rd.rd()?; let wf = rd.rd()?; let ob = rd.rd()?;
                let s = if ty == 10 { rd.ps() } else { rd.pus() };
                self.text(pos, n, dir, s, if ty == 10 { 0 } else { 1 }, -1.0, h, wf, ob, 0, false);
            }
            11 | 38 => {
                let pos = rd.p3()?; let n = rd.p3()?; let dir = rd.p3()?;
                let s = if ty == 11 { rd.ps() } else { rd.pus() };
                let declared = rd.rl()?; let raw = rd.rl()?; let h = rd.rd()?; let wf = rd.rd()?; let ob = rd.rd()?;
                rd.rd()?;
                let mut flags = 0u32;
                for i in 0..5 { if rd.rl()? != 0 { flags |= 1 << i; } }
                self.text(pos, n, dir, s, if ty == 11 { 0 } else { 1 }, declared as f64, h, wf, ob, flags, raw == 0);
            }
            12 | 13 => {
                let a = rd.p3()?; let b = rd.p3()?;
                let m = self.m;
                let aa = xp(&m, a); let bb = xp(&m, b);
                let d = [bb[0] - aa[0], bb[1] - aa[1]];
                if fin(&[aa[0], aa[1], aa[2], bb[0], bb[1], bb[2]]) && hypot2(d[0], d[1]) > 0.0 { self.o.extend_from_slice(&[6.0, aa[0], aa[1], d[0], d[1], if ty == 13 { 1.0 } else { 0.0 }]); }
            }
            14 => {
                let v = rd.rl()?;
                if v == 0 { self.o.extend_from_slice(&[9.0, 0.0, 0.0, 0.0, 0.0]); }
                else { self.o.extend_from_slice(&[9.0, 1.0, if (1..=256).contains(&v) { v as f64 } else { 7.0 }, 0.0, 0.0]); }
            }
            22 => {
                let v = rd.rl()? as u32;
                let k = v >> 24;
                match k {
                    0xC0 => self.o.extend_from_slice(&[9.0, 2.0, 0.0, 0.0, 0.0]),
                    0xC1 => self.o.extend_from_slice(&[9.0, 0.0, 0.0, 0.0, 0.0]),
                    0xC2 => self.o.extend_from_slice(&[9.0, 3.0, ((v >> 16) & 255) as f64, ((v >> 8) & 255) as f64, (v & 255) as f64]),
                    0xC3 => { let a = v & 0xFFFF; if a == 0 { self.o.extend_from_slice(&[9.0, 0.0, 0.0, 0.0, 0.0]); } else { self.o.extend_from_slice(&[9.0, 1.0, if (1..=256).contains(&a) { a as f64 } else { 7.0 }, 0.0, 0.0]); } }
                    0xC5 => self.o.extend_from_slice(&[9.0, 1.0, 7.0, 0.0, 0.0]),
                    _ => {}
                }
            }
            16 => { let v = rd.rl()?; if v >= 0 { self.o.extend_from_slice(&[8.0, v as f64]); } }
            24 => { let v = rd.rd()?; if v > 0.0 && v.is_finite() { self.o.extend_from_slice(&[16.0, v]); } }
            27 => self.push_clip(rd)?,
            28 => self.o.push(18.0),
            18 => { let v = rd.rl()? as u32; self.o.extend_from_slice(&[11.0, if v == 0x7FFF || v == 0xFFFFFFFF { 1.0 } else { 0.0 }]); }
            23 => {
                let v = rd.rl()?;
                let (k, val) = match v { -1 => (1.0, 0.0), -2 => (0.0, 0.0), -3 => (2.0, 0.0), 0..=211 => (3.0, v as f64), _ => (0.0, 0.0) };
                self.o.extend_from_slice(&[10.0, k, val]);
            }
            20 => { self.fill = rd.rl()? != 0; }
            29 | 30 => {
                let mut a = [0.0f64; 16];
                for x in a.iter_mut() { *x = rd.rd()?; }
                if self.stack.len() >= depth { return Err(6); }
                self.stack.push(self.m);
                if a.iter().all(|x| x.is_finite()) { self.m = mul(&self.m, &a[..12]); }
            }
            31 => { self.m = self.stack.pop().unwrap_or(IDENT); }
            33 => {
                let n = rd.rl()?;
                if !(n > 0 && rd.has(n as f64)) { return Err(7); }
                let b = &u[rd.p..rd.p + n as usize];
                self.lwpoly(b, ver)?;
            }
            _ => {}
        }
        let _ = u;
        Ok(())
    }
}

/// 代理図形の項目を読む。頭 (全体の大きさ・項目の数) は JS が looksLikeProxyGraphics で確かめてから呼ぶ。結果は OUT_F64
#[unsafe(no_mangle)]
pub unsafe extern "C" fn proxy_gfx(data: *const u8, len: usize, depth: usize, ver: f64, max_pts: f64) -> u32 { unsafe {
    MAX_PTS = max_pts;
    let u = crate::bytes(data, len);
    if u.len() < 8 { return 1; }
    let total = i32::from_le_bytes(u[0..4].try_into().unwrap()) as i64;
    let count = i32::from_le_bytes(u[4..8].try_into().unwrap()) as i64;
    let total = total.min(u.len() as i64);   // 呼ぶ側が total <= len を確かめている
    let mut g = G { o: Vec::new(), m: IDENT, stack: Vec::new(), fill: false };
    let mut o: i64 = 8;
    let mut k: i64 = 0;
    while k < count && o + 8 <= total {
        let size = i32::from_le_bytes(u[o as usize..o as usize + 4].try_into().unwrap()) as i64;
        let ty = i32::from_le_bytes(u[o as usize + 4..o as usize + 8].try_into().unwrap());
        if !(size >= 8 && o + size <= total) { g.o.extend_from_slice(&[14.0, size as f64]); break; }
        let mut rd = Rd { u, p: (o + 8) as usize, end: (o + size) as usize };
        o += size;
        g.o.extend_from_slice(&[12.0, ty as f64]);
        if let Err(e) = g.item(u, &mut rd, ty, depth, ver) { g.o.extend_from_slice(&[13.0, ty as f64, e as f64]); }
        k += 1;
    }
    crate::OUT_F64 = g.o;
    0
}}
