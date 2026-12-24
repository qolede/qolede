// 【追加 0.13201】一太郎 Ver.4〜6 の文書 (.jsw・.jaw・.jtw・.jbw・.juw。先頭が「DOC\0」) の本文の文字と用紙を読む。
// 作者の依頼 (2026-12-24)「この順で始めてください」。作り手から仕様は公開されていない。
//   出どころ: Namazu 2.0.21 の filter/taro56.pl (GPL v2 以降。本文の位置と制御の並びの長さ) と、同じ配布物の試験用の文書を 1 つずつ見て分かったこと
//   (目録・版の印・用紙・Ver.4 のかき混ぜ)。同じ短い文書 1 つずつでしか確かめていないので、書式 (太字・罫線・表・画像) は読まない。
//
// ■ 全体の形 (リトルエンディアン)
//   +0x00 "DOC\0"、+0x12 u16 版の印 (1 = Ver.4、2 = Ver.5、3 = Ver.6)、+0x40 表題 (Shift_JIS、64 バイト)、+0x80 "JXW.JEX" (どの版も同じ)、
//   +0x90 "JDASH.JEX" (Ver.4)、+0xe2 u16 目録の位置、+0xe4 u16 目録の項目の数の上限、+0xe6 u16 区画の始まり (0x800)、+0xe8 u16 ブロックの大きさ。
//   目録は 64 バイトずつ: +2 u16 種類 (2 = 本文、0 = 書式)、+8 u32 ブロックの番号 (1 から)、大きさは +0x0c (Ver.4・5) か +0x10 (Ver.6)。FF で終わり。
// ■ 本文の区画: Ver.5・6 は先頭の u32 が自分を含む長さで、続けて Shift_JIS の文字と制御。Ver.4 は長さの前置きが無く、下のかき混ぜがある
// ■ 書式の区画 (Ver.5・6): u32 長さの後に [u16 印][u16 長さ (見出し込み)][中身]。0x3061 が用紙、0x3062 が字数・行数・文字の大きさ
// ■ Ver.4 のかき混ぜ: 1 KB ごとに同じ鍵の列 (16 ビットずつ、先のバイトが上位) と XOR してある。鍵の列は
//   次 = rotl1(今) ^ (今のビット 7 が 1 なら K)。K は区画ごとに違い、どこに書いてあるかは分からないので、区画の余り (0 の並び) に
//   そのまま出ている鍵の列から求める。余りが無ければ K を全部試し、いちばん文字らしく読めるものを使う
use crate::jsutil::{sjis_decode, Json};
use crate::{bytes, set_result};

const PARAS: usize = 200_000;   // 段落の数の上限 (壊れたファイルで物を作りすぎない)
const SECTIONS: usize = 64;     // 目録の項目の数の上限
const LEVEL_STEPS: usize = 64;  // 鍵の列を逆にたどるときの候補の数の上限
const V4_BLOCK: usize = 1024;   // Ver.4 のかき混ぜが元に戻る間隔
const V4_START: u16 = 0x3627;   // 鍵の列の最初の値 (試験用の文書の 3 つの区画でどれも同じ)

fn u16_at(b: &[u8], o: usize) -> usize { match b.get(o..o + 2) { Some(s) => u16::from_le_bytes([s[0], s[1]]) as usize, None => 0 } }   // 位置 o の 16 ビット (外なら 0)
fn u32_at(b: &[u8], o: usize) -> usize { match b.get(o..o + 4) { Some(s) => u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize, None => 0 } }   // 位置 o の 32 ビット (外なら 0)

/// 用紙。長さは 1/40 mm、chars は半角の字数、size は文字の大きさ (1/40 mm)
struct Page { w: usize, h: usize, left: usize, right: usize, top: usize, bottom: usize, chars: usize, lines: usize, size: usize }

/// 目録の項目 1 つ (種類・始まり・大きさ)
struct Section { kind: usize, at: usize, len: usize }

/// 目録を読む。外を指す項目は飛ばす
fn sections(b: &[u8], ver: usize) -> Vec<Section> {
    let (dir, max, base, unit) = (u16_at(b, 0xe2), u16_at(b, 0xe4), u16_at(b, 0xe6), u16_at(b, 0xe8));
    let mut out = Vec::new();
    if dir < 0x100 || base == 0 || unit == 0 { return out; }
    for i in 0..max.min(SECTIONS) {
        let e = dir + i * 64;
        let Some(h) = b.get(e..e + 64) else { break };
        if h[..4] == [0xFF; 4] { break; }
        let n = u32_at(h, 8);
        if n == 0 { continue; }
        let Some(at) = (n - 1).checked_mul(unit).and_then(|x| x.checked_add(base)) else { continue };
        if at >= b.len() { continue; }
        let len = u32_at(h, if ver == 3 { 0x10 } else { 0x0c }).min(b.len() - at);
        out.push(Section { kind: u16_at(h, 2), at, len });
    }
    out
}

/// 本文の区画を段落に分ける。制御の並びの長さは Namazu の taro56.pl と同じ
fn paragraphs(b: &[u8], out: &mut Vec<String>) {
    let mut run: Vec<u8> = Vec::new();
    let mut i = 0;
    let at = |i: usize| b.get(i).copied().unwrap_or(0);
    while i < b.len() && out.len() < PARAS {
        let (c, d) = (at(i), at(i + 1));
        match c {
            0xFE => {
                if matches!(d, 0x41 | 0x45 | 0x46) { out.push(sjis_decode(&run)); run.clear(); }   // 段落の終わり (45・46 は taro56.pl が改行とするもの)
                i += if (0x40..0x50).contains(&d) { 2 } else { 1 };
            }
            0x1F if d == 0 => { let n = u16_at(b, i + 2); i += if n == 0 { 5 } else { n.max(2) }; }   // 長さを持つ制御
            0x1E if d == 0x05 => i += 30,
            0x1E if d == 0x80 => i += 12,
            0xFD => i += if (0x23..=0x2F).contains(&d) || d >= 0x83 { 2 } else { 1 },
            0x12 if at(i + 2) >= 0x80 => i += 3,
            0x09 | 0x20..=0x7E => { run.push(c); i += 1; }
            0xA1..=0xDF => { run.push(c); i += 1; }   // 半角カナ
            0x81..=0x9F | 0xE0..=0xFC => {
                match (c, d) {   // 2 バイトの半角 (PC-98 の 9・10 区。Shift_JIS の表に無いので 1 バイトに直す)
                    (0x85, 0x40..=0x7E) => run.push(d - 0x40 + 0x21),
                    (0x85, 0x80..=0x9E) => run.push(d - 0x80 + 0x60),
                    (0x85, 0x9F..=0xDD) => run.push(d - 0x9F + 0xA1),
                    (_, 0x40..=0x7E | 0x80..=0xFC) => { run.push(c); run.push(d); }
                    _ => { i += 1; continue; }
                }
                i += 2;
            }
            _ => i += 1,   // 意味の分からない制御は飛ばす
        }
    }
    if !run.is_empty() && out.len() < PARAS { out.push(sjis_decode(&run)); }
}

// ---- Ver.4 のかき混ぜ
fn step(x: u16, k: u16) -> u16 { x.rotate_left(1) ^ if x & 0x80 != 0 { k } else { 0 } }   // 鍵の列の次の値
fn word(b: &[u8], i: usize) -> u16 { u16::from_be_bytes([b[i * 2], b[i * 2 + 1]]) }   // i 番目の 16 ビット (先のバイトが上位)

/// 鍵の列で元に戻す
fn unmix(b: &[u8], start: u16, k: u16) -> Vec<u8> {
    let mut out = Vec::with_capacity(b.len());
    for blk in b.chunks(V4_BLOCK) {
        let mut x = start;
        for p in blk.chunks(2) {
            let s = x.to_be_bytes();
            out.push(p[0] ^ s[0]);
            if let Some(q) = p.get(1) { out.push(q ^ s[1]); }
            x = step(x, k);
        }
    }
    out
}

/// 文字らしさ (0〜1)。本文に出るはずの文字・制御のバイトの割合
fn text_like(b: &[u8]) -> f64 {
    let (mut ok, mut i) = (0usize, 0usize);
    while i < b.len() {
        let (c, d) = (b[i], b.get(i + 1).copied().unwrap_or(0));
        let two = matches!(c, 0x81..=0x84 | 0x88..=0x9F | 0xE0..=0xEA) && matches!(d, 0x40..=0x7E | 0x80..=0xFC) || (c == 0xFE && d == 0x41);
        if two { ok += 2; i += 2; continue; }
        if matches!(c, 0 | 0x20..=0x7E) { ok += 1; }
        i += 1;
    }
    ok as f64 / b.len().max(1) as f64
}

/// 区画の余り (0 の並び) に出ている鍵の列から (最初の値, K) を求める。sec は区画の全部のブロック、score は合っているほど大きい数を返す
fn key_from_padding(sec: &[u8], score: &dyn Fn(u16, u16) -> f64) -> Option<(u16, u16, f64)> {
    let mut count: std::collections::HashMap<u16, usize> = Default::default();
    for blk in sec.chunks(V4_BLOCK) {
        for i in 0..(blk.len() / 2).saturating_sub(1) {
            let x = word(blk, i);
            if x & 0x80 != 0 { *count.entry(x.rotate_left(1) ^ word(blk, i + 1)).or_default() += 1; }
        }
    }
    let (&k, &n) = count.iter().max_by_key(|&(&k, &n)| (n, k))?;
    if n < 6 { return None; }
    for blk in sec.chunks(V4_BLOCK) {
        let m = blk.len() / 2;
        let mut good = 0;   // 規則どおりに続いた数
        for i in 0..m.saturating_sub(1) {
            if step(word(blk, i), k) == word(blk, i + 1) { good += 1; } else { good = 0; }
            if good < 16 { continue; }
            let mut cand = vec![word(blk, i + 1)];   // ここからブロックの頭まで逆にたどる (1 つ前の値は 0〜2 通り)
            for _ in 0..=i {
                let mut prev = Vec::new();
                for &y in &cand {
                    let (a, b) = (y.rotate_right(1), (y ^ k).rotate_right(1));
                    if a & 0x80 == 0 { prev.push(a); }
                    if b & 0x80 != 0 { prev.push(b); }
                }
                prev.sort_unstable();
                prev.dedup();
                prev.truncate(LEVEL_STEPS);
                cand = prev;
            }
            return cand.into_iter().map(|s| (s, k, score(s, k))).max_by(|a, b| a.2.total_cmp(&b.2));
        }
    }
    None
}

/// Ver.4 の本文の区画を元に戻す。戻せなければ None
fn unmix_body(b: &[u8], s: &Section, unit: usize) -> Option<Vec<u8>> {
    let raw = &b[s.at..s.at + s.len];
    if raw.is_empty() { return Some(Vec::new()); }
    let whole = &b[s.at..(s.at + s.len.div_ceil(unit.max(1)) * unit.max(1)).min(b.len())];
    let head = &raw[..raw.len().min(V4_BLOCK)];
    let score = |st: u16, k: u16| text_like(&unmix(head, st, k));
    if let Some((st, k, v)) = key_from_padding(whole, &score) { if v >= 0.5 { return Some(unmix(raw, st, k)); } }
    // 余りから求められない (区画がちょうど埋まっている) ときは K を全部試す。まぐれを拾わないように、ほとんどが文字として読めるときだけ使う
    let probe = &head[..head.len().min(256)];
    let mut best = (0u16, 0.0);
    for k in 0..=u16::MAX { let v = text_like(&unmix(probe, V4_START, k)); if v > best.1 { best = (k, v); } }
    (score(V4_START, best.0) >= 0.85).then(|| unmix(raw, V4_START, best.0))
}

/// 用紙の値が筋の通るものだけを返す
fn sane(p: Page) -> Option<Page> {
    let ok = (2000..=40000).contains(&p.w) && (2000..=40000).contains(&p.h) && p.left + p.right + 400 < p.w && p.top + p.bottom + 400 < p.h
        && (8..=400).contains(&p.chars) && (1..=200).contains(&p.lines) && (40..=2000).contains(&p.size);
    ok.then_some(p)
}

/// Ver.5・6 の書式の区画から用紙を読む
fn page_v56(b: &[u8]) -> Option<Page> {
    let (mut i, mut paper, mut grid) = (4, None, None);
    while i + 4 <= b.len() {
        let (tag, len) = (u16_at(b, i), u16_at(b, i + 2));
        if len < 4 || i + len > b.len() { break; }
        let c = &b[i + 4..i + len];
        if tag == 0x3061 && c.len() >= 16 { paper = Some([4, 6, 8, 10, 12, 14].map(|o| u16_at(c, o))); }
        if tag == 0x3062 && c.len() >= 22 { grid = Some([2, 14, 20].map(|o| u16_at(c, o))); }
        i += len;
    }
    let (p, g) = (paper?, grid?);
    sane(Page { h: p[0], w: p[1], left: p[2], right: p[3], top: p[4], bottom: p[5], chars: g[0], lines: g[1], size: g[2] })
}

/// Ver.4 の書式の区画 (かき混ぜてある) から用紙を読む。並びは固定で、0x2a から用紙、0x18c に文字の大きさ
fn page_v4(b: &[u8], s: &Section, mixed: bool, unit: usize) -> Option<Page> {
    let read = |c: &[u8]| sane(Page { h: u16_at(c, 0x2a), w: u16_at(c, 0x2c), left: u16_at(c, 0x34), right: u16_at(c, 0x36), top: u16_at(c, 0x38), bottom: u16_at(c, 0x3a), chars: u16_at(c, 0x3c), lines: u16_at(c, 0x3e), size: u16_at(c, 0x18c) });
    let whole = &b[s.at..(s.at + s.len.div_ceil(unit.max(1)) * unit.max(1)).min(b.len())];
    if !mixed { return read(whole); }
    let head = &whole[..whole.len().min(V4_BLOCK)];
    let (st, k, _) = key_from_padding(whole, &|st, k| if read(&unmix(head, st, k)).is_some() { if st == V4_START { 2.0 } else { 1.0 } } else { 0.0 })?;
    read(&unmix(head, st, k))
}

/// 形の分からない古い文書 (Ver.2・3 の .jxw など) から、Shift_JIS の文字として続いている所を拾う。改行 (CR・LF・FE 41) と、離れた所で行を分ける
fn salvage(b: &[u8]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let (mut line, mut run): (Vec<u8>, Vec<u8>) = (Vec::new(), Vec::new());
    let (mut wide, mut gap, mut i) = (0usize, 0usize, 0usize);
    let flush = |line: &mut Vec<u8>, out: &mut Vec<String>| { if !line.is_empty() && out.len() < PARAS { out.push(sjis_decode(line)); } line.clear(); };
    while i <= b.len() {
        let (c, d) = (b.get(i).copied().unwrap_or(0), b.get(i + 1).copied().unwrap_or(0));
        let n = match (c, d) {
            (0x20..=0x7E, _) => 1,
            (0x81..=0x84 | 0x88..=0x9F | 0xE0..=0xEA, 0x40..=0x7E | 0x80..=0xFC) if sjis_decode(&[c, d]) != "\u{FFFD}" => 2,
            _ => 0,
        };
        if n > 0 {
            run.extend_from_slice(&b[i..(i + n).min(b.len())]);
            if n == 2 { wide += 1; }
            i += n;
            continue;
        }
        if wide >= 2 || run.len() >= 8 {
            if gap > 8 { flush(&mut line, &mut out); }   // 離れた所は別の行
            line.append(&mut run);
            gap = 0;
        } else { gap += run.len(); run.clear(); }
        wide = 0;
        if matches!(c, 0x0D | 0x0A) || (c == 0xFE && d == 0x41) { flush(&mut line, &mut out); gap = 0; if c == 0xFE || (c == 0x0D && d == 0x0A) { i += 1; } } else { gap += 1; }
        i += 1;
    }
    flush(&mut line, &mut out);
    out
}

/// 一太郎 Ver.4〜6 の文書を読む。mode 0 = 「DOC\0」の文書、1 = 形の分からない文書から文字を拾う。
/// 結果 (JSON): { ver, title, page: [幅, 高さ, 左, 右, 上, 下, 半角の字数, 行数, 文字の大きさ (長さは mm、大きさは pt)] か null, paras: [文字] }。
/// 0 = 読めた、1 = この形ではない、2 = 本文を元に戻せない (Ver.4)
#[no_mangle]
pub unsafe extern "C" fn taro_old(p: *const u8, n: usize, mode: u32) -> i32 {
    let b = bytes(p, n);
    let (mut paras, mut page, mut ver, mut title) = (Vec::new(), None, 0, String::new());
    if mode == 1 { paras = salvage(b); if paras.is_empty() { return 1; } } else {
        if b.len() < 0x100 || &b[..4] != b"DOC\0" { return 1; }
        ver = u16_at(b, 0x12);
        if !(1..=3).contains(&ver) { return 1; }
        let t = &b[0x40..0x80];
        title = sjis_decode(&t[..t.iter().position(|&c| c == 0).unwrap_or(64)]).trim().to_string();
        let secs = sections(b, ver);
        let unit = u16_at(b, 0xe8);
        let mixed = ver == 1 && b.get(0x90..0x95) == Some(b"JDASH");
        let mut found = false;
        for s in secs.iter().filter(|s| s.kind == 2) {
            found = true;
            if ver == 1 {
                if mixed { match unmix_body(b, s, unit) { Some(t) => paragraphs(&t, &mut paras), None => return 2 } } else { paragraphs(&b[s.at..s.at + s.len], &mut paras); }
            } else {
                let len = u32_at(b, s.at).min(b.len() - s.at);
                if len > 4 { paragraphs(&b[s.at + 4..s.at + len], &mut paras); }
            }
        }
        if !found { return 1; }
        if let Some(s) = secs.iter().find(|s| s.kind == 0) {
            page = if ver == 1 { page_v4(b, s, mixed, unit) } else { page_v56(&b[s.at..s.at + s.len]) };
        }
    }
    let mut j = Json::new();
    j.raw("{").k("ver").num(ver as f64).k("title").str(&title).k("page");
    match page {
        None => { j.raw("null"); }
        Some(p) => {
            j.raw("[");
            for v in [p.w, p.h, p.left, p.right, p.top, p.bottom] { j.sep().num(v as f64 / 40.0); }
            j.sep().num(p.chars as f64).sep().num(p.lines as f64).sep().num((p.size as f64 / 40.0 * 72.0 / 25.4 * 2.0).round() / 2.0).raw("]");
        }
    }
    j.k("paras").raw("[");
    for s in &paras { j.sep().str(s); }
    j.raw("]}");
    set_result(j.s.into_bytes());
    0
}
