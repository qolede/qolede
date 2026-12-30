// 【追加 0.10972】SXF の P21 (AP202 の形) の図形を作る (処理全般の WASM 化の 4 回目の洗い出しの 1 の第 2 段)。0.10971 までは TypeScript
// (sxf-p21.ts の前の P21Ap202Parser._ap202FromKernels の表の文字の値・_ap202Entities・resolveAp202Geometry・compositePoints・_ap202Mapped・
// readTitle・_ap202Check の材料) で、中身をそのまま写した (0.10971 の写しは tests/unit/ref/sxf-10972/sxf-p21.ts)。
//
// 表 (親の sxf_ap202 が作るもの) から、色・線種・記号・文字の値を前と同じ式で作り、表記要素 (STYLED_ITEM) ごとに図形を作り、
// レイヤを割り当て、部分図の写像をブロックにする。図形の並べ方は SFC と同じ (sxf_feat の Ctx・put_ents。JS は sxf-sfc.ts の sxfFeatOut で読む)。
// JS が例外になる所 (無い番号のインスタンスの値を読むなど) は、同じ所で止めて文を返す (JS が TypeError にする)。
use super::*;
use crate::cad::sxf::feat::{self as sf, Ctx, Ent, Lim, Prop, U16s};

type R<T> = Result<T, String>;   // 読みの結果 (だめなら誤り String)
fn und(k: &str) -> String { format!("Cannot read properties of undefined (reading '{k}')") }   // JS で undefined の中を読んだときと同じ誤りの文
fn us(s: &str) -> U16s { s.encode_utf16().collect() }   // UTF-16 に
fn fin(v: f64) -> bool { v.is_finite() }   // 有限の数か
fn jmax(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else if a > b { a } else if a < b { b } else if a.is_sign_positive() { a } else { b } }   // JS の Math.max と同じ (NaN があれば NaN、0 は -0 より大きい)
/// Math.round
fn jround(x: f64) -> f64 { if !x.is_finite() { return x; } let r = x.floor(); if x - r >= 0.5 { r + 1.0 } else { r } }
fn name_of(i: &Inst) -> &'static [u8] { &tx::names()[i.name as usize] }   // インスタンスの名前
fn has_styled(n: &[u8]) -> bool { n.windows(11).any(|w| w == b"STYLED_ITEM") }   // 種類の名前に STYLED_ITEM を含むか
/// 引数 k の文字 (無ければ None = undefined)
fn par(i: &Inst, k: usize) -> Option<&'static [u8]> { pars(i).get(k).map(|&p| pb(p)) }
/// P21Reader.unquote(引数) (undefined なら例外)
fn unq(i: &Inst, k: usize) -> R<U16s> { par(i, k).map(unquote).ok_or_else(|| und("trim")) }
fn trim_u(s: &[u16]) -> U16s { trim16(s).to_vec() }   // 前後の空白を除いた写し
fn starts_u(s: &[u16], p: &str) -> bool { let p: Vec<u16> = p.encode_utf16().collect(); s.len() >= p.len() && s[..p.len()] == p[..] }   // p で始まるか
fn lossy(s: &[u16]) -> String { String::from_utf16_lossy(s) }   // UTF-16 の列を文字列に
/// /'((?:[^']|'')*)'/ の最初の一致の中身 (バイト)
fn first_quoted(b: &[u8]) -> Option<&[u8]> {
    let n = b.len();
    let mut p = 0;
    while p < n {
        if b[p] != b'\'' { p += 1; continue; }
        let mut j = p + 1;
        let mut last_pair: Option<usize> = None;
        while j < n {
            if b[j] != b'\'' { j += 1; continue; }
            if j + 1 < n && b[j + 1] == b'\'' { last_pair = Some(j); j += 2; continue; }
            return Some(&b[p + 1..j]);
        }
        if let Some(e) = last_pair { return Some(&b[p + 1..e]); }
        p += 1;
    }
    None
}
/// P21Reader.unquote("'" + 中身 + "'").trim()
fn requote(q: &[u8]) -> U16s { let mut v = Vec::with_capacity(q.len() + 2); v.push(b'\''); v.extend_from_slice(q); v.push(b'\''); trim_u(&unquote(&v)) }
/// parseInt(文字, 10)
fn pint10(b: &[u8]) -> f64 {
    let u = to_u16(b);
    let s = trim16(&u);
    let mut i = 0;
    let mut neg = false;
    if i < s.len() && (s[i] == 43 || s[i] == 45) { neg = s[i] == 45; i += 1; }
    let a = i;
    while i < s.len() && (48..=57).contains(&s[i]) { i += 1; }
    if i == a { return f64::NAN; }
    let v: f64 = String::from_utf16_lossy(&s[a..i]).parse().unwrap_or(f64::NAN);
    if neg { -v } else { v }
}
/// SxfConstants.lineTypeBySxfName
fn line_type_by_sxf_name(f: &[u16]) -> U16s {
    let l = lossy(trim16(f)).to_lowercase();
    for (k, v) in sf::SXF_FONTS.iter() { if *k == l { return us(v); } }
    us("CONTINUOUS")
}
/// 前の TS の P21Ap202Parser.mapCurveFontToLineType
fn map_curve_font(f: &[u16]) -> U16s { if starts_u(f, "SXF_USER_") { f.to_vec() } else { line_type_by_sxf_name(f) } }

#[derive(Clone)]
struct Css { color: U16s, lt: U16s, w: f64 }   // 線の様式 (色・線種・太さ。値は文字にしたもの)
#[derive(Clone)]
struct Hl { color: U16s, lt: U16s, w: f64, x: f64, y: f64, gap: f64, ang: f64 }   // ハッチングの線 1 本 (Css の値と、基準の点・間隔・角度)
#[derive(Clone)]
struct TileJ { name: U16s, ox: f64, oy: f64, v1: f64, a1: f64, v2: f64, a2: f64, sx: f64, sy: f64, ang: f64, color: U16s }   // 敷き詰める模様 1 つ (Tile の名前と色を文字にしたもの)
#[derive(Clone)]
enum FoJ { Predef(U16s), Tile(Option<usize>) }
/// 様式の割り当て (styleAssignments の値)
#[derive(Clone)]
struct SaJ { color: U16s, lt: U16s, w: f64, hatch: Option<usize>, other: Option<usize>, symbol: bool }
struct TextJ { font: U16s, text: U16s, at: u32, place: Option<(u8, u8)>, extent: f64, rot: f64, vert: bool }   // 文字 1 つ (書体・文字・置く点・揃え・大きさ・回転・縦書きか)
struct ArrowJ { tip: u32, dx: f64, dy: f64, sx: f64, kind: u8, sym: U16s }   // 矢印 1 つ (先の点・向き・大きさ・種類・記号の名前)

/// 表を作り終えた後の値と、図形を作る入れ物
struct D<'a> {
    c: Ctx<'a>,
    pmemo: HashMap<u32, u32>,
    segmemo: HashMap<(u32, u8), u32>,
    splmemo: HashMap<u32, u32>,
    col_cache: HashMap<u64, U16s>,
    user_font_name: HashMap<u64, U16s>,
    css: Vec<Css>,
    hls: Vec<Hl>,
    fhs: Vec<Vec<usize>>,
    tiles: Vec<TileJ>,
    fos: Vec<FoJ>,
    sa: Tab<SaJ>,
    ts_colors: Tab<U16s>,
    arrows: Tab<ArrowJ>,
    texts: Tab<TextJ>,
    sid0: u32,
}

/// 図形の候補 (resolveAp202Geometry の返す値)
enum Got { No, One(u32), Many(Vec<u32>), Fill(Vec<u32>) }

impl<'a> D<'a> {
    fn pt(&mut self, i: u32) -> u32 {   // 番号の点を写し、写した先の番号を返す (覚えておく)
        if let Some(&k) = self.pmemo.get(&i) { return k; }
        let p = tb().pts[i as usize];
        let k = self.c.pt(p.x, p.y);
        self.pmemo.insert(i, k);
        k
    }
    fn xy(&self, k: u32) -> (f64, f64) { self.c.xy(k) }   // 点 k の座標
    /// 切った曲線の線分の端 (表の点は同じ物、そうでなければこの曲線ごとに 1 つの新しい点)
    fn seg_pt(&mut self, tci: u32, w: u8, r: PtRef) -> u32 {
        match r {
            PtRef::Shared(i) => self.pt(i),
            PtRef::New(x, y) => { if let Some(&k) = self.segmemo.get(&(tci, w)) { return k; } let k = self.c.pt(x, y); self.segmemo.insert((tci, w), k); k }
        }
    }
    /// _colourOf(raw.get(h))
    fn colour(&mut self, h: f64) -> R<U16s> {
        if let Some(c) = self.col_cache.get(&key(h)) { return Ok(c.clone()); }
        let i = get(h).ok_or_else(|| und("name"))?;
        let v = if name_of(&i) == b"DRAUGHTING_PRE_DEFINED_COLOUR" {
            let n = lossy(&unq(&i, 0)?).to_lowercase();
            us(match n.as_str() { "red" => "#ff0000", "green" => "#00ff00", "blue" => "#0000ff", "yellow" => "#ffff00", "cyan" => "#00ffff",
                "magenta" => "#ff00ff", "white" => "#ffffff", "black" => "#000000", _ => "#00ffff" })
        } else {
            let f = |k: usize| par(&i, k).map_or(f64::NAN, pf);
            sf::rgb_hex(jround(f(1) * 255.0), jround(f(2) * 255.0), jround(f(3) * 255.0))
        };
        self.col_cache.insert(key(h), v.clone());
        Ok(v)
    }
    /// fontName(h)
    fn font_name(&self, h: f64) -> R<U16s> {
        if let Some(n) = self.user_font_name.get(&key(h)) { return Ok(n.clone()); }
        let i = get(h).ok_or_else(|| und("params"))?;
        unq(&i, 0)
    }
}
/// _symbolName(inst)
fn symbol_name(i: Option<Inst>) -> R<U16s> {
    let i = i.ok_or_else(|| und("name"))?;
    if name_of(&i) == b"EXTERNALLY_DEFINED_SYMBOL" {
        let b: &[u8] = par(&i, 0).unwrap_or(b"undefined");
        return Ok(match first_quoted(b) { Some(q) => requote(q), None => Vec::new() });
    }
    unq(&i, 0)
}

/// 表の値を JS と同じ順に作る (_ap202FromKernels の後半)
fn decode(d: &mut D) -> R<()> {
    let t = tb();
    for (fid, code, _) in &t.user_fonts { d.user_font_name.insert(key(*fid), us(&format!("SXF_USER_{}", crate::base::jsutil::js_num_str(*code as f64)))); }
    for c in &t.css {
        let color = if c.color.is_nan() { us("#000000") } else { d.colour(c.color)? };
        let lt = if c.font.is_nan() { us("CONTINUOUS") } else { d.font_name(c.font)? };
        d.css.push(Css { color, lt, w: c.width });
    }
    for h in &t.hlines {
        let cs = if h.cs >= 0 { d.css.get(h.cs as usize).cloned() } else { None };
        let (color, lt, w) = match cs { Some(c) => (c.color, c.lt, c.w), None => (us("#000000"), us("CONTINUOUS"), 0.25) };
        d.hls.push(Hl { color, lt, w, x: h.x, y: h.y, gap: h.gap, ang: h.ang });
    }
    for f in &t.fhs { d.fhs.push(f.iter().map(|&x| x as usize).collect()); }
    for x in &t.tiles {
        let name = symbol_name(get(x.name))?;
        let color = if x.color.is_nan() { Vec::new() } else { d.colour(x.color)? };
        d.tiles.push(TileJ { name, ox: x.ox, oy: x.oy, v1: x.v1, a1: x.a1, v2: x.v2, a2: x.a2, sx: x.sx, sy: x.sy, ang: x.ang, color });
    }
    for f in &t.fos {
        d.fos.push(match *f {
            Fo::Predef(h) => {
                let i = get(h).ok_or_else(|| und("params"))?;
                let b: &[u8] = par(&i, 0).unwrap_or(b"undefined");
                let u = to_u16(b);
                let mut s = trim16(&u);
                if s.len() >= 2 && s[0] == 39 && s[s.len() - 1] == 39 { s = &s[1..s.len() - 1]; }
                FoJ::Predef(trim_u(s))
            }
            Fo::Tile(k) => FoJ::Tile(k.map(|x| x as usize)),
        });
    }
    for (k, id) in t.style_assign.ids.iter().enumerate() {
        let v = match t.style_assign.vals[k] {
            Sa::Cs(c) => { let c = &d.css[c as usize]; SaJ { color: c.color.clone(), lt: c.lt.clone(), w: c.w, hatch: None, other: None, symbol: false } }
            Sa::Fill(h) => SaJ { color: d.colour(h)?, lt: us("continuous"), w: 0.25, hatch: None, other: None, symbol: false },
            Sa::Hatch(f) => SaJ { color: us("#000000"), lt: us("continuous"), w: 0.25, hatch: Some(f as usize), other: None, symbol: false },
            Sa::Other(f) => SaJ { color: us("#000000"), lt: us("continuous"), w: 0.25, hatch: None, other: Some(f as usize), symbol: false },
            Sa::Sym(h) => SaJ { color: d.colour(h)?, lt: us("continuous"), w: 0.25, hatch: None, other: None, symbol: true },
        };
        d.sa.set(*id, v);
    }
    for (k, id) in t.text_style_colors.ids.iter().enumerate() { let c = d.colour(t.text_style_colors.vals[k])?; d.ts_colors.set(*id, c); }
    for (k, id) in t.arrows.ids.iter().enumerate() {
        let (tip, dx, dy, sx, _sy, kd, nm) = t.arrows.vals[k];
        let sym = if kd == 3 { Vec::new() } else { symbol_name(get(nm))? };
        d.arrows.set(*id, ArrowJ { tip, dx, dy, sx, kind: kd as u8, sym });
    }
    for (k, id) in t.texts.ids.iter().enumerate() {
        let (at, rot) = t.texts.vals[k];
        let i = get(*id).ok_or_else(|| und("params"))?;
        let text = unq(&i, 1)?;
        let np = pars(&i).len();
        let path_vert = np >= 5 && { let u = to_u16(par(&i, 4).unwrap()); let s = lossy(trim16(&u)).to_uppercase(); s == ".DOWN." || s == ".UP." };
        let p0 = unq(&i, 0)?;
        let place = place_of(&p0);
        let mut font = Vec::new();
        if np >= 6
            && let Some(fi) = get(pref(par(&i, 5).unwrap()))
                && name_of(&fi).ends_with(b"TEXT_FONT") && !pars(&fi).is_empty()
                    && let Some(q) = first_quoted(par(&fi, 0).unwrap()) { font = requote(q); }
        let extent = if np >= 7 { pref(par(&i, 6).unwrap()) } else { -1.0 };
        d.texts.set(*id, TextJ { font, text, at, place, extent, rot, vert: path_vert });
    }
    Ok(())
}
/// /^\$\$SXF_(baseline|middleline|topline)\s+(left|centre|center|right)/i → (行 0 baseline・1 middleline・2 topline, 列 0 left・1 centre・2 right)
fn place_of(s: &[u16]) -> Option<(u8, u8)> {
    if !starts_u(s, "$$") { return None; }
    let low = |c: u16| if (65..=90).contains(&c) { c + 32 } else { c };
    let rest: Vec<u16> = s[2..].to_vec();
    let eqi = |at: usize, w: &str| -> bool { let w: Vec<u16> = w.encode_utf16().collect(); rest.len() >= at + w.len() && rest[at..at + w.len()].iter().zip(&w).all(|(a, b)| low(*a) == *b) };
    if !eqi(0, "sxf_") { return None; }
    let mut at = 4;
    let row = if eqi(at, "baseline") { at += 8; 0 } else if eqi(at, "middleline") { at += 10; 1 } else if eqi(at, "topline") { at += 7; 2 } else { return None; };
    let ws = at;
    while at < rest.len() && is_ws16(rest[at]) { at += 1; }
    if at == ws { return None; }
    let col = if eqi(at, "left") { 0 } else if eqi(at, "centre") || eqi(at, "center") { 1 } else if eqi(at, "right") { 2 } else { return None; };
    Some((row, col))
}

impl<'a> D<'a> {
    /// ellipsePoints
    fn ellipse_points(&mut self, e: &Ell) -> Vec<u32> {
        let mut sweep = e.ep - e.sp;
        sweep %= 2.0 * PI;
        if sweep <= 1e-12 { sweep += 2.0 * PI; }
        let n = jmax(4.0, (sweep / (5.0 * PI / 180.0)).ceil());
        let mut v = Vec::new();
        let mut i = 0.0;
        while i <= n {
            let t = e.sp + sweep * i / n;
            let ct = cos(t);
            let st_ = sin(t) * e.ratio;
            v.push(self.c.pt(e.cx + e.mx * ct - e.my * st_, e.cy + e.my * ct + e.mx * st_));
            i += 1.0;
        }
        if e.rev { v.reverse(); }
        v
    }
    /// bezierPoints
    fn bezier_points(&mut self, c: &[u32]) -> Vec<u32> {
        let cs: Vec<u32> = c.iter().map(|&i| self.pt(i)).collect();
        let m = (cs.len() as f64 - 1.0) / 3.0;
        if cs.len() < 4 || m.fract() != 0.0 { return cs; }
        let mut out = vec![cs[0]];
        for k in 0..m as usize {
            let (p0, p1, p2, p3) = (self.xy(cs[3 * k]), self.xy(cs[3 * k + 1]), self.xy(cs[3 * k + 2]), self.xy(cs[3 * k + 3]));
            for i in 1..=16 {
                let t = i as f64 / 16.0;
                let u = 1.0 - t;
                let (a, b, dd, e) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
                out.push(self.c.pt(a * p0.0 + b * p1.0 + dd * p2.0 + e * p3.0, a * p0.1 + b * p1.1 + dd * p2.1 + e * p3.1));
            }
        }
        out
    }
    /// compositePoints
    fn composite_points(&mut self, segs: &[f64]) -> Vec<u32> {
        let t = tb();
        let mut out: Vec<u32> = Vec::new();
        for &sr in segs {
            let Some(&(r, same)) = t.comp_segs.get(sr) else { continue; };
            let mut pts: Option<Vec<u32>> = None;
            if let Some(pl) = t.polyline_geoms.get(r) { pts = Some(pl.iter().map(|&i| self.pt(i)).collect()); }
            else if let Some(&tci) = t.tcs.map.get(&key(r)) {
                match &t.tcs.vals[tci as usize] {
                    Tc::Ell(e) => { let e = &t.ells[*e as usize]; pts = Some(self.ellipse_points(e)); }
                    Tc::Spl(v) => pts = Some(self.bezier_points(v)),
                    Tc::Clo(c) => pts = self.c.clothoid_pts(c[0], c[1], c[2], c[3], c[4], c[5], c[6]),
                    Tc::Seg(a, b) => { let a = self.seg_pt(tci, 0, *a); let b = self.seg_pt(tci, 1, *b); pts = Some(vec![a, b]); }
                    Tc::Circ(c, rev) => {
                        let (cx, cy, r, sa, ea) = (c[0], c[1], c[2], c[3], c[4]);
                        let mut sweep = ea - sa;
                        if !fin(sweep) || !(r > 0.0) { continue; }
                        sweep %= 360.0;
                        if sweep <= 0.0 { sweep += 360.0; }
                        let n = jmax(4.0, (sweep / 5.0).ceil());
                        let mut v = Vec::new();
                        let mut i = 0.0;
                        while i <= n { let a = (sa + sweep * i / n) * PI / 180.0; v.push(self.c.pt(cx + r * cos(a), cy + r * sin(a))); i += 1.0; }
                        if *rev { v.reverse(); }
                        pts = Some(v);
                    }
                }
            }
            let mut pts = match pts { Some(p) if !p.is_empty() => p, _ => continue };
            if !same { pts.reverse(); }
            if let Some(&last) = out.last() {
                let (a, b) = (self.xy(last), self.xy(pts[0]));
                let eps = 1e-6 * jmax(jmax(1.0, a.0.abs()), a.1.abs());
                if (a.0 - b.0).abs() <= eps && (a.1 - b.1).abs() <= eps { pts.remove(0); }
            }
            out.extend(pts);
        }
        out
    }
    /// resolveAp202Geometry。dim: 寸法線の円弧を反時計回りに直す (0.2542)。flip: 引出線の端末記号の向きを逆に (0.1096)
    fn resolve(&mut self, g: f64, p: u32, dim: bool, flip: bool) -> Got {
        let t = tb();
        if let Some(&tci) = t.tcs.map.get(&key(g)) {
            match &t.tcs.vals[tci as usize] {
                Tc::Ell(e) => {
                    let e = &t.ells[*e as usize];
                    let c = self.c.pt(e.cx, e.cy);
                    let m = self.c.pt(e.mx, e.my);
                    return Got::One(self.c.ent(Ent::Ellipse { p, c, m, ratio: e.ratio, sp: e.sp, ep: e.ep }));
                }
                Tc::Seg(a, b) => { let a = self.seg_pt(tci, 0, *a); let b = self.seg_pt(tci, 1, *b); return Got::One(self.c.ent(Ent::Line { p, a, b })); }
                Tc::Circ(c, rev) => {
                    let (sa, ea) = if dim && *rev { (c[4], c[3]) } else { (c[3], c[4]) };
                    let cc = self.c.pt(c[0], c[1]);
                    return Got::One(self.c.ent(Ent::Arc { p, c: cc, r: c[2], sa, ea, cw: false }));
                }
                Tc::Spl(v) => {
                    let l = match self.splmemo.get(&tci) { Some(&l) => l, None => {
                        let pts: Vec<u32> = v.iter().map(|&i| self.pt(i)).collect();
                        self.c.loops.push(pts);
                        let l = (self.c.loops.len() - 1) as u32;
                        self.splmemo.insert(tci, l);
                        l
                    } };
                    let m = (v.len() as f64 - 1.0) / 3.0;
                    let mut knots = Vec::new();
                    if v.len() >= 4 && m.fract() == 0.0 {
                        knots.extend_from_slice(&[0.0, 0.0, 0.0, 0.0]);
                        let mut k = 1.0;
                        while k < m { knots.extend_from_slice(&[k, k, k]); k += 1.0; }
                        knots.extend_from_slice(&[m, m, m, m]);
                    }
                    return Got::One(self.c.ent(Ent::SplineLoop { p, knots, l }));
                }
                Tc::Clo(c) => return match self.c.clothoid(c[0], c[1], c[2], c[3], c[4], c[5], c[6], p) { Some(e) => Got::One(e), None => Got::No },
            }
        }
        if let Some(&(ci, r, _)) = t.circle_geoms.get(g) { let c = self.pt(ci); return Got::One(self.c.ent(Ent::Circle { p, c, r })); }
        if let Some(pg) = t.polyline_geoms.get(g) { let v: Vec<u32> = pg.iter().map(|&i| self.pt(i)).collect(); return Got::One(self.c.ent(Ent::Poly { p, closed: false, v })); }
        if let Some(cc) = t.comp_curves.get(g) {
            let all = self.composite_points(cc);
            if all.len() >= 2 { return Got::One(self.c.ent(Ent::Poly { p, closed: false, v: all })); }
        }
        if let Some(a) = self.arrows.get(g) {
            let (tip, mut dx, mut dy, sx, kind) = (a.tip, a.dx, a.dy, a.sx, a.kind);
            let sym = a.sym.clone();
            if flip { dx = -dx; dy = -dy; }
            let (x, y) = { let q = tb().pts[tip as usize]; (q.x, q.y) };
            if kind == 1 { return Got::One(self.c.symbol_name_text(&sym, x, y, p)); }
            let nm = lossy(trim16(&sym)).to_lowercase();
            let out = if kind == 0 {
                let code = match nm.as_str() { "blanked arrow" => 1.0, "blanked box" => 2.0, "blanked dot" => 3.0, "dimension origin" => 4.0, "filled box" => 5.0,
                    "filled arrow" => 6.0, "filled dot" => 7.0, "integral symbol" => 8.0, "open arrow" => 9.0, "slash" => 10.0, "unfilled arrow" => 11.0,
                    "constructor" | "__proto__" => f64::NAN, _ => 9.0 };
                let mut out = Vec::new();
                self.c.arrow(&mut out, code, x, y, dx, dy, sx.abs(), p);
                out
            } else {
                let code = match nm.as_str() { "asterisk" => 1.0, "circle" => 2.0, "dot" => 3.0, "plus" => 4.0, "square" => 5.0, "triangle" => 6.0, "x" => 7.0,
                    "constructor" | "__proto__" => f64::NAN, _ => 3.0 };
                self.c.marker(code, x, y, atan2(dy, dx) * 180.0 / PI, sx.abs(), p)
            };
            return match out.len() { 0 => Got::No, 1 => Got::One(out[0]), _ => Got::Many(out) };
        }
        if let Some(fb) = t.fill_area_bounds.get(g) {
            let mut loops: Vec<u32> = Vec::new();
            for &b in fb {
                let pts: Option<Vec<u32>> = if let Some(pl) = t.polyline_geoms.get(b) { Some(pl.iter().map(|&i| self.pt(i)).collect()) }
                    else if let Some(&(ci, r, _)) = t.circle_geoms.get(b) {
                        let (cx, cy) = { let q = t.pts[ci as usize]; (q.x, q.y) };
                        Some((0..=36).map(|i| self.c.pt(cx + r * cos(2.0 * PI * i as f64 / 36.0), cy + r * sin(2.0 * PI * i as f64 / 36.0))).collect())
                    } else if let Some(Tc::Ell(e)) = t.tcs.get(b) { let e = &t.ells[*e as usize]; Some(self.ellipse_points(e)) }
                    else if let Some(cc) = t.comp_curves.get(b) { let a = self.composite_points(cc); if a.len() >= 3 { Some(a) } else { None } }
                    else { None };
                if let Some(v) = pts { self.c.loops.push(v); loops.push((self.c.loops.len() - 1) as u32); }
            }
            if !loops.is_empty() { return Got::Fill(loops); }
        }
        Got::No
    }
}

/// 図形を作って書き出す。返す値: 0 = 出来た (OUT_F64・RESULT)、1 = JS なら例外 (RESULT に文)
#[unsafe(no_mangle)]
pub extern "C" fn sxf_ap202_doc(tile_max: f64, tile_segs: f64) -> u32 {
    let store = sf::empty_store();
    let lim = Lim { curve_members: 0.0, ellipse_max: 0.0, tile_max, tile_segs };
    let mut d = D { c: Ctx::empty(&store, lim), pmemo: HashMap::new(), segmemo: HashMap::new(), splmemo: HashMap::new(), col_cache: HashMap::new(),
        user_font_name: HashMap::new(), css: Vec::new(), hls: Vec::new(), fhs: Vec::new(), tiles: Vec::new(), fos: Vec::new(), sa: Tab::new(),
        ts_colors: Tab::new(), arrows: Tab::new(), texts: Tab::new(), sid0: 0 };
    match run(&mut d) {
        Ok(o) => { d.c.finish(o); 0 }
        Err(m) => { unsafe { *std::ptr::addr_of_mut!(crate::OUT_F64) = Vec::new(); } crate::set_result(m.into_bytes()); 1 }
    }
}

fn run(d: &mut D) -> R<Vec<f64>> {   // 図面を組み立てて、数の並びにする
    if s().failed { return Err(und("trim")); }
    decode(d)?;
    let t = tb();
    let st = s();
    d.sid0 = d.c.sid(&us("0"));
    let kept: Vec<Inst> = st.order.iter().map(|&ix| st.insts[ix as usize]).filter(|i| js_keeps(name_of(i))).collect();
    // ---- _ap202Entities ----
    let mut ent_inst: Vec<(u32, f64)> = Vec::new();   // 図形 → インスタンスの番号 (並びは作った順)
    let mut layer_assign: Vec<(U16s, bool)> = Vec::new();
    let mut inst_layer: Tab<U16s> = Tab::new();
    let mut curve_styled: Tab<f64> = Tab::new();
    let mut curve_user: Tab<f64> = Tab::new();
    let has_type = |id: f64, w: &[u8]| meta_of(id).is_some_and(|m| m.types.iter().any(|&n| tx::names()[n as usize] == w));
    for inst in &kept {
        let nm = name_of(inst);
        let ps = pars(inst);
        if has_styled(nm) && ps.len() >= 2 {
            if t.invisible.has(inst.id) || t.tile_occs.has(inst.id) { continue; }
            let geom = pref(pb(ps[ps.len() - 1]));
            let style_refs = prefs(pb(ps[ps.len() - 2]));
            let (mut color, mut lt, mut lw) = (us("#000000"), us("CONTINUOUS"), 0.25);
            let (mut hatch, mut other): (Option<usize>, Option<usize>) = (None, None);
            for r in &style_refs {
                if let Some(sa) = d.sa.get(*r) { color = sa.color.clone(); lt = map_curve_font(&sa.lt); lw = sa.w; hatch = sa.hatch; other = sa.other; break; }
            }
            if let Some(m) = meta_of(inst.id) {
                let term = m.term;
                if term >= 0.0
                    && let Some(cur) = get(term) {
                        let cp = pars(&cur);
                        if has_styled(name_of(&cur)) && cp.len() >= 2 {
                            let csa = prefs(pb(cp[cp.len() - 2])).into_iter().filter_map(|r| d.sa.get(r)).find(|x| !x.symbol).cloned();
                            if let Some(csa) = csa {
                                lw = csa.w;
                                if !style_refs.iter().any(|r| d.sa.get(*r).is_some_and(|x| x.symbol)) { color = csa.color; }
                            }
                        }
                    }
            }
            let (l0, cc, ll) = (d.sid0, d.c.sid(&color), d.c.sid(&lt));
            d.c.props.push(Prop::Plain { layer: l0, color: cc, lt: ll, lw });
            let p = (d.c.props.len() - 1) as u32;
            let flip = d.arrows.has(geom) && has_type(inst.id, b"LEADER_TERMINATOR");
            let dim = has_type(inst.id, b"DIMENSION_CURVE");
            let got = d.resolve(geom, p, dim, flip);
            // ハッチングの塗り (塗りつぶしの代わりに線の組ごとのハッチング)・既定義ハッチング・タイル
            let fill_loops: Option<Vec<u32>> = match &got {
                Got::Fill(l) => Some(l.clone()),
                Got::One(e) => match &d.c.ents[*e as usize] { Ent::Hatch { loops, .. } => Some(loops.clone()), _ => None },
                _ => None,
            };
            let mut made: Vec<u32> = Vec::new();
            let pat0 = d.c.sid(&[]);
            if let (Some(h), Some(b)) = (hatch, fill_loops.clone()) {
                let lines: Vec<Hl> = d.fhs[h].iter().map(|&k| d.hls[k].clone()).collect();
                for (k, l) in lines.iter().enumerate() {
                    let lt2 = map_curve_font(&l.lt);
                    let r = l.ang * PI / 180.0;
                    let dash = line_type_dash(d, &lt2);
                    let (lc, lt2s, lay) = (d.c.sid(&l.color), d.c.sid(&lt2), d.sid0);
                    d.c.props.push(Prop::Plain { layer: lay, color: lc, lt: lt2s, lw: l.w });
                    let hp = (d.c.props.len() - 1) as u32;
                    made.push(d.c.ent(Ent::Hatch { p: hp, ty: 1, loops: b.clone(), pat: pat0, ang: l.ang, scl: l.gap, line: Some(([l.ang, l.x, l.y, -sin(r) * l.gap, cos(r) * l.gap], dash)), share: k > 0 }));
                }
            } else if let (Some(o), Some(b)) = (other, fill_loops.clone()) {
                let fo = d.fos[o].clone();
                let (nm, tile) = match fo { FoJ::Predef(n) => (n, None), FoJ::Tile(k) => (Vec::new(), k.map(|k| d.tiles[k].clone())) };
                let tp = match &tile { Some(tl) if !tl.color.is_empty() => { let (lc, ct) = (d.c.sid(&tl.color), d.c.sid(&us("CONTINUOUS"))); d.c.props.push(Prop::Plain { layer: d.sid0, color: lc, lt: ct, lw }); (d.c.props.len() - 1) as u32 } _ => p };
                if !nm.is_empty() {
                    let nms = d.c.sid(&nm);
                    let ang = sf::predef_hatch_angle(&lossy(&nm).to_lowercase());
                    made.push(d.c.ent(Ent::Hatch { p, ty: 2, loops: b.clone(), pat: nms, ang, scl: 5.0, line: None, share: false }));
                } else {
                    let segs = match &tile { Some(tl) => d.c.tile_segments(&lossy(&tl.name).to_lowercase(), tl.ox, tl.oy, tl.v1, tl.a1, tl.v2, tl.a2, tl.sx, tl.sy, tl.ang, &b), None => None };
                    match segs {
                        Some(sg) => for (a, q) in sg { let a = d.c.pt(a.0, a.1); let q = d.c.pt(q.0, q.1); made.push(d.c.ent(Ent::Line { p: tp, a, b: q })); },
                        None => for &l in &b { made.push(d.c.ent(Ent::PolyLoop { p, closed: true, l })); },
                    }
                }
            } else {
                match got {
                    Got::No => {}
                    Got::One(e) => made.push(e),
                    Got::Many(v) => made = v,
                    Got::Fill(l) => made.push(d.c.ent(Ent::Hatch { p, ty: 0, loops: l, pat: pat0, ang: 0.0, scl: 1.0, line: None, share: false })),
                }
            }
            if !made.is_empty() {
                for &e in &made { ent_inst.push((e, inst.id)); }
                if t.comp_curves.has(geom) { curve_styled.set(geom, inst.id); }
                if let Some(fb) = t.fill_area_bounds.get(geom) { for &b in fb { if !curve_user.has(b) { curve_user.set(b, inst.id); } } }
            }
            // 文字
            if d.texts.has(geom) {
                let mut tcol = us("#000000");
                for r in &style_refs {
                    if let Some(c) = text_colour_of(d, *r) { tcol = c; break; }
                    if let Some(c) = d.ts_colors.get(*r) { tcol = c.clone(); break; }
                    if let Some(sa) = d.sa.get(*r) { tcol = sa.color.clone(); break; }
                }
                let tg = d.texts.get(geom).unwrap();
                let (font, text, at, place, extent_ref, rot, vert) = (tg.font.clone(), tg.text.clone(), tg.at, tg.place, tg.extent, tg.rot, tg.vert);
                let (mut th, mut fit_len) = (3.5, 0.0);
                if let Some(&(w, h)) = t.planar_extents.get(extent_ref) { th = if vert { w } else { h }; fit_len = if vert { h } else { w }; }
                let (mut tx_, mut ty_) = { let q = t.pts[at as usize]; (q.x, q.y) };
                let (mut tha, mut tva) = (0.0, 0.0);
                if !vert && fin(th) && th > 0.0 {
                    let r0 = if rot == 0.0 || rot.is_nan() { 0.0 } else { rot };
                    let tr = r0 * PI / 180.0;
                    let row = place.map_or(0, |x| x.0);
                    let off = match row { 2 => -1.0, 1 => -0.5, _ => 0.5 };
                    tx_ += sin(tr) * th * off;
                    ty_ -= cos(tr) * th * off;
                    tva = match row { 2 => 3.0, 1 => 2.0, _ => 1.0 };
                    tha = match place { None => 0.0, Some((_, 0)) => 0.0, Some((_, 2)) => 2.0, _ => 1.0 };
                }
                let pos = d.c.pt(tx_, ty_);
                let al = d.c.pt(tx_, ty_);
                let (tc, ct, tl0) = (d.c.sid(&tcol), d.c.sid(&us("CONTINUOUS")), d.sid0);
                d.c.props.push(Prop::Plain { layer: tl0, color: tc, lt: ct, lw: 0.25 });
                let tp = (d.c.props.len() - 1) as u32;
                let fit_w = if fin(fit_len) && fit_len > 0.0 { Some(fit_len) } else { None };
                let (sp, sl) = text_spacing_slant(&style_refs);
                let fit_sp = if fin(sp) && sp != 0.0 { Some(sp) } else { None };
                let obl = if fin(sl) && sl.abs() > 1e-9 && sl.abs() < 90.0 { Some(sl) } else { None };
                let s = d.c.sid(&text);
                let style = if font.is_empty() { None } else { Some(d.c.sid(&font)) };
                let e = d.c.ent(Ent::Text { p: tp, pos, h: th, s, rot, ha: tha, va: tva, al, vert, fit_w, fit_sp, obl, style });
                ent_inst.push((e, inst.id));
            }
        } else if nm == b"PRESENTATION_LAYER_ASSIGNMENT" && ps.len() >= 3 {
            let ln = unquote(pb(ps[0]));
            if !starts_u(&ln, "$$SXF_dummy") {
                layer_assign.push((ln.clone(), !t.invisible.has(inst.id)));
                for r in prefs(pb(ps[2])) { inst_layer.set(r, ln.clone()); }
            }
        }
    }
    let (_, metav) = metas();
    for _ in 0..4 {
        let mut added = 0;
        for (cid, m) in metav.iter() {
            if m.callouts.is_empty() { continue; }
            let mut ln = inst_layer.get(*cid).cloned();
            if ln.is_none() { for r in &m.callouts { if let Some(x) = inst_layer.get(*r) { ln = Some(x.clone()); break; } } }
            let Some(ln) = ln else { continue; };
            if !inst_layer.has(*cid) { inst_layer.set(*cid, ln.clone()); added += 1; }
            for r in &m.callouts { if !inst_layer.has(*r) { inst_layer.set(*r, ln.clone()); added += 1; } }
        }
        if added == 0 { break; }
    }
    for (k, curve) in curve_styled.ids.clone().iter().enumerate() {
        let styled = curve_styled.vals[k];
        if let Some(&user) = curve_user.get(*curve)
            && !inst_layer.has(styled) && let Some(l) = inst_layer.get(user).cloned() { inst_layer.set(styled, l); }
    }
    for &(e, iid) in &ent_inst {
        if let Some(ln) = inst_layer.get(iid) {
            let replaceable = matches!(d.c.ents[e as usize], Ent::Line { .. } | Ent::Arc { .. } | Ent::Circle { .. } | Ent::Poly { .. } | Ent::PolyLoop { .. }
                | Ent::Text { .. } | Ent::Solid { .. } | Ent::Hatch { .. } | Ent::Ellipse { .. } | Ent::Point { .. });
            if !replaceable { continue; }
            let lid = d.c.sid(&ln.clone());
            let from = ent_prop(&d.c.ents[e as usize]);
            d.c.props.push(Prop::Relayer { from, layer: lid });
            let np = (d.c.props.len() - 1) as u32;
            set_prop(&mut d.c.ents[e as usize], np);
        }
    }
    // ---- _ap202Mapped ----
    let mut styled_of: Tab<f64> = Tab::new();
    for inst in &kept { let ps = pars(inst); if has_styled(name_of(inst)) && ps.len() >= 2 { styled_of.set(pref(pb(ps[ps.len() - 1])), inst.id); } }
    struct Info { block: usize, tpt: (f64, f64), sx: f64, sy: f64, rot: f64, owners: Vec<f64> }   // 複合図形の配置 1 つ (部品・置く点・尺度・回転・持ち主)
    struct Blk { name: U16s, mpt: (f64, f64), list: Vec<u32>, sub: U16s, geo: bool }   // 複合図形の定義 1 つ (名前・基準の点・中の物・種類・名前が $$SXF_FG_ で始まるか)
    let mut blks: Vec<Blk> = Vec::new();
    let mut infos: Vec<Info> = Vec::new();
    let mut by_srm: Tab<usize> = Tab::new();
    let mut ref_info: Tab<usize> = Tab::new();   // 番号 → infos の位置
    let mut map_seq = 0;
    let pt_xy = |i: u32| { let q = tb().pts[i as usize]; (q.x, q.y) };
    for (cid, m) in metav.iter() {
        let Some((m0, tgt)) = m.mapped else { continue; };
        let Some(&(origin, rep)) = t.sym_rep_maps.get(m0) else { continue; };
        let items = match t.subfig_reps.get(rep) { Some(v) if !v.is_empty() => v.clone(), _ => continue };
        let Some(&(sx, sy)) = t.sym_scales.get(tgt) else { continue; };
        if !fin(sx) || !fin(sy) || sx == 0.0 || sy == 0.0 { continue; }
        let tax = t.sym_targets.get(tgt).copied().unwrap_or(-1.0);
        let ta = t.ad(tax);
        let ma = t.ad(origin);
        let tpt = match ta { Some((c, _)) => pt_xy(c), None => t.pt(tax).map_or((0.0, 0.0), pt_xy) };
        let mpt = match ma { Some((c, _)) => pt_xy(c), None => t.pt(origin).map_or((0.0, 0.0), pt_xy) };
        let rot = ta.map_or(0.0, |x| x.1) - ma.map_or(0.0, |x| x.1);
        let first = by_srm.get(m0).copied();
        let mut owners = vec![*cid];
        if let Some(&s2) = styled_of.get(*cid) { owners.push(s2); }
        let raw_name: U16s = match get(rep) { Some(ri) if !pars(&ri).is_empty() => unquote(pb(pars(&ri)[0])), _ => Vec::new() };
        let sub = strip_sxf_prefix(&raw_name);
        let geo = starts_u(&raw_name, "$$SXF_FG_");
        let block = match first {
            Some(f) => infos[f].block,
            None => { map_seq += 1; blks.push(Blk { name: us(&format!("*SXF_MAP{map_seq}")), mpt, list: Vec::new(), sub: Vec::new(), geo: false }); blks.len() - 1 }
        };
        infos.push(Info { block, tpt, sx, sy, rot, owners });
        // ブロックの名前・属性の名前は最初の写像のもの
        if first.is_some() { let _ = (sub, geo); continue; }
        blks[block].sub = sub;
        blks[block].geo = geo;
        by_srm.set(m0, infos.len() - 1);
        for r in items { if !ref_info.has(r) { ref_info.set(r, infos.len() - 1); } }
    }
    for (k, curve) in curve_styled.ids.iter().enumerate() {
        let styled = curve_styled.vals[k];
        if let Some(&user) = curve_user.get(*curve)
            && !ref_info.has(styled) && let Some(&x) = ref_info.get(user) { ref_info.set(styled, x); }
    }
    for _ in 0..4 {
        let mut added = 0;
        for (cid, m) in metav.iter() {
            if m.callouts.is_empty() { continue; }
            let Some(&info) = ref_info.get(*cid) else { continue; };
            for r in &m.callouts { if !ref_info.has(*r) { ref_info.set(*r, info); added += 1; } }
        }
        if added == 0 { break; }
    }
    let mut entities: Vec<u32> = ent_inst.iter().map(|x| x.0).collect();
    let mut named: Vec<(U16s, usize)> = Vec::new();
    let mut geo_blocks: Vec<usize> = Vec::new();
    let mut made_blocks: Vec<usize> = Vec::new();
    if !infos.is_empty() {
        let mut inner: Vec<(f64, usize, u32)> = Vec::new();   // 部分図の中の物 (番号・ブロック・図形)
        for &(e, iid) in &ent_inst {
            match ref_info.get(iid) { Some(&x) => inner.push((iid, infos[x].block, e)), None => {} }
        }
        // 【追加 0.14361】図形と配置を定義の順 (インスタンスの番号の順) に並べる (実装規約 2-1。塗りが後の文字を隠さないように)。0.14361 までは配置が後ろにまとまった
        let mut ordered: Vec<(f64, u32)> = Vec::new();
        for &(e, iid) in &ent_inst { if !ref_info.has(iid) { ordered.push((iid, e)); } }
        let mut top: Vec<(u32, usize, f64)> = Vec::new();
        for (k, info) in infos.iter().enumerate() {
            let (b0, hw, ct) = (d.sid0, d.c.sid(&us("#ffffff")), d.c.sid(&us("CONTINUOUS")));
            d.c.props.push(Prop::Plain { layer: b0, color: hw, lt: ct, lw: 0.25 });
            let ip = (d.c.props.len() - 1) as u32;
            let name = d.c.sid(&blks[info.block].name.clone());
            let pos = d.c.pt(info.tpt.0, info.tpt.1);
            let ins = d.c.ent(Ent::Insert { p: ip, name, pos, sx: info.sx, sy: info.sy, rot: info.rot });
            let mut parent: Option<usize> = None;
            for o in &info.owners { if let Some(&pi) = ref_info.get(*o) && infos[pi].block != info.block { parent = Some(infos[pi].block); break; } }
            let _ = k;
            match parent { Some(pb_) => inner.push((info.owners[0], pb_, ins)), None => top.push((ins, info.block, info.owners[0])) }
        }
        inner.sort_by(|a, b| a.0.total_cmp(&b.0));   // 部分図の中も定義の順
        for (_, b, e) in inner { blks[b].list.push(e); }
        for info in &infos {
            let b = info.block;
            if blks[b].list.is_empty() || made_blocks.contains(&b) { continue; }
            made_blocks.push(b);
            if !blks[b].sub.is_empty() { named.push((blks[b].sub.clone(), b)); }
            if blks[b].geo && !geo_blocks.contains(&b) { geo_blocks.push(b); }
        }
        for (e, b, cid) in top { if made_blocks.contains(&b) { ordered.push((cid, e)); } }
        ordered.sort_by(|a, b| a.0.total_cmp(&b.0));
        entities = ordered.into_iter().map(|x| x.1).collect();
    }
    // ---- 表題 (readTitle) ----
    let first = |n: &[u8]| kept.iter().find(|i| name_of(i) == n).copied();
    let strp = |i: Option<Inst>, k: usize| -> U16s { match i { Some(i) => match par(&i, k) { Some(b) if b != b"$" => trim_u(&unquote(b)), _ => Vec::new() }, None => Vec::new() } };
    let mut title: Vec<(&str, U16s)> = Vec::new();
    // 表題の DRAUGHTING_TITLE は図面の版 (DRAUGHTING_DRAWING_REVISION) を指す。用紙の版を指すものは別 (AP202 編 2-1-1・2-1-2)
    let refs_of = |i: &Inst| par(i, 0).and_then(tx::ref_list).unwrap_or_default();
    let ref_at = |i: &Inst, k: usize| par(i, k).and_then(tx::parse_ref).and_then(get);
    let titled = kept.iter().filter(|i| name_of(i) == b"DRAUGHTING_TITLE").find_map(|t| {
        refs_of(t).into_iter().filter_map(get).find(|r| name_of(r) == b"DRAUGHTING_DRAWING_REVISION").map(|r| (*t, r))
    });
    let (heading, revision) = match titled { Some((t, r)) => (Some(t), Some(r)), None => (first(b"DRAUGHTING_TITLE"), first(b"DRAUGHTING_DRAWING_REVISION")) };
    title.push(("図面名", strp(heading, 2)));
    if let Some(def) = titled.and_then(|(_, r)| ref_at(&r, 1)).filter(|d| name_of(d) == b"DRAWING_DEFINITION") {
        // drawing_number は「図面番号$$図面総数」(図面総数は省略できる)
        let raw = strp(Some(def), 0);
        let dd: Vec<&[u16]> = crate::cad::sxf::feat::split_dd(&raw);
        let mut no = dd.first().map(|s| s.to_vec()).unwrap_or_default();
        if let Some(total) = dd.get(1).filter(|t| !t.is_empty()) { no.extend(us(" / ")); no.extend(total.iter()); }
        title.push(("図面番号", no));
        title.push(("図面種別", strp(Some(def), 1)));
    }
    let contract = first(b"CONTRACT");
    title.push(("工事名", strp(contract, 0)));
    title.push(("事業名", strp(contract, 1)));
    title.push(("契約区分", strp(first(b"CONTRACT_TYPE"), 0)));
    title.push(("尺度", strp(revision, 2)));
    if let Some(dt) = first(b"CALENDAR_DATE")
        && pars(&dt).len() >= 3 {
            let (y, dd, m) = (pint10(par(&dt, 0).unwrap()), pint10(par(&dt, 1).unwrap()), pint10(par(&dt, 2).unwrap()));
            if y != 0.0 && !y.is_nan() {
                let n = crate::base::jsutil::js_num_str;
                title.push(("年月日", us(&format!("{}年{}月{}日", n(y), n(m), n(dd)))));
            }
        }
    for a in &kept {
        if name_of(a) != b"DRAUGHTING_ORGANIZATION_ASSIGNMENT" || pars(a).len() < 2 { continue; }
        let role = strp(get(pref(par(a, 1).unwrap())), 0);
        let org = strp(get(pref(par(a, 0).unwrap())), 1);
        if role == us("creator") { title.push(("会社名", org)); } else if role == us("owner") { title.push(("事務所名", org)); }
    }
    // ---- 図面確認の材料 (_ap202Check) ----
    let mut user_colors = 0.0;
    let mut user_fonts: Vec<U16s> = Vec::new();
    for i in &kept {
        let n = name_of(i);
        let p0 = || unquote(par(i, 0).filter(|b| !b.is_empty()).unwrap_or(b""));
        if n == b"COLOUR_RGB" { if !starts_u(&p0(), "$$SXF_") { user_colors += 1.0; } }
        else if n == b"CURVE_STYLE_FONT" { user_fonts.push(p0()); }
    }
    let mut used_widths: Vec<f64> = Vec::new();
    for &ci in &t.curve_styles.vals { let w = d.css[ci as usize].w; if w > 0.0 && fin(w) { used_widths.push(w); } }
    let mut non_jis = 0.0;
    for tg in &d.texts.vals { if sf::non_jis(&tg.text) { non_jis += 1.0; } }
    // ---- 書き出す ----
    let mut o: Vec<f64> = Vec::new();
    d.c.put_ents(&mut o);
    let put_s = |c: &mut Ctx, o: &mut Vec<f64>, s: &[u16]| { let i = c.sid(s); o.push(i as f64); };
    o.push(layer_assign.len() as f64);
    for (n, v) in &layer_assign { put_s(&mut d.c, &mut o, n); o.push(if *v { 1.0 } else { 0.0 }); }
    o.push(made_blocks.len() as f64);
    for &b in &made_blocks { let bk = &blks[b]; put_s(&mut d.c, &mut o, &bk.name); o.push(bk.mpt.0); o.push(bk.mpt.1); o.push(bk.list.len() as f64); o.extend(bk.list.iter().map(|&x| x as f64)); }
    o.push(entities.len() as f64);
    o.extend(entities.iter().map(|&x| x as f64));
    o.push(named.len() as f64);
    for (sname, b) in &named { put_s(&mut d.c, &mut o, sname); put_s(&mut d.c, &mut o, &blks[*b].name); }
    o.push(geo_blocks.len() as f64);
    for &b in &geo_blocks { put_s(&mut d.c, &mut o, &blks[b].name); }
    o.extend_from_slice(&[t.sheet.0, t.sheet.1]);
    o.push(title.len() as f64);
    for (k, v) in &title { put_s(&mut d.c, &mut o, &us(k)); put_s(&mut d.c, &mut o, v); }
    o.push(user_colors);
    o.push(user_fonts.len() as f64);
    for n in &user_fonts { put_s(&mut d.c, &mut o, n); }
    o.push(used_widths.len() as f64);
    o.extend_from_slice(&used_widths);
    o.push(non_jis);
    o.push(t.user_fonts.len() as f64);
    for (_, code, pit) in &t.user_fonts {
        o.push(*code as f64);
        match sf::user_font_pattern(pit) { Some(p) => { o.push(p.len() as f64); o.extend_from_slice(&p); } None => o.push(-1.0) }
    }
    Ok(o)
}

/// 線種の名前の形 ((SxfConstants.buildLineTypeMap()[名前] || []).slice())
fn line_type_dash(_d: &D, lt: &[u16]) -> Vec<f64> {
    let s = lossy(lt);
    for (k, (_, v)) in sf::SXF_FONTS.iter().enumerate() { if *v == s && k > 0 { return sf::font_pattern(k).to_vec(); } }
    let t = tb();
    let mut found: Option<Vec<f64>> = None;
    for (_, code, pit) in &t.user_fonts {
        if format!("SXF_USER_{}", crate::base::jsutil::js_num_str(*code as f64)) == s { found = Some(sf::user_font_pattern(pit).unwrap_or_default()); }
    }
    found.unwrap_or_default()
}
/// textColourOf
fn text_colour_of(d: &D, psa_ref: f64) -> Option<U16s> {
    let psa = get(psa_ref)?;
    if name_of(&psa) != b"PRESENTATION_STYLE_ASSIGNMENT" || pars(&psa).is_empty() { return None; }
    for r in prefs(pb(pars(&psa)[0])) {
        let font_ref = match meta_of(r) {
            Some(m) if m.text_style >= 0.0 => m.text_style,
            _ => match get(r) { Some(pl) if name_of(&pl) == b"TEXT_STYLE" && pars(&pl).len() >= 2 => pref(pb(pars(&pl)[1])), _ => -1.0 },
        };
        if let Some(c) = d.ts_colors.get(font_ref) && !c.is_empty() { return Some(c.clone()); }
    }
    None
}
/// textSpacingSlant (字間, 斜体の度)
fn text_spacing_slant(style_refs: &[f64]) -> (f64, f64) {
    for &pr in style_refs {
        let Some(psa) = get(pr) else { continue; };
        if name_of(&psa) != b"PRESENTATION_STYLE_ASSIGNMENT" || pars(&psa).is_empty() { continue; }
        for r in prefs(pb(pars(&psa)[0])) {
            if let Some(m) = meta_of(r) && (fin(m.spacing) || fin(m.slant)) { return (m.spacing, m.slant * 180.0 / PI); }
        }
    }
    (f64::NAN, f64::NAN)
}
/// rawName.replace(/^\$\$SXF_[A-Z]+_/, '')
fn strip_sxf_prefix(s: &[u16]) -> U16s {
    if starts_u(s, "$$SXF_") {
        let mut i = 6;
        while i < s.len() && (65..=90).contains(&s[i]) { i += 1; }
        if i > 6 {
            // [A-Z]+ は欲張りで、後ろの _ に合うまで戻る
            let mut j = i;
            while j > 6 { if j < s.len() && s[j] == 95 { return s[j + 1..].to_vec(); } j -= 1; }
        }
    }
    s.to_vec()
}
fn ent_prop(e: &Ent) -> u32 {   // 図形の属性の番号
    match e {
        Ent::Line { p, .. } | Ent::Poly { p, .. } | Ent::PolyLoop { p, .. } | Ent::Circle { p, .. } | Ent::Arc { p, .. } | Ent::Ellipse { p, .. } | Ent::Text { p, .. }
        | Ent::Spline { p, .. } | Ent::SplineLoop { p, .. } | Ent::Insert { p, .. } | Ent::Hatch { p, .. } | Ent::Wipeout { p, .. } | Ent::Solid { p, .. } | Ent::Point { p, .. } => *p,
    }
}
fn set_prop(e: &mut Ent, np: u32) {   // 図形の属性の番号を替える
    match e {
        Ent::Line { p, .. } | Ent::Poly { p, .. } | Ent::PolyLoop { p, .. } | Ent::Circle { p, .. } | Ent::Arc { p, .. } | Ent::Ellipse { p, .. } | Ent::Text { p, .. }
        | Ent::Spline { p, .. } | Ent::SplineLoop { p, .. } | Ent::Insert { p, .. } | Ent::Hatch { p, .. } | Ent::Wipeout { p, .. } | Ent::Solid { p, .. } | Ent::Point { p, .. } => *p = np,
    }
}
