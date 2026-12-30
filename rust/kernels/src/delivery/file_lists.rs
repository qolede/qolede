// 【追加 0.11946】ファイルの並び (0.11945 までは TypeScript。控えは tests/unit/ref/small-11946/)。
//   ・catalog_rows・catalog_exts  成果品の目録 (src/common/delivery-catalog.ts)
//   ・name_parts・tree_sort・exif_time_of_day  左ツリーのファイルの並べ替え (src/app/shell/tree-sort.ts)
// 名前の比べ (日本語の並び・数字は数として) はブラウザーの Intl.Collator なので、js_collate で JS を呼ぶ。日付の値 (この PC の時刻帯) も JS が作って渡す
use crate::base::jsutil::{ja_int, js_sort_by};
use crate::office::common::office_diff::Rd;
use crate::delivery::spec_tables::{trim, upper, w, S};
use crate::base::xml::js_ws;
use crate::{set_result, text_clear, text_push_u16, OUT_F64, OUT_I32};
use std::cmp::Ordering;
use std::collections::HashMap;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_collate(i: u32, j: u32) -> f64;   // JS が持つ名前の並びの i 番目と j 番目を Intl.Collator で比べる
}
unsafe fn rd<'a>(pool: *const u16, pn: usize, shape: *const f64, sn: usize) -> Rd<'a> { unsafe {   // 呼び手が渡した文字の溜まりと数の並びを読む口にする
    Rd { shape: if sn == 0 { &[] } else { std::slice::from_raw_parts(shape, sn) }, pool: if pn == 0 { &[] } else { std::slice::from_raw_parts(pool, pn) }, i: 0, at: 0 }
}}

// ---- 目録 ---------------------------------------------------------------------------------------------
#[derive(Default)]
struct Row { files: f64, bytes: f64, exts: Vec<(S, f64)>, at: HashMap<S, usize> }   // フォルダ 1 つの集計 (ファイルの数・大きさ・拡張子ごとの数)
impl Row {
    fn add(&mut self, size: f64, e: &S) {   // ファイル 1 つの大きさと拡張子を数に足す
        self.files += 1.0;
        self.bytes += size;
        let k = *self.at.entry(e.clone()).or_insert_with(|| { self.exts.push((e.clone(), 0.0)); self.exts.len() - 1 });
        self.exts[k].1 += 1.0;
    }
    /// [位置, 長さ (フォルダの道筋), 段, 数, 大きさ, 拡張子の数 k, (位置, 長さ, 数)×k]
    fn put(&mut self, o: &mut Vec<f64>, dir: &[u16], depth: f64) {
        self.exts.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal).then_with(|| a.0.cmp(&b.0)));   // 多い順
        let (p, n) = text_push_u16(dir);
        o.extend([p, n, depth, self.files, self.bytes, self.exts.len() as f64]);
        for (e, c) in &self.exts { let (p, n) = text_push_u16(e); o.extend([p, n, *c]); }
    }
}
/// 拡張子 (大文字。無ければ「(なし)」)
fn ext_of(name: &[u16]) -> S { match name.iter().rposition(|&c| c == 0x2E) { Some(i) if i + 1 < name.len() => upper(&name[i + 1..]), _ => w("(なし)") } }
/// ファイルをフォルダごとにまとめる。形: [数, (道筋, 大きさ)…]。道筋は成果品のフォルダの名前から始まる。
/// 一番上のフォルダの行の後に、その 1 つ下のフォルダの行を続ける (名前の順。成果品のフォルダの直下のファイルは先頭)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn catalog_rows(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = rd(pool, pn, shape, sn);
    let mut top: HashMap<&[u16], (Row, HashMap<S, Row>)> = HashMap::new();
    for _ in 0..r.cnt() {
        let (p, size) = (r.s(), r.num());
        let seg: Vec<&[u16]> = p.split(|&c| c == 0x2F).filter(|s| !s.is_empty()).skip(1).collect();   // 成果品のフォルダの名前を除く
        let Some(name) = seg.last() else { continue };
        let e = ext_of(name);
        let t = top.entry(if seg.len() == 1 { &[] } else { seg[0] }).or_default();
        t.0.add(size, &e);
        if seg.len() >= 3 { t.1.entry([seg[0], &[0x2F], seg[1]].concat()).or_default().add(size, &e); }
    }
    text_clear();
    let mut o = Vec::new();
    let mut keys: Vec<&[u16]> = top.keys().copied().collect();
    keys.sort();
    for k in keys {
        let (row, subs) = top.get_mut(k).unwrap();
        row.put(&mut o, k, 0.0);
        let mut ks: Vec<S> = subs.keys().cloned().collect();
        ks.sort();
        for s in ks { subs.get_mut(&s).unwrap().put(&mut o, &s, 1.0); }
    }
    OUT_F64 = o;
}}
/// 拡張子の数を「JPG 120・XML 1」の形に。形: [多い順に並べる数, 拡張子の数, (名前, 数)…]。残りは「ほか n」。RESULT に UTF-8
#[unsafe(no_mangle)]
pub unsafe extern "C" fn catalog_exts(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = rd(pool, pn, shape, sn);
    let max = r.cnt();
    let mut v: Vec<String> = Vec::new();
    let mut rest = 0.0;
    for i in 0..r.cnt() { let (e, n) = (r.s(), r.num()); if i < max { v.push(format!("{} {}", String::from_utf16_lossy(e), ja_int(n as u64))); } else { rest += n; } }
    let mut o = v.join("・");
    if rest != 0.0 { o.push_str("・ほか "); o.push_str(&ja_int(rest as u64)); }
    set_result(o.into_bytes());
}}

// ---- 並べ替え -----------------------------------------------------------------------------------------
/// EXIF の DateTimeOriginal (YYYY:MM:DD HH:MM:SS) の時刻の部分を秒に。読めなければ -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn exif_time_of_day(p: *const u16, n: usize) -> i32 { unsafe {
    let s = if n == 0 { &[][..] } else { std::slice::from_raw_parts(p, n) };
    let s = &s[s.iter().take_while(|&&c| js_ws(c)).count()..];
    if s.len() < 19 { return -1; }
    for (i, &c) in s[..19].iter().enumerate() {
        let ok = match i { 4 | 7 | 13 | 16 => c == 0x3A, 10 => c == 0x20 || c == 0x54, _ => (0x30..=0x39).contains(&c) };
        if !ok { return -1; }
    }
    let d = |i: usize| (s[i] - 0x30) as i32 * 10 + (s[i + 1] - 0x30) as i32;
    let (h, m, x) = (d(11), d(14), d(17));
    if h > 23 || m > 59 || x > 59 { -1 } else { h * 3600 + m * 60 + x }
}}
/// 名前の拡張子の点の位置 (無ければ長さ)。拡張子は英字で始まる 1〜5 文字だけ (表題の「No.9+15.5」の「.5」は拡張子としない)
fn ext_at(s: &[u16]) -> usize {
    match s.iter().rposition(|&c| c == 0x2E) {
        Some(i) if i > 0 && (2..=6).contains(&(s.len() - i)) && s[i + 1..].iter().enumerate().all(|(k, &c)| c < 0x80 && if k == 0 { (c as u8).is_ascii_alphabetic() } else { (c as u8).is_ascii_alphanumeric() }) => i,
        _ => s.len(),
    }
}
/// ツリーの行の名前から、行末の印 (🗺️ 参考図あり・📷n 参照している写真の枚数) と前後の空白を除く
fn shown(s: &[u16]) -> &[u16] {
    let mut e = s.len();
    loop {
        while e > 0 && js_ws(s[e - 1]) { e -= 1; }
        let t = &s[..e];
        if t.ends_with(&[0xD83D, 0xDDFA, 0xFE0F]) { e -= 3; continue; }
        if t.ends_with(&[0xD83D, 0xDDFA]) { e -= 2; continue; }
        let mut k = e;
        while k > 0 && (0x30..=0x39).contains(&s[k - 1]) { k -= 1; }
        if k < e { while k > 0 && js_ws(s[k - 1]) { k -= 1; } if s[..k].ends_with(&[0xD83D, 0xDCF7]) { e = k - 2; continue; } }
        return trim(t);
    }
}
/// 名前を「拡張子の前・拡張子・全体」に分ける (エクスプローラーと同じく、拡張子の前を先に比べる)。形: [数, (文字, ツリーの行の名前か)…]。
/// OUT_F64 に、名前ごとに [始まり, 拡張子の点の位置, 終わり] (その文字の中の位置。拡張子が無ければ点の位置 = 終わり)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn name_parts(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = rd(pool, pn, shape, sn);
    let mut o = Vec::new();
    for _ in 0..r.cnt() {
        let s = r.s();
        let t = if r.num() != 0.0 { shown(s) } else { s };
        let a = t.as_ptr().offset_from(s.as_ptr()).max(0) as usize;
        o.extend([a as f64, (a + ext_at(t)) as f64, (a + t.len()) as f64]);
    }
    OUT_F64 = o;
}}

#[derive(Clone, Copy)]
struct Item<'a> { i: f64, xml: Option<(&'a [u16], f64, f64)>, serial: Option<f64>, date: Option<f64>, scan: f64, id: &'a [u16], at: u32 }
fn ord(o: Ordering) -> f64 { match o { Ordering::Less => -1.0, Ordering::Equal => 0.0, Ordering::Greater => 1.0 } }   // 比べた結果を -1・0・1 に
/// 欠損は両方向とも末尾 (ある方を先に)
fn miss<T>(a: &Option<T>, b: &Option<T>) -> f64 { match (a, b) { (Some(_), None) => -1.0, (None, Some(_)) => 1.0, _ => 0.0 } }
/// 名前の比べ: 拡張子の前 → 拡張子 → 全体。k は 0 = 見えている名前、3 = 実ファイル名 (JS の並びの中の位置)
fn by_name(a: &Item, b: &Item, k: u32) -> f64 { for q in 0..3 { let r = unsafe { js_collate(a.at + k + q, b.at + k + q) }; if r != 0.0 { return r; } } 0.0 }
/// 実ファイル名 → 元の順 → id
fn tail(a: &Item, b: &Item) -> f64 { let r = by_name(a, b, 3); if r != 0.0 { return r; } let r = a.scan - b.scan; if r != 0.0 && !r.is_nan() { return r; } ord(a.id.cmp(b.id)) }
/// 同じ値のときの続き。1 本の辞書順 (管理ファイルの道筋 → 管理番号 → レコード・子の位置 → 実ファイル名 → 元の順 → id) で、欠損は各段で末尾。
/// 段ごとに「両方にあるときだけ比べる」形にすると三つ巴で循環するので、必ず欠損の有無を先に比べる
fn xml_then_tail(a: &Item, b: &Item) -> f64 {
    let c = miss(&a.xml, &b.xml);
    if c != 0.0 { return c; }
    if let (Some(x), Some(y)) = (a.xml, b.xml) && x.0 != y.0 { return ord(x.0.cmp(y.0)); }
    let c = miss(&a.serial, &b.serial);
    if c != 0.0 { return c; }
    if let (Some(x), Some(y)) = (a.serial, b.serial) && x != y { return x - y; }
    if let (Some(x), Some(y)) = (a.xml, b.xml) { let r = if x.1 != y.1 { x.1 - y.1 } else { x.2 - y.2 }; if r != 0.0 { return r; } }
    tail(a, b)
}
/// 同じ親の直下のファイルを並べ替える。mode: 1 管理ファイルに書かれた順・2 管理番号順・3 表題 (図面名) 順・4 実ファイル名順・5 日付の新しい順・6 古い順。
/// 形: [数, (管理ファイルの道筋 (null = 無し), レコード, 子, 管理番号の有無, 管理番号, 日付の有無, 日付, 元の順, id)…]。名前は js_collate の並びに、ファイルごとに 6 つ
/// (見えている名前の 3 つ・実ファイル名の 3 つ)。OUT_I32 に並べた後の番号
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tree_sort(mode: u32, pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = rd(pool, pn, shape, sn);
    let mut v: Vec<Item> = (0..r.cnt()).map(|k| {
        let (x, rec, child) = (r.opt(), r.num(), r.num());
        let (hs, s, hd, d) = (r.num() != 0.0, r.num(), r.num() != 0.0, r.num());
        Item { i: k as f64, xml: x.map(|p| (p, rec, child)), serial: if hs { Some(s) } else { None }, date: if hd { Some(d) } else { None }, scan: r.num(), id: r.s(), at: k as u32 * 6 }
    }).collect();
    let or = |a: f64, f: &dyn Fn() -> f64| if a != 0.0 && !a.is_nan() { a } else { f() };
    js_sort_by(&mut v, |a, b| match mode {
        1 => or(miss(&a.xml, &b.xml), &|| or(match (a.xml, b.xml) { (Some(x), Some(y)) => or(ord(x.0.cmp(y.0)), &|| or(x.1 - y.1, &|| x.2 - y.2)), _ => 0.0 }, &|| tail(&a, &b))),
        2 => or(miss(&a.serial, &b.serial), &|| or(match (a.serial, b.serial) { (Some(x), Some(y)) => x - y, _ => 0.0 }, &|| xml_then_tail(&a, &b))),
        3 => or(by_name(&a, &b, 0), &|| tail(&a, &b)),
        4 => tail(&a, &b),
        5 | 6 => or(miss(&a.date, &b.date), &|| or(match (a.date, b.date) { (Some(x), Some(y)) => if mode == 5 { -(x - y) } else { x - y }, _ => 0.0 }, &|| xml_then_tail(&a, &b))),
        _ => a.i - b.i,
    });
    OUT_I32 = v.iter().map(|x| x.i as i32).collect();
}}
