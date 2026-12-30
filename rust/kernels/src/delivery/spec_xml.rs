// 【追加 0.11011】簡易整合確認 (src/common/spec-check.ts の specCheckSteps) のうち、管理ファイル 1 つの中身を見る所。0.11342 までは TypeScript で
// DOMParser の木をたどった (tests/unit/ref/spec-check-ts/ に凍結)。XML は xml.rs で読む。見るもの:
//   文字コードの宣言・DOCTYPE と DTD (必須の項目と空欄)・図面情報 (図面番号・改訂履歴・図面種類)・地質の試験コード・日付の書式・半角カナ・
//   機種依存文字・シリアル番号の重なりと抜け・メディア番号・書かれたフォルダとファイル (あるか)・INDEX_C/D の中身どうしの整合 (工期・住所コード・
//   発注者コード・発注年度・境界座標)。
// 指摘は種類ごとにまとめ (MAX_PER_KIND 件まで並べ、残りは件数)、JS に出す順に並べて返す。XML の書き方の誤りの理由の字 (ブラウザーの parsererror) は JS。
// 成果品のファイルの一覧と DTD は spec_begin で 1 度だけ渡し (番号で持つ。同時に 2 つの成果品を見ても混ざらない)、spec_end で放す。
// 【変更 0.11012】直し方の文 (fixFor)・要領の版 (specEdition)・根・名前と置き場所・フォルダの中身も Rust (spec_names.rs)。指摘は [path, level, msg, fix?]。
// 会は JS が簡易整合確認ごとに起こした部品 (openKernels) に持つ (0.11011 は共有の部品で、大きな管理ファイルで部品が起こし直されると会が消えた)
use crate::set_result;
use crate::delivery::spec_tables::*;
use crate::delivery::spec_names::{self, finding, root_of, Facts, Walk};
use crate::base::xml::{js_number, json_str, parse, Child, Doc};
use std::collections::{HashMap, HashSet};

use spec_names::MAX_PER_KIND;

struct Sess { by_base: HashMap<S, Vec<S>>, files_up: HashSet<S>, dtds: HashMap<S, S>, dtd_cache: HashMap<S, HashMap<S, DtdElem>>, split: bool,   // 確かめ 1 回分の状態 (ファイルの名前・DTD・見つかったこと)
    files: Vec<S>, roots: Vec<S>, known: HashSet<S>, facts: Facts, walk: Walk }
static mut SESS: Option<HashMap<u32, Sess>> = None;
static mut NEXT: u32 = 1;
#[allow(static_mut_refs)]
fn sessions() -> &'static mut HashMap<u32, Sess> { unsafe { SESS.get_or_insert_with(HashMap::new) } }   // 読み取り中の作業 (Sess) の表を返す

/// 長さ (u32、0xFFFFFFFF は null) を前に付けて並べた UTF-16 の字を切り出す
pub(crate) fn unpack(b: &[u16]) -> Vec<Option<&[u16]>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 2 <= b.len() {
        let n = ((b[i] as u32) << 16) | b[i + 1] as u32;
        i += 2;
        if n == u32::MAX { out.push(None); continue; }
        let e = (i + n as usize).min(b.len());
        out.push(Some(&b[i..e]));
        i = e;
    }
    out
}
unsafe fn u16s<'a>(p: *const u16, n: usize) -> &'a [u16] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // JS から渡された (位置, 個数) を UTF-16 の列として見る
use spec_names::{base_of, dir_of};
fn slashes(v: &[u16]) -> S { v.iter().map(|&c| if c == 0x5C { 0x2F } else { c }).collect() }   // \ を / にする

/// 成果品のファイル (格納パス) と DTD (格納パスの大文字, 中身) を渡して番号をもらう
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spec_begin(fp: *const u16, fl: usize, dp: *const u16, dl: usize) -> u32 { unsafe {
    let mut by_base: HashMap<S, Vec<S>> = HashMap::new();
    let mut files_up = HashSet::new();
    let files: Vec<S> = unpack(u16s(fp, fl)).into_iter().map(|f| f.unwrap_or(&[]).to_vec()).collect();
    for f in &files {
        let up = upper(f);
        if files_up.insert(up.clone()) { by_base.entry(base_of(&up).to_vec()).or_default().push(up); }
    }
    let mut dtds = HashMap::new();
    let d = unpack(u16s(dp, dl));
    for pair in d.chunks(2) { if let [Some(k), Some(v)] = pair { dtds.insert(k.to_vec(), v.to_vec()); } }
    let id = NEXT;
    NEXT = NEXT.wrapping_add(1).max(1);
    let roots = spec_names::roots(&files);
    sessions().insert(id, Sess { by_base, files_up, dtds, dtd_cache: HashMap::new(), split: false, files, roots, known: HashSet::new(), facts: Facts::default(), walk: Walk::default() });
    id
}}
#[unsafe(no_mangle)]
pub extern "C" fn spec_end(id: u32) { sessions().remove(&id); }   // 確認 id の控えを放す
/// 【追加 0.11012】始まり: known = 要領のフォルダ名 (大文字)、unread = [path, why]…。RESULT に {"roots":根の数,"f":[指摘…]}
///   (管理ファイルの名前の打ち間違いは根が無くても出す。読まなかった管理ファイルは根があるときだけ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spec_head(id: u32, kp: *const u16, kl: usize, up: *const u16, ul: usize) -> i32 { unsafe {
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    sess.known = unpack(u16s(kp, kl)).into_iter().flatten().map(|s| s.to_vec()).collect();
    let mut o = format!("{{\"roots\":{},\"f\":[", sess.roots.len());
    let mut first = true;
    for (p, m) in spec_names::typos(&sess.files) { finding(&mut o, &mut first, &p, "error", &m); }
    if !sess.roots.is_empty() {
        let u = unpack(u16s(up, ul));
        for pair in u.chunks(2) {
            let (Some(Some(p)), Some(why)) = (pair.first(), pair.get(1)) else { continue };
            if root_of(&sess.roots, p).is_none() { continue; }
            let mut m = w("管理ファイルを簡易整合確認で読んでいません ("); m.extend_from_slice(why.unwrap_or(&[])); m.extend(w(")。この管理ファイルの項目と、書かれたファイルの有無は見ていません"));
            finding(&mut o, &mut first, p, "warn", &m);
        }
    }
    o.push_str("]}");
    set_result(o.into_bytes());
    0
}}
/// 【追加 0.11012】管理ファイルを見た後: ファイルの名前・置き場所・フォルダの中身を、ファイル 5,000 個ごとに区切って見る。
/// RESULT に指摘の並び。返り 1 = 済み、0 = まだ (JS は 1 度 yield して呼び直す)
#[unsafe(no_mangle)]
pub extern "C" fn spec_walk(id: u32) -> i32 {
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let mut o = String::from("[");
    let mut first = true;
    let done = spec_names::walk(&sess.files, &sess.roots, &sess.known, &sess.facts, &mut sess.walk, &mut o, &mut first);
    o.push(']');
    set_result(o.into_bytes());
    done as i32
}
/// INDEX_*.XML の字から、分けて納めた成果品 (<メディア総枚数> が 2 以上) かを覚える (/<メディア総枚数>\s*(\d+)\s*</ の最初の合う所)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spec_index(id: u32, p: *const u16, n: usize) { unsafe {
    let t = u16s(p, n);
    let key = w("<メディア総枚数>");
    let mut from = 0;
    while let Some(a) = find(t, &key, from) {
        from = a + 1;
        let mut j = a + key.len();
        while j < t.len() && crate::base::xml::js_ws(t[j]) { j += 1; }
        let ds = j;
        while j < t.len() && (0x30..=0x39).contains(&t[j]) { j += 1; }
        if j == ds { continue; }
        let num = js_number(&t[ds..j]);
        while j < t.len() && crate::base::xml::js_ws(t[j]) { j += 1; }
        if t.get(j) != Some(&0x3C) { continue; }
        if num > 1.0 && let Some(s) = sessions().get_mut(&id) { s.split = true; }
        return;
    }
}}

/// 指摘を種類ごとに溜める (種類の並びは最初に出た順。並べるのは MAX_PER_KIND 件まで、残りは数だけ)
struct Notes { kinds: Vec<(&'static str, Vec<S>, usize)> }
impl Notes {
    fn note(&mut self, kind: &'static str, msg: S) {   // 種類 kind の知らせ msg を覚える
        let i = match self.kinds.iter().position(|k| k.0 == kind) { Some(i) => i, None => { self.kinds.push((kind, Vec::new(), 0)); self.kinds.len() - 1 } };
        let k = &mut self.kinds[i];
        k.2 += 1;
        if k.1.len() < MAX_PER_KIND { k.1.push(msg); }
    }
    fn flush(&self, out: &mut String, path: &[u16], head: &[(&str, S)]) {   // 覚えた知らせを JSON の notes として足す
        out.push_str("\"notes\":[");
        let mut first = true;
        for (l, m) in head { finding(out, &mut first, path, l, m); }
        for (kind, list, n) in &self.kinds {
            let level = kind.split(':').next().unwrap_or("");
            let mut put = |m: &[u16]| finding(out, &mut first, path, level, m);
            for m in list { put(m); }
            if *n > MAX_PER_KIND { put(&w(&format!("(同じ種類の指摘が、ほかに {} 件あります)", n - MAX_PER_KIND))); }
        }
        out.push(']');
    }
}
/// 字をつないで指摘の文にする
macro_rules! msg { ($($e:expr),* $(,)?) => {{ let mut m: S = Vec::new(); $( Part::put(&$e, &mut m); )* m }} }
trait Part { fn put(&self, m: &mut S); }   // 指摘の文に足せるもの (文字列・数など)
impl Part for &str { fn put(&self, m: &mut S) { m.extend(self.encode_utf16()); } }
impl Part for String { fn put(&self, m: &mut S) { m.extend(self.encode_utf16()); } }
impl Part for S { fn put(&self, m: &mut S) { m.extend_from_slice(self); } }
impl Part for &[u16] { fn put(&self, m: &mut S) { m.extend_from_slice(self); } }
fn num(v: f64) -> String { crate::base::jsutil::js_num_str(v) }   // 数を JS と同じ文字にする

// ---- 前置き (xml-prolog.ts の xmlPrologEnd・bareXml と同じ) ----
fn sp(c: u16) -> bool { matches!(c, 0x20 | 0x09 | 0x0A | 0x0D) }   // XML の空白か
fn prolog_end(t: &[u16]) -> usize {   // XML の宣言などの終わり (本体の始まり) の位置
    let mut i = if t.first() == Some(&0xFEFF) { 1 } else { 0 };
    let at = |i: usize, s: &str| starts(&t[i.min(t.len())..], s);
    loop {
        while i < t.len() && sp(t[i]) { i += 1; }
        if at(i, "<?") {
            match find(t, &w("?>"), i + 2) { Some(e) => i = e + 2, None => return i }
        } else if at(i, "<!--") {
            match find(t, &w("-->"), i + 4) { Some(e) => i = e + 3, None => return i }
        } else if i + 9 <= t.len() && t[i..i + 9].iter().zip("<!DOCTYPE".bytes()).all(|(&c, b)| c < 0x80 && (c as u8).to_ascii_uppercase() == b) {
            let gt = find(t, &w(">"), i + 9);
            let sq = find(t, &w("["), i + 9);
            let mut e = gt;
            if let Some(sq) = sq && gt.is_none_or(|g| sq < g) { e = find(t, &w("]"), sq + 1).and_then(|c| find(t, &w(">"), c + 1)); }
            match e { Some(e) => i = e + 1, None => return i }
        } else { return i; }
    }
}
fn word(c: u16) -> bool { (0x30..=0x39).contains(&c) || (0x41..=0x5A).contains(&c) || (0x61..=0x7A).contains(&c) || c == 0x5F }   // 英数字か _ か (正規表現の \w)
/// DOMParser に渡していた形: 前置きは改行だけ残し、既定の名前空間 (\bxmlns="…") を外す
pub(crate) fn bare(t: &[u16]) -> S {
    let end = prolog_end(t);
    let mut b: S = t[..end].iter().copied().filter(|&c| c == 0x0A).collect();
    let key = w("xmlns=\"");
    let mut i = end;
    while i < t.len() {
        if t[i] == 0x78 && starts(&t[i..], "xmlns=\"") && (i == 0 || !word(t[i - 1]))
            && let Some(q) = t[i + key.len()..].iter().position(|&c| c == 0x22) { i += key.len() + q + 1; continue; }
        b.push(t[i]);
        i += 1;
    }
    b
}
/// データの XML (LandXML) か: 前置きの後が /^<(?:[\w.-]+:)?LandXML[\s>/]/i
fn is_data_xml(t: &[u16]) -> bool {
    let s = &t[prolog_end(t)..];
    if s.first() != Some(&0x3C) { return false; }
    let lx = |i: usize| -> bool {
        i + 8 <= s.len() && s[i..i + 7].iter().zip("landxml".bytes()).all(|(&c, b)| c < 0x80 && (c as u8).to_ascii_lowercase() == b)
            && (crate::base::xml::js_ws(s[i + 7]) || s[i + 7] == 0x3E || s[i + 7] == 0x2F)
    };
    let mut j = 1;
    while j < s.len() && (word(s[j]) || s[j] == 0x2E || s[j] == 0x2D) { j += 1; }
    (j > 1 && s.get(j) == Some(&0x3A) && lx(j + 1)) || lx(1)
}

// ---- 宣言・DOCTYPE の字 ----
/// /^\uFEFF?\s*<\?xml\b([^?]*)\?>/ の中身
fn decl_body(t: &[u16]) -> Option<&[u16]> {
    let mut i = if t.first() == Some(&0xFEFF) { 1 } else { 0 };
    while i < t.len() && crate::base::xml::js_ws(t[i]) { i += 1; }
    if !starts(&t[i..], "<?xml") { return None; }
    i += 5;
    if t.get(i).is_some_and(|&c| word(c)) { return None; }
    let q = t[i..].iter().position(|&c| c == 0x3F)? + i;
    if t.get(q + 1) != Some(&0x3E) { return None; }
    Some(&t[i..q])
}
/// /\bencoding\s*=\s*["']([^"']*)["']/ の中身
fn decl_enc(d: &[u16]) -> Option<&[u16]> {
    let key = w("encoding");
    let mut from = 0;
    while let Some(a) = find(d, &key, from) {
        from = a + 1;
        if a > 0 && word(d[a - 1]) { continue; }
        let mut j = a + key.len();
        while j < d.len() && crate::base::xml::js_ws(d[j]) { j += 1; }
        if d.get(j) != Some(&0x3D) { continue; }
        j += 1;
        while j < d.len() && crate::base::xml::js_ws(d[j]) { j += 1; }
        if !matches!(d.get(j), Some(0x22 | 0x27)) { continue; }
        j += 1;
        let Some(e) = d[j..].iter().position(|&c| c == 0x22 || c == 0x27) else { continue };
        return Some(&d[j..j + e]);
    }
    None
}
/// /<!DOCTYPE\s+[^\s>[]+\s+SYSTEM\s+["']([^"']+)["']/i の中身
fn doctype_sys(t: &[u16]) -> Option<&[u16]> {
    let ci = |i: usize, s: &str| i + s.len() <= t.len() && t[i..i + s.len()].iter().zip(s.bytes()).all(|(&c, b)| c < 0x80 && (c as u8).to_ascii_uppercase() == b);
    let ws = |mut j: usize| { while j < t.len() && crate::base::xml::js_ws(t[j]) { j += 1; } j };
    for a in 0..t.len() {
        if t[a] != 0x3C || !ci(a, "<!DOCTYPE") { continue; }
        let mut j = ws(a + 9);
        if j == a + 9 { continue; }
        let ns = j;
        while j < t.len() && !crate::base::xml::js_ws(t[j]) && t[j] != 0x3E && t[j] != 0x5B { j += 1; }
        if j == ns { continue; }
        let k = ws(j);
        if k == j || !ci(k, "SYSTEM") { continue; }
        let m = ws(k + 6);
        if m == k + 6 || !matches!(t.get(m), Some(0x22 | 0x27)) { continue; }
        let Some(e) = t[m + 1..].iter().position(|&c| c == 0x22 || c == 0x27) else { continue };
        if e == 0 { continue; }
        return Some(&t[m + 1..m + 1 + e]);
    }
    None
}
fn sjis_name(e: &[u16]) -> bool {   // 符号化の名前が Shift_JIS 系か
    ["shift_jis", "shift-jis", "sjis", "x-sjis", "windows-31j", "cp932", "ms_kanji"].iter()
        .any(|n| e.len() == n.len() && e.iter().zip(n.bytes()).all(|(&c, b)| c < 0x80 && (c as u8).to_ascii_lowercase() == b))
}

// ---- 木をたどる ----
fn kids_el(d: &Doc, e: usize) -> impl Iterator<Item = usize> + '_ { d.els[e].kids.iter().filter_map(|c| if let Child::E(k) = c { Some(*k) } else { None }) }   // 直下の子の要素
fn is_leaf(d: &Doc, e: usize) -> bool { d.first_el(e).is_none() }   // 子の要素を持たない葉か
fn ttext(d: &Doc, e: usize) -> S { trim(&d.text(e)).to_vec() }   // 要素の文字 (前後の空白を除く)
/// 前から (親が先) たどった順
fn preorder(d: &Doc, top: usize) -> Vec<usize> {
    let mut out = Vec::new();
    let mut st = vec![top];
    while let Some(e) = st.pop() {
        out.push(e);
        let k: Vec<usize> = kids_el(d, e).collect();
        st.extend(k.into_iter().rev());
    }
    out
}
/// 名前の合う葉で、空でない最初のものの字 (leafText)
fn leaf_text(d: &Doc, top: usize, name: &str) -> S {
    for e in preorder(d, top) { if eqs(&d.els[e].local, name) && is_leaf(d, e) { let t = ttext(d, e); if !t.is_empty() { return t; } } }
    S::new()
}
/// 子で最初の名前の合うもの
fn kid(d: &Doc, e: usize, name: &str) -> Option<usize> { kids_el(d, e).find(|&k| eqs(&d.els[k].local, name)) }

fn rx_end(name: &[u16], alts: &[&str]) -> bool { alts.iter().any(|a| ends(name, a)) }   // 名前が alts のどれかで終わるか

/// 管理ファイル 1 つを見る。buf = [path, text, encoding|null, bom|null] (長さを前に付けて)。RESULT に JSON:
///   {"skip":1} (根の下でない) / {"data":1} (LandXML) / {"broken":1, notes} / {"index":{spec,ver}?, notes}
///   【変更 0.11012】書かれたファイル・フォルダ・LandXML だったもの・要領の版は会に溜める (0.11011 は JS に返した)。notes は [path, level, msg, fix?]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spec_xml(id: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let a = unpack(u16s(p, n));
    let (Some(Some(path)), Some(Some(text))) = (a.first(), a.get(1)) else { return -1 };
    let enc_in = a.get(2).copied().flatten();
    let bom = a.get(3).copied().flatten();
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let Some(root) = root_of(&sess.roots, path).cloned() else { set_result(b"{\"skip\":1}".to_vec()); return 0 };
    let root = &root[..];
    let base = base_of(path);
    let ci = |v: &[u16], s: &str| v.len() == s.len() && v.iter().zip(s.bytes()).all(|(&c, b)| c < 0x80 && (c as u8).to_ascii_uppercase() == b);
    let is_index = base.len() >= 6 && ci(&base[..6], "INDEX_");
    let mut out = String::from("{");
    if !is_index && is_data_xml(text) { sess.facts.data_xml.insert(upper(path)); set_result(b"{\"data\":1}".to_vec()); return 0; }
    let mut notes = Notes { kinds: Vec::new() };
    // 文字コードの宣言
    let decl = decl_body(text);
    let decl_enc = decl.and_then(decl_enc).filter(|e| !e.is_empty());
    let enc_given = enc_in.filter(|e| !e.is_empty());
    let enc = trim(enc_given.or(decl_enc).unwrap_or(&[])).to_vec();
    if decl.is_none() && enc_given.is_none() { notes.note("warn:enc", w("XML 宣言 (<?xml version=\"1.0\" encoding=\"Shift_JIS\"?>) がありません")); }
    else if enc.is_empty() { notes.note("warn:enc", w("XML 宣言に文字コード (encoding) が書かれていません (XML の決まりでは UTF-8 とみなされます)")); }
    else if !sjis_name(&enc) { notes.note("warn:enc", msg!("文字コードの宣言が Shift_JIS ではありません (", enc, ")")); }
    else if let Some(b) = bom.filter(|b| !b.is_empty()) { let b = upper(b); notes.note("warn:enc", msg!("宣言は Shift_JIS ですが、先頭に ", b.clone(), " の BOM があります (中身は ", b, ")")); }
    // DTD
    let dt = doctype_sys(text);
    let mut dtd_key: Option<S> = None;
    match dt {
        None => notes.note("warn:dtd", w("DOCTYPE (DTD の指定) がありません")),
        Some(sys) => {
            // dt[1].replace(/^.*[\\/]/, '') (1 行目の最後の / か \ まで)
            let line = sys.iter().position(|&c| line_end(c)).unwrap_or(sys.len());
            let name = match sys[..line].iter().rposition(|&c| c == 0x2F || c == 0x5C) { Some(k) => &sys[k + 1..], None => sys };
            let mut dp = dir_of(path).to_vec();
            dp.extend_from_slice(name);
            let dp = upper(&dp);
            if !sess.files_up.contains(&dp) { notes.note("error:dtd", msg!("DTD のファイル ", sys, " が同じフォルダにありません")); }
            else if sess.dtds.get(&dp).is_some_and(|t| !t.is_empty()) {
                if !sess.dtd_cache.contains_key(&dp) { let t = parse_dtd(&sess.dtds[&dp]); sess.dtd_cache.insert(dp.clone(), t); }
                dtd_key = Some(dp);
            }
        }
    }
    // XML の書き方
    let d = parse(&bare(text));
    let Some(root_el) = d.root.filter(|_| !d.broken) else {
        out.push_str("\"broken\":1,");
        notes.flush(&mut out, path, &[]);
        out.push('}');
        set_result(out.into_bytes());
        return 0;
    };
    let dtd = dtd_key.as_ref().map(|k| &sess.dtd_cache[k]);
    let mut head: Vec<(&str, S)> = Vec::new();
    if is_index {
        let spec = leaf_text(&d, root_el, "適用要領基準");
        let ver = d.attr(root_el, &w("DTD_version")).unwrap_or(&[]).to_vec();
        out.push_str("\"index\":{\"spec\":");
        json_str(&mut out, &spec);
        out.push_str(",\"ver\":");
        json_str(&mut out, &ver);
        out.push_str("},");
        // 要領の版 (INDEX_C・INDEX_D だけ。DTD のファイル名から版が分かれば、その版のフォルダ構成でも見る)。営繕は IDXC_B*.DTD
        let cd = ci(base, "INDEX_C.XML") || ci(base, "INDEX_D.XML");
        let at_root = dir_of(path) == root;
        let dt = dt.filter(|t| !t.is_empty());
        let mut ed_label: Option<String> = None;
        if let (true, Some(dt)) = (cd, dt) {
            if at_root {
                // dt.replace(/^.*[\\/]/, '') が /^IDXC_B\d*\.DTD$/i
                let line = dt.iter().position(|&c| line_end(c)).unwrap_or(dt.len());
                let nm = match dt[..line].iter().rposition(|&c| c == 0x2F || c == 0x5C) { Some(k) => &dt[k + 1..], None => dt };
                if nm.len() >= 10 && ci(&nm[..6], "IDXC_B") && ci(&nm[nm.len() - 4..], ".DTD") && nm[6..nm.len() - 4].iter().all(|&c| (0x30..=0x39).contains(&c)) { sess.facts.eizen.insert(root.to_vec()); }
                if let Some(ed) = spec_names::edition(dt, &spec) { ed_label = Some(ed.label.clone()); sess.facts.editions.insert(root.to_vec(), ed); }
            }
            let mis = spec_names::mismatch(dt, &spec, &ver);
            if !mis.is_empty() { head.push(("warn", mis)); }
        }
        let mut info = w("適用要領基準 ");
        if spec.is_empty() { info.extend(w("(書かれていません)")); } else { info.extend_from_slice(&spec); }
        if !ver.is_empty() { info.extend(w("・DTD_version ")); info.extend_from_slice(&ver); }
        if let Some(l) = ed_label { info.extend(w(&format!(" ({l} のフォルダ構成でも見ています)"))); }
        head.push(("info", info));
    }
    let folder_up = upper(dir_of(path));
    let root_up = upper(root);
    let boring = { let k = w("BORING/"); (0..folder_up.len()).any(|i| folder_up[i..].starts_with(&k) && (i == 0 || folder_up[i - 1] == 0x2F)) };
    let drawingf = ends(&folder_up, "DRAWINGF/");
    let mut serials: Vec<(S, Vec<f64>)> = Vec::new();
    let (mut media, mut media_all) = (f64::NAN, f64::NAN);
    let mut refs: Vec<S> = Vec::new();
    let mut folders: Vec<S> = Vec::new();
    let mut orgs: Vec<S> = Vec::new();
    let order = preorder(&d, root_el);
    // 図面管理ファイルで足した図面種類の略語 (<追加図面種類…> の 2 字)
    let mut extra: HashSet<S> = HashSet::new();
    let tsuika = w("追加図面種類");
    for &e in &order {
        if !is_leaf(&d, e) || !contains(&d.els[e].local, &tsuika) { continue; }
        let t = ttext(&d, e);
        if t.len() == 2 && t.iter().all(|&c| (0x30..=0x39).contains(&c) || (0x41..=0x5A).contains(&c)) { extra.insert(t); }
    }
    let kanren = w("関連資料");
    for &el in &order {
        let name = &d.els[el].local;
        let leaf = is_leaf(&d, el);
        let v = if leaf { ttext(&d, el) } else { S::new() };
        // DTD の必須
        if let Some(de) = dtd.and_then(|t| t.get(name)) {
            for r in &de.required {
                match kids_el(&d, el).find(|&k| d.els[k].local == *r) {
                    None => notes.note("error:req", msg!("必須の項目 <", r.clone(), "> がありません (<", name.clone(), "> の中)")),
                    Some(k) => if is_leaf(&d, k) && ttext(&d, k).is_empty() && dtd.and_then(|t| t.get(r)).is_some_and(|x| x.pcdata) {
                        notes.note("warn:empty", msg!("必須の項目 <", r.clone(), "> が空です"));
                    },
                }
            }
        }
        // 図面情報: 図面番号と図面ファイル名の先頭 3 字・完成図の改訂履歴・図面種類の略語
        if eqs(name, "図面情報") {
            let fname = base_of(&slashes(&leaf_text(&d, el, "図面ファイル名"))).to_vec();
            let no: S = leaf_text(&d, el, "図面番号").iter().map(|&c| if (0xFF10..=0xFF19).contains(&c) { c - 0xFEE0 } else { c }).collect();
            if let Some(cn) = if fname.is_empty() { None } else { cad_name(&fname) } {
                if (1..=3).contains(&no.len()) && no.iter().all(|&c| (0x30..=0x39).contains(&c)) && js_number(&no) != js_number(&cn.number) {
                    notes.note("warn:cadno", msg!("<図面番号> 「", no.clone(), "」 と図面ファイル名 ", fname.clone(), " の図面番号 (先頭の 3 字 ", cn.number.clone(), ") が合いません"));
                }
                if drawingf && !eqs(&cn.rev, "Z") { notes.note("info:cadrev", msg!("完成図 ", fname.clone(), " の改訂履歴が ", cn.rev.clone(), " です (CAD 製図基準では最終成果は Z)")); }
                if cad_kind_name(&cn.kind, boring).is_empty() && !extra.contains(&cn.kind) {
                    notes.note("info:cadkind", msg!("図面ファイル名 ", fname.clone(), " の図面種類 ", cn.kind.clone(), " が、CAD 製図基準の表にも <追加図面種類> にもありません"));
                }
            }
        }
        // 地質の試験コード (土質試験及び地盤調査管理ファイル)
        if eqs(name, "試験コード") && leaf && !v.is_empty() && boring {
            let code = upper(&v);
            match soil_row(&code) {
                None => notes.note("warn:soilcode", msg!("<試験コード> 「", v.clone(), "」 が、地質・土質調査成果電子納品要領 R8.2 の試験コードの表にありません")),
                Some(row) => {
                    let sib = |t: &str| -> S { d.els[el].parent.and_then(|p| kid(&d, p, t)).map_or_default(|k| ttext(&d, k)) };
                    for (t, want) in [("規格番号", row.2), ("基準番号", row.3)] {
                        let got = sib(t);
                        if got.is_empty() || want.is_empty() { continue; }
                        let gk = soil_std_key(&got);
                        if !gk.is_empty() && gk != soil_std_key(&w(want)) {
                            notes.note("warn:soilstd", msg!("<", t, "> 「", got, "」 が、試験コード ", code.clone(), " (", row.1, ") の ", want, " と合いません"));
                        }
                    }
                    let nm = sib("試験名称");
                    if let Some(old) = soil_renamed(&code) {
                        let head: S = w(old).into_iter().take(6).collect();
                        if !nm.is_empty() && contains(&nm, &head) {
                            notes.note("info:soilcode", msg!("試験コード ", code.clone(), " は、R8.2 の正誤表 (2026-09-04) で「", old, "」を消し、「", row.1, "」のコードになりました"));
                        }
                    }
                }
            }
        }
        if !leaf || v.is_empty() { continue; }
        if rx_end(name, &["年月日", "開始日", "終了日", "日付"]) && !valid_date(&v) { notes.note("warn:date", msg!("<", name.clone(), "> の日付 「", v.clone(), "」 が CCYY-MM-DD の形ではありません")); }
        if v.iter().any(|&c| (0xFF61..=0xFF9F).contains(&c)) { notes.note("warn:kana", msg!("<", name.clone(), "> に半角カナがあります (「", v[..v.len().min(30)].to_vec(), "」)")); }
        let iz = machine_dep(&v);
        if !iz.is_empty() { notes.note("warn:izon", msg!("<", name.clone(), "> に機種依存文字があります (「", iz, "」)")); }
        // 打合せ簿の 関連資料 のシリアル番号は連番として見ない
        let mut in_related = false;
        let mut q = d.els[el].parent;
        while let Some(x) = q { if d.els[x].local == kanren { in_related = true; break; } q = d.els[x].parent; }
        if eqs(name, "シリアル番号") && !in_related
            && let Some(par) = d.els[el].parent {
                let nn = js_number(&v);
                if nn.is_finite() && nn.trunc() == nn {
                    let pk = &d.els[par].local;
                    match serials.iter_mut().find(|s| s.0 == *pk) { Some(s) => s.1.push(nn), None => serials.push((pk.clone(), vec![nn])) }
                }
            }
        if eqs(name, "メディア番号") { media = js_number(&v); }
        if eqs(name, "メディア総枚数") { media_all = js_number(&v); }
        if rx_end(name, &["フォルダ名", "フォルダ名称"]) {
            let org = rx_end(name, &["オリジナルファイルフォルダ名", "オリジナルファイルフォルダ名称"]);
            for seg in slashes(&v).split(|&c| c == 0x2F) {
                if seg.is_empty() { continue; }
                folders.push(upper(seg));
                if org { orgs.push(upper(seg)); }
            }
        }
        if ends(name, "ファイル名") && v.contains(&0x2E) {
            let fname = upper(base_of(&slashes(&v)));
            let found = sess.by_base.get(&fname).is_some_and(|l| l.iter().any(|p| p.starts_with(if in_related { &root_up } else { &folder_up })));
            refs.push(fname);
            if !found {
                if sess.split { notes.note("warn:missing", msg!("<", name.clone(), "> に書かれたファイル ", v.clone(), " が、このメディアにありません (ほかのメディアにあるかもしれません)")); }
                else { notes.note("error:missing", msg!("<", name.clone(), "> に書かれたファイル ", v.clone(), " が、", if in_related { "成果品の中に" } else { "このフォルダの下に" }, "ありません")); }
            }
        }
    }
    if ci(base, "INDEX_C.XML") || ci(base, "INDEX_D.XML") { index_values(&d, root_el, &order, &mut notes); }
    for (pk, list) in &serials {
        // JS の Set と同じく -0 と 0 は同じ番号
        let key = |x: f64| (x + 0.0).to_bits();
        let mut seen: HashSet<u64> = HashSet::new();
        let mut dup: Vec<f64> = Vec::new();
        for &x in list { if !seen.insert(key(x)) && dup.len() < 5 && !dup.contains(&x) { dup.push(x); } }
        if !dup.is_empty() { notes.note("warn:serial", msg!("<", pk.clone(), "> のシリアル番号が重なっています (", dup.iter().take(5).map(|&x| num(x)).collect::<Vec<_>>().join("・"), ")")); }
        let (mut max, mut min) = (0f64, f64::INFINITY);
        for &x in list { if x > max { max = x; } if x < min { min = x; } }
        let from = if sess.split && min.is_finite() { 1f64.max(min) } else { 1.0 };
        let mut lack: Vec<f64> = Vec::new();
        let mut i = from;
        while i <= max && lack.len() < 6 {
            if !seen.contains(&key(i)) { lack.push(i); }
            let nx = i + 1.0;
            if nx == i { break; }   // 2^53 を超えると 1 を足しても変わらない (前の TypeScript はここで止まらなかった)
            i = nx;
        }
        if !lack.is_empty() && max - from + 1.0 <= list.len() as f64 * 2.0 + 10.0 {
            notes.note("warn:serial", msg!("<", pk.clone(), "> のシリアル番号に抜けがあります (", lack.iter().take(5).map(|&x| num(x)).collect::<Vec<_>>().join("・"), if lack.len() > 5 { " ほか" } else { "" }, ")"));
        }
    }
    if media.is_finite() && media_all.is_finite() && media > media_all { notes.note("warn:media", msg!("メディア番号 ", num(media), " がメディア総枚数 ", num(media_all), " を超えています")); }
    let r = sess.facts.referenced.entry(folder_up.clone()).or_default();
    r.extend(refs);
    sess.facts.declared.extend(folders);
    sess.facts.orgs.extend(orgs);
    notes.flush(&mut out, path, &head);
    out.push('}');
    set_result(out.into_bytes());
    0
}}

// ---- INDEX_C・INDEX_D の中身どうしの整合 (国の要領の管理項目で、版に依らず言えることだけ) ----
const JP_LON: [f64; 2] = [122.0, 154.0];
const JP_LAT: [f64; 2] = [20.0, 46.0];
fn index_values(d: &Doc, root: usize, order: &[usize], notes: &mut Notes) {   // 索引の値 (工期の開始・終了など) を調べて notes に足す
    let v = |name: &str| leaf_text(d, root, name);
    for (a, b, what) in [("工期開始日", "工期終了日", "工期"), ("履行期間-着手", "履行期間-完了", "履行期間")] {
        let (s, e) = (v(a), v(b));
        if valid_date(&s) && valid_date(&e) && s > e { notes.note("error:term", msg!(what, "の始まり (", s, ") が終わり (", e, ") より後になっています")); }
    }
    let digits = |s: &[u16], n: usize| s.len() == n && s.iter().all(|&c| (0x30..=0x39).contains(&c));
    let ac = v("住所コード");
    if !ac.is_empty() && !digits(&ac, 5) { notes.note("warn:code", msg!("<住所コード> 「", ac, "」 が 5 桁の数字ではありません")); }
    // 住所コードを地方公共団体コードの表で市区町村名に引き、同じ組の <住所> に、その名前があるか (00000・99999 などの「不明」は見ない)
    let n = |s: &[u16]| -> S { w(&String::from_utf16_lossy(&crate::delivery::spec_tables::nfkc(s))).into_iter().filter(|&c| !crate::base::xml::js_ws(c)).collect() };
    for &el in order {
        let kid_t = |name: &str| kid(d, el, name).map(|k| ttext(d, k));
        let Some(code) = kid_t("住所コード") else { continue };
        if !digits(&code, 5) || code.iter().all(|&c| c == 0x30) || code.iter().all(|&c| c == 0x39) { continue; }
        let Some((pref, city)) = lg_name(&code) else {
            notes.note("warn:lgcode", msg!("<住所コード> が地方公共団体コードの表 (", LG_CODES_AS_OF, "現在) にありません (", code, ")"));
            continue;
        };
        let Some(addr) = kid_t("住所").filter(|a| !a.is_empty()) else { continue };
        let a = n(&addr);
        let ok = if !city.is_empty() {
            let c = w(city);
            contains(&a, &n(&c)) || ward(&c).is_some_and(|(shi, ku)| contains(&a, &n(&ku)) && contains(&a, &n(&shi)))
        } else { contains(&a, &n(&w(pref))) };
        if !ok { notes.note("warn:lgcode", msg!("<住所コード> の市区町村と <住所> が合いません (", code, " = ", pref, city, "・<住所> ", addr[..addr.len().min(40)].to_vec(), ")")); }
    }
    let oc = v("発注者コード");
    if !oc.is_empty() && !digits(&oc, 8) { notes.note("warn:code", msg!("<発注者コード> 「", oc, "」 が 8 桁の数字ではありません")); }
    let fy = v("発注年度");
    let sd = { let s = v("工期開始日"); if s.is_empty() { v("履行期間-着手") } else { s } };
    if !fy.is_empty() && valid_date(&sd) {
        let yy = js_number(&sd[0..4]);
        let mm = js_number(&sd[5..7]);
        let want = if mm >= 4.0 { yy } else { yy - 1.0 };
        match fiscal_year(&fy) {
            None => notes.note("warn:year", msg!("<発注年度> 「", fy, "」 が西暦 4 桁の年ではありません")),
            Some(y) => if y as f64 != want { notes.note("warn:year", msg!("<発注年度> ", fy, " が、工期の始まり (", sd, ") の年度 (", num(want), " 年度) と違います")); },
        }
    }
    // 境界座標: 西側境界座標経度 などを子に持つ要素ごとに
    for &el in order {
        let kid_t = |name: &str| kid(d, el, name).map_or_default(|k| ttext(d, k));
        let (we, ea, so, no) = (kid_t("西側境界座標経度"), kid_t("東側境界座標経度"), kid_t("南側境界座標緯度"), kid_t("北側境界座標緯度"));
        if we.is_empty() && ea.is_empty() && so.is_empty() && no.is_empty() { continue; }
        let mut deg: [Option<f64>; 4] = [None; 4];
        for (i, (name, val, lat)) in [("西側境界座標経度", &we, false), ("東側境界座標経度", &ea, false), ("南側境界座標緯度", &so, true), ("北側境界座標緯度", &no, true)].into_iter().enumerate() {
            if val.is_empty() || val.iter().all(|&c| c == 0x39) { continue; }
            if !digits(val, 7) { notes.note("warn:coord", msg!("<", name, "> 「", val.clone(), "」 が 7 桁の数字 (度 3 桁・分 2 桁・秒 2 桁) ではありません")); continue; }
            let (dd, mi, se) = (js_number(&val[0..3]), js_number(&val[3..5]), js_number(&val[5..7]));
            if mi >= 60.0 || se >= 60.0 { notes.note("error:coord", msg!("<", name, "> 「", val.clone(), "」 の分か秒が 60 以上です")); continue; }
            let x = dd + mi / 60.0 + se / 3600.0;
            deg[i] = Some(x);
            let [lo, hi] = if lat { JP_LAT } else { JP_LON };
            if x < lo || x > hi {
                notes.note("warn:coord", msg!("<", name, "> 「", val.clone(), "」 (", num(dd), " 度) が日本のおおよその範囲 (", if lat { "北緯" } else { "東経" }, " ", num(lo), "〜", num(hi), " 度) の外です"));
            }
        }
        if let (Some(a), Some(b)) = (deg[0], deg[1]) && a > b { notes.note("error:coord", msg!("西側境界座標経度 (", we.clone(), ") が東側境界座標経度 (", ea.clone(), ") より東になっています")); }
        if let (Some(a), Some(b)) = (deg[2], deg[3]) && a > b { notes.note("error:coord", msg!("南側境界座標緯度 (", so.clone(), ") が北側境界座標緯度 (", no.clone(), ") より北になっています")); }
    }
}
/// /^(.+?市)(.+区)$/ (いちばん短い「…市」と、残りの「…区」)
fn ward(c: &[u16]) -> Option<(S, S)> {
    if c.iter().any(|&x| line_end(x)) || c.last() != Some(&0x533A) { return None; }
    (1..c.len()).find(|&i| c[i] == 0x5E02 && c.len() - (i + 1) >= 2).map(|i| (c[..i + 1].to_vec(), c[i + 1..].to_vec()))
}

/// 表を引く小道具 (JS の薄い入口。op: 1 parseDtd・2 validDate・3 fiscalYear・4 machineDependentChar・5 lgName・6 cadName・7 cadNameIssues・
/// 8 cadKindName (頭の 1 字が "1" なら地質)・9 cadNameLabel (同じ)・10 soilTestName・11 soilStdKey・12 isManagementXml・13 fixFor・14 specCode)。RESULT に JSON
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spec_probe(op: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let t = u16s(p, n);
    let mut o = String::new();
    let geo = || (t.first() == Some(&0x31), &t[1.min(t.len())..]);
    match op {
        1 => {
            o.push('[');
            for (i, (name, e)) in parse_dtd_list(t).iter().enumerate() {
                if i > 0 { o.push(','); }
                o.push('['); json_str(&mut o, name); o.push_str(",[");
                for (j, r) in e.required.iter().enumerate() { if j > 0 { o.push(','); } json_str(&mut o, r); }
                o.push_str("],"); o.push_str(if e.pcdata { "true" } else { "false" }); o.push(']');
            }
            o.push(']');
        }
        2 => o.push_str(if valid_date(t) { "true" } else { "false" }),
        3 => match fiscal_year(t) { Some(y) => o.push_str(&y.to_string()), None => o.push_str("null") },
        4 => json_str(&mut o, &machine_dep(t)),
        5 => match lg_name(t) {
            Some((pr, ci)) => { o.push_str("{\"pref\":"); json_str(&mut o, &w(pr)); o.push_str(",\"city\":"); json_str(&mut o, &w(ci)); o.push('}'); }
            None => o.push_str("null"),
        },
        6 => match cad_name(t) {
            Some(c) => {
                o.push_str(if c.new { "{\"form\":\"new\"" } else { "{\"form\":\"old\"" });
                for (k, v) in [("number", &c.number), ("life", &c.life), ("seq", &c.seq), ("kind", &c.kind), ("rev", &c.rev), ("user", &c.user), ("ext", &c.ext)] {
                    o.push_str(",\""); o.push_str(k); o.push_str("\":"); json_str(&mut o, v);
                }
                o.push('}');
            }
            None => o.push_str("null"),
        },
        7 => { o.push('['); for (i, m) in cad_name_issues(t).iter().enumerate() { if i > 0 { o.push(','); } json_str(&mut o, m); } o.push(']'); }
        8 => { let (g, k) = geo(); json_str(&mut o, &w(cad_kind_name(k, g))); }
        9 => { let (g, f) = geo(); json_str(&mut o, &cad_name_label(f, g)); }
        10 => json_str(&mut o, &w(soil_test_name(t))),
        11 => json_str(&mut o, &soil_std_key(t)),
        12 => o.push_str(if spec_names::is_mgmt(t) { "true" } else { "false" }),   // 【追加 0.11012】
        13 => json_str(&mut o, &w(spec_names::fix_for(t))),
        14 => json_str(&mut o, &spec_names::spec_code(t)),
        _ => return -1,
    }
    set_result(o.into_bytes());
    0
}}
/// 【追加 0.11012】字の並び (unpack の形) を渡して引く。1 根 (files) → [根…]、2 管理ファイルの名前の打ち間違い (files) → [[path, msg]…]、
/// 3 要領の版 [dt, spec] → 版の JSON か null、4 版の食い違い [dt, spec, ver] → 字
#[unsafe(no_mangle)]
pub unsafe extern "C" fn spec_list(op: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let a: Vec<S> = unpack(u16s(p, n)).into_iter().map(|x| x.unwrap_or(&[]).to_vec()).collect();
    let g = |i: usize| a.get(i).map_or(&[][..], |v| &v[..]);
    let mut o = String::new();
    match op {
        1 => { o.push('['); for (i, r) in spec_names::roots(&a).iter().enumerate() { if i > 0 { o.push(','); } json_str(&mut o, r); } o.push(']'); }
        2 => {
            o.push('[');
            for (i, (p, m)) in spec_names::typos(&a).iter().enumerate() { if i > 0 { o.push(','); } o.push('['); json_str(&mut o, p); o.push(','); json_str(&mut o, m); o.push(']'); }
            o.push(']');
        }
        3 => match spec_names::edition(g(0), g(1)) { Some(e) => spec_names::ed_json(&mut o, &e), None => o.push_str("null") },
        4 => json_str(&mut o, &spec_names::mismatch(g(0), g(1), g(2))),
        _ => return -1,
    }
    set_result(o.into_bytes());
    0
}}
