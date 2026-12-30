// 【追加 0.11973】EPUB の目録の組み立て (0.11951 までは TypeScript の src/app/formats/ebook/epub-read.ts。控えは tests/unit/ref/text-11973/epub-read.ts)。
//   ・epub_part  XML の文字 (UTF-8) を book/epub_xml.rs の読み取りで読んで組み立てる。読まない形なら 3 を返し、JS が DOMParser で読んで
//   ・epub_flat  に要素の木を渡す
//   ・epub_path  書庫の中のパスから見た参照を解く (resolvePath)
// 種類 (kind): 0 = container.xml → 目録のパス、1 = encryption.xml → [保護があるか, 難読化された部品…]、2 = 目録 (OPF)、3 = 目次 (nav)、4 = 目次 (NCX)
use crate::book::epub_xml::{parse, Sink};
use crate::office::common::office_diff::Rd;
use crate::office::ooxml::package::decode_uri;
use crate::cad::sxf::p21_text::units;
use crate::delivery::spec_tables::{eqs, starts, trim, w, S};
use crate::base::xml::{js_ws, json_str};
use crate::set_result;
use std::collections::{HashMap, HashSet};

const NS_OPS: &str = "http://www.idpf.org/2007/ops";
// 書体の難読化 (暗号でない)。これだけなら開ける
const FONT_OBFUSCATION: [&str; 2] = ["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"];

struct Attr { name: S, local: S, ns: Option<S>, value: S }   // 属性 1 つ (接頭辞つきの名前・接頭辞の無い名前・名前空間・値)
enum Kid { E(usize), T(S) }   // 要素の子 (E 要素の番号・T 文字)
#[derive(Default)]
struct El { local: S, attrs: Vec<Attr>, kids: Vec<Kid> }
/// 要素の木。要素は文書の順に並ぶ (0 が根)。end は子孫の終わり
#[derive(Default)]
struct Doc { e: Vec<El>, end: Vec<usize>, open: Vec<usize> }
impl Doc {
    fn start(&mut self, el: El) {   // 要素を足して開く (開いている要素の子にする)
        let k = self.e.len();
        if let Some(&p) = self.open.last() { self.e[p].kids.push(Kid::E(k)); }
        self.e.push(el); self.end.push(0); self.open.push(k);
    }
    fn close(&mut self) { if let Some(k) = self.open.pop() { self.end[k] = self.e.len(); } }   // 今の要素を閉じ、その中身の終わりの番号を控える
    fn put(&mut self, t: S) { if let Some(&p) = self.open.last() { self.e[p].kids.push(Kid::T(t)); } }   // 今の要素に文字を足す
    /// el の子孫 (None は根も含めた全部) のうち名前が local のもの (文書の順)
    fn named<'a>(&'a self, el: Option<usize>, local: &'a str) -> impl Iterator<Item = usize> + 'a {
        let r = match el { None => 0..self.e.len(), Some(k) => k + 1..self.end[k] };
        r.filter(move |&k| eqs(&self.e[k].local, local))
    }
    fn kids<'a>(&'a self, el: usize, local: &'a str) -> impl Iterator<Item = usize> + 'a {   // 直下の子のうち local のもの
        self.e[el].kids.iter().filter_map(move |k| match k { Kid::E(k) if eqs(&self.e[*k].local, local) => Some(*k), _ => None })
    }
    fn attr(&self, el: usize, name: &str) -> Option<&[u16]> { self.e[el].attrs.iter().find(|a| eqs(&a.name, name)).map(|a| &a.value[..]) }   // 書かれたままの名前で引く
    fn get(&self, el: usize, name: &str) -> &[u16] { self.attr(el, name).unwrap_or(&[]) }   // 無ければ空
    /// 名前空間付きの属性 (epub:type など) を、接頭辞にかかわらず引く
    fn attr_ops(&self, el: usize, local: &str) -> &[u16] {
        let a = &self.e[el].attrs;
        let ops = |x: &Attr| x.ns.as_deref().is_some_and(|n| eqs(n, NS_OPS));
        if let Some(x) = a.iter().find(|x| ops(x) && eqs(&x.local, local)).filter(|x| !x.value.is_empty()) { return &x.value; }
        let prefixed = |n: &[u16]| { let k = n.iter().take_while(|&&c| c < 0x80 && (c as u8).is_ascii_alphabetic()).count(); k > 0 && n.get(k) == Some(&0x3A) };
        a.iter().find(|x| eqs(&x.local, local) && (ops(x) || prefixed(&x.name))).map_or(&[], |x| &x.value)
    }
    /// 要素の文字。続く空白は 1 つにし、前後の空白を除く (全角の空白は残す)
    fn text(&self, el: usize) -> S {
        let mut o = S::new();
        let mut st: Vec<std::slice::Iter<Kid>> = vec![self.e[el].kids.iter()];
        while let Some(it) = st.last_mut() {
            match it.next() {
                None => { st.pop(); }
                Some(Kid::E(k)) => st.push(self.e[*k].kids.iter()),
                Some(Kid::T(t)) => for &c in t { if matches!(c, 0x20 | 9 | 10 | 12 | 13) { if o.last() != Some(&0x20) { o.push(0x20); } } else { o.push(c); } },
            }
        }
        if o.last() == Some(&0x20) { o.pop(); }
        if o.first() == Some(&0x20) { o.remove(0); }
        o
    }
}
struct Tree(Doc);
fn s8(b: &[u8]) -> S { w(&String::from_utf8_lossy(b)) }   // UTF-8 のバイトを UTF-16 の文字に
fn local_of(q: S) -> S { match q.iter().position(|&c| c == 0x3A) { Some(i) => q[i + 1..].to_vec(), None => q } }   // 名前から接頭辞を除く
impl Sink for Tree {
    fn start(&mut self, q: &[u8], _ns: Option<&[u8]>, attrs: &[(Vec<u8>, Option<Vec<u8>>, Vec<u8>)]) {   // XML の要素の始まり (名前・属性を写して開く)
        self.0.start(El { local: local_of(s8(q)), attrs: attrs.iter().map(|(n, ns, v)| Attr { name: s8(n), local: local_of(s8(n)), ns: ns.as_deref().map(s8), value: s8(v) }).collect(), kids: Vec::new() });
    }
    fn end(&mut self, _q: &[u8]) { self.0.close(); }   // XML の要素の終わり
    fn text(&mut self, t: &[u8]) { self.0.put(s8(t)); }   // XML の文字
}

// ---- パス -------------------------------------------------------------------------------------------------
/// 書庫の中のパス base (ファイルの名前まで) から見た相対の参照 rel を、書庫の中のパスと # の後ろに分ける。
/// http: などの外を指すもの・書庫の根より上へ出るもの・空のものは None。%xx は戻す
fn resolve(base: &[u16], rel: &[u16]) -> Option<(S, S)> {
    let r: S = rel.iter().copied().filter(|&c| c > 0x1F).collect();   // ブラウザーと同じく、タブ・改行は取り除いてから読む
    let mut r = trim(&r);
    if r.is_empty() { return None; }
    let sl = |c: Option<&u16>| matches!(c, Some(0x2F | 0x5C));
    let al = |c: u16| c < 0x80 && (c as u8).is_ascii_alphabetic();
    if al(r[0]) && r.iter().find(|&&c| !(al(c) || matches!(c, 0x30..=0x39 | 0x2B | 0x2E | 0x2D))) == Some(&0x3A) { return None; }
    if sl(r.first()) && sl(r.get(1)) { return None; }
    let dec = |s: &[u16]| decode_uri(s).unwrap_or_else(|| s.to_vec());   // 壊れた %xx はそのまま
    let mut frag = S::new();
    if let Some(h) = r.iter().position(|&c| c == 0x23) { frag = dec(&r[h + 1..]); r = &r[..h]; }
    if let Some(q) = r.iter().position(|&c| c == 0x3F) { r = &r[..q]; }
    if r.is_empty() { return Some((base.to_vec(), frag)); }   // "#id" だけ: 同じファイルの中
    let mut parts: Vec<S> = Vec::new();
    if r[0] != 0x2F { parts = base.split(|&c| c == 0x2F).map(|x| x.to_vec()).collect(); parts.pop(); }
    for seg in r.split(|&c| c == 0x2F || c == 0x5C) {
        if seg.is_empty() || seg == [0x2E] { continue; }
        if seg == [0x2E, 0x2E] { parts.pop()?; continue; }
        parts.push(dec(seg));
    }
    if parts.is_empty() { None } else { Some((parts.join(&0x2F), frag)) }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn epub_path(b: *const u16, bn: usize, r: *const u16, rn: usize) { unsafe {   // resolve の結果 (JSON の {path, frag} か null)
    let mut o = String::from("null");
    if let Some((p, f)) = resolve(units(b, bn), units(r, rn)) { o = String::from("{\"path\":"); json_str(&mut o, &p); o.push_str(",\"frag\":"); json_str(&mut o, &f); o.push('}'); }
    set_result(o.into_bytes());
}}

// ---- 組み立て ----------------------------------------------------------------------------------------------
struct Out(String);   // JSON の文字を溜める所
impl Out {
    fn sep(&mut self) { if !self.0.ends_with(['[', '{', ':']) { self.0.push(','); } }   // 並びの 2 つ目からは前に , を置く
    fn s(&mut self, k: &str, v: &[u16]) { self.key(k); json_str(&mut self.0, v); }   // 名前つきの文字
    fn b(&mut self, k: &str, v: bool) { self.key(k); self.0.push_str(if v { "true" } else { "false" }); }   // 名前つきの真偽
    fn key(&mut self, k: &str) { self.sep(); self.0.push('"'); self.0.push_str(k); self.0.push_str("\":"); }   // 名前と : を書く
    fn list(&mut self, k: &str, v: &[S]) { self.key(k); self.0.push('['); for (i, x) in v.iter().enumerate() { if i > 0 { self.0.push(','); } json_str(&mut self.0, x); } self.0.push(']'); }   // 名前つきの文字の配列
}
fn words(s: &[u16]) -> Vec<S> { s.split(|&c| js_ws(c)).filter(|x| !x.is_empty()).map(|x| x.to_vec()).collect() }   // 空白で区切った語
fn has(v: &[S], x: &str) -> bool { v.iter().any(|a| eqs(a, x)) }   // 語の並びに x があるか
fn container(d: &Doc) -> S {   // 目録 (OPF) のパス
    let rf = d.named(None, "rootfile").find(|&e| eqs(d.get(e, "media-type"), "application/oebps-package+xml")).or_else(|| d.named(None, "rootfile").next());
    rf.and_then(|e| resolve(&[], d.get(e, "full-path"))).map_or(S::new(), |r| r.0)
}
fn encryption(d: &Doc, o: &mut Out) {   // encryption.xml: 書体の難読化だけなら対象のファイルの並び、ほかの暗号があれば drm の印
    let mut drm = false;
    let (mut seen, mut v) = (HashSet::new(), Vec::new());
    for ed in d.named(None, "EncryptedData") {
        let alg = d.named(Some(ed), "EncryptionMethod").next().map_or(&[][..], |m| d.get(m, "Algorithm"));
        if !FONT_OBFUSCATION.iter().any(|f| eqs(alg, f)) { drm = true; continue; }
        let uri = d.named(Some(ed), "CipherReference").next().map_or(&[][..], |m| d.get(m, "URI"));
        if let Some((p, _)) = resolve(&[], uri) && seen.insert(p.clone()) { v.push(p); }
    }
    o.0.push('{'); o.b("drm", drm); o.list("obfuscated", &v); o.0.push('}');
}
#[derive(Default)]
struct Item { id: S, path: S, ty: S, props: Vec<S>, fallback: S }
/// spine に並べて本文として出せる種類
fn is_content(t: &[u16]) -> bool { ["application/xhtml+xml", "text/html", "application/xml", "text/xml", "image/svg+xml"].iter().any(|x| eqs(t, x)) }
fn package(d: &Doc, opf: &[u16], o: &mut Out) {   // 目録 (OPF)。package が無ければ null
    let Some(pkg) = d.named(None, "package").next() else { o.0.push_str("null"); return };
    let md = d.named(None, "metadata").next().unwrap_or(pkg);
    let metas: Vec<usize> = d.named(Some(md), "meta").collect();
    let dc = |n: &str| -> Vec<S> { d.named(Some(md), n).map(|e| d.text(e)).filter(|t| !t.is_empty()).collect() };   // 書誌の項目 (dc:…) の値
    let first = |n: &str| dc(n).into_iter().next().unwrap_or_default();
    let prop = |p: &str| metas.iter().find(|&&m| eqs(d.get(m, "property"), p) && d.get(m, "refines").is_empty()).map_or(S::new(), |&m| d.text(m));   // meta の property で書いた値
    let named = |n: &str| metas.iter().find(|&&m| eqs(d.get(m, "name"), n)).map_or(&[][..], |&m| d.get(m, "content"));
    // 表題: 主題 (title-type main) があればそれ、無ければ最初の dc:title
    let main: HashSet<S> = metas.iter().filter(|&&m| eqs(d.get(m, "property"), "title-type") && d.get(m, "refines").first() == Some(&0x23) && eqs(&d.text(m), "main")).map(|&m| d.get(m, "refines")[1..].to_vec()).collect();
    let title = d.named(Some(md), "title").find(|&t| { let id = d.get(t, "id"); !id.is_empty() && main.contains(id) }).or_else(|| d.named(Some(md), "title").next()).map_or(S::new(), |t| d.text(t));
    // 中身の一覧。同じ id は後のものに置き換わり (並びの位置は先のまま)、同じパスは先のもの
    let mut all: Vec<Item> = Vec::new();
    let (mut order, mut at, mut by_path, mut paths): (Vec<usize>, HashMap<S, usize>, Vec<usize>, HashSet<S>) = Default::default();
    if let Some(man) = d.named(None, "manifest").next() {
        for it in d.kids(man, "item") {
            let id = d.get(it, "id");
            let Some((path, _)) = resolve(opf, d.get(it, "href")) else { continue };
            if id.is_empty() { continue; }
            let k = all.len();
            match at.get(id) { Some(&p) => order[p] = k, None => { at.insert(id.to_vec(), order.len()); order.push(k); } }
            if paths.insert(path.clone()) { by_path.push(k); }
            all.push(Item { id: id.to_vec(), path, ty: crate::base::mime::lower(d.get(it, "media-type")), props: words(d.get(it, "properties")), fallback: d.get(it, "fallback").to_vec() });
        }
    }
    let item = |id: &[u16]| at.get(id).map(|&p| &all[order[p]]);
    let fixed = eqs(&prop("rendition:layout"), "pre-paginated") || eqs(named("fixed-layout"), "true");
    o.0.push('{');
    o.s("opfPath", opf);
    o.key("meta"); o.0.push('{');
    o.s("title", &title); o.list("creators", &dc("creator")); o.s("language", &first("language")); o.s("publisher", &first("publisher")); o.s("date", &first("date"));
    o.s("identifier", &first("identifier")); o.s("modified", &prop("dcterms:modified")); o.s("version", d.get(pkg, "version"));
    o.0.push('}');
    o.key("all"); o.0.push('[');
    for i in &all { o.sep(); o.0.push('{'); o.s("id", &i.id); o.s("path", &i.path); o.s("type", &i.ty); o.list("props", &i.props); o.s("fallback", &i.fallback); o.0.push('}'); }
    o.0.push(']');
    o.key("items"); o.0.push_str(&format!("{order:?}"));
    o.key("byPath"); o.0.push_str(&format!("{by_path:?}"));
    let sp = d.named(None, "spine").next();
    o.key("spine"); o.0.push('[');
    if let Some(sp) = sp {
        for ir in d.kids(sp, "itemref") {
            let mut it = item(d.get(ir, "idref"));
            // 本文でない種類 (画像など) は、代わり (fallback) の XHTML をたどる
            for _ in 0..8 { match it { Some(i) if !is_content(&i.ty) && !i.fallback.is_empty() => it = item(&i.fallback), _ => break } }
            let Some(i) = it else { continue };
            let props = words(d.get(ir, "properties"));
            let own = if has(&props, "rendition:layout-pre-paginated") { true } else if has(&props, "rendition:layout-reflowable") { false } else { fixed };
            o.sep(); o.0.push('{');
            o.s("idref", &i.id); o.s("path", &i.path); o.s("type", &i.ty); o.b("linear", !eqs(d.get(ir, "linear"), "no")); o.b("fixed", own); o.list("props", &props);
            o.0.push('}');
        }
    }
    o.0.push(']');
    let find = |f: &dyn Fn(&Item) -> bool| order.iter().map(|&k| &all[k]).find(|i| f(i));
    let ncx = sp.map(|s| d.get(s, "toc")).filter(|t| !t.is_empty()).and_then(item).or_else(|| find(&|i| eqs(&i.ty, "application/x-dtbncx+xml")));
    let cover = find(&|i| has(&i.props, "cover-image")).or_else(|| { let c = named("cover"); if c.is_empty() { None } else { item(c) } }).filter(|i| starts(&i.ty, "image/"));
    let path = |i: Option<&Item>| i.map_or(S::new(), |i| i.path.clone());
    o.b("rtl", sp.is_some_and(|s| eqs(d.get(s, "page-progression-direction"), "rtl")));
    o.b("fixed", fixed);
    o.s("navPath", &path(find(&|i| has(&i.props, "nav")))); o.s("ncxPath", &path(ncx)); o.s("coverPath", &path(cover));
    o.0.push('}');
}
struct Toc<'a> { d: &'a Doc, base: &'a [u16], n: usize, max: usize, depth: usize, o: &'a mut Out }   // 目次を JSON に書く作業の状態 (元の場所・項目の数と上限・深さの上限)
impl Toc<'_> {
    fn add(&mut self, label: &[u16], r: Option<(S, S)>, depth: usize) {   // 目次の項目を足す
        if label.is_empty() { return; }
        let (p, f) = r.unwrap_or_default();
        self.o.sep(); self.o.0.push('{'); self.o.s("label", label); self.o.s("path", &p); self.o.s("frag", &f); self.o.key("depth"); self.o.0.push_str(&depth.to_string()); self.o.0.push('}');
        self.n += 1;
    }
    fn nav(&mut self, ol: usize, depth: usize) {   // EPUB 3 の目次 (ol の入れ子) をたどる
        if depth > self.depth { return; }
        let d = self.d;
        for li in d.kids(ol, "li") {
            if self.n >= self.max { return; }
            if let Some(a) = d.kids(li, "a").next().or_else(|| d.kids(li, "span").next()) {
                let href = d.get(a, "href");
                let mut label = d.text(a);
                if label.is_empty() { label = d.get(a, "title").to_vec(); }
                self.add(&label, if href.is_empty() { None } else { resolve(self.base, href) }, depth);
            }
            for sub in d.kids(li, "ol") { self.nav(sub, depth + 1); }
        }
    }
    fn ncx(&mut self, el: usize, depth: usize) {   // EPUB 2 の目次 (navPoint の入れ子) をたどる
        if depth > self.depth { return; }
        let d = self.d;
        for np in d.kids(el, "navPoint") {
            if self.n >= self.max { return; }
            let label = d.kids(np, "navLabel").next().map_or(S::new(), |l| d.text(d.kids(l, "text").next().unwrap_or(l)));
            self.add(&label, d.kids(np, "content").next().and_then(|c| resolve(self.base, d.get(c, "src"))), depth);
            self.ncx(np, depth + 1);
        }
    }
}
fn build(d: &Doc, kind: u32, base: &[u16], max: usize, depth: usize) {   // 種類ごとに読んだ木から答えの JSON を作る (0 = 置き場、1 = 暗号化、2 = 本の情報、3 = nav の目次、ほか = NCX の目次)
    let mut o = Out(String::new());
    match kind {
        0 => json_str(&mut o.0, &container(d)),
        1 => encryption(d, &mut o),
        2 => package(d, base, &mut o),
        _ => {
            o.0.push('[');
            let mut t = Toc { d, base, n: 0, max, depth, o: &mut o };
            if kind == 3 {
                let toc = |s: &[u16]| words(s).iter().any(|x| eqs(x, "toc"));
                if let Some(nav) = d.named(None, "nav").find(|&n| toc(d.attr_ops(n, "type"))).or_else(|| d.named(None, "nav").next()) { for ol in d.kids(nav, "ol") { t.nav(ol, 0); } }
            } else if let Some(m) = d.named(None, "navMap").next() { t.ncx(m, 0); }
            o.0.push(']');
        }
    }
    set_result(o.0.into_bytes());
}
/// XML の文字 (UTF-8) から組み立てる。0 = できた (RESULT に JSON)、3 = 読まない形
#[unsafe(no_mangle)]
pub unsafe extern "C" fn epub_part(p: *const u8, n: usize, b: *const u16, bn: usize, kind: u32, max: usize, depth: usize) -> u32 { unsafe {
    let mut t = Tree(Doc::default());
    if parse(crate::bytes(p, n), &mut t).is_err() { set_result(Vec::new()); return 3; }
    build(&t.0, kind, units(b, bn), max, depth);
    0
}}
/// DOMParser が読んだ木から組み立てる。形: [種類, 起点, 項目の上限, 深さの上限, 節…]。節は 1 = 要素の始まり (名前, 属性の数, (名前, 接頭辞の無い名前, 名前空間 (無ければ null), 値)…)、2 = 文字、0 = 要素の終わり、-1 = おしまい
#[unsafe(no_mangle)]
pub unsafe extern "C" fn epub_flat(pool: *const u16, pn: usize, shape: *const f64, sn: usize) { unsafe {
    let mut r = Rd { shape: if sn == 0 { &[] } else { std::slice::from_raw_parts(shape, sn) }, pool: units(pool, pn), i: 0, at: 0 };
    let (kind, base, max, depth) = (r.num() as u32, r.s(), r.cnt(), r.cnt());
    let mut d = Doc::default();
    loop {
        match r.num() as i32 {
            1 => {
                let local = r.s().to_vec();
                let attrs = (0..r.cnt()).map(|_| Attr { name: r.s().to_vec(), local: r.s().to_vec(), ns: r.opt().map(|x| x.to_vec()), value: r.s().to_vec() }).collect();
                d.start(El { local, attrs, kids: Vec::new() });
            }
            2 => d.put(r.s().to_vec()),
            0 => d.close(),
            _ => break,
        }
    }
    build(&d, kind, base, max, depth);
}}
