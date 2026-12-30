// 【追加 0.10713】2 つの納品の比べ合わせの「どこが違うか」の文 (src/common/delivery/office-diff.ts の pdfDiff・seqDiff・xlsxDiff と、
// src/common/delivery/diff.ts の xmlDiff の葉を比べる所)。0.10712 までの TypeScript は tests/unit/ref/office-diff-ts.ts・delivery-diff-ts.ts。
// XML・書庫から文字を取り出すのは前と同じ JS (正規表現・DOMParser)。ここは文字の並びと数を受け取り、文を作るだけ。
// 受け渡し: 文字はみな UTF-16 の単位をつないで 1 つの並び (pool) に、形 (shape) は f64 の並び。形の中の文字は長さ (null は -1) で、
// pool の頭から順に取る。返す文は OUT_TEXT (UTF-16) に置き、OUT_F64 に (位置, 長さ) を並べる。字数・切り方は JS の文字列 (UTF-16) と同じ。
use std::collections::HashMap;
use std::vec::Vec;
use crate::base::jsutil::js_num_str;
use crate::{text_clear, text_push_u16, OUT_F64};

const DIFF_MAX: usize = 8;

pub(crate) struct Rd<'a> { pub shape: &'a [f64], pub pool: &'a [u16], pub i: usize, pub at: usize }   // JS の渡した並び (数 shape と文字 pool) の読み手
impl<'a> Rd<'a> {
    pub(crate) fn num(&mut self) -> f64 { let v = self.shape.get(self.i).copied().unwrap_or(0.0); self.i += 1; v }   // 次の数を 1 つ読む (足りなければ 0)
    pub(crate) fn cnt(&mut self) -> usize { let v = self.num(); if v > 0.0 { v as usize } else { 0 } }   // 次の個数を読む (負なら 0)
    pub(crate) fn opt(&mut self) -> Option<&'a [u16]> {   // 次の文字 (位置と長さ) を読む (無ければ None)
        let n = self.num();
        if n < 0.0 { return None; }
        let n = n as usize;
        let e = (self.at + n).min(self.pool.len());
        let s = &self.pool[self.at.min(e)..e];
        self.at = e;
        Some(s)
    }
    pub(crate) fn s(&mut self) -> &'a [u16] { self.opt().unwrap_or(&[]) }   // 次の文字を読む (無ければ空)
    pub(crate) fn list(&mut self) -> Vec<&'a [u16]> { let n = self.cnt(); (0..n).map(|_| self.s()).collect() }   // 個数つきの文字の並びを読む
}

fn u(s: &str) -> Vec<u16> { s.encode_utf16().collect() }   // 文字列を UTF-16 の列に
/// clipText (common/text/clip.ts): max 字より長ければ先頭の max 字 + 「…」。切る所で上の片割れは落とす
fn clip(s: &[u16], max: usize) -> Vec<u16> {
    if s.len() <= max { return s.to_vec(); }
    let mut e = max;
    if e > 0 { let c = s[e - 1]; if (0xD800..=0xDBFF).contains(&c) { e -= 1; } }
    let mut o = s[..e].to_vec();
    o.push(0x2026);
    o
}
/// q: null は「(無い)」、ほかは「…」で囲む (40 字で切る)
fn q(s: Option<&[u16]>) -> Vec<u16> {
    match s { None => u("(無い)"), Some(t) => { let mut o = u("「"); o.extend(clip(t, 40)); o.extend(u("」")); o } }
}
struct Out { lines: Vec<Vec<u16>> }   // 違いの文を溜める所
impl Out {
    fn line(parts: &[&[u16]]) -> Vec<u16> { let mut o = Vec::new(); for p in parts { o.extend_from_slice(p); } o }   // 文字の断片をつないで 1 行にする
    fn finish(self) {   // 結果を出して作業の置き場を空にする
        text_clear();
        let mut f = Vec::with_capacity(self.lines.len() * 2);
        for l in &self.lines { let (p, n) = text_push_u16(l); f.push(p); f.push(n); }
        unsafe { OUT_F64 = f; }
    }
}
fn n(v: f64) -> Vec<u16> { u(&js_num_str(v)) }   // 数を JS と同じ文字にする

fn seq_diff(a: &[&[u16]], b: &[&[u16]], what: &[u16]) -> Vec<Vec<u16>> {   // 2 つの行の並び a・b の差を what の見出しで出す
    let mut s = 0;
    while s < a.len() && s < b.len() && a[s] == b[s] { s += 1; }
    let (mut ea, mut eb) = (a.len(), b.len());
    while ea > s && eb > s && a[ea - 1] == b[eb - 1] { ea -= 1; eb -= 1; }
    let mut out: Vec<Vec<u16>> = Vec::new();
    let nn = (ea - s).max(eb - s);
    if a.len() != b.len() { out.push(Out::line(&[what, &u("の数: こちら "), &n(a.len() as f64), &u("・相手 "), &n(b.len() as f64)])); }
    let mut i = 0;
    while i < nn && out.len() < DIFF_MAX {
        let x = if s + i < ea { Some(a[s + i]) } else { None };
        let y = if s + i < eb { Some(b[s + i]) } else { None };
        if x != y {
            out.push(Out::line(&[&n((s + i + 1) as f64), &u(" 番目の"), what, &u(": "), &q(x), &u(" ← 相手 "), &q(y)]));
        }
        i += 1;
    }
    if nn > DIFF_MAX { out.push(Out::line(&[&u("(違いは "), &n((s + 1) as f64), &u("〜"), &n((s + nn) as f64), &u(" 番目の"), what, &u("のあたりに、ほかにもあります)")])); }
    out
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn diff_seq(pool: *const u16, pool_len: usize, shape: *const f64, shape_len: usize) { unsafe {   // 並びの差を求めて結果に出す
    let mut r = rd(pool, pool_len, shape, shape_len);
    let a = r.list(); let b = r.list(); let what = r.s();
    Out { lines: seq_diff(&a, &b, what) }.finish();
}}

unsafe fn rd<'a>(pool: *const u16, pool_len: usize, shape: *const f64, shape_len: usize) -> Rd<'a> { unsafe {   // JS から渡された文字の置き場 (pool) と形 (shape) を読む手を作る
    let pool: &[u16] = if pool_len == 0 { &[] } else { std::slice::from_raw_parts(pool, pool_len) };
    let shape: &[f64] = if shape_len == 0 { &[] } else { std::slice::from_raw_parts(shape, shape_len) };
    Rd { shape, pool, i: 0, at: 0 }
}}

const PDF_INFO: [&str; 6] = ["表題", "作成者", "作成ソフト", "PDF 変換", "作成日時", "更新日時"];

#[unsafe(no_mangle)]
pub unsafe extern "C" fn diff_pdf(pool: *const u16, pool_len: usize, shape: *const f64, shape_len: usize) { unsafe {   // PDF の差を求めて結果に出す
    let mut r = rd(pool, pool_len, shape, shape_len);
    let (ap, bp) = (r.num(), r.num());
    let pa = r.list(); let pb = r.list();
    let ia: Vec<&[u16]> = (0..6).map(|_| r.s()).collect();
    let ib: Vec<&[u16]> = (0..6).map(|_| r.s()).collect();
    let mut out: Vec<Vec<u16>> = Vec::new();
    if ap != bp { out.push(Out::line(&[&u("ページ数: こちら "), &n(ap), &u("・相手 "), &n(bp)])); }
    let mut paper = 0usize;
    for i in 0..pa.len().min(pb.len()) {
        if pa[i] == pb[i] { continue; }
        paper += 1;
        if paper <= 3 { out.push(Out::line(&[&n((i + 1) as f64), &u(" ページの用紙: こちら "), pa[i], &u("・相手 "), pb[i]])); }
    }
    if paper > 3 { out.push(Out::line(&[&u("(用紙の違うページは、ほかに "), &n((paper - 3) as f64), &u(" ページあります)")])); }
    for k in 0..6 {
        let (x, y) = (ia[k], ib[k]);
        if x != y {
            out.push(Out::line(&[&u(PDF_INFO[k]), &u(": "), &q(if x.is_empty() { None } else { Some(x) }), &u(" ← 相手 "), &q(if y.is_empty() { None } else { Some(y) })]));
        }
    }
    if ap == bp && paper == 0 { out.push(u("ページ数・用紙は同じです (ページの中の文字・絵は比べていません。「開く」で見比べてください)")); }
    Out { lines: out }.finish();
}}

struct Sheet<'a> { name: &'a [u16], cells: Vec<(&'a [u16], &'a [u16])>, extra: Vec<&'a [u16]> }
fn sheets<'a>(r: &mut Rd<'a>) -> Vec<Sheet<'a>> {   // シートの並びを読む
    let n = r.cnt();
    (0..n).map(|_| {
        let name = r.s();
        let c = r.cnt();
        let cells = (0..c).map(|_| { let k = r.s(); (k, r.s()) }).collect();
        let extra = r.list();
        Sheet { name, cells, extra }
    }).collect()
}
/// セルの番地 (A1 の形) を [行, 列] に。形に合わなければ None (JS は例外)
fn col_num(s: &[u16]) -> Option<(f64, f64)> {
    let mut i = 0;
    let mut c = 0f64;
    while i < s.len() && (b'A' as u16..=b'Z' as u16).contains(&s[i]) { c = c * 26.0 + (s[i] - 64) as f64; i += 1; }
    if i == 0 || i == s.len() { return None; }
    let mut r = 0f64;
    let digits = &s[i..];
    if !digits.iter().all(|&d| (b'0' as u16..=b'9' as u16).contains(&d)) { return None; }
    // Number("0012") と同じ (10 進。長い並びは文字列から読むのと同じ丸めにする)
    let t: String = digits.iter().map(|&d| d as u8 as char).collect();
    if let Ok(v) = t.parse::<f64>() { r = v; }
    Some((r, c))
}

/// 戻り値 0、番地が A1 の形でなければ -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn diff_xlsx(pool: *const u16, pool_len: usize, shape: *const f64, shape_len: usize) -> i32 { unsafe {
    let mut r = rd(pool, pool_len, shape, shape_len);
    let a = sheets(&mut r); let b = sheets(&mut r);
    let mut out: Vec<Vec<u16>> = Vec::new();
    let mut bn: HashMap<&[u16], usize> = HashMap::new();
    for (i, s) in b.iter().enumerate() { bn.insert(s.name, i); }
    let an: std::collections::HashSet<&[u16]> = a.iter().map(|s| s.name).collect();
    for s in &a { if !bn.contains_key(s.name) { out.push(Out::line(&[&u("シート「"), s.name, &u("」はこちらだけにあります")])); } }
    for s in &b { if !an.contains(s.name) { out.push(Out::line(&[&u("シート「"), s.name, &u("」は相手だけにあります")])); } }
    let mut more = 0usize;
    for s in &a {
        let o = match bn.get(s.name) { Some(&i) => &b[i], None => continue };
        let sm: HashMap<&[u16], &[u16]> = s.cells.iter().map(|&(k, v)| (k, v)).collect();
        let om: HashMap<&[u16], &[u16]> = o.cells.iter().map(|&(k, v)| (k, v)).collect();
        let mut seen: std::collections::HashSet<&[u16]> = std::collections::HashSet::new();
        let mut refs: Vec<(&[u16], (f64, f64))> = Vec::new();
        for &(k, _) in s.cells.iter().chain(o.cells.iter()) {
            if seen.insert(k) { match col_num(k) { Some(rc) => refs.push((k, rc)), None => return -1 } }
        }
        // JS の (r1 - r2 || c1 - c2) を比べに (0 と NaN は偽なので列の差へ。NaN の結果は 0 と同じ)。並べ方は安定
        refs.sort_by(|x, y| { let d = x.1.0 - y.1.0; let d = if d != 0.0 && !d.is_nan() { d } else { x.1.1 - y.1.1 }; d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal) });
        for (k, _) in refs {
            let (x, y) = (sm.get(k).copied(), om.get(k).copied());
            if x == y { continue; }
            if out.len() < DIFF_MAX { out.push(Out::line(&[s.name, &u("!"), k, &u(": "), &q(x), &u(" ← 相手 "), &q(y)])); } else { more += 1; }
        }
    }
    if more > 0 { out.push(Out::line(&[&u("(セルの違いは、ほかに "), &n(more as f64), &u(" か所あります)")])); }
    for s in &a {
        let o = match bn.get(s.name) { Some(&i) => &b[i], None => continue };
        if !s.extra.is_empty() || !o.extra.is_empty() {
            let what = Out::line(&[&u("シート「"), s.name, &u("」の図形・コメントの文字")]);
            for d in seq_diff(&s.extra, &o.extra, &what) { if out.len() < DIFF_MAX + 4 { out.push(d); } }
        }
    }
    if out.is_empty() { out.push(u("シートとセルの値は同じです (書式・数式・図などだけが違います)")); }
    Out { lines: out }.finish();
    0
}}

/// xmlDiff の葉の比べ。形: max・a の数・(道筋, 値)…・b の数・(道筋, 値)…。OUT_F64 = [more, (道筋, a, b の (位置, 長さ)。null は長さ -1)…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn diff_xml(pool: *const u16, pool_len: usize, shape: *const f64, shape_len: usize) { unsafe {
    let mut r = rd(pool, pool_len, shape, shape_len);
    let max = r.num();
    let na = r.cnt();
    let a: Vec<(&[u16], &[u16])> = (0..na).map(|_| { let k = r.s(); (k, r.s()) }).collect();
    let nb = r.cnt();
    let b: Vec<(&[u16], &[u16])> = (0..nb).map(|_| { let k = r.s(); (k, r.s()) }).collect();
    let bm: HashMap<&[u16], &[u16]> = b.iter().copied().collect();
    let am: HashMap<&[u16], &[u16]> = a.iter().copied().collect();
    // 道筋の [n] (n が 1 でない) の前までを集める
    let mut multi: std::collections::HashSet<&[u16]> = std::collections::HashSet::new();
    for (k, _) in a.iter().chain(b.iter()) {
        let mut i = 0;
        while i < k.len() {
            if k[i] == b'[' as u16 {
                let mut j = i + 1;
                while j < k.len() && (b'0' as u16..=b'9' as u16).contains(&k[j]) { j += 1; }
                if j > i + 1 && j < k.len() && k[j] == b']' as u16 {
                    if !(j == i + 2 && k[i + 1] == b'1' as u16) { multi.insert(&k[..i]); }
                    i = j + 1;
                    continue;
                }
            }
            i += 1;
        }
    }
    let show = |k: &[u16]| -> Vec<u16> {
        let mut o = Vec::with_capacity(k.len());
        let mut i = 0;
        while i < k.len() {
            if i + 3 <= k.len() && k[i] == b'[' as u16 && k[i + 1] == b'1' as u16 && k[i + 2] == b']' as u16 {
                if multi.contains(&k[..i]) { o.extend_from_slice(&k[i..i + 3]); }
                i += 3;
            } else { o.push(k[i]); i += 1; }
        }
        o
    };
    text_clear();
    let mut f: Vec<f64> = vec![0.0];
    let mut count = 0f64;
    let mut more = 0f64;
    let mut push = |k: &[u16], x: Option<&[u16]>, y: Option<&[u16]>, f: &mut Vec<f64>| {
        if count < max {
            count += 1.0;
            let (p, l) = text_push_u16(&show(k)); f.push(p); f.push(l);
            for v in [x, y] { match v { Some(t) => { let (p, l) = text_push_u16(t); f.push(p); f.push(l); } None => { f.push(0.0); f.push(-1.0); } } }
        } else { more += 1.0; }
    };
    for &(k, v) in &a {
        match bm.get(k) { None => push(k, Some(v), None, &mut f), Some(&w) => if w != v { push(k, Some(v), Some(w), &mut f) } }
    }
    for &(k, w) in &b { if !am.contains_key(k) { push(k, None, Some(w), &mut f); } }
    f[0] = more;
    OUT_F64 = f;
}}
