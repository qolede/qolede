// 【追加 0.10752】スライド・マスターの中の文字の本文を集める (図形の読みは次の段)。
//   PPDrawing (0x040C) → OfficeArtDgContainer (0xF002) の中の図形 (OfficeArtSpContainer 0xF004、グループの中も) ごとに、
//   OfficeArtFSP (0xF00A) の番号、OfficeArtClientData (0xF011) の PlaceholderAtom (0x0BC3)、OfficeArtClientTextbox (0xF00D) の本文。
//   本文に OutlineTextRefAtom があれば、スライドの一覧 (SlideListWithText) の同じ番号の組を使う。
use crate::doc::{find_deep, Doc, SlideRef};
use crate::rec::*;
use crate::text::{self, Body};
use std::fmt::Write as _;

pub const RT_PP_DRAWING: u16 = 0x040C;
pub const RT_ENVIRONMENT: u16 = 0x03F2;
pub const RT_FONT_COLLECTION: u16 = 0x07D5;
const SP: u16 = 0xF004;
const SPGR: u16 = 0xF003;
const FSP: u16 = 0xF00A;
const CLIENT_DATA: u16 = 0xF011;
const CLIENT_TEXTBOX: u16 = 0xF00D;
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

pub struct Shape { pub spid: u32, pub flags: u32, pub ph: Option<(i32, u8, u8)>, pub body: Option<Body>, pub depth: u32 }

fn walk(s: &[u8], r: &Rec, depth: u32, out: &mut Vec<Shape>, outline: &[Vec<Rec>]) {
    if depth > 16 || out.len() > 20000 { return; }
    for k in kids(s, r) {
        match k.typ {
            SP => {
                let mut sh = Shape { spid: 0, flags: 0, ph: None, body: None, depth };
                let mut nested = false;
                for c in kids(s, &k) {
                    match c.typ {
                        FSP if c.len() >= 8 => { sh.spid = u32le(s, c.start); sh.flags = u32le(s, c.start + 4); }
                        CLIENT_DATA => if let Some(p) = kid(s, &c, PLACEHOLDER) { if p.len() >= 6 { sh.ph = Some((i32le(s, p.start), s[p.start + 4], s[p.start + 5])); } },
                        CLIENT_TEXTBOX => {
                            let recs: Vec<Rec> = kids(s, &c).collect();
                            let mut b = text::body_from(s, &recs);
                            if b.text.is_empty() { if let Some(i) = b.outline { if let Some(g) = outline.get(i as usize) { let o = text::body_from(s, g); b = Body { outline: Some(i), ..o }; } } }
                            sh.body = Some(b);
                        }
                        SPGR => { nested = true; }
                        _ => {}
                    }
                }
                out.push(sh);
                if nested { walk(s, &k, depth + 1, out, outline); }
            }
            SPGR | 0xF002 => walk(s, &k, depth + 1, out, outline),
            _ => {}
        }
    }
}
/// スライド (またはマスター) の図形と本文
pub fn shapes(d: &Doc, sr: &SlideRef) -> Vec<Shape> {
    let s = &d.s;
    let mut out = Vec::new();
    if let Some(r) = sr.rec {
        if let Some(dr) = kid(s, &r, RT_PP_DRAWING) { walk(s, &dr, 0, &mut out, &sr.outline); }
    }
    let no_text = out.iter().all(|x| x.body.as_ref().map_or(true, |b| b.text.is_empty() && b.outline.is_none()));
    if !sr.outline.is_empty() && (sr.rec.is_none() || no_text) {
        // 文字だけのスライド (スライドの入れ物が無い・図に文字が 1 つも無い・壊れて一覧を指す印が読めない):
        //   一覧の組を順に本文にする (@web-ppt/core の兜底と同じ考え)
        for g in &sr.outline { out.push(Shape { spid: 0, flags: 0, ph: None, body: Some(text::body_from(s, g)), depth: 0 }); }
    }
    out
}

pub fn slide_json(d: &Doc, sr: &SlideRef) -> String {
    let mut o = String::from("{\"shapes\":[");
    let mut first = true;
    for sh in shapes(d, sr) {
        if sh.body.is_none() && sh.ph.is_none() { continue; }
        if !first { o.push(','); }
        first = false;
        let _ = write!(o, "{{\"spid\":{},\"depth\":{}", sh.spid, sh.depth);
        if let Some((pos, t, sz)) = sh.ph { let _ = write!(o, ",\"ph\":[{},{},{}]", pos, t, sz); }
        if let Some(b) = &sh.body { o.push_str(",\"body\":"); text::body_json(&mut o, b); }
        o.push('}');
    }
    o.push(']');
    if let Some(r) = sr.rec { if let Some(h) = kid(&d.s, &r, RT_HEADERS_FOOTERS) { o.push_str(",\"hf\":"); hf_json(&mut o, &d.s, &h); } }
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
fn styles_json(o: &mut String, s: &[u8], r: &Rec) {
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
