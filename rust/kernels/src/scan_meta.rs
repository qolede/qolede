// 【追加 0.11021】フォルダを開いたときに管理ファイル (XML) を読む所 (src/app/delivery/folder-scan.ts の buildDirectoryAndMetadata) の 1 回目のなめ。
// 0.11344 までは TypeScript で、XML を全部 DOMParser で DOM にした (tests/unit/ref/folder-scan-ts/ に凍結)。見るもの:
//   根の要素が LandXML か (rootIsLandXml)・後で使わないと文字だけで分かる大きめの XML (xmlSkimUnused)・XML として読めるか・根の要素の名前・
//   管理ファイルに書かれたフォルダ名と日本語名 (ツリーの順と名前)・後の走査でこの XML を使うか (xmlKeptByPlace・xmlLeafNamesFile)。
// XML は xml.rs で読む。DOM は、後の走査で使う XML と、読めなかった XML (理由の字を出す) だけ JS が作る。
// 成果品のファイルの名前の表と、もう XML を読めたフォルダ・フォルダ名の表は、scan_begin〜scan_end の会に持つ
// (JS はフォルダを開くごとに起こした部品 (openKernels) で呼ぶ)。
use crate::mime::lower;
use crate::set_result;
use crate::spec_tables::{ends, eqs, find, starts, upper, w, S};
use crate::xml::{js_ws, json_str, parse, trim, Child, Doc};
use std::collections::{HashMap, HashSet};

struct Sess { names: HashSet<S>, skim_safe: bool, skim_chars: usize, seen: HashSet<S>, folders: Vec<(S, S)>, folder_idx: HashSet<S>, clean: S, docs: Vec<Doc>, kept: HashMap<u32, usize> }
static mut SESS: Option<HashMap<u32, Sess>> = None;
static mut NEXT: u32 = 1;
#[allow(static_mut_refs)]
fn sessions() -> &'static mut HashMap<u32, Sess> { unsafe { SESS.get_or_insert_with(HashMap::new) } }
unsafe fn u16s<'a>(p: *const u16, n: usize) -> &'a [u16] { if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) } }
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
fn word(c: u16) -> bool { (0x30..=0x39).contains(&c) || (0x41..=0x5A).contains(&c) || (0x61..=0x7A).contains(&c) || c == 0x5F }
/// 大文字・小文字を ASCII だけ同じと見て s で始まるか (JS の u の無い /i)
fn ci_at(t: &[u16], i: usize, s: &str) -> bool { i + s.len() <= t.len() && t[i..i + s.len()].iter().zip(s.bytes()).all(|(&c, b)| c < 0x80 && (c as u8).to_ascii_lowercase() == b.to_ascii_lowercase()) }

/// 成果品のファイルの名前 (f.name) を渡して会を起こす。skim_chars は XML_META_SKIM_CHARS
#[no_mangle]
pub unsafe extern "C" fn scan_begin(p: *const u16, n: usize, skim_chars: usize) -> u32 {
    let names: HashSet<S> = unpack(u16s(p, n)).into_iter().map(lower).collect();
    let skim_safe = !names.iter().any(|k| k.contains(&0x3C) || k.contains(&0x3E));
    let id = NEXT;
    NEXT = NEXT.wrapping_add(1).max(1);
    sessions().insert(id, Sess { names, skim_safe, skim_chars, seen: HashSet::new(), folders: Vec::new(), folder_idx: HashSet::new(), clean: S::new(), docs: Vec::new(), kept: HashMap::new() });
    id
}
#[no_mangle]
pub extern "C" fn scan_end(id: u32) { sessions().remove(&id); }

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
        k += 1;
    }
}
/// /\bxmlns="[^"]*"/gi を消す
pub(crate) fn strip_xmlns(t: &[u16]) -> S {
    let mut out = S::with_capacity(t.len());
    let mut i = 0;
    while i < t.len() {
        if (t[i] | 0x20) == 0x78 && (i == 0 || !word(t[i - 1])) && ci_at(t, i, "xmlns=\"") {
            if let Some(q) = t[i + 7..].iter().position(|&c| c == 0x22) { i += 7 + q + 1; continue; }
        }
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
        if starts(&h[i..], "<?") { if let Some(e) = find(h, &w("?>"), i + 2) { i = e + 2; continue; } }
        if starts(&h[i..], "<!--") { if let Some(e) = find(h, &w("-->"), i + 4) { i = e + 3; continue; } }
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
fn contains(t: &[u16], s: &str) -> bool { find(t, &w(s), 0).is_some() }
fn segs(path: &[u16]) -> Vec<&[u16]> { path.split(|&c| c == 0x2F).filter(|s| !s.is_empty()).collect() }
fn join(v: &[&[u16]]) -> S { let mut o = S::new(); for (i, s) in v.iter().enumerate() { if i > 0 { o.push(0x2F); } o.extend_from_slice(s); } o }
fn is_index(name: &[u16]) -> bool { ci_at(name, 0, "INDEX_") }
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
fn strip_suffix<'a>(t: &'a [u16], s: &str) -> &'a [u16] { if ends(t, s) { &t[..t.len() - w(s).len()] } else { t } }
fn leaf_val(d: &Doc, e: usize) -> S { trim(&d.text(e)).to_vec() }

/// 管理ファイル 1 つ。buf = [path (customPath か name), name, text]。RESULT に JSON:
///   {"land":1} (LandXML) / {"skim":"根の名前"} (DOM にしない) / {"broken":1} / {"root":"根の名前","used":後で使うか}
/// broken と used のときは、DOMParser に渡す字 (宣言の encoding と既定の名前空間を外したもの) を scan_clean で取れる
#[no_mangle]
pub unsafe extern "C" fn scan_xml(id: u32, p: *const u16, n: usize) -> i32 {
    let a = unpack(u16s(p, n));
    let (Some(&path), Some(&name), Some(&text)) = (a.first(), a.get(1), a.get(2)) else { return -1 };
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    if root_is_landxml(text) { set_result(b"{\"land\":1}".to_vec()); return 0; }
    if sess.skim_safe && text.len() >= sess.skim_chars && !place_kept(path, name, &sess.seen) {
        if let Some(r) = skim_unused(text, &sess.names) { let mut o = String::from("{\"skim\":"); json_str(&mut o, &r); o.push('}'); set_result(o.into_bytes()); return 0; }
    }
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
            let last = v.split(|&c| c == 0x2F || c == 0x5C).last().unwrap_or(&[]);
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
        let sys = crate::xml::doctype_system(&clean);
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
}
/// 直前の scan_xml の、DOMParser に渡す字 (UTF-16LE)
#[no_mangle]
pub extern "C" fn scan_clean(id: u32) -> i32 {
    let Some(sess) = sessions().get_mut(&id) else { return -1 };
    let t = std::mem::take(&mut sess.clean);
    set_result(t.iter().flat_map(|c| c.to_le_bytes()).collect());
    0
}
/// 管理ファイルに書かれたフォルダ (道筋の小文字, 日本語名) を書かれた順に。RESULT に [[道筋, 日本語名]…]
#[no_mangle]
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
fn up_has(t: &[u16], s: &str) -> bool { contains(&upper(t), s) }
/// フォルダの管理ファイルの項目 (extractFolderItems)。idx は scan_xml の idx。deep のときは深さで切らず、まとまりの名前を group に入れる。
/// RESULT に [[項目名, 値(, まとまり)]…]
#[no_mangle]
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
