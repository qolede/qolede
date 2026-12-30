// 【追加 0.11973】文書・納品の小さな処理 (0.11951 までは TypeScript。控えは tests/unit/ref/text-11973/)。
//   ・csv_rows       検査の印の CSV (src/common/delivery/inspect-marks.ts)
//   ・xml_paras      Word・PowerPoint の段落の文字 (src/common/delivery/fulltext.ts)
//   ・ooxml_path・part_rels・pptx_order・ooxml_flag  部品のつながり・スライドの順・印 (src/common/text/ooxml-escape.ts・office-text.ts)
//   ・pair_files     納品の比べ合わせの組作り (src/common/delivery/diff.ts。日本語の順に並べるのは JS の Intl.Collator)
//   ・class_groups   分類表示の木 (src/app/delivery/class-tree.ts)
//   ・pick_index     全体情報の元の管理 XML (src/app/delivery/folder-scan.ts)
//   ・doc_hdd6       Word 6.0 / 95 のヘッダーの表 (src/office-core/word/reader.ts)
//   ・xls_unlock     .xls の暗号を解く所の印付けと復号 (src/office-core/excel/crypt.ts)
//   ・sort_ents      図形の描く順 (src/cad-engine/common/sortents.ts)
use crate::delivery::chalkboard::decode_ents;
use crate::office::common::office_diff::Rd;
use crate::office::ooxml::package::decode_uri;
use crate::cad::sxf::p21_text::units;
use crate::delivery::spec_tables::{ends, starts, trim, upper, w, S};
use crate::base::xml::{js_ws, json_str};
use crate::{set_result, OUT_F64, OUT_I32};
use std::cmp::Ordering;
use std::collections::HashMap;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn js_locale_cmp(ap: *const u16, al: usize, bp: *const u16, bl: usize) -> f64;   // JS の a.localeCompare(b, 'ja')
}
fn locale(a: &[u16], b: &[u16]) -> f64 { unsafe { js_locale_cmp(a.as_ptr(), a.len(), b.as_ptr(), b.len()) } }   // 日本語の順の比べ
unsafe fn rd<'a>(pool: *const u16, pn: usize, shape: *const f64, sn: usize) -> Rd<'a> { unsafe {   // JS の DiffArgs が置いた並びの読み手
    Rd { shape: if sn == 0 { &[] } else { std::slice::from_raw_parts(shape, sn) }, pool: units(pool, pn), i: 0, at: 0 }
}}
fn strs(o: &mut String, v: &[S]) { o.push('['); for (i, x) in v.iter().enumerate() { if i > 0 { o.push(','); } json_str(o, x); } o.push(']'); }   // 文字の並びを JSON で足す
fn split(s: &[u16]) -> Vec<&[u16]> { s.split(|&c| c == 0x2F).collect() }   // / で分ける

// ---- CSV ------------------------------------------------------------------------------------------------
/// CSV の行 (JSON)。引用符はセルの途中でも効き、改行は \n・\r・\r\n。全部のセルが空の行は除く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn csv_rows(p: *const u16, n: usize) { unsafe {
    let s = units(p, n);
    let s = s.strip_prefix(&[0xFEFF]).unwrap_or(s);
    let mut o = String::from("[");
    let (mut row, mut cell, mut q): (Vec<S>, S, bool) = (Vec::new(), S::new(), false);
    let mut flush = |row: &mut Vec<S>| {
        if row.iter().any(|x| !x.is_empty()) { if o.len() > 1 { o.push(','); } strs(&mut o, row); }
        row.clear();
    };
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        if q {
            if c != 0x22 { cell.push(c); } else if s.get(i + 1) == Some(&0x22) { cell.push(c); i += 1; } else { q = false; }
        } else if c == 0x22 { q = true; }
        else if c == 0x2C { row.push(std::mem::take(&mut cell)); }
        else if c == 0x0A || c == 0x0D {
            if c == 0x0D && s.get(i + 1) == Some(&0x0A) { i += 1; }
            row.push(std::mem::take(&mut cell));
            flush(&mut row);
        } else { cell.push(c); }
        i += 1;
    }
    if !cell.is_empty() || !row.is_empty() { row.push(cell); flush(&mut row); }
    o.push(']');
    set_result(o.into_bytes());
}}

// ---- Word・PowerPoint の XML -----------------------------------------------------------------------------
fn at(s: &[u16], i: usize, t: &str) -> bool { s.len() >= i + t.len() && t.bytes().enumerate().all(|(k, c)| s[i + k] == c as u16) }   // 位置 i から t (ASCII) か
fn pos(s: &[u16], from: usize, c: u8) -> Option<usize> { s.get(from..)?.iter().position(|&x| x == c as u16).map(|k| from + k) }   // from から後で最初の字 c の位置
fn is_w(c: u16) -> bool { c < 0x80 && ((c as u8).is_ascii_alphanumeric() || c == 0x5F) }   // 英数字か _ か (正規表現の \w)
fn name_ch(c: u16) -> bool { is_w(c) || c == 0x2E || c == 0x2D }   // [\w.-]
fn bnd(s: &[u16], i: usize) -> bool { (i > 0 && is_w(s[i - 1])) != (i < s.len() && is_w(s[i])) }   // \b
/// 段落 (<ns:p>) ごとの文字 (<ns:t> をつなぐ) の並び (JSON)。入れ子の段落は別の段落にし、段落の始まりの順。空の段落は除く。tab は <ns:tab/> を \t にするか
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xml_paras(p: *const u16, n: usize, ns: u32, tab: u32) { unsafe {
    let s = units(p, n);
    let ns = ns as u8 as char;
    let (p0, p1, t0, t1, tb) = (format!("<{ns}:p"), format!("</{ns}:p>"), format!("<{ns}:t"), format!("</{ns}:t>"), format!("<{ns}:tab/>"));
    let mut open: Vec<(usize, S)> = Vec::new();
    let mut done: Vec<(usize, S)> = Vec::new();
    let close = |x: Option<(usize, S)>, done: &mut Vec<(usize, S)>| if let Some((a, b)) = x { let t = trim(&b); if !t.is_empty() { done.push((a, t.to_vec())); } };
    let mut i = 0;
    while let Some(q) = pos(s, i, b'<') {
        i = q + 1;
        let e = q + p0.len();
        if at(s, q, &p0) && s.get(e).is_some_and(|&c| js_ws(c) || c == 0x2F || c == 0x3E) {
            let Some(g) = pos(s, e, b'>') else { break };   // 【変更 0.14101】後ろに > が無ければ、以後の開きにも無い
            if !(g > e && s[g - 1] == 0x2F) { open.push((q, S::new())); }   // 空の段落 (<w:p/>) は数えない
            i = g + 1;
        } else if at(s, q, &p1) { close(open.pop(), &mut done); i = q + p1.len(); }
        else if at(s, q, &tb) { if tab != 0 && let Some(x) = open.last_mut() { x.1.push(9); } i = q + tb.len(); }
        else if at(s, q, &t0) {
            let e = q + t0.len();
            let Some(&c) = s.get(e) else { continue };
            let g = if c == 0x3E { e } else if js_ws(c) { match pos(s, e, b'>') { Some(g) => g, None => break } } else { continue };
            let Some(b) = pos(s, g + 1, b'<') else { continue };
            if !at(s, b, &t1) { continue; }
            if let Some(x) = open.last_mut() { x.1.extend(decode_ents(&s[g + 1..b])); }
            i = b + t1.len();
        }
    }
    while let Some(x) = open.pop() { close(Some(x), &mut done); }   // 途中で切れた XML の閉じていない段落
    done.sort_by_key(|x| x.0);
    let mut o = String::from("[");
    for (k, (_, t)) in done.iter().enumerate() { if k > 0 { o.push(','); } json_str(&mut o, t); }
    o.push(']');
    set_result(o.into_bytes());
}}
/// 位置 q の < が要素の開きのタグ <(接頭辞:)?名前\b なら、名前の終わりの位置。接頭辞つきを先に試す。違えば None
fn tag_at(s: &[u16], q: usize, name: &str) -> Option<usize> {
    let mut k = q + 1;
    while k < s.len() && name_ch(s[k]) { k += 1; }
    let ok = |a: usize| if at(s, a, name) && bnd(s, a + name.len()) { Some(a + name.len()) } else { None };
    (if k > q + 1 && s.get(k) == Some(&0x3A) { ok(k + 1) } else { None }).or_else(|| ok(q + 1))
}
/// 属性 name="値" の値 (名前の前は語の切れ目)
fn attr<'a>(s: &'a [u16], name: &str) -> Option<&'a [u16]> {
    let key = format!("{name}=\"");
    for i in 0..s.len() {
        if at(s, i, &key) && bnd(s, i) { let v = i + key.len(); return pos(s, v, b'"').map(|e| &s[v..e]); }   // 閉じの " が無ければ後ろにも無い
    }
    None
}
fn at_ci(s: &[u16], i: usize, t: &str) -> bool { s.len() >= i + t.len() && t.bytes().enumerate().all(|(k, c)| s[i + k] < 0x80 && (s[i + k] as u8).eq_ignore_ascii_case(&c)) }   // 大小の字を問わず t か
/// 部品 base から見た Target を書庫の中の名前にする
fn part_path(base: &[u16], target: &[u16]) -> S {
    let t: S = target.iter().take_while(|&&c| c != 0x23).map(|&c| if c == 0x5C { 0x2F } else { c }).collect();
    let mut segs: Vec<&[u16]> = if t.first() == Some(&0x2F) { Vec::new() } else { let mut v = split(base); v.pop(); v };
    for x in split(&t) { if x == [0x2E, 0x2E] { segs.pop(); } else if !x.is_empty() && x != [0x2E] { segs.push(x); } }
    let mut o = S::new();
    for (i, x) in segs.iter().enumerate() { if i > 0 { o.push(0x2F); } o.extend(decode_uri(x).unwrap_or_else(|| x.to_vec())); }
    o
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ooxml_path(b: *const u16, bn: usize, t: *const u16, tn: usize) { unsafe {   // part_path の結果 (JSON の文字) を返す
    let mut o = String::new();
    json_str(&mut o, &part_path(units(b, bn), units(t, tn)));
    set_result(o.into_bytes());
}}
/// 種類の URI の最後の部分 (/.*\//  を除いたもの。. は行を越えない)
fn last_part(s: &[u16]) -> S {
    let mut a = 0;
    loop {
        let e = s[a..].iter().position(|&c| crate::delivery::spec_tables::line_end(c)).map_or(s.len(), |k| a + k);
        if let Some(k) = s[a..e].iter().rposition(|&c| c == 0x2F) { let mut o = s[..a].to_vec(); o.extend_from_slice(&s[a + k + 1..]); return o; }
        if e >= s.len() { return s.to_vec(); }
        a = e + 1;
    }
}
/// 部品のつながり (_rels) の [id, 種類, 部品の名前, …] (JSON)。外へのつながりは除く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn part_rels(p: *const u16, n: usize, b: *const u16, bn: usize) { unsafe {
    let (s, base) = (units(p, n), units(b, bn));
    let mut v: Vec<S> = Vec::new();
    let mut i = 0;
    while let Some(q) = pos(s, i, b'<') {
        i = q + 1;
        let Some(e) = tag_at(s, q, "Relationship") else { continue };
        let Some(g) = pos(s, e, b'>') else { break };
        i = g + 1;
        let m = &s[q..i];
        if (0..m.len()).any(|k| at_ci(m, k, "TargetMode=\"External\"") && bnd(m, k)) { continue; }
        if let (Some(id), Some(ty), Some(t)) = (attr(m, "Id"), attr(m, "Type"), attr(m, "Target")) { v.extend([id.to_vec(), last_part(ty), part_path(base, &decode_ents(t))]); }
    }
    let mut o = String::new();
    strs(&mut o, &v);
    set_result(o.into_bytes());
}}
/// 接頭辞つきの id (r:id="…") の値 (空でないもの)
fn rel_id(s: &[u16]) -> Option<&[u16]> {
    for i in 0..s.len() {
        if !at(s, i, ":id=\"") { continue; }
        let mut k = i;
        let mut word = false;
        while k > 0 && name_ch(s[k - 1]) { k -= 1; word |= is_w(s[k]); }
        if !word { continue; }
        if let Some(e) = pos(s, i + 5, b'"') && e > i + 5 { return Some(&s[i + 5..e]); }
    }
    None
}
/// presentation.xml のスライドの並び (p:sldIdLst) の関係の id (JSON の並び)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pptx_order(p: *const u16, n: usize) { unsafe {
    let s = units(p, n);
    let mut v: Vec<S> = Vec::new();
    let mut i = 0;
    while let Some(q) = pos(s, i, b'<') {
        i = q + 1;
        let Some(g) = tag_at(s, q, "sldIdLst").and_then(|e| pos(s, e, b'>')) else { continue };
        // 閉じの </(接頭辞:)?sldIdLst>
        let mut j = g + 1;
        let end = loop {
            let Some(c) = pos(s, j, b'<') else { break None };
            j = c + 1;
            if s.get(j) != Some(&0x2F) { continue; }
            let Some(e) = tag_at(s, j, "sldIdLst") else { continue };
            if s.get(e) == Some(&0x3E) { break Some(c); }
        };
        let Some(end) = end else { break };   // 閉じが無ければ、後ろの開きにも無い
        let b = &s[g + 1..end];
        let mut k = 0;
        while let Some(q) = pos(b, k, b'<') {
            k = q + 1;
            let Some(g) = tag_at(b, q, "sldId").and_then(|e| pos(b, e, b'>')) else { continue };
            k = g + 1;
            if let Some(id) = rel_id(&b[q..k]) { v.push(id.to_vec()); }
        }
        break;
    }
    let mut o = String::new();
    strs(&mut o, &v);
    set_result(o.into_bytes());
}}
/// 要素に印の属性があるか。0 = workbookPr の date1904 が 1・true、1 = sld の show が 0・false (非表示のスライド)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ooxml_flag(p: *const u16, n: usize, kind: u32) -> u32 { unsafe {
    let s = units(p, n);
    let (name, keys) = if kind == 0 { ("workbookPr", ["date1904=\"1\"", "date1904=\"true\""]) } else { ("sld", ["show=\"0\"", "show=\"false\""]) };
    let mut i = 0;
    while let Some(q) = pos(s, i, b'<') {
        i = q + 1;
        let Some(e) = tag_at(s, q, name) else { continue };
        let gt = pos(s, e, b'>');
        let m = &s[..gt.unwrap_or(s.len())];
        if (e..m.len()).any(|k| bnd(m, k) && keys.iter().any(|x| at(m, k, x))) { return 1; }
        if gt.is_none() { break; }   // 【追加 0.14101】> が無ければ残りは今調べた (何度も末尾まで見ない)
    }
    0
}}

// ---- 納品の比べ合わせの組作り ---------------------------------------------------------------------------------
/// 比べるときの基準のフォルダ (末尾 /)。成果品の根があればいちばん浅いもの、無ければ全部に共通の先頭のフォルダ
fn diff_base(paths: &[S]) -> S {
    let mut best: Option<(usize, S)> = None;
    for r in crate::delivery::spec_names::roots(paths) {
        let d = split(&r).len();
        if best.as_ref().is_none_or(|(bd, b)| d < *bd || (d == *bd && locale(&r, b) < 0.0)) { best = Some((d, r)); }
    }
    if let Some((_, r)) = best { return r; }
    let Some(p0) = paths.first() else { return S::new() };
    let first = split(p0);
    let mut n = first.len() - 1;
    for p in paths { let s = split(p); let mut k = 0; while k < n && k + 1 < s.len() && s[k] == first[k] { k += 1; } n = k; }
    let mut o = S::new();
    for x in &first[..n] { o.extend_from_slice(x); o.push(0x2F); }
    o
}
/// 形: [数, 道筋…] を 2 つ (今・相手)。基準から下の道筋を大文字にそろえて組にする。答え (JSON):
/// [今の基準, 相手の基準, 今の外の数, 相手の外の数, [今だけ (番号, 鍵)…], [相手だけ (番号, 鍵)…], [両方 (番号, 番号, 鍵)…]] (見つけた順)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pair_files(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = rd(pool, pn, shape, sn);
    let mut o = String::from("[");
    let mut outs = [0usize; 2];
    let mut sides: [(Vec<(usize, S)>, HashMap<S, usize>); 2] = Default::default();
    for k in 0..2 {
        let v: Vec<S> = r.list().into_iter().map(|x| x.to_vec()).collect();
        let base = diff_base(&v);
        json_str(&mut o, &base); o.push(',');
        let (list, map) = &mut sides[k];
        for (i, p) in v.iter().enumerate() {
            if !p.starts_with(&base) { outs[k] += 1; continue; }
            let key = upper(&p[base.len()..]);
            if !map.contains_key(&key) { map.insert(key.clone(), i); list.push((i, key)); }
        }
    }
    o.push_str(&format!("{},{},[", outs[0], outs[1]));
    let mut both = String::new();
    let sep = |o: &mut String| if !o.is_empty() && !o.ends_with('[') { o.push(','); };
    for (i, k) in &sides[0].0 {
        match sides[1].1.get(k) {
            Some(j) => { sep(&mut both); both.push_str(&format!("{i},{j},")); json_str(&mut both, k); }
            None => { sep(&mut o); o.push_str(&format!("{i},")); json_str(&mut o, k); }
        }
    }
    o.push_str("],[");
    for (j, k) in &sides[1].0 { if !sides[0].1.contains_key(k) { sep(&mut o); o.push_str(&format!("{j},")); json_str(&mut o, k); } }
    o.push_str("],["); o.push_str(&both); o.push_str("]]");
    set_result(o.into_bytes());
}}
/// 全体情報の元の管理 XML の番号 (無ければ -1)。形: [数, (道筋, 名前)…]。
/// ルート直下の INDEX_*.XML → どこかの INDEX_*.XML (浅い順) → ルート直下のほかの XML。同じ段ではパスの日本語の順
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pick_index(pool: *const u16, pn: usize, shape: *const f64, sn: usize) -> i32 { unsafe {
    let mut r = rd(pool, pn, shape, sn);
    let v: Vec<(&[u16], usize, bool, bool)> = (0..r.cnt()).map(|_| {
        let (p, name) = (r.s(), r.s());
        let up = upper(name);
        let xml = ends(&crate::base::mime::lower(name), ".xml");
        (p, split(p).iter().filter(|x| !x.is_empty()).count(), starts(&up, "INDEX_") && xml, xml)
    }).collect();
    for step in 0..3 {
        let mut best: Option<usize> = None;
        for (i, x) in v.iter().enumerate() {
            if !match step { 0 => x.1 == 2 && x.2, 1 => x.2, _ => x.1 == 2 && x.3 } { continue; }
            let less = match best { None => true, Some(b) => { let y = &v[b]; if step == 1 && x.1 != y.1 { x.1 < y.1 } else { locale(x.0, y.0) < 0.0 } } };
            if less { best = Some(i); }
        }
        if let Some(b) = best { return b as i32; }
    }
    -1
}}

// ---- 分類表示の木 ------------------------------------------------------------------------------------------
/// 分類ノードのラベル。値がコード (全角・半角の英数字と記号だけの 8 字まで) に見えるときは、階層の名前を前に付ける
fn group_label(level: &[u16], value: &[u16]) -> S {
    let v = trim(value);
    let code = |c: u16| matches!(c, 0x30..=0x39 | 0x41..=0x5A | 0x61..=0x7A | 0xFF10..=0xFF19 | 0xFF21..=0xFF3A | 0x2D | 0x5F | 0x2E);
    if v.is_empty() || level.is_empty() || v.len() > 8 || !v.iter().all(|&c| code(c)) { return v.to_vec(); }
    let mut o = level.to_vec(); o.push(0x20); o.extend_from_slice(v); o
}
struct Level { name: S, optional: bool, empty: bool, order: Option<Vec<S>> }   // 分類の木の段 1 つ (名前・無くてもよいか・空も出すか・並べる順)
#[derive(Default)]
struct Bucket { keys: Vec<(S, usize)>, at: HashMap<S, usize>, files: Vec<usize>, level: S, value: S }
fn norm_order(v: &[u16]) -> S {   // 「および」を「及び」にそろえる
    let (a, b) = (w("および"), w("及び"));
    let mut o = S::new();
    let mut i = 0;
    while i < v.len() { if v[i..].starts_with(&a) { o.extend_from_slice(&b); i += a.len(); } else { o.push(v[i]); i += 1; } }
    o
}
struct Tree { b: Vec<Bucket>, levels: Vec<Level>, sep: S }   // 分類の木 (入れ物・段・見出しをつなぐ字)
impl Tree {
    fn child(&mut self, cur: usize, key: S, level: &[u16], value: &[u16]) -> usize {   // cur の下に入れ物を足して番号を返す
        self.b.push(Bucket { level: level.to_vec(), value: value.to_vec(), ..Default::default() });
        let k = self.b.len() - 1;
        self.b[cur].keys.push((key.clone(), k));
        self.b[cur].at.insert(key, k);
        k
    }
    fn count(&self, b: usize) -> usize {   // その枝の下にあるファイルの数
        let (mut n, mut st) = (0, vec![b]);
        while let Some(x) = st.pop() { n += self.b[x].files.len(); st.extend(self.b[x].keys.iter().map(|k| k.1)); }
        n
    }
    fn emit(&self, b: usize, prefix: &[u16], depth: usize, o: &mut String) {   // 入れ物の中身を [分類…, ファイルの番号…] の JSON に (2 段目から下で、子が 1 つだけの段はまとめて 1 段に)
        let bk = &self.b[b];
        let mut ks: Vec<(usize, Option<usize>)> = Vec::with_capacity(bk.keys.len());
        let fixed: Option<HashMap<S, usize>> = bk.keys.first().and_then(|k| self.levels.iter().find(|l| l.name == self.b[k.1].level)).and_then(|l| l.order.as_ref())
            .map(|v| { let mut m = HashMap::new(); for (i, x) in v.iter().enumerate() { m.entry(norm_order(x)).or_insert(i); } m });
        for (i, k) in bk.keys.iter().enumerate() { ks.push((i, fixed.as_ref().and_then(|m| m.get(&norm_order(&k.0)).copied()))); }
        crate::base::jsutil::js_sort_by(&mut ks, |x, y| match (x.1, y.1) {
            (Some(p), Some(q)) => p as f64 - q as f64,
            (Some(_), None) => -1.0,
            (None, Some(_)) => 1.0,
            _ => locale(&bk.keys[x.0].0, &bk.keys[y.0].0),
        });
        o.push('[');
        for (i, _) in ks {
            let (k, mut c) = (&bk.keys[i].0, bk.keys[i].1);
            let mut gid = [prefix, &self.sep, k].concat();
            let mut parts = vec![c];
            while depth >= 1 && self.b[c].files.is_empty() && self.b[c].keys.len() == 1 {
                let (ck, cb) = &self.b[c].keys[0];
                gid.extend_from_slice(&self.sep); gid.extend_from_slice(ck);
                c = *cb;
                parts.push(c);
            }
            if !o.ends_with('[') { o.push(','); }
            o.push('['); json_str(o, &gid); o.push(',');
            let mut label = S::new();
            for (j, &p) in parts.iter().enumerate() { if j > 0 { label.extend(w(" › ")); } label.extend(group_label(&self.b[p].level, &self.b[p].value)); }
            json_str(o, &label);
            o.push_str(&format!(",{},", self.count(c)));
            strs(o, &parts.iter().flat_map(|&p| [self.b[p].level.clone(), self.b[p].value.clone()]).collect::<Vec<_>>());
            o.push(',');
            self.emit(c, &gid, depth + 1, o);
            o.push(']');
        }
        for f in &bk.files { if !o.ends_with('[') { o.push(','); } o.push_str(&f.to_string()); }
        o.push(']');
    }
}
/// ファイルを分類の段ごとの入れ物に振り分け、分類の木にする。形: [区切り, 元の id, 段の数, (名前, 省いてよいか, 空も並べるか, 決まった順の数 (無ければ -1), 値…)…,
/// ファイルの数, (分類の数 (無ければ -1), 値…)…]。答え (JSON): [木, [分類の無いファイルの番号…]]。
/// 木の節は、分類 [id, 見せる文字, 件数, [段, 値, …], 中の木] かファイルの番号
#[unsafe(no_mangle)]
pub unsafe extern "C" fn class_groups(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = rd(pool, pn, shape, sn);
    let (sep, base) = (r.s().to_vec(), r.s().to_vec());
    let levels: Vec<Level> = (0..r.cnt()).map(|_| {
        let (name, optional, empty, n) = (r.s().to_vec(), r.num() != 0.0, r.num() != 0.0, r.num());
        Level { name, optional, empty, order: if n < 0.0 { None } else { Some((0..n as usize).map(|_| r.s().to_vec()).collect()) } }
    }).collect();
    let mut ents: Vec<Option<Vec<&[u16]>>> = (0..r.cnt()).map(|_| { let n = r.num(); if n < 0.0 { None } else { Some((0..n as usize).map(|_| r.s()).collect()) } }).collect();
    fn val<'a>(v: &[&'a [u16]], li: usize) -> &'a [u16] { v.get(li).copied().unwrap_or(&[]) }   // 段 li の値 (無ければ空)
    // 省いてよい階層は、値が 1 種類以下なら丸ごと省く
    for (li, lv) in levels.iter().enumerate() {
        if !lv.optional { continue; }
        let mut first: Option<&[u16]> = None;
        let many = ents.iter().flatten().map(|v| val(v, li)).filter(|v| !v.is_empty()).any(|v| *first.get_or_insert(v) != v);
        if !many { for v in ents.iter_mut().flatten() { if li < v.len() { v[li] = &[]; } } }
    }
    // 空の階層も並べる: 最初に実際に使われている階層に対してだけ
    let show = levels.iter().enumerate().find(|(li, _)| ents.iter().flatten().any(|v| !val(v, *li).is_empty())).map(|(li, _)| li).filter(|&li| levels[li].empty && levels[li].order.is_some());
    let mut t = Tree { b: vec![Bucket::default()], levels, sep };
    let mut none = Vec::new();
    for (i, e) in ents.iter().enumerate() {
        let mut cur = 0;
        if let Some(v) = e {
            for li in 0..t.levels.len() {
                let x = val(v, li);
                if x.is_empty() { continue; }
                let level = t.levels[li].name.clone();
                let mut key = x.to_vec();
                let mut next = t.b[cur].at.get(&key).copied();
                if next.is_some_and(|n| t.b[n].level != level) {   // 階層の違う同じ値は別の鍵にする
                    key.extend(w(" (")); key.extend_from_slice(&level); key.push(0x29);
                    next = t.b[cur].at.get(&key).copied();
                }
                cur = match next { Some(n) => n, None => t.child(cur, key, &level, x) };
            }
        }
        if cur == 0 { none.push(i); } else { t.b[cur].files.push(i); }
    }
    if let Some(li) = show {
        let name = t.levels[li].name.clone();
        for v in t.levels[li].order.clone().unwrap_or_default() { if !t.b[0].at.contains_key(&v) { t.child(0, v.clone(), &name, &v); } }
    }
    let mut o = String::from("[");
    t.emit(0, &base, 0, &mut o);
    o.push_str(&format!(",{none:?}]"));
    set_result(o.into_bytes());
}}

// ---- 旧 Office・図形の順 -------------------------------------------------------------------------------------
fn u32_of(v: f64) -> u32 { if v.is_finite() { v.trunc().rem_euclid(4294967296.0) as u32 } else { 0 } }   // JS の x >>> 0
/// Word 6.0 / 95 のヘッダーの表 (印の立つ物語の始まりだけ) を、Word 97 の並び (区切り線 6 + セクションごとに 6、最後に 2 つ) に広げる。
/// 印の無い所は前の物語の終わり (長さ 0)。cps は区切りの表、flags は [区切り線の印, セクションの印…]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_hdd6(cps: *const f64, n: usize, total: f64, flags: *const f64, m: usize) { unsafe {
    let last = (total - 1.0).max(0.0);
    let c: Vec<f64> = if n == 0 { Vec::new() } else { std::slice::from_raw_parts(cps, n).to_vec() }.iter().map(|&x| (u32_of(x) as f64).min(last)).collect();
    let mut o = Vec::with_capacity(6 * m + 2);
    let (mut k, mut cur) = (0, 0.0);
    for &f in if m == 0 { &[][..] } else { std::slice::from_raw_parts(flags, m) } {
        for bit in 0..6 {
            if u32_of(f) & (1 << bit) == 0 || k + 1 >= c.len() || c[k] < cur || c[k + 1] < c[k] { o.push(cur); continue; }
            o.push(c[k]);
            cur = c[k + 1];
            k += 1;
        }
    }
    o.extend([last, total]);
    OUT_F64 = o;
}}
/// Workbook の流れ wb の写し out を、暗号化されている所だけ解く。FILEPASS は種類と中身を 0 にする (長さは残す)。mode: 0 = RC4、1 = RC4 CryptoAPI、2 = XOR (key は 16 バイトの並び)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn xls_unlock(wb: *const u8, out: *mut u8, n: usize, mode: u32, key: *const u8, key_len: usize, bits: u32) { unsafe {
    if n == 0 { return; }
    let w = std::slice::from_raw_parts(wb, n);
    // どのバイトを解くか: 1 = 解く、2 = 解く (BOUNDSHEET8 の残り。XOR の並びの位置がずれる)、0 = そのまま
    let mut mark = vec![0u8; n];
    let o = std::slice::from_raw_parts_mut(out, n);
    let mut p = 0;
    while p + 4 <= n {
        let (ty, len) = (u16::from_le_bytes([w[p], w[p + 1]]), u16::from_le_bytes([w[p + 2], w[p + 3]]) as usize);
        let s = p + 4;
        let e = n.min(s + len);
        match ty {
            0x002F => { o[p] = 0; o[p + 1] = 0; o[s..e].fill(0); }
            0x0809 | 0x0194 | 0x0195 | 0x00E1 | 0x0196 | 0x0138 => {}   // 暗号化されないレコード: BOF・USREXCL・FILELOCK・INTERFACEHDR・RRDINFO・RRDHEAD
            0x0085 => mark[e.min(s + 4)..e].fill(2),   // BOUNDSHEET8 の先頭 4 バイト (lbPlyPos) はそのまま
            _ => mark[s..e].fill(1),
        }
        p = s + len;
    }
    if mode == 2 { crate::codec::office_crypt::xls_xor(wb, mark.as_ptr(), out, n, key); }
    else { crate::codec::office_crypt::office_rc4(out, n, mark.as_ptr(), 0, 1024, mode, key, key_len, bits); }
}}
/// 描く順。形: [表の数, (図形のハンドル, 並べ替えのハンドルの上・下 32 ビット)…, 図形の数, ハンドルの字…]。
/// OUT_I32 に並べ替えた後の番号 (順が変わらなければ空)。表に無い図形は自分のハンドル、ハンドルの無い図形は前の図形に付いて動く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn sort_ents(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = rd(pool, pn, shape, sn);
    let m: HashMap<&[u16], u64> = (0..r.cnt()).map(|_| { let k = r.s(); let hi = r.num() as u64; (k, hi << 32 | r.num() as u64) }).collect();
    let mut last: Option<u64> = None;   // None はどのハンドルよりも前
    let mut v: Vec<(Option<u64>, i32)> = (0..r.cnt()).map(|i| {
        let h = upper(trim(r.s()));
        if (1..=16).contains(&h.len())
            && let Some(x) = h.iter().try_fold(0u64, |a, &c| Some(a << 4 | char::from_u32(c as u32)?.to_digit(16)? as u64)) { last = Some(m.get(&h[..]).copied().unwrap_or(x)); }
        (last, i as i32)
    }).collect();
    let same = v.windows(2).all(|x| x[0].0 <= x[1].0);
    v.sort_by(|a, b| match a.0.cmp(&b.0) { Ordering::Equal => a.1.cmp(&b.1), x => x });
    OUT_I32 = if same { Vec::new() } else { v.into_iter().map(|x| x.1).collect() };
}}
