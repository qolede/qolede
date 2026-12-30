// 【追加 0.11071】フォルダを開いたときに管理ファイル (XML) を読む所 (src/app/delivery/folder-scan.ts の buildDirectoryAndMetadata) の 1 回目のなめ。
// 0.11344 までは TypeScript で、XML を全部 DOMParser で DOM にした (tests/unit/ref/folder-scan-ts/ に凍結)。見るもの:
//   根の要素が LandXML か (rootIsLandXml)・後で使わないと文字だけで分かる大きめの XML (xmlSkimUnused)・XML として読めるか・根の要素の名前・
//   管理ファイルに書かれたフォルダ名と日本語名 (ツリーの順と名前)・後の走査でこの XML を使うか (xmlKeptByPlace・xmlLeafNamesFile)。
// XML は xml.rs で読む。DOM は、後の走査で使う XML と、読めなかった XML (理由の字を出す) だけ JS が作る。
// 成果品のファイルの名前の表と、もう XML を読めたフォルダ・フォルダ名の表は、scan_begin〜scan_end の会に持つ
// (JS はフォルダを開くごとに起こした部品 (openKernels) で呼ぶ)。
use crate::base::mime::lower;
use crate::set_result;
use crate::delivery::spec_tables::{ends, eqs, find, has_str, starts, upper, w, S};
use crate::base::xml::{js_ws, json_str, parse, trim, Child, Doc};
use std::collections::{HashMap, HashSet};

struct Sess { names: HashSet<S>, skim_safe: bool, skim_chars: usize, seen: HashSet<S>, folders: Vec<(S, S)>, folder_idx: HashSet<S>, clean: S, docs: Vec<Doc>, specs: Vec<Spec>, leaf_lists: HashMap<usize, Vec<usize>>, order: Order, files: Vec<(S, i32, S)>, by_name: HashMap<S, Vec<u32>>, existing: HashSet<S>, near: HashMap<S, i32>, rec_sizes: HashMap<(u32, usize), usize>, strong: HashSet<S>, dirs: HashMap<S, Vec<(S, u32)>>, ph_seen: HashSet<S> }   // 管理ファイルの読み取り 1 回分の状態 (ファイルの名前の表・読んだ XML・分類の決まり・順序の材料)
struct Spec { key: S, folders: Vec<S>, levels: Vec<Vec<S>> }   // 分類の決まり 1 つ (鍵・フォルダの名前・段ごとの欄の名前)
static mut SESS: Option<HashMap<u32, Sess>> = None;
static mut NEXT: u32 = 1;
#[allow(static_mut_refs)]
fn sessions() -> &'static mut HashMap<u32, Sess> { unsafe { SESS.get_or_insert_with(HashMap::new) } }   // 読み取り中の作業 (Sess) の表を返す
unsafe fn u16s<'a>(p: *const u16, n: usize) -> &'a [u16] { unsafe { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }}   // 呼び手が渡した UTF-16 の並び (0 個なら空)
/// 長さ (u32) を前に付けて並べた UTF-16 の字を切り出す
fn unpack(b: &[u16]) -> Vec<&[u16]> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 2 <= b.len() {
        let n = ((b[i] as usize) << 16) | b[i + 1] as usize;
        i += 2;
        let e = (i + n).min(b.len());
        out.push(&b[i..e]);
        i = e;
    }
    out
}
fn word(c: u16) -> bool { (0x30..=0x39).contains(&c) || (0x41..=0x5A).contains(&c) || (0x61..=0x7A).contains(&c) || c == 0x5F }   // 英数字か _ か (正規表現の \w)
/// 大文字・小文字を ASCII だけ同じと見て s で始まるか (JS の u の無い /i)
fn ci_at(t: &[u16], i: usize, s: &str) -> bool { i + s.len() <= t.len() && t[i..i + s.len()].iter().zip(s.bytes()).all(|(&c, b)| c < 0x80 && (c as u8).eq_ignore_ascii_case(&b)) }

/// 成果品のファイルの名前 (f.name) を渡して会を起こす。skim_chars は XML_META_SKIM_CHARS
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_begin(p: *const u16, n: usize, skim_chars: usize) -> u32 { unsafe {
    let names: HashSet<S> = unpack(u16s(p, n)).into_iter().map(lower).collect();
    let skim_safe = !names.iter().any(|k| k.contains(&0x3C) || k.contains(&0x3E));
    let id = NEXT;
    NEXT = NEXT.wrapping_add(1).max(1);
    sessions().insert(id, Sess { names, skim_safe, skim_chars, seen: HashSet::new(), folders: Vec::new(), folder_idx: HashSet::new(), clean: S::new(), docs: Vec::new(), specs: Vec::new(), leaf_lists: HashMap::new(), order: Order::default(), files: Vec::new(), by_name: HashMap::new(), existing: HashSet::new(), near: HashMap::new(), rec_sizes: HashMap::new(), strong: HashSet::new(), dirs: HashMap::new(), ph_seen: HashSet::new() });
    id
}}
#[unsafe(no_mangle)]
pub extern "C" fn scan_end(id: u32) { sessions().remove(&id); }   // 作業 id を終えて捨てる

/// /^(\s*<\?xml\b[^?]*?)\s*\bencoding\s*=\s*['"][^'"]+['"]/i を消す (XML 宣言の中の encoding だけ)
pub(crate) fn strip_decl_encoding(t: &[u16]) -> S {
    let mut i = 0;
    while i < t.len() && js_ws(t[i]) { i += 1; }
    if !ci_at(t, i, "<?xml") { return t.to_vec(); }
    let g = i + 5;
    if t.get(g).is_some_and(|&c| word(c)) { return t.to_vec(); }
    let mut k = g;
    loop {
        // k から空白を飛ばして \bencoding\s*=\s*['"][^'"]+['"]
        let mut j = k;
        while j < t.len() && js_ws(t[j]) { j += 1; }
        if ci_at(t, j, "encoding") && (j == 0 || !word(t[j - 1])) {
            let mut e = j + 8;
            while e < t.len() && js_ws(t[e]) { e += 1; }
            if t.get(e) == Some(&0x3D) {
                e += 1;
                while e < t.len() && js_ws(t[e]) { e += 1; }
                if matches!(t.get(e), Some(0x22 | 0x27)) {
                    e += 1;
                    let v0 = e;
                    while e < t.len() && t[e] != 0x22 && t[e] != 0x27 { e += 1; }
                    if e > v0 && e < t.len() {
                        let mut out = t[..k].to_vec();
                        out.extend_from_slice(&t[e + 1..]);
                        return out;
                    }
                }
            }
        }
        // [^?]*? を 1 字のばす
        if k >= t.len() || t[k] == 0x3F { return t.to_vec(); }
        k = if j > k { j } else { k + 1 };   // 0.14101 同じ空白の並びを 1 字ごとに読み直さない
    }
}
/// /\bxmlns="[^"]*"/gi を消す
pub(crate) fn strip_xmlns(t: &[u16]) -> S {
    let mut out = S::with_capacity(t.len());
    let mut i = 0;
    while i < t.len() {
        if (t[i] | 0x20) == 0x78 && (i == 0 || !word(t[i - 1])) && ci_at(t, i, "xmlns=\"")
            && let Some(q) = t[i + 7..].iter().position(|&c| c == 0x22) { i += 7 + q + 1; continue; }
        out.push(t[i]);
        i += 1;
    }
    out
}
/// 根の要素が LandXML か (先頭 4,096 字の中の前置き (空白・処理命令・注釈・DOCTYPE) を飛ばして <(接頭辞:)?LandXML)
pub(crate) fn root_is_landxml(text: &[u16]) -> bool {
    let h = &text[..text.len().min(4096)];
    let mut i = if h.first() == Some(&0xFEFF) { 1 } else { 0 };
    loop {
        if i < h.len() && js_ws(h[i]) { while i < h.len() && js_ws(h[i]) { i += 1; } continue; }
        if starts(&h[i..], "<?") && let Some(e) = find(h, &w("?>"), i + 2) { i = e + 2; continue; }
        if starts(&h[i..], "<!--") && let Some(e) = find(h, &w("-->"), i + 4) { i = e + 3; continue; }
        if ci_at(h, i, "<!DOCTYPE") {
            let mut j = i + 9;
            while j < h.len() && h[j] != 0x3E && h[j] != 0x5B { j += 1; }
            let gt = |mut j: usize| { while j < h.len() && js_ws(h[j]) { j += 1; } if h.get(j) == Some(&0x3E) { Some(j + 1) } else { None } };
            let next = if h.get(j) == Some(&0x5B) {
                let mut r = None;
                let mut from = j + 1;
                while let Some(b) = h[from..].iter().position(|&c| c == 0x5D).map(|x| x + from) {
                    if let Some(e) = gt(b + 1) { r = Some(e); break; }
                    from = b + 1;
                }
                r
            } else { gt(j) };
            if let Some(e) = next { i = e; continue; }
        }
        break;
    }
    let r = &h[i..];
    if r.first() != Some(&0x3C) { return false; }
    let wc = |c: u16| word(c) || c == 0x2E || c == 0x2D;
    let land = |k: usize| starts(&r[k..], "LandXML") && r.get(k + 7).is_some_and(|&c| js_ws(c) || c == 0x3E || c == 0x2F);
    let mut k = 1;
    while k < r.len() && wc(r[k]) { k += 1; }
    (k > 1 && r.get(k) == Some(&0x3A) && land(k + 1)) || land(1)
}
/// 後で使わないと文字だけで分かる XML なら根の要素の名前 (localName)。言えなければ None (DOM にする)
fn skim_unused(t: &[u16], names: &HashSet<S>) -> Option<S> {
    if contains(t, "<!") || contains(t, "フォルダ名") || contains(t, "ディレクトリ名") || contains(t, "ファイル名") || (0..t.len()).any(|i| ci_at(t, i, "dir_name")) { return None; }
    let mut s = if t.first() == Some(&0xFEFF) { 1 } else { 0 };
    while s < t.len() && js_ws(t[s]) { s += 1; }
    if starts(&t[s..], "<?") { let e = find(t, &w("?>"), s + 2)?; s = e + 2; while s < t.len() && js_ws(t[s]) { s += 1; } }
    if find(t, &w("<?"), s).is_some() || t.get(s) != Some(&0x3C) { return None; }
    // /^<([^\s/>]+)/ を先頭 512 字で
    let lim = (s + 512).min(t.len());
    let mut e = s + 1;
    while e < lim && !js_ws(t[e]) && t[e] != 0x2F && t[e] != 0x3E { e += 1; }
    if e == s + 1 { return None; }
    let name = &t[s + 1..e];
    let close = w("</");
    let mut p = find(t, &close, s);
    while let Some(pp) = p {
        let mut q = pp;
        while q > s { let c = t[q - 1]; if matches!(c, 0x3E | 0x3C | 0x2F | 0x5C) { break; } q -= 1; }
        if q != pp {
            let raw = &t[q..pp];
            if raw.contains(&0x26) { return None; }
            let c = if q > 0 { t[q - 1] } else { 0 };
            let v: S = if c == 0x2F || c == 0x5C { let mut b = raw.len(); while b > 0 && js_ws(raw[b - 1]) { b -= 1; } raw[..b].to_vec() } else { trim(raw).to_vec() };
            let v: S = v.into_iter().map(|c| if c == 0xA0 { 0x20 } else { c }).collect();
            if !v.is_empty() && names.contains(&lower(&v)) { return None; }
        }
        p = find(t, &close, pp + 2);
    }
    Some(match name.iter().position(|&c| c == 0x3A) { Some(k) => name[k + 1..].to_vec(), None => name.to_vec() })
}
fn contains(t: &[u16], s: &str) -> bool { has_str(t, s) }   // t の中に文字列 s があるか
fn segs(path: &[u16]) -> Vec<&[u16]> { path.split(|&c| c == 0x2F).filter(|s| !s.is_empty()).collect() }   // パスを / で区切った空でない部分の並び
fn join(v: &[&[u16]]) -> S { let mut o = S::new(); for (i, s) in v.iter().enumerate() { if i > 0 { o.push(0x2F); } o.extend_from_slice(s); } o }   // 部分の並びを / でつなぐ
fn is_index(name: &[u16]) -> bool { ci_at(name, 0, "INDEX_") }   // INDEX_ で始まる名前か (大小の字を問わない)
/// xmlPlaceKept: INDEX_、まだ XML を読めていないフォルダ、成果品のいちばん上の段、フォルダと同じ名前の XML
fn place_kept(path: &[u16], name: &[u16], seen: &HashSet<S>) -> bool {
    if is_index(name) { return true; }
    let p = segs(path);
    let folder: &[u16] = if p.len() > 1 { p[p.len() - 2] } else { &[0x72, 0x6F, 0x6F, 0x74] };
    let mut f = upper(folder); f.extend(w(".XML"));
    !seen.contains(&join(&p[..p.len().saturating_sub(1)])) || p.len() == 2 || upper(name) == f
}
/// namesDeliveredFile: /ファイル名$/ で /日本語名|参考/ でない項目の、/\.[A-Za-z0-9]{1,5}$/ の値
pub(crate) fn names_delivered(tag: &[u16], v: &[u16]) -> bool {
    if !ends(tag, "ファイル名") || contains(tag, "日本語名") || contains(tag, "参考") { return false; }
    let n = v.iter().rev().take_while(|&&c| (c as u8 as u16) == c && (c as u8).is_ascii_alphanumeric()).count();
    (1..=5).contains(&n) && v.len() > n && v[v.len() - n - 1] == 0x2E
}
/// scopedFolderKey: 書かれたフォルダ名 (小文字) を、開いたフォルダからの道筋にする
fn scoped_key(xml_path: &[u16], name: &[u16]) -> S {
    let p = segs(xml_path);
    let dir: Vec<S> = if p.len() > 2 { p[1..p.len() - 1].iter().map(|s| lower(s)).collect() } else { Vec::new() };
    // name.replace(/^\.?\/+/, '').replace(/\/+$/, '')
    let mut a = 0;
    if name.first() == Some(&0x2E) && name.get(1) == Some(&0x2F) { a = 1; }
    let mut n: &[u16] = name;
    if a == 1 || name.first() == Some(&0x2F) { let mut b = a; while b < name.len() && name[b] == 0x2F { b += 1; } n = &name[b..]; }
    let mut e = n.len();
    while e > 0 && n[e - 1] == 0x2F { e -= 1; }
    let n = &n[..e];
    if dir.is_empty() { return n.to_vec(); }
    let own = dir.last().unwrap();
    let under = n == &own[..] || (n.len() > own.len() && n.starts_with(own) && n[own.len()] == 0x2F);
    let base = if under { &dir[..dir.len() - 1] } else { &dir[..] };
    let mut o = S::new();
    for d in base { o.extend_from_slice(d); o.push(0x2F); }
    o.extend_from_slice(n);
    o
}
fn strip_suffix<'a>(t: &'a [u16], s: &str) -> &'a [u16] { if ends(t, s) { &t[..t.len() - w(s).len()] } else { t } }   // t の末尾が s なら除く
fn leaf_val(d: &Doc, e: usize) -> S { trim(&d.text(e)).to_vec() }   // 葉の要素 e の文字 (前後の空白を除く)

/// 管理ファイル 1 つ。buf = [path (customPath か name), name, text]。RESULT に JSON:
///   {"land":1} (LandXML) / {"skim":"根の名前"} (DOM にしない) / {"broken":1} / {"root":"根の名前","used":後で使うか}
/// broken と used のときは、DOMParser に渡す字 (宣言の encoding と既定の名前空間を外したもの) を scan_clean で取れる
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_xml(id: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let a = unpack(u16s(p, n));
    let (Some(&path), Some(&name), Some(&text)) = (a.first(), a.get(1), a.get(2)) else { return -1 };
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    if root_is_landxml(text) { set_result(b"{\"land\":1}".to_vec()); return 0; }
    if sess.skim_safe && text.len() >= sess.skim_chars && !place_kept(path, name, &sess.seen)
        && let Some(r) = skim_unused(text, &sess.names) { let mut o = String::from("{\"skim\":"); json_str(&mut o, &r); o.push('}'); set_result(o.into_bytes()); return 0; }
    let clean = strip_xmlns(&strip_decl_encoding(text));
    let d = parse(&clean);
    let Some(root) = d.root.filter(|_| !d.broken) else { sess.clean = clean; set_result(b"{\"broken\":1}".to_vec()); return 0 };
    // xmlKeptByPlace
    let mut used = place_kept(path, name, &sess.seen);
    if !is_index(name) { let s = segs(path); sess.seen.insert(join(&s[..s.len().saturating_sub(1)])); }
    // 葉 (子の要素が無い要素) を文書の順に
    let mut order = Vec::new();
    let mut st = vec![root];
    while let Some(e) = st.pop() {
        order.push(e);
        for c in d.els[e].kids.iter().rev() { if let Child::E(k) = c { st.push(*k); } }
    }
    for &e in &order {
        if d.first_el(e).is_some() { continue; }
        let tag = &d.els[e].qname;
        let v = leaf_val(&d, e);
        let dot = v.contains(&0x2E);
        if !used && dot {
            let last = v.split(|&c| c == 0x2F || c == 0x5C).next_back().unwrap_or(&[]);
            if sess.names.contains(&lower(last)) || names_delivered(tag, &v) { used = true; }
        }
        if v.is_empty() || dot { continue; }
        let ut = upper(tag);
        if !(contains(&ut, "フォルダ名") || contains(&ut, "ディレクトリ名") || eqs(&ut, "DIR_NAME")) { continue; }
        let key = scoped_key(path, &lower(&v).into_iter().map(|c| if c == 0x5C { 0x2F } else { c }).collect::<S>());
        // folderOrderMap は JS の物なので、Object.prototype の名前 (小文字で constructor・__proto__) は「もうある」として飛ばしていた
        if sess.folder_idx.contains(&key) || eqs(&key, "constructor") || eqs(&key, "__proto__") { continue; }
        // 日本語名: 同じ親の要素の子のうち、名前に「日本語名」か「JPN」がある兄弟。項目の名前の頭 (写真フォルダ名 → 写真) が合うものを先に
        let prefix = strip_suffix(strip_suffix(strip_suffix(strip_suffix(tag, "ファイルフォルダ名"), "フォルダ名"), "ディレクトリ名"), "フォルダ");
        let mut jp = S::new();
        if let Some(par) = d.els[e].parent {
            let sibs: Vec<usize> = d.els[par].kids.iter().filter_map(|c| if let Child::E(k) = c { Some(*k) } else { None })
                .filter(|&k| k != e && { let u = upper(&d.els[k].qname); contains(&u, "日本語名") || contains(&u, "JPN") }).collect();
            let picked = if !prefix.is_empty() { sibs.iter().copied().find(|&k| d.els[k].qname.starts_with(prefix)) } else { None }
                .or(if sibs.len() == 1 { Some(sibs[0]) } else { None });
            if let Some(k) = picked { jp = leaf_val(&d, k); }
        }
        if jp.is_empty() {
            jp = strip_suffix(strip_suffix(strip_suffix(tag, "ファイルフォルダ名"), "フォルダ名"), "ディレクトリ名").to_vec();
            if eqs(&upper(&jp), "DIR_NAME") { jp.clear(); }
        }
        sess.folder_idx.insert(key.clone());
        sess.folders.push((key, jp));
    }
    let root_local = d.els[root].local.clone();
    let mut extra = String::new();
    if used {
        // 後の走査が使う XML: 種類 (detectXmlProfile) と、フォルダの項目 (scan_items) を引くための番号
        let sys = crate::base::xml::doctype_system(&clean);
        extra = format!(",\"profile\":{},\"idx\":{}", profile_of(&d, root, sys.as_deref()), sess.docs.len());
        sess.clean = clean;
        sess.docs.push(d);
    }
    let mut o = String::from("{\"root\":");
    json_str(&mut o, &root_local);
    o.push_str(if used { ",\"used\":true" } else { ",\"used\":false" });
    o.push_str(&extra);
    o.push('}');
    set_result(o.into_bytes());
    0
}}
/// 直前の scan_xml の、DOMParser に渡す字 (UTF-16LE)
#[unsafe(no_mangle)]
pub extern "C" fn scan_clean(id: u32) -> i32 {
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let t = std::mem::take(&mut sess.clean);
    set_result(t.iter().flat_map(|c| c.to_le_bytes()).collect());
    0
}
/// 管理ファイルに書かれたフォルダ (道筋の小文字, 日本語名) を書かれた順に。RESULT に [[道筋, 日本語名]…]
#[unsafe(no_mangle)]
pub extern "C" fn scan_folders(id: u32) -> i32 {
    let Some(sess) = sessions().get(&id) else { return -1 };
    let mut o = String::from("[");
    for (i, (k, j)) in sess.folders.iter().enumerate() { if i > 0 { o.push(','); } o.push('['); json_str(&mut o, k); o.push(','); json_str(&mut o, j); o.push(']'); }
    o.push(']');
    set_result(o.into_bytes());
    0
}

/// detectXmlProfile (src/app/shell/tree-sort.ts の XML_PROFILES の並び: photo・meet・drawings・othrs・plan・register) の番号。無ければ -1
fn profile_of(d: &Doc, root: usize, sys: Option<&[u16]>) -> i32 {
    let name = lower(&d.els[root].qname);
    let file: S = match sys { Some(v) if !v.is_empty() => v.rsplit(|&c| c == 0x2F || c == 0x5C).next().unwrap_or(&[]).to_vec(), _ => S::new() };
    let roots = ["photodata", "meetdata", "drawingdata", "othrsdata", "plandata", "registerdata"];
    let dtd = |i: usize, f: &[u16]| -> bool {
        let heads = ["PHOTO", "MEET", "DRAW", "OTHRS", "PLAN"];
        if i < 5 { return ci_at(f, 0, heads[i]); }
        // /^REGIST\d*\.DTD$/i
        if !ci_at(f, 0, "REGIST") { return false; }
        let mut k = 6;
        while k < f.len() && (0x30..=0x39).contains(&f[k]) { k += 1; }
        f.len() == k + 4 && ci_at(f, k, ".DTD")
    };
    let p = roots.iter().position(|r| eqs(&name, r)).or(if !file.is_empty() && dtd(5, &file) { Some(5) } else { None });
    match p { None => -1, Some(i) => if !file.is_empty() && !dtd(i, &file) { -1 } else { i as i32 } }
}
fn up_has(t: &[u16], s: &str) -> bool { contains(&upper(t), s) }   // 大文字にそろえた t の中に s があるか
/// フォルダの管理ファイルの項目 (extractFolderItems)。idx は scan_xml の idx。deep のときは深さで切らず、まとまりの名前を group に入れる。
/// RESULT に [[項目名, 値(, まとまり)]…]
#[unsafe(no_mangle)]
pub extern "C" fn scan_items(id: u32, idx: u32, deep: u32) -> i32 {
    let Some(sess) = sessions().get(&id) else { return -1 };
    let Some(d) = sess.docs.get(idx as usize) else { return -1 };
    let Some(root) = d.root else { return -1 };
    let mut leaves: Vec<usize> = Vec::new();
    if deep == 0 {
        // folderShallowLeaves: ルートの子ごとに、深さ 2 までの葉。ファイルの記録の名前があれば、そのまとまりの葉を全部除く
        for top in d.els[root].kids.iter().filter_map(|c| if let Child::E(k) = c { Some(*k) } else { None }) {
            let mut block = Vec::new();
            let mut record = false;
            let mut st = vec![(top, 0usize)];
            // 文書の順にたどる (積んだ順を逆に)
            while let Some((e, depth)) = st.pop() {
                if d.first_el(e).is_none() {
                    block.push(e);
                    if !record && ends(&d.els[e].qname, "ファイル名") && names_delivered(&d.els[e].qname, trim(&d.text(e))) { record = true; }
                    continue;
                }
                let n = upper(&d.els[e].qname);
                if contains(&n, "REC") || eqs(&n, "FILE") || depth >= 2 { continue; }
                for c in d.els[e].kids.iter().rev() { if let Child::E(k) = c { st.push((*k, depth + 1)); } }
            }
            if !record { leaves.extend(block); }
        }
    } else {
        let mut st: Vec<usize> = d.els[root].kids.iter().rev().filter_map(|c| if let Child::E(k) = c { Some(*k) } else { None }).collect();
        while let Some(e) = st.pop() {
            for c in d.els[e].kids.iter().rev() { if let Child::E(k) = c { st.push(*k); } }
            if d.first_el(e).is_some() { continue; }
            let mut p = d.els[e].parent;
            let mut ok = true;
            while let Some(q) = p { if q == root { break; } if up_has(&d.els[q].qname, "REC") || eqs(&upper(&d.els[q].qname), "FILE") { ok = false; break; } p = d.els[q].parent; }
            if ok { leaves.push(e); }
        }
    }
    let mut names: HashMap<usize, S> = HashMap::new();
    let mut o = String::from("[");
    let mut first = true;
    for e in leaves {
        let v = trim(&d.text(e)).to_vec();
        if v.is_empty() { continue; }
        if !first { o.push(','); }
        first = false;
        o.push('['); json_str(&mut o, &d.els[e].qname); o.push(','); json_str(&mut o, &v);
        if deep != 0 {
            let mut chain: Vec<S> = Vec::new();
            let mut p = d.els[e].parent;
            while let Some(q) = p {
                let Some(par) = d.els[q].parent else { break };
                if par == root { break; }
                if !names.contains_key(&q) {
                    let same: Vec<usize> = d.els[par].kids.iter().filter_map(|c| if let Child::E(k) = c { Some(*k) } else { None }).filter(|&k| d.els[k].qname == d.els[q].qname).collect();
                    for (i, &k) in same.iter().enumerate() {
                        let mut n = d.els[k].qname.clone();
                        if same.len() > 1 { n.extend(w(&format!(" ({})", i + 1))); }
                        names.insert(k, n);
                    }
                }
                chain.insert(0, names[&q].clone());
                p = Some(par);
            }
            if !chain.is_empty() {
                let mut g = S::new();
                for (i, c) in chain.iter().enumerate() { if i > 0 { g.extend(w(" › ")); } g.extend_from_slice(c); }
                o.push(','); json_str(&mut o, &g);
            }
        }
        o.push(']');
    }
    o.push(']');
    set_result(o.into_bytes());
    0
}

// ---- 【追加 0.11091】記録 (findRecordNode) と、その項目・分類・手掛かり -------------------------------------------------
// 節 (Node): Some(要素) か None (文書の節。DOM の Document)。parentNode が null になるのは文書の節だけ
type Node = Option<usize>;
fn par(d: &Doc, n: Node) -> Option<Node> { n.map(|e| d.els[e].parent) }   // ノード n の親 (根は None)
fn kid_els(d: &Doc, n: Node) -> Vec<usize> {   // ノード n の子の要素の並び
    match n { Some(e) => d.els[e].kids.iter().filter_map(|c| if let Child::E(k) = c { Some(*k) } else { None }).collect(), None => d.root.into_iter().collect() }
}
/// 節の子孫の要素 (自分は含まない。文書の順)
fn descendants(d: &Doc, n: Node) -> Vec<usize> {
    let mut out = Vec::new();
    let mut st: Vec<usize> = kid_els(d, n).into_iter().rev().collect();
    while let Some(e) = st.pop() { out.push(e); for c in d.els[e].kids.iter().rev() { if let Child::E(k) = c { st.push(*k); } } }
    out
}
fn leaves_of(d: &Doc, n: Node) -> Vec<usize> { descendants(d, n).into_iter().filter(|&e| d.first_el(e).is_none()).collect() }   // ノード n の子孫のうち子要素を持たない葉の並び
const TARGET_NAMES: [&str; 53] = ["ALIGNMENT_GEOMETRY", "BIMCIM", "BORING", "BRG", "B_CHECK", "B_DEVICE", "B_EXAM", "B_INST", "B_MANUAL", "B_SPC", "CHIKEI", "DATA", "DOC", "DOCUMENT",
    "DRA", "DRAWING", "FACILITY", "GEOLOGICAL", "ICON", "IMAGE", "INSPECT", "KASEN", "KITEN", "K_BOOK", "LANDSCAPING", "LOG", "MAINT", "MATERIAL",
    "MEET", "MODEL", "NNICT", "ORG", "OTHRS", "OTHRSOYO", "PHOTO", "PIC", "PLAN", "PROCESS", "REPORT", "REQUIREMENT", "REGISTER", "ROSEN", "SALVAGE",
    "SCHEDULE", "SGTN", "SIT", "STRUCTURAL_MODEL", "SUIJUN", "SURVEY", "TEST", "TS", "YOUCHI", "WORK"];
/// findRecordNode (file-kinds.ts)。folder_up はフォルダ名の大文字
fn find_record(d: &Doc, leaf: usize, folder_up: &[u16], root: usize) -> Node {
    let mut p = par(d, Some(leaf));
    let mut file_node: Option<usize> = None;
    for _ in 0..6 {
        let Some(Some(e)) = p else { break };
        let n = upper(&d.els[e].qname);
        if contains(&n, "REC") { return Some(e); }
        if contains(&n, "FILE") || contains(&n, "ファイル") { file_node = Some(e); }
        if TARGET_NAMES.iter().any(|t| eqs(&n, t)) || n == folder_up {
            if let Some(f) = file_node { return d.els[f].parent; }
            return Some(e);
        }
        p = par(d, Some(e));
    }
    if let Some(f) = file_node { if d.els[f].parent == Some(root) { return Some(f); } return d.els[f].parent; }
    d.els[leaf].parent
}
fn node_id(n: Node) -> usize { match n { Some(e) => e + 1, None => 0 } }   // ノード (None は根) を 0 以上の番号にする
fn id_node(i: usize) -> Node { if i == 0 { None } else { Some(i - 1) } }   // 番号をノードに戻す (0 は根)
fn ext_tail(v: &[u16]) -> bool {   // 末尾が「.英数字 1〜5 字」の拡張子の形か
    let n = v.iter().rev().take_while(|&&c| (c as u8 as u16) == c && (c as u8).is_ascii_alphanumeric()).count();
    (1..=5).contains(&n) && v.len() > n && v[v.len() - n - 1] == 0x2E
}
/// 属性の値: leaf.textContent.trim()
fn val_of(d: &Doc, e: usize) -> S { trim(&d.text(e)).to_vec() }
/// extractRecordItems
fn record_items(d: &Doc, rec: Node, actual: &[u16], o: &mut String) {
    o.push('[');
    let mut first = true;
    let act_l = lower(actual);
    for e in leaves_of(d, rec) {
        let v = val_of(d, e);
        if v.is_empty() { continue; }
        let un = upper(&d.els[e].qname);
        let pn = match d.els[e].parent { Some(p) => upper(&d.els[p].qname), None => w("#DOCUMENT") };
        let mut is_ref = false;
        if ext_tail(&v) && lower(&v) != act_l && !(contains(&un, "日本語名") || contains(&un, "タイトル") || contains(&un, "JPN") || contains(&un, "TITLE"))
            && (contains(&un, "REF") || contains(&un, "参考") || contains(&pn, "REF") || contains(&pn, "参考")) { is_ref = true; }
        if !first { o.push(','); }
        first = false;
        o.push('['); json_str(o, &d.els[e].qname); o.push(','); json_str(o, &v); o.push_str(if is_ref { ",1]" } else { ",0]" });
    }
    o.push(']');
}
fn pick_level(d: &Doc, leaves: &[usize], names: &[S], tags: &[S]) -> S {   // ラベルの候補 tags に合う葉の値を返す。名前が完全に一致するものを先に、無ければ名前が含む形で一番短い名前のものを選ぶ
    for t in tags {
        let up = upper(t);
        for (i, &e) in leaves.iter().enumerate() { if names[i] == up { let v = val_of(d, e); if !v.is_empty() { return v; } } }
    }
    let mut best: Option<(S, usize)> = None;
    for t in tags {
        let up = upper(t);
        for (i, &e) in leaves.iter().enumerate() {
            let nn = &names[i];
            if *nn != up && find(nn, &up, 0).is_some() {
                let v = val_of(d, e);
                if !v.is_empty() && best.as_ref().is_none_or(|b| nn.len() < b.1) { best = Some((v, nn.len())); }
            }
        }
    }
    best.map_or_default(|b| b.0)
}
/// extractGroupPath: {"key":…,"values":[…]} か null
fn group_path(d: &Doc, rec: Node, folder_lower: &[u16], specs: &[Spec], o: &mut String) {
    let leaves = leaves_of(d, rec);
    let names: Vec<S> = leaves.iter().map(|&e| upper(&d.els[e].qname)).collect();
    let hit = specs.iter().position(|s| s.folders.iter().any(|f| f == folder_lower));
    let run = |sp: &Spec| -> Option<Vec<S>> {
        let vals: Vec<S> = sp.levels.iter().map(|tags| pick_level(d, &leaves, &names, tags)).collect();
        if vals.iter().any(|v| !v.is_empty()) { Some(vals) } else { None }
    };
    let mut found: Option<(usize, Vec<S>)> = None;
    if let Some(h) = hit && let Some(v) = run(&specs[h]) { found = Some((h, v)); }
    if found.is_none() {
        for (k, sp) in specs.iter().enumerate() { if Some(k) == hit { continue; } if let Some(v) = run(sp) { found = Some((k, v)); break; } }
    }
    match found {
        None => o.push_str("null"),
        Some((k, vals)) => {
            o.push_str("{\"key\":"); json_str(o, &specs[k].key); o.push_str(",\"values\":[");
            for (i, v) in vals.iter().enumerate() { if i > 0 { o.push(','); } json_str(o, v); }
            o.push_str("]}");
        }
    }
}
/// 分類の定義 (file-kinds.ts の GROUP_SPECS から JS が渡す)。buf = 定義ごとに 1 つの字 = 「キー \u2 フォルダ(\u1 区切り) \u2 階層ごとのタグ(\u1 区切り、階層は \u3 区切り)」
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_specs(id: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    sess.specs = unpack(u16s(p, n)).into_iter().map(|t| {
        let f: Vec<&[u16]> = t.split(|&c| c == 2).collect();
        let sp = |x: &[u16], c: u16| -> Vec<S> { x.split(|&k| k == c).map(|y| y.to_vec()).collect() };
        Spec { key: f.first().map_or_default(|x| x.to_vec()), folders: f.get(1).map_or_default(|x| sp(x, 1)), levels: f.get(2).map_or_default(|x| x.split(|&k| k == 3).map(|lv| sp(lv, 1)).collect()) }
    }).collect();
    0
}}
/// 「.」を含む葉 (後の走査が見るもの) を文書の順に。RESULT に [[葉の番号, 要素名, 値(trim)]…]。番号は全部の葉の中での位置
#[unsafe(no_mangle)]
pub extern "C" fn scan_leaves(id: u32, idx: u32) -> i32 {
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let Some(d) = sess.docs.get(idx as usize) else { return -1 };
    let all = sess.leaf_lists.entry(idx as usize).or_insert_with(|| leaves_of(d, None));
    let mut o = String::from("[");
    let mut first = true;
    for (k, &e) in all.iter().enumerate() {
        let v = val_of(d, e);
        if !v.contains(&0x2E) { continue; }
        if !first { o.push(','); }
        first = false;
        o.push_str(&format!("[{k},")); json_str(&mut o, &d.els[e].qname); o.push(','); json_str(&mut o, &v); o.push(']');
    }
    o.push(']');
    set_result(o.into_bytes());
    0
}
/// 葉の記録。buf = [フォルダ名 (小文字), そのファイルの名前 (actualFileName)]。RESULT に {"rec":節の番号 (0 = 文書),"n":子孫の要素の数,"items":[[名前,値,参考図か]…],"group":…}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_record(id: u32, idx: u32, leaf: u32, p: *const u16, n: usize, max: u32) -> i32 { unsafe {
    let a = unpack(u16s(p, n));
    let (Some(&folder), Some(&actual)) = (a.first(), a.get(1)) else { return -1 };
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let Some(d) = sess.docs.get(idx as usize) else { return -1 };
    let Some(root) = d.root else { return -1 };
    let all = sess.leaf_lists.entry(idx as usize).or_insert_with(|| leaves_of(d, None));
    let Some(&le) = all.get(leaf as usize) else { return -1 };
    let rec = find_record(d, le, &upper(folder), root);
    // 【追加 0.12054】数は記録の節ごとに 1 度だけ数える。max を超える記録は呼び手が使わないので、項目と分類を作らない
    let count = *sess.rec_sizes.entry((idx, node_id(rec))).or_insert_with(|| descendants(d, rec).len());
    let mut o = format!("{{\"rec\":{},\"n\":{},\"items\":", node_id(rec), count);
    if count > max as usize {
        o.push_str("[],\"group\":null}");
    } else {
        record_items(d, rec, actual, &mut o);
        o.push_str(",\"group\":");
        group_path(d, rec, folder, &sess.specs, &mut o);
        o.push('}');
    }
    set_result(o.into_bytes());
    0
}}
/// 記録 n の手掛かり (記録の中の、フォルダの名前を書いた葉。無ければ記録の祖先の直下の葉から)。値は "/名前/" の小文字
fn hints_of(d: &Doc, n: Node) -> Vec<S> {
    let mut hints: Vec<S> = Vec::new();
    let hint = |e: usize, hints: &mut Vec<S>| {
        let v = val_of(d, e);
        if v.is_empty() || v.contains(&0x2E) || v.contains(&0x2F) || v.contains(&0x5C) { return; }
        let q = &d.els[e].qname;
        let hit = (0..q.len()).any(|i| ci_at(q, i, "folder") || ci_at(q, i, "dir")) || contains(q, "フォルダ");
        if hit { let mut h = w("/"); h.extend(lower(&v)); h.push(0x2F); hints.push(h); }
    };
    for e in leaves_of(d, n) { hint(e, &mut hints); }
    if hints.is_empty() {
        let mut p = par(d, n);
        while let Some(Some(e)) = p {
            for c in kid_els(d, Some(e)) { if d.first_el(c).is_none() { hint(c, &mut hints); } }
            if !hints.is_empty() { break; }
            p = par(d, Some(e));
        }
    }
    hints
}
/// 記録の付く先を選ぶとき (scan_pick) の手掛かり。rec は scan_record の rec。RESULT に ["/名前/"…]
#[unsafe(no_mangle)]
pub extern "C" fn scan_hints(id: u32, idx: u32, rec: u32) -> i32 {
    let Some(sess) = sessions().get(&id) else { return -1 };
    let Some(d) = sess.docs.get(idx as usize) else { return -1 };
    let hints = hints_of(d, id_node(rec as usize));
    let mut o = String::from("[");
    for (i, h) in hints.iter().enumerate() { if i > 0 { o.push(','); } json_str(&mut o, h); }
    o.push(']');
    set_result(o.into_bytes());
    0
}

/// 【追加 0.11341】成果品の全ファイルの表。4 つ組の並び: パス (customPath || name の小文字)・名前の小文字・成果品の番号 (10 進)・元の大文字・小文字のパス (【変更 0.11351】)。順は filesArray と同じ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_files(id: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let a = unpack(u16s(p, n));
    sess.files.clear();
    sess.by_name.clear();
    sess.existing.clear();
    for (k, t) in a.chunks(4).enumerate() {
        if t.len() < 4 { return -1; }
        let dv: i32 = String::from_utf16_lossy(t[2]).parse().unwrap_or(-1);
        sess.files.push((t[0].to_vec(), dv, t[3].to_vec()));
        sess.existing.insert(t[0].to_vec());
        sess.by_name.entry(t[1].to_vec()).or_default().push(k as u32);
    }
    0
}}
/// 【追加 0.11351】ファイルに付く記録を、近い XML のものにする (folder-scan.ts の strongNear・strongMeta と、管理ファイルごとの「書かれたファイルが見つかったフォルダ」の数え)。
/// 引数 (並び): 管理ファイルの鍵 (小文字のパス)・XML のある所の小文字。file は scan_pick の返したファイルの番号、strong はファイル名を書いた項目か (1/0)。
/// 返り 1 = この記録は付けない (近い XML の記録が先に付いている)、0 = 付ける
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_claim(id: u32, file: u32, strong: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let a = unpack(u16s(p, n));
    if a.len() < 2 { return -1; }
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let Some((lp, _, orig)) = sess.files.get(file as usize).cloned() else { return -1 };
    if strong == 0 { return sess.strong.contains(&lp) as i32; }
    // 無いファイルの置き場を、同じ管理ファイルのほかのファイルの置き場から決める (元の大文字・小文字のフォルダごとの数。入れた順)
    let dir: S = match orig.iter().rposition(|&c| c == 0x2F) { Some(i) => orig[..=i].to_vec(), None => S::new() };
    let m = sess.dirs.entry(a[0].to_vec()).or_default();
    match m.iter_mut().find(|e| e.0 == dir) { Some(e) => e.1 += 1, None => m.push((dir, 1)) }
    let near: i32 = if lp.starts_with(a[1]) { a[1].len() as i32 } else { -1 };
    if let Some(&had) = sess.near.get(&lp) && near < had { return 1; }
    sess.near.insert(lp.clone(), near);
    sess.strong.insert(lp);
    0
}}
/// 【追加 0.11351】無いファイルの行の置き場 (folder-scan.ts の phantoms)。引数 (並び): 管理ファイルの鍵・管理ファイルのフォルダ (元の大文字・小文字、末尾 /)・記録の値 (\ は / に直した形)。
/// 記録の値にフォルダがあれば管理ファイルのフォルダからの道筋、無ければ同じ管理ファイルのファイルがいちばん多く入っているフォルダ (同数なら先に見つかった方)、それも無ければ管理ファイルのフォルダ。
/// 実在のファイルと同じ場所・同じ場所の 2 つ目は作らない。RESULT に {"name":…,"path":…}、作らないときは null
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_phantom(id: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let a = unpack(u16s(p, n));
    if a.len() < 3 { return -1; }
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let (xml_key, xml_dir, rel) = (a[0], a[1], a[2]);
    let mut parts: Vec<S> = rel.split(|&c| c == 0x2F).map(|x| trim(x).to_vec()).filter(|x| !x.is_empty() && x != &w(".") && x != &w("..")).collect();
    let name = parts.pop().unwrap_or_else(|| rel.to_vec());
    let mut dir = xml_dir.to_vec();
    if !parts.is_empty() {
        for (i, x) in parts.iter().enumerate() { if i > 0 { dir.push(0x2F); } dir.extend_from_slice(x); }
        dir.push(0x2F);
    } else if let Some(d) = sess.dirs.get(xml_key) {
        let mut best: Option<&(S, u32)> = None;
        for e in d { if best.is_none_or(|b| e.1 > b.1) { best = Some(e); } }
        if let Some(b) = best { dir = b.0.clone(); }
    }
    let mut path = dir; path.extend_from_slice(&name);
    let key = lower(&path);
    if sess.ph_seen.contains(&key) || sess.existing.contains(&key) { set_result(b"null".to_vec()); return 0; }
    sess.ph_seen.insert(key);
    let mut o = String::from("{\"name\":");
    json_str(&mut o, &name);
    o.push_str(",\"path\":");
    json_str(&mut o, &path);
    o.push('}');
    set_result(o.into_bytes());
    0
}}
/// pickXmlTargetHints (folder-scan.ts の 0.11241 までの TS。tests/unit/ref/folder-scan-ts/pick.ts)。同じ名前のファイルが複数あるとき、記録の付く先を選ぶ。
/// 引数 (並び): 名前の小文字・記録の値のパス (小文字・/ 区切り・. を除く)・XML のある所の小文字・フォルダ名の小文字・XML の成果品の番号 (10 進)・成果品が 2 つ以上か (1/0)。
/// 返り: ファイルの番号、名前の合う物が無いとき -2、選べないとき -1。rec は scan_record の rec
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_pick(id: u32, idx: u32, rec: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let a = unpack(u16s(p, n));
    if a.len() < 6 { return -3; }
    let Some(sess) = sessions().get(&id) else { return -3 };
    let Some(d) = sess.docs.get(idx as usize) else { return -3 };
    let Some(c0) = sess.by_name.get(a[0]) else { return -2 };
    if c0.is_empty() { return -2; }
    let (rel, xml_dir, folder) = (a[1], a[2], a[3]);
    let xml_dv: i32 = String::from_utf16_lossy(a[4]).parse().unwrap_or(-1);
    let multi = a[5] == [0x31];
    let lp = |c: u32| &sess.files[c as usize].0;
    let mut cands: Vec<u32> = c0.clone();
    if multi {
        cands.retain(|&c| sess.files[c as usize].1 == xml_dv);
        if cands.is_empty() { return -1; }
    }
    if rel.contains(&0x2F) {
        let mut tail = vec![0x2F]; tail.extend_from_slice(rel);
        let hit: Vec<u32> = cands.iter().copied().filter(|&c| lp(c).ends_with(&tail)).collect();
        if hit.len() == 1 { return hit[0] as i32; }
        if hit.len() > 1 { cands = hit; }
    }
    if cands.len() == 1 { return cands[0] as i32; }
    let mut pool: Vec<u32> = cands.iter().copied().filter(|&c| lp(c).starts_with(xml_dir)).collect();
    if pool.is_empty() { pool = cands; }
    if pool.len() > 1 {
        let hints = hints_of(d, id_node(rec as usize));
        if !hints.is_empty() {
            let h: Vec<u32> = pool.iter().copied().filter(|&c| hints.iter().any(|x| find(lp(c), x, 0).is_some())).collect();
            if !h.is_empty() { pool = h; }
        }
    }
    let mut mid = vec![0x2F]; mid.extend_from_slice(folder); mid.push(0x2F);
    pool.iter().copied().find(|&c| find(lp(c), &mid, 0).is_some()).unwrap_or(pool[0]) as i32
}}

// 【追加 0.11151】管理ファイルの記録から、ツリーに出す名前 (種類・表題) を選ぶ (file-kinds.ts の ownLeaves・extractSmartLabel)。
//   0.11091 までの TypeScript は tests/unit/ref/folder-scan-ts/smart.ts
/// anc が e を含むか (DOM の contains。自分自身も含む。anc が None (文書) なら必ず含む)
fn within(d: &Doc, anc: Node, e: usize) -> bool {
    let Some(a) = anc else { return true };
    let mut cur = Some(e);
    while let Some(c) = cur { if c == a { return true; } cur = d.els[c].parent; }
    false
}
fn own_leaves(d: &Doc, rec: Node, actual: &[u16]) -> Vec<usize> {   // 記録 rec の葉を返す (値 actual の葉が属する同名の兄弟の記録があれば、その葉を除く)
    let leaves = leaves_of(d, rec);
    let Some(&selfe) = leaves.iter().find(|&&l| val_of(d, l) == actual) else { return leaves };
    let own = d.els[selfe].parent;
    let Some(own_e) = own else { return leaves };
    if own == rec { return leaves; }
    let own_par = d.els[own_e].parent;
    let others: Vec<usize> = kid_els(d, own_par).into_iter().filter(|&c| c != own_e && d.els[c].qname == d.els[own_e].qname).collect();
    if others.is_empty() { return leaves; }
    leaves.into_iter().filter(|&l| !others.iter().any(|&o| within(d, Some(o), l))).collect()
}
fn has_any(t: &[u16], tags: &[&str]) -> bool { tags.iter().any(|x| contains(t, x)) }   // t に tags のどれかが含まれるか
const EXTS: [&str; 46] = ["tif", "tiff", "jpg", "jpeg", "jpe", "jfif", "jif", "pjpeg", "pjp", "webp", "gif", "png", "apng", "svg", "svgz", "bmp", "ico", "cur", "jxl",
    "heic", "heif", "heifs", "heics", "avci", "avcs", "hif", "avif", "jp2", "j2k", "j2c", "jpx", "jpf", "jpc", "jxr", "hdp", "wdp", ".jbg", ".jbig", ".bie", ".jb2", ".jbig2",   // 【変更 0.12361】JBIG・JBIG2
    ".pdf", ".sfc", ".sxf", ".p21", ".dxf"];
const EXTS2: [&str; 7] = [".dwg", ".jww", "jwc", ".jws", ".jwk", ".dgn", ".dwf"];
fn smart_label(d: &Doc, rec: Node, actual: &[u16]) -> (S, S, S) {   // 記録 rec の中から実際の値 actual を持つ葉を見つけ、その前後の項目の名前から、ふさわしい 3 つの表示用の文字 (見出しなど) を作る
    let mut leaves = own_leaves(d, rec, actual);
    let self_leaf = leaves.iter().copied().find(|&l| val_of(d, l) == actual);
    let own_block: Option<Node> = self_leaf.map(|s| d.els[s].parent);
    let mut foreign: Vec<Node> = Vec::new();
    for &l in &leaves {
        let v = val_of(d, l);
        let par = d.els[l].parent;
        if par != rec && Some(par) != own_block && v != actual && names_delivered(&d.els[l].qname, &v) && !self_leaf.is_some_and(|s| within(d, par, s)) { foreign.push(par); }
    }
    if !foreign.is_empty() { leaves.retain(|&l| !foreign.iter().any(|&f| within(d, f, l))); }
    let (mut ftype, mut ftitle, mut fjpn, mut fcont) = (S::new(), S::new(), S::new(), S::new());
    if let Some(ob) = own_block
        && ob != rec {
            for &l in &leaves {
                if d.els[l].parent != ob { continue; }
                let v = val_of(d, l);
                let q = &d.els[l].qname;
                if !v.is_empty() && v != actual && contains(q, "日本語名") && !contains(q, "参考") { fjpn = v; break; }
            }
        }
    for &l in &leaves {
        let n = upper(&d.els[l].qname);
        let val = val_of(d, l);
        if val.is_empty() || val == actual { continue; }
        let lv = lower(&val);
        if EXTS.iter().chain(EXTS2.iter()).any(|x| ends(&lv, x)) || ends(&lv, ".dwfx") { continue; }
        if ftype.is_empty() && has_any(&n, &["CLASS", "TYPE", "種類", "区分", "工種"]) { ftype = val; continue; }
        let jpn = contains(&n, "JPN") || contains(&n, "日本語名");
        if jpn && (contains(&n, "参考") || contains(&n, "REF")) { continue; }
        if fjpn.is_empty() && jpn { fjpn = val; continue; }
        if ftitle.is_empty() && (has_any(&n, &["TITLE", "名称", "タイトル", "DRAWING", "図面", "SUBJECT", "被写体", "件名", "品名", "報告書名"])
            || (contains(&n, "NAME") && !contains(&n, "FILE_NAME") && !contains(&n, "DIR_NAME"))) { ftitle = val; continue; }
        if fcont.is_empty() && has_any(&n, &["CONT", "内容", "DESC", "説明", "概要", "副題"]) { fcont = val; continue; }
    }
    let mut parts: Vec<S> = Vec::new();
    if !ftitle.is_empty() { parts.push(ftitle); }
    if !fjpn.is_empty() && !parts.contains(&fjpn) { parts.push(fjpn); }
    if !fcont.is_empty() && !parts.contains(&fcont) { parts.push(fcont); }
    let mut title = S::new();
    for (i, p) in parts.iter().enumerate() { if i > 0 { title.push(0xFF1A); } title.extend_from_slice(p); }
    let mut full = S::new();
    if !ftype.is_empty() { full.push(0x5B); full.extend_from_slice(&ftype); full.push(0x5D); }
    if !ftype.is_empty() && !title.is_empty() { full.push(0x20); }
    full.extend_from_slice(&title);
    (ftype, title, full)
}
/// 記録の表題・種類。buf = [そのファイルの名前 (actualFileName)]。rec は scan_record の rec。RESULT に {"type","title","full"}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_smart(id: u32, idx: u32, rec: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let a = unpack(u16s(p, n));
    let Some(&actual) = a.first() else { return -1 };
    let Some(sess) = sessions().get(&id) else { return -1 };
    let Some(d) = sess.docs.get(idx as usize) else { return -1 };
    let (t, ti, f) = smart_label(d, id_node(rec as usize), actual);
    let mut o = String::from("{\"type\":"); json_str(&mut o, &t);
    o.push_str(",\"title\":"); json_str(&mut o, &ti);
    o.push_str(",\"full\":"); json_str(&mut o, &f);
    o.push('}');
    set_result(o.into_bytes());
    0
}}

// 【追加 0.11231】管理ファイルに書かれた順・管理番号・日付の材料 (tree-sort.ts の createXmlOrderCollector・readRecordKeys・profileRecordOf と
//   normalizeSerial・parseXmlDate)。0.11092 までの TypeScript は tests/unit/ref/folder-scan-ts/order.ts。
//   管理ファイルの種類の表 (XML_PROFILES) の、順序に使う欄はここが持つ (どの記録・どの要素の道筋か)。
struct Prof { key: &'static str, record: &'static [&'static str], file_tags: &'static [&'static str], serial: &'static [&'static [&'static str]], dates: &'static [&'static [&'static str]], stop_at: &'static [&'static str] }
const PROFS: [Prof; 6] = [
    Prof { key: "photo", record: &["写真情報"], file_tags: &["写真ファイル名"], serial: &[&["写真ファイル情報", "シリアル番号"], &["シリアル番号"]], dates: &[&["撮影情報", "撮影年月日"], &["撮影年月日"]], stop_at: &[] },
    Prof { key: "meet", record: &["打合せ簿情報"], file_tags: &["打合せ簿オリジナルファイル名"], serial: &[&["シリアル番号"]], dates: &[&["発行日付"], &["受理日付"], &["完了日付"]], stop_at: &[] },
    Prof { key: "drawings", record: &["図面情報"], file_tags: &["図面ファイル名"], serial: &[&["図面番号"]], dates: &[], stop_at: &[] },
    Prof { key: "othrs", record: &[], file_tags: &["オリジナルファイル名"], serial: &[&["シリアル番号"]], dates: &[], stop_at: &["サブフォルダ情報"] },
    Prof { key: "plan", record: &["施工計画書情報"], file_tags: &["施工計画書オリジナルファイル名"], serial: &[&["シリアル番号"]], dates: &[], stop_at: &[] },
    Prof { key: "register", record: &["台帳情報"], file_tags: &["オリジナルファイル名"], serial: &[&["オリジナルファイル情報", "シリアル番号"], &["シリアル番号"]], dates: &[], stop_at: &[] },
];
#[derive(Clone)]
struct OrderRec { xml: S, xml_dir: S, rec: usize, child: usize, prof: usize, serial: Option<u64>, serial_tag: S, day: Option<i64>, date_tag: S, date_raw: S, dup: bool }   // ファイル 1 つの順序の材料 (管理ファイル・記録の位置・管理番号・日付)
#[derive(Default)]
struct Order { info: HashMap<S, OrderRec>, keys: Vec<S>, rec_pos: HashMap<(usize, usize), usize>, child_pos: HashMap<(usize, usize), usize>, rec_count: HashMap<S, usize> }
fn han_digits(s: &[u16]) -> S { s.iter().map(|&c| if (0xFF10..=0xFF19).contains(&c) { c - 0xFEE0 } else { c }).collect() }   // 全角数字を半角にする
fn is_d(c: u16) -> bool { (0x30..=0x39).contains(&c) }   // 数字か
/// normalizeSerial: 全角数字は半角に。空白を除き、半角数字 1〜15 桁だけ数に
fn normalize_serial(v: &[u16]) -> Option<u64> {
    let s: S = han_digits(v).into_iter().filter(|&c| !js_ws(c)).collect();
    if s.is_empty() || s.len() > 15 || !s.iter().all(|&c| is_d(c)) { return None; }
    Some(s.iter().fold(0u64, |a, &c| a * 10 + (c - 0x30) as u64))
}
/// parseXmlDate: その日の UTC 0 時のミリ秒。YYYY-MM-DD・YYYY/MM/DD・YYYY.MM.DD・YYYYMMDD・YYYY年M月D日 だけ。実在しない日付は None
fn parse_xml_date(v: &[u16]) -> Option<i64> {
    let s: S = han_digits(v).into_iter().filter(|&c| !js_ws(c)).map(|c| match c { 0xFF0D | 0x2010 | 0x2015 | 0x30FC => 0x2D, 0xFF0F => 0x2F, 0xFF0E => 0x2E, c => c }).collect();
    let run = |from: usize, max: usize| -> usize { let mut k = from; while k < s.len() && k - from < max && is_d(s[k]) { k += 1; } k - from };
    let num = |a: usize, b: usize| -> i64 { s[a..b].iter().fold(0i64, |x, &c| x * 10 + (c - 0x30) as i64) };
    if run(0, 4) != 4 { return None; }
    let y = num(0, 4);
    let (mo, d);
    let c = *s.get(4)?;
    if c == 0x2D || c == 0x2F || c == 0x2E {
        let m = run(5, 2); if m == 0 { return None; }
        if s.get(5 + m) != Some(&c) { return None; }
        let dd = run(6 + m, 2); if dd == 0 || 6 + m + dd != s.len() { return None; }
        mo = num(5, 5 + m); d = num(6 + m, 6 + m + dd);
    } else if c == 0x5E74 {   // 年
        let m = run(5, 2); if m == 0 || s.get(5 + m) != Some(&0x6708) { return None; }   // 月
        let dd = run(6 + m, 2); if dd == 0 || s.get(6 + m + dd) != Some(&0x65E5) || 7 + m + dd != s.len() { return None; }   // 日
        mo = num(5, 5 + m); d = num(6 + m, 6 + m + dd);
    } else if is_d(c) {
        if s.len() != 8 || !s.iter().all(|&c| is_d(c)) { return None; }
        mo = num(4, 6); d = num(6, 8);
    } else { return None; }
    if y < 1000 || !(1..=12).contains(&mo) || !(1..=31).contains(&d) { return None; }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][(mo - 1) as usize];
    if d > dim { return None; }
    // days_from_civil
    let (yy, mm) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = yy.div_euclid(400);
    let yoe = yy - era * 400;
    let doy = (153 * mm + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some((era * 146097 + doe - 719468) * 86_400_000)
}
fn child_named(d: &Doc, e: usize, name: &str) -> Option<usize> {   // 要素 e の子から名前 name のものを探す
    let nm = w(name);
    d.els[e].kids.iter().find_map(|c| match c { Child::E(k) if d.els[*k].qname == nm => Some(*k), _ => None })
}
fn text_at(d: &Doc, rec: usize, path: &[&str]) -> Option<(S, S)> {   // 記録 rec から path をたどった先の文字 (無ければ None)
    let mut cur = rec;
    for n in path { cur = child_named(d, cur, n)?; }
    let t = trim(&d.text(cur)).to_vec();
    if t.is_empty() { return None; }
    let mut tag = S::new();
    for (i, n) in path.iter().enumerate() { if i > 0 { tag.push(0x2F); } tag.extend(n.encode_utf16()); }
    Some((tag, t))
}
fn profile_record_of(d: &Doc, leaf: usize, p: &Prof, root: usize) -> Option<usize> {   // 項目 leaf が属する記録の要素を、様式 p の記録名から親をたどって探す (根までに無ければ None)
    let par = d.els[leaf].parent;
    if !p.record.is_empty() {
        let mut e = par;
        while let Some(x) = e { if x == root { break; } if p.record.iter().any(|r| d.els[x].qname == w(r)) { return Some(x); } e = d.els[x].parent; }
        return None;
    }
    let mut e = par;
    while let Some(x) = e {
        if x == root { break; }
        if p.stop_at.iter().any(|r| d.els[x].qname == w(r)) { break; }
        if p.serial.iter().any(|path| child_named(d, x, path[0]).is_some()) { return Some(x); }
        e = d.els[x].parent;
    }
    par
}
/// note: 実ファイル (file_key) の記載を集める。buf = [XML の相対パス (小文字), XML のあるフォルダ (小文字・末尾 /), 実ファイルのパス (小文字)]。prof は管理 XML の種類の番号。返り (0 / 1) は note の true / false
#[unsafe(no_mangle)]
pub unsafe extern "C" fn scan_note(id: u32, idx: u32, leaf: u32, prof: u32, p: *const u16, n: usize) -> i32 { unsafe {
    let a = unpack(u16s(p, n));
    let (Some(&xml), Some(&xml_dir), Some(&file_key)) = (a.first(), a.get(1), a.get(2)) else { return -1 };
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let Some(d) = sess.docs.get(idx as usize) else { return -1 };
    let Some(root) = d.root else { return -1 };
    let Some(pr) = PROFS.get(prof as usize) else { return -1 };
    let all = sess.leaf_lists.entry(idx as usize).or_insert_with(|| leaves_of(d, None));
    let Some(&le) = all.get(leaf as usize) else { return -1 };
    let ord = &mut sess.order;
    if !pr.file_tags.iter().any(|t| d.els[le].qname == w(t)) { return 0; }
    let Some(rec) = profile_record_of(d, le, pr, root) else { return 0 };
    let rp = match ord.rec_pos.get(&(idx as usize, rec)) {
        Some(&r) => r,
        None => { let c = ord.rec_count.entry(xml.to_vec()).or_insert(0); let r = *c; *c += 1; ord.rec_pos.insert((idx as usize, rec), r); r }
    };
    let cp = { let c = ord.child_pos.entry((idx as usize, rec)).or_insert(0); let v = *c; *c += 1; v };
    // readRecordKeys
    let (mut serial, mut serial_tag) = (None, S::new());
    for path in pr.serial { if let Some((tag, t)) = text_at(d, rec, path) { serial_tag = tag; serial = normalize_serial(&t); break; } }
    let (mut day, mut date_tag, mut date_raw) = (None, S::new(), S::new());
    for path in pr.dates { let Some((tag, t)) = text_at(d, rec, path) else { continue }; let Some(v) = parse_xml_date(&t) else { continue }; day = Some(v); date_tag = tag; date_raw = t; break; }
    let next = OrderRec { xml: xml.to_vec(), xml_dir: xml_dir.to_vec(), rec: rp, child: cp, prof: prof as usize, serial, serial_tag, day, date_tag, date_raw, dup: false };
    let key = file_key.to_vec();
    let Some(prev) = ord.info.get(&key).cloned() else { ord.keys.push(key.clone()); ord.info.insert(key, next); return 1 };
    if prev.xml == xml { return 0; }
    let under = |r: &OrderRec| -> i64 { if file_key.starts_with(&r.xml_dir) { r.xml_dir.len() as i64 } else { -1 } };
    let (ua, ub) = (under(&prev), under(&next));
    if (ua < 0 && ub < 0) || ua == ub { if let Some(pv) = ord.info.get_mut(&key) { pv.dup = true; } return 0; }
    if ub > ua { ord.info.insert(key, next); }
    1
}}
/// 集めた記載。RESULT に [[実ファイルのパス, XML, 記録の番号, 記録の中の位置, 種類のキー, 管理番号|null, 番号の要素, 日付|null, 日付の要素, 日付の原文, 重複か]…] (集めた順)
#[unsafe(no_mangle)]
pub extern "C" fn scan_orders(id: u32) -> i32 {
    let Some(sess) = sessions().get(&id) else { return -1 };
    let ord = &sess.order;
    let mut o = String::from("[");
    for (i, k) in ord.keys.iter().enumerate() {
        let r = &ord.info[k];
        if i > 0 { o.push(','); }
        o.push('['); json_str(&mut o, k); o.push(','); json_str(&mut o, &r.xml);
        o.push_str(&format!(",{},{},\"{}\",", r.rec, r.child, PROFS[r.prof].key));
        match r.serial { Some(v) => o.push_str(&v.to_string()), None => o.push_str("null") }
        o.push(','); json_str(&mut o, &r.serial_tag); o.push(',');
        match r.day { Some(v) => o.push_str(&v.to_string()), None => o.push_str("null") }
        o.push(','); json_str(&mut o, &r.date_tag); o.push(','); json_str(&mut o, &r.date_raw);
        o.push_str(if r.dup { ",1]" } else { ",0]" });
    }
    o.push(']');
    set_result(o.into_bytes());
    0
}

// 【追加 0.11241】全体の管理ファイル (INDEX_C.XML など) から、印刷の表紙に出す工事名称・発注者・受注者・工期・住所と、ツリーの根の名前を取る
//   (folder-scan.ts の projectInfo と rootName。0.11231 までの TypeScript は tests/unit/ref/folder-scan-ts/info.ts)
/// getElementsByTagName(tag) (文書の順の全要素のうち、名前が一致するもの)
fn by_tag(d: &Doc, tag: &str) -> Vec<usize> { let t = w(tag); descendants(d, None).into_iter().filter(|&e| d.els[e].qname == t).collect() }
/// textContent.replace(/\s+/g, ' ').trim()
fn squash(t: &[u16]) -> S {
    let mut o = S::new();
    let mut ws = false;
    for &c in t { if js_ws(c) { ws = true; } else { if ws { o.push(0x20); ws = false; } o.push(c); } }
    if ws { o.push(0x20); }
    trim(&o).to_vec()
}
fn pick(d: &Doc, tags: &[&str]) -> S {   // tags の順に探して、最初に見つかった空でない文字を返す
    for t in tags { for e in by_tag(d, t) { let v = squash(&d.text(e)); if !v.is_empty() { return v; } } }
    S::new()
}
#[unsafe(no_mangle)]
pub extern "C" fn scan_info(id: u32, idx: u32) -> i32 {   // 読み込んだ管理ファイル idx から、工事名称・業務名称・発注者・受注者・場所などの全体の情報を探して結果に出す
    let Some(sess) = sessions().get(&id) else { return -1 };
    let Some(d) = sess.docs.get(idx as usize) else { return -1 };
    let mut name = pick(d, &["工事名称", "KOUJI_NAME"]);
    let mut label = "工事名称";
    if name.is_empty() { name = pick(d, &["業務名称", "GYOUMU_NAME"]); if !name.is_empty() { label = "業務名称"; } }
    let mut ord: Vec<S> = Vec::new();
    for t in ["発注者-大分類", "発注者-中分類", "発注者-小分類"] { let v = pick(d, &[t]); if !v.is_empty() && !ord.contains(&v) { ord.push(v); } }
    let orderer = if ord.is_empty() { pick(d, &["発注者機関事務所名", "発注者名", "発注者機関名"]) } else { ord.join(&0x20) };
    let contractor = pick(d, &["受注者名", "請負者名", "受注者-名称"]);
    let mut addr: Vec<S> = Vec::new();
    for e in by_tag(d, "住所") { let v = squash(&d.text(e)); if !v.is_empty() && !addr.contains(&v) { addr.push(v); } }
    let place = addr.join(&0x3001);
    let mut root_name: Option<S> = None;
    for t in ["KOUJI_NAME", "工事名称", "GYOUMU_NAME", "業務名称"] {
        let els = by_tag(d, t);
        if let Some(&e) = els.first() { let v = trim(&d.text(e)).to_vec(); if !v.is_empty() { root_name = Some(v); break; } }
    }
    let mut o = String::from("{\"name\":"); json_str(&mut o, &name);
    o.push_str(",\"nameLabel\":"); json_str(&mut o, &w(label));
    o.push_str(",\"orderer\":"); json_str(&mut o, &orderer);
    o.push_str(",\"contractor\":"); json_str(&mut o, &contractor);
    for (k, t) in [("no", "工事番号"), ("year", "発注年度"), ("start", "工期開始日"), ("end", "工期終了日")] { o.push_str(&format!(",\"{k}\":")); json_str(&mut o, &pick(d, &[t])); }
    o.push_str(",\"place\":"); json_str(&mut o, &place);
    o.push_str(",\"rootName\":");
    match root_name { Some(v) => json_str(&mut o, &v), None => o.push_str("null") }
    o.push('}');
    set_result(o.into_bytes());
    0
}
