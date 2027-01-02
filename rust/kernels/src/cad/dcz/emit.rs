// 【追加 0.10942】DynaCAD の図面 (.dcz) の記録を図形にする所 (src/cad-engine/dcz/reader.ts の dczEmitter と DczReader.parse の記録の繰り返し。
// 0.10941 までは TypeScript。tests/unit/ref/dcz-ts.ts に凍結したものと同じ結果にする)。
// dcz_layout (cad/dcz/layout.rs) の後に呼ぶ。座標・角度・文字の高さ・本文・どの図形を足すか・数え・知らせを決め、手順の並び (OUT_F64) と
// 字の表 (RESULT、JSON の文字の並び) で返す。JS は手順のとおりに CadLine などの物を作るだけ。
// 三角関数・atan2・hypot は JS の Math を呼ぶ (1 ビットも違わないように)。本体の外を読んだときは JS の DataView と同じく
// RangeError (知らせの文は JS が出す) にする。
//
// 手順 (数の並び。頭が種類):
//   HEAD  1, 図形の名前の行 h0, レイヤの番号 (行ごとの表の値、無ければ NaN), ペン (負なら、そのレイヤの番号のペン), 線種
//         … 1 つの記録を図形にする始め。JS はここで属性 (EntityProperties) を作り、続く図形はみなこれを使う
//   LINE  2, x1, y1, x2, y2
//   PLINE 3, 閉じるか, 点の数 n, 同じ点の位置 (直前の PLINE の 1 点目と同じ物にする点の番号、無ければ -1), (x, y) × n
//   CIRCLE 4, x, y, 半径
//   ARC   5, x, y, 半径, 始まり, 終わり
//   ELLIPSE 6, 中心 x, y, 長軸 x, y, 比, 始まり, 終わり
//   RASTER 7, 枠を足すか (図形の数の上限の内なら 1。ラスタの表には上限に関わらず足す), 種類 (0x96・0x97), 番号, (x, y) × 4 (左下・左上・右上・右下)
//   TEXT  8, x, y, 高さ, 字の番号, 回転, 横の揃え, 縦の揃え, 揃えの点 (0 無し・1 位置と同じ物・2 同じ値の別の物), 位置 (0 新しい・1 直前の CIRCLE の中心と同じ物), 枠の幅 (NaN = 無し)
//   HATCH 9, 塗りか (1 = 塗り・0 = 模様), 点の数 n, (x, y) × n, 塗り: 濃いか (1) と下に塗るか (1)・模様: 角度と倍率
//   COUNT 10, 数えの種類 (COUNTS の番号)
//   WARN  11, 場所の字の番号, 文の字の番号 (-1 = 範囲の外を読んだ)
//   IGNORED 12, 記録の種類
//   HIDDEN 13 (表示しない記録)
//   INSERT 14 (部品の配置の数) / INSERT_DRAWN 15 (描いた配置の数) / FACE 16 (面を塗る) / HOST 17 (置いた側のレイヤ)
use crate::cad::dcz::doc::{body_and_tables, sec, ROW};
use crate::cad::dcz::layout::{group_of, Rec, State, STATE};
use crate::base::jsutil::{ja_int, js_trim, js_ws, sjis_decode, Json};
use crate::{set_result, OUT_F64};
use std::collections::HashSet;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_atan2(y: f64, x: f64) -> f64;   // JS の Math.atan2 を呼ぶ (wasm の外の部品)
    fn js_sin(x: f64) -> f64;   // JS の Math.sin を呼ぶ (wasm の外の部品)
    fn js_cos(x: f64) -> f64;   // JS の Math.cos を呼ぶ (wasm の外の部品)
    fn js_hypot(a: f64, b: f64) -> f64;   // JS の Math.hypot を呼ぶ (wasm の外の部品)
}
fn atan2(y: f64, x: f64) -> f64 { unsafe { js_atan2(y, x) } }   // JS の Math.atan2 (結果を JS と同じにするため JS 側を呼ぶ)
fn sin(x: f64) -> f64 { unsafe { js_sin(x) } }   // JS の Math.sin
fn cos(x: f64) -> f64 { unsafe { js_cos(x) } }   // JS の Math.cos
fn hypot(a: f64, b: f64) -> f64 { unsafe { js_hypot(a, b) } }   // JS の Math.hypot
const PI: f64 = std::f64::consts::PI;

const HEAD: f64 = 1.0;
const LINE: f64 = 2.0;
const PLINE: f64 = 3.0;
const CIRCLE: f64 = 4.0;
const ARC: f64 = 5.0;
const ELLIPSE: f64 = 6.0;
const RASTER: f64 = 7.0;
const TEXT: f64 = 8.0;
const HATCH: f64 = 9.0;
const HOST: f64 = 17.0;
const FACE: f64 = 16.0;   // 【追加 0.13051】[16, 段]: 次の輪郭 (閉じた折れ線・円・楕円) の面を塗る
const COUNT: f64 = 10.0;
const WARN: f64 = 11.0;
const IGNORED: f64 = 12.0;
const HIDDEN: f64 = 13.0;
const INSERT: f64 = 14.0;
const INSERT_DRAWN: f64 = 15.0;
/// 数えの種類 (JS の COUNTS と同じ順)
#[derive(Clone, Copy)]
enum C { Line, Pline, Circle, Zero, Arc, Ellipse, EllArc, Rect, Image, Text, Mark, Arrow, Curve, HatchLine, Fill, Hatch, Leader, Bubble }

/// 点を順に全部通る閉じた曲線 (弦の長さを目安にした周期 3 次スプライン) を、折れ線の点にする。隣り合う点は違うこと
fn closed_spline(v: &[P]) -> Vec<P> {
    let n = v.len();
    let h: Vec<f64> = (0..n).map(|i| { let (a, b) = (v[i], v[(i + 1) % n]); ((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y)).sqrt() }).collect();
    // 各点の 2 階の傾き。対角が大きい連立式なので、繰り返し (ガウス・ザイデル) で解く
    let mut m = vec![(0.0f64, 0.0f64); n];
    for _ in 0..40 {
        for i in 0..n {
            let (p, q) = ((i + n - 1) % n, (i + 1) % n);
            let dx = 6.0 * ((v[q].x - v[i].x) / h[i] - (v[i].x - v[p].x) / h[p]);
            let dy = 6.0 * ((v[q].y - v[i].y) / h[i] - (v[i].y - v[p].y) / h[p]);
            let d = 2.0 * (h[p] + h[i]);
            m[i] = ((dx - h[p] * m[p].0 - h[i] * m[q].0) / d, (dy - h[p] * m[p].1 - h[i] * m[q].1) / d);
        }
    }
    let steps = (4096 / n).clamp(2, 16);
    let mut out = Vec::with_capacity(n * steps);
    for i in 0..n {
        let q = (i + 1) % n;
        for k in 0..steps {
            let b = k as f64 / steps as f64;
            let a = 1.0 - b;
            let (ca, cb, w) = (a * a * a - a, b * b * b - b, h[i] * h[i] / 6.0);
            out.push(P { x: a * v[i].x + b * v[q].x + (ca * m[i].0 + cb * m[q].0) * w, y: a * v[i].y + b * v[q].y + (ca * m[i].1 + cb * m[q].1) * w });
        }
    }
    out
}

/// 点を順に全部通る開いた曲線 (弦の長さを媒介変数にした 3 次スプライン。両端の 2 階の傾きは 0) を、折れ線の点にする。隣り合う点は違うこと
fn open_spline(v: &[P]) -> Vec<P> {
    let n = v.len();
    if n < 3 { return v.to_vec(); }
    let h: Vec<f64> = (0..n - 1).map(|i| { let (a, b) = (v[i], v[i + 1]); ((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y)).sqrt() }).collect();
    // 各点の 2 階の傾き (三重対角の連立式を前進と後退で解く)
    let mut c = vec![0.0f64; n];
    let mut m = vec![(0.0f64, 0.0f64); n];
    for i in 1..n - 1 {
        let dx = 6.0 * ((v[i + 1].x - v[i].x) / h[i] - (v[i].x - v[i - 1].x) / h[i - 1]);
        let dy = 6.0 * ((v[i + 1].y - v[i].y) / h[i] - (v[i].y - v[i - 1].y) / h[i - 1]);
        let d = 2.0 * (h[i - 1] + h[i]) - h[i - 1] * c[i - 1];
        c[i] = h[i] / d;
        m[i] = ((dx - h[i - 1] * m[i - 1].0) / d, (dy - h[i - 1] * m[i - 1].1) / d);
    }
    for i in (1..n - 1).rev() { m[i] = (m[i].0 - c[i] * m[i + 1].0, m[i].1 - c[i] * m[i + 1].1); }
    let steps = (4096 / n).clamp(2, 16);
    let mut out = Vec::with_capacity((n - 1) * steps + 1);
    for i in 0..n - 1 {
        for k in 0..steps {
            let b = k as f64 / steps as f64;
            let a = 1.0 - b;
            let (ca, cb, w) = (a * a * a - a, b * b * b - b, h[i] * h[i] / 6.0);
            out.push(P { x: a * v[i].x + b * v[i + 1].x + (ca * m[i].0 + cb * m[i + 1].0) * w, y: a * v[i].y + b * v[i + 1].y + (ca * m[i].1 + cb * m[i + 1].1) * w });
        }
    }
    out.push(v[n - 1]);
    out
}

/// JS の例外: 文 (Error) か範囲の外 (RangeError)
enum E { Msg(String), Range }
type R<T> = Result<T, E>;   // 読みの結果 (だめなら誤り E)
fn err<T>(m: &str) -> R<T> { Err(E::Msg(m.to_string())) }   // メッセージつきのエラーを返す

#[derive(Clone, Copy)]
struct P { x: f64, y: f64 }
/// 部品の置き方 (行列と基点・置く位置)
#[derive(Clone, Copy)]
struct Xf { at: P, base: P, a: f64, b: f64, c: f64, e: f64 }
impl Xf {
    fn map(&self, p: P) -> P {   // 部品の座標 p を、基点を引いて回し・拡大して置く位置へ写す
        let (dx, dy) = (p.x - self.base.x, p.y - self.base.y);
        P { x: self.at.x + self.a * dx + self.b * dy, y: self.at.y + self.c * dx + self.e * dy }
    }
}
fn pm(p: P, xf: Option<&Xf>) -> P { match xf { Some(f) => f.map(p), None => p } }   // 変換があれば点 p を写す (無ければそのまま)
fn okv(v: f64) -> bool { v.is_finite() && v.abs() < 1e12 }   // 座標として使える大きさの有限の数か

/// 出す知らせの数の上限
const WARN_MAX: u32 = 100_000;
struct Em<'a> {   // 記録を図形の並びにする作業の状態 (本体・節の位置・読んだ表・出力・文字・残りの手間)
    host: f64, parts: u64, part_max: u64, warns: u32,   // 【追加 0.13221】描いている部品を置いた側のレイヤの番号 (置いていないときは NaN)
    d: &'a [u8], n: usize, sec: &'a [i32], st: &'a State,
    out: Vec<f64>, strs: Vec<String>, budget: i64,
}
impl Em<'_> {
    fn u(&self, r: usize, o: usize) -> R<u32> { if r < self.n { let k = r * ROW + o; Ok(u32::from_le_bytes([self.d[k], self.d[k + 1], self.d[k + 2], self.d[k + 3]])) } else { Err(E::Range) } }   // 行 r のオフセット o の 32 ビット整数 (範囲外はエラー)
    fn b(&self, r: usize, o: usize) -> Option<u8> { if r < self.n { Some(self.d[r * ROW + o]) } else { None } }   // 行 r のオフセット o の 1 バイト (範囲外は None)
    fn f(&self, r: usize, o: usize) -> R<f64> { if r < self.n { let k = r * ROW + o; Ok(f64::from_le_bytes(self.d[k..k + 8].try_into().unwrap())) } else { Err(E::Range) } }   // 行 r のオフセット o の 64 ビット浮動小数 (範囲外はエラー)
    fn x(&self, r: usize) -> R<f64> { self.f(r, 16) }   // 行 r の X 座標
    fn y(&self, r: usize) -> R<f64> { self.f(r, 24) }   // 行 r の Y 座標
    fn pt(&self, r: usize) -> R<Option<P>> { let (x, y) = (self.x(r)?, self.y(r)?); Ok(if okv(x) && okv(y) { Some(P { x, y }) } else { None }) }   // 行 r の点 (座標が不正なら None)
    fn str(&self, r: usize, from: usize, rows_n: f64) -> String {   // 行 r から続く行の文字を集めて文字列にする (rows_n 行まで)
        let rows_in = (rows_n.min(self.n as f64 - r as f64)).max(0.0) as usize;
        let mut o: Vec<u8> = Vec::new();
        'a: for k in 0..rows_in {
            let s = (r + k) * ROW + if k == 0 { from } else { 8 };
            for &c in &self.d[s..(r + k + 1) * ROW] { if c == 0 { break 'a; } o.push(c); }
        }
        sjis_decode(&o)
    }
    fn s(&mut self, t: String) -> f64 { self.strs.push(t); (self.strs.len() - 1) as f64 }   // 文字を表に入れて番号を返す
    fn group(&self, r: usize) -> u64 { group_of(&self.st.grp, r) }   // 行 r が属するグループの番号
    fn count(&mut self, c: C) { self.out.extend_from_slice(&[COUNT, c as u32 as f64]); }   // 種類 c の数を 1 つ数える命令を出す
    /// push: 図形の数の上限まで足す
    fn push(&mut self, op: &[f64]) { self.budget -= 1; if self.budget >= 0 { self.out.extend_from_slice(op); } }
    fn line(&mut self, a: P, b: P) { self.push(&[LINE, a.x, a.y, b.x, b.y]); }   // 線を出力に足す
    fn pline(&mut self, closed: bool, vs: &[P], share: i32) {   // 折れ線 (閉じるか・点の並び・共有の印) を出力に足す
        self.budget -= 1;
        if self.budget < 0 { return; }
        self.out.extend_from_slice(&[PLINE, closed as u32 as f64, vs.len() as f64, share as f64]);
        for p in vs { self.out.extend_from_slice(&[p.x, p.y]); }
    }
    #[allow(clippy::too_many_arguments)]
    fn text(&mut self, p: P, h: f64, s: String, rot: f64, ha: f64, va: f64, align: f64, pos: f64, fit: f64) {   // 文字 (位置・高さ・内容・回転・配置など) を出力に足す
        self.budget -= 1;
        if self.budget < 0 { return; }
        let i = self.s(s);
        self.out.extend_from_slice(&[TEXT, p.x, p.y, h, i, rot, ha, va, align, pos, fit]);
    }
    fn warn(&mut self, place: String, e: E) {   // 場所 place の警告を出力に足す
        self.warns += 1;
        if self.warns > WARN_MAX { return; }   // 壊れた部品を何度も置く図面で、知らせが際限なく増えない
        let w = self.s(place);
        let m = match e { E::Msg(m) => self.s(m), E::Range => -1.0 };
        self.out.extend_from_slice(&[WARN, w, m]);
    }
    /// 【追加 0.13051】塗りの透けの段: 記録の行0 の 11 バイト目。0 ならレイヤ ly の表の行 (3 × (ly − 1) 行目) の 11 バイト目。レイヤが決められなければ −1
    fn fill_level(&self, h0: usize, ly: f64) -> f64 {
        match self.b(h0, 11) {
            Some(0) | None => {
                if !(1.0..=4096.0).contains(&ly) { return -1.0; }
                let r = (ly as usize - 1) * 3;
                if self.u(r, 0).ok() != Some(0) || self.u(r, 4).ok() != Some(3) { return -1.0; }
                self.b(r, 11).map_or(-1.0, |v| v as f64)
            }
            Some(v) => v as f64,
        }
    }
    /// 色・線種・レイヤを受け継ぐ元の行 (attrRow)
    fn attr_row(&self, mut h0: usize) -> usize {
        for _ in 0..16 {
            if self.b(h0, 9) != Some(1) { break; }
            match self.st.owner.get(&self.group(h0)) { Some(&o) => h0 = o, None => break }
        }
        h0
    }
    /// 1 つの記録を図形にする (emit)。描かない種類は false
    fn emit(&mut self, t: u32, h0: usize, n: usize, xf: Option<&Xf>, sx: f64, rot_deg: f64) -> R<bool> {
        let a = self.attr_row(h0);
        let ly = self.sec.get(a).map_or(f64::NAN, |&v| v as f64);
        let mut pen = self.b(a, 8).map_or(f64::NAN, |v| v as f64);
        // 【追加 0.13221】記号の定義の記録 (0x81・0x88・0x8a、12 バイト目 0xFF、ペン 0 でない) は、置いた側のレイヤのペンで描く。
        //   ペンの欄に −(置いた側のレイヤの番号) を入れて JS に知らせる
        if xf.is_some() && matches!(t, 0x81 | 0x88 | 0x8a) && self.b(h0, 12) == Some(0xff) && pen > 0.0 && self.host >= 1.0 && self.host <= 4096.0 { pen = -self.host; }
        // 点の印はレイヤの線種を当てず実線で描く (小さい十字が破線などの切れ目に入って消える)
        let lt = if t == 0x85 { 1.0 } else { self.b(a, 10).map_or(f64::NAN, |v| v as f64) };
        self.out.extend_from_slice(&[HEAD, h0 as f64, ly, pen, lt]);
        // 【追加】部品の中身でペン 0・12 バイト目が 0xFF でないものは、定義した側のレイヤの色で、置いた側のレイヤが表示なら描く (HOST で知らせる)
        if xf.is_some() && pen == 0.0 && self.b(h0, 12) != Some(0xff) && self.host >= 1.0 && self.host <= 4096.0 && self.host != ly { self.out.extend_from_slice(&[HOST, self.host]); }
        if matches!(t, 0x83 | 0x88 | 0x8a | 0x8c) {   // 【追加 0.13051】面の段は塗りと同じ欄。2〜7 だけが面を持つ
            let level = self.fill_level(h0, ly);
            if (2.0..=7.0).contains(&level) { self.out.extend_from_slice(&[FACE, level]); }
        }
        match t {
            0x81 => {
                let (a, b) = (self.pt(h0)?, self.pt(h0 + 1)?);
                let (Some(a), Some(b)) = (a, b) else { return err("線の端の点が読めない") };
                self.line(pm(a, xf), pm(b, xf)); self.count(C::Line); Ok(true)
            }
            0x82 | 0x83 | 0x88 => {
                let c = self.u(h0 + 2, 4)? as usize;
                let last = if c >= 2 && (c as f64) < n as f64 - 2.0 { 2 + c } else { n };
                let mut vs = Vec::new();
                for k in 2..last { if let Some(p) = self.pt(h0 + k)? { vs.push(pm(p, xf)); } }
                if vs.len() < 2 { return err("折れ線の頂点が足りない"); }
                self.pline(t != 0x82, &vs, -1); self.count(C::Pline); Ok(true)
            }
            0x8a => {
                let (c, rr) = (self.pt(h0 + 2)?, self.x(h0 + 3)?);
                let Some(c) = c.filter(|_| rr > 0.0 && okv(rr) && n >= 4) else { return err("円の中心・半径が読めない") };
                let q = pm(c, xf);
                self.push(&[CIRCLE, q.x, q.y, rr * sx]); self.count(C::Circle); Ok(true)
            }
            0x8b => {
                let (c, rr, a0, sw) = (self.pt(h0 + 2)?, self.x(h0 + 3)?, self.x(h0 + 4)?, self.y(h0 + 4)?);
                if c.is_some() && rr == 0.0 { self.count(C::Zero); return Ok(true); }
                let Some(c) = c.filter(|_| rr > 0.0 && okv(rr) && n >= 5 && okv(a0) && okv(sw)) else { return err("円弧の中心・半径・角度が読めない") };
                if sw.abs() >= 360.0 - 1e-9 { let q = pm(c, xf); self.push(&[CIRCLE, q.x, q.y, rr * sx]); self.count(C::Arc); return Ok(true); }
                let mut s = (if sw >= 0.0 { a0 } else { a0 + sw }) + rot_deg;
                let mut e2 = s + sw.abs();
                if let Some(f) = xf {
                    let q = f.map(c);
                    let (ux, uy) = (f.map(P { x: c.x + 1.0, y: c.y }), f.map(P { x: c.x, y: c.y + 1.0 }));
                    if (ux.x - q.x) * (uy.y - q.y) - (ux.y - q.y) * (uy.x - q.x) < 0.0 {
                        let at = |deg: f64| { let p = f.map(P { x: c.x + rr * cos(deg * PI / 180.0), y: c.y + rr * sin(deg * PI / 180.0) }); atan2(p.y - q.y, p.x - q.x) * 180.0 / PI };
                        let a = if sw >= 0.0 { a0 } else { a0 + sw };
                        let b = a + sw.abs();
                        s = at(b); e2 = at(a);
                        if e2 <= s { e2 += 360.0; }
                    }
                }
                let q = pm(c, xf);
                self.push(&[ARC, q.x, q.y, rr * sx, s, e2]); self.count(C::Arc); Ok(true)
            }
            0x8c | 0x8d => {
                let (c, a, th, rot) = (self.pt(h0 + 2)?, self.x(h0 + 3)?, self.x(h0 + 4)?, self.y(h0 + 4)?);
                let (s0, sw) = if t == 0x8d { (self.x(h0 + 5)?, self.y(h0 + 5)?) } else { (0.0, 0.0) };
                if t == 0x8c {
                    if c.is_some() && a == 0.0 { self.count(C::Zero); return Ok(true); }
                    if n < 5 || c.is_none() || !(a > 0.0 && okv(a)) || !(th > 0.0 && th <= 90.0) || !okv(rot) { return err("楕円の中心・軸が読めない"); }
                } else if n < 8 || c.is_none() || !(a > 0.0 && okv(a)) || !(th > 0.0 && th <= 90.0) || !okv(rot) || !okv(s0) || !okv(sw) { return err("楕円弧の中心・軸・角度が読めない"); }
                if self.y(h0 + 3)? != 0.0 { return Ok(false); }
                let c = c.unwrap();
                let rad = rot * PI / 180.0;
                let q = pm(c, xf);
                let m = pm(P { x: c.x + a * cos(rad), y: c.y + a * sin(rad) }, xf);
                let ratio = sin(th * PI / 180.0);
                if t == 0x8c { self.push(&[ELLIPSE, q.x, q.y, m.x - q.x, m.y - q.y, ratio, 0.0, PI * 2.0]); self.count(C::Ellipse); return Ok(true); }
                let mut sp = (if sw >= 0.0 { s0 } else { s0 + sw }) * PI / 180.0;
                let mut ep = sp + sw.abs().min(360.0) * PI / 180.0;
                if let Some(f) = xf {
                    let (o, ux, uy) = (f.map(P { x: 0.0, y: 0.0 }), f.map(P { x: 1.0, y: 0.0 }), f.map(P { x: 0.0, y: 1.0 }));
                    if (ux.x - o.x) * (uy.y - o.y) - (ux.y - o.y) * (uy.x - o.x) < 0.0 { let t0 = sp; sp = -ep; ep = -t0; }
                }
                self.push(&[ELLIPSE, q.x, q.y, m.x - q.x, m.y - q.y, ratio, sp, ep]); self.count(C::EllArc); Ok(true)
            }
            0x89 => {
                if n < 6 || self.u(h0 + 2, 4)? != 4 { return err("傾いた長方形の四隅が読めない"); }
                let mut vs = Vec::new();
                for k in 2..6 { vs.push(self.pt(h0 + k)?); }
                if vs.iter().any(|p| p.is_none()) { return err("傾いた長方形の四隅が読めない"); }
                let vs: Vec<P> = vs.into_iter().map(|p| pm(p.unwrap(), xf)).collect();
                self.pline(true, &vs, -1); self.count(C::Rect); Ok(true)
            }
            0x96 | 0x97 => {
                let idx = self.u(h0 + 2, 8)?;
                let mut c = Vec::new();
                for k in 2..6 { c.push(self.pt(h0 + k)?); }
                if n < 6 || self.u(h0 + 2, 4)? != 4 || c.iter().any(|p| p.is_none()) { return err("画像の枠が読めない"); }
                let c: Vec<P> = c.into_iter().map(|p| p.unwrap()).collect();
                let (bl, br, tr, tl) = (pm(c[0], xf), pm(c[1], xf), pm(c[2], xf), pm(c[3], xf));
                self.budget -= 1;
                let pushed = (self.budget >= 0) as u32 as f64;
                self.out.extend_from_slice(&[RASTER, pushed, t as f64, idx as f64, bl.x, bl.y, tl.x, tl.y, tr.x, tr.y, br.x, br.y]);
                self.count(C::Image); Ok(true)
            }
            0x9b => Ok(true),
            0x8e => self.emit_text(h0, n, xf, sx, rot_deg),
            0xa5 => self.emit_leader(h0, n, xf, sx, rot_deg),
            0x93 => self.emit_label(h0, n, xf, sx, rot_deg),
            0x85 => {
                let (c, s) = (self.pt(h0 + 2)?, self.x(h0 + 3)?);
                let Some(c) = c.filter(|_| n >= 4) else { return err("点の印の位置が読めない") };
                let h = (if s > 0.0 && s < 100.0 { s } else { 1.0 }) * sx / 2.0;
                let q = pm(c, xf);
                self.line(P { x: q.x - h, y: q.y }, P { x: q.x + h, y: q.y });
                self.line(P { x: q.x, y: q.y - h }, P { x: q.x, y: q.y + h });
                self.count(C::Mark); Ok(true)
            }
            // 矢印の線 (6 行か 9 行): 0・1 行目が矢じりを含む外形、4・5 行目が線の 2 点、矢じりは 4 行目の点の側。9 行の形は 7 行目に矢じりの長さと角度、
            // 6 行の形は開き 30 度で大きさは外形に合わせる
            0xa4 => {
                if n != 6 && n != 9 { return Ok(false); }
                let (Some(tip), Some(end)) = (self.pt(h0 + 4)?, self.pt(h0 + 5)?) else { return err("矢印の線が読めない") };
                let l = hypot(end.x - tip.x, end.y - tip.y);
                if !(l > 0.0) { self.count(C::Zero); return Ok(true); }
                let (size, ang) = if n == 9 { (self.x(h0 + 7)?, self.y(h0 + 7)?) } else { (0.0, 30.0) };
                if n == 9 && (!(size > 0.0) || !okv(size) || !okv(ang)) { return err("矢印の線が読めない"); }
                let (ux, uy, half) = ((end.x - tip.x) / l, (end.y - tip.y) / l, (ang / 2.0) * PI / 180.0);
                let size = if n == 9 { size } else { arrow_size(tip, end, self.pt(h0)?, self.pt(h0 + 1)?, half) };
                self.line(pm(tip, xf), pm(end, xf));
                let vs: Vec<P> = arrow_head(tip, ux, uy, size, half).iter().map(|&p| pm(p, xf)).collect();
                self.pline(false, &vs, -1);
                self.count(C::Arrow); Ok(true)
            }
            0x95 => {
                let (tip, dir, len, ang) = (self.pt(h0 + 2)?, self.pt(h0 + 3)?, self.x(h0 + 4)?, self.y(h0 + 4)?);
                let (Some(tip), Some(dir)) = (tip, dir) else { return err("矢印が読めない") };
                if n < 5 || !(len > 0.0) || !okv(ang) { return err("矢印が読めない"); }
                let dl = { let v = hypot(dir.x, dir.y); if v == 0.0 || v.is_nan() { 1.0 } else { v } };
                let (ux, uy, half) = (dir.x / dl, dir.y / dl, (ang / 2.0) * PI / 180.0);
                let vs: Vec<P> = arrow_head(tip, ux, uy, len, half).iter().map(|&p| pm(p, xf)).collect();
                self.pline(false, &vs, -1);
                self.count(C::Arrow); Ok(true)
            }
            // 点を全部通る開いたなめらかな曲線
            0x86 => {
                let c = self.u(h0 + 2, 4)? as usize;
                let mut vs: Vec<P> = Vec::new();
                let mut k = 2;
                while k < n && k < 2 + c { if let Some(p) = self.pt(h0 + k)? && vs.last().is_none_or(|q| q.x != p.x || q.y != p.y) { vs.push(p); } k += 1; }
                if vs.len() < 2 { return err("曲線の点が足りない"); }
                let out: Vec<P> = open_spline(&vs).into_iter().map(|p| pm(p, xf)).collect();
                self.pline(false, &out, -1); self.count(C::Curve); Ok(true)
            }
            // 閉じたなめらかな曲線 (並びは 0x86 と同じ。線だけで塗らない)
            0x87 => {
                let c = self.u(h0 + 2, 4)? as usize;
                let mut vs: Vec<P> = Vec::new();
                let mut k = 2;
                while k < n && k < 2 + c { if let Some(p) = self.pt(h0 + k)? && vs.last().is_none_or(|q| q.x != p.x || q.y != p.y) { vs.push(p); } k += 1; }
                if vs.len() > 1 && vs[0].x == vs[vs.len() - 1].x && vs[0].y == vs[vs.len() - 1].y { vs.pop(); }
                if vs.len() == 1 { self.count(C::Zero); return Ok(true); }   // 点がすべて同じ位置なら大きさが無いので、知らせずに飛ばす
                if vs.len() < 3 { return err("閉じた曲線の点が足りない"); }
                let out: Vec<P> = closed_spline(&vs).into_iter().map(|p| pm(p, xf)).collect();
                self.pline(true, &out, -1); self.count(C::Curve); Ok(true)
            }
            0x98 => {
                let c = self.u(h0 + 2, 4)? as u64;
                if self.group(h0) == 0 || c < 1 || 2 + 2 * c != n as u64 { return Ok(false); }
                for k in 0..c as usize {
                    let (a, b) = (self.pt(h0 + 2 + 2 * k)?, self.pt(h0 + 3 + 2 * k)?);
                    if let (Some(a), Some(b)) = (a, b) { self.line(pm(a, xf), pm(b, xf)); }
                }
                self.count(C::HatchLine); Ok(true)
            }
            0x94 => {
                if n < 3 { return Ok(false); }
                let (kind, a) = (self.u(h0 + 2, 8)?, self.u(h0 + 2, 4)? as u64);
                let ms: Vec<Rec> = self.st.members.get(&a).map_or(Vec::new(), |v| v.iter().map(|&i| self.st.recs[i]).collect());
                let Some(b) = ms.iter().find(|m| m.t == 0x91 && !m.hidden && m.n >= 5).copied() else { return Ok(false) };
                if kind != 11 && ms.iter().any(|m| m.t == 0x98) { return Ok(false); }
                let cnt = self.u(b.r + 2, 4)? as usize;
                let mut vs = Vec::new();
                let mut k = 2;
                while k < b.n && (cnt < 3 || k < 2 + cnt) { if let Some(p) = self.pt(b.r + k)? { vs.push(pm(p, xf)); } k += 1; }
                if vs.len() < 3 { return err("ハッチングの境界が読めない"); }
                if kind == 11 {
                    let mut area = 0.0;
                    for k in 0..vs.len() { let (p, q) = (vs[k], vs[(k + 1) % vs.len()]); area += p.x * q.y - q.x * p.y; }
                    let opaque = area.abs() / 2.0 < 100.0 * sx * sx;
                    self.budget -= 1;
                    if self.budget >= 0 {
                        self.out.extend_from_slice(&[HATCH, 1.0, vs.len() as f64]);
                        for p in &vs { self.out.extend_from_slice(&[p.x, p.y]); }
                        self.out.extend_from_slice(&[opaque as u32 as f64, self.fill_level(h0, ly)]);   // 【変更 0.13051】2 つ目 = 透けの段
                    }
                    self.count(C::Fill); return Ok(true);
                }
                let scl = self.x(h0 + 2)?;
                self.budget -= 1;
                if self.budget >= 0 {
                    self.out.extend_from_slice(&[HATCH, 0.0, vs.len() as f64]);
                    for p in &vs { self.out.extend_from_slice(&[p.x, p.y]); }
                    self.out.extend_from_slice(&[45.0 + rot_deg, 2.0 * sx * (if scl > 0.05 && scl < 20.0 { scl.sqrt() } else { 1.0 })]);
                }
                self.count(C::Hatch); Ok(true)
            }
            _ => Ok(false),
        }
    }
    /// 字の枠の四隅 (5 左上・6 右上・7 右下・8 左下) と、字の幅・高さ (u32 5 の行)、本文 (u32 = 本文の行数)
    fn emit_text(&mut self, h0: usize, n: usize, xf: Option<&Xf>, sx: f64, rot_deg: f64) -> R<bool> {
        if n < 12 { return err("文字の記録が短い"); }
        let (tl, tr, bl) = (self.pt(h0 + 5)?, self.pt(h0 + 6)?, self.pt(h0 + 8)?);
        let mut ch = 0.0;
        for k in 9..n { let q = h0 + k; if self.u(q, 0)? == 0 && self.u(q, 4)? == 5 { ch = self.y(q)?; break; } }
        let found = ch > 0.0 && ch < 1000.0;
        if !found { ch = self.y(h0 + 11)?; }
        let (mut body, mut body_rows) = (None, 0u32);
        let b0 = self.b(h0, 0).unwrap() as u32;
        for k in 11..n {
            let q = h0 + k;
            let m = self.u(q, 4)?;
            if self.u(q, 0)? == b0 && m >= 1 && m as usize <= n - k && self.b(q, 8) != Some(0) { body = Some(q); body_rows = m; break; }
        }
        // 【追加 0.13571】版 7 の形は書体名の行 (14 行目) の頭も本文と同じ。値では見分けられないので、空の行をはさんだ次 (16 行目) を本文にする
        if body == Some(h0 + 14) && body_rows == 1 && 16 < n && self.b(h0 + 15, 8) == Some(0) && self.u(h0 + 16, 0)? == b0 {
            let m = self.u(h0 + 16, 4)?;
            if m >= 1 && m as usize <= n - 16 { body = Some(h0 + 16); body_rows = m; }
        }
        if body.is_none() {
            let mut font = false;
            for k in 11..n {
                let q = h0 + k;
                let m = self.u(q, 4)?;
                if self.u(q, 0)? != 0 || m < 1 || m as usize > n - k || self.b(q, 8) == Some(0) { continue; }
                if !font { font = true; continue; }
                body = Some(q); body_rows = m; break;
            }
        }
        let Some(body) = body else { return err("文字の本文が見つからない") };
        let text = crlf(&self.str(body, 8, body_rows as f64));
        let text = text.trim_end_matches(js_ws).to_string();
        if text.is_empty() { return Ok(true); }
        // 版 7 は高さの行が無い。枠の高さ = 行の高さ × 行数 + 行の間 (高さの 1/8) × (行数 − 1)
        if self.st.v7 && !found && let (Some(tl), Some(bl)) = (tl, bl) {
            let l = text.split('\n').count() as f64;
            ch = hypot(tl.x - bl.x, tl.y - bl.y) / (l + (l - 1.0) / 8.0);
        }
        if let (Some(tl), Some(tr), Some(bl)) = (tl, tr, bl) { self.place_text(&text, tl, tr, bl, ch, xf, sx, rot_deg); } else {
            let (at, ang) = (self.pt(h0 + 2)?, self.x(h0 + 4)?);
            let Some(at) = at.filter(|_| ch > 0.0) else { return err("文字の位置が読めない") };
            let rot = (if okv(ang) { ang } else { 0.0 }) + rot_deg;
            let rad = rot * PI / 180.0;
            for (k, ln) in text.split('\n').enumerate() {
                if js_trim(ln).is_empty() { continue; }
                let d = ch * 1.5 * k as f64;
                let p = pm(P { x: at.x + sin(rad) * d, y: at.y - cos(rad) * d }, xf);
                self.text(p, ch * sx, ln.to_string(), rot, 0.0, 0.0, 0.0, 0.0, f64::NAN);
            }
        }
        self.count(C::Text); Ok(true)
    }
    #[allow(clippy::too_many_arguments)]
    fn place_text(&mut self, text: &str, tl: P, tr: P, bl: P, ch: f64, xf: Option<&Xf>, sx: f64, rot_deg: f64) {   // 複数行の文字を、枠の三隅 tl・tr・bl に合わせて行ごとに置く
        let lines: Vec<&str> = text.split('\n').collect();
        let (wx, wy) = (tr.x - tl.x, tr.y - tl.y);
        let w = hypot(wx, wy);
        let (hx, hy) = (tl.x - bl.x, tl.y - bl.y);
        let hb = hypot(hx, hy);
        let (ux, uy) = if w > 0.0 { (wx / w, wy / w) } else { (1.0, 0.0) };
        let (vx, vy) = if hb > 0.0 { (hx / hb, hy / hb) } else { (-uy, ux) };
        let pitch = hb / lines.len() as f64;
        let h = if ch > 0.0 && ch <= pitch * 1.5 { ch } else { pitch * 0.8 };
        if !(h > 0.0) { return; }
        let rot = atan2(uy, ux) * 180.0 / PI + rot_deg;
        for (k, ln) in lines.iter().enumerate() {
            if js_trim(ln).is_empty() { continue; }
            let d = pitch * (k as f64 + 1.0) - (pitch - h) / 2.0;
            let p = pm(P { x: tl.x - vx * d, y: tl.y - vy * d }, xf);
            let fit = if lines.len() == 1 && w > 0.0 { w * sx } else { f64::NAN };
            self.text(p, h * sx, ln.to_string(), rot, 0.0, 0.0, 0.0, 0.0, fit);
        }
    }
    /// 引出線付きの文字 (0xa5)
    fn emit_leader(&mut self, h0: usize, n: usize, xf: Option<&Xf>, sx: f64, rot_deg: f64) -> R<bool> {
        if n < 7 { return err("引出線の記録が短い"); }
        let np = self.u(h0 + 5, 4)? as u64;
        let mut vs = Vec::new();
        let mut k = 0u64;
        while k < np && 5 + k < n as u64 { if let Some(p) = self.pt(h0 + 5 + k as usize)? { vs.push(p); } k += 1; }
        if vs.len() >= 2 { let v: Vec<P> = vs.iter().map(|&p| pm(p, xf)).collect(); self.pline(false, &v, -1); }
        let at = self.pt(h0 + 3)?;
        let rows_n = if 5 + np < n as u64 { self.u(h0 + 5 + np as usize, 4)? as u64 } else { 0 };
        if let Some(at) = at
            && rows_n >= 1 && 5 + np + rows_n <= n as u64 {
                let t_row = h0 + 5 + np as usize;
                let text = js_trim(&crlf(&self.str(t_row, 8, rows_n as f64))).to_string();
                let mut h = if 13 < n { self.y(h0 + 13)? } else { 0.0 };
                if !(h > 0.1 && h < 100.0) { h = 3.0; }
                // 【追加 0.12891】本文を持たない記録は、本文の代わりの行 (u32 4、u32 6、?? 00 04 00) が来る。本文に使えない字 (32 未満) のある記録も描かない
                let none = rows_n == 4 && self.u(t_row, 8)? == 6 && (self.u(t_row, 12)? as u64 & 0xffff_ff00) == 0x0004_0000;
                let bad = text.chars().any(|c| (c as u32) < 32 && c != '\n' && c != '\t');
                if !text.is_empty() && !none && !bad {
                    let right = vs.len() >= 2 && vs[vs.len() - 1].x < vs[vs.len() - 2].x;
                    let first = text.split('\n').next().unwrap().to_string();
                    let align = if !right { 0.0 } else if xf.is_none() { 1.0 } else { 2.0 };
                    self.text(pm(at, xf), h * sx, first, rot_deg, if right { 2.0 } else { 0.0 }, 0.0, align, 0.0, f64::NAN);
                }
            }
        self.count(C::Leader); Ok(true)
    }
    /// 丸の付いた符号 (0x93 の点の数 0)
    fn emit_bubble(&mut self, h0: usize, n: usize, xf: Option<&Xf>, sx: f64, rot_deg: f64) -> R<bool> {
        let (c, r, np) = (self.pt(h0 + 5)?, self.x(h0 + 6)?, self.u(h0 + 7, 4)? as u64);
        let Some(c) = c else { return Ok(false) };
        if !(r > 0.0 && r < 1000.0) || self.y(h0 + 6)? != 0.0 || np < 1 || 7 + np >= n as u64 { return Ok(false); }
        let t_row = h0 + 7 + np as usize;
        let rows_n = self.u(t_row, 4)? as u64;
        if rows_n < 1 || 7 + np + rows_n > n as u64 { return Ok(false); }
        let q = pm(c, xf);
        self.push(&[CIRCLE, q.x, q.y, r * sx]);
        let mut vs = Vec::new();
        for k in 0..np as usize { if let Some(p) = self.pt(h0 + 7 + k)? { vs.push(p); } }
        if vs.len() >= 2 { let v: Vec<P> = vs.iter().map(|&p| pm(p, xf)).collect(); self.pline(false, &v, -1); }
        let text = js_trim(&crlf(&self.str(t_row, 8, rows_n as f64))).split('\n').next().unwrap().to_string();
        if !text.is_empty() {
            let (align, pos) = if xf.is_none() { (1.0, 1.0) } else { (2.0, 0.0) };
            self.text(q, r * sx, text, rot_deg, 1.0, 2.0, align, pos, f64::NAN);
        }
        self.count(C::Bubble); Ok(true)
    }
    /// 引出線付きの名前 (0x93)
    fn emit_label(&mut self, h0: usize, n: usize, xf: Option<&Xf>, sx: f64, rot_deg: f64) -> R<bool> {
        if n < 7 { return err("引出線の記録が短い"); }
        let np = self.u(h0 + 5, 4)? as u64;
        if np == 0 && n >= 10 && self.emit_bubble(h0, n, xf, sx, rot_deg)? { return Ok(true); }
        if np < 1 || 5 + np > n as u64 { return err("引出線の点の数が読めない"); }
        let mut vs = Vec::new();
        for k in 0..np as usize { if let Some(p) = self.pt(h0 + 5 + k)? { vs.push(p); } }
        if vs.len() >= 2 {
            let v: Vec<P> = vs.iter().map(|&p| pm(p, xf)).collect();
            self.pline(false, &v, -1);
            let (mut len, mut ang, tip, nx) = (self.x(h0 + 4)?, self.y(h0 + 4)?, vs[0], vs[1]);
            if self.st.v7 && len == 0.0 && ang == 0.0 { (len, ang) = (3.0, 20.0); }   // 版 7 は矢の大きさを持たないので、決まった細い矢を描く
            let dl = hypot(nx.x - tip.x, nx.y - tip.y);
            if len > 0.0 && len < 100.0 && ang > 0.0 && ang < 90.0 && dl > 0.0 {
                let (ux, uy, half) = ((nx.x - tip.x) / dl, (nx.y - tip.y) / dl, (ang / 2.0) * PI / 180.0);
                let a: Vec<P> = arrow_head(tip, ux, uy, len, half).iter().map(|&p| pm(p, xf)).collect();
                self.pline(false, &a, if xf.is_none() { 1 } else { -1 });   // 矢の先は引出線の 1 点目と同じ物 (写しが無いとき)
            }
        }
        if 5 + np >= n as u64 { self.count(C::Leader); return Ok(true); }
        let (at, t_row) = (self.pt(h0 + 3)?, h0 + 5 + np as usize);
        let rows_n = self.u(t_row, 4)? as u64;
        let mut h = 0.0;
        for q in t_row + 1..h0 + n { if self.u(q, 0)? == 0 && self.u(q, 4)? == 5 { h = self.y(q)?; break; } }
        // 版 7 は高さの行が無い。外形の上の端が字の上の端
        if self.st.v7 && !(h > 0.1 && h < 1000.0) && let (Some(at), Some(max)) = (at, self.pt(h0 + 1)?) { h = max.y - at.y; }
        if !(h > 0.1 && h < 1000.0) { h = 3.0; }
        if let Some(at) = at
            && rows_n >= 1 && rows_n < n as u64 {
                let text = js_trim(&crlf(&self.str(t_row, 8, rows_n as f64))).split('\n').next().unwrap().to_string();
                if !text.is_empty() {
                    let left = vs.len() >= 2 && {
                        let end = vs[vs.len() - 1];
                        let mid = P { x: (end.x + vs[vs.len() - 2].x) / 2.0, y: (end.y + vs[vs.len() - 2].y) / 2.0 };
                        hypot(at.x - end.x, at.y - end.y) < hypot(at.x - mid.x, at.y - mid.y)
                    };
                    if left { self.text(pm(at, xf), h * sx, text, rot_deg, 0.0, 0.0, 0.0, 0.0, f64::NAN); }
                    else { self.text(pm(at, xf), h * sx, text, rot_deg, 1.0, 0.0, if xf.is_none() { 1.0 } else { 2.0 }, 0.0, f64::NAN); }
                }
            }
        self.count(C::Leader); Ok(true)
    }
    /// 部品の配置 (drawInsert)
    /// 部品の中身を 1 つ進める。図形の上限を越えたか、図形にならない部品を上限の 2 倍まで読んだら真
    fn full(&mut self) -> bool { self.parts += 1; self.budget < 0 || self.parts > self.part_max }
    fn draw_insert(&mut self, h0: usize, n: usize, mv: Option<(f64, f64)>) -> R<()> {
        self.out.push(INSERT);
        if n < 7 { return err("部品の配置の記録が短い"); }
        let (k, at) = (self.u(h0 + 2, 4)?, self.pt(h0 + 2)?);
        let i = k as i64 - 1;
        let di = match &self.st.by_no { Some(b) => if i >= 0 && (i as usize) < b.len() { b[i as usize] } else { -1 }, None => i };
        let st = self.st;
        let d = if di >= 0 && (di as usize) < st.defs.len() { Some(&st.defs[di as usize]) } else { None };
        let (Some(d), Some(at)) = (d, at) else { return Err(E::Msg(format!("部品 {k} が部品の表に無い"))) };
        if d.1.is_empty() { return Err(E::Msg(format!("部品 {k} の中身が見つからない"))); }
        let (a, b, c, e) = (self.x(h0 + 5)?, self.y(h0 + 5)?, self.x(h0 + 6)?, self.y(h0 + 6)?);
        if ![a, b, c, e].iter().all(|&v| okv(v)) { return err("部品の配置の行列が読めない"); }
        let at = mv.map_or(at, |(x, y)| P { x: at.x + x, y: at.y + y });
        let xf = Xf { at, base: P { x: d.0 .0, y: d.0 .1 }, a, b, c, e };
        let sx = { let v = (a * e - b * c).abs().sqrt(); if v == 0.0 || v.is_nan() { 1.0 } else { v } };
        let rot_deg = atan2(c, a) * 180.0 / PI;
        let placed = self.attr_row(h0);
        self.host = self.sec.get(placed).map_or(f64::NAN, |&v| v as f64);
        for &(t, q, nn, via) in &d.1 {
            if self.full() { break; }
            if t == 0x20 && via { if nn >= 3 { let g = self.u(q + 2, 4)? as u64; self.draw_group(g, 1, &mut HashSet::new(), &xf, sx, rot_deg)?; } continue; }
            if let Err(e) = self.emit(t, q, nn, Some(&xf), sx, rot_deg) { self.warn(format!("{q} 行目 (部品の中)"), e); }
        }
        self.host = f64::NAN;
        self.out.push(INSERT_DRAWN);
        Ok(())
    }
    fn draw_group(&mut self, g: u64, depth: u32, seen: &mut HashSet<u64>, xf: &Xf, sx: f64, rot_deg: f64) -> R<()> {   // グループ g の中身を描く (深さ 8 まで、同じ組は 1 度だけ)
        if depth > 8 || !seen.insert(g) { return Ok(()); }
        let st = self.st;
        let Some(ms) = st.members.get(&g) else { return Ok(()) };
        for &i in ms {
            if self.full() { break; }
            let m = st.recs[i];
            if m.hidden { continue; }
            if m.t == 0x20 { if m.n >= 3 { let g2 = self.u(m.r + 2, 4)? as u64; self.draw_group(g2, depth + 1, seen, xf, sx, rot_deg)?; } continue; }
            if let Err(e) = self.emit(m.t, m.r, m.n, Some(xf), sx, rot_deg) { self.warn(format!("{} 行目 (部品の中のまとまり)", m.r), e); }
        }
        Ok(())
    }
}
/// 矢じりの折れ線の 3 点 (羽・先・羽)
fn arrow_head(tip: P, ux: f64, uy: f64, len: f64, half: f64) -> [P; 3] {
    let wing = |sgn: f64| { let (c, s) = (cos(sgn * half), sin(sgn * half)); P { x: tip.x + (ux * c - uy * s) * len, y: tip.y + (ux * s + uy * c) * len } };
    [wing(1.0), tip, wing(-1.0)]
}
/// 矢印の線の矢じりの長さ: 外形 (min・max) が 2 点の範囲より外へ出ていれば、外形に収まる一番大きい長さ (線の半分まで)。
/// 分からなければ 2.8 と線の 1/4 の小さい方
fn arrow_size(tip: P, end: P, min: Option<P>, max: Option<P>, half: f64) -> f64 {
    let l = hypot(end.x - tip.x, end.y - tip.y);
    let (ux, uy, e) = ((end.x - tip.x) / l, (end.y - tip.y) / l, l * 1e-6);
    let other = 2.8f64.min(l / 4.0);
    let (Some(a), Some(b)) = (min, max) else { return other };
    if !(a.x < tip.x.min(end.x) - e || a.y < tip.y.min(end.y) - e || b.x > tip.x.max(end.x) + e || b.y > tip.y.max(end.y) + e) { return other; }
    let mut fit = f64::INFINITY;
    for sgn in [1.0, -1.0] {
        let (c, s) = (cos(sgn * half), sin(sgn * half));
        for (w, at, lo, hi) in [(ux * c - uy * s, tip.x, a.x, b.x), (ux * s + uy * c, tip.y, a.y, b.y)] {
            if w > 1e-9 { fit = fit.min((hi - at) / w); } else if w < -1e-9 { fit = fit.min((lo - at) / w); }
        }
    }
    if fit > e && fit.is_finite() { fit.min(l / 2.0) } else { other }
}
/// .replace(/\r\n?/g, '\n')
fn crlf(s: &str) -> String { s.replace("\r\n", "\n").replace('\r', "\n") }

/// 記録を図形にする (dcz_layout の後)。budget = 図形の数の上限。手順は OUT_F64、字の表は RESULT (JSON の文字の並び)
#[unsafe(no_mangle)]
#[allow(static_mut_refs)]
pub extern "C" fn dcz_emit(budget: f64) -> u32 {
    let (d, _) = body_and_tables();
    let st = unsafe { STATE.as_ref().unwrap() };
    let mut em = Em { d, n: d.len() / ROW, sec: sec(), st, out: Vec::new(), strs: Vec::new(), budget: budget as i64, host: f64::NAN, parts: 0, part_max: (budget as u64).saturating_mul(2), warns: 0 };
    for i in 0..st.recs.len() {
        if em.budget <= 0 { em.warn("図形".into(), E::Msg(format!("図形の数が上限 ({}) を超えたので読むのをやめた", ja_int(budget as u64)))); break; }
        let rec = st.recs[i];
        if rec.part || rec.sub { continue; }
        if rec.hidden { em.out.push(HIDDEN); continue; }
        let g = em.group(rec.r);
        if g != 0 && !st.reached.contains(&g) { continue; }
        // サブシートの中身は移動量だけ動かす
        let mv = st.shift.iter().find(|s| rec.r >= s.0 && rec.r < s.1).map(|s| (s.2, s.3));
        let move_xf = mv.map(|(x, y)| Xf { at: P { x, y }, base: P { x: 0.0, y: 0.0 }, a: 1.0, b: 0.0, c: 0.0, e: 1.0 });
        let r = if rec.t == 0x10 { em.draw_insert(rec.r, rec.n, mv).map(|_| true) } else { em.emit(rec.t, rec.r, rec.n, move_xf.as_ref(), 1.0, 0.0) };
        match r {
            Ok(true) => {}
            Ok(false) => em.out.extend_from_slice(&[IGNORED, rec.t as f64]),
            Err(e) => em.warn(format!("{} 行目 (種類 {:x})", rec.r, rec.t), e),
        }
    }
    let mut j = Json::new();
    j.raw("[");
    for s in &em.strs { j.sep().str(s); }
    j.raw("]");
    set_result(j.s.into_bytes());
    unsafe { OUT_F64 = em.out; }
    0
}
