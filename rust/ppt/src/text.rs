// 【追加 0.10752】.ppt の文字 ([MS-PPT] 2.9 Text)。
//   本文は図形の OfficeArtClientTextbox (0xF00D) の中、または文書の SlideListWithText の中 (OutlineTextRefAtom で引く) にある:
//   TextHeaderAtom (種類) + TextCharsAtom (UTF-16) か TextBytesAtom (下位 8 ビット) + StyleTextPropAtom (段落と文字の書式の続き) + 欄の印。
//   段落の区切りは \r、行の区切りは \v (0x0B)。欄 (スライド番号・日付など) は位置に 0x2A を置き、別の記録で種類を示す。
//   TextPFException・TextCFException は印のビットの順と中身の並びが違うので、仕様の並び (2.9.18・2.9.20) のとおりに読む。
use crate::rec::*;
use std::fmt::Write as _;

pub const RT_TEXT_HEADER: u16 = 0x0F9F;
pub const RT_TEXT_CHARS: u16 = 0x0FA0;
pub const RT_STYLE_TEXT_PROP: u16 = 0x0FA1;
pub const RT_TEXT_BYTES: u16 = 0x0FA8;
pub const RT_OUTLINE_TEXT_REF: u16 = 0x0F9E;
pub const RT_TX_MASTER_STYLE: u16 = 0x0FA3;
pub const RT_SLIDE_NUMBER_MC: u16 = 0x0FD8;
pub const RT_DATETIME_MC: u16 = 0x0FF7;
pub const RT_GENERIC_DATE_MC: u16 = 0x0FF8;
pub const RT_HEADER_MC: u16 = 0x0FF9;
pub const RT_FOOTER_MC: u16 = 0x0FFA;
pub const RT_RTF_DATETIME_MC: u16 = 0x1015;
pub const RT_TEXT_INTERACTIVE_INFO: u16 = 0x0FDF;
pub const RT_INTERACTIVE_INFO: u16 = 0x0FF2;
pub const RT_FONT_ENTITY: u16 = 0x0FB7;
pub const RT_TEXT_RULER: u16 = 0x0FA6;

/// 字下げの定規 (TextRulerAtom、[MS-PPT] 2.9.57)。段 (1〜5) ごとの左の余白と 1 行目の位置、タブ
#[derive(Clone, Default, Debug)]
pub struct Ruler { pub levels: Option<i16>, pub tab: Option<i16>, pub tabs: Vec<(i16, u16)>, pub lm: [Option<i16>; 5], pub ind: [Option<i16>; 5] }
fn read_ruler(d: &[u8], r: &Rec) -> Ruler {   // 字下げとタブの位置を読む
    let mut rd = Rd { d, p: r.start, end: r.end, bad: false };
    let m = rd.u32();
    let mut u = Ruler::default();
    if m & 0x2 != 0 { u.levels = Some(rd.u16() as i16); }
    if m & 0x1 != 0 { u.tab = Some(rd.u16() as i16); }
    if m & 0x4 != 0 {
        let n = rd.u16() as usize;
        for k in 0..n.min(1024) { let p = rd.u16() as i16; let t = rd.u16(); if k < 64 { u.tabs.push((p, t)); } }
    }
    for i in 0..5 {
        if m & (0x8 << i) != 0 { u.lm[i] = Some(rd.u16() as i16); }
        if m & (0x100 << i) != 0 { u.ind[i] = Some(rd.u16() as i16); }
    }
    if rd.bad { u.lm = [None; 5]; u.ind = [None; 5]; }
    u
}

/// 色 (ColorIndexStruct): index 0xFE は RGB、0〜7 は配色の番号
#[derive(Clone, Copy, Default, Debug)]
pub struct Color { pub r: u8, pub g: u8, pub b: u8, pub idx: u8 }
#[derive(Clone, Default, Debug)]
pub struct Pf {   // 段落の書式 (指定のある欄だけ Some)
    pub mask: u32,
    pub bullet_flags: Option<u16>, pub bullet_char: Option<u16>, pub bullet_font: Option<u16>, pub bullet_size: Option<i16>,
    pub bullet_color: Option<Color>, pub align: Option<u16>, pub line_spacing: Option<i16>, pub space_before: Option<i16>,
    pub space_after: Option<i16>, pub left_margin: Option<i16>, pub indent: Option<i16>, pub tab_size: Option<i16>,
    pub tabs: Vec<(i16, u16)>, pub font_align: Option<u16>, pub wrap: Option<u16>, pub dir: Option<u16>,
}
#[derive(Clone, Default, Debug)]
pub struct Cf {   // 文字の書式 (指定のある欄だけ Some)
    pub mask: u32,
    pub style: Option<u16>, pub font: Option<u16>, pub ea_font: Option<u16>, pub ansi_font: Option<u16>, pub sym_font: Option<u16>,
    pub size: Option<i16>, pub color: Option<Color>, pub pos: Option<i16>,
    /// 【追加 0.10755】pp10runid (StyleTextProp9Atom の何番目の書式か)
    pub pp10: Option<u8>,
}
pub struct Rd<'a> { pub d: &'a [u8], pub p: usize, pub end: usize, pub bad: bool }   // 範囲の中を順に読む読み手 (足りなければ bad を立てる)
impl<'a> Rd<'a> {
    fn u16(&mut self) -> u16 { if self.p + 2 > self.end { self.bad = true; self.p = self.end; return 0; } let v = u16le(self.d, self.p) as u16; self.p += 2; v }   // 次の 2 バイト (足りなければ印を付けて 0)
    fn u32(&mut self) -> u32 { if self.p + 4 > self.end { self.bad = true; self.p = self.end; return 0; } let v = u32le(self.d, self.p); self.p += 4; v }   // 次の 4 バイト (足りなければ印を付けて 0)
    fn color(&mut self) -> Color { if self.p + 4 > self.end { self.bad = true; self.p = self.end; return Color::default(); } let c = Color { r: self.d[self.p], g: self.d[self.p + 1], b: self.d[self.p + 2], idx: self.d[self.p + 3] }; self.p += 4; c }   // 次の色の指定 (足りなければ印を付けて既定の値)
}
pub fn read_pf(r: &mut Rd) -> Pf {   // 段落の書式を読む
    let m = r.u32();
    let mut f = Pf { mask: m, ..Default::default() };
    if m & 0xF != 0 { f.bullet_flags = Some(r.u16()); }
    if m & 0x80 != 0 { f.bullet_char = Some(r.u16()); }
    if m & 0x10 != 0 { f.bullet_font = Some(r.u16()); }
    if m & 0x40 != 0 { f.bullet_size = Some(r.u16() as i16); }
    if m & 0x20 != 0 { f.bullet_color = Some(r.color()); }
    if m & 0x800 != 0 { f.align = Some(r.u16()); }
    if m & 0x1000 != 0 { f.line_spacing = Some(r.u16() as i16); }
    if m & 0x2000 != 0 { f.space_before = Some(r.u16() as i16); }
    if m & 0x4000 != 0 { f.space_after = Some(r.u16() as i16); }
    if m & 0x100 != 0 { f.left_margin = Some(r.u16() as i16); }
    if m & 0x400 != 0 { f.indent = Some(r.u16() as i16); }
    if m & 0x8000 != 0 { f.tab_size = Some(r.u16() as i16); }
    if m & 0x10_0000 != 0 {
        let n = r.u16() as usize;
        for _ in 0..n.min(64) { let pos = r.u16() as i16; let t = r.u16(); f.tabs.push((pos, t)); }
        for _ in 64..n { r.u32(); }
    }
    if m & 0x1_0000 != 0 { f.font_align = Some(r.u16()); }
    if m & 0xE_0000 != 0 { f.wrap = Some(r.u16()); }
    if m & 0x20_0000 != 0 { f.dir = Some(r.u16()); }
    f
}
pub fn read_cf(r: &mut Rd) -> Cf {   // 文字の書式を読む
    let m = r.u32();
    let mut f = Cf { mask: m, ..Default::default() };
    if m & 0xFFFF != 0 { f.style = Some(r.u16()); }
    if m & 0x1_0000 != 0 { f.font = Some(r.u16()); }
    if m & 0x20_0000 != 0 { f.ea_font = Some(r.u16()); }
    if m & 0x40_0000 != 0 { f.ansi_font = Some(r.u16()); }
    if m & 0x80_0000 != 0 { f.sym_font = Some(r.u16()); }
    if m & 0x2_0000 != 0 { f.size = Some(r.u16() as i16); }
    if m & 0x4_0000 != 0 { f.color = Some(r.color()); }
    if m & 0x8_0000 != 0 { f.pos = Some(r.u16() as i16); }
    // 【追加 0.10755】位置の後の拡張: pp10ext (runid 4 ビット)・newEA・cs の書体・pp11ext
    if m & 0x10_0000 != 0 { f.pp10 = Some((r.u32() & 0xF) as u8); }
    if m & 0x100_0000 != 0 { r.u16(); }
    if m & 0x200_0000 != 0 { r.u16(); }
    if m & 0x400_0000 != 0 { r.u32(); }
    f
}

/// 【追加 0.10755】PowerPoint 2000 の段落の拡張 (TextPFException9): 自動の番号を使うか・番号の形と始まり
#[derive(Clone, Default, Debug)]
pub struct Pf9 { pub auto: Option<bool>, pub scheme: Option<(u16, u16)> }
/// StyleTextProp9Atom (0x0FAC) の並び (TextPFException9・TextCFException9・TextSIException の組)
pub fn read_pf9(d: &[u8], r: &Rec) -> Vec<Pf9> {
    let mut rd = Rd { d, p: r.start, end: r.end, bad: false };
    let mut v = Vec::new();
    while rd.p + 12 <= rd.end && v.len() < 4096 {
        let m = rd.u32();
        let mut x = Pf9::default();
        if m & 0x80_0000 != 0 { rd.u16(); }
        if m & 0x200_0000 != 0 { x.auto = Some(rd.u16() != 0); }
        if m & 0x100_0000 != 0 { let a = rd.u16(); let b = rd.u16(); x.scheme = Some((a, b)); }
        let cm = rd.u32();
        if cm & 0x10_0000 != 0 { rd.u32(); }
        let sm = rd.u32();
        for b in [0x1, 0x2, 0x4] { if sm & b != 0 { rd.u16(); } }
        if sm & 0x20 != 0 { rd.u32(); }
        if sm & 0x40 != 0 { rd.u16(); }
        if sm & 0x200 != 0 { let n = rd.u32() as usize; for _ in 0..n.min(10_000) { rd.u32(); } }
        if rd.bad { break; }
        v.push(x);
    }
    v
}

/// 欄の印 (位置と種類。kind: 1 スライド番号・2 日付 (書式 fmt)・3 日付 (汎用)・4 ヘッダー・5 フッター・6 RTF の日付)
#[derive(Clone, Debug)]
pub struct Field { pub pos: u32, pub kind: u8, pub fmt: u8 }
/// リンクの範囲 (文字の位置 a〜b、リンクの番号は ExObjList の中の id)
#[derive(Clone, Debug)]
pub struct Link { pub a: u32, pub b: u32, pub id: u32, pub action: u8, pub jump: u8 }
#[derive(Clone, Default, Debug)]
pub struct Body {   // 文字の枠 1 つ (種類・文字・段落と文字の書式の範囲・欄など)
    pub typ: u32,
    pub text: Vec<u16>,
    pub paras: Vec<(u32, u16, Pf)>,
    pub runs: Vec<(u32, Cf)>,
    pub fields: Vec<Field>,
    pub links: Vec<Link>,
    pub outline: Option<u32>,
    pub ruler: Option<Ruler>,
    /// 【追加 0.10755】段落の拡張の並び (runid で引く)
    pub pf9: Vec<Pf9>,
}

/// 記録の並び (図形の ClientTextbox の中身、または SlideListWithText の 1 組) から本文を組む
pub fn body_from(d: &[u8], recs: &[Rec]) -> Body {
    let mut b = Body { typ: 4, ..Default::default() };
    let mut style: Option<Rec> = None;
    let mut pending_link: Option<(u32, u8, u8)> = None;
    for r in recs {
        match r.typ {
            RT_TEXT_HEADER if r.len() >= 4 => b.typ = u32le(d, r.start),
            RT_TEXT_CHARS => b.text = (0..r.len() / 2).map(|k| u16le(d, r.start + k * 2) as u16).collect(),
            RT_TEXT_BYTES => b.text = d[r.start..r.end].iter().map(|&c| c as u16).collect(),
            RT_STYLE_TEXT_PROP => style = Some(*r),
            RT_TEXT_RULER => b.ruler = Some(read_ruler(d, r)),
            RT_OUTLINE_TEXT_REF if r.len() >= 4 => b.outline = Some(u32le(d, r.start)),
            RT_SLIDE_NUMBER_MC if r.len() >= 4 => b.fields.push(Field { pos: u32le(d, r.start), kind: 1, fmt: 0 }),
            RT_DATETIME_MC if r.len() >= 5 => b.fields.push(Field { pos: u32le(d, r.start), kind: 2, fmt: d[r.start + 4] }),
            RT_GENERIC_DATE_MC if r.len() >= 4 => b.fields.push(Field { pos: u32le(d, r.start), kind: 3, fmt: 0 }),
            RT_HEADER_MC if r.len() >= 4 => b.fields.push(Field { pos: u32le(d, r.start), kind: 4, fmt: 0 }),
            RT_FOOTER_MC if r.len() >= 4 => b.fields.push(Field { pos: u32le(d, r.start), kind: 5, fmt: 0 }),
            RT_RTF_DATETIME_MC if r.len() >= 4 => b.fields.push(Field { pos: u32le(d, r.start), kind: 6, fmt: 0 }),
            RT_INTERACTIVE_INFO => {
                // InteractiveInfoAtom (0x0FF3): soundIdRef, exHyperlinkIdRef, action, oleVerb, jump, flags, hyperlinkType
                if let Some(a) = kid(d, r, 0x0FF3) { if a.len() >= 16 { pending_link = Some((u32le(d, a.start + 4), d[a.start + 8], d[a.start + 10])); } }
            }
            RT_TEXT_INTERACTIVE_INFO if r.len() >= 8 => {
                if let Some((id, action, jump)) = pending_link.take() { b.links.push(Link { a: u32le(d, r.start), b: u32le(d, r.start + 4), id, action, jump }); }
            }
            _ => {}
        }
    }
    if let Some(s) = style { parse_style(d, &s, &mut b); }
    b
}
/// StyleTextPropAtom: 段落の続き (数・字下げの段・PF) を本文 + 1 字ぶん、続けて文字の続き (数・CF) を同じだけ
fn parse_style(d: &[u8], s: &Rec, b: &mut Body) {
    let total = b.text.len() as u32 + 1;
    let mut r = Rd { d, p: s.start, end: s.end, bad: false };
    let mut got = 0u32;
    while got < total && !r.bad && r.p < r.end {
        let n = r.u32();
        let lvl = r.u16();
        let pf = read_pf(&mut r);
        if r.bad || n == 0 && got > 0 { break; }
        b.paras.push((n, lvl, pf));
        got = got.saturating_add(n.max(1));
    }
    let mut got = 0u32;
    while got < total && !r.bad && r.p < r.end {
        let n = r.u32();
        let cf = read_cf(&mut r);
        if r.bad { break; }
        b.runs.push((n, cf));
        got = got.saturating_add(n.max(1));
    }
}

/// マスターの文字の書式 (TxMasterStyleAtom、instance が本文の種類)。段ごとの PF・CF
pub fn master_style(d: &[u8], r: &Rec) -> Vec<(Pf, Cf)> {
    let mut rd = Rd { d, p: r.start, end: r.end, bad: false };
    let n = rd.u16() as usize;
    let mut out = Vec::new();
    for _ in 0..n.min(5) {
        if r.inst >= 5 { rd.u16(); }
        let pf = read_pf(&mut rd);
        let cf = read_cf(&mut rd);
        if rd.bad { break; }
        out.push((pf, cf));
    }
    out
}

// ---- JSON ----
fn col(o: &mut String, k: &str, c: &Option<Color>) { if let Some(c) = c { let _ = write!(o, ",\"{}\":[{},{},{},{}]", k, c.r, c.g, c.b, c.idx); } }   // 色があれば "名前":[赤, 緑, 青, 番号] で足す
fn num<T: std::fmt::Display>(o: &mut String, k: &str, v: &Option<T>) { if let Some(v) = v { let _ = write!(o, ",\"{}\":{}", k, v); } }   // 値があれば JSON の項目として足す
pub fn pf_json(o: &mut String, f: &Pf) {   // 段落の書式を JSON で書く
    let _ = write!(o, "{{\"m\":{}", f.mask);
    num(o, "bf", &f.bullet_flags); num(o, "bc", &f.bullet_char); num(o, "bfont", &f.bullet_font); num(o, "bs", &f.bullet_size); col(o, "bcol", &f.bullet_color);
    num(o, "al", &f.align); num(o, "ls", &f.line_spacing); num(o, "sb", &f.space_before); num(o, "sa", &f.space_after);
    num(o, "lm", &f.left_margin); num(o, "ind", &f.indent); num(o, "tab", &f.tab_size); num(o, "fa", &f.font_align); num(o, "wr", &f.wrap); num(o, "dir", &f.dir);
    if !f.tabs.is_empty() { o.push_str(",\"tabs\":["); for (i, (p, t)) in f.tabs.iter().enumerate() { if i > 0 { o.push(','); } let _ = write!(o, "[{},{}]", p, t); } o.push(']'); }
    o.push('}');
}
pub fn cf_json(o: &mut String, f: &Cf) {   // 文字の書式を JSON で書く
    let _ = write!(o, "{{\"m\":{}", f.mask);
    num(o, "st", &f.style); num(o, "f", &f.font); num(o, "ea", &f.ea_font); num(o, "ansi", &f.ansi_font); num(o, "sym", &f.sym_font);
    num(o, "sz", &f.size); col(o, "c", &f.color); num(o, "pos", &f.pos);
    o.push('}');
}
pub fn text_json(o: &mut String, t: &[u16]) {   // UTF-16 の文字を JSON の文字で書く
    o.push('"');
    for c in char::decode_utf16(t.iter().copied()) {
        let c = c.unwrap_or('\u{FFFD}');
        match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), c if (c as u32) < 0x20 => { let _ = write!(o, "\\u{:04x}", c as u32); } c => o.push(c) }
    }
    o.push('"');
}
pub fn body_json(o: &mut String, b: &Body) {   // 文字の枠の中身を JSON で書く
    let _ = write!(o, "{{\"type\":{},\"text\":", b.typ);
    text_json(o, &b.text);
    o.push_str(",\"paras\":[");
    for (i, (n, l, f)) in b.paras.iter().enumerate() { if i > 0 { o.push(','); } let _ = write!(o, "[{},{},", n, l); pf_json(o, f); o.push(']'); }
    o.push_str("],\"runs\":[");
    for (i, (n, f)) in b.runs.iter().enumerate() { if i > 0 { o.push(','); } let _ = write!(o, "[{},", n); cf_json(o, f); o.push(']'); }
    o.push_str("],\"fields\":[");
    for (i, f) in b.fields.iter().enumerate() { if i > 0 { o.push(','); } let _ = write!(o, "[{},{},{}]", f.pos, f.kind, f.fmt); }
    o.push_str("],\"links\":[");
    for (i, l) in b.links.iter().enumerate() { if i > 0 { o.push(','); } let _ = write!(o, "[{},{},{},{},{}]", l.a, l.b, l.id, l.action, l.jump); }
    o.push(']');
    if let Some(u) = &b.ruler {
        o.push_str(",\"ruler\":{\"m\":0");
        num(o, "levels", &u.levels); num(o, "tab", &u.tab);
        if !u.tabs.is_empty() { o.push_str(",\"tabs\":["); for (i, (p, t)) in u.tabs.iter().enumerate() { if i > 0 { o.push(','); } let _ = write!(o, "[{},{}]", p, t); } o.push(']'); }
        for (k, a) in [("lm", &u.lm), ("ind", &u.ind)] {
            if a.iter().any(|x| x.is_some()) { let _ = write!(o, ",\"{}\":[", k); for (i, x) in a.iter().enumerate() { if i > 0 { o.push(','); } match x { Some(v) => { let _ = write!(o, "{}", v); } None => o.push_str("null") } } o.push(']'); }
        }
        o.push('}');
    }
    o.push('}');
}
