// 【追加 0.10752】スライド・マスターの中の文字の本文を集める (図形の読みは次の段)。
//   PPDrawing (0x040C) → OfficeArtDgContainer (0xF002) の中の図形 (OfficeArtSpContainer 0xF004、グループの中も) ごとに、
//   OfficeArtFSP (0xF00A) の番号、OfficeArtClientData (0xF011) の PlaceholderAtom (0x0BC3)、OfficeArtClientTextbox (0xF00D) の本文。
//   本文に OutlineTextRefAtom があれば、スライドの一覧 (SlideListWithText) の同じ番号の組を使う。
use crate::doc::{find_deep, Doc, SlideRef};
use crate::rec::*;
use crate::art::{self, Art};
use crate::text::{self, Body};
use std::fmt::Write as _;

pub const RT_PP_DRAWING: u16 = 0x040C;
pub const RT_ENVIRONMENT: u16 = 0x03F2;
pub const RT_FONT_COLLECTION: u16 = 0x07D5;
const PLACEHOLDER: u16 = 0x0BC3;
pub const RT_HEADERS_FOOTERS: u16 = 0x0FD9;
const HEADERS_FOOTERS_ATOM: u16 = 0x0FDA;
const CSTRING: u16 = 0x0FBA;

/// HeadersFootersContainer → {"fmt":日付の形,"flags":印,"date":…,"header":…,"footer":…}
///   flags: 1 日付・2 今日の日付・4 決めた日付・8 スライド番号・0x10 ヘッダー・0x20 フッター
fn hf_json(o: &mut String, s: &[u8], r: &Rec) {
    o.push('{');
    let mut first = true;
    for k in kids(s, r) {
        let mut sep = |o: &mut String| { if !first { o.push(','); } first = false; };
        match k.typ {
            HEADERS_FOOTERS_ATOM if k.len() >= 4 => { sep(o); let _ = write!(o, "\"fmt\":{},\"flags\":{}", u16le(s, k.start) as i16, u16le(s, k.start + 2)); }
            CSTRING if k.inst <= 2 => {
                sep(o);
                o.push_str(["\"date\":", "\"header\":", "\"footer\":"][k.inst as usize]);
                let u: Vec<u16> = (0..k.len() / 2).map(|i| u16le(s, k.start + i * 2) as u16).collect();
                text::text_json(o, &u);
            }
            _ => {}
        }
    }
    o.push('}');
}

/// 図形の木の 1 つに、場所取りと本文を付けたもの
#[derive(Clone)]
pub struct Node { pub art: Art, pub ph: Option<(i32, u8, u8)>, pub body: Option<Body>, pub kids: Vec<Node> }

/// 【追加 0.10755】ProgTags (0x1388) の中の名前 ___PPT9 の BinaryTagDataBlob (0x138B)
fn ppt9_blob(s: &[u8], tags: &Rec) -> Option<Rec> {
    kids(s, tags).filter(|k| k.typ == 0x138A).find_map(|t| {
        let n = kid(s, &t, CSTRING)?;
        let u: Vec<u16> = (0..n.len() / 2).map(|i| u16le(s, n.start + i * 2) as u16).collect();
        if String::from_utf16_lossy(&u) == "___PPT9" { kid(s, &t, 0x138B) } else { None }
    })
}
/// 【追加 0.10755】文書の OutlineTextProps9 (スライドの一覧の文字の段落の拡張): (文字の種類, 並び) をスライドの番号で引く
fn outline9(d: &Doc, slide_id: u32) -> Vec<(u32, Vec<text::Pf9>)> {
    let s = &d.s;
    let mut v = Vec::new();
    let Some(doc) = d.doc else { return v };
    let Some(list) = kid(s, &doc, 0x07D0) else { return v };
    let Some(tags) = kid(s, &list, 0x1388) else { return v };
    let Some(blob) = ppt9_blob(s, &tags) else { return v };
    for c in kids(s, &blob).filter(|k| k.typ == 0x0FAE) {
        let mut head: Option<(u32, u32)> = None;
        for k in kids(s, &c) {
            if k.typ == 0x0FAF && k.len() >= 8 { head = Some((u32le(s, k.start), u32le(s, k.start + 4))); }
            else if k.typ == 0x0FAC { if let Some((id, ty)) = head.take() { if id == slide_id { v.push((ty, text::read_pf9(s, &k))); } } }
        }
    }
    v
}
fn node(s: &[u8], mut a: Art, outline: &[Vec<Rec>], refd: &mut Vec<u32>, ol9: &[(u32, Vec<text::Pf9>)]) -> Node {   // 図形 1 つに、文字・置き場所・子を付ける
    let mut ph = None;
    if let Some(c) = a.client { if let Some(p) = kid(s, &c, PLACEHOLDER) { if p.len() >= 6 { ph = Some((i32le(s, p.start), s[p.start + 4], s[p.start + 5])); } } }
    let mut body = None;
    if let Some(c) = a.textbox {
        let recs: Vec<Rec> = kids(s, &c).collect();
        let mut b = text::body_from(s, &recs);
        if b.text.is_empty() {
            if let Some(i) = b.outline { if let Some(g) = outline.get(i as usize) {
                refd.push(i);
                let mut o = text::body_from(s, g);
                if let Some((_, v)) = ol9.iter().find(|x| x.0 == o.typ) { o.pf9 = v.clone(); }
                b = Body { outline: Some(i), ..o };
            } }
        }
        if b.pf9.is_empty() {
            if let Some(c) = a.client { if let Some(t) = kid(s, &c, 0x1388) { if let Some(bl) = ppt9_blob(s, &t) { if let Some(p9) = kid(s, &bl, 0x0FAC) { b.pf9 = text::read_pf9(s, &p9); } } } }
        }
        body = Some(b);
    }
    let ks = std::mem::take(&mut a.kids);
    let kids = ks.into_iter().map(|k| node(s, k, outline, refd, ol9)).collect();
    Node { art: a, ph, body, kids }
}
/// スライド (またはマスター) の図形の木と背景の図形。文字だけのスライドは、一覧の組を本文にした図形 (形の番号 0) を並べる
pub fn tree(d: &Doc, sr: &SlideRef) -> (Option<Node>, Option<Node>) {
    let s = &d.s;
    let mut refd = Vec::new();
    let (mut t, mut bg) = (None, None);
    if let Some(r) = sr.rec {
        if let Some(dr) = kid(s, &r, RT_PP_DRAWING) {
            if let Some(dg) = kid(s, &dr, art::DG) {
                let (a, b) = art::read_drawing(s, &dg);
                let ol9 = outline9(d, sr.id);
                t = a.map(|a| node(s, a, &sr.outline, &mut refd, &ol9));
                bg = b.map(|b| node(s, b, &sr.outline, &mut refd, &ol9));
            }
        }
    }
    fn has_text(n: &Node) -> bool { n.body.as_ref().map_or(false, |b| !b.text.is_empty() || b.outline.is_some()) || n.kids.iter().any(has_text) }   // 文字のある図形が中にあるか
    if !sr.outline.is_empty() && (sr.rec.is_none() || !t.as_ref().map_or(false, has_text)) {
        // 文字だけのスライド (スライドの入れ物が無い・図に文字が 1 つも無い・壊れて一覧を指す印が読めない):
        //   一覧の組を順に本文にする (@web-ppt/core の兜底と同じ考え)
        let root = t.get_or_insert_with(|| Node { art: Art::default(), ph: None, body: None, kids: vec![] });
        for g in &sr.outline { root.kids.push(Node { art: Art::default(), ph: None, body: Some(text::body_from(s, g)), kids: vec![] }); }
    }
    (t, bg)
}
fn node_json(o: &mut String, s: &[u8], n: &Node, depth: u32) {   // 図形と子を JSON で書く
    art::art_head_json(o, s, &n.art);
    if let Some((pos, t, sz)) = n.ph { let _ = write!(o, ",\"ph\":[{},{},{}]", pos, t, sz); }
    if let Some(b) = &n.body { o.push_str(",\"body\":"); text::body_json(o, b); }
    if !n.kids.is_empty() && depth < 40 {
        o.push_str(",\"kids\":[");
        for (i, k) in n.kids.iter().enumerate() { if i > 0 { o.push(','); } node_json(o, s, k, depth + 1); }
        o.push(']');
    }
    o.push('}');
}

pub fn slide_json(d: &Doc, sr: &SlideRef) -> String {   // スライド 1 枚を JSON で書く
    let s = &d.s;
    let (t, bg) = tree(d, sr);
    let mut o = String::from("{");
    // SlideAtom (0x03EF): 配置 (geom)・場所取りの種類 8 つ・masterIdRef・notesIdRef・印 (1 マスターの図形を使う・2 マスターの配色・4 マスターの背景)
    if let Some(r) = sr.rec {
        if let Some(a) = kid(s, &r, RT_SLIDE_ATOM) { if a.len() >= 24 {
            let _ = write!(o, "\"layout\":[{},", u32le(s, a.start));
            for k in 0..8 { if k > 0 { o.push(','); } let _ = write!(o, "{}", s[a.start + 4 + k]); }
            let _ = write!(o, "],\"flags\":{},", u16le(s, a.start + 20));
        } }
        // 配色 (ColorSchemeAtom 0x07F0、instance 1 がこのスライドの配色): 背景・文字・影・題の文字・塗り・強調 3 つ
        if let Some(c) = kids(s, &r).find(|k| k.typ == 0x07F0 && k.inst == 1 && k.len() >= 32) {
            o.push_str("\"scheme\":[");
            for k in 0..8 { if k > 0 { o.push(','); } let _ = write!(o, "{}", u32le(s, c.start + k * 4) & 0xFFFFFF); }
            o.push_str("],");
        }
        if let Some(h) = kid(s, &r, RT_HEADERS_FOOTERS) { o.push_str("\"hf\":"); hf_json(&mut o, s, &h); o.push(','); }
    }
    o.push_str("\"tree\":");
    match &t { Some(n) => node_json(&mut o, s, n, 0), None => o.push_str("null") }
    if let Some(b) = &bg { o.push_str(",\"bg\":"); node_json(&mut o, s, b, 0); }
    o.push('}');
    o
}

/// 文書の書体の一覧と、既定 (Environment) とマスターごとの文字の書式
pub fn info_json(d: &Doc) -> String {
    let s = &d.s;
    let mut o = String::from("{\"fonts\":[");
    if let Some(dr) = d.doc {
        if let Some(env) = kid(s, &dr, RT_ENVIRONMENT) {
            if let Some(fc) = kid(s, &env, RT_FONT_COLLECTION) {
                let mut first = true;
                for f in kids(s, &fc).filter(|k| k.typ == text::RT_FONT_ENTITY && k.len() >= 64) {
                    let u: Vec<u16> = (0..32).map(|i| u16le(s, f.start + i * 2) as u16).take_while(|&c| c != 0).collect();
                    if !first { o.push(','); }
                    first = false;
                    let _ = write!(o, "[{},", f.inst);
                    text::text_json(&mut o, &u);
                    let _ = write!(o, ",{},{},{}]", s[f.start + 64.min(f.len() - 1)], if f.len() > 66 { s[f.start + 66] } else { 0 }, if f.len() > 67 { s[f.start + 67] } else { 0 });
                }
            }
            o.push_str("],\"env\":");
            styles_json(&mut o, s, &env);
        } else { o.push_str("],\"env\":{}"); }
    } else { o.push_str("],\"env\":{}"); }
    o.push_str(",\"hf\":[");
    if let Some(dr) = d.doc {
        let mut first = true;
        for h in kids(s, &dr).filter(|k| k.typ == RT_HEADERS_FOOTERS) {
            if !first { o.push(','); }
            first = false;
            let _ = write!(o, "[{},", h.inst);
            hf_json(&mut o, s, &h);
            o.push(']');
        }
    }
    // リンクの先 (ExObjList 0x0409 → ExHyperlink 0x0FD7: ExHyperlinkAtom 0x0FD3 の id と CString。instance 0 名前・1 先・3 場所)
    o.push_str("],\"links\":[");
    if let Some(dr) = d.doc {
        if let Some(xl) = kid(s, &dr, 0x0409) {
            let mut first = true;
            for h in kids(s, &xl).filter(|k| k.typ == 0x0FD7) {
                let Some(a) = kid(s, &h, 0x0FD3).filter(|a| a.len() >= 4) else { continue };
                if !first { o.push(','); }
                first = false;
                let _ = write!(o, "[{}", u32le(s, a.start));
                for inst in [1u16, 3, 0] {
                    o.push(',');
                    match kids(s, &h).find(|k| k.typ == CSTRING && k.inst == inst) {
                        Some(c) => { let u: Vec<u16> = (0..c.len() / 2).map(|i| u16le(s, c.start + i * 2) as u16).collect(); text::text_json(&mut o, &u); }
                        None => o.push_str("null"),
                    }
                }
                o.push(']');
            }
        }
    }
    o.push_str("],\"blips\":[");
    for (i, b) in art::blip_store(s, d.doc).iter().enumerate() { if i > 0 { o.push(','); } let _ = write!(o, "[{},{},{}]", b.bt, b.size, b.embedded as u8); }
    o.push_str("],\"masters\":[");
    for (i, m) in d.masters.iter().enumerate() {
        if i > 0 { o.push(','); }
        let _ = write!(o, "{{\"id\":{},\"styles\":", m.id);
        match m.rec { Some(r) => styles_json(&mut o, s, &r), None => o.push_str("{}") }
        o.push('}');
    }
    o.push_str("]}");
    o
}
fn styles_json(o: &mut String, s: &[u8], r: &Rec) {   // マスターの文字のスタイルを JSON で書く
    o.push('{');
    let mut first = true;
    for t in kids(s, r).filter(|k| k.typ == text::RT_TX_MASTER_STYLE) {
        if !first { o.push(','); }
        first = false;
        let _ = write!(o, "\"{}\":[", t.inst);
        for (i, (pf, cf)) in text::master_style(s, &t).iter().enumerate() {
            if i > 0 { o.push(','); }
            o.push('['); text::pf_json(o, pf); o.push(','); text::cf_json(o, cf); o.push(']');
        }
        o.push(']');
    }
    o.push('}');
    let _ = find_deep;
}
