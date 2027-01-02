//! 【追加 0.11056】注釈の図形の組み立て (CAD の共通の後始末)。0.11055 までの src/cad-engine/annot.ts の annotArrow・leaderArrow・
//!   buildTolerance・buildMesh・buildOleFrame・buildShapeMark・buildUnderlay・buildArcText の計算をそのまま写した
//!   (凍結した写しは tests/unit/ref/annot-ts.ts)。決まりの説明は annot.ts の各関数の注釈。TypeScript は答えの記録から図形を作るだけ。
//!   三角関数・hypot・min・max は JS の Math と同じ値 (acis.rs の部品)。字は UTF-16 のまま扱う。
//!
//! cad_annot_build(種類, 数の並び, 字の並び (UTF-16)) → OUT_F64 に記録、RESULT に描く字 (UTF-16 LE) をつないだもの:
//!   [1, 閉じ, m, 点 × m] 折れ線 / [2, 点, 点] 線 / [3, 点, 点, 点] 塗った三角 (4 つ目の点なし) / [4, 点, 倍率 x, y, 回転] ブロックの挿入 /
//!   [5, 点, 高さ, 向き, 幅係数, 横揃え, 縦揃え, 揃えの点があるか, (点), 字の始め, 字の長さ] 文字。
//!   点は [id, x, y]。id が入力の点の番号 (種類ごと、下の注釈) なら呼んだ側の物そのもの、ほかは作った点 (同じ id は同じ物)
use crate::cad::common::acis::{atan2, cos, hypot2, js_max, js_min, sin};
use crate::base::jsutil::js_ws;

const PI: f64 = std::f64::consts::PI;

#[derive(Clone, Copy)]
struct P { x: f64, y: f64, id: f64 }   // 点 (id は作った順の通し番号。同じ物の点かを JS が見分ける)
struct Out<'a> { o: &'a mut Vec<f64>, s: Vec<u16>, next: f64 }   // 出力 (数の並び・文字・次の点の番号)
impl Out<'_> {
    fn p(&mut self, x: f64, y: f64) -> P { self.next += 1.0; P { x, y, id: self.next } }   // 新しい点 (通し番号つき) を作る
    fn put(&mut self, q: P) { self.o.push(q.id); self.o.push(q.x); self.o.push(q.y); }   // 点の番号と座標を出力に足す
    fn poly(&mut self, closed: bool, pts: &[P]) { self.o.push(1.0); self.o.push(if closed { 1.0 } else { 0.0 }); self.o.push(pts.len() as f64); for q in pts { self.put(*q); } }   // 折れ線 (種類 1) を出力に足す
    fn line(&mut self, a: P, b: P) { self.o.push(2.0); self.put(a); self.put(b); }   // 線分 (種類 2) を出力に足す
    fn solid(&mut self, a: P, b: P, c: P) { self.o.push(3.0); self.put(a); self.put(b); self.put(c); }   // 塗りつぶし三角形 (種類 3) を出力に足す
    fn insert(&mut self, at: P, sx: f64, sy: f64, rot: f64) { self.o.push(4.0); self.put(at); self.o.extend_from_slice(&[sx, sy, rot]); }   // 部品の挿入 (種類 4、位置・拡大・回転) を出力に足す
    #[allow(clippy::too_many_arguments)]
    fn text(&mut self, at: P, h: f64, rot: f64, wf: f64, ha: f64, va: f64, align: Option<P>, s: &[u16]) {   // 文字 (種類 5) を出力に足す
        self.o.push(5.0); self.put(at); self.o.extend_from_slice(&[h, rot, wf, ha, va]);
        match align { Some(q) => { self.o.push(1.0); self.put(q); } None => self.o.push(0.0) }
        self.o.push(self.s.len() as f64); self.o.push(s.len() as f64);
        self.s.extend_from_slice(s);
    }
}
fn finite(q: P) -> bool { q.x.is_finite() && q.y.is_finite() }   // 座標が有限か
fn u16s(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // 文字列を UTF-16 の列にする
fn ws16(c: u16) -> bool { char::from_u32(c as u32).is_some_and(js_ws) }   // JS の空白文字か
/// s.trim()
fn trim(s: &[u16]) -> &[u16] {
    let mut a = 0; let mut b = s.len();
    while a < b && ws16(s[a]) { a += 1; }
    while b > a && ws16(s[b - 1]) { b -= 1; }
    &s[a..b]
}
/// Array.from(s).length (サロゲートの対は 1 字)
fn cp_count(s: &[u16]) -> usize {
    let mut n = 0; let mut i = 0;
    while i < s.len() { if (0xd800..0xdc00).contains(&s[i]) && i + 1 < s.len() && (0xdc00..0xe000).contains(&s[i + 1]) { i += 2; } else { i += 1; } n += 1; }
    n
}
/// s.replace(/[\x00-\x1f]/g, '')
fn strip_ctl(s: &[u16]) -> Vec<u16> { s.iter().copied().filter(|&c| c >= 0x20).collect() }
fn is_alpha(c: u16) -> bool { (b'A' as u16..=b'Z' as u16).contains(&c) || (b'a' as u16..=b'z' as u16).contains(&c) }   // ASCII の英字か
fn ieq(c: u16, b: u8) -> bool { c < 128 && (c as u8).eq_ignore_ascii_case(&b) }   // UTF-16 の字 c が ASCII の b と (大文字小文字を区別せず) 等しいか

/// 矢印 1 つ (annotArrow)。block は名前 (None・空は既定の三角)
fn arrow(o: &mut Out, tip: P, from: P, size: f64, block: Option<&[u16]>) {
    if !(size > 0.0) || !size.is_finite() { return; }
    let (dx, dy) = (tip.x - from.x, tip.y - from.y);
    let d = hypot2(dx, dy);
    if !(d > 0.0) { return; }
    let blk = block.filter(|b| !b.is_empty());
    if let Some(b) = blk {
        let up: String = char::decode_utf16(b.iter().copied()).map(|r| match r { Ok(c) => c.to_uppercase().collect::<String>(), Err(_) => "\u{fffd}".into() }).collect();
        if up == "_NONE" { return; }
    }
    let (ux, uy) = (dx / d, dy / d);
    if blk.is_some() { o.insert(tip, size, size, atan2(uy, ux) * 180.0 / PI); return; }
    let (bx, by, w) = (tip.x - ux * size, tip.y - uy * size, size / 6.0);
    let a = o.p(bx - uy * w, by + ux * w);
    let b = o.p(bx + uy * w, by - ux * w);
    o.solid(tip, a, b);
}

// ---- 幾何公差 ----
const GDT: [(char, char); 19] = [('a', '∠'), ('b', '⟂'), ('c', '▱'), ('d', '⌓'), ('e', '○'), ('f', '∥'), ('g', '⌭'), ('h', '↗'), ('i', '⌯'), ('j', '⌖'),
    ('k', '⌒'), ('l', 'Ⓛ'), ('m', 'Ⓜ'), ('n', '⌀'), ('p', 'Ⓟ'), ('r', '◎'), ('s', 'Ⓢ'), ('t', '⌰'), ('u', '⏤')];
/// {\F…gdt…;字…} の中の字を記号に (Array.from(x).map(ch => GDT[ch.toLowerCase()] || ch))
fn gdt_map(x: &[u16], out: &mut Vec<u16>) {
    for r in char::decode_utf16(x.iter().copied()) {
        match r {
            Ok(c) => {
                let low: String = c.to_lowercase().collect();
                let mut ch = low.chars();
                let hit = match (ch.next(), ch.next()) { (Some(l), None) => GDT.iter().find(|g| g.0 == l).map(|g| g.1), _ => None };
                let mut b = [0u16; 2];
                out.extend_from_slice(hit.unwrap_or(c).encode_utf16(&mut b));
            }
            Err(e) => out.push(e.unpaired_surrogate()),
        }
    }
}
/// 公差の枠の字 (tolCellText)
fn tol_cell_text(s: &[u16]) -> Vec<u16> {
    // 1) /\{\\F[^;]*gdt[^;]*;([^}]*)\}/gi
    let mut t: Vec<u16> = Vec::with_capacity(s.len());
    let mut i = 0;
    'scan: while i < s.len() {
        if s[i] == b'{' as u16 && i + 2 < s.len() && s[i + 1] == b'\\' as u16 && ieq(s[i + 2], b'F') {
            // ; までの間に gdt があるか
            let mut j = i + 3;
            while j < s.len() && s[j] != b';' as u16 { j += 1; }
            let seg = &s[i + 3..j];
            let has = seg.windows(3).any(|w| ieq(w[0], b'g') && ieq(w[1], b'd') && ieq(w[2], b't'));
            if has && j < s.len() {
                let mut k = j + 1;
                while k < s.len() && s[k] != b'}' as u16 { k += 1; }
                if k < s.len() { gdt_map(&s[j + 1..k], &mut t); i = k + 1; continue 'scan; }
            }
        }
        t.push(s[i]);
        i += 1;
    }
    // 2) /\\[A-Za-z][^;\\{}]*;/g → ''
    let mut u: Vec<u16> = Vec::with_capacity(t.len());
    let mut i = 0;
    while i < t.len() {
        if t[i] == b'\\' as u16 && i + 1 < t.len() && is_alpha(t[i + 1]) {
            let mut j = i + 2;
            while j < t.len() && !b";\\{}".iter().any(|&c| t[j] == c as u16) { j += 1; }
            if j < t.len() && t[j] == b';' as u16 { i = j + 1; continue; }
        }
        u.push(t[i]);
        i += 1;
    }
    // 3) /[{}]/g → ''
    let mut v: Vec<u16> = u.into_iter().filter(|&c| c != b'{' as u16 && c != b'}' as u16).collect();
    // 4) %%c → ⌀、%%d → °、%%p → ± (この順に 1 度ずつ)
    for (lo, rep) in [(b'c', '⌀'), (b'd', '°'), (b'p', '±')] {
        let mut w = Vec::with_capacity(v.len());
        let mut i = 0;
        while i < v.len() {
            if v[i] == b'%' as u16 && i + 2 < v.len() && v[i + 1] == b'%' as u16 && ieq(v[i + 2], lo) { w.push(rep as u16); i += 3; continue; }
            w.push(v[i]);
            i += 1;
        }
        v = w;
    }
    v
}
/// String(text).split(/\^J|\n|\r\n?/)
fn split_rows(s: &[u16]) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let (mut a, mut i) = (0, 0);
    while i < s.len() {
        let c = s[i];
        let n = if c == b'^' as u16 && i + 1 < s.len() && s[i + 1] == b'J' as u16 { 2 }
            else if c == b'\n' as u16 { 1 }
            else if c == b'\r' as u16 { if i + 1 < s.len() && s[i + 1] == b'\n' as u16 { 2 } else { 1 } }
            else { 0 };
        if n > 0 { out.push(&s[a..i]); i += n; a = i; } else { i += 1; }
    }
    out.push(&s[a..]);
    out
}
/// row.split(/%%v/i)
fn split_cells(s: &[u16]) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let (mut a, mut i) = (0, 0);
    while i < s.len() {
        if s[i] == b'%' as u16 && i + 2 < s.len() && s[i + 1] == b'%' as u16 && ieq(s[i + 2], b'v') { out.push(&s[a..i]); i += 3; a = i; } else { i += 1; }
    }
    out.push(&s[a..]);
    out
}
fn tolerance(o: &mut Out, d: &[f64], text: &[u16]) {   // 幾何公差の枠 (記号・値・基準の欄) を描く線と文字にする。文字の高さと隙間が無ければ 2.5・高さの 1/4 を使う
    let (insx, insy, xdx, xdy, height, gap) = (d[0], d[1], d[2], d[3], d[4], d[5]);
    let h = if height > 0.0 && height.is_finite() { height } else { 2.5 };
    let g = if gap > 0.0 && gap.is_finite() { gap } else { h * 0.25 };
    let dl = hypot2(xdx, xdy);
    let (ux, uy) = if dl > 0.0 { (xdx / dl, xdy / dl) } else { (1.0, 0.0) };
    let (vx, vy) = (-uy, ux);
    let rot = atan2(uy, ux) * 180.0 / PI;
    let row_h = h + 2.0 * js_max(g, h * 0.5);
    let mut y = 0.0;
    for row in split_rows(text) {
        let cells = split_cells(row);
        if trim(row).is_empty() { y -= row_h; continue; }
        let mut x = 0.0;
        for c in &cells {
            let t = tol_cell_text(c);
            let tt = trim(&t);
            let w = js_max(row_h, cp_count(tt) as f64 * h * 0.9 + 2.0 * g + h * 0.2);
            if !tt.is_empty() || cells.len() > 1 {
                let mut pp = |a: f64, b: f64| o.p(insx + ux * a + vx * b, insy + uy * a + vy * b);
                let q = [pp(x, y), pp(x + w, y), pp(x + w, y - row_h), pp(x, y - row_h)];
                o.poly(true, &q);
                if !tt.is_empty() {
                    let mid = o.p(insx + ux * (x + w / 2.0) + vx * (y - row_h / 2.0), insy + uy * (x + w / 2.0) + vy * (y - row_h / 2.0));
                    let tt = tt.to_vec();
                    o.text(mid, h, rot, 1.0, 4.0, 0.0, Some(mid), &tt);
                }
            }
            x += w;
        }
        y -= row_h;
    }
}

/// JS の arr.slice(start, end) の範囲 (ToIntegerOrInfinity と負の数は後ろから)
fn slice_range(len: usize, start: f64, end: f64) -> (usize, usize) {
    let rel = |v: f64| -> usize {
        let t = if v.is_nan() { 0.0 } else { v.trunc() };
        let l = len as f64;
        (if t < 0.0 { js_max(l + t, 0.0) } else { js_min(t, l) }) as usize
    };
    let (a, b) = (rel(start), rel(end));
    (a, if b > a { b } else { a })
}
fn mesh(o: &mut Out, d: &[f64]) {   // メッシュを描く。辺 (2 つ組) があれば線に、無ければ面 (点の数つきの並び) を折れ線・多角形にする。範囲外の番号は捨てる
    let (np, nf, ne) = (d[0], d[1] as usize, d[2] as usize);
    let faces = &d[3..3 + nf];
    let edges = &d[3 + nf..3 + nf + ne];
    let ok = |k: f64| k.is_finite() && k.trunc() == k && k >= 0.0 && k < np;
    let pt = |k: f64| P { x: 0.0, y: 0.0, id: k + 1.0 };
    if edges.len() >= 2 {
        let mut k = 0;
        while k + 1 < edges.len() {
            let (a, b) = (edges[k], edges[k + 1]);
            if ok(a) && ok(b) { o.line(pt(a), pt(b)); }
            k += 2;
        }
    } else {
        let mut k = 0.0f64;
        while k < faces.len() as f64 {
            // faces[k] (k が整数でなければ undefined = NaN とみなす)
            let n = if k.trunc() == k && k >= 0.0 { faces[k as usize] } else { f64::NAN };
            let (a, b) = slice_range(faces.len(), k + 1.0, k + 1.0 + n);
            let idx: Vec<P> = faces[a..b].iter().copied().filter(|&j| ok(j)).map(pt).collect();
            if idx.len() >= 2 { o.poly(idx.len() >= 3, &idx); }
            k += 1.0 + js_max(0.0, n);
        }
    }
}
fn ole(o: &mut Out, d: &[f64], name: Option<&[u16]>) {   // OLE の貼り付けの枠 (2 点の長方形) を、名前の文字つきの枠にする。2 点が縦か横にそろっていれば何も描かない
    let a = P { x: d[0], y: d[1], id: 1.0 };
    let b = P { x: d[2], y: d[3], id: 2.0 };
    if !(finite(a) && finite(b)) || a.x == b.x || a.y == b.y { return; }
    let h = (a.y - b.y).abs() * 0.06;
    let q1 = o.p(b.x, a.y);
    let q3 = o.p(a.x, b.y);
    o.poly(true, &[a, q1, b, q3]);
    let at = o.p(js_min(a.x, b.x) + h * 0.5, js_max(a.y, b.y) - h * 1.5);
    let mut s = u16s("[OLE] ");
    match name { Some(n) if !n.is_empty() => s.extend(strip_ctl(n)), _ => s.extend(u16s("OLE")) }
    o.text(at, h, 0.0, 1.0, 0.0, 0.0, None, &s);
}
fn shape(o: &mut Out, d: &[f64]) {   // 図形データ d (位置・大きさ・回転で始まる) から形を作って出力に足す
    let (ix, iy, size, rot) = (d[0], d[1], d[2], d[3]);
    if !(ix.is_finite() && iy.is_finite() && size > 0.0 && size.is_finite()) { return; }
    let a = (if rot.is_finite() { rot } else { 0.0 }) * PI / 180.0;
    let (c, s) = (cos(a) * size, sin(a) * size);
    let mut at = |u: f64, v: f64| o.p(ix + u * c - v * s, iy + u * s + v * c);
    let q = [at(0.0, 0.0), at(1.0, 0.0), at(1.0, 1.0), at(0.0, 1.0)];
    o.poly(true, &q);
}
fn underlay(o: &mut Out, d: &[f64], typ: &[u16], file: Option<&[u16]>) {   // PDF・DWF などの下敷き (underlay) の挿入位置・倍率・回転・切り抜きの枠・ファイル名を、枠と文字の描画にする
    let ins = P { x: d[0], y: d[1], id: 1.0 };
    let (sx, sy, rot) = (d[2], d[3], d[4]);
    let n = d[5] as usize;
    let clip: Vec<(f64, f64)> = (0..n).map(|i| (d[6 + 2 * i], d[7 + 2 * i])).collect();
    let a = rot * PI / 180.0;
    let (c, s) = (cos(a), sin(a));
    let pts: Vec<(f64, f64)> = if clip.len() == 2 { let (q0, q1) = (clip[0], clip[1]); vec![q0, (q1.0, q0.1), q1, (q0.0, q1.1)] } else { clip };
    // '[' + type.replace('UNDERLAY', '') + '] ' + 名前 (最後の \ か / の後)
    let mut label = u16s("[");
    let key = u16s("UNDERLAY");
    match typ.windows(key.len()).position(|w| w == key.as_slice()) {
        Some(p) => { label.extend_from_slice(&typ[..p]); label.extend_from_slice(&typ[p + key.len()..]); }
        None => label.extend_from_slice(typ),
    }
    label.extend(u16s("] "));
    if let Some(f) = file.filter(|f| !f.is_empty()) {
        let cut = f.iter().rposition(|&c| c == b'\\' as u16 || c == b'/' as u16).map_or(0, |p| p + 1);
        label.extend_from_slice(&f[cut..]);
    }
    let h = js_max(sy.abs(), 1e-9) * 0.2;
    if pts.len() >= 3 {
        let w: Vec<P> = pts.iter().map(|&(qx, qy)| o.p(ins.x + (qx * sx) * c - (qy * sy) * s, ins.y + (qx * sx) * s + (qy * sy) * c)).collect();
        o.poly(true, &w);
        let (mut y0, mut x0, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for q in &w { x0 = js_min(x0, q.x); y0 = js_min(y0, q.y); y1 = js_max(y1, q.y); }
        let th = (y1 - y0) * 0.04;
        if th > 0.0 { let at = o.p(x0 + th * 0.5, y1 - th * 1.5); o.text(at, th, 0.0, 1.0, 0.0, 0.0, None, &label); }
    } else { o.text(ins, h, rot, 1.0, 0.0, 0.0, None, &label); }
}
/// 1 文字の幅のおおよそ (arcCharW)
fn arc_char_w(c: u32) -> f64 {
    if c >= 0x1100 && !(0xFF61..=0xFF9F).contains(&c) { return 1.0; }
    if c == b' ' as u32 { return 0.35; }
    if c < 128 && b"iIl1.,:;!|'`()[]".contains(&(c as u8)) { return 0.3; }
    if c == b'-' as u32 || c == 0xFF70 || (0xFF61..=0xFF9F).contains(&c) { return 0.45; }
    if (b'A' as u32..=b'Z' as u32).contains(&c) || (c < 128 && b"mwMW@%".contains(&(c as u8))) { return 0.75; }
    0.6
}
fn or0(v: f64) -> f64 { if v != 0.0 && !v.is_nan() { v } else { 0.0 } }   // NaN や 0 を 0 にそろえる
fn arc_text(o: &mut Out, d: &[f64], text: &[u16]) {   // 弧に沿った文字を、中心・半径・始終の角度・字間・向きに従って 1 字ずつの置き場にする
    let (cx, cy, radius, sdeg, edeg, height, wf0, char_sp, off_arc, off_right, off_left) = (d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], d[9], d[10]);
    let (reverse, direction, align, position) = (d[11] != 0.0, d[12], d[13], d[14]);
    // 字 (サロゲートの対は 1 字、対になっていないものも 1 字)
    let st = strip_ctl(text);
    let mut chars: Vec<(u32, Vec<u16>)> = Vec::new();
    let mut i = 0;
    while i < st.len() {
        let c = st[i];
        if (0xd800..0xdc00).contains(&c) && i + 1 < st.len() && (0xdc00..0xe000).contains(&st[i + 1]) {
            chars.push((0x10000 + ((c as u32 - 0xd800) << 10) + (st[i + 1] as u32 - 0xdc00), st[i..i + 2].to_vec())); i += 2;
        } else { chars.push((c as u32, vec![c])); i += 1; }
    }
    if chars.is_empty() || !(radius > 0.0) || !(height > 0.0) || !(radius + height).is_finite() { return; }
    if reverse { chars.reverse(); }
    let h = height;
    let wf = if wf0 > 0.0 { wf0 } else { 1.0 };
    let outward = direction == 1.0;
    let off = js_max(0.0, or0(off_arc));
    let mut rb = radius;
    if position == 1.0 { rb = if outward { radius + off } else { radius + off + h }; }
    else if position == 2.0 { rb = if outward { radius - off - h } else { radius - off }; }
    if !(rb > 0.0) { rb = radius; }
    let dd = PI / 180.0;
    let (mut a0, mut a1) = (sdeg * dd, edeg * dd);
    if !(a0.abs() < 1e9 && a1.abs() < 1e9) { a0 %= 2.0 * PI; a1 %= 2.0 * PI; }
    while a1 <= a0 { a1 += 2.0 * PI; }
    let span = (a1 - a0) * rb;
    let ws: Vec<f64> = chars.iter().map(|c| arc_char_w(c.0) * h * wf).collect();
    let sp = if char_sp.is_finite() { char_sp } else { 0.0 };
    let n = chars.len() as f64;
    let total = ws.iter().fold(0.0, |t, w| t + w) + sp * (n - 1.0);
    let (lo, ro) = (js_max(0.0, or0(off_left)), js_max(0.0, or0(off_right)));
    let room = span - lo - ro;
    let (mut start, mut gap) = (lo, sp);
    if align == 1.0 && chars.len() > 1 && room > 0.0 { gap = sp + (room - total) / (n - 1.0); }
    else if align == 1.0 && room > 0.0 { start = lo + (room - total) / 2.0; }
    else if align == 3.0 { start = span - ro - total; }
    else if align == 4.0 { start = lo + (room - total) / 2.0; }
    let mut dpos = start;
    for (i, ch) in chars.iter().enumerate() {
        let mid = dpos + ws[i] / 2.0;
        dpos += ws[i] + gap;
        if ch.0 == b' ' as u32 { continue; }
        let ang = if outward { a1 - mid / rb } else { a0 + mid / rb };
        let pt = o.p(cx + rb * cos(ang), cy + rb * sin(ang));
        let rot = (ang / dd) + (if outward { -90.0 } else { 90.0 });
        o.text(pt, h, rot, wf, 1.0, 0.0, Some(pt), &ch.1);
    }
}

// ---- マルチ引出線 ----
/// 【追加 0.11112】マルチ引出線 (buildMLeader)。線ごとに数でない点を除き、2 点以上なら スプライン (3 点以上で当てはめられたとき) か折れ線、
/// 印があれば先の点に矢印。文字と挿入は大きさ・向きの既定を入れた数だけ返す
fn mleader(o: &mut Out, d: &[f64], block: Option<&[u16]>) {
    let (spline, size) = (d[0] != 0.0, d[1]);
    let nl = d[13] as usize;
    let mut at = 14;
    let mut id = 3.0;
    for _ in 0..nl {
        let (has_arrow, m) = (d[at] != 0.0, d[at + 1] as usize);
        at += 2;
        let mut f: Vec<P> = Vec::new();
        for i in 0..m {
            let q = P { x: d[at + 2 * i], y: d[at + 2 * i + 1], id: id + i as f64 };
            if finite(q) { f.push(q); }
        }
        at += 2 * m;
        id += m as f64;
        if f.len() < 2 { continue; }
        let mut done = false;
        if spline && f.len() >= 3 {
            let mut inp = vec![f.len() as f64, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, f64::NAN, f64::NAN, f64::NAN, 0.0];
            for q in &f { inp.push(q.x); inp.push(q.y); }
            let mut r = Vec::new();
            if crate::cad::common::spline::fit(&inp, &mut r).is_some() {
                o.o.push(6.0); o.o.push(f.len() as f64);
                for q in &f { o.o.push(q.id); }
                let nk = r[1] as usize;
                o.o.extend_from_slice(&r[1..2 + nk]);
                let nc = r[2 + nk] as usize;
                o.o.push(nc as f64);
                for c in 0..nc {
                    let j = 3 + nk + 3 * c;
                    let q = if r[j] != 0.0 { f[r[j] as usize - 1] } else { o.p(r[j + 1], r[j + 2]) };
                    o.put(q);
                }
                done = true;
            }
        }
        if !done { o.poly(false, &f); }
        if has_arrow {
            let mut k = 1;
            while k < f.len() - 1 && f[k].x == f[0].x && f[k].y == f[0].y { k += 1; }
            arrow(o, f[0], f[k], size, block);
        }
    }
    if d[2] != 0.0 && d[3].is_finite() && d[4].is_finite() {
        let (h, w, att) = (d[5], d[6], d[7]);
        o.o.extend_from_slice(&[7.0, if h > 0.0 { h } else { 2.5 }, or0(d[8]), if w > 0.0 { w } else { 0.0 }, if (1.0..=9.0).contains(&att) { att } else { 1.0 }]);
    }
    if d[9] != 0.0 {
        let or1 = |v: f64| if v != 0.0 && !v.is_nan() { v } else { 1.0 };
        o.o.extend_from_slice(&[8.0, or1(d[10]), or1(d[11]), or0(d[12])]);
    }
}


// 【追加 0.11056】注釈の図形を組み立てる。(下の cad_annot_build の説明。種類 10 は MTEXT の背景) 種類と入力 (数・字):
//   1 矢印 [先 x, y (点 1), 手前 x, y (点 2), 大きさ]、字 = ブロックの名前 (長さ −1 は無し)
//   2 引出線の矢印 [大きさ, n, 点 × n (点 1〜n)]、字 = ブロックの名前
//   3 幾何公差 [挿入点 x, y, 向き x, y, 文字の高さ, すき間]、字 = 文
//   4 MESH の線 [点の数, 面の並びの数, 辺の並びの数, 面…, 辺…] (点 k は id k+1)
//   5 OLE の枠 [左上 x, y (点 1), 右下 x, y (点 2)]、字 = 名前
//   6 形の印 [挿入点 x, y, 大きさ, 向き]
//   7 下敷き [挿入点 x, y (点 1), 倍率 x, y, 向き, 切り抜きの点の数 n, 点 × n]、字 = 種類と名前 (長さは数の並びの後ろ 2 つ)
//   9 マルチ引出線 [スプラインか, 矢印の大きさ, 文字があるか, 挿入点 x, y, 高さ, 幅, 付け位置, 向き, 挿入があるか, 倍率 x, y, 向き, 線の数,
//     (矢印か, 点の数 m, 点 × m) × 線の数] (点の番号は 3 から順に)、字 = 矢印のブロックの名前。記録 6 スプライン [通過点の数 m, 番号 × m,
//     ノットの数, ノット…, 制御点の数, 点…]・7 文字 [高さ, 向き, 幅, 付け位置]・8 挿入 [倍率 x, y, 向き]
//   8 円弧に沿う文字 [中心 x, y, 半径, 始め, 終わり, 高さ, 幅係数, 字間, 円弧からの離れ, 右の離れ, 左の離れ, 逆さ, 向き, 揃え, 位置]、字 = 文
/// 【追加 0.11181】MTEXT の背景と文字の枠の箱 (annot.ts の mtextBackground の計算)。d = [印, 高さ, 幅 41, 組み版の行の数 (41 が無ければ NaN),
///   行送り, 付け位置, 回転, 裏向き, 位置 x, y, 段組みか, 種類, 数, 段の幅, 間, 高さの数, 高さ…, colH, defH, 塗りの倍率]、text は書式を外した字。
///   出力 [0] (背景なし) か [1, 箱の数, 箱ごとに (塗りの余白の 4 点 xy, 余白 0 の 4 点 xy)]
fn mtext_bg(o: &mut Out, d: &[f64], text: &[u16]) {
    let g = |i: usize| d.get(i).copied().unwrap_or(f64::NAN);
    let (_flags, h, ref_w, lay_n, spacing, ap0, rot, back, px, py) = (g(0), g(1), g(2), g(3), g(4), g(5), g(6), g(7) != 0.0, g(8), g(9));
    let has_cols = g(10) != 0.0;
    let (ctype, ccount, cwidth, cgutter) = (g(11), g(12), g(13), g(14));
    let nh = g(15) as usize;
    let heights: Vec<f64> = (0..nh).map(|i| g(16 + i)).collect();
    let (col_h, def_h, scale) = (g(16 + nh), g(17 + nh), g(18 + nh));
    let lines: Vec<&[u16]> = text.split(|&c| c == 10).collect();
    let nl = lines.len() as f64;
    let n = if ref_w > 0.0 { js_max(nl, lay_n) } else { nl };
    let mut longest = 0usize;
    if !(ref_w > 0.0) { for l in &lines { let k = cp_count(l); if k > longest { longest = k; } } }
    let w = if ref_w > 0.0 { ref_w } else { longest as f64 * h * 0.8 };
    let or1 = |v: f64| if v != 0.0 && !v.is_nan() { v } else { 1.0 };
    let hh = h + (n - 1.0) * h * 5.0 / 3.0 * or1(spacing);
    let ap = if (1.0..=9.0).contains(&ap0) { ap0 } else { 1.0 };
    let (col, row) = ((ap - 1.0) % 3.0, ((ap - 1.0) / 3.0).floor());
    let a = or0(rot) * std::f64::consts::PI / 180.0;
    let (c, s) = (cos(a), sin(a));
    let put = |out: &mut Vec<f64>, pts: [[f64; 2]; 4], f: f64| {
        for [u, v0] in pts { let v = v0 * f; out.push(px + u * c - v * s); out.push(py + u * s + v * c); }
    };
    if !text.iter().any(|&ch| !ws16(ch)) { o.o.push(0.0); return; }
    let mg_fill = js_max(0.0, (if scale > 0.0 { scale } else { 1.5 }) - 1.0) * h;
    let mut boxes: Vec<f64> = Vec::new();
    let mut nb = 0usize;
    if has_cols && ctype > 0.0 && cwidth > 0.0 {
        let c0 = if ccount != 0.0 && !ccount.is_nan() { ccount } else if !heights.is_empty() { heights.len() as f64 } else { 1.0 };
        let cnt = js_min(js_max(1.0, c0), 1000.0);   // 壊れた・作り込んだ段の数で枠を作り続けない
        let mut i = 0.0;
        while i < cnt {
            let ch = if !heights.is_empty() { heights[(i as usize).min(heights.len() - 1)] } else if def_h != 0.0 && !def_h.is_nan() { def_h } else { hh };
            let x0c = i * (cwidth + cgutter);
            for mg in [mg_fill, 0.0] { put(&mut boxes, [[x0c - mg, -ch - mg], [x0c + cwidth + mg, -ch - mg], [x0c + cwidth + mg, mg], [x0c - mg, mg]], 1.0); }
            nb += 1;
            i += 1.0;
        }
    } else if col_h > 0.0 {
        let ch = col_h;
        for mg in [mg_fill, 0.0] { put(&mut boxes, [[-mg, -ch - mg], [w + mg, -ch - mg], [w + mg, mg], [-mg, mg]], 1.0); }
        nb = 1;
    } else {
        let f = if back { -1.0 } else { 1.0 };
        for mg in [mg_fill, 0.0] {
            let x0 = -col * w / 2.0 - mg;
            let x1 = x0 + w + 2.0 * mg;
            let y1 = row * hh / 2.0 + mg;
            let y0 = y1 - hh - 2.0 * mg;
            put(&mut boxes, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], f);
        }
        nb = 1;
    }
    o.o.push(1.0);
    o.o.push(nb as f64);
    o.o.extend_from_slice(&boxes);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn cad_annot_build(kind: u32, ptr: *const f64, n: usize, tp: *const u16, tn: isize) { unsafe {   // 注記図形 (kind) を作って出力に出す (tn が負なら文字なし)
    let d = if n == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, n) };
    let t: Option<&[u16]> = if tn < 0 { None } else if tn == 0 { Some(&[][..]) } else { Some(std::slice::from_raw_parts(tp, tn as usize)) };
    let ov = &mut *(&raw mut crate::OUT_F64);
    ov.clear();
    let mut o = Out { o: ov, s: Vec::new(), next: 1e6 };
    let tx = t.unwrap_or(&[]);
    match kind {
        1 => arrow(&mut o, P { x: d[0], y: d[1], id: 1.0 }, P { x: d[2], y: d[3], id: 2.0 }, d[4], t),
        2 => {
            let (size, m) = (d[0], d[1] as usize);
            if m >= 2 {
                let pt = |i: usize| P { x: d[2 + 2 * i], y: d[3 + 2 * i], id: (i + 1) as f64 };
                let mut k = 1;
                while k < m - 1 && pt(k).x == pt(0).x && pt(k).y == pt(0).y { k += 1; }
                if !(hypot2(pt(k).x - pt(0).x, pt(k).y - pt(0).y) < 2.0 * size) { arrow(&mut o, pt(0), pt(k), size, t); }
            }
        }
        3 => tolerance(&mut o, d, tx),
        4 => mesh(&mut o, d),
        5 => ole(&mut o, d, t),
        6 => shape(&mut o, d),
        7 => {
            let (lt, lf) = (d[n - 2], d[n - 1]);
            let typ = &tx[..lt as usize];
            let file = if lf < 0.0 { None } else { Some(&tx[lt as usize..lt as usize + lf as usize]) };
            underlay(&mut o, &d[..n - 2], typ, file);
        }
        8 => arc_text(&mut o, d, tx),
        9 => mleader(&mut o, d, t),
        10 => mtext_bg(&mut o, d, tx),   // 【追加 0.11181】
        _ => {}
    }
    let s = std::mem::take(&mut o.s);
    crate::set_result(s.iter().flat_map(|c| c.to_le_bytes()).collect());
}}
