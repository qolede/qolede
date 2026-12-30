// 【追加 0.12391】Mobipocket・Kindle の電子書籍 (.mobi・.prc・.azw・.azw3) を、章ごとの HTML・CSS・書体に組み立てる
// (画面は src/app/formats/ebook/mobi-read.ts が EPUB の本の形にして見せる)。
//
/*! 形式の読み方は、calibre (Copyright Kovid Goyal、GPL-3.0) の ebooks/mobi/reader・huffcdic と、foliate-js (Copyright (c) 2022 John Factotum、MIT) の
 *  mobi.js を参考にした。 https://github.com/kovidgoyal/calibre https://github.com/johnfactotum/foliate-js */
//
// 入れ物は Palm のデータベース (PDB)。記録 0 が見出し (PalmDOC・MOBI・EXTH)、続いて圧縮した本文、画像・書体、索引 (INDX)。
//   MOBI 6    本文は 1 つの HTML。行き先は「何バイト目か」(filepos)、画像は番号 (recindex)
//   KF8       (AZW3、.mobi の後ろ半分) 本文は骨組み (skel) と断片 (frag)。行き先と画像・CSS は kindle:pos・kindle:embed・kindle:flow
//   PalmDOC   (.prc の一部) MOBI の見出しの無い、ただの文字
// 著作権保護 (暗号の欄が 0 でない) のものは読まず、その印だけを返す。保護を外すことはしない。
//
// 入力は JS が作る: 記録の数 n・位置 n+1 個 (どれも u32 LE)・記録の中身。大きな画像の記録は頭だけ (中身は JS がファイルから取る)。
// 結果は u32 LE の JSON の長さ・JSON・部品のバイト列。JSON の parts は [名前, 種類, 記録の番号 (-1 は部品のバイト列), 位置, 長さ]。
use crate::set_result;
use crate::base::xml::json_str;
use std::collections::{BTreeMap, HashMap};

const TEXT_MAX: usize = 256 << 20;   // ほどいた本文の大きさの上限
const NONE: u32 = 0xFFFF_FFFF;       // 「無い」の印

fn be32(b: &[u8], p: usize) -> u32 { p.checked_add(4).and_then(|e| b.get(p..e)).map_or(0, |x| u32::from_be_bytes([x[0], x[1], x[2], x[3]])) }   // 外なら 0
fn be16(b: &[u8], p: usize) -> usize { p.checked_add(2).and_then(|e| b.get(p..e)).map_or(0, |x| (x[0] as usize) << 8 | x[1] as usize) }   // 位置 p の 16 ビット (ビッグエンディアン。外は 0)
fn cut(b: &[u8], a: usize, e: usize) -> &[u8] { let e = e.min(b.len()); if a >= e { &[] } else { &b[a..e] } }   // 外にはみ出さない切り出し
fn js(s: &str) -> String { let mut o = String::new(); json_str(&mut o, &s.encode_utf16().collect::<Vec<u16>>()); o }   // 文字列を JSON の字列にする
fn find(h: &[u8], n: &[u8], from: usize) -> Option<usize> { h.get(from..)?.windows(n.len()).position(|w| w.eq_ignore_ascii_case(n)).map(|i| i + from) }   // 大文字・小文字を見ずに探す

/// 記録の並び
struct Recs<'a> { off: Vec<usize>, data: &'a [u8] }
impl<'a> Recs<'a> {
    fn new(b: &'a [u8]) -> Option<Recs<'a>> {   // 記録の位置の表を読む
        let le = |p: usize| b.get(p..p + 4).map(|x| u32::from_le_bytes([x[0], x[1], x[2], x[3]]) as usize);
        let n = le(0)?;
        if n > 1 << 20 { return None; }
        let mut off = (0..=n).map(|i| le(4 + i * 4)).collect::<Option<Vec<_>>>()?;
        // 【追加 0.12463】位置は前から後ろへ並ぶ決まり。前へ戻る位置は前の記録の位置に合わせ、記録どうしを重ねない (重なると、ほどいた本文が記録の数だけ膨らむ)
        for i in 1..off.len() { if off[i] < off[i - 1] { off[i] = off[i - 1]; } }
        Some(Recs { off, data: &b[4 + (n + 1) * 4..] })
    }
    fn len(&self) -> usize { self.off.len() - 1 }   // 記録の数
    fn get(&self, i: usize) -> &'a [u8] { if i >= self.len() { &[] } else { cut(self.data, self.off[i], self.off[i + 1]) } }   // 無い番号は空
}

// ---- 圧縮 ----------------------------------------------------------------------------------------------------
/// PalmDOC の圧縮をほどく
fn palmdoc(b: &[u8], o: &mut Vec<u8>) {
    let base = o.len();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        i += 1;
        match c {
            1..=8 => { o.extend_from_slice(cut(b, i, i + c as usize)); i += c as usize; }
            0 | 9..=0x7F => o.push(c),
            0x80..=0xBF => {
                let v = (c as usize) << 8 | b.get(i).copied().unwrap_or(0) as usize;
                i += 1;
                let (d, n) = ((v & 0x3FFF) >> 3, (v & 7) + 3);
                if d == 0 || d > o.len() - base { continue; }   // 壊れた参照は飛ばす
                for _ in 0..n { o.push(o[o.len() - d]); }
            }
            _ => { o.push(b' '); o.push(c ^ 0x80); }
        }
    }
}
/// HUFF/CDIC の圧縮の表
const WORD_MAX: usize = 64 << 10;    // 【追加 0.12463】辞書の語 1 つをほどいた大きさの上限 (しまってある長さは 32 KB まで。実物は数十バイト)
const DICT_MAX: usize = 32 << 20;    // 【追加 0.12463】ほどいて覚えておく辞書の語の合計の上限
struct Huff { fast: Vec<u32>, min: [u64; 33], max: [u64; 33], dict: Vec<(Vec<u8>, bool)>, grown: usize }
impl Huff {
    fn new(r: &Recs, at: usize, n: usize) -> Option<Huff> {   // HUFF 記録から復号の表を作る
        let h = r.get(at);
        if !h.starts_with(b"HUFF") { return None; }
        let (o1, o2) = (be32(h, 8) as usize, be32(h, 12) as usize);
        let fast = (0..256).map(|i| be32(h, o1 + i * 4)).collect();
        let (mut min, mut max) = ([0u64; 33], [0u64; 33]);
        for l in 1..=32 { min[l] = be32(h, o2 + (l - 1) * 8) as u64; max[l] = be32(h, o2 + (l - 1) * 8 + 4) as u64; }
        let mut dict: Vec<(Vec<u8>, bool)> = Vec::new();
        for i in 1..n.min(4096) {
            let c = r.get(at + i);
            if !c.starts_with(b"CDIC") { return None; }
            let (hl, total, bits) = (be32(c, 4) as usize, be32(c, 8) as usize, be32(c, 12).min(20));
            let b = cut(c, hl, c.len());
            for k in 0..(1usize << bits).min(total.saturating_sub(dict.len())).min(b.len() / 2) {   // 【変更 0.12463】語の数は、位置の表に入る数まで (壊れた数で、何億もの空の語を作らない)
                let p = be16(b, k * 2);
                let l = be16(b, p);
                dict.push((cut(b, p + 2, p + 2 + (l & 0x7FFF)).to_vec(), l & 0x8000 != 0));
            }
        }
        Some(Huff { fast, min, max, dict, grown: 0 })
    }
    /// 1 つの記録をほどく。辞書の語も圧縮されていることがあり、初めて使うときにほどいて覚える。
    /// 【変更 0.12463】語は WORD_MAX まで、覚える語の合計は DICT_MAX まで。これまでは語も 1 MB までほどいて覚え、語どうしが指し合う壊れた辞書
    /// (3.6 KB のファイル) でメモリーを 1.3 GB 使った
    fn unpack(&mut self, b: &[u8], depth: u32) -> Vec<u8> {
        let mut o = Vec::new();
        let total = b.len() * 8;
        let mut at = 0;
        let cap = if depth == 0 { 1 << 20 } else { WORD_MAX };
        while at < total && o.len() < cap {
            let mut w = 0u64;
            for k in 0..5 { w = w << 8 | b.get(at / 8 + k).copied().unwrap_or(0) as u64; }
            let bits = (w >> (8 - at % 8)) & 0xFFFF_FFFF;
            let f = self.fast[(bits >> 24) as usize];
            let mut l = (f & 0x1F) as usize;
            if l == 0 { break; }
            let mut top = (f >> 8) as u64;
            if f & 0x80 == 0 {
                while l < 32 && bits >> (32 - l) < self.min[l] { l += 1; }
                top = self.max[l];
            }
            at += l;
            if at > total { break; }
            let Some(code) = top.checked_sub(bits >> (32 - l)) else { break };
            let Some(e) = self.dict.get_mut(code as usize) else { break };
            if !e.1 {
                if depth > 32 || self.grown > DICT_MAX { break; }
                e.1 = true;   // 自分を指す壊れた語で止まらないように、先に印を付ける
                let raw = std::mem::take(&mut e.0);
                let mut v = self.unpack(&raw, depth + 1);
                v.truncate(WORD_MAX);
                self.grown += v.len();
                self.dict[code as usize].0 = v;
            }
            o.extend_from_slice(&self.dict[code as usize].0);
        }
        o
    }
}
/// 記録の終わりに付いた余分 (索引の位置など) を除いた長さ
fn trim(b: &[u8], flags: u32) -> usize {
    let mut n = b.len();
    for _ in 0..(flags >> 1).count_ones() {
        let mut v = 0usize;
        for &c in cut(b, n.saturating_sub(4), n) { if c & 0x80 != 0 { v = 0; } v = v << 7 | (c & 0x7F) as usize; }
        n = n.saturating_sub(v);
    }
    if flags & 1 != 0 && n > 0 { n = n.saturating_sub((b[n - 1] & 3) as usize + 1); }
    n
}

// ---- 索引 (INDX) ----------------------------------------------------------------------------------------------
fn varlen(b: &[u8], p: &mut usize) -> u32 {   // 前から読む可変長の数 (4 バイトまで)
    let mut v = 0u32;
    for _ in 0..4 { let Some(&c) = b.get(*p) else { break }; *p += 1; v = v << 7 | (c & 0x7F) as u32; if c & 0x80 != 0 { break; } }
    v
}
struct Entry { name: Vec<u8>, tags: BTreeMap<u8, Vec<u32>> }   // 索引の 1 件 (名前と、印の番号 → 値)
impl Entry { fn tag(&self, t: u8, i: usize) -> Option<u32> { self.tags.get(&t)?.get(i).copied() } }
/// at 番の記録から始まる索引を読む。cncx は名前の置き場 (位置 → バイト列)
fn index(r: &Recs, at: usize) -> Option<(Vec<Entry>, HashMap<u32, Vec<u8>>)> {
    let h = r.get(at);
    if !h.starts_with(b"INDX") { return None; }
    let (hl, nrec, ncncx) = (be32(h, 4) as usize, be32(h, 24) as usize, be32(h, 52) as usize);
    let tx = cut(h, hl, h.len());
    if !tx.starts_with(b"TAGX") { return None; }
    let (tl, nctl) = (be32(tx, 4) as usize, be32(tx, 8) as usize);
    let table: Vec<[u8; 4]> = cut(tx, 12, tl).as_chunks::<4>().0.to_vec();
    let mut cncx = HashMap::new();
    for i in 0..ncncx.min(r.len()) {
        let b = r.get(at + nrec + 1 + i);
        let mut p = 0;
        while p < b.len() {
            let k = p;
            let n = varlen(b, &mut p) as usize;
            if n > 0 { cncx.insert((i as u32) * 0x10000 + k as u32, cut(b, p, p + n).to_vec()); }
            p += n;
        }
    }
    let mut out = Vec::new();
    for i in 0..nrec.min(r.len()) {
        let b = r.get(at + 1 + i);
        if !b.starts_with(b"INDX") { return None; }
        let (idxt, n) = (be32(b, 20) as usize, be32(b, 24) as usize);
        for j in 0..n.min(b.len()) {
            let o = be16(b, idxt + 4 + 2 * j);
            let nl = b.get(o).copied().unwrap_or(0) as usize;
            let s = o + 1 + nl;
            let name = cut(b, o + 1, s).to_vec();
            let (mut ctl, mut p) = (0, s + nctl);
            // 印ごとに、値の組の数か、値の長さのバイト数を先に読む
            let mut plan = Vec::new();
            for &[tag, per, mask, end] in &table {
                if end & 1 != 0 { ctl += 1; continue; }
                let v = b.get(s + ctl).copied().unwrap_or(0) & mask;
                if v == 0 { continue; }
                if v == mask { if mask.count_ones() > 1 { let n = varlen(b, &mut p); plan.push((tag, per, None, n)); } else { plan.push((tag, per, Some(1), 0)); } }
                else { plan.push((tag, per, Some((v >> mask.trailing_zeros()) as usize), 0)); }
            }
            let mut tags = BTreeMap::new();
            for (tag, per, count, bytes) in plan {
                let mut v = Vec::new();
                match count { Some(c) => for _ in 0..c * per as usize { v.push(varlen(b, &mut p)); }, None => { let e = (p + bytes as usize).min(b.len()); while p < e { v.push(varlen(b, &mut p)); } } }
                tags.insert(tag, v);
            }
            out.push(Entry { name, tags });
        }
    }
    Some((out, cncx))
}

// ---- 見出し ---------------------------------------------------------------------------------------------------
#[derive(Default)]
struct Head { comp: usize, ntext: usize, enc: u16, version: u32, cp: u32, title: Vec<u8>, res: usize, huff: usize, nhuff: usize, trail: u32, ncx: u32, fdst: u32, frag: u32, skel: u32, mobi: bool, exth: HashMap<u32, Vec<Vec<u8>>> }
fn head(b: &[u8]) -> Head {   // 記録 0 の見出しを読む
    let mut h = Head { comp: be16(b, 0), ntext: be16(b, 8), enc: be16(b, 12) as u16, ncx: NONE, ..Default::default() };
    if b.get(16..20) != Some(b"MOBI") { return h; }
    h.mobi = true;
    let hl = be32(b, 20) as usize;
    // 見出しの長さの外にある欄は、無いものとする
    let f = |p: usize, d: u32| if p + 4 <= hl.saturating_add(16) { be32(b, p) } else { d };
    h.cp = be32(b, 28); h.version = be32(b, 36);
    let (to, tl) = (f(84, 0) as usize, f(88, 0) as usize);
    h.title = cut(b, to, to.saturating_add(tl)).to_vec();
    h.res = f(108, 0) as usize; h.huff = f(112, 0) as usize; h.nhuff = f(116, 0) as usize;
    h.trail = f(240, 0) & 0xFFFF; h.ncx = f(244, NONE);
    if h.version >= 8 { h.fdst = f(192, NONE); h.frag = f(248, NONE); h.skel = f(252, NONE); }
    if f(128, 0) & 0x40 != 0 {
        let x = cut(b, hl.saturating_add(16), b.len());
        if x.starts_with(b"EXTH") {
            let mut p = 12;
            for _ in 0..be32(x, 8).min(10000) {
                if p >= x.len() { break; }
                let (t, l) = (be32(x, p), be32(x, p + 4) as usize);
                if l < 8 { break; }
                h.exth.entry(t).or_default().push(cut(x, p + 8, p.saturating_add(l)).to_vec());
                p = p.saturating_add(l);
            }
        }
    }
    h
}
impl Head {
    fn text(&self, b: &[u8]) -> String {   // 本の文字コードで文字にする
        let e = match self.cp { 65001 => encoding_rs::UTF_8, 932 => encoding_rs::SHIFT_JIS, 936 => encoding_rs::GBK, 949 => encoding_rs::EUC_KR, 950 => encoding_rs::BIG5, 1251 => encoding_rs::WINDOWS_1251, 1250 => encoding_rs::WINDOWS_1250, _ => encoding_rs::WINDOWS_1252 };
        if self.cp == 0 { return guess(b); }
        e.decode_without_bom_handling(b).0.into_owned()
    }
    fn ex(&self, t: u32) -> Option<&[u8]> { self.exth.get(&t)?.first().map(|v| &v[..]) }   // EXTH の番号 t の最初の値
    fn exs(&self, t: u32) -> String { self.ex(t).map_or(String::new(), |b| plain(&self.text(b))) }   // EXTH の文字
    fn exn(&self, t: u32) -> Option<u32> { self.ex(t).filter(|b| b.len() == 4).map(|b| be32(b, 0)).filter(|&v| v != NONE) }   // EXTH の数
}
fn guess(b: &[u8]) -> String {   // 文字コードの書いていないもの: UTF-8 → Shift_JIS → 1252 の順に、誤りなく読めるもの
    if let Ok(s) = std::str::from_utf8(b) { return s.to_string(); }
    let (s, bad) = encoding_rs::SHIFT_JIS.decode_without_bom_handling(b);
    if !bad && s.chars().filter(|c| ('ぁ'..='ヶ').contains(c)).count() * 20 > s.chars().filter(|c| !c.is_ascii()).count() { return s.into_owned(); }
    encoding_rs::WINDOWS_1252.decode_without_bom_handling(b).0.into_owned()
}
/// 名前の中の実体参照 (&amp; など) を戻す
fn plain(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    let mut r = s;
    while let Some(i) = r.find('&') {
        o.push_str(&r[..i]);
        r = &r[i..];
        let end = r.char_indices().take(12).find(|x| x.1 == ';').map(|x| x.0);
        let c = end.and_then(|e| match &r[1..e] {
            "amp" => Some('&'), "lt" => Some('<'), "gt" => Some('>'), "quot" => Some('"'), "apos" => Some('\''), "nbsp" => Some(' '),
            n => { let n = n.strip_prefix('#')?; char::from_u32(match n.strip_prefix(['x', 'X']) { Some(h) => u32::from_str_radix(h, 16).ok()?, None => n.parse().ok()? }) }
        });
        match (c, end) { (Some(c), Some(e)) => { o.push(c); r = &r[e + 1..]; } _ => { o.push('&'); r = &r[1..]; } }
    }
    o.push_str(r);
    o.trim().to_string()
}
fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;") }   // HTML 用に & < > を逃がす

// ---- 部品 -----------------------------------------------------------------------------------------------------
struct Part { path: String, kind: &'static str, rec: i64, at: usize, len: usize }
#[derive(Default)]
struct Out { parts: Vec<Part>, blob: Vec<u8>, spine: Vec<(String, bool)>, toc: Vec<(String, String, String, u32)> }
impl Out {
    fn add(&mut self, path: String, kind: &'static str, b: &[u8]) { self.parts.push(Part { path, kind, rec: -1, at: self.blob.len(), len: b.len() }); self.blob.extend_from_slice(b); }   // 部品を 1 つ足して中身を blob に置く
}
fn image_kind(b: &[u8]) -> Option<(&'static str, &'static str)> {   // 画像の先頭の印から拡張子と MIME を決める
    Some(if b.starts_with(&[0xFF, 0xD8, 0xFF]) { ("jpg", "image/jpeg") } else if b.starts_with(b"\x89PNG") { ("png", "image/png") } else if b.starts_with(b"GIF8") { ("gif", "image/gif") }
        else if b.starts_with(b"BM") { ("bmp", "image/bmp") } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") { ("webp", "image/webp") } else { return None })
}
/// 書体の記録: 難読化 (先頭 1,040 バイトの XOR) と zlib をほどく
fn font(b: &[u8]) -> Option<Vec<u8>> {
    let (size, flags, start, kl, ks) = (be32(b, 4) as usize, be32(b, 8), be32(b, 12) as usize, be32(b, 16) as usize, be32(b, 20) as usize);
    let mut d = cut(b, start, b.len()).to_vec();
    if flags & 2 != 0 {
        let key = cut(b, ks, ks.saturating_add(kl));
        if key.is_empty() { return None; }
        for (i, x) in d.iter_mut().take(1040).enumerate() { *x ^= key[i % key.len()]; }
    }
    if flags & 1 != 0 { return crate::codec::inflate::zlib_stream(&d, size.min(64 << 20)); }
    Some(d)
}
/// 画像・書体の番号 (1 から) → 部品の名前。使ったものだけを部品にする
struct Res<'a> { r: &'a Recs<'a>, base: usize, names: HashMap<u32, Option<String>> }   // r はファイル全体の記録 (画像の番号は、ファイルの頭から数える)
impl Res<'_> {
    fn path(&mut self, o: &mut Out, n: u32) -> Option<String> {   // 資源の番号から部品の名前を返す (無ければ記録を調べて作る)
        if let Some(x) = self.names.get(&n) { return x.clone(); }
        let rec = self.base.checked_add((n as usize).checked_sub(1)?)?;
        let b = self.r.get(rec);
        let p = if let Some((ext, kind)) = image_kind(b) {
            let p = format!("img{n}.{ext}");
            o.parts.push(Part { path: p.clone(), kind, rec: rec as i64, at: 0, len: 0 });
            Some(p)
        } else if b.starts_with(b"FONT") {
            font(b).map(|f| { let (ext, kind) = if f.starts_with(b"OTTO") { ("otf", "font/otf") } else { ("ttf", "font/ttf") }; let p = format!("font{n}.{ext}"); o.add(p.clone(), kind, &f); p })
        } else { None };
        self.names.insert(n, p.clone());
        p
    }
}

// ---- 行き先の印 ------------------------------------------------------------------------------------------------
/// 位置 p の要素に id を付ける差し込み。もう id があればその名前を使う。返すのは (差し込む位置, 差し込むもの, 行き先の名前)
fn anchor(b: &[u8], p: usize, name: &str) -> (usize, Vec<u8>, String) {
    let p = p.min(b.len());
    // p がタグの中なら、そのタグの頭まで戻る
    let mut s = p;
    let back = b[p.saturating_sub(2000)..p].iter().rposition(|&c| c == b'<' || c == b'>').map(|i| i + p.saturating_sub(2000));
    if b.get(p) != Some(&b'<') && let Some(i) = back && b[i] == b'<' { s = i; }
    if b.get(s) == Some(&b'<') && b.get(s + 1).is_some_and(|c| c.is_ascii_alphabetic()) {
        let e = b[s..].iter().position(|&c| c == b'>').map_or(b.len(), |i| s + i);
        let nl = b[s + 1..e].iter().position(|c| !c.is_ascii_alphanumeric() && *c != b':' && *c != b'-').map_or(e, |i| s + 1 + i);
        if let Some(v) = attr(&b[nl..e], b"id") && !v.is_empty() { return (s, Vec::new(), String::from_utf8_lossy(v).into_owned()); }
        if !b[s + 1..nl].contains(&b':') { return (nl, format!(" id=\"{name}\"").into_bytes(), name.to_string()); }
    }
    // 文字の途中か、閉じるタグの前
    (s, format!("<a id=\"{name}\"></a>").into_bytes(), name.to_string())
}
/// タグの中の属性 name の値
fn attr<'a>(t: &'a [u8], name: &[u8]) -> Option<&'a [u8]> {
    let mut i = 0;
    while i < t.len() {
        while i < t.len() && (t[i].is_ascii_whitespace() || t[i] == b'/') { i += 1; }
        let a = i;
        while i < t.len() && !t[i].is_ascii_whitespace() && t[i] != b'=' && t[i] != b'/' { i += 1; }
        let n = &t[a..i];
        while i < t.len() && t[i].is_ascii_whitespace() { i += 1; }
        if t.get(i) != Some(&b'=') { if n.is_empty() { i += 1; } continue; }
        i += 1;
        while i < t.len() && t[i].is_ascii_whitespace() { i += 1; }
        let v = match t.get(i) {
            Some(&q @ (b'"' | b'\'')) => { let s = i + 1; let e = t[s..].iter().position(|&c| c == q).map_or(t.len(), |k| s + k); i = e + 1; &t[s..e] }
            _ => { let s = i; while i < t.len() && !t[i].is_ascii_whitespace() { i += 1; } &t[s..i] }
        };
        if n.eq_ignore_ascii_case(name) { return Some(v); }
    }
    None
}
fn num(b: &[u8]) -> Option<u32> { std::str::from_utf8(b).ok()?.trim().parse().ok() }   // 字列を前後の空白を除いて整数にする

/// 差し込みを位置の順に当てる
fn splice(b: &[u8], from: usize, to: usize, ins: &BTreeMap<usize, Vec<u8>>) -> Vec<u8> {
    let mut o = Vec::with_capacity(to - from + 256);
    let mut p = from;
    for (&at, x) in ins.range(from..to) { o.extend_from_slice(&b[p..at]); o.extend_from_slice(x); p = at; }
    o.extend_from_slice(&b[p..to]);
    o
}

// ---- MOBI 6 ---------------------------------------------------------------------------------------------------
fn mobi6(h: &Head, r: &Recs, raw: &[u8], o: &mut Out, res: &mut Res) {
    // 改ページで章に分ける
    let mut cuts = vec![0];
    let mut p = 0;
    while let Some(i) = raw[p..].iter().position(|&c| c == b'<').map(|i| i + p) {
        let t = &raw[i + 1..];
        let t = t.strip_prefix(b"mbp:").unwrap_or(t);
        if t.len() >= 9 && t[..9].eq_ignore_ascii_case(b"pagebreak") && i > 0 { cuts.push(i); }
        p = i + 1;
    }
    cuts.push(raw.len());
    // 章の中身が空 (改ページが続く) なら次とまとめる
    let has = |a: usize, e: usize| { let mut tag = false; let s = &raw[a..e]; find(s, b"<img", 0).is_some() || s.iter().any(|&c| { if c == b'<' { tag = true; } let x = !tag && !c.is_ascii_whitespace(); if c == b'>' { tag = false; } x }) };
    let mut secs: Vec<(usize, usize)> = Vec::new();
    for w in cuts.windows(2) { if has(w[0], w[1]) || secs.is_empty() { secs.push((w[0], w[1])); } else if let Some(l) = secs.last_mut() { l.1 = w[1]; } }
    if secs.len() > 1 && !has(secs[0].0, secs[0].1) { let a = secs.remove(0); secs[0].0 = a.0; }
    let sec_of = |n: usize| secs.partition_point(|s| s.1 <= n).min(secs.len() - 1);
    // 行き先を集める: 本文の filepos と、索引 (NCX) の位置
    let mut want: BTreeMap<usize, String> = BTreeMap::new();
    let mut tags: Vec<(usize, usize)> = Vec::new();   // 直すタグ (filepos・recindex の入ったもの) の範囲
    let mut p = 0;
    while let Some(i) = raw[p..].iter().position(|&c| c == b'<').map(|i| i + p) {
        let Some(e) = raw[i..].iter().position(|&c| c == b'>').map(|k| i + k) else { break };
        let t = &raw[i + 1..e];
        p = i + 1;
        // 【変更 0.12463】「>」の前に別の「<」があるときは、最後の「<」まで飛ぶ (間の「<」はどれもタグにならない)。これまでは「<」を 1 つずつ進め、
        // そのたびに遠くの「>」まで探したので、「<」ばかりが並ぶ壊れた本文 (3 MB) で 30 秒あまり止まった。見つかるタグは同じ
        if let Some(j) = t.iter().rposition(|&c| c == b'<') { p = i + 1 + j; continue; }
        if t.len() < 12 || !t[0].is_ascii_alphabetic() { continue; }
        p = e + 1;
        if let Some(n) = find(t, b"filepos", 0).and_then(|_| attr(t, b"filepos")).and_then(num) { if (n as usize) < raw.len() { want.insert(n as usize, String::new()); } tags.push((i, e)); }
        else if find(t, b"recindex", 0).is_some() { tags.push((i, e)); }
    }
    let ncx = (h.ncx != NONE).then(|| index(r, h.ncx as usize)).flatten();
    if let Some((es, _)) = &ncx { for e in es { if let Some(n) = e.tag(1, 0) && (n as usize) < raw.len() { want.insert(n as usize, String::new()); } } }
    let mut ins: BTreeMap<usize, Vec<u8>> = BTreeMap::new();
    for (&n, name) in want.iter_mut() { let (at, x, id) = anchor(raw, n, &format!("fp{n}")); if !x.is_empty() { ins.entry(at).or_default().extend(x); } *name = id; }
    // 同じ所に 2 つの行き先があるとき: 先に付けた id を使う (id を 2 つは付けられない)
    for x in ins.values_mut() { if x.starts_with(b" id=") && let Some(k) = find(x, b"\" id=", 0) { x.truncate(k + 1); } }
    let href = |n: usize| { let (_, _, id) = anchor(raw, n, &format!("fp{n}")); let id = want.get(&n).cloned().unwrap_or(id); (format!("sec{}.html", sec_of(n) + 1), id) };
    // filepos → href、recindex → src
    for (i, e) in tags {
        let t = &raw[i + 1..e];
        let end = if raw[e - 1] == b'/' { e - 1 } else { e };
        let mut x = Vec::new();
        if let Some(n) = attr(t, b"filepos").and_then(num) && (n as usize) < raw.len() { let (f, id) = href(n as usize); x.extend(format!(" href=\"{f}#{id}\"").into_bytes()); }
        if let Some(n) = attr(t, b"recindex").or_else(|| attr(t, b"hirecindex")).or_else(|| attr(t, b"lowrecindex")).and_then(num) && let Some(p) = res.path(o, n) { x.extend(format!(" src=\"{p}\"").into_bytes()); }
        if !x.is_empty() { ins.entry(end).or_default().extend(x); }
    }
    for (k, &(a, e)) in secs.iter().enumerate() {
        let b = splice(raw, a, e, &ins);
        let path = format!("sec{}.html", k + 1);
        o.add(path.clone(), "text/html", h.text(&b).replace('\0', "").as_bytes());
        o.spine.push((path, false));
    }
    // 目次: 索引があればそれ、無ければ本文の目次のページ (guide の toc) のリンク
    if let Some((es, names)) = ncx {
        tree(&es, &mut |e, d| { let n = e.tag(1, 0)? as usize; let l = h.text(names.get(&e.tag(3, 0)?)?); let (f, id) = href(n.min(raw.len())); o.toc.push((plain(&l), f, id, d)); Some(()) });
    }
    if o.toc.is_empty() && let Some(at) = guide_toc(raw) {
        let s = secs[sec_of(at)];
        let mut p = at.max(s.0);
        while let Some(i) = find(&raw[..s.1], b"<a ", p) {
            let Some(e) = raw[i..s.1].iter().position(|&c| c == b'>').map(|k| i + k) else { break };
            let close = find(&raw[..s.1], b"</a", e).unwrap_or(s.1);
            p = close;
            let Some(n) = attr(&raw[i + 2..e], b"filepos").and_then(num) else { continue };
            let mut tag = false;
            let l: Vec<u8> = raw[(e + 1).min(close)..close].iter().copied().filter(|&c| { if c == b'<' { tag = true; } let x = !tag; if c == b'>' { tag = false; } x }).collect();
            let l = plain(&h.text(&l));
            if !l.is_empty() && (n as usize) < raw.len() { let (f, id) = href(n as usize); o.toc.push((l, f, id, 0)); }
        }
    }
}
/// <guide> の <reference type="toc" filepos=…>
fn guide_toc(raw: &[u8]) -> Option<usize> {
    let mut p = 0;
    while let Some(i) = find(raw, b"<reference", p) {
        let e = raw[i..].iter().position(|&c| c == b'>').map(|k| i + k)?;
        let t = &raw[i + 10..e];
        if attr(t, b"type").is_some_and(|v| v.eq_ignore_ascii_case(b"toc")) { return attr(t, b"filepos").and_then(num).map(|n| n as usize).filter(|&n| n < raw.len()); }
        p = e;
    }
    None
}
/// 索引 (NCX) を親子の順にたどる。印 4 は深さ、21 は親の番号
fn tree(es: &[Entry], f: &mut dyn FnMut(&Entry, u32) -> Option<()>) {
    let mut kids: HashMap<u32, Vec<usize>> = HashMap::new();
    let mut top = Vec::new();
    for (i, e) in es.iter().enumerate() { match e.tag(21, 0) { Some(p) if (p as usize) < es.len() && p as usize != i => kids.entry(p).or_default().push(i), _ => top.push(i) } }
    let mut seen = vec![false; es.len()];
    let mut st: Vec<(usize, u32)> = top.into_iter().rev().map(|i| (i, 0)).collect();
    while let Some((i, d)) = st.pop() {
        if std::mem::replace(&mut seen[i], true) { continue; }
        f(&es[i], d);
        if let Some(k) = kids.get(&(i as u32)) { st.extend(k.iter().rev().map(|&k| (k, d + 1))); }
    }
}

// ---- KF8 ------------------------------------------------------------------------------------------------------
fn base32(b: &[u8]) -> Option<usize> { usize::from_str_radix(std::str::from_utf8(b).ok()?, 32).ok() }
struct Kf8<'a> { flows: Vec<&'a [u8]>, flow_names: HashMap<usize, Option<String>>, frags: Vec<(usize, usize)>, secs: Vec<Vec<u8>>, ids: HashMap<(usize, usize), String> }
impl Kf8<'_> {
    /// 部品の中の kindle: の参照を、本の中の名前に替える。深さは CSS・SVG の入れ子のため
    fn refs(&mut self, h: &Head, b: &[u8], o: &mut Out, res: &mut Res, depth: u32) -> Vec<u8> {
        let mut out = Vec::with_capacity(b.len());
        let mut p = 0;
        while let Some(i) = find(b, b"kindle:", p) {
            let e = b[i..].iter().position(|c| matches!(c, b'"' | b'\'' | b')' | b'>' | b'<' | b' ' | b'\n')).map_or(b.len(), |k| i + k);
            let u = &b[i + 7..e];
            let f: Vec<&[u8]> = u.split(|&c| c == b':' || c == b'?').collect();
            let id = f.get(1).copied().unwrap_or(b"");
            let mut to = None;
            if f[0].eq_ignore_ascii_case(b"embed") { to = base32(id).and_then(|n| res.path(o, n as u32)); }
            else if f[0].eq_ignore_ascii_case(b"flow") && let Some(n) = base32(id) {
                let svg = find(u, b"svg", 0).is_some();
                // 画像として貼った SVG: タグごと SVG の中身に替える (blob: の SVG の中からは、ほかの画像を読めないため)
                let ts = b[..i].iter().rposition(|&c| c == b'<');
                if svg && depth < 3 && let Some(ts) = ts && b[ts..].len() > 4 && b[ts + 1..ts + 4].eq_ignore_ascii_case(b"img") && ts >= p && let Some(te) = b[i..].iter().position(|&c| c == b'>') && let Some(&s) = self.flows.get(n) {
                    out.extend_from_slice(&b[p..ts]);
                    let s0 = find(s, b"<svg", 0).unwrap_or(0);
                    let v = self.refs(h, &s[s0..], o, res, depth + 1);
                    out.extend(v);
                    p = i + te + 1;
                    continue;
                }
                to = self.flow(h, n, svg, o, res, depth);
            } else if f[0].eq_ignore_ascii_case(b"pos") && f.len() >= 5 {
                to = base32(f[2]).zip(base32(f[4])).and_then(|(fid, off)| self.target(fid, off)).map(|(f, id)| format!("{f}#{id}"));
            }
            out.extend_from_slice(&b[p..i]);
            out.extend_from_slice(to.as_deref().unwrap_or("kindle-missing").as_bytes());
            p = e;
        }
        out.extend_from_slice(&b[p..]);
        out
    }
    fn flow(&mut self, h: &Head, n: usize, svg: bool, o: &mut Out, res: &mut Res, depth: u32) -> Option<String> {   // CSS などの部品
        if let Some(x) = self.flow_names.get(&n) { return x.clone(); }
        let &b = self.flows.get(n).filter(|_| n > 0 && depth < 8)?;
        let name = format!("flow{n}.{}", if svg { "svg" } else { "css" });
        self.flow_names.insert(n, Some(name.clone()));
        let v = self.refs(h, b, o, res, depth + 1);
        o.add(name.clone(), if svg { "image/svg+xml" } else { "text/css" }, h.text(&v).as_bytes());
        Some(name)
    }
    /// 断片 fid の off バイト目の行き先 (章のファイルと id)
    fn target(&self, fid: usize, off: usize) -> Option<(String, String)> {
        let &(sec, _) = self.frags.get(fid)?;
        Some((format!("part{}.html", sec + 1), self.ids.get(&(fid, off)).cloned().unwrap_or_default()))
    }
}
/// XML の宣言を外す (字はもう UTF-8 に直したので、宣言の文字コードで読み直されないように)
fn undeclare(s: &str) -> &str { let t = s.trim_start_matches(['\u{FEFF}', ' ', '\r', '\n']); if t.starts_with("<?xml") { t.find("?>").map_or(t, |i| &t[i + 2..]) } else { t } }
fn kf8(h: &Head, r: &Recs, raw: &[u8], o: &mut Out, res: &mut Res) -> bool {   // KF8 の本文を部品に分けて組み立てる
    let fd = r.get(h.fdst as usize);
    let mut flows: Vec<&[u8]> = if fd.starts_with(b"FDST") { (0..(be32(fd, 8) as usize).min(fd.len() / 8)).map(|i| cut(raw, be32(fd, 12 + i * 8) as usize, be32(fd, 16 + i * 8) as usize)).collect() } else { Vec::new() };
    if flows.is_empty() { flows.push(raw); }
    let (Some((sk, _)), fr) = (index(r, h.skel as usize), index(r, h.frag as usize)) else { return false };
    let fr = fr.map_or_default(|x| x.0);
    let mut k = Kf8 { flows, flow_names: HashMap::new(), frags: Vec::new(), secs: Vec::new(), ids: HashMap::new() };
    let text = k.flows[0];
    let mut next = 0;
    for (si, s) in sk.iter().enumerate() {
        let (n, off, len) = (s.tag(1, 0).unwrap_or(0) as usize, s.tag(6, 0).unwrap_or(0) as usize, s.tag(6, 1).unwrap_or(0) as usize);
        let mut b = cut(text, off, off.saturating_add(len)).to_vec();
        let mut at = off.saturating_add(len);   // 断片は骨組みのすぐ後ろに順に並ぶ
        let first = k.frags.len();
        for e in fr.iter().skip(next).take(n) {
            let l = e.tag(6, 1).unwrap_or(0) as usize;
            let ins = std::str::from_utf8(&e.name).ok().and_then(|x| x.trim_end_matches('\0').parse::<usize>().ok()).unwrap_or(off).saturating_sub(off).min(b.len());
            let part = cut(text, at, at.saturating_add(l));
            for x in &mut k.frags[first..] { if x.1 >= ins { x.1 += part.len(); } }   // 前に入れた断片より前に入るとき
            b.splice(ins..ins, part.iter().copied());
            k.frags.push((si, ins));
            at = at.saturating_add(l);
        }
        next = next.saturating_add(n);
        k.secs.push(b);
    }
    // 行き先を集める (本文の中のリンクと目次)
    let ncx = (h.ncx != NONE).then(|| index(r, h.ncx as usize)).flatten();
    let mut want: Vec<(usize, usize)> = ncx.iter().flat_map(|x| x.0.iter()).filter_map(|e| Some((e.tag(6, 0)? as usize, e.tag(6, 1).unwrap_or(0) as usize))).collect();
    for b in &k.secs {
        let mut p = 0;
        while let Some(i) = find(b, b"kindle:pos:fid:", p) {
            p = i + 15;
            if b.get(p + 4..p + 9) == Some(b":off:") && let Some(x) = base32(cut(b, p, p + 4)).zip(base32(cut(b, p + 9, p + 19))) { want.push(x); }
        }
    }
    want.sort(); want.dedup();
    let mut ins: Vec<BTreeMap<usize, Vec<u8>>> = vec![BTreeMap::new(); k.secs.len()];
    let mut made: HashMap<(usize, usize), String> = HashMap::new();   // 章と差し込む位置 → 付けた id (同じ要素に 2 つは付けない)
    for (fid, off) in want {
        let Some(&(sec, start)) = k.frags.get(fid) else { continue };
        if off == 0 && start == 0 { continue; }
        let (at, x, id) = anchor(&k.secs[sec], start + off, &format!("kp{fid}-{off}"));
        let id = if x.is_empty() { id } else { made.entry((sec, at)).or_insert_with(|| { ins[sec].insert(at, x); id }).clone() };
        k.ids.insert((fid, off), id);
    }
    let (fixed, size) = (h.exs(122) == "true", h.exs(126));
    let size = size.split_once('x').and_then(|(w, h)| Some((w.trim().parse::<u32>().ok()?, h.trim().parse::<u32>().ok()?)));
    for i in 0..k.secs.len() {
        let b = std::mem::take(&mut k.secs[i]);
        let mut b = splice(&b, 0, b.len(), &ins[i]);
        if fixed && find(&b, b"name=\"viewport\"", 0).is_none() && let Some((w, hh)) = size && let Some(p) = find(&b, b"<head", 0).and_then(|p| b[p..].iter().position(|&c| c == b'>').map(|q| p + q + 1)) {
            b.splice(p..p, format!("<meta name=\"viewport\" content=\"width={w}, height={hh}\"/>").into_bytes());
        }
        let v = k.refs(h, &b, o, res, 0);
        let path = format!("part{}.html", i + 1);
        o.add(path.clone(), "application/xhtml+xml", undeclare(&h.text(&v).replace('\0', "")).as_bytes());
        o.spine.push((path, fixed));
    }
    if let Some((es, names)) = ncx {
        tree(&es, &mut |e, d| { let l = plain(&h.text(names.get(&e.tag(3, 0)?)?)); let (f, id) = k.target(e.tag(6, 0)? as usize, e.tag(6, 1).unwrap_or(0) as usize)?; o.toc.push((l, f, id, d)); Some(()) });
    }
    !o.spine.is_empty()
}

/// ただの文字の PalmDOC: 空行と改行で段落に。HTML のタグがあれば HTML として
fn palm_text(h: &Head, raw: &[u8], o: &mut Out) {
    let t = h.text(raw).replace('\0', "");
    let html = if find(raw, b"<p", 0).is_some() || find(raw, b"<html", 0).is_some() || find(raw, b"<br", 0).is_some() { vec![t] } else {
        let mut v = Vec::new();
        let mut s = String::new();
        for l in t.split('\n') { let l = l.trim_end_matches('\r'); s.push_str(&if l.is_empty() { "<p><br></p>\n".to_string() } else { format!("<p>{}</p>\n", esc(l)) }); if s.len() > 200_000 { v.push(std::mem::take(&mut s)); } }
        if !s.is_empty() || v.is_empty() { v.push(s); }
        v
    };
    for (i, x) in html.iter().enumerate() { let p = format!("sec{}.html", i + 1); o.add(p.clone(), "text/html", x.as_bytes()); o.spine.push((p, false)); }
}

/// 本を読む。Err は断る理由 (drm・broken・compression・replica)
fn read(b: &[u8]) -> Result<(String, Vec<u8>), &'static str> {
    let r = Recs::new(b).ok_or("broken")?;
    let h0 = head(r.get(0));
    if h0.enc != 0 { return Err("drm"); }
    let first = h0.res;
    let (mut h, mut base) = (h0, 0);
    if h.mobi && h.version < 8 && let Some(k) = h.exn(121).map(|k| k as usize) && k > 0 && k < r.len() {
        let k8 = head(r.get(k));
        if k8.mobi && k8.version >= 8 && k8.enc == 0 { h = k8; base = k; }
    }
    // KF8 の部の記録は、その見出しから数える
    let rr = Recs { off: r.off[base..].to_vec(), data: r.data };
    let mut huff = match h.comp { 1 | 2 => None, 17480 => Some(Huff::new(&rr, h.huff, h.nhuff).ok_or("broken")?), _ => return Err("compression") };
    let mut raw = Vec::new();
    for i in 1..=h.ntext.min(rr.len().saturating_sub(1)) {
        let t = rr.get(i);
        let t = &t[..trim(t, h.trail)];
        match (&mut huff, h.comp) { (Some(x), _) => { let v = x.unpack(t, 0); raw.extend(v); } (_, 2) => palmdoc(t, &mut raw), _ => raw.extend_from_slice(t) }
        if raw.len() > TEXT_MAX { return Err("large"); }
    }
    if raw.starts_with(b"%MOP") { return Err("replica"); }
    if raw.is_empty() { return Err("broken"); }
    let mut o = Out::default();
    let mut res = Res { r: &r, base: first, names: HashMap::new() };
    let is8 = h.version >= 8;
    if !h.mobi { palm_text(&h, &raw, &mut o); }
    else if is8 { if !kf8(&h, &rr, &raw, &mut o, &mut res) { return Err("broken"); } }
    else { mobi6(&h, &rr, &raw, &mut o, &mut res); }
    let cover = h.exn(201).or_else(|| h.exn(202)).and_then(|n| res.path(&mut o, n.checked_add(1)?)).unwrap_or_default();
    let title = { let t = h.exs(503); if t.is_empty() { plain(&h.text(&h.title)) } else { t } };
    let who: Vec<String> = h.exth.get(&100).into_iter().flatten().map(|a| js(&plain(&h.text(a)))).collect();
    let size = o.parts.iter().map(|p| format!("[{},{},{},{},{}]", js(&p.path), js(p.kind), p.rec, p.at, p.len)).collect::<Vec<_>>().join(",");
    let json = format!("{{\"kind\":{},\"title\":{},\"creators\":[{}],\"publisher\":{},\"date\":{},\"language\":{},\"writing\":{},\"rtl\":{},\"fixed\":{},\"cover\":{},\"parts\":[{}],\"spine\":[{}],\"toc\":[{}]}}",
        js(if !h.mobi { "PalmDOC" } else if is8 { "KF8" } else { "MOBI" }), js(&title), who.join(","), js(&h.exs(101)), js(&h.exs(106)), js(&h.exs(524)), js(&h.exs(525)), h.exs(527) == "rtl", is8 && h.exs(122) == "true", js(&cover), size,
        o.spine.iter().map(|s| format!("[{},{}]", js(&s.0), s.1)).collect::<Vec<_>>().join(","),
        o.toc.iter().map(|t| format!("[{},{},{},{}]", js(&t.0), js(&t.1), js(&t.2), t.3)).collect::<Vec<_>>().join(","));
    Ok((json, o.blob))
}

/// 本を開く。0 = できた (RESULT に JSON の長さ u32 LE・JSON・部品のバイト列)、1 = 開けない (RESULT に理由の語)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mobi_book(p: *const u8, len: usize) -> i32 { unsafe {
    match read(crate::bytes(p, len)) {
        Ok((j, blob)) => { let mut v = (j.len() as u32).to_le_bytes().to_vec(); v.extend_from_slice(j.as_bytes()); v.extend(blob); set_result(v); 0 }
        Err(e) => { set_result(e.as_bytes().to_vec()); 1 }
    }
}}
