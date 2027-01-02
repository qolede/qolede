//! 【追加 0.10990】地図の KML・GML・TopoJSON を GeoJSON の形にする所 (src/app/formats/geo/geo-map.ts の GeoMap.fromKml・fromGml・fromTopoJson・
//! planeOfSrs・overlayCorners と GEO_SRS の見分けから移した。0.10989 の TypeScript は tests/unit/ref/geo-10990/geo-map.ts)。
//!
//! XML は xml.rs で読む (DOMParser を使わない。壊れた XML は「XML として読み取れません」)。TopoJSON は gltf_read.rs の JS の値の世界で
//! JSON.parse と同じに読み、値の決まり (typeof・Array.isArray・Number()・~i・Object.entries・{...物}) を写す。
//! 結果は JSON (Conv の形) で返す。座標の NaN は null と書いて印を立て (OUT_F64[0] = 1)、JS が座標の所だけ NaN に戻す。
//! ±Infinity は 1e999 (JSON.parse で ±Infinity)、-0 は -0。三角関数は JS の Math を import する。

use crate::cad::common::acis::{cos, sin};
use crate::geo::cs_name::{nfkc, utf16_str};
use crate::mesh::gltf_read::{nullish, to_int32, truthy, Js, V};
use crate::base::xml::{self, eq, js_number, js_ws, trim, Doc};

type P = [f64; 2];   // 点 (経度・緯度か、平面の座標)
const GC_DEPTH: usize = 32;
const GX_NS: &str = "http://www.google.com/kml/ext/2.2";
const GML32: &str = "http://www.opengis.net/gml/3.2";
const PI: f64 = std::f64::consts::PI;

fn u(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // &str を UTF-16 の列にする
fn ci(c: u16, a: u8) -> bool { c < 128 && (c as u8).eq_ignore_ascii_case(&a) }   // 大小の字を問わず ASCII の a か
/// s[i..] が w (英字は大小を問わない) で始まるか
fn ci_at(s: &[u16], i: usize, w: &str) -> bool { i + w.len() <= s.len() && w.bytes().enumerate().all(|(k, b)| ci(s[i + k], b)) }
fn at(s: &[u16], i: usize, w: &str) -> bool { let mut k = i; for c in w.encode_utf16() { if s.get(k) != Some(&c) { return false; } k += 1; } k <= s.len() }   // s の位置 i が w と一致するか
fn ci_has(s: &[u16], w: &str) -> bool { (0..=s.len()).any(|i| ci_at(s, i, w)) }   // s の中に w が (大文字小文字を区別せず) あるか
fn dig(c: u16) -> bool { (0x30..=0x39).contains(&c) }   // ASCII の数字か
fn word(c: u16) -> bool { dig(c) || (0x41..=0x5A).contains(&c) || (0x61..=0x7A).contains(&c) || c == 0x5F }   // 英数字か下線か
fn run(s: &[u16], i: usize, f: impl Fn(u16) -> bool) -> usize { let mut j = i; while j < s.len() && f(s[j]) { j += 1; } j }   // 位置 i から f に合う字が続く終わり
/// 数を JS の toLocaleString('ja-JP') に (0 以上の整数)
fn loc(n: usize) -> String {
    let d = n.to_string();
    let mut o = String::new();
    for (i, c) in d.chars().enumerate() { if i > 0 && (d.len() - i).is_multiple_of(3) { o.push(','); } o.push(c); }
    o
}

// ---- 座標系の名前 -------------------------------------------------------------------------------
fn nfkc16(s: &[u16]) -> Vec<u16> { nfkc(&utf16_str(s)).into_iter().collect::<String>().encode_utf16().collect() }   // NFKC にそろえる (UTF-16)
/// /EPSG(?:\/\d+\/|:[\d.]+:|[^0-9]{0,12})(\d{4,5})\b/i の頭の後ろ (EPSG の後ろの位置 i) から、番号の始まりの候補
fn epsg_after(s: &[u16], i: usize) -> Vec<usize> {
    let mut c = Vec::new();
    // \/\d+\/
    if s.get(i) == Some(&0x2F) { let j = run(s, i + 1, dig); if j > i + 1 && s.get(j) == Some(&0x2F) { c.push(j + 1); } }
    // :[\d.]+:
    if s.get(i) == Some(&0x3A) { let j = run(s, i + 1, |x| dig(x) || x == 0x2E); if j > i + 1 && s.get(j) == Some(&0x3A) { c.push(j + 1); } }
    // [^0-9]{0,12} (欲張り。次が数字の所だけが候補)
    let j = run(s, i, |x| !dig(x));
    if j - i <= 12 { c.push(j); }
    c
}
/// (\d{4,5})\b を at で読めれば、その数字
fn digits45(s: &[u16], k: usize) -> Option<&[u16]> {
    let e = run(s, k, dig);
    for n in [5usize, 4] { if e - k >= n && !s.get(k + n).is_some_and(|&c| word(c)) { return Some(&s[k..k + n]); } }
    None
}
fn epsg_code(s: &[u16]) -> Option<Vec<u16>> {   // 文字から EPSG の番号を取り出す (無ければ None)
    for i in 0..s.len() {
        if !ci_at(s, i, "EPSG") { continue; }
        for k in epsg_after(s, i + 4) { if let Some(d) = digits45(s, k) { return Some(d.to_vec()); } }
    }
    // /^\s*(\d{4,5})\s*$/
    let t = trim(s);
    if (4..=5).contains(&t.len()) && t.iter().all(|&c| dig(c)) { return Some(t.to_vec()); }
    None
}
/// planeOfSrs: 平面直角なら Some((系, 旧日本測地系か))、経緯度などなら None
pub(crate) fn plane_of_srs(srs: &[u16]) -> Option<(Option<f64>, bool)> {
    let s = nfkc16(srs);
    if let Some(code) = epsg_code(&s) {
        let (zone, datum) = crate::geo::cs_name::info(&[], &[], &[], &[], &code);
        return zone.map(|z| (Some(z), datum == 1.0));
    }
    // /\.pr(?:\.|\b)\s*(\d{1,2})?/i
    for i in 0..s.len() {
        if !(s[i] == 0x2E && ci_at(&s, i + 1, "pr")) { continue; }
        let mut j = i + 3;
        if s.get(j) == Some(&0x2E) { j += 1; } else if s.get(j).is_some_and(|&c| word(c)) { continue; }
        j = run(&s, j, js_ws);
        let e = run(&s, j, dig).min(j + 2);
        let z = if e > j { js_number(&s[j..e]) } else { f64::NAN };
        return Some((if (1.0..=19.0).contains(&z) { Some(z) } else { None }, false));
    }
    // /(?:^|[\s/])(\d{1,2}|[IVX]+)\s*\(\s*[XY]\s*,\s*[XY]\s*\)/i
    let ivx = |c: u16| ci(c, b'I') || ci(c, b'V') || ci(c, b'X');
    let xy = |c: u16| ci(c, b'X') || ci(c, b'Y');
    let tail = |mut j: usize| -> bool {
        j = run(&s, j, js_ws); if s.get(j) != Some(&0x28) { return false; } j = run(&s, j + 1, js_ws);
        if !s.get(j).is_some_and(|&c| xy(c)) { return false; } j = run(&s, j + 1, js_ws);
        if s.get(j) != Some(&0x2C) { return false; } j = run(&s, j + 1, js_ws);
        if !s.get(j).is_some_and(|&c| xy(c)) { return false; } j = run(&s, j + 1, js_ws);
        s.get(j) == Some(&0x29)
    };
    let group = |k: usize| -> Option<Vec<u16>> {
        let e = run(&s, k, dig);
        for n in [2usize, 1] { if e - k >= n && tail(k + n) { return Some(s[k..k + n].to_vec()); } }
        let e = run(&s, k, ivx);
        if e > k && tail(e) { return Some(s[k..e].to_vec()); }
        None
    };
    for i in 0..=s.len() {
        let mut starts = Vec::new();
        if i == 0 { starts.push(0); }
        if i < s.len() && (js_ws(s[i]) || s[i] == 0x2F) { starts.push(i + 1); }
        for k in starts { if let Some(g) = group(k) { return Some((crate::geo::cs_name::info(&[], &[], &[], &g, &[]).0, false)); } }
    }
    // /Plane Rectangular|平面直角|第\s*(\d+|[IVX]+)\s*(座標)?系/i
    let dai = (0..s.len()).any(|i| {
        if !at(&s, i, "第") { return false; }
        let k = run(&s, i + 1, js_ws);
        let e = { let d = run(&s, k, dig); if d > k { d } else { run(&s, k, ivx) } };
        if e == k { return false; }
        let j = run(&s, e, js_ws);
        (at(&s, j, "座標") && at(&s, j + 2, "系")) || at(&s, j, "系")
    });
    if ci_has(&s, "Plane Rectangular") || (0..s.len()).any(|i| at(&s, i, "平面直角")) || dai {
        let zone = crate::geo::cs_name::info(&s, &[], &[], &[], &[]).0;
        let tokyo = ci_has(&s, "tokyo") || (0..s.len()).any(|i| at(&s, i, "旧日本測地系"));
        return Some((zone, tokyo));
    }
    None
}
const GEO_CODES: [&str; 7] = ["4326", "4979", "4258", "4612", "6667", "6668", "6697"];
/// GEO_SRS.test(NFKC の名前): 知っている経緯度の座標系か
pub(crate) fn geo_srs(srs: &[u16]) -> bool {
    let s = nfkc16(srs);
    let code4 = |k: usize| k + 4 <= s.len() && GEO_CODES.iter().any(|c| at(&s, k, c)) && !s.get(k + 4).is_some_and(|&c| word(c));
    for i in 0..=s.len() {
        // CRS:?84
        if ci_at(&s, i, "CRS") { let j = if s.get(i + 3) == Some(&0x3A) { i + 4 } else { i + 3 }; if at(&s, j, "84") { return true; } }
        if ci_at(&s, i, "EPSG") && epsg_after(&s, i + 4).into_iter().any(code4) { return true; }
        // JGD\s*20(00|11|24)
        if ci_at(&s, i, "JGD") { let j = run(&s, i + 3, js_ws); if at(&s, j, "2000") || at(&s, j, "2011") || at(&s, j, "2024") { return true; } }
        if ci_at(&s, i, "fguid") { return true; }
    }
    let t = trim(&s);
    t.len() == 4 && GEO_CODES.iter().any(|c| eq(t, c))
}
/// 座標系の名前の見分け → OUT_F64 [平面直角か, 系 (無ければ NaN), 旧日本測地系か, 知っている経緯度か]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geo_srs_kind(t: *const u16, n: usize) { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(t, n) };
    let p = plane_of_srs(s);
    crate::OUT_F64 = vec![if p.is_some() { 1.0 } else { 0.0 }, p.and_then(|x| x.0).unwrap_or(f64::NAN), if p.is_some_and(|x| x.1) { 1.0 } else { 0.0 }, if geo_srs(s) { 1.0 } else { 0.0 }];
}}

// ---- 書き出し -----------------------------------------------------------------------------------
struct W { o: String, nan: bool }   // JSON を書く道具 (nan は数でない座標があったか)
impl W {
    fn num(&mut self, x: f64) {   // 数を JSON に足す (NaN は null で印を付け、無限大は 1e999)
        if x.is_nan() { self.o.push_str("null"); self.nan = true; }
        else if x.is_infinite() { self.o.push_str(if x > 0.0 { "1e999" } else { "-1e999" }); }
        else { crate::base::jsutil::json_num_push(&mut self.o, x); }
    }
    fn s(&mut self, t: &[u16]) { xml::json_str(&mut self.o, t); }   // 文字を JSON の引用符つきで足す
    fn raw(&mut self, t: &str) { self.o.push_str(t); }   // 文字をそのまま足す
    fn pt(&mut self, p: &P) { self.raw("["); self.num(p[0]); self.raw(","); self.num(p[1]); self.raw("]"); }   // 点を [x,y] で足す
    fn line(&mut self, l: &[P]) { self.raw("["); for (i, p) in l.iter().enumerate() { if i > 0 { self.raw(","); } self.pt(p); } self.raw("]"); }   // 点の並びを [[x,y],…] で足す
    fn rings(&mut self, r: &[Vec<P>]) { self.raw("["); for (i, l) in r.iter().enumerate() { if i > 0 { self.raw(","); } self.line(l); } self.raw("]"); }   // 輪の並びを足す
    fn geom(&mut self, g: Option<&G>) {   // 図形 g を GeoJSON の geometry (Point・LineString・Polygon・Multi… ・GeometryCollection) の文字にして出力に足す (None は null)
        match g {
            None => self.raw("null"),
            Some(G::Pt(p)) => { self.raw("{\"type\":\"Point\",\"coordinates\":"); self.pt(p); self.raw("}"); }
            Some(G::Line(l)) => { self.raw("{\"type\":\"LineString\",\"coordinates\":"); self.line(l); self.raw("}"); }
            Some(G::Poly(r)) => { self.raw("{\"type\":\"Polygon\",\"coordinates\":"); self.rings(r); self.raw("}"); }
            Some(G::MPt(l)) => { self.raw("{\"type\":\"MultiPoint\",\"coordinates\":"); self.line(l); self.raw("}"); }
            Some(G::MLine(r)) => { self.raw("{\"type\":\"MultiLineString\",\"coordinates\":"); self.rings(r); self.raw("}"); }
            Some(G::MPoly(m)) => {
                self.raw("{\"type\":\"MultiPolygon\",\"coordinates\":[");
                for (i, r) in m.iter().enumerate() { if i > 0 { self.raw(","); } self.rings(r); }
                self.raw("]}");
            }
            Some(G::Coll(v)) => {
                self.raw("{\"type\":\"GeometryCollection\",\"geometries\":[");
                for (i, x) in v.iter().enumerate() { if i > 0 { self.raw(","); } self.geom(Some(x)); }
                self.raw("]}");
            }
        }
    }
    fn notes(&mut self, n: &[String]) { self.raw("\"notes\":["); for (i, x) in n.iter().enumerate() { if i > 0 { self.raw(","); } self.s(&u(x)); } self.raw("]"); }   // 注意書きの並びを "notes":[…] で足す
    /// 属性 (鍵と値の文字。__proto__ は JS の代入が何もしないので書かない。同じ鍵は JSON.parse が先の場所・後の値にする)
    fn props(&mut self, p: &[(Vec<u16>, Vec<u16>)]) {
        self.raw("{");
        let mut first = true;
        for (k, v) in p { if eq(k, "__proto__") { continue; } if !first { self.raw(","); } first = false; self.s(k); self.raw(":"); self.s(v); }
        self.raw("}");
    }
    fn finish(self) {   // NaN があったかを OUT_F64 に、JSON を結果に出して終える
        unsafe { crate::OUT_F64 = vec![if self.nan { 1.0 } else { 0.0 }]; }
        crate::set_result(self.o.into_bytes());
    }
}
enum G { Pt(P), Line(Vec<P>), Poly(Vec<Vec<P>>), MPt(Vec<P>), MLine(Vec<Vec<P>>), MPoly(Vec<Vec<Vec<P>>>), Coll(Vec<G>) }
fn bad_xml() {   // XML として読めないときのエラーを出す
    let mut w = W { o: String::from("{\"err\":\"XML として読み取れません\"}"), nan: false };
    w.o.shrink_to_fit();
    w.finish();
}

// ---- XML の木 (DOM の localName・children・getElementsByTagName('*') に当たるもの) ------------------
struct X<'a> { d: &'a Doc, order: Vec<usize>, pos: Vec<usize>, end: Vec<usize> }   // XML の要素を文書の順に並べた索引 (要素ごとの始まりと終わり)
impl<'a> X<'a> {
    fn new(d: &'a Doc) -> X<'a> {   // XML の要素を文書の順 (前順) に並べ、各要素の開始位置と終わりの位置を求めて X を作る
        let n = d.els.len();
        let mut x = X { d, order: Vec::with_capacity(n), pos: vec![0; n], end: vec![0; n] };
        if let Some(r) = d.root {
            // 前順 (文書の順)
            let mut st: Vec<(usize, usize)> = vec![(r, 0)];
            x.pos[r] = 0; x.order.push(r);
            loop {
                let Some(top) = st.last_mut() else { break };
                let e = top.0;
                let kids = &d.els[e].kids;
                let mut next = None;
                while top.1 < kids.len() { let c = &kids[top.1]; top.1 += 1; if let xml::Child::E(c) = c { next = Some(*c); break; } }
                match next {
                    Some(c) => { x.pos[c] = x.order.len(); x.order.push(c); st.push((c, 0)); }
                    None => { x.end[e] = x.order.len(); st.pop(); }
                }
            }
        }
        x
    }
    fn local(&self, e: usize) -> &[u16] { &self.d.els[e].local }   // 要素 e の局所名
    fn is(&self, e: usize, n: &str) -> bool { eq(self.local(e), n) }   // 要素 e の局所名が n か
    fn ns_is(&self, e: usize, ns: &str) -> bool { self.d.els[e].ns.is_some_and(|i| eq(&self.d.nss[i], ns)) }   // 要素 e の名前空間が ns か
    fn parent(&self, e: usize) -> Option<usize> { self.d.els[e].parent }   // 要素 e の親
    fn children(&self, e: usize) -> Vec<usize> { self.d.kids(Some(e), None) }   // 要素 e の子の要素
    fn kids(&self, e: usize, n: &str) -> Vec<usize> { self.d.kids(Some(e), Some(n)) }   // 要素 e の子のうち名前 n のもの
    fn kid(&self, e: usize, n: &str) -> Option<usize> { self.d.kid(Some(e), n) }   // 要素 e の直下の子 n
    /// 子孫 (自分は含まない。文書の順)
    fn desc(&self, e: usize) -> &[usize] { &self.order[self.pos[e] + 1..self.end[e]] }
    /// 文書の全部の要素
    fn all(&self) -> &[usize] { &self.order }
    fn by_local(&self, e: Option<usize>, n: &str) -> Vec<usize> {   // 要素 e の子孫 (None なら全体) から局所名 n のものを集める
        let l = match e { Some(e) => self.desc(e), None => self.all() };
        l.iter().copied().filter(|&x| self.is(x, n)).collect()
    }
    fn first_deep(&self, e: usize, n: &str) -> Option<usize> { self.desc(e).iter().copied().find(|&x| self.is(x, n)) }   // 要素 e の子孫から局所名 n の最初のもの
    fn text_of(&self, e: Option<usize>) -> Vec<u16> { match e { Some(e) => trim(&self.d.text(e)).to_vec(), None => Vec::new() } }   // 要素 e の文字 (前後の空白を除く。None なら空)
    fn attr(&self, e: usize, q: &str) -> Option<&[u16]> { self.d.attr(e, &u(q)) }   // 要素 e の属性 q の値
    fn attr_nz(&self, e: usize, q: &str) -> Option<&[u16]> { self.attr(e, q).filter(|v| !v.is_empty()) }   // 要素 e の属性 q の値 (空なら None)
}
fn zero_or_false(t: &[u16]) -> bool { let t = trim(t); eq(t, "0") || (t.len() == 5 && ci_at(t, 0, "false")) }   // 0 か false か (前後の空白は除く)
/// JS の s.split(/\s+/)
fn split_ws(t: &[u16]) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let (mut i, mut a) = (0, 0);
    while i < t.len() {
        if js_ws(t[i]) { out.push(&t[a..i]); i = run(t, i, js_ws); a = i; } else { i += 1; }
    }
    out.push(&t[a..]);
    out
}
/// JS の s.split(sep) (sep は空でない文字)
fn split_str<'b>(t: &'b [u16], sep: &[u16]) -> Vec<&'b [u16]> {
    let mut out = Vec::new();
    let (mut i, mut a) = (0, 0);
    while i + sep.len() <= t.len() {
        if t[i..i + sep.len()] == *sep { out.push(&t[a..i]); i += sep.len(); a = i; } else { i += 1; }
    }
    out.push(&t[a..]);
    out
}

// ---- KML ----------------------------------------------------------------------------------------
/// KML の coordinates: コンマの前後の空白を詰め、空白で区切り、コンマで分けた先頭の 2 つ (空でないもの) を数に
fn kml_coords(x: &X, e: Option<usize>) -> Vec<P> {
    let t = x.text_of(e);
    let mut c: Vec<u16> = Vec::with_capacity(t.len());
    let mut i = 0;
    while i < t.len() {
        if js_ws(t[i]) {
            let j = run(&t, i, js_ws);
            if t.get(j) == Some(&0x2C) { i = j; continue; }
            c.extend_from_slice(&t[i..j]); i = j;
        } else if t[i] == 0x2C { c.push(0x2C); i = run(&t, i + 1, js_ws); }
        else { c.push(t[i]); i += 1; }
    }
    let mut out = Vec::new();
    for tok in split_ws(&c) {
        if tok.is_empty() { continue; }
        let a = split_str(tok, &[0x2C]);
        if a.len() >= 2 && !a[0].is_empty() && !a[1].is_empty() { out.push([js_number(a[0]), js_number(a[1])]); }
    }
    out
}
fn ok_lon_lat(p: &P) -> bool { p[0].is_finite() && p[1].is_finite() && p[0].abs() <= 180.0 && p[1].abs() <= 90.0 }   // 経度・緯度の範囲の中の有限の数か
/// LatLonBox の 4 隅 (overlayCorners)
pub(crate) fn overlay_corners(n: f64, s: f64, e: f64, w: f64, rot: f64) -> [P; 4] {
    let (cx, cy) = ((e + w) / 2.0, (n + s) / 2.0);
    let c0 = cos(cy * PI / 180.0);
    let k = if c0.is_nan() { f64::NAN } else if c0 > 0.01 { c0 } else { 0.01 };
    let (hx, hy) = ((e - w) / 2.0 * k, (n - s) / 2.0);
    let a = rot * PI / 180.0;
    let (c, sn) = (cos(a), sin(a));
    let f = |x: f64, y: f64| -> P { [cx + (x * c - y * sn) / k, cy + x * sn + y * c] };
    [f(-hx, -hy), f(hx, -hy), f(hx, hy), f(-hx, hy)]
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geo_overlay_corners(n: f64, s: f64, e: f64, w: f64, rot: f64) { unsafe {   // 重ね画像の北・南・東・西・回転から四隅の座標を OUT_F64 に出す
    let c = overlay_corners(n, s, e, w, rot);
    crate::OUT_F64 = c.iter().flat_map(|p| p.iter().copied()).collect();
}}
struct Kml<'a, 'b> { x: &'b X<'a>, tracks: usize, deep: usize }   // KML の図形を読む作業 (gx:Track と深すぎた入れ子の数を数える)
impl Kml<'_, '_> {
    fn geom(&mut self, g: usize, depth: usize) -> Option<G> {   // KML の図形の要素 g を G にする (Point・LineString・Polygon・MultiGeometry・gx:Track など)。入れ子が GC_DEPTH を超えたら数えて None
        if depth > GC_DEPTH { self.deep += 1; return None; }
        let x = self.x;
        let l = x.local(g);
        if eq(l, "Point") { return kml_coords(x, x.first_deep(g, "coordinates")).first().map(|p| G::Pt(*p)); }
        if eq(l, "LineString") || eq(l, "LinearRing") { return Some(G::Line(kml_coords(x, x.first_deep(g, "coordinates")))); }
        if eq(l, "Polygon") {
            let mut b = x.kids(g, "outerBoundaryIs"); b.extend(x.kids(g, "innerBoundaryIs"));
            return Some(G::Poly(b.into_iter().map(|e| kml_coords(x, x.first_deep(e, "coordinates"))).collect()));
        }
        if eq(l, "MultiGeometry") { return Some(G::Coll(x.children(g).into_iter().filter_map(|c| self.geom(c, depth + 1)).collect())); }
        if eq(l, "Track") {
            if !x.ns_is(g, GX_NS) { return None; }
            let c: Vec<P> = x.kids(g, "coord").into_iter().map(|e| split_ws(&x.text_of(Some(e))).into_iter().map(js_number).collect::<Vec<f64>>())
                .filter(|a| a.len() >= 2 && a[0].is_finite() && a[1].is_finite()).map(|a| [a[0], a[1]]).collect();
            self.tracks += 1;
            return Some(if c.len() == 1 { G::Pt(c[0]) } else { G::Line(c) });
        }
        if eq(l, "MultiTrack") {
            if !x.ns_is(g, GX_NS) { return None; }
            return Some(G::Coll(x.children(g).into_iter().filter_map(|c| self.geom(c, depth + 1)).collect()));
        }
        None
    }
}
struct KColor { css: Vec<u16>, a: f64 }
fn kml_color(x: &X, e: Option<usize>) -> Option<KColor> {   // KML の色 (aabbggrr の 8 桁) を CSS の色と透明度にする (不正なら None)
    let t = x.text_of(e);
    if !(t.len() == 8 && t.iter().all(|&c| c < 128 && (c as u8).is_ascii_hexdigit())) { return None; }
    let mut css = vec![0x23];
    css.extend_from_slice(&t[6..8]); css.extend_from_slice(&t[4..6]); css.extend_from_slice(&t[2..4]);
    let h = |c: u16| (c as u8 as char).to_digit(16).unwrap() as f64;
    Some(KColor { css, a: (h(t[0]) * 16.0 + h(t[1])) / 255.0 })
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geo_kml(t: *const u16, n: usize) { unsafe {   // KML を読んで GeoJSON の形の結果にする。Placemark の図形・名前・説明・GroundOverlay (重ねる画像の四隅) を集める。XML が壊れていれば知らせる
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(t, n) };
    let d = xml::parse(s);
    if d.broken || d.root.is_none() { return bad_xml(); }
    let x = X::new(&d);
    let mut k = Kml { x: &x, tracks: 0, deep: 0 };
    let mut bad_overlay = 0usize;
    // 表示の指定 (visibility)
    let mut hidden_set = vec![false; d.els.len()];
    {
        let mut seen = vec![false; d.els.len()];
        for v in x.by_local(None, "visibility") {
            let Some(p) = x.parent(v) else { continue };
            if seen[p] { continue; }
            seen[p] = true;
            if zero_or_false(&x.text_of(Some(v))) { hidden_set[p] = true; }
        }
    }
    let hidden = |e: usize| { let mut c = Some(e); while let Some(z) = c { if hidden_set[z] { return true; } c = x.parent(z); } false };
    // 描き方
    let mut styles: std::collections::HashMap<Vec<u16>, usize> = std::collections::HashMap::new();   // 0.14101 様式が多い KML で番号ごとの探し直しをしない (同じ id は後の物)
    for st in x.by_local(None, "Style") { if let Some(id) = x.attr_nz(st, "id") { styles.insert(id.to_vec(), st); } }
    let normal_pair = |sm: usize| x.kids(sm, "Pair").into_iter().find(|&pr| eq(&x.text_of(x.kid(pr, "key")), "normal"));
    let mut maps: std::collections::HashMap<Vec<u16>, usize> = std::collections::HashMap::new();
    for sm in x.by_local(None, "StyleMap") {
        if let Some(id) = x.attr_nz(sm, "id") && let Some(pr) = normal_pair(sm) { maps.insert(id.to_vec(), pr); }
    }
    // 地物に当たる Style の並び (前ほど強い)。中に書いた指定は共有の指定 (styleUrl) の同じ項目より先 (KML 2.2 の Style)。
    // StyleMap の normal の組は、中の Style か styleUrl
    let follow = |mut uu: Vec<u16>, v: &mut Vec<usize>| {
        for _ in 0..3 {
            if uu.first() != Some(&0x23) { break; }
            let id = &uu[1..];
            if let Some(&e) = styles.get(id) { v.push(e); break; }
            let Some(&pr) = maps.get(id) else { break };
            if let Some(i) = x.kid(pr, "Style") { v.push(i); }
            uu = x.text_of(x.kid(pr, "styleUrl"));
        }
    };
    let styles_of = |pm: usize| -> Vec<usize> {
        let mut v: Vec<usize> = x.kid(pm, "Style").into_iter().collect();
        if let Some(pr) = x.kid(pm, "StyleMap").and_then(normal_pair) {
            if let Some(i) = x.kid(pr, "Style") { v.push(i); }
            follow(x.text_of(x.kid(pr, "styleUrl")), &mut v);
        }
        follow(x.text_of(x.kid(pm, "styleUrl")), &mut v);
        v
    };
    let mut w = W { o: String::from("{\"features\":["), nan: false };
    let mut hidden_n = 0usize;
    let mut nf = 0usize;
    for pm in x.by_local(None, "Placemark") {
        if hidden(pm) { hidden_n += 1; continue; }
        let mut props: Vec<(Vec<u16>, Vec<u16>)> = Vec::new();
        if let Some(nm) = x.kid(pm, "name") { props.push((u("名前"), x.text_of(Some(nm)))); }
        if let Some(ds) = x.kid(pm, "description") { props.push((u("説明"), x.text_of(Some(ds)))); }
        let nm_of = |e: usize| x.attr_nz(e, "name").map_or_else(|| u("?"), |v| v.to_vec());
        for e in x.by_local(Some(pm), "Data") { props.push((nm_of(e), x.text_of(x.first_deep(e, "value")))); }
        for e in x.by_local(Some(pm), "SimpleData") { props.push((nm_of(e), x.text_of(Some(e)))); }
        let gs: Vec<Option<G>> = x.children(pm).into_iter().map(|c| k.geom(c, 0)).collect();
        let g = gs.into_iter().flatten().next();
        if nf > 0 { w.raw(","); }
        nf += 1;
        w.raw("{\"type\":\"Feature\",\"properties\":"); w.props(&props); w.raw(",\"geometry\":"); w.geom(g.as_ref());
        // featStyle
        let sts = styles_of(pm);
        if !sts.is_empty() {
            let mut o = String::new();
            let add = |o: &mut String, k: &str| { if !o.is_empty() { o.push(','); } o.push('"'); o.push_str(k); o.push_str("\":"); };
            // 項目ごとに、並びの前の Style から
            let item = |group: &str, name: &str| sts.iter().find_map(|&st| x.kid(st, group).and_then(|g| x.kid(g, name)));
            if let Some(f) = item("PolyStyle", "fill") { add(&mut o, "fill"); o.push_str(if zero_or_false(&x.text_of(Some(f))) { "false" } else { "true" }); }
            if let Some(f) = item("PolyStyle", "outline") { add(&mut o, "stroke"); o.push_str(if zero_or_false(&x.text_of(Some(f))) { "false" } else { "true" }); }
            if let Some(c) = kml_color(&x, item("PolyStyle", "color")) { add(&mut o, "fillColor"); xml::json_str(&mut o, &c.css); add(&mut o, "fillOpacity"); crate::base::jsutil::json_num_push(&mut o, c.a); }
            if let Some(c) = kml_color(&x, item("LineStyle", "color")) { add(&mut o, "color"); xml::json_str(&mut o, &c.css); add(&mut o, "opacity"); crate::base::jsutil::json_num_push(&mut o, c.a); }
            let wd = js_number(&x.text_of(item("LineStyle", "width")));
            if wd > 0.0 { add(&mut o, "weight"); if wd.is_infinite() { o.push_str("1e999"); } else { crate::base::jsutil::json_num_push(&mut o, wd); } }
            if !o.is_empty() { w.raw(",\"style\":{"); w.raw(&o); w.raw("}"); }
        }
        w.raw("}");
    }
    w.raw("],");
    // GroundOverlay
    struct Ov { href: Vec<u16>, corners: Vec<P>, opacity: f64, name: Vec<u16>, quad: bool, order: f64 }
    let mut ovs: Vec<Ov> = Vec::new();
    for go in x.by_local(None, "GroundOverlay") {
        if hidden(go) { hidden_n += 1; continue; }
        let icon = x.kid(go, "Icon");
        let href = match icon { Some(i) => x.text_of(x.kid(i, "href")), None => Vec::new() };
        let nm = x.text_of(x.kid(go, "name"));
        let col = kml_color(&x, x.kid(go, "color"));
        let order = { let v = js_number(&x.text_of(x.kid(go, "drawOrder"))); if v.is_nan() || v == 0.0 { 0.0 } else { v } };
        let mut corners: Option<Vec<P>> = None;
        let mut quad = false;
        let bx = x.kid(go, "LatLonBox");
        let q = x.by_local(Some(go), "LatLonQuad").into_iter().find(|&e| x.ns_is(e, GX_NS));
        if let Some(q) = q {
            let c = kml_coords(&x, x.first_deep(q, "coordinates"));
            if c.len() == 4 && c.iter().all(ok_lon_lat) { corners = Some(c); quad = true; }
        } else if let Some(bx) = bx {
            let num = |nm: &str| js_number(&x.text_of(x.kid(bx, nm)));
            let (nn, so, e, ww) = (num("north"), num("south"), num("east"), num("west"));
            let rot = { let r = num("rotation"); if r.is_nan() || r == 0.0 { 0.0 } else { r } };
            if [nn, so, e, ww].iter().all(|v| v.is_finite()) && nn > so && nn.abs() <= 90.0 && so.abs() <= 90.0 {
                let ee = if e < ww { e + 360.0 } else { e };
                corners = Some(overlay_corners(nn, so, ee, ww, rot).to_vec());
            }
        }
        match corners { Some(c) if !href.is_empty() => ovs.push(Ov { href, corners: c, opacity: col.map_or(1.0, |c| c.a), name: nm, quad, order }), _ => bad_overlay += 1 }
    }
    ovs.sort_by(|a, b| { let d = a.order - b.order; if d < 0.0 { std::cmp::Ordering::Less } else if d > 0.0 { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal } });
    let mut notes: Vec<String> = Vec::new();
    if hidden_n > 0 { notes.push(format!("表示しない指定 (visibility) の地物 {} 件は描いていません", loc(hidden_n))); }
    if bad_overlay > 0 { notes.push(format!("位置か画像の指定が読めない地図の画像 (GroundOverlay) {} 枚は貼っていません", loc(bad_overlay))); }
    if k.tracks > 0 { notes.push(format!("軌跡 (gx:Track) {} 本は、時刻を使わずに線で描いています", loc(k.tracks))); }
    if k.deep > 0 { notes.push(format!("図形の集まり (MultiGeometry) の入れ子が {} 段より深い所の図形 {} 個は描いていません", GC_DEPTH, loc(k.deep))); }
    w.notes(&notes);
    w.raw(",\"overlays\":[");
    for (i, o) in ovs.iter().enumerate() {
        if i > 0 { w.raw(","); }
        w.raw("{\"href\":"); w.s(&o.href); w.raw(",\"corners\":"); w.line(&o.corners);
        w.raw(",\"opacity\":"); w.num(o.opacity); w.raw(",\"name\":"); w.s(&o.name);
        w.raw(if o.quad { ",\"quad\":true" } else { ",\"quad\":false" }); w.raw(",\"order\":"); w.num(o.order); w.raw("}");
    }
    w.raw("]}");
    w.finish();
}}

// ---- GML ----------------------------------------------------------------------------------------
const GEOMS: [&str; 13] = ["Point", "LineString", "Curve", "Polygon", "Surface", "LinearRing", "MultiPoint", "MultiCurve", "MultiSurface", "MultiLineString", "MultiPolygon", "CompositeCurve", "OrientableCurve"];   // GML の図形の要素の名前
const XLINK: &str = "http://www.w3.org/1999/xlink";
const REF_DEPTH: u32 = 8;   // 参照をたどる深さの上限 (互いに指し合う壊れた文書で止まる)
struct Gml<'a, 'b> {   // GML の図形を読む作業 (座標系・座標の順・知らせに出す数)
    x: &'b X<'a>, zone: f64, swap: bool,
    zones: Vec<f64>, need: bool, tokyo: bool, outside: usize, saw_plane: bool, uneven: usize,
    unknown: Vec<Vec<u16>>, memo: Vec<(Vec<u16>, bool)>,
    ids: std::collections::HashMap<Vec<u16>, usize>,   // gml:id → 要素 (xlink:href の行き先)
    budget: usize,   // 参照をたどれる残りの回数 (同じ物を何重にも指す壊れた文書で終わらなくならないように)
    points: usize,   // つないで写せる残りの点の数 (長い曲線を何度も指す壊れた文書でメモリーを使い切らないように)
}
impl Gml<'_, '_> {
    fn srs_of(&self, e: Option<usize>) -> Vec<u16> {   // 要素 e かその祖先の srsName (無ければ空)
        let mut c = e;
        while let Some(z) = c { if let Some(s) = self.x.attr_nz(z, "srsName") { return s.to_vec(); } c = self.x.parent(z); }
        Vec::new()
    }
    fn nums(&self, e: Option<usize>) -> Vec<f64> {   // 要素 e の文字から数の並びを読む
        let t = self.x.text_of(e);
        let mut out = Vec::new();
        let sep = |c: u16| js_ws(c) || c == 0x2C;
        let mut i = 0;
        while i < t.len() { let j = run(&t, i, |c| !sep(c)); if j > i { out.push(js_number(&t[i..j])); } i = run(&t, j, sep); }
        out
    }
    fn dim_of(&self, e: usize, hint: Option<f64>) -> usize {   // 座標の次元 (2 か 3) を srsDimension から決める。要素に無ければ祖先の要素のものを探し、それも無ければ hint を使う
        let x = self.x;
        let v = match x.attr_nz(e, "srsDimension") {
            Some(v) => v.to_vec(),
            None => {
                // (e.closest('[srsDimension]') || e).getAttribute('srsDimension')
                let mut c = Some(e);
                let mut found = None;
                while let Some(z) = c { if let Some(v) = x.attr(z, "srsDimension") { found = Some(v.to_vec()); break; } c = x.parent(z); }
                found.unwrap_or_default()
            }
        };
        // Number(v ?? null) は値が無ければ 0
        let d = js_number(&v);
        let d0 = if d.is_nan() || d == 0.0 { match hint { Some(h) if !(h.is_nan() || h == 0.0) => h, _ => 2.0 } } else { d };
        if (2.0..=4.0).contains(&d0) && d0.fract() == 0.0 { d0 as usize } else { 2 }
    }
    fn pts(&mut self, el: usize, hint: Option<f64>) -> Vec<P> {   // GML の座標の要素 (posList・pos・coordinates) から点の並びを読む。軸の順 (swap) と平面直角の系 (zone) の換算を掛ける
        let x = self.x;
        let l = x.local(el);
        let self_ = if eq(l, "posList") || eq(l, "pos") || eq(l, "coordinates") { Some(el) } else { None };
        let list = if self_.is_some() { None } else { x.first_deep(el, "posList") };
        let pos_els = if self_.is_some() || list.is_some() { Vec::new() } else { x.by_local(Some(el), "pos") };
        let coord_el = if self_.is_some() || list.is_some() || !pos_els.is_empty() { None } else { x.first_deep(el, "coordinates") };
        let src = self_.or(list).or(pos_els.first().copied()).or(coord_el).unwrap_or(el);
        let srs = self.srs_of(Some(src));
        let pl0 = plane_of_srs(&srs);
        if pl0.is_some_and(|p| p.1) { self.tokyo = true; return Vec::new(); }
        let mut out: Vec<P> = Vec::new();
        let mut uneven = 0usize;
        let take = |raw: &[f64], dim: usize, out: &mut Vec<P>, uneven: &mut usize| {
            if !raw.len().is_multiple_of(dim) { *uneven += 1; }
            let mut i = 0;
            while i + 1 < raw.len() { out.push([raw[i], raw[i + 1]]); i += dim; }
        };
        let ce = if self_.is_some_and(|s| x.is(s, "coordinates")) { self_ } else if self_.is_none() && list.is_none() && pos_els.is_empty() { coord_el } else { None };
        if let Some(ce) = ce {
            let ts = x.attr_nz(ce, "ts").map_or_else(|| u(" "), |v| v.to_vec());
            let cs = x.attr_nz(ce, "cs").map_or_else(|| u(","), |v| v.to_vec());
            let dec = x.attr_nz(ce, "decimal").map_or_else(|| u("."), |v| v.to_vec());
            let txt = x.text_of(Some(ce));
            let tuples: Vec<Vec<u16>> = if ts.iter().all(|&c| js_ws(c)) { split_ws(&txt).into_iter().map(|t| t.to_vec()).collect() }
                else { split_str(&txt, &ts).into_iter().map(|t| trim(t).to_vec()).collect() };
            for tp in tuples {
                if tp.is_empty() { continue; }
                let c: Vec<f64> = split_str(&tp, &cs).into_iter().map(|p| {
                    let p = trim(p);
                    if eq(&dec, ".") { js_number(p) } else {
                        let parts = split_str(p, &dec);
                        let mut j: Vec<u16> = Vec::new();
                        for (i, q) in parts.iter().enumerate() { if i > 0 { j.push(0x2E); } j.extend_from_slice(q); }
                        js_number(&j)
                    }
                }).collect();
                if c.len() >= 2 { out.push([c[0], c[1]]); } else { uneven += 1; }
            }
        } else if !pos_els.is_empty() {
            for p in pos_els { let raw = self.nums(Some(p)); let dim = self.dim_of(p, hint); take(&raw, dim, &mut out, &mut uneven); }
        } else if let Some(s) = self_.or(list) {
            let raw = self.nums(Some(s)); let dim = self.dim_of(src, hint); take(&raw, dim, &mut out, &mut uneven);
        }
        self.uneven += uneven;
        let plane = match pl0 { Some(p) => Some(p), None => if srs.is_empty() && out.iter().any(|a| a[0].abs() > 180.0 || a[1].abs() > 180.0) { Some((None, false)) } else { None } };
        if let Some(pl) = plane {
            self.saw_plane = true;
            if let Some(z) = pl.0 && z != 0.0 && !self.zones.contains(&z) { self.zones.push(z); }
            let zone = if self.zone != 0.0 && !self.zone.is_nan() { self.zone } else { pl.0.unwrap_or(0.0) };
            if zone == 0.0 || zone.is_nan() { self.need = true; return Vec::new(); }
            let mut res = Vec::new();
            for a in out {
                let (xx, yy) = if self.swap { (a[1], a[0]) } else { (a[0], a[1]) };
                let lat = crate::geo::plane::plane_to_ll(zone, xx, yy);
                let lon = crate::geo::plane::plane_out1();
                if lat.is_finite() && lon.is_finite() && (20.0..=46.0).contains(&lat) && (122.0..=154.0).contains(&lon) { res.push([lon, lat]); } else { self.outside += 1; }
            }
            return res;
        }
        if !srs.is_empty() && !geo_srs(&srs) { if !self.unknown.contains(&srs) { self.unknown.push(srs); } return Vec::new(); }
        let lon_clear = |a: &P| (a[0].abs() > 90.0 && a[1].abs() <= 90.0) || ((122.0..=154.0).contains(&a[0]) && (20.0..=46.0).contains(&a[1]));
        let lat_clear = |a: &P| (a[0].abs() <= 90.0 && a[1].abs() > 90.0) || ((20.0..=46.0).contains(&a[0]) && (122.0..=154.0).contains(&a[1]));
        let (mut n_lon, mut n_lat) = (0usize, 0usize);
        for a in &out { if lon_clear(a) { n_lon += 1; } else if lat_clear(a) { n_lat += 1; } }
        let lat_first = if ci_has(&srs, "CRS84") { false }
            else if n_lon != n_lat { let v = n_lat > n_lon; match self.memo.iter_mut().find(|e| e.0 == srs) { Some(e) => e.1 = v, None => self.memo.push((srs.clone(), v)) } v }
            else if let Some(e) = self.memo.iter().find(|e| e.0 == srs) { e.1 }
            else { ["4326", "6668", "4612", "6697", "JGD20", "fguid"].iter().any(|w| ci_has(&srs, w)) };
        out.into_iter().map(|a| if lat_first { [a[1], a[0]] } else { a }).collect()
    }
    fn href(&self, e: usize) -> Option<usize> {   // 要素 e の xlink:href="#id" が指す要素
        let v = self.x.d.attr_ns(e, &u(XLINK), &u("href")).or_else(|| self.x.attr(e, "xlink:href"))?;
        if v.first() != Some(&0x23) { return None; }
        let id = &v[1..];
        // 国土数値情報の行政区域 (2020 年ごろ) は、gml:id が cv0_0 の曲線を #_cv0_0 で指す。そのままの名前が無いときだけ、頭の _ を外して探す
        self.ids.get(id).or_else(|| id.strip_prefix(&[0x5F]).and_then(|rest| self.ids.get(rest))).copied()
    }
    fn member(&self, m: usize) -> Option<usize> { self.href(m).or_else(|| self.x.children(m).first().copied()) }   // curveMember などの中身 (参照先か、中の要素)
    fn join(&mut self, line: &mut Vec<P>, ps: Vec<P>) { if ps.len() > self.points { self.points = 0; return; } self.points -= ps.len(); for q in ps { if line.last().is_none_or(|last| last[0] != q[0] || last[1] != q[1]) { line.push(q); } } }   // 続きの点をつなぐ (継ぎ目の同じ点は 1 つ)
    fn line_of(&mut self, c: usize, depth: u32) -> Vec<P> {   // 曲線・輪の要素の点の並び (LineString・Curve・CompositeCurve・Ring・OrientableCurve)
        let x = self.x;
        if depth > REF_DEPTH || self.budget == 0 || self.points == 0 { return Vec::new(); }
        self.budget -= 1;
        let mut line: Vec<P> = Vec::new();
        if x.is(c, "Curve") {
            let segs = x.by_local(Some(c), "segments").first().copied();
            let parts: Vec<Vec<P>> = match segs { Some(s) => x.children(s).into_iter().map(|sg| self.pts(sg, None)).collect(), None => vec![self.pts(c, None)] };
            for ps in parts { self.join(&mut line, ps); }
        } else if x.is(c, "Ring") || x.is(c, "CompositeCurve") {
            for m in x.children(c) {
                if !x.is(m, "curveMember") { continue; }
                if let Some(t) = self.member(m) { let ps = self.line_of(t, depth + 1); self.join(&mut line, ps); }
            }
        } else if x.is(c, "OrientableCurve") {
            if let Some(t) = x.children(c).into_iter().find(|&m| x.is(m, "baseCurve")).and_then(|m| self.member(m)) { line = self.line_of(t, depth + 1); }
            if x.attr(c, "orientation").is_some_and(|v| eq(v, "-")) { line.reverse(); }
        } else { return self.pts(c, None); }
        line
    }
    fn rings_of(&mut self, pg: usize) -> Vec<Vec<P>> {   // ポリゴン pg の輪 (外側と内側) を集める
        let x = self.x;
        let ring_els = |side: &str| -> Vec<usize> { x.by_local(Some(pg), side).into_iter().flat_map(|e| { let mut v = x.by_local(Some(e), "LinearRing"); v.extend(x.by_local(Some(e), "Ring")); v }).collect() };
        let (ext_r, int_r) = (ring_els("exterior"), ring_els("interior"));
        let ext: Vec<Vec<P>> = ext_r.into_iter().map(|r| self.line_of(r, 0)).collect();
        let int: Vec<Vec<P>> = int_r.into_iter().map(|r| self.line_of(r, 0)).collect();
        let any: Vec<Vec<P>> = if !ext.is_empty() { ext.into_iter().chain(int).collect() } else { x.by_local(Some(pg), "LinearRing").into_iter().map(|r| self.pts(r, None)).collect() };
        if !any.is_empty() { any } else { vec![self.pts(pg, None)] }
    }
    fn geom(&mut self, g: usize, depth: u32) -> Option<G> {   // GML の図形の要素 g を G にする (Point・LineString・Curve・Polygon・Multi… など)
        let x = self.x;
        let l = x.local(g).to_vec();
        if eq(&l, "Point") { return self.pts(g, None).first().map(|p| G::Pt(*p)); }
        if eq(&l, "LineString") || eq(&l, "LinearRing") { return Some(G::Line(self.pts(g, None))); }
        if eq(&l, "Curve") || eq(&l, "CompositeCurve") || eq(&l, "OrientableCurve") { return Some(G::Line(self.line_of(g, depth))); }
        if eq(&l, "Polygon") || eq(&l, "Surface") {
            let patches: Vec<usize> = if eq(&l, "Surface") { x.desc(g).iter().copied().filter(|&e| ["PolygonPatch", "Polygon", "Triangle", "Rectangle"].iter().any(|n| x.is(e, n))).collect() } else { Vec::new() };
            if patches.len() > 1 { return Some(G::MPoly(patches.into_iter().map(|p| self.rings_of(p)).collect())); }
            return Some(G::Poly(self.rings_of(patches.first().copied().unwrap_or(g))));
        }
        // Multi…: 中の図形と、xlink:href で指す図形 (ほかの図形の中のものは除く)
        let nested = |c: usize| { let mut p = x.parent(c); while let Some(z) = p { if z == g { break; } if ["Polygon", "Surface", "CompositeCurve", "OrientableCurve"].iter().any(|n| x.is(z, n)) { return true; } p = x.parent(z); } false };
        let is_part = |c: usize| ["Point", "LineString", "Curve", "Polygon", "Surface", "CompositeCurve", "OrientableCurve"].iter().any(|n| x.is(c, n));
        let inner: Vec<usize> = x.desc(g).iter().copied().filter_map(|c| {
            if nested(c) { return None; }
            if is_part(c) { return Some(c); }
            if ["curveMember", "surfaceMember", "pointMember"].iter().any(|n| x.is(c, n)) { return self.href(c).filter(|&t| is_part(t)); }
            None
        }).collect();
        if depth > REF_DEPTH { return None; }
        Some(G::Coll(inner.into_iter().filter_map(|c| self.geom(c, depth + 1)).collect()))
    }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geo_gml(t: *const u16, n: usize, zone: f64, swap: u32) { unsafe {   // GML を読んで GeoJSON の形の結果にする。系 (JGD・平面直角・旧日本測地系) を見分け、図形を持つ要素ごとに属性と図形を出す
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(t, n) };
    let d = xml::parse(s);
    if d.broken || d.root.is_none() { return bad_xml(); }
    let x = X::new(&d);
    let mut gm = Gml { x: &x, zone, swap: swap != 0, zones: Vec::new(), need: false, tokyo: false, outside: 0, saw_plane: false, uneven: 0, unknown: Vec::new(), memo: Vec::new(), ids: Default::default(), budget: x.all().len() * 4 + 1000, points: n.saturating_mul(2) + 100_000 };
    for &e in x.all() {
        if let Some(id) = d.attr_ns(e, &u(GML32), &u("id")).filter(|v| !v.is_empty()).or_else(|| x.attr_nz(e, "gml:id")) { gm.ids.entry(id.to_vec()).or_insert(e); }
    }
    let is_geom = |e: usize| GEOMS.iter().any(|n| x.is(e, n));
    let in_geom = |e: usize| { let mut p = x.parent(e); while let Some(z) = p { if is_geom(z) { return true; } p = x.parent(z); } false };
    // xlink:href で指される図形: 図形の中から指すもの (面の境界の曲線など) は単独では出さない。地物の項目が指すもの (国土数値情報の ksj:position など) は、その地物の属性を付けて出す
    let mut part = std::collections::HashSet::new();
    let mut owners: std::collections::HashMap<usize, Vec<usize>> = Default::default();
    for &e in x.all() {
        let Some(t) = gm.href(e).filter(|&t| is_geom(t)) else { continue };
        if in_geom(e) || is_geom(e) {
            if ["curveMember", "surfaceMember", "pointMember", "baseCurve"].iter().any(|n| x.is(e, n)) { part.insert(t); }
        } else { owners.entry(t).or_default().push(e); }
    }
    let shown: Vec<(usize, Vec<usize>)> = x.all().iter().copied().filter(|&e| is_geom(e)).filter_map(|e| {
        let refs = owners.remove(&e).unwrap_or_default();
        let alone = !in_geom(e) && !part.contains(&e);
        let inline = !in_geom(e) && x.parent(e).and_then(|p| x.parent(p)).is_some_and(|o| Some(o) != d.root);
        let mut props: Vec<usize> = if (alone && refs.is_empty()) || inline { x.parent(e).into_iter().collect() } else { Vec::new() };
        let bare = props.is_empty() && alone && refs.is_empty();   // 親の無い図形 (文書の一番外)
        props.extend(refs);
        if props.is_empty() && !bare { None } else { Some((e, props)) }
    }).collect();
    let mut w = W { o: String::from("{\"features\":["), nan: false };
    let mut n_out = 0usize;
    for (g, mut refs) in shown {
        let geo = gm.geom(g, 0);
        if refs.is_empty() { refs.push(usize::MAX); }
        for r in refs {
        let prop = (r != usize::MAX).then_some(r);
        let owner = prop.and_then(|p| x.parent(p));
        let mut props: Vec<(Vec<u16>, Vec<u16>)> = Vec::new();
        if let Some(o) = owner.filter(|&o| Some(o) != d.root) {
            props.push((u("種類"), x.local(o).to_vec()));
            for c in x.children(o) {
                if Some(c) == prop || !x.children(c).is_empty() { continue; }
                let t = x.text_of(Some(c));
                if !t.is_empty() { props.push((x.local(c).to_vec(), t)); }
            }
            let id = d.attr_ns(o, &u(GML32), &u("id")).filter(|v| !v.is_empty()).or_else(|| x.attr_nz(o, "gml:id"));
            if let Some(id) = id { props.push((u("gml:id"), id.to_vec())); }
        }
        if n_out > 0 { w.raw(","); }
        n_out += 1;
        w.raw("{\"type\":\"Feature\",\"properties\":"); w.props(&props); w.raw(",\"geometry\":"); w.geom(geo.as_ref()); w.raw("}");
        }
    }
    w.raw("],");
    let mut notes: Vec<String> = Vec::new();
    if gm.tokyo { notes.push("旧日本測地系 (Tokyo Datum) の図形は数百 m ずれるので描いていません".into()); }
    if !gm.unknown.is_empty() {
        let names: Vec<String> = gm.unknown.iter().take(3).map(|v| String::from_utf16_lossy(v)).collect();
        notes.push(format!("対応していない座標系 ({}{}) の図形は描いていません", names.join("、"), if gm.unknown.len() > 3 { " ほか" } else { "" }));
    }
    if gm.outside > 0 { notes.push(format!("日本の外になる座標 {} 点は描いていません (系か X↔Y を確かめてください)", loc(gm.outside))); }
    if gm.uneven > 0 { notes.push(format!("座標の数が次元 (srsDimension) で割り切れない並び {} 個があります (余りは描いていません)", loc(gm.uneven))); }
    // 座標系の名前は文字のまま (対にならないサロゲートも) 書く
    let mut nj = String::from("\"notes\":[");
    for (i, nt) in notes.iter().enumerate() { if i > 0 { nj.push(','); } nj.push_str(&json_note(nt, &gm.unknown)); }
    nj.push(']');
    w.raw(&nj);
    if gm.saw_plane {
        w.raw(",\"plane\":{\"auto\":");
        if gm.zones.len() == 1 { w.num(gm.zones[0]); } else { w.raw("null"); }
        w.raw(if gm.need { ",\"need\":true" } else { ",\"need\":false" });
        w.raw(",\"outside\":"); w.num(gm.outside as f64); w.raw("}");
    }
    w.raw("}");
    w.finish();
}}
/// 知らせの JSON (対応していない座標系の名前は元の UTF-16 のまま入れる)
fn json_note(nt: &str, unknown: &[Vec<u16>]) -> String {
    let mut o = String::new();
    if nt.starts_with("対応していない座標系 (") && !unknown.is_empty() {
        let mut t: Vec<u16> = u("対応していない座標系 (");
        for (i, v) in unknown.iter().take(3).enumerate() { if i > 0 { t.extend(u("、")); } t.extend_from_slice(v); }
        if unknown.len() > 3 { t.extend(u(" ほか")); }
        t.extend(u(") の図形は描いていません"));
        xml::json_str(&mut o, &t);
    } else { xml::json_str(&mut o, &u(nt)); }
    o
}

// ---- TopoJSON -----------------------------------------------------------------------------------
fn is_arr(v: &V) -> bool { matches!(v, V::A(_)) }   // 配列か
fn num_of(v: &V) -> Option<f64> { if let V::D(x) = v { Some(*x) } else { None } }   // 数ならその値
/// JS の値を JSON に (JSON.parse で同じ物に戻る。±Infinity は 1e999)
fn val_json(js: &Js, w: &mut W, v: &V, depth: u32) {
    match v {
        V::U | V::N | V::F => w.raw("null"),
        V::B(b) => w.raw(if *b { "true" } else { "false" }),
        V::D(x) => w.num(*x),
        V::S(s) => w.s(s),
        V::E => w.raw("{}"),
        V::A(a) => {
            if depth > 2000 { w.raw("null"); return; }
            w.raw("[");
            for (i, x) in js.arrs[*a as usize].iter().enumerate() { if i > 0 { w.raw(","); } val_json(js, w, x, depth + 1); }
            w.raw("]");
        }
        V::O(o) => {
            if depth > 2000 { w.raw("null"); return; }
            w.raw("{");
            let ob = &js.objs[*o as usize];
            for (j, (k, x)) in ob.keys.iter().zip(&ob.vals).enumerate() { if j > 0 { w.raw(","); } w.s(k); w.raw(":"); val_json(js, w, x, depth + 1); }
            w.raw("}");
        }
    }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn geo_topo(t: *const u16, n: usize) { unsafe {   // TopoJSON を読んで GeoJSON の形の結果にする。arcs の差分の座標と transform を戻し、objects の図形を組み立てる
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(t, n) };
    let mut js = Js { arrs: Vec::new(), objs: Vec::new() };
    let Some(top) = js.parse(s) else { let w = W { o: "{\"err\":\"JSON\"}".into(), nan: false }; return w.finish(); };
    let js = js;
    let get = |v: &V, k: &str| -> V { if nullish(v) { V::U } else { js.g(v, k).unwrap_or(V::U) } };
    let items = |v: &V| -> Vec<V> { if let V::A(a) = v { js.arrs[*a as usize].clone() } else { Vec::new() } };
    let mut notes: Vec<String> = Vec::new();
    let tfv = get(&top, "transform");
    let tf = truthy(&tfv) && is_arr(&get(&tfv, "scale")) && is_arr(&get(&tfv, "translate"));
    let at0 = |v: &V, i: usize| -> V { items(v).get(i).cloned().unwrap_or(V::U) };
    let (sx, sy, tx, ty) = if tf {
        let (sc, tr) = (get(&tfv, "scale"), get(&tfv, "translate"));
        (js.to_n(&at0(&sc, 0)), js.to_n(&at0(&sc, 1)), js.to_n(&at0(&tr, 0)), js.to_n(&at0(&tr, 1)))
    } else { (1.0, 1.0, 0.0, 0.0) };
    let arcs_in = { let a = get(&top, "arcs"); if is_arr(&a) { items(&a) } else { Vec::new() } };
    let mut bad_arc = 0usize;
    let mut arcs: Vec<Vec<P>> = Vec::with_capacity(arcs_in.len());
    for a in &arcs_in {
        if !is_arr(a) { bad_arc += 1; arcs.push(Vec::new()); continue; }
        let (mut x, mut y) = (0.0f64, 0.0f64);
        let mut out = Vec::new();
        for p in items(a) {
            let (p0, p1) = if is_arr(&p) { (num_of(&at0(&p, 0)), num_of(&at0(&p, 1))) } else { (None, None) };
            let (Some(p0), Some(p1)) = (p0, p1) else { bad_arc += 1; continue };
            if tf { x += p0; y += p1; out.push([x * sx + tx, y * sy + ty]); } else { out.push([p0, p1]); }
        }
        arcs.push(out);
    }
    let pt = |p: &V| -> Option<P> {
        if !is_arr(p) { return None; }
        let (Some(p0), Some(p1)) = (num_of(&at0(p, 0)), num_of(&at0(p, 1))) else { return None };
        Some(if tf { [p0 * sx + tx, p1 * sy + ty] } else { [p0, p1] })
    };
    let mut line = |ids: &V, bad_arc: &mut usize| -> Vec<P> {
        let mut out: Vec<P> = Vec::new();
        if !is_arr(ids) { return out; }
        for i in items(ids) {
            let Some(i) = num_of(&i).filter(|x| x.is_finite() && x.fract() == 0.0) else { *bad_arc += 1; continue };
            // arcs[i < 0 ? ~i : i]
            let ix = if i < 0.0 { !to_int32(i) as f64 } else { i };
            let a = if ix >= 0.0 && (ix as usize) < arcs.len() && ix < 4294967295.0 { Some(&arcs[ix as usize]) } else { None };
            let Some(a) = a else { *bad_arc += 1; continue };
            let rev = i < 0.0;
            let n = a.len();
            for k in 0..n {
                let q = if rev { a[n - 1 - k] } else { a[k] };
                if k > 0 || out.is_empty() { out.push(q); }
            }
        }
        out
    };
    let mut deep = 0usize;
    fn geom(js: &Js, g: &V, depth: usize, deep: &mut usize, bad_arc: &mut usize, pt: &dyn Fn(&V) -> Option<P>, line: &mut dyn FnMut(&V, &mut usize) -> Vec<P>) -> Option<G> {   // TopoJSON の図形 g (type と arcs・coordinates) を G にする。深さが GC_DEPTH を超える・不正な arc は数えて None
        if !matches!(g, V::A(_) | V::O(_) | V::E) { return None; }
        if depth > GC_DEPTH { *deep += 1; return None; }
        let get = |v: &V, k: &str| -> V { js.g(v, k).unwrap_or(V::U) };
        let items = |v: &V| -> Vec<V> { if let V::A(a) = v { js.arrs[*a as usize].clone() } else { Vec::new() } };
        let ty = get(g, "type");
        let V::S(ty) = ty else { return None };
        let c = get(g, "coordinates");
        let arcs = get(g, "arcs");
        if eq(&ty, "Point") { return pt(&c).map(G::Pt); }
        if eq(&ty, "MultiPoint") { return Some(G::MPt(items(&c).iter().filter_map(pt).collect())); }
        if eq(&ty, "LineString") { return Some(G::Line(line(&arcs, bad_arc))); }
        let lines = |v: &V, bad_arc: &mut usize, line: &mut dyn FnMut(&V, &mut usize) -> Vec<P>| -> Vec<Vec<P>> { let mut o = Vec::new(); for x in items(v) { o.push(line(&x, bad_arc)); } o };
        if eq(&ty, "MultiLineString") { return Some(G::MLine(lines(&arcs, bad_arc, line))); }
        if eq(&ty, "Polygon") { return Some(G::Poly(lines(&arcs, bad_arc, line))); }
        if eq(&ty, "MultiPolygon") {
            let mut o = Vec::new();
            for p in items(&arcs) { o.push(if matches!(p, V::A(_)) { lines(&p, bad_arc, line) } else { Vec::new() }); }
            return Some(G::MPoly(o));
        }
        if eq(&ty, "GeometryCollection") {
            let gs = get(g, "geometries");
            let mut o = Vec::new();
            for x in items(&gs) { if let Some(z) = geom(js, &x, depth + 1, &mut *deep, &mut *bad_arc, pt, &mut *line) { o.push(z); } }
            return Some(G::Coll(o));
        }
        None
    }
    let objs_v = get(&top, "objects");
    let objs = if truthy(&objs_v) && matches!(objs_v, V::A(_) | V::O(_) | V::E) { js.entries(&objs_v) } else { Vec::new() };
    let mut w = W { o: String::from("{\"features\":["), nan: false };
    let mut nf = 0usize;
    for (name, o) in &objs {
        let list = if truthy(o) && matches!(get(o, "type"), V::S(ref t) if eq(t, "GeometryCollection")) && is_arr(&get(o, "geometries")) { items(&get(o, "geometries")) } else { vec![o.clone()] };
        for g in list {
            if nf > 0 { w.raw(","); }
            nf += 1;
            w.raw("{\"type\":\"Feature\",\"properties\":{");
            let mut first = true;
            let pr = if truthy(&g) { get(&g, "properties") } else { V::U };
            if truthy(&pr) && matches!(pr, V::A(_) | V::O(_) | V::E) {
                for (k, v) in js.entries(&pr) { if !first { w.raw(","); } first = false; w.s(&k); w.raw(":"); val_json(&js, &mut w, &v, 0); }
            }
            if truthy(&g) {
                let id = get(&g, "id");
                if !matches!(id, V::U) { if !first { w.raw(","); } first = false; w.raw("\"id\":"); val_json(&js, &mut w, &id, 0); }
            }
            if objs.len() > 1 { if !first { w.raw(","); } w.s(&u("オブジェクト")); w.raw(":"); w.s(name); }
            w.raw("},\"geometry\":");
            let gg = geom(&js, &g, 0, &mut deep, &mut bad_arc, &pt, &mut line);
            w.geom(gg.as_ref());
            w.raw("}");
        }
    }
    w.raw("],");
    if bad_arc > 0 { notes.push(format!("読めない弧の番号・点 {} 個は省いています", loc(bad_arc))); }
    if deep > 0 { notes.push(format!("図形の集まりの入れ子が {} 段より深い所の図形 {} 個は描いていません", GC_DEPTH, loc(deep))); }
    if objs.is_empty() { notes.push("TopoJSON の objects がありません".into()); }
    w.notes(&notes);
    w.raw("}");
    w.finish();
}}
