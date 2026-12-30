// 【追加 0.11946】本文で探す・成果品の比べ合わせのための xlsx の XML の読み (src/common/office-diff.ts から。0.11945 までは TypeScript の正規表現、
//   控えは tests/unit/ref/small-11946/office-diff.ts)。表示用の読み (xlsx.rs) と違い、XML を木にせず、要る要素を文字のまま探す (壊れた XML でも読める所を読む)。
// 要素の名前の接頭辞 (x:row など。Open XML SDK の書き方) は在っても無くてもよい。閉じは同じ接頭辞のものを探す。入力は UTF-16、文は OUT_TEXT、並びは OUT_F64
use crate::delivery::chalkboard::decode_ents;
use crate::office::ooxml::xlsx::unescape_x;
use crate::base::xml::{js_number, js_ws, trim};
use crate::{text_clear, text_push_u16, OUT_F64};

type S = Vec<u16>;   // UTF-16 の文字
fn sl<'a>(p: *const u16, n: usize) -> &'a [u16] { if n == 0 { &[] } else { unsafe { std::slice::from_raw_parts(p, n) } } }   // 呼び手が渡した UTF-16 の並び (0 個なら空)
fn is_w(c: u16) -> bool { c < 0x80 && ((c as u8).is_ascii_alphanumeric() || c == 0x5F) }   // 英数字か _ か (正規表現の \w)
fn starts(s: &[u16], i: usize, t: &str) -> bool { s.len() >= i + t.len() && t.bytes().enumerate().all(|(k, c)| s[i + k] == c as u16) }   // 位置 i から t (ASCII) か
fn bnd(s: &[u16], i: usize) -> bool { (i > 0 && is_w(s[i - 1])) != (i < s.len() && is_w(s[i])) }   // 位置 i が語の境目か (正規表現の \b)
fn pos(s: &[u16], from: usize, c: u8) -> Option<usize> { s.get(from..)?.iter().position(|&x| x == c as u16).map(|k| from + k) }   // from から後で最初の字 c の位置

/// 名前の後ろの決まり
#[derive(Clone, Copy, PartialEq)]
enum After {
    Bound,   // 名前がそこで終わる (\b)
    Space,   // 空白で始まる属性か、すぐ > か />
}
/// i の < から始まる「接頭辞:名前」の候補 (接頭辞の終わり, 名前の終わり)。接頭辞つきを先に試す
fn opens(s: &[u16], i: usize, name: &str, after: After) -> [Option<(usize, usize)>; 2] {
    let mut k = i + 1;
    while k < s.len() && (is_w(s[k]) || s[k] == 0x2E || s[k] == 0x2D) { k += 1; }
    let ok = |a: usize| {
        let e = a + name.len();
        let hit = starts(s, a, name) && match after {
            After::Bound => bnd(s, e),
            After::Space => s.get(e).is_some_and(|&c| js_ws(c) || c == 0x3E) || starts(s, e, "/>"),
        };
        if hit { Some((a, e)) } else { None }
    };
    [if k > i + 1 && k < s.len() && s[k] == 0x3A { ok(k + 1) } else { None }, ok(i + 1)]
}
/// </接頭辞 名前> を from から探す。(始まり, 終わり)
struct Closer { dead: Vec<S> }   // 後ろに閉じが無いと分かった名前 (同じ物を何度も終わりまで探さない)
impl Closer {
    fn find(&mut self, s: &[u16], from: usize, prefix: &[u16], name: &str) -> Option<(usize, usize)> {   // from から後の閉じタグの始まりと終わり (無かった名前は控え、次からは探さない)
        let mut key: S = vec![0x3C, 0x2F];
        key.extend_from_slice(prefix);
        key.extend(name.bytes().map(|c| c as u16));
        key.push(0x3E);
        if self.dead.contains(&key) { return None; }
        let mut i = from;
        while let Some(q) = pos(s, i, b'<') {
            if s[q..].starts_with(&key) { return Some((q, q + key.len())); }
            i = q + 1;
        }
        self.dead.push(key);
        None
    }
}
/// 開きのタグ 1 つと中身。空の要素 (/>) は body が None
struct El { attrs: (usize, usize), body: Option<(usize, usize)>, end: usize }
/// <名前 属性/> か <名前 属性>中身</名前> の、from から後ろの最初のもの。empty = 空の要素 (/>) を見分けるか
fn next_el(s: &[u16], from: usize, name: &str, after: After, empty: bool, cl: &mut Closer) -> Option<El> {
    let mut i = from;
    while let Some(q) = pos(s, i, b'<') {
        for (a, e) in opens(s, q, name, after).into_iter().flatten() {
            let Some(g) = pos(s, e, b'>') else { return None };   // 【変更 0.14371】後ろに > が無ければ、後の < でも見つからない (壊れた入力で、< ごとに終わりまで探さない)
            let sp = after == After::Space && js_ws(s[e]);
            if empty && s[g - 1] == 0x2F && g > e + sp as usize { return Some(El { attrs: (e, g - 1), body: None, end: g + 1 }); }
            if let Some((b, end)) = cl.find(s, g + 1, &s[q + 1..a], name) { return Some(El { attrs: (e, g), body: Some((g + 1, b)), end }); }
        }
        i = q + 1;
    }
    None
}
/// <名前 …>文字</名前> (文字に < を含まない) の、from から後ろの最初のもの。(文字の範囲, 終わり)。attrs = 属性があってもよいか
fn next_text(s: &[u16], from: usize, name: &str, attrs: bool) -> Option<((usize, usize), usize)> {
    let mut i = from;
    while let Some(q) = pos(s, i, b'<') {
        for (a, e) in opens(s, q, name, After::Space).into_iter().flatten() {
            let g = if s[e] == 0x3E { e } else if attrs && js_ws(s[e]) { match pos(s, e, b'>') { Some(g) => g, None => return None } } else { continue };   // 【変更 0.14371】後ろに > が無ければ終わる
            let Some(b) = pos(s, g + 1, b'<') else { continue };
            let p = &s[q + 1..a];
            let end = b + 2 + p.len() + name.len() + 1;
            if starts(s, b, "</") && s[b + 2..].starts_with(p) && starts(s, b + 2 + p.len(), name) && s.get(end - 1) == Some(&0x3E) { return Some(((g + 1, b), end)); }
        }
        i = q + 1;
    }
    None
}
/// 要素の開きのタグだけ (<名前 … >) を順に
fn tags(s: &[u16], name: &str, mut f: impl FnMut(&[u16])) {
    let mut i = 0;
    while let Some(q) = pos(s, i, b'<') {
        i = q + 1;
        for (_, e) in opens(s, q, name, After::Bound).into_iter().flatten() {
            let Some(g) = pos(s, e, b'>') else { return };   // 【変更 0.14371】後ろに > が無ければ終わる
            f(&s[q..=g]); i = g + 1; break;
        }
    }
}
/// ふりがな (rPh) を除く
fn no_rph(s: &[u16]) -> S {
    let mut o = S::with_capacity(s.len());
    let mut cl = Closer { dead: Vec::new() };
    let mut at = 0;
    let mut i = 0;
    'next: while let Some(q) = pos(s, i, b'<') {
        for (a, e) in opens(s, q, "rPh", After::Bound).into_iter().flatten() {
            if let Some((_, end)) = cl.find(s, e, &s[q + 1..a], "rPh") { o.extend_from_slice(&s[at..q]); at = end; i = end; continue 'next; }
        }
        i = q + 1;
    }
    o.extend_from_slice(&s[at..]);
    o
}
/// 書式付きの文字列の文字 (ふりがなを除き、t をつなぎ、_x000D_ の逃がしを戻す)
fn rich(s: &[u16]) -> S {
    let b = no_rph(s);
    let mut o = S::new();
    let mut i = 0;
    while let Some(((x, y), end)) = next_text(&b, i, "t", true) { o.extend(decode_ents(&b[x..y])); i = end; }
    unescape_x(&o)
}
/// 属性 name="値" の値 (名前の前は語の切れ目)。ok は値の決まり
fn attr<'a>(s: &'a [u16], name: &str, ok: impl Fn(&[u16]) -> bool) -> Option<&'a [u16]> {
    let mut i = 0;
    while i + name.len() + 2 <= s.len() {
        let v = i + name.len() + 2;
        if starts(s, i, name) && s[v - 2] == 0x3D && s[v - 1] == 0x22 && bnd(s, i)
            && let Some(e) = pos(s, v, b'"') && ok(&s[v..e]) { return Some(&s[v..e]); }
        i += 1;
    }
    None
}
fn any(_: &[u16]) -> bool { true }   // 何でも通す
fn some(v: &[u16]) -> bool { !v.is_empty() }   // 空でないか
fn digits(v: &[u16]) -> bool { !v.is_empty() && v.iter().all(|c| (0x30..=0x39).contains(c)) }   // 数字だけか (空は偽)
fn letters(v: &[u16]) -> usize { v.iter().take_while(|c| (0x41..=0x5A).contains(*c)).count() }   // 先頭の A〜Z の数
fn a1(v: &[u16]) -> bool { let n = letters(v); n > 0 && digits(&v[n..]) }   // A1 の形 (英大文字 + 数字) か
fn put(o: &mut Vec<f64>, t: &[u16]) { let (a, b) = text_push_u16(t); o.extend([a, b]); }   // 文字を結果の置き場に足し、その位置と長さを o に
fn col_name(mut c: f64) -> S {   // 列の番号 (1 始まり) を A・B…AA の名前に
    let mut o = S::new();
    while c > 0.0 && c.is_finite() { o.push(65 + ((c - 1.0) % 26.0) as u16); c = ((c - 1.0) / 26.0).floor(); }
    o.reverse();
    o
}

/// xl/sharedStrings.xml の文字列。OUT_F64 に [位置, 長さ]…
#[unsafe(no_mangle)]
pub extern "C" fn xlsx_text_shared(p: *const u16, n: usize) {
    let s = sl(p, n);
    text_clear();
    let mut o = Vec::new();
    let mut cl = Closer { dead: Vec::new() };
    let mut i = 0;
    while let Some(e) = next_el(s, i, "si", After::Space, true, &mut cl) {
        put(&mut o, &e.body.map_or(S::new(), |(a, b)| rich(&s[a..b])));
        i = e.end;
    }
    unsafe { OUT_F64 = o; }
}
/// シートの XML のセル。OUT_F64 に 7 つずつ [種類, 番地の位置, 長さ, 値の位置, 長さ, 数, 書式の番号]。空のセルは出さない。
/// 種類: 0 = 値の文字、1 = 共有文字列 (数 = 番号)、2 = 数 (fmt が 1 のとき。書式を当てて、当てられなければ値の文字)
#[unsafe(no_mangle)]
pub extern "C" fn xlsx_text_cells(p: *const u16, n: usize, fmt: i32) {
    let s = sl(p, n);
    text_clear();
    let mut o: Vec<f64> = Vec::new();
    let (mut rows, mut i, mut row) = (Closer { dead: Vec::new() }, 0, 0f64);
    while let Some(r) = next_el(s, i, "row", After::Bound, true, &mut rows) {
        i = r.end;
        row = match attr(&s[r.attrs.0..r.attrs.1], "r", digits) { Some(v) => js_number(v), None => row + 1.0 };
        let Some((ba, bb)) = r.body else { continue };
        let b = &s[ba..bb];
        let (mut cells, mut j, mut col) = (Closer { dead: Vec::new() }, 0, 0f64);
        while let Some(c) = next_el(b, j, "c", After::Bound, true, &mut cells) {
            j = c.end;
            let at = &b[c.attrs.0..c.attrs.1];
            match attr(at, "r", a1) {
                Some(v) => { let k = letters(v); col = v[..k].iter().fold(0.0, |a, &x| a * 26.0 + (x - 64) as f64); row = js_number(&v[k..]); }
                None => col += 1.0,
            }
            let Some((x, y)) = c.body else { continue };
            if x == y { continue; }
            let body = &b[x..y];
            let t = attr(at, "t", some).unwrap_or(&[]);
            let is = |w: &str| t.len() == w.len() && starts(t, 0, w);
            let (mut kind, mut v, mut num, mut st) = (0.0, S::new(), 0.0, 0.0);
            if is("inlineStr") { v = rich(body); } else {
                let Some(((x, y), _)) = next_text(body, 0, "v", false) else { continue };
                let raw = &body[x..y];
                if is("s") { kind = 1.0; num = js_number(raw); } else {
                    v = decode_ents(raw);
                    if is("str") { v = unescape_x(&v); } else if fmt != 0 && (t.is_empty() || is("n")) {
                        let q = js_number(&v);
                        if !trim(&v).is_empty() && q.is_finite() { kind = 2.0; num = q; st = attr(at, "s", digits).map_or(0.0, js_number); }
                    }
                }
            }
            if kind == 0.0 && v.is_empty() { continue; }
            let mut name = col_name(col);
            name.extend(crate::base::jsutil::js_num_str(row).encode_utf16());
            o.push(kind);
            put(&mut o, &name);
            put(&mut o, &v);
            o.extend([num, st]);
        }
    }
    unsafe { OUT_F64 = o; }
}
/// xl/workbook.xml のシートと、関係の部品の Target。OUT_F64 に 4 つずつ [シートの名前の位置, 長さ, Target の位置, 長さ]
#[unsafe(no_mangle)]
pub extern "C" fn xlsx_text_sheets(w: *const u16, wn: usize, r: *const u16, rn: usize) {
    text_clear();
    let mut target: Vec<(S, S)> = Vec::new();   // 同じ Id は後のもの
    tags(sl(r, rn), "Relationship", |m| if let (Some(id), Some(t)) = (attr(m, "Id", some), attr(m, "Target", some)) { target.push((id.to_vec(), decode_ents(t))); });
    let mut o = Vec::new();
    tags(sl(w, wn), "sheet", |m| {
        let Some(name) = attr(m, "name", any) else { return };
        let Some(id) = rel_id(m).or_else(|| attr(m, "id", some)) else { return };
        if let Some((_, t)) = target.iter().rev().find(|x| x.0 == id) { put(&mut o, &decode_ents(name)); put(&mut o, t); }
    });
    unsafe { OUT_F64 = o; }
}
/// 接頭辞つきの id ( r:id="…" など) の値
fn rel_id(s: &[u16]) -> Option<&[u16]> {
    for i in 0..s.len() {
        if !starts(s, i, ":id=\"") { continue; }
        let mut k = i;
        let mut word = false;
        while k > 0 && (is_w(s[k - 1]) || s[k - 1] == 0x2E || s[k - 1] == 0x2D) { k -= 1; word |= is_w(s[k]); }
        if !word { continue; }
        if let Some(e) = pos(s, i + 5, b'"') && e > i + 5 { return Some(&s[i + 5..e]); }
    }
    None
}
/// xl/styles.xml の表示形式。OUT_F64 に [自前の数 k, (番号, 位置, 長さ)×k, cellXfs の番号…]
#[unsafe(no_mangle)]
pub extern "C" fn xlsx_text_numfmts(p: *const u16, n: usize) {
    let s = sl(p, n);
    text_clear();
    let mut o = vec![0.0];
    tags(s, "numFmt", |m| if let (Some(id), Some(c)) = (attr(m, "numFmtId", digits), attr(m, "formatCode", any)) { o[0] += 1.0; o.push(js_number(id)); put(&mut o, &decode_ents(c)); });
    if let Some(El { body: Some((a, b)), .. }) = next_el(s, 0, "cellXfs", After::Bound, false, &mut Closer { dead: Vec::new() }) {
        tags(&s[a..b], "xf", |m| o.push(attr(m, "numFmtId", digits).map_or(0.0, js_number)));
    }
    unsafe { OUT_F64 = o; }
}
/// セルのコメント (comment) とスレッドのコメント (text) の文字。OUT_F64 に [位置, 長さ]… (空は除く)
#[unsafe(no_mangle)]
pub extern "C" fn xlsx_text_comments(p: *const u16, n: usize) {
    let s = sl(p, n);
    text_clear();
    let mut o = Vec::new();
    let mut cl = Closer { dead: Vec::new() };
    let mut i = 0;
    while let Some(e) = next_el(s, i, "comment", After::Bound, false, &mut cl) {
        i = e.end;
        if let Some((a, b)) = e.body { let r = rich(&s[a..b]); let t = trim(&r); if !t.is_empty() { put(&mut o, t); } }
    }
    let mut i = 0;
    while let Some(((a, b), end)) = next_text(s, i, "text", true) {
        i = end;
        let r = decode_ents(&s[a..b]);
        let t = trim(&r);
        if !t.is_empty() { put(&mut o, t); }
    }
    unsafe { OUT_F64 = o; }
}
