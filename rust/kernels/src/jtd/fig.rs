// 【追加 0.10651】一太郎の図形 (/Frame の種類 4 の枠) を SVG にする所と、枠に図形を結ぶ所
// (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で。直すときに両方を触らずに済むように」)。
// 0.10650 までの src/office-core/jtd/figure.ts (0.1023。ezpzfile-jtd 0.5.14 (MIT) の figure.rs の figures_with・figure_rec・outline・
// figure_box・texture_png と、frames.rs の read_pictures_with・match_figures を移したもの) をそのまま写した。
// 前の TypeScript は tests/unit/ref/jtd-figure-ts.ts に凍結し、tests/unit/wasm-kernels-10651.test.ts が同じ結果かを比べる。
//   図形は /FigureData/main_data/FDMVector と /FigureData/layout_data n/FDMVector に入る。一番外側のレコード 1 つが図形 1 つ。
//   レコードは u8 印、u8、u16 種類 (LE)、u16 長さ (BE、レコードの頭から)、u16 数 (BE、最上位ビットは「線なし」):
//   - 600b 組: 12 バイト、外形 (i32 × 4 BE: x1 y1 x2 y2)、16 バイト、子の位置 (組の頭から) u16 × 数
//   - 600a 形: u32、u32 塗りの模様 (0 = 単色、5 = 斜めの縞、256 = 上から下へのグラデーション、ほかは点)、u16 線の太さ、2 バイト、
//     外形、塗りの色、線の色 (00 BB GG RR)、輪郭の位置 (形の頭から) u16。輪郭は印 2 バイトの後に u16 種類 (LE)、u16 長さ (BE)
//   - 輪郭: 6004 楕円 (中心 i32 × 2 は +14、半径 u16 × 2 は +22)、6006 多角形・6009 曲線 (点の数 u32 は +12、点は +16 から。
//     曲線は続けて区間ごとに両端からの制御の向き 2 つと、区間ごとの印 1 バイト: 0x30 曲線、0x02 塗るが線を引かない辺)
//   - 6001・6005 線 (6001 は 2 点、6005 は点の数 u32 が +14)、600f テクスチャ (/FDMBitmap の絵を敷き詰める)
//   - 63xx は 60xx と同じ形
//   単位は 1/40 mm。図形の外形 × 2.5 が枠の大きさ (1/100 mm) になるので、それで枠と図形を結ぶ
//
//   jtd_figures: FDMVector (と FDMBitmap) → [{ w, h, svg, alt }] の JSON
//   jtd_frame_figures: 枠・FDMVector の並び・文字枠の目印 → [[枠の番号 (渡した並びの何番目), svg, layout]] の JSON

use crate::base::jsutil::{js_num_push, js_to_fixed};
use crate::{bytes, set_result};
use std::fmt::Write;

const HAIR: i64 = 6;   // 一番細い線 (1/40 mm)

/// 上限 (src/common/limits.ts の JTD_FIGURES・JTD_FIGURE_CMDS・JTD_FIGURE_DEPTH・JTD_FIGURE_SIDE・JTD_FIGURE_SVG_CHARS・JTD_TEXTURE_PIXELS)
#[derive(Clone, Copy)]
pub(crate) struct Lim { pub(crate) figures: usize, cmds: i64, pub(crate) depth: i64, side: i64, pub(crate) chars: usize, pixels: i64 }

pub(crate) struct B<'a>(pub(crate) &'a [u8]);   // 位置を指して読む読み手 (範囲の外の扱いは中の関数が決める)
impl B<'_> {
    fn ok(&self, o: i64, n: i64) -> bool { o >= 0 && o + n <= self.0.len() as i64 }   // 位置 o から n バイト読めるか
    pub(crate) fn be16(&self, o: i64) -> Option<i64> { if self.ok(o, 2) { let p = o as usize; Some(((self.0[p] as i64) << 8) | self.0[p + 1] as i64) } else { None } }   // 位置 o の符号なし 16 ビット (ビッグエンディアン)
    pub(crate) fn le16(&self, o: i64) -> Option<i64> { if self.ok(o, 2) { let p = o as usize; Some(self.0[p] as i64 | ((self.0[p + 1] as i64) << 8)) } else { None } }   // 位置 o の符号なし 16 ビット (リトルエンディアン)
    pub(crate) fn bei(&self, o: i64) -> Option<i64> { if self.ok(o, 4) { let p = o as usize; Some(i32::from_be_bytes([self.0[p], self.0[p + 1], self.0[p + 2], self.0[p + 3]]) as i64) } else { None } }   // 位置 o の符号つき 32 ビット (ビッグエンディアン)
    fn lei(&self, o: i64) -> Option<i64> { if self.ok(o, 4) { let p = o as usize; Some(i32::from_le_bytes([self.0[p], self.0[p + 1], self.0[p + 2], self.0[p + 3]]) as i64) } else { None } }   // 位置 o の符号つき 32 ビット (リトルエンディアン)
    pub(crate) fn at(&self, o: i64) -> i64 { if o >= 0 && (o as usize) < self.0.len() { self.0[o as usize] as i64 } else { 0 } }   // 位置 o の 1 バイト (範囲の外は 0)
    /// 00 BB GG RR の色。読めなければ黒
    pub(crate) fn bgr(&self, o: i64) -> String {
        if o + 4 <= self.0.len() as i64 { let p = o as usize; format!("#{:02x}{:02x}{:02x}", self.0[p + 3], self.0[p + 2], self.0[p + 1]) } else { "#000000".to_string() }
    }
    fn len(&self) -> i64 { self.0.len() as i64 }   // バイト列の長さ
}
fn clamp(v: i64, lo: i64, hi: i64) -> i64 { hi.min(lo.max(v)) }   // v を lo〜hi に収める

/// hana: 【追加 0.11981】花子の図面 (.jhd) として描く (線種・円弧・傾いた楕円・点も描く。一太郎の図形の結果は変えない)
pub(crate) struct Out<'a> { pub(crate) s: String, pub(crate) cmds: i64, pub(crate) ids: i64, bm: &'a [u8], pub(crate) lim: Lim, hana: bool, pub(crate) scale: f64 }   // scale: 花子の部品の中にいるときの倍率 (線の太さと模様は、この倍率で変えない)
impl<'a> Out<'a> {
    pub(crate) fn hanako(bm: &'a [u8], lim: Lim) -> Out<'a> { Out { s: String::new(), cmds: 0, ids: 0, bm, lim, hana: true, scale: 1.0 } }   // 花子の図面 1 枚ぶんの出力
    pub(crate) fn full(&self) -> bool { self.cmds > self.lim.cmds || self.s.len() > self.lim.chars } }   // 命令の数か文字の数が上限を超えたか

/// テクスチャの絵 (24 ビット、RGB の順) を BMP にする。figure.rs は PNG にするが、Qolédé には PNG を書く部品が無いので BMP で埋め込む
fn texture_bmp(p: &[u8], pixels: i64) -> Option<(i64, i64, Vec<u8>)> {
    let b = B(p);
    let (w, h, st, bpp, at) = (b.be16(16), b.be16(18), b.be16(20), b.be16(22), b.bei(28));
    let (w, h) = (w.unwrap_or(0), h.unwrap_or(0));
    if w == 0 || h == 0 { return None; }
    let (st, at) = (st?, at?);
    if at < 0 || w > 4096 || h > 4096 || w * h > pixels || bpp != Some(24) || st < w * 3 { return None; }
    if at + st * h > p.len() as i64 { return None; }
    let row = (w * 3 + 3) & !3;
    let size = 54 + row * h;
    let mut out = vec![0u8; size as usize];
    out[0] = 0x42; out[1] = 0x4d;
    out[2..6].copy_from_slice(&(size as u32).to_le_bytes());
    out[10..14].copy_from_slice(&54u32.to_le_bytes());
    out[14..18].copy_from_slice(&40u32.to_le_bytes());
    out[18..22].copy_from_slice(&(w as i32).to_le_bytes());
    out[22..26].copy_from_slice(&(h as i32).to_le_bytes());
    out[26..28].copy_from_slice(&1u16.to_le_bytes());
    out[28..30].copy_from_slice(&24u16.to_le_bytes());
    out[34..38].copy_from_slice(&((row * h) as u32).to_le_bytes());
    for r in 0..h {
        let d = (54 + (h - 1 - r) * row) as usize;
        for x in 0..w {
            let q = (at + r * st + x * 3) as usize;
            let o = d + x as usize * 3;
            out[o] = p[q + 2]; out[o + 1] = p[q + 1]; out[o + 2] = p[q];
        }
    }
    Some((w, h, out))
}

/// 【追加 0.11981】花子の楕円・円弧。q は輪郭の種類の語。半径の後に [始まりの角][終わりの角][楕円の傾き] (u16 BE、1/64 度。画面で時計回り)
fn hana_arc(b: &B, q: i64, cx: i64, cy: i64, rx: i64, ry: i64, hana: bool) -> String {
    let deg = |o: i64| b.be16(q + o).unwrap_or(0) as f64 / 64.0;
    let (s, mut e, rot) = (deg(26), deg(28), deg(30));
    if e <= s { e += 360.0; }
    let (rs, rc) = rot.to_radians().sin_cos();
    let pt = |a: f64| {   // 角 a の点 (傾きを入れる)
        let a = if hana { a } else { true_angle(a, rx as f64, ry as f64) };
        let (y, x) = a.to_radians().sin_cos();
        let (x, y) = (x * rx as f64, y * ry as f64);
        (js_to_fixed(cx as f64 + x * rc - y * rs, 1), js_to_fixed(cy as f64 + x * rs + y * rc, 1))
    };
    let full = e - s >= 359.99;
    let (p0, p1, p2) = (pt(s), pt((s + e) / 2.0), pt(e));
    let mut d = format!("M{} {}A{rx} {ry} {rot} 0 1 {} {}A{rx} {ry} {rot} 0 1 {} {}", p0.0, p0.1, p1.0, p1.1, if full { &p0.0 } else { &p2.0 }, if full { &p0.1 } else { &p2.1 });
    if full { d.push('Z'); }
    d
}
/// 【追加 0.12581】一太郎の図形の弧の角 (度) は、中心から見た実際の向き。楕円の上の点を出す角 (x = rx·cos t、y = ry·sin t の t) に直す (半径が等しければ同じ)。
/// 半径の違う弧 1 つで、索引の外形との差が 2.35 → 0.11 mm になった。花子の弧が同じかは確かめていない (花子は前のまま)
fn true_angle(a: f64, rx: f64, ry: f64) -> f64 {
    if rx == ry || rx <= 0.0 || ry <= 0.0 { return a; }
    let turns = (a / 360.0).floor();
    let r = (a - turns * 360.0).to_radians();
    let t = (rx * r.sin()).atan2(ry * r.cos()).to_degrees();
    turns * 360.0 + if t < 0.0 { t + 360.0 } else { t }
}
/// 【追加 0.12581】一太郎の図形の楕円 (6004) が弧か傾いた楕円なら (始まり, 終わり, 傾き) (度。右の端から時計回り)。丸ごとの楕円・欄の無い短い記録は None。
/// 花子と同じ並び (半径の後に u16 × 3、1/64 度)。PDF のある 7 文書の弧で、線の 77〜100% が乗った (丸ごとの円では 39〜78%)
fn arc_of(b: &B, q: i64, l: i64) -> Option<(f64, f64, f64)> {
    if l < 34 { return None; }   // 欄は記録の頭から +28〜+33
    let deg = |o: i64| b.be16(q + o).map(|v| v as f64 / 64.0);
    let (s, mut e, rot) = (deg(26)?, deg(28)?, deg(30)?);
    if e <= s { e += 360.0; }
    if e - s >= 359.99 && rot == 0.0 { None } else { Some((s, e, rot)) }
}
/// 【追加 0.11981】花子の線種。f は印の語、end は記録の終わり、lw は線の太さ。None は線を引かない。Some は stroke-dasharray の属性 (実線は空)
/// 印の 0x0F00: 0 実線・1 破線・2 点線・3 一点鎖線・4 二点鎖線。0x8000: 記録の終わりの 6 バイトが [ビットの数][ビットの並び (上から)][0] (並びが 0 なら線なし)
fn hana_dash(b: &B, f: i64, end: i64, lw: i64, extra: bool) -> Option<String> {
    let seq: Vec<i64> = if f & 0x8000 != 0 {
        if !extra { return None; }
        let (n, m) = (b.be16(end - 6)?, b.be16(end - 4)?);
        if m == 0 || n == 0 { return None; }
        let n = n.min(16);
        let mut v: Vec<(bool, i64)> = Vec::new();
        for i in 0..n { let on = m >> (15 - i) & 1 != 0; match v.last_mut() { Some(l) if l.0 == on => l.1 += 12, _ => v.push((on, 12)) } }
        if v.len() < 2 { return Some(String::new()); }
        if !v[0].0 { v.rotate_left(1); }
        if !v.len().is_multiple_of(2) { v.push((false, 0)); }   // 並びの終わりと始めがどちらも線なら、つながって見えるようにする
        v.iter().map(|x| x.1).collect()
    } else {
        return Some(hana_kind(f >> 8 & 15, lw));
    };
    let k = 1.0f64.max(lw as f64 / 16.0);
    Some(format!(" stroke-dasharray=\"{}\"", seq.iter().map(|&x| js_to_fixed(x as f64 * k, 0)).collect::<Vec<_>>().join(" ")))
}

/// 花子の線種の番号の stroke-dasharray の属性。1〜4 は一太郎の図形と同じ升目の並び (1 升は 1.016 mm と線の太さの大きい方)。
/// 5 (短めの一点鎖線)・6 (短めの二点鎖線)・8 (2 と同じ破線) は花子ビューアの画面の点の長さを測った並び (0.13581。0.13571 までは近く見える値)。0・7・9 ほかは実線
pub(crate) fn hana_kind(kind: i64, lw: i64) -> String {
    let seq: &[i64] = match kind { 5 => &[9, 1, 1, 1], 6 => &[7, 1, 1, 1, 1, 1], 8 => &[2, 2], _ => return dash_of(kind, lw) };
    dash_attr(seq, lw)
}
/// 升の数の並びを stroke-dasharray の属性にする
fn dash_attr(seq: &[i64], lw: i64) -> String {
    let k = 40.6f64.max(lw as f64);
    format!(" stroke-dasharray=\"{}\"", seq.iter().map(|&x| js_to_fixed(x as f64 * k, 1)).collect::<Vec<_>>().join(" "))
}
/// 【追加 0.12581】一太郎の図形の線種 (0 実線、1 破線 (線 1 升・間 1 升)、2 破線 (2・2)、3 一点鎖線 (17・1・1・1)、4 二点鎖線 (15・1・1・1・1・1)。花子の印と同じ番号) の stroke-dasharray の属性。
/// PDF の線は 1.016 mm の升を並べた形 (線種 1 が約 850 辺、2 が 57、3 が 78、4 が 8)。1 升は 40.6 と線の太さ lw の大きい方 (太さ 0.8 mm までは長さが変わらず、2 mm では 1 升 2 mm)
pub(crate) fn dash_of(kind: i64, lw: i64) -> String {
    let seq: &[i64] = match kind { 1 => &[1, 1], 2 => &[2, 2], 3 => &[17, 1, 1, 1], 4 => &[15, 1, 1, 1, 1, 1], _ => return String::new() };
    dash_attr(seq, lw)
}

/// 【追加 0.12671】線なしの印 (+6 の 0x80) が立つ線で、記録の終わりの 6 バイトが [0010][線の並び 16 升][0000] のもの (並びの 1 が線)。一太郎の PDF では破線で出る。
/// 線の本体より後ろに 6 バイトが余る記録だけを見る (文字枠の外形の黒い四角は、並びが無いので引かないまま)
fn tail_dash(b: &B, o: i64, t: i64, end: i64) -> Option<String> {
    let body = match t {
        0x6001 => o + 32,
        0x6005 => o + 18 + 8 * b.bei(o + 14)?.max(0),
        0x6006 => o + 18 + 8 * b.bei(o + 14)?.max(0),
        _ => return None,
    };
    if end - 6 < body || b.be16(end - 6)? != 16 || b.be16(end - 2)? != 0 { return None; }
    let m = b.be16(end - 4)?;
    if m == 0 { return None; }
    let mut v: Vec<(bool, i64)> = Vec::new();
    for i in 0..16 { let on = m >> (15 - i) & 1 != 0; match v.last_mut() { Some(l) if l.0 == on => l.1 += 1, _ => v.push((on, 1)) } }
    if v.len() < 2 { return Some(String::new()); }
    if !v[0].0 { v.rotate_left(1); }
    if !v.len().is_multiple_of(2) { v.push((false, 0)); }
    let k = 40.6f64.max(b.be16(o + 8).unwrap_or(8) as f64);
    Some(format!(" stroke-dasharray=\"{}\"", v.iter().map(|x| js_to_fixed(x.1 as f64 * k, 1)).collect::<Vec<_>>().join(" ")))
}

/// 【追加 0.12671】色の変わる塗り (模様 256) の向き。形の「輪郭の位置」の並びに、輪郭でなく指定の塊 [u16 種類][u16 長さ] があるものを読む (PDF と照合した)。
/// - 種類 2 (長さ 40): 長方形。左上の角が塗りの色で、角からの横と縦の距離の和が 幅 × 0.877 の所で地の色 (45 度の直線の変化)
/// - 種類 1 (長さ 32): 矢印。輪郭の 1 つ目の点が外形の辺の中ほどにあれば、そこ (先端) が塗りの色で、向かいの辺が地の色。向かいの辺の中ほどにも点があれば
///   両矢印で、中央が塗りの色、両端が地の色の 77%。当てはまらない形は None (上から下のまま)。頂点が上の三角は下の 0.12731
fn gradient(b: &B, o: i64, end: i64, offs: &[i64], id: i64, c1: &str, c2: &str) -> Option<String> {
    let (x1, y1, x2, y2) = (b.bei(o + 20)?, b.bei(o + 24)?, b.bei(o + 28)?, b.bei(o + 32)?);
    let spec = offs.iter().find_map(|&off| [o + off, o + off + 2].into_iter().find_map(|p| match (b.be16(p), b.be16(p + 2)) {
        (Some(k @ 1), Some(32)) | (Some(k @ 2), Some(40)) if p + 4 <= end => Some(k),
        _ => None,
    }))?;
    let line = |ax: f64, ay: f64, bx: f64, by: f64, stops: &[(u8, &str)]| {
        let mut s = format!("<defs><linearGradient id=\"g{id}\" gradientUnits=\"userSpaceOnUse\" x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\">", js_to_fixed(ax, 1), js_to_fixed(ay, 1), js_to_fixed(bx, 1), js_to_fixed(by, 1));
        for (at, c) in stops { let _ = write!(s, "<stop offset=\"{}\" stop-color=\"{c}\"/>", *at as f64 / 2.0); }
        s.push_str("</linearGradient></defs>");
        Some(s)
    };
    let (w, h) = (x2 - x1, y2 - y1);
    if w <= 0 || h <= 0 { return None; }
    if spec == 2 {
        let half = w as f64 * 0.877 / 2.0;
        return line(x1 as f64, y1 as f64, x1 as f64 + half, y1 as f64 + half, &[(0, c1), (2, c2)]);
    }
    // 輪郭の点 (多角形・曲線)
    let q = offs.iter().map(|&off| o + off + 2).find(|&q| b.le16(q).is_some_and(|t| t & 0xfcff == 0x6006 || t & 0xfcff == 0x6009))?;
    let n = b.bei(q + 12)?;
    if !(3..=64).contains(&n) || q + 16 + 8 * n > end { return None; }
    let pt = |i: i64| (b.bei(q + 16 + 8 * i).unwrap_or(0), b.bei(q + 20 + 8 * i).unwrap_or(0));
    let near = |a: i64, c: i64, size: i64| (a - c).abs() * 14 <= size;   // 両矢印の左右の先は、端から幅の 6.6% の所にある
    let (mx, my) = ((x1 + x2) / 2, (y1 + y2) / 2);
    // 辺の中ほどの点: 0 上、1 下、2 左、3 右
    let side = |p: (i64, i64)| if near(p.0, mx, w) && near(p.1, y1, h) { Some(0) } else if near(p.0, mx, w) && near(p.1, y2, h) { Some(1) }
        else if near(p.1, my, h) && near(p.0, x1, w) { Some(2) } else if near(p.1, my, h) && near(p.0, x2, w) { Some(3) } else { None };
    // 【追加 0.12731】頂点が上の三角 (底の 2 点が同じ高さ、頂点の横の位置はその中ほど) は、左から右へ変わる。PDF の帯の色で、
    // 底の左の点が 0.24、右の点が 0.75 (4 個とも同じ)。それを両側へ延ばした所が塗りの色と地の色
    let Some(tip) = side(pt(0)) else {
        let mut p: Vec<(i64, i64)> = (0..n).map(pt).collect();
        if p.len() == 4 && p[0] == p[3] { p.pop(); }
        if spec != 1 || p.len() != 3 { return None; }
        p.sort_by_key(|q| q.1);
        let [top, a, z] = [p[0], p[1], p[2]];
        let (l, r) = (a.0.min(z.0), a.0.max(z.0));
        if a.1 != z.1 || top.1 >= a.1 || r <= l || !near(top.0 * 2, l + r, 2 * (r - l)) { return None; }
        let step = (r - l) as f64 / 0.51;
        let from = l as f64 - 0.24 * step;
        return line(from, a.1 as f64, from + step, a.1 as f64, &[(0, c1), (2, c2)]);
    };
    let (fx, fy) = (mx as f64, my as f64);
    let ends = [(fx, y1 as f64), (fx, y2 as f64), (x1 as f64, fy), (x2 as f64, fy)];
    let (a, z) = (ends[tip], ends[tip ^ 1]);
    if (1..n).any(|i| side(pt(i)) == Some(tip ^ 1)) {
        let far = mix(c1, c2, 77)?;
        return line(a.0, a.1, z.0, z.1, &[(0, &far), (1, c1), (2, &far)]);
    }
    line(a.0, a.1, z.0, z.1, &[(0, c1), (2, c2)])
}
/// #rrggbb の 2 色を混ぜる (b の割合 pct %)
fn mix(a: &str, b: &str, pct: u32) -> Option<String> {
    let v = |s: &str, i: usize| s.get(1 + 2 * i..3 + 2 * i).and_then(|x| u32::from_str_radix(x, 16).ok());
    let mut o = String::from("#");
    for i in 0..3 { let _ = write!(o, "{:02x}", (v(a, i)? * (100 - pct) + v(b, i)? * pct + 50) / 100); }
    Some(o)
}

/// q (輪郭の種類の語) からの輪郭を SVG の path にする。[塗る形, 線を引く形 (引かない辺があるとき)]
fn outline(b: &B, q: i64, end: i64, out: &mut Out, hana_line: bool) -> Option<(String, Option<String>)> {
    let (t0, l) = (b.le16(q)?, b.be16(q + 2)?);
    let t = t0 & 0xfcff;
    let lim = (q + l).min(end).min(b.len());
    if t == 0x6004 {
        let (cx, cy, rx, ry) = (b.bei(q + 14)?, b.bei(q + 18)?, b.be16(q + 22)?, b.be16(q + 24)?);
        out.cmds += 4;
        if out.hana || arc_of(b, q, l).is_some() { return Some((hana_arc(b, q, cx, cy, rx, ry, out.hana), None)); }   // 【変更 0.12581】一太郎の図形の弧・傾いた楕円も同じ並び
        return Some((format!("M{} {}a{} {} 0 1 0 {} 0a{} {} 0 1 0 {} 0Z", cx - rx, cy, rx, ry, 2 * rx, rx, ry, -2 * rx), None));
    }
    if t != 0x6006 && t != 0x6009 { return None; }
    let n = b.bei(q + 12)?;
    if n < 2 || q + 16 + 8 * n > lim { return None; }
    out.cmds += n;
    if out.full() { return None; }
    let pt = |i: i64| (b.bei(q + 16 + 8 * i).unwrap_or(0), b.bei(q + 20 + 8 * i).unwrap_or(0));
    let p0 = pt(0);
    let mut d = format!("M{} {}", p0.0, p0.1);
    let lines = |mut d: String| { for i in 1..n { let p = pt(i); let _ = write!(d, "L{} {}", p.0, p.1); } Some((d, None)) };
    if t == 0x6006 { return lines(d); }
    let v0 = q + 16 + 8 * n;
    let nv = 2 * (n - 1);
    if v0 + 8 * nv > lim { return lines(d); }
    let v = |i: i64| (b.bei(v0 + 8 * i).unwrap_or(0), b.bei(v0 + 4 + 8 * i).unwrap_or(0));
    let fb = v0 + 8 * nv;
    // 花子の線の曲線は、+6 の 0x8000 が立つと終わりの 6 バイトが線の並びなので、区間の印の有無はその 6 バイトを除いて見る
    let tail = if hana_line && b.be16(q + 4).unwrap_or(0) & 0x8000 != 0 { 6 } else { 0 };
    let has_flags = fb + (n - 1) <= lim - tail;
    let mut e = d.clone();
    let mut gaps = false;
    for i in 0..n - 1 {
        let (p, r, a, c) = (pt(i), pt(i + 1), v(2 * i), v(2 * i + 1));
        let f = if has_flags { b.at(fb + i) } else { 0x31 };
        // 区間の印に 0x30 が無くても、向きの値があれば曲線 (一太郎の図形は PDF で、花子の線と塗る形の輪郭は PDF と記録の外形で分かった)。
        // 印の 0x02 は線を引くかどうかにだけ使う (花子の線の曲線は、印によらず線を引く)
        let seg = if a.0 != 0 || a.1 != 0 || c.0 != 0 || c.1 != 0 {
            format!("C{} {} {} {} {} {}", p.0 + a.0, p.1 + a.1, r.0 + c.0, r.1 + c.1, r.0, r.1)
        } else { format!("L{} {}", r.0, r.1) };
        d.push_str(&seg);
        if f & 0x02 != 0 && !out.hana { let _ = write!(e, "M{} {}", r.0, r.1); gaps = true; } else { e.push_str(&seg); }
    }
    Some((d, if gaps { Some(e) } else { None }))
}

/// 一太郎の図の記録 1 つ (線・四角・円・折れ線・組など) を SVG の部品にして out に足す。組は子の記録を深さの上限まで読む
pub(crate) fn figure_rec(b: &B, o: i64, depth: i64, out: &mut Out) {
    if depth > out.lim.depth || out.full() { return; }
    // 読んだ記録も描画の数に数える (0.3411。組の子が同じ記録を何度も指すと固まるため)
    out.cmds += 1;
    let (Some(ty), Some(ln), Some(n0)) = (b.le16(o + 2), b.be16(o + 4), b.be16(o + 6)) else { return };
    if !out.hana && ty & 0xfcff == 0x6014 { text_rec(b, o, out); return; }   // 【追加 0.12581】図形の中の字 (長さが u32 なので、下の長さの確かめの前に見る)
    if ln < 8 || o + ln > b.len() { return; }
    // 数の語の最上位ビット: 線を引かない (線なし)。文字枠の外形 (枠の大きさの黒い四角) に立っている
    let no_line = n0 & 0x8000 != 0;
    let (n, end, body) = (n0 & 0x7fff, o + ln, o + 8);
    if ty == 0x600f {
        // 枠いっぱいの絵 (テクスチャ): +6 に外形、+26・+30 に /FDMBitmap の中の位置と長さ
        let (Some(x1), Some(y1), Some(x2), Some(y2), Some(at), Some(len)) = (b.bei(o + 6), b.bei(o + 10), b.bei(o + 14), b.bei(o + 18), b.bei(o + 26), b.bei(o + 30)) else { return };
        if at < 0 || len < 0 || at + len > out.bm.len() as i64 { return; }
        let Some(pic) = texture_bmp(&out.bm[at as usize..(at + len) as usize], out.lim.pixels) else { return };
        out.ids += 1;
        let id = out.ids;
        let (tw, th) = (js_to_fixed(pic.0 as f64 * 10.583, 1), js_to_fixed(pic.1 as f64 * 10.583, 1));   // 96 dpi で敷き詰める (1 画素 = 25.4 / 96 mm)
        let mut b64 = Vec::new();
        crate::jtd::scan::encode_into(&mut b64, &pic.2, &[]);
        let _ = write!(out.s, "<defs><pattern id=\"t{id}\" patternUnits=\"userSpaceOnUse\" x=\"{x1}\" y=\"{y1}\" width=\"{tw}\" height=\"{th}\"><image width=\"{tw}\" height=\"{th}\" preserveAspectRatio=\"none\" href=\"data:image/bmp;base64,");
        out.s.push_str(std::str::from_utf8(&b64).unwrap_or(""));
        let _ = write!(out.s, "\"/></pattern></defs><rect x=\"{x1}\" y=\"{y1}\" width=\"{}\" height=\"{}\" fill=\"url(#t{id})\"/>", 1.max(x2 - x1), 1.max(y2 - y1));
        out.cmds += 1;
        return;
    }
    if ty == 0x600b {
        for k in 0..n {
            let Some(c) = b.be16(body + 44 + 2 * k) else { break };
            if c > 0 && o + c + 8 <= end { figure_rec(b, o + c, depth + 1, out); }
        }
        return;
    }
    if ty == 0x600a {
        let pat = b.lei(body + 4).unwrap_or(0);
        let lw0 = clamp(b.le16(body + 8).unwrap_or(8), HAIR, 400);
        let ground = b.at(body + 8) & 1 == 0;   // 【追加 0.12581】模様の地を塗るか (+16 の下の 1 ビットが 0)
        let (fill0, line0) = (b.bgr(body + 28), b.bgr(body + 32));
        let Some(first) = b.be16(body + 36) else { return };
        let mut offs = vec![first];
        let mut r = body + 38;
        while r < o + first && offs.len() < 64 { let Some(x) = b.be16(r) else { break }; offs.push(x); r += 2; }
        let mut fill = fill0.clone();
        if out.hana {   // 花子の模様は、番号の表が別 (hana_fill.rs)
            out.ids += 1;
            let (defs, paint) = match pat { 256 => crate::hanako::fill::gradient(b, o, end, out.ids, &fill0, &line0), 512 => crate::hanako::fill::user(b, end, out.ids, &fill0, &line0), _ => None }
                .unwrap_or_else(|| crate::hanako::fill::fill(pat, out.ids, &fill0, &line0, crate::hanako::fill::Ground::Drawing(ground)));
            out.s.push_str(&defs);
            fill = paint;
        } else if pat == 5 {
            out.ids += 1;
            let id = out.ids;
            let _ = write!(out.s, "<defs><pattern id=\"p{id}\" width=\"48\" height=\"48\" patternUnits=\"userSpaceOnUse\" patternTransform=\"rotate(45)\"><rect width=\"48\" height=\"48\" fill=\"{fill0}\"/><rect width=\"24\" height=\"48\" fill=\"{line0}\"/></pattern></defs>");
            fill = format!("url(#p{id})");
        } else if pat == 256 {
            out.ids += 1;
            let id = out.ids;
            let grad = gradient(b, o, end, &offs, id, &fill0, &line0);   // 【追加 0.12671】
            match grad {
                Some(g) => out.s.push_str(&g),
                None => { let _ = write!(out.s, "<defs><linearGradient id=\"g{id}\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"{fill0}\"/><stop offset=\"1\" stop-color=\"{line0}\"/></linearGradient></defs>"); }
            }
            fill = format!("url(#g{id})");
        } else if pat == 1 {
            // 【追加 0.12581】一太郎の図形の模様 1 は、点が無く地だけ (PDF のある 406 個)。地の色は +40 (線の色と読んでいた欄)。+16 の下の 1 ビットが 0 なら地を塗り、
            // 1 なら透ける (写真や本文が形の中に見える)。0.12561 までは、塗りの色の点を地なしで並べていた
            fill = if ground { line0.clone() } else { "none".to_string() };
        } else if pat != 0 {
            out.ids += 1;
            let id = out.ids;
            // 【変更 0.12581】一太郎の図形の模様は、地 (+40 の色。透ける印が無いとき) の上に塗りの色で描く。2・6 は右上がりの斜線 (間隔 0.48 mm、色の割合 69%・44%)、
            // 15 は横線 (間隔 1.37 mm、13%)、ほか (22・24・26・27 など) は点。PDF の見え方から決めた (22・26・27 は例が少ない)
            let base = if ground { format!("<rect width=\"100%\" height=\"100%\" fill=\"{line0}\"/>") } else { String::new() };
            let _ = match pat {
                2 | 6 => write!(out.s, "<defs><pattern id=\"p{id}\" width=\"19\" height=\"19\" patternUnits=\"userSpaceOnUse\" patternTransform=\"rotate(45)\">{base}<rect width=\"{}\" height=\"19\" fill=\"{fill0}\"/></pattern></defs>", if pat == 2 { 13 } else { 8 }),
                15 => write!(out.s, "<defs><pattern id=\"p{id}\" width=\"55\" height=\"55\" patternUnits=\"userSpaceOnUse\">{base}<rect width=\"55\" height=\"7\" fill=\"{fill0}\"/></pattern></defs>"),
                _ => write!(out.s, "<defs><pattern id=\"p{id}\" width=\"24\" height=\"24\" patternUnits=\"userSpaceOnUse\">{base}<circle cx=\"6\" cy=\"6\" r=\"4.5\" fill=\"{fill0}\"/><circle cx=\"18\" cy=\"18\" r=\"4.5\" fill=\"{fill0}\"/></pattern></defs>"),
            };
            fill = format!("url(#p{id})");
        }
        // 花子で輪郭が 2 つ以上ある塗りは、全部を 1 つの path にして塗る (輪郭ごとに塗ると穴がふさがる)。線は輪郭ごとの指定のまま、塗りの後に引く
        let joined = out.hana && offs.len() > 1;
        let (mut area, mut edges) = (String::new(), String::new());
        for off in offs {
            if off + 10 > ln { break; }
            let r0 = o + off;
            let f = b.be16(r0 + 6);
            let w1 = b.be16(r0 + 8);
            // 【変更 0.12581】色の変わる塗り (模様 256) の形も、輪郭の太さ (+8) が 0 でなければ線を引く。0.12561 までは、模様 256 の形にはいつも線を引かなかった
            // (PDF のある 112 個で、太さ 8 以上の 42 個はすべて線あり、太さ 0 の 70 個はすべて線なし)。ほかの模様の形は前のまま (太さ 0 は形の太さで引く)
            let line = if no_line { "none".to_string() } else if f.is_some_and(|f| f & 0x8000 == 0) && (pat != 256 || w1.is_some_and(|w| w > 0)) { b.bgr(r0 + 10) } else { "none".to_string() };
            let lw = HAIR.max(match w1 { Some(w) if w > 0 && w <= 400 => w, _ => lw0 });
            let Some(ol) = outline(b, r0 + 2, end, out, false) else { continue };
            // 【追加 0.11981】花子の線種
            let (line, dash) = if out.hana {
                let (f, rl) = (f.unwrap_or(0), b.be16(r0 + 4).unwrap_or(0));
                match hana_dash(b, f, r0 + rl, lw, r0 + rl <= end && rl >= 16) { Some(d) if pat != 256 => (b.bgr(r0 + 10), d), _ => ("none".to_string(), String::new()) }
            } else {
                // 【追加 0.12671】一太郎の形の輪郭の線種 (輪郭の記録の +6 の下 4 ビット。外側の線と同じ模様)
                let d = dash_of(f.unwrap_or(0) >> 8 & 15, w1.filter(|&w| w > 0 && w <= 400).unwrap_or(lw0));
                (line, d)
            };
            if joined {
                area.push_str(&ol.0);
                if line != "none" {
                    let d = ol.1.as_ref().unwrap_or(&ol.0);
                    let _ = write!(edges, "<path d=\"{d}\" fill=\"none\" stroke=\"{line}\" stroke-width=\"{lw}\" stroke-linejoin=\"round\"{dash}/>");
                }
                continue;
            }
            match ol.1 {
                None => { let _ = write!(out.s, "<path d=\"{}\" fill=\"{fill}\" stroke=\"{line}\" stroke-width=\"{lw}\" stroke-linejoin=\"round\" fill-rule=\"evenodd\"{dash}/>", ol.0); }
                Some(e) => { let _ = write!(out.s, "<path d=\"{}\" fill=\"{fill}\" fill-rule=\"evenodd\"/><path d=\"{e}\" fill=\"none\" stroke=\"{line}\" stroke-width=\"{lw}\" stroke-linejoin=\"round\"{dash}/>", ol.0); }
            }
        }
        if joined {
            if !area.is_empty() && fill != "none" { let _ = write!(out.s, "<path d=\"{area}\" fill=\"{fill}\" fill-rule=\"evenodd\"/>"); }
            out.s.push_str(&edges);
        }
        return;
    }
    let t = ty & 0xfcff;
    let bits = if out.hana || !no_line { None } else { tail_dash(b, o, t, end) };   // 【追加 0.12671】
    let no_line = no_line && bits.is_none();
    if out.hana && t == 0x6000 {   // 【追加 0.11981】点
        // 【変更 0.12002】+6 形 (0 小さな点・1 黒丸・5 丸の輪郭)、+8 大きさ (0 = 半径 0.44 mm、1 = 0.75 mm。文書に貼った図の控えと比べて決めた。2 からは推測)。
        // 0.12001 までは、どれも半径 0.15 mm の点で描いていた
        if let (Some(x), Some(y)) = (b.bei(o + 16), b.bei(o + 20)) {
            let r = if n0 >> 8 == 0 { 6 } else { 18 + 12 * b.be16(o + 8).unwrap_or(0).min(7) };
            let paint = if n0 >> 8 == 5 { "fill=\"none\" stroke-width=\"8\" stroke" } else { "fill" };
            let _ = write!(out.s, "<circle cx=\"{x}\" cy=\"{y}\" r=\"{r}\" {paint}=\"{}\"/>", b.bgr(o + 10));
        }
        return;
    }
    let dash = if let Some(d) = bits { d } else if out.hana {   // 【追加 0.11981】花子の線種。0x80・0x8000 の印があるか長さが余る記録は、終わりの 6 バイトが線の並び
        let extra = match t { 0x6001 => ln >= 38, _ => ln >= 24 };
        match hana_dash(b, n0, end, b.be16(o + 8).unwrap_or(8), extra) { Some(d) => d, None => return }
    } else {
        if ![0x6001, 0x6004, 0x6006, 0x6009].contains(&t) { String::new() } else { dash_of(n0 >> 8 & 15, b.be16(o + 8).unwrap_or(8)) }
    };
    if t == 0x6004 || t == 0x6006 || t == 0x6009 {
        if no_line && !out.hana { return; }
        if let Some(ol) = outline(b, o + 2, end, out, out.hana && t == 0x6009) {
            let d = ol.1.unwrap_or(ol.0);
            let _ = write!(out.s, "<path d=\"{d}\" fill=\"none\" stroke=\"{}\" stroke-width=\"{}\" stroke-linejoin=\"round\"{dash}/>", b.bgr(o + 10), clamp(b.be16(o + 8).unwrap_or(8), HAIR, 400));
        }
        return;
    }
    if t == 0x6001 || t == 0x6005 {
        if no_line && !out.hana { return; }
        let k = if t == 0x6001 { 2 } else { clamp(b.bei(o + 14).unwrap_or(0), 0, 100000) };
        let at = if t == 0x6001 { o + 16 } else { o + 18 };
        if k < 2 || at + 8 * k > end { return; }
        out.cmds += k;
        let mut d = String::new();
        for i in 0..k { let _ = write!(d, "{}{} {}", if i > 0 { "L" } else { "M" }, b.bei(at + 8 * i).unwrap_or(0), b.bei(at + 4 + 8 * i).unwrap_or(0)); }
        let _ = write!(out.s, "<path d=\"{d}\" fill=\"none\" stroke=\"{}\" stroke-width=\"{}\" stroke-linecap=\"{}\" stroke-linejoin=\"round\"{dash}/>", b.bgr(o + 10), clamp(b.be16(o + 8).unwrap_or(8), HAIR, 400), if dash.is_empty() { "round" } else { "butt" });
    }
}

type BoxR = [i64; 4];   // 四角の範囲
/// 図の記録の外枠 (左・上・右・下) を、記録の種類ごとの位置から読む。読めなければ None
fn figure_box(b: &B, o: i64) -> Option<BoxR> {
    let ty = b.le16(o + 2)?;
    let four = |p: i64| -> Option<BoxR> { Some([b.bei(p)?, b.bei(p + 4)?, b.bei(p + 8)?, b.bei(p + 12)?]) };
    if ty == 0x600a || ty == 0x600b { return four(o + 20); }
    if ty == 0x600f { return four(o + 6); }
    let t = ty & 0xfcff;
    if t == 0x6001 && (ty == 0x6001 || ty == 0x6301) {
        let q = four(o + 16)?;
        return Some([q[0].min(q[2]), q[1].min(q[3]), q[0].max(q[2]), q[1].max(q[3])]);
    }
    if t == 0x6004 {   // 【追加 0.12581】楕円 (中心と半径)。一覧に無く、一番外側の楕円が絵にならなかった
        let (cx, cy, rx, ry) = (b.bei(o + 16)?, b.bei(o + 20)?, b.be16(o + 24)?, b.be16(o + 26)?);
        if let Some((s, e, rot)) = arc_of(b, o + 2, b.be16(o + 4)?) {   // 弧・傾いた楕円は、1 度ごとの点で外形を測る
            let (rs, rc) = rot.to_radians().sin_cos();
            let (mut x1, mut y1, mut x2, mut y2) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
            let steps = (e - s).ceil().max(1.0) as i64;
            for i in 0..=steps {
                let (y, x) = true_angle(s + (e - s) * i as f64 / steps as f64, rx as f64, ry as f64).to_radians().sin_cos();
                let (x, y) = (x * rx as f64, y * ry as f64);
                let (px, py) = (cx as f64 + x * rc - y * rs, cy as f64 + x * rs + y * rc);
                x1 = x1.min(px); y1 = y1.min(py); x2 = x2.max(px); y2 = y2.max(py);
            }
            return Some([x1.round() as i64, y1.round() as i64, x2.round() as i64, y2.round() as i64]);
        }
        return Some([cx - rx, cy - ry, cx + rx, cy + ry]);
    }
    if ![0x6005, 0x6305, 0x6006, 0x6009, 0x6306, 0x6309].contains(&ty) { return None; }
    let q = o + 2;
    let n = clamp(b.bei(q + 12)?, 0, 100000);
    let (mut x1, mut y1, mut x2, mut y2) = (i64::MAX, i64::MAX, i64::MIN, i64::MIN);
    for i in 0..n {
        let (x, y) = (b.bei(q + 16 + 8 * i)?, b.bei(q + 20 + 8 * i)?);
        x1 = x1.min(x); y1 = y1.min(y); x2 = x2.max(x); y2 = y2.max(y);
    }
    if (ty & 0xff) == 0x09 && n >= 2 {
        // 曲線は制御点で膨らむ分も外形に入れる (16 分割で測る)。式の順は前の TypeScript と同じ (値を同じにする)
        let v0 = q + 16 + 8 * n;
        let fb = v0 + 16 * (n - 1);
        let end = match b.be16(o + 4) { Some(ln) => o + ln, None => 0 };
        if fb <= end {
            let pt = |i: i64| [b.bei(q + 16 + 8 * i).unwrap_or(0) as f64, b.bei(q + 20 + 8 * i).unwrap_or(0) as f64];
            let v = |i: i64| [b.bei(v0 + 8 * i).unwrap_or(0) as f64, b.bei(v0 + 4 + 8 * i).unwrap_or(0) as f64];
            for i in 0..n - 1 {
                let (p0, p3, a, c) = (pt(i), pt(i + 1), v(2 * i), v(2 * i + 1));
                let p1 = [p0[0] + a[0], p0[1] + a[1]];
                let p2 = [p3[0] + c[0], p3[1] + c[1]];
                for k in 1..16 {
                    let s = k as f64 / 16.0;
                    let u = 1.0 - s;
                    let bz = |j: usize| (u * u * u * p0[j] + 3.0 * u * u * s * p1[j] + 3.0 * u * s * s * p2[j] + s * s * s * p3[j]).trunc() as i64;
                    let (bx, by) = (bz(0), bz(1));
                    x1 = x1.min(bx); y1 = y1.min(by); x2 = x2.max(bx); y2 = y2.max(by);
                }
            }
        }
    }
    if n > 0 { Some([x1, y1, x2, y2]) } else { None }
}

/// 【追加 0.12581】図形の中の字 (6014。組 600b の子)。0.12561 までは読み飛ばしていた (長さを u16 で読んで 0 になっていた)。
/// 見本の新しい形 369 個すべてが最後のバイトまでこの並びで読め、PDF と比べた 90 行がすべて 1 mm 以内で合った。数は BE、単位は 1/40 mm:
///   +4 長さ u32、+8 外形 (i32 × 4)、+32 行の数 + 1 (R)、+34 字の数 − 2 (N = 値 + 2)、+36 形 (6905・6901。古い形の 2101・6904 は、字の並びに制御が入るだけで並びは同じ。0.12671)、+38 回転 (度、時計回り。中心は外形の中心)、
///   +96 から 24 バイトの行の記録が R + 1 個 (使うのは R − 1 個。+0 行の頭の字の番号、+6 上端 (外形の上から、i16)、+10 左端 (外形の左から、i16。揃えを済ませた値)、
///   +14 字の大きさ、+18 行の間、+22 右端)、続けて書式 21 バイト (+0 字の数 u8、+6 字の大きさ、+13 色 00 BB GG RR) を字の数の和が N になるまで、
///   書体 5 バイト (+0 字の数 u8) を和が N になるまで、字が N 字 (2 バイトずつ。Shift_JIS の全角は番号そのまま、半角は 00xx。000D で始まり、段落の区切りも 000D)。ここで長さちょうどに終わる。
/// 基準線は「外形の上 + 上端 + 行の間 + 0.86 × 字の大きさ」。和や長さが合わなければ描かない。太字・斜体・下線・書体の名前は分かっていない
fn text_rec(b: &B, o: i64, out: &mut Out) {
    let (Some(ln), Some(x1), Some(y1), Some(x2), Some(y2)) = (b.bei(o + 4), b.bei(o + 8), b.bei(o + 12), b.bei(o + 16), b.bei(o + 20)) else { return };
    let (Some(n), Some(kind), Some(rot)) = (b.be16(o + 34), b.be16(o + 36), b.be16(o + 38)) else { return };
    let (r, n) = (b.at(o + 32), n + 2);
    if ln < 120 || o + ln > b.len() || r < 2 || !matches!(kind, 0x6905 | 0x6901 | 0x6904 | 0x2101) { return; }
    let (lines, end) = (o + 96, o + ln);
    let mut p = lines + 24 * (r + 1);
    // 書式: (字の数の和の終わり, 色, 字の大きさ)
    let mut runs: Vec<(i64, String, i64)> = Vec::new();
    let mut sum = 0;
    while sum < n { if p + 21 > end || b.at(p) == 0 { return; } sum += b.at(p); runs.push((sum, b.bgr(p + 13), b.be16(p + 6).unwrap_or(0))); p += 21; }
    if sum != n { return; }
    sum = 0;
    while sum < n { if p + 5 > end || b.at(p) == 0 { return; } sum += b.at(p); p += 5; }
    if sum != n || p + 2 * n != end { return; }
    let text = p;
    // 【追加 0.12671】古い形 (+36 = 2101・6904) は、字の並びに [1B04][2 語][1B04] の制御 (4 字分。書式の字の大きさは 0) が入る。字として出さない
    let mut ctl = vec![false; n as usize];
    let mut k = 0;
    while k + 3 < n { if b.be16(text + 2 * k) == Some(0x1b04) && b.be16(text + 2 * (k + 3)) == Some(0x1b04) { for j in k..k + 4 { ctl[j as usize] = true; } k += 4; } else { k += 1; } }
    let (mut s, mut any) = (String::new(), false);
    for i in 0..r - 1 {
        let rec = lines + 24 * i;
        let (Some(a), Some(z), Some(right)) = (b.be16(rec), b.be16(rec + 24), b.be16(rec + 22)) else { return };
        if a > z || z > n { return; }
        let i16at = |q: i64| b.be16(q).map_or(0, |v| if v >= 0x8000 { v - 0x10000 } else { v });
        let (top, left) = (i16at(rec + 6), i16at(rec + 10));
        let first = (a..z).find(|&k| !ctl[k as usize]).unwrap_or(a);
        let run = runs.iter().find(|x| first < x.0);
        // 古い形 2101 は、行の記録の +14 の大きさを先に使う (書式の大きさ 54 の行が、PDF では行の記録の 310 の大きさ。0.12671)。ほかの形は書式が先
        let styled = if kind == 0x2101 { b.be16(rec + 14).filter(|&v| v > 0).or(run.map(|x| x.2)) } else { run.map(|x| x.2) };
        let size = match (styled, b.be16(rec + 14), b.be16(o + 52)) { (Some(v), _, _) if v > 0 => v, (_, Some(v), _) if v > 0 => v, (_, _, Some(v)) if v > 0 => v, _ => return };
        let gap = match b.be16(rec + 18) { Some(v) if v > 0 || b.be16(o + 48).is_none() => v, _ => b.be16(o + 48).unwrap_or(0) };
        // 字は Shift_JIS を 2 バイトの数に入れた物 (全角は 2 バイトの番号そのまま: 82A0 = あ。半角は 00xx)。Shift_JIS のバイト列に戻して読む
        let mut raw: Vec<u8> = Vec::new();
        for v in (a..z).filter(|&k| !ctl[k as usize]).filter_map(|k| b.be16(text + 2 * k)) { if v > 0xff { raw.push((v >> 8) as u8); } raw.push(v as u8); }
        let mut body = String::new(); let mut count = 0;
        for c in crate::base::jsutil::sjis_decode(&raw).chars() { if (c as u32) >= 0x20 { let _ = write!(body, "&#x{:x};", c as u32); count += 1; } }   // SVG は ASCII だけで書く
        if count == 0 { continue; }
        let wide = right - left;
        let fit = if count >= 2 && wide > 0 { format!(" textLength=\"{wide}\"") } else { String::new() };
        let _ = write!(s, "<text x=\"{}\" y=\"{}\" font-size=\"{size}\" fill=\"{}\"{fit} xml:space=\"preserve\">{body}</text>",
            x1 + left, js_to_fixed((y1 + top + gap) as f64 + 0.86 * size as f64, 1), run.map_or("#000000", |x| x.1.as_str()));
        out.cmds += 1; any = true;
    }
    if !any { return; }
    let turn = if rot % 360 != 0 { format!(" transform=\"rotate({} {} {})\"", rot % 360, js_to_fixed((x1 + x2) as f64 / 2.0, 1), js_to_fixed((y1 + y2) as f64 / 2.0, 1)) } else { String::new() };
    let _ = write!(out.s, "<g font-family=\"'MS Mincho','Yu Mincho','Hiragino Mincho ProN',serif\"{turn}>{s}</g>");
}

/// 図形 1 つ。w・h: 大きさ (1/100 mm)。alt: 手前の形の外形で描いたもの (その形の中にある線のとき)
struct Fig { w: i64, h: i64, svg: String, alt: Option<(i64, i64, String)> }

fn make(bx: &BoxR, body: &str, lim: &Lim) -> Option<(i64, i64, String)> {   // 枠 bx と中身 body から図を作る (幅・高さが上限 lim.side 以上なら None)
    let (w, h) = (1.max(bx[2] - bx[0]), 1.max(bx[3] - bx[1]));
    if w >= lim.side || h >= lim.side { return None; }
    let pad = 20;
    Some((w * 5 / 2, h * 5 / 2, format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{} {} {} {}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\">{body}</svg>",
        bx[0] - pad, bx[1] - pad, w + 2 * pad, h + 2 * pad, 1.max(w / 4), 1.max(h / 4))))
}

/// FDMVector の図形を並びの順に SVG にする。bm: 同じ格納庫の FDMBitmap (テクスチャ)
fn figures(data: &[u8], bm: &[u8], lim: Lim) -> Vec<Fig> { figures_at(data, bm, lim).into_iter().map(|x| x.1).collect() }
/// 【追加 0.12581】figures と同じ並びに、記録の位置 (FDMVector の頭から) を付けたもの (FDMIndex は図形を記録の位置で指す)
fn figures_at(data: &[u8], bm: &[u8], lim: Lim) -> Vec<(i64, Fig)> {
    let b = B(data);
    let mut v: Vec<(i64, Fig)> = Vec::new();
    let mut o: i64 = 0;
    let mut prev: Option<BoxR> = None;
    while o + 8 <= b.len() && v.len() < lim.figures {
        let Some(ln) = b.be16(o + 4) else { break };
        if ln < 8 || o + ln > b.len() { break; }
        if let Some(bx) = figure_box(&b, o) {
            let ty = b.le16(o + 2).unwrap_or(0) & 0xfcff;
            let mut out = Out { s: String::new(), cmds: 0, ids: 0, bm, lim, hana: false, scale: 1.0 };
            figure_rec(&b, o, 0, &mut out);
            if let Some(m) = make(&bx, &out.s, &lim) {
                let alt = match prev {
                    Some(p) if bx[0] >= p[0] - 8 && bx[1] >= p[1] - 8 && bx[2] <= p[2] + 8 && bx[3] <= p[3] + 8 && p != bx && [0x6001, 0x6005, 0x6006, 0x6009].contains(&ty) => make(&p, &out.s, &lim),
                    _ => None,
                };
                v.push((o, Fig { w: m.0, h: m.1, svg: m.2, alt }));
            }
            if ty == 0x600a || ty == 0x600b { prev = Some(bx); }
        }
        o += ln;
    }
    v
}

/// JSON の文字列 (ASCII の SVG と数だけ)
pub(crate) fn json_str(o: &mut String, s: &str) {
    o.push('"');
    for c in s.chars() { match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), c if (c as u32) < 0x20 => { let _ = write!(o, "\\u{:04x}", c as u32); } c => o.push(c) } }
    o.push('"');
}

pub(crate) fn lim_of(l: &[u32; 6]) -> Lim { Lim { figures: l[0] as usize, cmds: l[1] as i64, depth: l[2] as i64, side: l[3] as i64, chars: l[4] as usize, pixels: l[5] as i64 } }   // 6 つの数から上限 (Lim) を作る
pub(crate) unsafe fn lims(p: *const u8) -> [u32; 6] { unsafe { let s = bytes(p, 24); let w = |i: usize| u32::from_le_bytes([s[i * 4], s[i * 4 + 1], s[i * 4 + 2], s[i * 4 + 3]]); [w(0), w(1), w(2), w(3), w(4), w(5)] }}   // JS から渡された 24 バイトの上限を読む

/// 【jtd_figures】FDMVector (data) と FDMBitmap (bm) の図形 → [{ w, h, svg, alt: [w, h, svg] | null }] の JSON。
/// lim は u32 LE × 6 (JTD_FIGURES・JTD_FIGURE_CMDS・JTD_FIGURE_DEPTH・JTD_FIGURE_SIDE・JTD_FIGURE_SVG_CHARS・JTD_TEXTURE_PIXELS)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_figures(data: *const u8, len: usize, bm: *const u8, bl: usize, lim: *const u8) -> u32 { unsafe {
    let figs = figures(bytes(data, len), bytes(bm, bl), lim_of(&lims(lim)));
    let mut o = String::from("[");
    for (i, g) in figs.iter().enumerate() {
        if i > 0 { o.push(','); }
        let _ = write!(o, "{{\"w\":{},\"h\":{},\"svg\":", g.w, g.h);
        json_str(&mut o, &g.svg);
        o.push_str(",\"alt\":");
        match &g.alt { Some((w, h, s)) => { let _ = write!(o, "[{w},{h},"); json_str(&mut o, s); o.push(']'); } None => o.push_str("null") }
        o.push('}');
    }
    o.push(']');
    set_result(o.into_bytes());
    1
}}

/// 枠の a と c の大きさが近いか (1/100 mm。20 か a の 1/50 まで)
fn near(a: f64, c: f64) -> bool { (a - c).abs() <= f64::max(20.0, (a / 50.0).trunc()) }
/// 枠 1 つ (kind・item・id・w・h と、渡した並びの何番目か)
pub(crate) struct Fr { pub(crate) k: usize, pub(crate) kind: f64, pub(crate) item: f64, pub(crate) id: f64, pub(crate) w: f64, pub(crate) h: f64 }

/// 各枠が見せる図形 (図形の番号, 手前の形の外形で描いたものを使うか)。図形は枠のほぼ順に並ぶが、文字枠の図形が後ろに来るなどで
/// ずれるので、枠は前の枠が取った図形の次から数えて同じ大きさの図形を取る。同じ大きさの図形が無い枠 (枠より小さく描いた組) は、
/// 前後の枠が取った図形の間のものを取る
fn match_figures(fr: &[&Fr], idx: &[usize], figs: &[Option<Fig>]) -> Vec<Option<(usize, bool)>> {
    let n = idx.len();
    let mut used = vec![false; n];
    let mut out: Vec<Option<(usize, bool)>> = vec![None; fr.len()];
    let mut pos: Vec<Option<usize>> = vec![None; fr.len()];
    let fits = |j: usize, f: &Fr| -> Option<bool> {
        let g = figs[idx[j]].as_ref()?;
        if near(g.w as f64, f.w) && near(g.h as f64, f.h) { return Some(false); }
        if let Some(a) = &g.alt && near(a.0 as f64, f.w) && near(a.1 as f64, f.h) { return Some(true); }
        None
    };
    let mut cursor = 0;
    for (k, f) in fr.iter().enumerate() {
        for d in 0..n {
            let j = (cursor + d) % n;
            if used[j] { continue; }
            let Some(a) = fits(j, f) else { continue };
            used[j] = true; out[k] = Some((idx[j], a)); pos[k] = Some(j); cursor = j + 1;
            break;
        }
    }
    for k in 0..fr.len() {
        if pos[k].is_some() { continue; }
        let mut lo = 0;
        let mut hi = n;
        for i in (0..k).rev() { if let Some(q) = pos[i] { lo = q + 1; break; } }
        for i in k + 1..fr.len() { if let Some(q) = pos[i] { hi = q; break; } }
        for j in lo..hi { if !used[j] { used[j] = true; out[k] = Some((idx[j], false)); pos[k] = Some(j); break; } }
    }
    out
}

/// JS の比べ関数の値の符号 (NaN は等しい)
fn sign(d: f64) -> std::cmp::Ordering { if d < 0.0 { std::cmp::Ordering::Less } else if d > 0.0 { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal } }

/// 【jtd_frame_figures】種類 4 の枠に図形を結ぶ。結果は [[枠の番号 (frames の何番目), svg, layout | null], …] の JSON。
/// nums (f64 の並び): 枠の数、枠ごとに kind・item・id・w・h、FDMVector の数、それぞれ layout の有無 (1/0)・layout・FDMVector の長さ・FDMBitmap の長さ、
///   文字枠の数、文字枠ごとに文字枠の番号・目印の数・目印の枠の番号…
/// data: FDMVector・FDMBitmap を順に続けたもの。文字枠の中の枠はその文字枠の layout_data の図形を、ほかの枠は main_data の図形を、
/// それぞれ枠の (item, id) の順に見る。自分の layout_data に無い文字枠の中の枠は main_data も見る
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_frame_figures(nums: *const u8, nl: usize, data: *const u8, dl: usize, lim: *const u8) -> u32 { unsafe {
    let nb = bytes(nums, nl);
    let d = bytes(data, dl);
    let lim = lim_of(&lims(lim));
    let mut at = 0usize;
    let mut num = || -> f64 { let v = if at + 8 <= nb.len() { f64::from_le_bytes(nb[at..at + 8].try_into().unwrap()) } else { 0.0 }; at += 8; v };
    let nf = num() as usize;
    let frames: Vec<Fr> = (0..nf).map(|k| Fr { k, kind: num(), item: num(), id: num(), w: num(), h: num() }).collect();
    let ns = num() as usize;
    let mut stores: Vec<(Option<f64>, usize, usize, usize)> = Vec::with_capacity(ns);   // (layout, 位置, FDMVector の長さ, FDMBitmap の長さ)
    let mut p = 0usize;
    for _ in 0..ns {
        let (has, layout, vl, bl) = (num(), num(), num() as usize, num() as usize);
        stores.push((if has != 0.0 { Some(layout) } else { None }, p, vl, bl));
        p += vl + bl;
    }
    let nbx = num() as usize;
    let mut box_anchors: Vec<(f64, Vec<f64>)> = Vec::with_capacity(nbx);
    for _ in 0..nbx { let layout = num(); let m = num() as usize; box_anchors.push((layout, (0..m).map(|_| num()).collect())); }
    let mut o = String::from("[");
    for (n, (k, svg, layout)) in frame_figures(&frames, stores, p, d, &box_anchors, lim, None).iter().enumerate() {
        if n > 0 { o.push(','); }
        let _ = write!(o, "[{k},");
        json_str(&mut o, svg);
        o.push(',');
        match layout { Some(l) => js_num_push(&mut o, *l), None => o.push_str("null") }
        o.push(']');
    }
    o.push(']');
    set_result(o.into_bytes());
    1
}}
/// 【追加 0.12581】FDMIndex で枠と図形を結ぶ (本文の図形だけ)。index: main_data の FDMIndex、order: 本文の目印の順の枠 (渡した並びの何番目, x, y, w, h。1/100 mm)、
/// at: 図形の記録の位置 (FDMVector の頭から) → figs の番号。結果は order と同じ並びの figs の番号 (描けない記録は None)。
/// 決まりが当てはまらなければ全体が None (前の結び方に任せる)。種類 14 (一番外側の字) の図形は記録の位置が合わないので、当てた枠は絵なし。
/// FDMIndex (BE): +4 M = 頁の数 + 1 (u16)、+8 から 6 バイト × M (その頁の記録の始まり u32・図形の数 u16。0 番目は数が 0)、続けて 22 バイト × 図形の数
///   (+0 記録の位置 u32 (頁の始まりから)、+4 種類 (上の 1 バイトが記録の種類)、+6 x1・x2・y1・y2 (i32、1/40 mm。本文の領域の左上が −16384))。
/// 本文の目印の順に並べた枠を頁ごとの数で切り、同じ頁で幅・高さ・横の位置が合う (差 6 まで) 図形を、目印の順に、縦の位置と枠の y の差が小さいものから当てる
fn index_match(index: &[u8], order: &[(usize, f64, f64, f64, f64)], at: &std::collections::HashMap<i64, usize>) -> Option<Vec<Option<usize>>> {
    let b = B(index);
    let m = b.be16(4)?;
    if b.be16(0)? != 0x030b || m < 1 { return None; }
    let mut pages: Vec<(i64, i64)> = Vec::new();
    let mut total = 0i64;
    for k in 0..m { let (st, n) = (b.bei(8 + 6 * k)?, b.be16(12 + 6 * k)?); total += n; pages.push((st, n)); }
    if b.len() != 8 + 6 * m + 22 * total || total != order.len() as i64 { return None; }
    let mut out: Vec<Option<usize>> = vec![None; order.len()];
    let (mut e, mut k0) = (8 + 6 * m, 0usize);
    let side = |v: f64| if v >= 2147483648.0 { 0.0 } else { v };   // 枠の幅・高さの FFFFFFFF は 0 (水平・垂直の線)
    for &(st, n) in &pages {
        let recs: Vec<(i64, [f64; 4])> = (0..n).map(|i| { let r = e + 22 * i; (if b.at(r + 4) == 0x14 { -1 } else { st + b.bei(r).unwrap_or(0) }, [0, 1, 2, 3].map(|j| b.bei(r + 6 + 4 * j).unwrap_or(0) as f64)) }).collect();
        let mut used = vec![false; recs.len()];
        for k in k0..k0 + n as usize {
            let (_, x, y, w, h) = order[k];
            let mut best: Option<(usize, f64)> = None;
            for (j, (_, q)) in recs.iter().enumerate() {
                if used[j] || ((q[1] - q[0]) * 2.5 - side(w)).abs() > 6.0 || ((q[3] - q[2]) * 2.5 - side(h)).abs() > 6.0 || ((q[0] + 16384.0) * 2.5 - x).abs() > 6.0 { continue; }
                let dy = (q[2] + 16384.0) * 2.5 - y;
                if best.is_none_or(|c| dy < c.1) { best = Some((j, dy)); }
            }
            let (j, _) = best?;
            used[j] = true;
            out[k] = at.get(&recs[j].0).copied();
        }
        e += 22 * n; k0 += n as usize;
    }
    Some(out)
}
/// 【追加 0.12581】FDMIndex で結ぶための材料: main_data の FDMIndex と、本文の目印の順の枠 (渡した並びの何番目, x, y)
pub(crate) struct ByIndex<'a> { pub(crate) index: &'a [u8], pub(crate) order: Vec<(usize, f64, f64)> }
pub(crate) fn frame_figures(frames: &[Fr], mut stores: Vec<(Option<f64>, usize, usize, usize)>, p: usize, d: &[u8], box_anchors: &[(f64, Vec<f64>)], lim: Lim, by: Option<ByIndex>) -> Vec<(usize, String, Option<f64>)> {   // 【追加 0.10731】jtd_frame_figures の本体: [(枠の番号 (frames の何番目), svg, layout)]。stores は (layout, 位置, FDMVector の長さ, FDMBitmap の長さ)、p はその合計 (jtd_read.rs も使う)
    let mut out: Vec<(usize, String, Option<f64>)> = Vec::new();
    let mut k4: Vec<&Fr> = frames.iter().filter(|f| f.kind == 4.0).collect();
    if !k4.is_empty() && p <= d.len() {
        k4.sort_by(|a, c| { let x = a.item - c.item; if x != 0.0 && !x.is_nan() { sign(x) } else { sign(a.id - c.id) } });
        stores.sort_by(|a, c| sign(a.0.unwrap_or(-1.0) - c.0.unwrap_or(-1.0)));
        let mut figs: Vec<Option<Fig>> = Vec::new();
        let mut layout_of: Vec<Option<f64>> = Vec::new();
        let mut main_at: std::collections::HashMap<i64, usize> = std::collections::HashMap::new();   // main_data の記録の位置 → figs の番号
        let mut mains = 0;
        for &(layout, at, vl, bl) in &stores {
            if layout.is_none() { mains += 1; }
            for (o, g) in figures_at(&d[at..at + vl], &d[at + vl..at + vl + bl], lim) { if layout.is_none() { main_at.insert(o, figs.len()); } figs.push(Some(g)); layout_of.push(layout); }
        }
        // 【追加 0.12581】本文の図形は FDMIndex の位置で結ぶ (同じ大きさの図形が並ぶと、大きさだけでは入れ替わった)。当てはまらない文書は下の前の結び方
        let mut done: Vec<usize> = Vec::new();   // FDMIndex で結んだ枠 (渡した並びの何番目)
        if let Some(by) = &by && mains == 1 {
            let order: Vec<(usize, f64, f64, f64, f64)> = by.order.iter().filter_map(|&(k, x, y)| frames.get(k).filter(|f| f.kind == 4.0).map(|f| (k, x, y, f.w, f.h))).collect();
            if order.len() == by.order.len() && let Some(pick) = index_match(by.index, &order, &main_at) {
                for (n, gi) in pick.iter().enumerate() {
                    let (k, _, _, w, h) = order[n];
                    done.push(k);
                    let Some(g) = gi.and_then(|i| figs[i].take()) else { continue };
                    let use_alt = !(near(g.w as f64, w) && near(g.h as f64, h)) && g.alt.as_ref().is_some_and(|a| near(a.0 as f64, w) && near(a.1 as f64, h));
                    out.push((k, match g.alt { Some(a) if use_alt => a.2, _ => g.svg }, None));
                }
                for i in main_at.values() { figs[*i] = None; }   // 本文の図形はここで結び終えた (残りを前の結び方に回さない)
                k4.retain(|f| !done.contains(&f.k));
            }
        }
        let same = |a: f64, c: f64| a == c || (a.is_nan() && c.is_nan());   // includes・Set は SameValueZero
        let anchored: Vec<f64> = box_anchors.iter().flat_map(|(_, ids)| ids.iter().copied()).collect();
        let mut scopes: Vec<(Option<f64>, Vec<&Fr>)> = box_anchors.iter().map(|(layout, ids)| (Some(*layout), k4.iter().copied().filter(|f| ids.iter().any(|&i| same(i, f.id))).collect())).collect();
        scopes.push((None, k4.iter().copied().filter(|f| !anchored.iter().any(|&i| same(i, f.id))).collect()));
        let mut stray: Vec<&Fr> = Vec::new();
        for (want, fr0) in scopes {
            let idx: Vec<usize> = (0..figs.len()).filter(|&i| figs[i].is_some() && layout_of[i] == want).collect();
            let fr: Vec<&Fr> = if want.is_none() { let mut x = fr0; x.append(&mut stray); x } else { fr0 };
            if idx.is_empty() { stray.extend(fr); continue; }
            let picked = match_figures(&fr, &idx, &figs);
            for (k, f) in fr.iter().enumerate() {
                let Some((gi, use_alt)) = picked[k] else { if want.is_some() { stray.push(f); } continue };
                let Some(g) = figs[gi].take() else { if want.is_some() { stray.push(f); } continue };
                out.push((f.k, match g.alt { Some(a) if use_alt => a.2, _ => g.svg }, layout_of[gi]));
            }
        }
    }
    out
}


/// 【追加 0.18071】/FigureData/ExpandData の図形の中の字 (6016。長さは +4 の u32、数は BE、単位は 1/40 mm)。+8 外形、+38 回転 (度、時計回り)、+52 字の大きさ。
/// 字の並びは 000D + UTF-16BE の字 + 000D 000D。1 字の記録 (長さ 600) は +204 が色。字は外形の中央に置く
fn expand_text(b: &B, o: i64, ln: i64, out: &mut Out) {
    if ln < 60 || o + ln > b.len() { return; }
    let (Some(x1), Some(y1), Some(x2), Some(y2), Some(rot), Some(size)) = (b.bei(o + 8), b.bei(o + 12), b.bei(o + 16), b.bei(o + 20), b.be16(o + 38), b.be16(o + 52)) else { return };
    if size == 0 { return; }
    let mut p = (ln - 4) & !1;
    while p >= 56 && !(b.be16(o + p) == Some(0x0d) && b.be16(o + p + 2) == Some(0x0d)) { p -= 2; }
    let mut q = p - 2;
    while q >= 54 && b.be16(o + q) != Some(0x0d) { q -= 2; }
    if p < 56 || q < 54 || p - q - 2 > 2000 { return; }
    let units: Vec<u16> = (q + 2..p).step_by(2).filter_map(|k| b.be16(o + k).map(|v| v as u16)).collect();
    let mut body = String::new();
    for c in char::decode_utf16(units).filter_map(|c| c.ok()) { if (c as u32) >= 0x20 { let _ = write!(body, "&#x{:x};", c as u32); } }
    if body.is_empty() { return; }
    let (cx, cy) = (js_to_fixed((x1 + x2) as f64 / 2.0, 1), js_to_fixed((y1 + y2) as f64 / 2.0, 1));
    let turn = if rot % 360 != 0 { format!(" transform=\"rotate({} {cx} {cy})\"", rot % 360) } else { String::new() };
    let color = if ln == 600 { b.bgr(o + 204) } else { "#000000".to_string() };
    let _ = write!(out.s, "<text x=\"{cx}\" y=\"{cy}\" font-size=\"{size}\" font-family=\"'MS Mincho','Yu Mincho','Hiragino Mincho ProN',serif\" fill=\"{color}\" text-anchor=\"middle\" dominant-baseline=\"central\" xml:space=\"preserve\"{turn}>{body}</text>");
    out.cmds += 1;
}

/// 【追加 0.18071】ExpandData の組 (600b) 1 つを描く。子の字 (6016) はここで、ほかの子は図形と同じに描く
fn expand_group(b: &B, o: i64, out: &mut Out) {
    let (Some(ln), Some(n)) = (b.be16(o + 4), b.be16(o + 6)) else { return };
    if ln < 8 || o + ln > b.len() || b.le16(o + 2).map(|t| t & 0xfcff) != Some(0x600b) { return; }
    for k in 0..n & 0x7fff {
        let Some(c) = b.be16(o + 52 + 2 * k) else { break };
        if out.full() { break; }
        if c == 0 || o + c + 8 > o + ln { continue; }
        if b.le16(o + c + 2).map(|t| t & 0xfcff) == Some(0x6016) { expand_text(b, o + c, b.bei(o + c + 4).unwrap_or(0).min(ln - c), out); } else { figure_rec(b, o + c, 1, out); }
    }
}

/// 【jtd_expand_figs】/FigureData/ExpandData の FDMVector (data) と FDMIndex (index) → [[用紙 (0 から), x, y, 幅, 高さ (mm、本文の左上から), svg], …] の JSON。
/// FDMIndex は本文の図形と同じ (BE): +4 用紙の数 M、+8 から 6 バイト × M (用紙の始まり u32・図形の数 u16)、続けて 22 バイト × 図形の数 (+0 記録の位置 (用紙の始まりから))。
/// 座標は 1/40 mm で、本文の左上が (-16384, -16384)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_expand_figs(data: *const u8, len: usize, index: *const u8, il: usize, lim: *const u8) -> u32 { unsafe {
    let (b, x, lim) = (B(bytes(data, len)), B(bytes(index, il)), lim_of(&lims(lim)));
    let mut o = String::from("[");
    let m = x.be16(4).unwrap_or(0);
    let (mut item, mut count, mut chars) = (8 + 6 * m, 0, 0);
    'pages: for page in 0..m {
        let (Some(start), Some(n)) = (x.bei(8 + 6 * page), x.be16(12 + 6 * page)) else { break };
        for _ in 0..n {
            let Some(rel) = x.bei(item) else { break 'pages };
            item += 22;
            let at = start + rel;
            if start < 0 || rel < 0 || at + 8 > b.len() { continue; }
            if count >= lim.figures || chars > lim.chars { break 'pages; }
            let Some([x1, y1, x2, y2]) = figure_box(&b, at) else { continue };
            let (w, h) = (1.max(x2 - x1), 1.max(y2 - y1));
            if w >= lim.side || h >= lim.side { continue; }
            let mut out = Out { s: String::new(), cmds: 0, ids: 0, bm: &[], lim, hana: false, scale: 1.0 };
            expand_group(&b, at, &mut out);
            if out.s.is_empty() { continue; }
            let (vx, vy, vw, vh) = (x1 - 20, y1 - 20, w + 40, h + 40);
            let svg = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{vx} {vy} {vw} {vh}\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\">{}</svg>", 1.max(vw / 4), 1.max(vh / 4), out.s);
            chars += svg.len();
            if count > 0 { o.push(','); }
            count += 1;
            let _ = write!(o, "[{page},{},{},{},{},", (vx + 16384) as f64 / 40.0, (vy + 16384) as f64 / 40.0, vw as f64 / 40.0, vh as f64 / 40.0);
            json_str(&mut o, &svg);
            o.push(']');
        }
    }
    o.push(']');
    set_result(o.into_bytes());
    1
}}
