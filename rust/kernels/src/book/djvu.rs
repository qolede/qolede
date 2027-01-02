// 【追加 0.12341】DjVu の文書 (.djvu・.djv) の読み: 器 (IFF85 の FORM)、ページの目次 (DIRM)、共有の辞書 (INCL)、
// 白黒の文字・前景の色・背景の写真の重ね合わせ、文字の層 (TXTa・TXTz)。圧縮の復号は djvu_codec.rs。
// 文書ごとに openKernels で起こした部品で使う (開いた文書を DOC に持つ)。呼ぶ所は src/app/formats/djvu/djvu-read.ts。
use crate::book::djvu_codec::*;
use crate::{bytes, set_result, text_clear, text_push};
use std::collections::HashMap;
use std::rc::Rc;

type Range = std::ops::Range<usize>;
struct Page { form: Range, iw: bool, w: usize, h: usize, dpi: u32, gamma: f64, turn: u32, title: String }   // 1 ページ分の情報 (FORM の範囲、背景の絵だけのページか、大きさ・解像度・ガンマ・回転・題)
struct Doc { d: &'static [u8], pages: Vec<Page>, files: HashMap<Vec<u8>, usize>, dicts: HashMap<usize, Rc<Dict>> }
static mut DOC: Option<Doc> = None;

fn be(d: &[u8], at: usize, n: usize) -> usize { (0..n).fold(0, |v, i| (v << 8) | d.get(at + i).copied().unwrap_or(0) as usize) }   // n バイトの数 (上の桁が先)
/// at にある塊の (名前 4 字, 中身の範囲, 次の塊の位置)。長さがファイルの終わりを越えるときは終わりまで
fn chunk(d: &[u8], at: usize, end: usize) -> Option<([u8; 4], Range, usize)> {
    if at.saturating_add(8) > end { return None; }
    let from = at + 8;
    let to = from.saturating_add(be(d, at + 4, 4)).min(end);
    Some(([d[at], d[at + 1], d[at + 2], d[at + 3]], from..to, to + (to & 1)))   // 塊は偶数の位置から始まる
}
/// FORM の中の塊の並び (FORM の種類の 4 字は飛ばす)
fn chunks(d: &[u8], form: &Range) -> Vec<([u8; 4], Range)> {
    let mut v = Vec::new();
    let mut at = form.start + 4;
    while let Some((id, r, next)) = chunk(d, at, form.end) { v.push((id, r)); at = next; }
    v
}
/// at にある FORM の (種類, 範囲)。前に "AT&T" が付いていてもよい
fn form_at(d: &[u8], at: usize) -> Option<([u8; 4], Range)> {
    let at = if d.get(at..at + 4) == Some(b"AT&T") { at + 4 } else { at };
    let (id, r, _) = chunk(d, at, d.len())?;
    if &id != b"FORM" || r.len() < 4 { return None; }
    Some((d[r.start..r.start + 4].try_into().ok()?, r))
}
/// ページの大きさなど (INFO か、IW44 だけの写真の見出し) を読む
fn page_of(d: &[u8], at: usize, title: String) -> Page {
    let mut p = Page { form: at..at, iw: false, w: 0, h: 0, dpi: 300, gamma: 2.2, turn: 0, title };
    let Some((kind, form)) = form_at(d, at) else { return p; };   // 壊れたページは大きさ 0 のまま (開いたときに知らせる)
    p.form = form.clone();
    p.iw = matches!(&kind, b"PM44" | b"BM44");
    for (id, r) in chunks(d, &form) {
        let c = &d[r];
        if p.iw && matches!(&id, b"PM44" | b"BM44") && c.len() >= 8 {
            (p.w, p.h, p.dpi) = (be(c, 4, 2), be(c, 6, 2), 100);
            break;
        }
        if &id == b"INFO" && c.len() >= 5 {
            (p.w, p.h) = (be(c, 0, 2), be(c, 2, 2));
            if c.len() >= 8 && c[7] != 0xff { p.dpi = c[6] as u32 | (c[7] as u32) << 8; }
            if !(25..=6000).contains(&p.dpi) { p.dpi = 300; }
            if c.len() >= 9 { p.gamma = (c[8] as f64 * 0.1).clamp(0.3, 5.0); }
            // 向き: 左回りの 90 度の数
            if c.len() >= 10 { p.turn = match c[9] & 7 { 6 => 1, 2 => 2, 5 => 3, _ => 0 }; }
            break;
        }
    }
    p
}
fn open(d: &'static [u8]) -> R<Doc> {   // ファイル全体からページと共有の部品を調べる
    let Some((kind, form)) = form_at(d, 0) else { return bad("DjVu の先頭の印がありません"); };
    let mut doc = Doc { d, pages: Vec::new(), files: HashMap::new(), dicts: HashMap::new() };
    if &kind != b"DJVM" {
        if !matches!(&kind, b"DJVU" | b"PM44" | b"BM44") { return bad("ページのない DjVu です"); }
        doc.pages.push(page_of(d, 0, String::new()));
        return Ok(doc);
    }
    let Some((_, dir)) = chunks(d, &form).into_iter().find(|(id, _)| id == b"DIRM") else { return bad("ページの目次 (DIRM) がありません"); };
    let c = &d[dir];
    if c.len() < 3 { return bad("ページの目次 (DIRM) が壊れています"); }
    let (ver, bundled, n) = (c[0] & 0x7f, c[0] & 0x80 != 0, be(c, 1, 2));
    if ver > 1 { return bad("ページの目次 (DIRM) の版に対応していません"); }
    if !bundled { return Err("INDIRECT".into()); }   // ページが別々のファイルにある作り
    let one = if ver == 0 { 7 } else { 4 };   // 部品ごとの位置 (と、古い版では大きさ)
    let Some(packed) = c.get(3 + n * one..) else { return bad("ページの目次 (DIRM) が壊れています"); };
    let t = bzz(packed, 16 << 20)?;
    let flags_at = if ver == 0 { 0 } else { n * 3 };
    let mut names = t.get(flags_at + n..).unwrap_or(&[]).split(|&b| b == 0);
    for i in 0..n {
        let at = be(c, 3 + i * one, 4);
        let f = t.get(flags_at + i).copied().unwrap_or(0);
        let (page, has_name, has_title) = if ver == 0 { (f & 1 != 0, f & 2 != 0, f & 4 != 0) } else { (f & 0x3f == 1, f & 0x80 != 0, f & 0x40 != 0) };
        let id = names.next().unwrap_or(&[]).to_vec();
        if has_name { names.next(); }
        let title = if has_title { String::from_utf8_lossy(names.next().unwrap_or(&[])).into_owned() } else { String::new() };
        if page { doc.pages.push(page_of(d, at, title)); }
        doc.files.insert(id, at);
    }
    if doc.pages.is_empty() { return bad("ページがありません"); }
    Ok(doc)
}

/// 1 ページの材料
#[derive(Default)]
struct Layers { mask: Option<Jb2>, bg44: Option<Iw44>, fg44: Option<Iw44>, bgjp: Option<Range>, fgjp: Option<Range>, colors: Option<Colors>, text: Option<(Range, bool)>, included: u32 }
struct Colors { pal: Vec<[u8; 3]>, of: Vec<u16> }   // 前景の色の表と、置いた形ごとの色の番号

impl Doc {
    fn include(&self, r: &Range) -> Option<Range> {   // INCL の名前から、共有の部品の FORM
        let s = &self.d[r.clone()];
        let s = s.trim_ascii_end();
        let s = s.split(|&b| b == 0).next().unwrap_or(s);
        Some(form_at(self.d, *self.files.get(s)?)?.1)
    }
    fn dict(&mut self, form: &Range, depth: u32, included: &mut u32) -> R<Option<Rc<Dict>>> {   // FORM の中 (か、その INCL の先) の共有の辞書
        if let Some(x) = self.dicts.get(&form.start) { return Ok(Some(x.clone())); }
        if depth > 8 { return bad("共有の辞書が入れ子になりすぎています"); }
        let mut found = None;
        for (id, r) in chunks(self.d, form) {
            if &id == b"INCL" { if *included < 64 && let Some(f) = self.include(&r) { *included += 1; if let Some(x) = self.dict(&f, depth + 1, included)? { found = Some(x); } } }   /* 【追加】取り込みは合わせて 64 回まで (自分を何度も取り込むと呼び出しが指数で増えた) */
            else if &id == b"Djbz" { found = Some(Rc::new(jb2(&self.d[r], false, found)?.dict)); }
        }
        if let Some(x) = &found {
            if self.dicts.len() >= 4 { self.dicts.clear(); }   // 続くページは同じ辞書を使うことが多いので、少しだけ覚える
            self.dicts.insert(form.start, x.clone());
        }
        Ok(found)
    }
    fn layers(&mut self, form: &Range, iw: bool, to: &mut Layers, pixels: bool, depth: u32) -> R<()> {   // ページ (と INCL の先) の塊を読む。pixels が偽なら文字だけ
        let d = self.d;
        for (id, r) in chunks(d, form) {
            match &id {
                b"INCL" if depth < 8 && to.included < 1000 => if let Some(f) = self.include(&r) { to.included += 1; self.layers(&f, false, to, pixels, depth + 1)?; },   // 【変更 0.14101】取り込みは合わせて 1000 回まで (自分を何度も取り込む壊れた文書で終わらなくなっていた)
                b"TXTa" | b"TXTz" if to.text.is_none() => to.text = Some((r, id[3] == b'z')),
                _ if !pixels => {}
                b"Sjbz" if to.mask.is_none() => { let base = self.dict(form, 0, &mut 0)?; to.mask = Some(jb2(&d[r], true, base)?); }
                b"Smmr" if to.mask.is_none() => to.mask = Some(mmr(&d[r])?),
                b"BG44" => to.bg44.get_or_insert_default().chunk(&d[r])?,
                b"PM44" | b"BM44" if iw => to.bg44.get_or_insert_default().chunk(&d[r])?,
                b"FG44" => to.fg44.get_or_insert_default().chunk(&d[r])?,
                b"BGjp" => to.bgjp = Some(r),
                b"FGjp" => to.fgjp = Some(r),
                b"FGbz" => to.colors = Some(colors(&d[r])?),
                _ => {}
            }
        }
        Ok(())
    }
}
fn colors(c: &[u8]) -> R<Colors> {   // FGbz: 色の表と、形ごとの番号
    if c.len() < 3 || c[0] & 0x7f != 0 { return bad("前景の色の表が壊れています"); }
    let n = be(c, 1, 2);
    let Some(p) = c.get(3..3 + n * 3) else { return bad("前景の色の表が壊れています"); };
    let pal = p.as_chunks::<3>().0.iter().map(|b| [b[2], b[1], b[0]]).collect();   // 青・緑・赤の順
    let mut of = Vec::new();
    if c[0] & 0x80 != 0 {
        let m = be(c, 3 + n * 3, 3);
        let t = bzz(c.get(6 + n * 3..).unwrap_or(&[]), (m * 2).max(1 << 16))?;
        of = t.as_chunks::<2>().0.iter().take(m).map(|b| u16::from_be_bytes(*b)).collect();
    }
    Ok(Colors { pal, of })
}
/// Smmr: ファクシミリの G4 (MMR) の白黒の絵を、1 つの大きな形にする
fn mmr(c: &[u8]) -> R<Jb2> {
    if c.len() < 8 || &c[..3] != b"MMR" || c[3] & 0xfc != 0 { return bad("MMR の絵の見出しが壊れています"); }
    let (invert, strips, w, h) = (c[3] & 1, c[3] & 2 != 0, be(c, 4, 2), be(c, 6, 2));
    if w == 0 || h == 0 || w * h > MMR_PIXELS { return bad("MMR の絵の大きさが正しくありません"); }
    let mut px = vec![0u8; w * h];
    let per = if strips { be(c, 8, 2).max(1) } else { h };
    let (mut at, mut y0) = (if strips { 10 } else { 8 }, 0);
    while y0 < h && at < c.len() {
        let rows = per.min(h - y0);
        let part = if strips { let n = be(c, at, 4); at += 4; let e = at.saturating_add(n).min(c.len()); let p = c.get(at..e).unwrap_or(&[]); at = e; p } else { let p = &c[at..]; at = c.len(); p };
        let (runs, n) = crate::image::tiff_unpack::ccitt_rows(part, w as i32, rows as i32, 4, 0, 0);
        let mut i = 0;
        for y in 0..n as usize {
            let k = runs[i] as usize;
            let ch = &runs[i + 1..i + 1 + k];
            i += 1 + k;
            let row = &mut px[(h - 1 - y0 - y) * w..][..w];
            if invert != 0 { row.fill(1); }
            for p in ch.chunks(2) {
                let (a, b) = (p[0].clamp(0, w as i32) as usize, p.get(1).map_or(w, |&b| b.clamp(0, w as i32) as usize));
                if a < b { row[a..b].fill(1 - invert); }
            }
        }
        y0 += rows;
    }
    Ok(Jb2 { w, h, dict: Dict::one(Shape { w, h, px }), blits: vec![Blit { shape: 0, left: 0, bottom: 0 }] })
}
const MMR_PIXELS: usize = 200_000_000;   // 白黒の面の画素の上限 (壊れたファイルでメモリーを使い切らない)
fn jpeg(d: &[u8]) -> R<Pixmap> {   // BGjp・FGjp: JPEG の絵
    let st = unsafe { crate::image::jpeg::jpeg_rgba(d.as_ptr(), d.len(), 1e8, 0, 0) };
    let out = unsafe { std::mem::take(&mut *(&raw mut crate::RESULT)) };
    if st != 0 { return Err(String::from_utf8_lossy(&out).into_owned()); }
    let (w, h) = unsafe { let f = &*(&raw const crate::OUT_F64); (f[0] as usize, f[1] as usize) };
    let px = out.chunks_exact((w * 4).max(4)).rev().flat_map(|r| r.as_chunks::<4>().0.iter().map(|p| [p[0], p[1], p[2]])).collect();   // 行を下から上に
    Ok(Pixmap { w, h, px })
}

// ── 拡大・縮小 ───────────────────────────────────────────────────────
/// 出力の画素ごとの入力の位置 (16 分の 1 画素)。入力 num 画素が出力 den 画素にあたる
fn coords(inmax: usize, outmax: usize, num: usize, den: usize) -> Vec<i32> {
    let (len, out) = (num as i64 * 16, den as i64);
    let (mut y, mut z) = ((len + out) / (2 * out) - 8, out / 2);
    let lim = (inmax as i64 - 1) * 16;
    (0..outmax).map(|_| {
        let c = y.min(lim);
        z += len;
        y += z / out;
        z %= out;
        c as i32
    }).collect()
}
/// src を ow × oh に直す。縮尺は out/in (倍率 = to ÷ from)。2 倍より縮めるときは先に平均で縮め、残りを間の値で補う
fn scale(src: &Pixmap, ow: usize, oh: usize, to: usize, from: usize) -> Pixmap {
    let (mut num, mut shift) = (to, 0);
    while num * 2 < from { num *= 2; shift += 1; }
    let half;
    let s = if shift > 0 { half = shrink(src, 1 << shift); &half } else { src };
    if s.w == 0 || s.h == 0 { return Pixmap::default(); }
    let (hc, vc) = (coords(s.w, ow, from, num), coords(s.h, oh, from, num));
    let mix = |a: [u8; 3], b: [u8; 3], f: i32| -> [u8; 3] { std::array::from_fn(|i| (a[i] as i32 + (((b[i] as i32 - a[i] as i32) * f + 8) >> 4)) as u8) };
    let clamp = |v: i32, n: usize| v.clamp(0, n as i32 - 1) as usize;
    let mut px = Vec::with_capacity(ow * oh);
    let mut line = vec![[0u8; 3]; s.w];
    for &v in &vc {
        let (a, b) = (clamp(v >> 4, s.h) * s.w, clamp((v >> 4) + 1, s.h) * s.w);
        let (ra, rb) = (&s.px[a..a + s.w], &s.px[b..b + s.w]);
        for (l, (&p, &q)) in line.iter_mut().zip(ra.iter().zip(rb)) { *l = mix(p, q, v & 15); }
        for &c in &hc { px.push(mix(line[clamp(c >> 4, s.w)], line[clamp((c >> 4) + 1, s.w)], c & 15)); }
    }
    Pixmap { w: ow, h: oh, px }
}
fn shrink(src: &Pixmap, k: usize) -> Pixmap {   // k × k 画素の平均で縮める
    let (w, h) = (src.w.div_ceil(k), src.h.div_ceil(k));
    let mut px = Vec::with_capacity(w * h);
    for y in 0..h {
        for x in 0..w {
            let mut t = [0u32; 4];
            for yy in y * k..((y + 1) * k).min(src.h) {
                for p in &src.px[yy * src.w + x * k..yy * src.w + ((x + 1) * k).min(src.w)] { for i in 0..3 { t[i] += p[i] as u32; } t[3] += 1; }
            }
            px.push(std::array::from_fn(|i| ((t[i] + t[3] / 2) / t[3]) as u8));
        }
    }
    Pixmap { w, h, px }
}
/// 絵がページの何分の 1 の細かさか (1〜12)
fn reduction(w: usize, h: usize, rw: usize, rh: usize) -> Option<usize> { (1..=12).find(|&r| w.div_ceil(r) == rw && h.div_ceil(r) == rh) }

// ── 重ね合わせ ───────────────────────────────────────────────────────
/// ページを 1/sub の大きさで描く。戻り値は (幅, 高さ, RGBA)。行は上から下
fn render(doc: &mut Doc, page: usize, max_side: f64, max_pixels: f64) -> R<(usize, usize, Vec<u8>)> {
    let Some(p) = doc.pages.get(page) else { return bad("ページの番号が範囲の外です"); };
    let (form, iw, w, h, gamma, turn) = (p.form.clone(), p.iw, p.w, p.h, p.gamma, p.turn);
    if w == 0 || h == 0 { return bad("ページの大きさが読めません"); }
    // 縮める割合: 画素の上限に収まり、max_side があればそれを下回らない範囲で一番小さく
    let mut sub = 1;
    while sub < 15 && (w.div_ceil(sub) * h.div_ceil(sub)) as f64 > max_pixels { sub += 1; }
    if max_side > 0.0 { while sub < 12 && w.max(h).div_ceil(sub + 1) as f64 >= max_side { sub += 1; } }
    let mut l = Layers::default();
    doc.layers(&form, iw, &mut l, true, 0)?;
    let (ow, oh) = (w.div_ceil(sub), h.div_ceil(sub));
    let fix: Vec<u8> = {   // 画面のガンマ (2.2) に合わせる表
        let g = (2.2 / gamma).clamp(0.1, 10.0);
        if g > 0.999 && g < 1.001 { (0..=255).collect() } else { (0..256).map(|i| ((i as f64 / 255.0).powf(1.0 / g) * 255.0 + 0.5) as u8).collect() }
    };
    let fixed = |c: [u8; 3]| c.map(|v| fix[v as usize]);
    // 背景
    let mut out = Pixmap { w: ow, h: oh, px: Vec::new() };
    let mut has_bg = false;
    let bg = if let Some(b) = &l.bg44 {
        let red = reduction(w, h, b.w, b.h).ok_or("背景の絵の大きさがページと合いません")?;
        let po2 = [16, 8, 4, 2, 1].into_iter().find(|&k| sub >= k * red).unwrap_or(1);
        let m = b.pixmap(po2);
        Some(if sub == red * po2 { m } else { scale(&m, ow, oh, red * po2, sub) })
    } else if let Some(r) = &l.bgjp {
        let m = jpeg(&doc.d[r.clone()])?;
        let red = reduction(w, h, m.w, m.h).ok_or("背景の絵の大きさがページと合いません")?;
        Some(if sub == red { m } else { scale(&m, ow, oh, red, sub) })
    } else { None };
    l.bg44 = None;
    if let Some(mut m) = bg && m.px.len() == ow * oh {
        for c in &mut m.px { *c = fixed(*c); }
        out.px = m.px;
        has_bg = true;
    }
    if !has_bg { out.px = vec![[255; 3]; ow * oh]; }
    // 前景
    if let Some(mask) = &l.mask {
        let full = (sub * sub) as u32;
        let fg = if l.colors.is_some() { None } else if let Some(f) = &l.fg44 { Some(f.pixmap(1)) } else if let Some(r) = &l.fgjp { Some(jpeg(&doc.d[r.clone()])?) } else { None };
        if let Some(cs) = &l.colors {
            // 形ごとに色が決まっている: 色の量を画素ごとに足してから背景に重ねる
            let pal: Vec<[u8; 3]> = cs.pal.iter().map(|&c| fixed(c)).collect();
            let color = |i: usize| pal.get(cs.of.get(i).copied().unwrap_or(0) as usize).copied().unwrap_or([0; 3]);
            if sub == 1 { cover(mask, 1, ow, oh, |at, i, _| out.px[at] = color(i)); }
            else {
                let mut acc = vec![[0u16; 4]; ow * oh];
                cover(mask, sub, ow, oh, |at, i, n| {
                    let (a, c) = (&mut acc[at], color(i));
                    for k in 0..3 { a[k] = a[k].saturating_add(c[k] as u16 * n as u16); }
                    a[3] = a[3].saturating_add(n as u16);
                });
                for (o, a) in out.px.iter_mut().zip(&acc) {
                    let n = a[3] as u32;
                    if n == 0 { continue; }
                    let all = full.max(n);
                    *o = std::array::from_fn(|k| ((o[k] as u32 * (all - n) + a[k] as u32 + all / 2) / all) as u8);
                }
            }
        } else {
            let mut cov = vec![0u8; ow * oh];
            cover(mask, sub, ow, oh, |at, _, n| cov[at] = cov[at].saturating_add(n as u8));
            // 前景の絵は出力の画素の整数倍に直してから、当たる画素の色を使う
            let mut fg = fg;
            let mut mul = 1;
            if let Some(f) = &fg {
                let red = reduction(w, h, f.w, f.h).ok_or("前景の絵の大きさがページと合いません")?;
                mul = (red / sub).max(1);
                let want = mul * sub;
                if red != want { fg = Some(scale(f, (f.w * red).div_ceil(want), (f.h * red).div_ceil(want), red, want)); }
            }
            let level: Vec<u32> = (0..=full).map(|n| 0x10000 * n / full).collect();
            for y in 0..oh {
                for x in 0..ow {
                    let n = cov[y * ow + x] as u32;
                    if n == 0 { continue; }
                    let c = fg.as_ref().map_or([0; 3], |f| fixed(f.px[(y / mul).min(f.h - 1) * f.w + (x / mul).min(f.w - 1)]));
                    let o = &mut out.px[y * ow + x];
                    *o = if n >= full { c } else { std::array::from_fn(|k| (o[k] as i32 - (((o[k] as i32 - c[k] as i32) as i64 * level[n as usize] as i64) >> 16) as i32) as u8) };
                }
            }
        }
    } else if !has_bg { return bad("ページに描く絵がありません"); }
    // 上から下の RGBA に。向きが付いていれば回す
    let (rw, rh) = if turn & 1 == 1 { (oh, ow) } else { (ow, oh) };
    let mut rgba = Vec::with_capacity(rw * rh * 4);
    for y in 0..rh {
        for x in 0..rw {
            let c = out.px[match turn {   // (x, y) = 回した後の上から下の位置。out は下から上
                1 => (oh - 1 - x) * ow + (ow - 1 - y),   // 左に 90 度
                2 => y * ow + (ow - 1 - x),
                3 => x * ow + y,   // 右に 90 度
                _ => (oh - 1 - y) * ow + x,
            }];
            rgba.extend_from_slice(&[c[0], c[1], c[2], 255]);
        }
    }
    Ok((rw, rh, rgba))
}
/// 置いた形の黒い画素を 1/sub の升に数える。put(升の位置, 形の順番, 画素の数)
fn cover(m: &Jb2, sub: usize, ow: usize, oh: usize, mut put: impl FnMut(usize, usize, u32)) {
    let s = sub as i32;
    for (i, b) in m.blits.iter().enumerate() {
        let Some(sh) = m.dict.get(b.shape) else { continue; };
        if sh.w == 0 || b.left >= (ow * sub) as i32 || b.bottom >= (oh * sub) as i32 { continue; }
        for (sy, row) in sh.px.chunks_exact(sh.w).enumerate() {
            let y = b.bottom.saturating_add(sy as i32).div_euclid(s);
            if y < 0 || y as usize >= oh { continue; }
            let base = y as usize * ow;
            let mut x = 0;
            while x < sh.w {
                if row[x] == 0 { x += 1; continue; }
                let from = x;
                while x < sh.w && row[x] != 0 { x += 1; }   // 黒の続き from..x
                let (mut a, e) = (b.left.saturating_add(from as i32).max(0), b.left.saturating_add(x as i32).min((ow * sub) as i32));
                while a < e {
                    let cell = a / s;
                    let next = ((cell + 1) * s).min(e);
                    put(base + cell as usize, i, (next - a) as u32);
                    a = next;
                }
            }
        }
    }
}
/// ページの文字の層。段・行などの区切りの印は改行にする
fn text(doc: &mut Doc, page: usize) -> R<String> {
    let Some(p) = doc.pages.get(page) else { return bad("ページの番号が範囲の外です"); };
    let form = p.form.clone();
    let mut l = Layers::default();
    doc.layers(&form, false, &mut l, false, 0)?;
    let Some((r, packed)) = l.text else { return Ok(String::new()); };
    let c = &doc.d[r];
    let t;
    let c = if packed { t = bzz(c, 64 << 20)?; &t[..] } else { c };
    let n = be(c, 0, 3);
    let s = c.get(3..(3 + n).min(c.len())).unwrap_or(&[]);
    Ok(String::from_utf8_lossy(s).chars().filter(|&c| c != '\0').map(|c| if matches!(c, '\x0b' | '\x1d' | '\x1f') { '\n' } else { c }).collect())
}

fn fail(why: String) -> i32 { let st = if why == "INDIRECT" { 2 } else { 1 }; set_result(why.into_bytes()); st }   // 失敗の文を置き、JS への番号を返す (2 = 別ファイル参照)
/// 文書を開く。data は部品を使う間ずっと置いたままにする。0 = 開けた (F64 = ページごとに [幅, 高さ, dpi, 見出しの位置, 見出しの長さ]、文字 = ページの見出し)、
/// 1 = 読めない (result に理由の UTF-8)、2 = ページが別々のファイルにある作り
/// # Safety
/// data は len バイト
#[unsafe(no_mangle)]
pub unsafe extern "C" fn djvu_open(data: *const u8, len: usize) -> i32 { unsafe {
    DOC = None;
    match open(bytes(data, len)) {
        Ok(doc) => {
            text_clear();
            let mut f = Vec::with_capacity(doc.pages.len() * 5);
            for p in &doc.pages {
                let (w, h) = if p.turn & 1 == 1 { (p.h, p.w) } else { (p.w, p.h) };
                let (at, n) = text_push(&p.title);
                f.extend([w as f64, h as f64, p.dpi as f64, at, n]);
            }
            crate::OUT_F64 = f;
            DOC = Some(doc);
            0
        }
        Err(why) => fail(why),
    }
}}
/// ページを描く。max_side = 長い辺の目安 (0 = 決めない)、max_pixels = 画素の上限。0 = できた (F64 = 幅・高さ、result = RGBA)、1 = 読めない (result に理由)
#[unsafe(no_mangle)]
pub extern "C" fn djvu_page(page: usize, max_side: f64, max_pixels: f64) -> i32 { unsafe {
    let Some(doc) = (*(&raw mut DOC)).as_mut() else { return fail("文書を開いていません".into()); };
    match render(doc, page, max_side, max_pixels) {
        Ok((w, h, px)) => { crate::OUT_F64 = vec![w as f64, h as f64]; set_result(px); 0 }
        Err(why) => fail(why),
    }
}}
/// ページの文字の層。0 = できた (result に UTF-8。文字が無ければ空)、1 = 読めない (result に理由)
#[unsafe(no_mangle)]
pub extern "C" fn djvu_text(page: usize) -> i32 { unsafe {
    let Some(doc) = (*(&raw mut DOC)).as_mut() else { return fail("文書を開いていません".into()); };
    match text(doc, page) { Ok(s) => { set_result(s.into_bytes()); 0 } Err(why) => fail(why) }
}}
