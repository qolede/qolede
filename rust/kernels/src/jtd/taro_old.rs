// 【追加 0.11921】一太郎 Ver.4〜6 の文書 (.jsw・.jaw・.jtw・.jbw・.juw。先頭が「DOC\0」) と、Ver.2・3 の文書 (.jxw) の本文・表の罫線・用紙を読む。
// 作者の依頼 (2026-12-24)「この順で始めてください」。作り手から仕様は公開されていない。
//   出どころ: Namazu 2.0.21 の filter/taro56.pl (GPL v2 以降。本文の位置と制御の並びの長さ) を手がかりに、文書そのものを見て分かったこと。
// 【変更 0.11961】作者が持っている 400 個近い実物で確かめて書き直した。0.11921 は Ver.4 をどれも読めず、Ver.5・6 は余分な文字が混じり、表の罫線を
//   捨てていた。貼った花子の図は taro_fig.rs。
// 【変更 0.12121】文字と罫線の飾りの並び (罫線の線種・下線)、書体 (明朝・ゴシック)、行ごとの行送り・折り返し・ページの頭、字下げ、中央揃え、
//   上付き・下付き、柱とページ番号を読む。0.12093 までは 11 xx yy を下線の印と取り違え、既定の書体を指している字に下線を引いていた。
//
// ■ 入れ物 (リトルエンディアン)
//   +0x00 "DOC\0"、+0x12 u16 版の印 (1 = Ver.4、2 = Ver.5、3 = Ver.6)、+0x40 表題 (Shift_JIS、64 バイト)、+0xe2 u16 目録の位置、
//   +0xe4 u16 目録の項目の数の上限、+0xe6 u16 ブロックの始まり、+0xe8 u16 ブロックの大きさ。ブロックの番号は 1 から。
//   中身は続いて並ぶとは限らず、「次のブロックの番号」の表でたどる。表の 1 枚目は +0x100 で、見出しが [最初の番号][最後の番号][次の表のあるブロックの番号]、
//   項目は見出しの 0x10 (Ver.4・5。どれも u16) か 0x20 (Ver.6。u32) から。0xFFFF・0xFFFFFFFF が終わり。
//   目録は 64 バイトずつ: +2 u16 種類 (2 = 本文、0 = 書式)、+8 最初のブロックの番号 (Ver.4・5 は u16、Ver.6 は u32)、大きさは +0x0c (Ver.4・5) か +0x10 (Ver.6)
// ■ 本文の区画: Ver.5・6 は先頭の u32 が自分を含む長さで、続けて Shift_JIS の文字と制御。Ver.4 は長さの前置きが無く、下のかき混ぜがある
//   制御: FE 41・47 段落の終わり、FE 42 改ページ、FE 45・46・48 行の終わり (一太郎が折り返した所)、FD xx 罫線、1F 00 [u16 長さ (見出し込み)] 行の書式
//   (中は [種類 u8][長さ u8][値] の並び。種類 2 が行の下の横線で、半角 1 桁に 1 バイト、4 が右半分・8 が左半分)、
//   1E 04 [u16 長さ][u16 幅の桁] 均等割付 (中に 1E 80 の見出しと文字)、Ver.4 の 1E 00 [u16 長さ][u16 種類][u16 ?][u16 幅の桁] 欄 (20 バイト目から文字)、
//   1E xx [u16 長さ] 物の参照・ふりがななど (1E 05 は表の中の欄で、+4 u16 が幅の桁数、30 バイト目から中身)、1C xx xx 外字 1 字、
//   12 xx xx 次の 1 字の大きさ (後のバイトのビット 7 があれば 11 ビットの大きさ (1/40 mm。上の 3 ビットが後のバイトの下 3 ビット)、無ければ先のバイトのビット 0 半角、1 横倍、5 縦倍。
//   後のバイトのビット 1 があれば標準の 2/3 の大きさ。【追加 0.12121】先のバイトのビット 4 は 1/4 の字で、後のバイトのビット 0 が 1 なら上付き、0 なら下付き)、
//   【変更 0.12121】11 xx xx 次の 1 字の書体の番号 (u16。書式の 0x30a1 に、番号ごとの種類 1 明朝・2 ゴシック・3 欧文がある)、
//   1D xx (Ver.4) 次の 1 字の飾り (ビット 0 半角、1 横倍、2 1/4 の字 (4 が 1 なら上付き)、3 縦倍、5 標準の 2/3 の大きさ。【変更 0.12711】)
// ■ 【追加 0.12121】飾りの並び: 本文のバイトの続きごとの 4 バイト。罫線の字では [下へ・上へ (ビット 7 は罫線の印)・右へ・左へ伸びる線の線種 (下の 4 ビット。
//   今の一太郎の線種 1〜15 と同じ)]、文字では 4 バイト目の下の 4 ビットが下線の線種。Ver.5・6 は区画 3 (4 バイトずつ) と区画 15 (続きの長さ u32) で、
//   どちらも頭の 4 バイトは区画の長さ。Ver.4 は区画 3 に [4 バイト][u16 続きの長さ] で、かき混ぜの K は S ^ 0x8826。Ver.2・3 は .atr に
//   [左・右・上・下の線種 (文字では 2 バイト目が下線)][u8 続きの長さ]。どれも、長さの合計が本文の長さと一致する
//   【追加 0.12151】文字の太字・斜体・色・網掛け・囲み・取消線・均等割付と、罫線の色も同じ 4 バイトにある (deco_of の説明)
// ■ 【追加 0.12121】行の表 (Ver.5・6、区画 14): 行ごとのバイト数の後の 18 バイトの +6 が行送り (1/40 mm)、+8 が字の高さ。バイト数のビット 15 の立つ行は前の行と同じ。
//   印のビット 6 がページの頭。表が無い文書では 1F 00 の種類 4 [u16 段落の中の折り返しの送り][u16 行の終わりの送り] (ビット 15 があれば 1/40 mm、
//   無ければ 1 = 0、2 = 1/2、3 = 1/3、4 = 1/4、5 = 2/3、6 = 3/4) を使う。1F 00 の種類 5 は字下げ [1 行目][2 行目から] (半角の桁)、6 は右の字下げ、12 は 2 が中央揃え
//   罫線の xx: 下の 4 ビットが線の出る向き (1 下、2 上、4 右、8 左)、上の 4 ビットは 8 が全角 (半角 2 字分)、2 が半角 1 字分の幅
// ■ 書式の区画 (Ver.5・6): u32 長さの後に [u16 印][u16 長さ (見出し込み)][中身]。0x3061 が用紙、0x3062 が字数・行数・文字の大きさ。Ver.4 は並びが固定
// ■ Ver.4 のかき混ぜ: 1 KB ごとに同じ鍵の列 (16 ビットずつ、先のバイトが上位) と XOR してある。鍵の列は
//   次 = rotl1(今) ^ (今のビット 7 が 1 なら K)。最初の値 S は区画ごとに違い、K は S と種類で決まる (書式 S^0xF789、本文 S^0xC245)。
//   書式は頭の 2 バイトが必ず 0 なので S がそのまま見えている。本文の S は下のバイトが 0x26 か 0x27 なので、512 通りのうちいちばん文字らしく読めるもの
// ■ Ver.2・3 (.jxw): 本文だけの Shift_JIS の文字 (行の終わりは CR LF、罫線は PC-98 の 2 バイトの罫線、【変更 0.12711】0E から 0F までの字は横倍 (この字も 2 倍の桁を占める))。用紙は同じ名前の .ctl
//   (先頭 "v02.00"・"V03.01"。+0x16 から 高さ・幅 (0.1 mm)、+0x20 から 左・右・上・下の余白、半角の字数、行数、+0x40 表題)
use std::collections::HashMap;
use crate::base::jsutil::{sjis_decode, Json};
use crate::{bytes, set_result, jtd::taro_fig};

const PARAS: usize = 200_000;   // 段落の数の上限 (壊れたファイルで物を作りすぎない)
const SECTIONS: usize = 64;     // 目録の項目の数の上限
const BOXES: usize = 4;         // 欄の入れ子の深さの上限
const WIDE_PAD: usize = 400;   // 均等割付で足す空白の数の上限
const V4_BLOCK: usize = 1024;   // Ver.4 のかき混ぜが元に戻る間隔
const V4_LIKE: f64 = 0.75;      // Ver.4 の本文を元に戻せたと見る文字らしさ (実物は 0.89 以上、違う鍵では 0.6 まで)

fn u16_at(b: &[u8], o: usize) -> usize { match b.get(o..o + 2) { Some(s) => u16::from_le_bytes([s[0], s[1]]) as usize, None => 0 } }   // 位置 o の 16 ビット (外なら 0)
fn u32_at(b: &[u8], o: usize) -> usize { match b.get(o..o + 4) { Some(s) => u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize, None => 0 } }   // 位置 o の 32 ビット (外なら 0)

/// 用紙。長さは 1/40 mm、chars は半角の字数、size は文字の大きさ (1/40 mm)。【追加 0.12151】gap: 2 段組なら段の間
struct Page { w: usize, h: usize, left: usize, right: usize, top: usize, bottom: usize, chars: usize, lines: usize, size: usize, gap: Option<usize> }
impl Page { fn across(&self) -> usize { let w = self.w - self.left - self.right; self.gap.map_or(w, |g| (w - g) / 2) } }   // 本文 1 行の幅 (段組なら 1 段の幅)

/// 目録の項目 1 つ (種類と、ブロックをつないだ中身)
pub(crate) struct Section { pub(crate) kind: usize, pub(crate) data: Vec<u8>, pub(crate) fig: bool }   // 【変更 0.12151】fig: 貼った図の区画 (Ver.4)

/// 「次のブロックの番号」の表を読む (番号 → 次の番号)
fn block_table(b: &[u8], ver: usize, base: usize, unit: usize) -> HashMap<usize, usize> {
    let mut next = HashMap::new();
    let (six, blocks) = (ver == 3, b.len() / unit + 2);   // ファイルに入るより大きい番号は読まない
    let num = |o: usize| if six { u32_at(b, o) } else { u16_at(b, o) };
    let (width, head) = if six { (4, 0x20) } else { (2, 0x10) };
    let mut at = 0x100;
    let mut left = blocks * 2;   // 0.14101 書き込む回数の上限 (範囲の重なる壊れた表で 2 乗にならないように)。正しい表の範囲は重ならない
    for _ in 0..blocks {
        let (first, last, more) = (num(at), num(at + width), num(at + width * 2));
        if first == 0 || first > last || next.contains_key(&first) { break; }
        let count = last.min(blocks).saturating_sub(first) + usize::from(first <= blocks);
        if count > left { break; }
        left -= count;
        for n in first..=last.min(blocks) { next.insert(n, num(at + head + (n - first) * width)); }
        if more == 0 || more > blocks { break; }
        at = base + (more - 1) * unit;
    }
    next
}

/// 目録の区画を、ブロックをたどってつなぐ。外を指す項目は飛ばす
pub(crate) fn sections(b: &[u8], ver: usize) -> Vec<Section> {
    let (dir, max, base, unit) = (u16_at(b, 0xe2), u16_at(b, 0xe4), u16_at(b, 0xe6), u16_at(b, 0xe8));
    let mut out = Vec::new();
    if dir < 0x100 || base == 0 || unit < 16 { return out; }
    let next = block_table(b, ver, base, unit);
    let mut room = b.len();   // つないだ大きさの合計の上限 (同じブロックを何度も指す壊れたファイル)
    for i in 0..max.min(SECTIONS) {
        let Some(h) = b.get(dir + i * 64..dir + i * 64 + 64) else { break };
        if h[..4] == [0xFF; 4] { break; }
        let (mut n, len) = if ver == 3 { (u32_at(h, 8), u32_at(h, 0x10)) } else { (u16_at(h, 8), u32_at(h, 0x0c)) };
        let len = len.min(room);
        let mut data = Vec::new();
        while data.len() < len {
            let Some(&to) = next.get(&n) else { break };
            let at = base + (n - 1) * unit;
            let Some(s) = b.get(at..(at + unit).min(b.len())) else { break };
            if s.is_empty() { break; }   // 【修正】ファイルの終わりちょうどから始まるブロックは中身が無い。次の番号が自分を指すと回り続けた
            data.extend_from_slice(&s[..s.len().min(len - data.len())]);
            n = to;
        }
        room -= data.len();
        if !data.is_empty() { out.push(Section { kind: u16_at(h, 2), data, fig: ver == 1 && u16_at(h, 0) == 2 }); }
    }
    out
}

/// 【追加 0.12121】飾り 1 つ: 罫線の線種 (下・上・右・左。0 は無し) と、文字の下線の線種。
/// 【追加 0.12151】colors: 罫線の色 (同じ順)、face: 文字の飾り、spread: 均等割付、below: 行の下の横線の桁にあたるときの右・左の [線種, 色]
#[derive(Clone, Copy, Default)]
struct Deco { kinds: [u8; 4], line: u8, colors: [u8; 4], face: Face, spread: bool, below: [(u8, u8); 2], up: bool, wide: bool }   // 【追加 0.12471】up: 上付き (Ver.2・3 の .atr)。【追加 0.12711】wide: 横倍 (Ver.2・3 の 0E〜0F)
/// 【追加 0.12151】文字の飾り。marks: 1 太字・2 斜体・4 取消線・8 囲み・16 縦書き用の字形、ink: 色 (0 と 7 は黒)、tone: 網掛けの模様 (0 は無し)
#[derive(Clone, Copy, PartialEq, Eq, Default)]
struct Face { marks: u8, ink: u8, tone: u8 }
/// 【追加 0.12121】飾りの並び。(終わりの位置, 飾り) を本文の順に。k は今見ている所
#[derive(Default)]
struct Decos { runs: Vec<(usize, Deco)>, k: usize }
impl Decos {
    fn add(&mut self, len: usize, d: Deco) { let to = self.end() + len; self.runs.push((to, d)); }   // 続きを 1 つ足す
    fn end(&self) -> usize { self.runs.last().map_or(0, |r| r.0) }   // 並びの長さの合計
    fn at(&mut self, i: usize) -> Deco {   // 本文の位置 i の飾り。位置は小さい順に来る (均等割付の測り直しで少し戻るだけ)
        while self.k > 0 && self.runs[self.k - 1].0 > i { self.k -= 1; }
        while self.runs.get(self.k).is_some_and(|r| r.0 <= i) { self.k += 1; }
        self.runs.get(self.k).map_or(Deco::default(), |r| r.1)
    }
    /// 【追加 0.12151】均等割付の飾りが本文の位置 i から始まるなら、その終わり (at で i を見た後に呼ぶ)
    fn spread_end(&self, i: usize) -> Option<usize> {
        let on = |k: usize| self.runs.get(k).is_some_and(|r| r.1.spread);
        let head = self.k.checked_sub(1).map_or(0, |k| self.runs[k].0);
        if !on(self.k) || head != i || self.k > 0 && on(self.k - 1) { return None; }
        let mut k = self.k;
        while on(k + 1) { k += 1; }
        Some(self.runs[k].0)
    }
    /// 長さの合計が本文と合うものだけを使う (合わなければ飾り無し)
    fn fit(self, len: usize) -> Decos { if self.end() == len { self } else { Decos::default() } }
}
/// 【追加 0.12121】Ver.4〜6 の飾りの 4 バイト (下・上・右・左)。2 バイト目のビット 7 が罫線の字の印。
/// 【変更 0.12151】罫線の上の 4 ビットのうち下 3 ビットが線の色。文字では 1 バイト目 0x10 太字・0x40 斜体、2 バイト目 0x01 縦書き用の字形・0x04 均等割付・0x10 囲み、
/// 3 バイト目の下 3 ビットが色・0x40 取消線、4 バイト目の上 4 ビットが網掛け。ほかのビットの立つものは意味が分からない (2 文書だけ) ので、下線だけを使う
fn deco_of(v: &[u8]) -> Deco {
    let color = |x: u8| (x >> 4 & 7) % 7;   // 7 も 0 と同じ黒
    let below = [(v[2] & 15, color(v[2])), (v[3] & 15, color(v[3]))];
    if v[1] & 0x80 != 0 { return Deco { kinds: [v[0] & 15, v[1] & 15, v[2] & 15, v[3] & 15], colors: [color(v[0]), color(v[1]), color(v[2]), color(v[3])], below, ..Deco::default() }; }
    let known = v[0] & !0x50 == 0 && v[1] & !0x15 == 0 && v[2] & !0x47 == 0 && v[3] & 0x80 == 0;
    if !known { return Deco { line: v[3] & 15, below, ..Deco::default() }; }
    let marks = v[0] >> 4 & 1 | v[0] >> 5 & 2 | v[2] >> 4 & 4 | v[1] >> 1 & 8 | (v[1] & 1) << 4;
    Deco { line: v[3] & 15, face: Face { marks, ink: (v[2] & 7) % 7, tone: v[3] >> 4 }, spread: v[1] & 4 != 0, below, ..Deco::default() }
}
/// 【追加 0.12121】Ver.5・6 の飾り (区画 3) と続きの長さ (区画 15)
fn decos_v56(a: &[u8], l: &[u8], len: usize) -> Decos {
    let n = u32_at(a, 0).min(a.len()).min(u32_at(l, 0)).min(l.len()) / 4;
    let mut out = Decos::default();
    for i in 1..n { out.add(u32_at(l, i * 4).min(len), deco_of(&a[i * 4..i * 4 + 4])); }
    out.fit(len)
}
/// 【追加 0.12121】Ver.4 の飾り (区画 3)。最初の飾りは無しのことが多いので、まず頭の 2 バイトを鍵の最初の値とみる。合わなければ本文と同じく 512 通りを試す
fn decos_v4(b: &[u8], len: usize) -> Decos {
    if b.len() < 6 { return Decos::default(); }
    let total = |s: u16| unmix(b, s, s ^ 0x8826).as_chunks::<6>().0.iter().map(|r| u16_at(r, 4)).sum::<usize>();
    let first = u16::from_be_bytes([b[0], b[1]]);
    let Some(s) = std::iter::once(first).chain((0..=255u16).flat_map(|h| [h << 8 | 0x26, h << 8 | 0x27])).find(|&s| total(s) == len) else { return Decos::default() };
    let mut out = Decos::default();
    for r in unmix(b, s, s ^ 0x8826).as_chunks::<6>().0 { out.add(u16_at(r, 4), deco_of(r)); }
    out
}
/// 【追加 0.12121】Ver.2・3 の飾り (.atr)。本文のファイルの頭から 1A の手前まで
fn decos_atr(a: &[u8], len: usize) -> Decos {
    let mut out = Decos::default();
    for r in a.as_chunks::<5>().0 { out.add(r[4] as usize, Deco { kinds: [r[3] & 15, r[2] & 15, r[1] & 15, r[0] & 15], line: r[1] & 15, up: r[0] & 2 != 0, ..Deco::default() }); }   // 【変更 0.12471】1 バイト目の 0x02 は上付き (同じ文書の Ver.4・5 版と 8 字で一致)
    if out.end() < len || out.end() > len + 255 { Decos::default() } else { out }
}

/// 【追加 0.12121】行の表の 1 行: 本文の中の始まりの位置、行送り (1/40 mm)、ページの頭か
struct Row { at: usize, pitch: usize, top: bool }
/// 【追加 0.12121】行の表 (Ver.5・6、区画 14)。バイト数の合計が本文と合わなければ使わない
fn row_table(b: &[u8], len: usize) -> Vec<Row> {
    let (end, mut i, mut at, mut pitch) = (u32_at(b, 0).min(b.len()), 6, 0, 0);
    let mut out = Vec::new();
    while i + 4 <= end {
        let (n, mark) = (u16_at(b, i), u16_at(b, i + 2));
        i += 4;
        if n & 0x8000 == 0 { pitch = u16_at(b, i + 6); i += 18; }
        out.push(Row { at, pitch, top: mark & 0x40 != 0 });
        at += n & 0x7FFF;
    }
    if at == len { out } else { Vec::new() }
}

const NEAR: usize = 4096;   // 上の行の罫線にそろえるときに調べる線の数の上限

/// 罫線 1 字: 線の出る向き (1 下、2 上、4 右、8 左)、線の種類 (下・上・右・左。jtd-layout の線種。1 細線、3 太線、8 点線、9 長い破線)、幅 (半角の桁)、線の色 (種類と同じ順)
type Mark = (u8, [u8; 4], usize, [u8; 4]);   // 【変更 0.12121】線の種類を向きごとに。【変更 0.12151】色も
/// PC-98 の 2 バイトの罫線 (Shift_JIS の 86A2〜86ED。並びは Unicode の U+2500〜U+254B と同じ) を罫線の印にする
fn box_mark(c: u8, d: u8) -> Option<Mark> {
    if c != 0x86 || !(0xA2..=0xED).contains(&d) { return None; }
    let i = d - 0xA2;
    let dirs = match i {
        0 | 1 | 4 | 5 | 8 | 9 => 12, 2 | 3 | 6 | 7 | 10 | 11 => 3,
        12..=15 => 5, 16..=19 => 9, 20..=23 => 6, 24..=27 => 10,
        28..=35 => 7, 36..=43 => 11, 44..=51 => 13, 52..=59 => 14, _ => 15,
    };
    let kind = match i { 1 | 3 | 15 | 19 | 23 | 27 | 35 | 43 | 51 | 59 | 75 => 3, 4 | 6 | 8 | 10 => 8, 5 | 7 | 9 | 11 => 9, _ => 1 };   // 細線と太線の混じった字は細線にする
    Some((dirs, [kind; 4], 2, [0; 4]))
}

/// 文字の見た目: 大きさ (1/40 mm。0 は標準)、flags (1 半角、2 横倍、4 下付き・8 上付きの 1/4 の字、0x20 縦倍)、下線の線種 (0 は無し)、ゴシックか、【追加 0.12151】ほかの飾り
#[derive(Clone, Copy, PartialEq, Eq, Default)]
struct Look { size: usize, flags: u8, line: u8, gothic: bool, face: Face }   // 【変更 0.12121】
/// 見た目の同じ文字を続けたもの。折り返しは \n
#[derive(Default)]
struct Rich(Vec<(String, Look)>);
impl Rich {
    fn add(&mut self, t: &str, k: Look) {   // 文字を足す (見た目が同じなら前のものにつなぐ)
        if t.is_empty() { return; }
        match self.0.last_mut() { Some(l) if l.1 == k => l.0.push_str(t), _ => self.0.push((t.to_string(), k)) }
    }
    fn blank(&self) -> bool { self.0.iter().all(|x| x.0.trim().is_empty() && x.1.line == 0 && x.1.face.tone == 0 && x.1.face.marks & 12 == 0) }   // 見えるものが無いか
    fn unbreak(&mut self) {   // 【追加 0.12121】終わりの折り返し 1 つだけを外す (段落を行の境で分けるとき)
        if let Some(l) = self.0.last_mut() { if l.0.ends_with('\n') { l.0.pop(); } if l.0.is_empty() { self.0.pop(); } }
    }
    fn chomp(&mut self) {   // 終わりの改行を外す
        while let Some(l) = self.0.last_mut() {
            while l.0.ends_with('\n') { l.0.pop(); }
            if !l.0.is_empty() { break; }
            self.0.pop();
        }
    }
    fn json(&self, j: &mut Json) {   // 飾りが無ければ文字、あれば [[文字, 大きさ pt, flags, 下線の線種, ゴシック 0/1 (, 飾りの marks, 色, 網掛け)]]
        match self.0.as_slice() {
            [] => { j.str(""); }
            [(t, k)] if *k == Look::default() => { j.str(t); }
            v => {
                j.raw("[");
                for (t, k) in v {
                    j.sep().raw("[").str(t).sep().num((k.size as f64 / 40.0 * 72.0 / 25.4 * 2.0).round() / 2.0).sep().num(k.flags as f64).sep().num(k.line as f64).sep().num(k.gothic as u8 as f64);
                    if k.face != Face::default() { for x in [k.face.marks, k.face.ink, k.face.tone] { j.sep().num(x as f64); } }   // 【追加 0.12151】
                    j.raw("]");
                }
                j.raw("]");
            }
        }
    }
}

/// 【追加 0.12121】行の書式。pitch: 行の表の行送り (1/40 mm。0 は無し)、feed: 1F 00 の行送りの指定 [折り返し, 行の終わり]、indent: 字下げ [1 行目, 2 行目から, 右] (半角の桁)、
/// center: 中央揃え、cont: 前の段落の途中から分けた続き (字下げは 2 行目からのもの)
#[derive(Clone, Copy, PartialEq, Eq, Default)]
struct Form { pitch: usize, feed: [usize; 2], indent: [u8; 3], center: bool, cont: bool }
impl Form {
    /// 行送りを jtd-layout の [種類, 値] に。1/40 mm の値は種類 8 (1/100 mm)
    fn feed_json(v: usize) -> (f64, f64) { if v & 0x8000 != 0 { (8.0, (v & 0x7FFF) as f64 * 2.5) } else if v < 7 { (v as f64, 0.0) } else { (0.0, 0.0) } }
    fn json(&self, j: &mut Json) {   // 標準と違うものだけ: f 行送り [種類, 値 (, 折り返しの種類, 値)]、i 字下げ [1 行目, 2 行目から, 右]、c 中央揃え
        if self.pitch > 0 { j.k("f").raw("[").num(8.0).sep().num(self.pitch as f64 * 2.5).raw("]"); }
        else if self.feed != [0; 2] {
            let (a, b) = (Self::feed_json(self.feed[1]), Self::feed_json(self.feed[0]));
            j.k("f").raw("[");
            for v in [a.0, a.1, b.0, b.1] { j.sep().num(v); }
            j.raw("]");
        }
        if self.indent != [0; 3] {
            j.k("i").raw("[");
            for v in [self.indent[if self.cont { 1 } else { 0 }], self.indent[1], self.indent[2]] { j.sep().num(v as f64); }
            j.raw("]");
        }
        if self.center { j.k("c").num(1.0); }
    }
}
/// 段落 (改ページの後か、文字、書式) か、罫線のある行
enum Para { Text(bool, Rich, Form), Rule(bool, Line, Form) }
/// 罫線のある行。位置は半角の桁。marks は (桁, 罫線)、cells は罫線の間の文字 (始まり・終わりの桁)、below は行の下の横線 (始まり・終わり、線種と色。位置は半角の半分が単位)
#[derive(Default)]
struct Line { marks: Vec<(usize, Mark)>, cells: Vec<(usize, usize, Rich)>, below: Vec<(usize, usize, (u8, u8))> }
impl Line { fn any(&self) -> bool { !self.marks.is_empty() || !self.cells.is_empty() || !self.below.is_empty() } }   // 罫線か欄があるか

/// 本文を段落と行に組み立てる物。run は見た目の同じ続き (Shift_JIS)、now・next は続きの見た目と次の 1 字の見た目、base は標準の大きさ、
/// above は上の行の、下へ伸びる罫線の桁 (罫線の桁の数え違いを合わせるのに使う)、odd は標準と違う大きさの字が今の欄にあったか、saved は 1E の記録で行送りを差し替える前の値 (1F か段落の終わりで捨てるか戻す)
#[derive(Default)]
struct Build { saved: Option<[usize; 2]>, out: Vec<Para>, text: Rich, open: bool, run: Vec<u8>, seg: Rich, now: Look, next: Look, base: usize, line: Line, col: f64, from: usize, pb: bool, above: Vec<usize>, odd: bool,
    spots: Vec<usize>,   // 【追加 0.12001】spots: 図を置く本文の位置 (小さい順)
    // 【追加 0.12121】deco・decos: 今の字の飾りと飾りの並び、rows: 行の表と次に見る行、form・first: 今の行と、溜めている段落の書式、gothic: ゴシックの書体の番号、
    //   split: 溜めている段落は前の段落の続き
    deco: Deco, decos: Decos, rows: Vec<Row>, row: usize, form: Form, first: Form, gothic: Vec<usize>, split: bool,
    // 【追加 0.12151】figs: Ver.4 の文書に貼った図の数、places: 本文に出てきた図の置き場所 (図の番号, 桁, 幅, 高さ)
    figs: usize, places: Vec<(usize, usize, usize, usize)> }
impl Build {
    /// 【追加 0.12001】本文の位置 i までの図の目印を置く。目印は U+F0000 + 図の順の 1 字 (Shift_JIS からは出てこない字)
    fn spot(&mut self, i: usize, put: &mut usize) {
        while self.spots.get(*put).is_some_and(|&s| s <= i) {
            self.turn();
            if let Some(c) = char::from_u32(0xF0000 + *put as u32) { self.seg.add(&c.to_string(), self.now); }
            *put += 1;
        }
    }
    /// 【追加 0.12151】Ver.4 の図の目印を今の桁に置く (目印の番号は出てきた順)
    fn pin(&mut self, fig: usize, w: usize, h: usize) {
        if w == 0 || h == 0 || self.places.iter().any(|p| p.0 == fig) { return; }
        self.turn();
        if let Some(c) = char::from_u32(0xF0000 + self.places.len() as u32) { self.seg.add(&c.to_string(), self.now); }
        self.places.push((fig, self.at(), w, h));
    }
    /// 桁 from から width 桁になるまで空白を足す
    fn blanks(&mut self, from: f64, width: usize) { while self.col < from + width.min(WIDE_PAD) as f64 { self.char(b' ', 0); } }
    fn turn(&mut self) { let t = sjis_decode(&self.run).replace('\u{FFFD}', "〓"); self.run.clear(); self.seg.add(&t, self.now); }   // 続きを見た目つきで溜める。【追加 0.14091】読めない字は 〓
    fn put(&mut self, s: &[u8], wide: usize) {   // 文字を足す (wide: 半角の桁数)
        let mut k = std::mem::take(&mut self.next);
        (k.line, k.face) = (self.deco.line, self.deco.face);
        if self.deco.up { k.flags |= 8; }   // 【追加 0.12471】.atr の上付き
        if self.deco.wide { k.flags |= 2; }   // 【追加 0.12711】0E〜0F の横倍
        if k != self.now { self.turn(); self.now = k; }
        self.run.extend_from_slice(s);
        let mut w = wide as f64;
        if k.flags & 1 != 0 { w /= 2.0; }
        if k.flags & 2 != 0 { w *= 2.0; }
        if k.size > 0 && self.base > 0 { w *= k.size as f64 / self.base as f64; self.odd = true; }
        self.col += w;
    }
    fn at(&self) -> usize { self.col.round() as usize }   // 今の桁
    fn cell(&mut self) {   // 罫線の前までの文字を 1 つの欄にする
        self.turn();
        let t = std::mem::take(&mut self.seg);
        if !t.blank() { let to = self.at(); self.line.cells.push((self.from, to, t)); }
    }
    fn boxed(&mut self, width: usize, inner: Vec<Para>) {   // 欄 1 つ (幅は半角の桁)。中の段落は \n でつなぐ
        self.cell();
        let mut t = Rich::default();
        for (i, p) in inner.into_iter().enumerate() {
            if i > 0 { t.add("\n", Look::default()); }
            match p { Para::Text(_, x, _) => for (s, k) in x.0 { t.add(&s, k); }, Para::Rule(_, l, _) => for c in l.cells { for (s, k) in c.2.0 { t.add(&s, k); } } }
        }
        t.chomp();
        let from = self.at();
        if !t.blank() { self.line.cells.push((from, from + width, t)); }
        self.from = from + width;
        self.col = self.from as f64;
    }
    fn mark(&mut self, mut m: Mark) {   // 罫線 1 字
        for (k, d) in m.1.iter_mut().zip(self.deco.kinds) { if d > 0 { *k = d; } }   // 【追加 0.12121】飾りの並びの線種
        m.3 = self.deco.colors;
        self.cell();
        let mut c = self.at();
        // 標準と違う大きさの字のある欄は、字の幅の端数で罫線の桁が決まらないので、上の行の近い罫線にそろえる
        // 上の行の線を毎回端から探すので、壊れた長い行 (改行の無い罫線の並び) では行の長さの 2 乗の時間がかかる。そろえるのは紙に収まる数の線の行だけ
        if std::mem::take(&mut self.odd) && self.above.len() <= NEAR {
            let near = (c.saturating_sub(self.from) / 4).clamp(2, 12);
            if let Some(&a) = self.above.iter().filter(|&&a| a >= self.from).min_by_key(|&&a| a.abs_diff(c)) && a.abs_diff(c) <= near && c <= a + 1 { c = a; }   // 【変更 0.14351】左へ寄せるのは 1 桁まで
        }
        // 上へ伸びる縦線の真上に線が無く、1 桁となりにだけあるなら、字の幅の数え違いとみて上の行の線にそろえる
        if m.0 & 2 != 0 && self.above.len() <= NEAR && !self.above.contains(&c)
            && let Some(&a) = self.above.iter().filter(|&&a| a >= self.from && a.abs_diff(c) <= 1 && self.line.marks.last().is_none_or(|l| a >= l.0 + l.1.2)).min_by_key(|&&a| a.abs_diff(c)) { c = a; }
        self.line.marks.push((c, m));
        self.from = c + m.2;
        self.col = self.from as f64;
    }
    /// 行の頭の記録 (1F 00) の中身 ([種類 u8][長さ u8][値] の並び)。種類 2 が行の下の横線で、半角 1 桁に 1 バイト (4 右半分・8 左半分)。
    /// 【変更 0.12151】org は b の始まりの本文の中の位置。横線の桁のバイトにも飾りがあり、右・左の線種と色が入っている (線種 0 は細線)
    fn under(&mut self, b: &[u8], org: usize) {
        let mut i = 0;
        while i + 2 <= b.len() {
            let v = b.get(i + 2..i + 2 + b[i + 1] as usize).unwrap_or(&[]);
            if b[i] == 2 {
                self.line.below.clear();
                for (k, x) in v.iter().enumerate() {
                    let [right, left] = self.decos.at(org + i + 2 + k).below;
                    for (bit, at, (kind, color)) in [(8, k * 2, left), (4, k * 2 + 1, right)] {
                        if x & bit == 0 { continue; }
                        let how = (kind.max(1), color);
                        match self.line.below.last_mut() { Some(p) if p.1 == at && p.2 == how => p.1 = at + 1, _ => self.line.below.push((at, at + 1, how)) }   // 続く線は 1 本に
                    }
                }
            }
            match (b[i], v) {   // 【追加 0.12121】行送り・字下げ・中央揃え
                (4, v) if v.len() >= 4 => self.form.feed = [u16_at(v, 0), u16_at(v, 2)],
                (5, &[a, z, ..]) => (self.form.indent[0], self.form.indent[1]) = (a, z),
                (6, &[_, z, ..]) => self.form.indent[2] = z,
                (12, &[c, ..]) => self.form.center = c == 2,
                _ => {}
            }
            i += 2 + b[i + 1] as usize;
        }
    }
    /// 【追加 0.12121】本文の位置 i が行の表の次の行の頭なら、前の行を閉じ、行送りとページの頭を受け取る
    fn row(&mut self, i: usize) {
        while let Some(r) = self.rows.get(self.row).filter(|r| r.at <= i) {
            let (pitch, top) = (r.pitch, r.top && self.row > 0);
            if self.rest() { self.end(true); }   // 制御の無い、自動の折り返し
            if top && matches!(self.out.last(), Some(Para::Rule(..))) { self.unfeed(); }
            if top && !self.pb { self.part(); self.pb = true; }
            self.form.pitch = pitch;
            self.row += 1;
        }
    }
    fn part(&mut self) {   // 【追加 0.12121】溜めている段落を行の境で分ける (行送りの違う行・ページの境)
        if !self.open { return; }
        self.text.unbreak();
        self.flush();
        self.split = true;
    }
    fn flush(&mut self) {   // 溜めた段落を出す
        if self.open { let (t, f) = (std::mem::take(&mut self.text), self.first); self.push(|pb| Para::Text(pb, t, f)); }
        self.open = false;
        self.split = false;
    }
    fn push(&mut self, f: impl FnOnce(bool) -> Para) { if self.out.len() < PARAS { self.out.push(f(std::mem::take(&mut self.pb))); } }   // 段落を並びに足す (改ページの印は 1 度だけ)
    fn end(&mut self, soft: bool) {   // 行の終わり。soft は折り返し (段落は続く)
        if self.line.any() {
            self.cell();
            self.text.chomp();
            self.flush();
            let l = std::mem::take(&mut self.line);
            self.above = l.marks.iter().filter(|m| m.1.0 & 1 != 0).map(|m| m.0).collect();
            let f = self.form;
            self.push(|pb| Para::Rule(pb, l, f));
        } else {
            self.turn();
            if self.open && self.first != (Form { cont: self.first.cont, ..self.form }) { self.part(); }   // 【追加 0.12121】書式の違う行からは別の段落にする
            if !self.open { self.first = Form { cont: self.split, ..self.form }; }
            for (t, k) in std::mem::take(&mut self.seg).0 { self.text.add(&t, k); }
            self.open = true;
            if soft { self.text.add("\n", self.now); } else { self.flush(); }
        }
        if !soft { self.form = Form { pitch: self.form.pitch, ..Form::default() }; self.saved = None; }   // 【追加 0.12121】行の書式は段落の終わりまで
        self.col = 0.0;
        self.from = 0;
        self.odd = false;
    }
    fn rest(&mut self) -> bool { !self.run.is_empty() || !self.seg.0.is_empty() || self.line.any() }   // 行の途中か
    /// 【追加 0.14091】改ページの直前の罫線の行に付いた行送りの指定は、次の頁へ持ち越さない (持ち越すと行の高さが 0 になり、表の行が重なる)
    fn unfeed(&mut self) { (self.form.feed, self.saved) = ([0; 2], None); }
    fn page(&mut self) {   // 改ページ
        if self.rest() { self.end(false); }
        self.unfeed();
        self.text.chomp();
        self.flush();
        self.col = 0.0;
        self.from = 0;
        self.pb = true;
    }
    fn close(&mut self) {   // 残りの行と段落を出す
        if self.rest() { self.end(false); }
        self.text.chomp();
        if self.text.0.is_empty() { self.open = false; } else { self.flush(); }
    }
    fn finish(mut self) -> Vec<Para> { self.close(); self.out }   // 残りを出して終わる
    /// 文字 1 つ (1 か 2 バイト) を足して、進めるバイト数を返す。文字でなければ 0
    fn char(&mut self, c: u8, d: u8) -> usize {
        match (c, d) {
            (0x20..=0x7E | 0xA1..=0xDF, _) => { self.put(&[c], 1); 1 }
            (0x86, 0xA2..=0xED) => { if let Some(m) = box_mark(c, d) { self.mark(m); } 2 }
            // 2 バイトの半角 (PC-98 の 9・10 区。Shift_JIS の表に無いので 1 バイトに直す)
            (0x85, 0x40..=0x7E) => { self.put(&[d - 0x40 + 0x21], 1); 2 }
            (0x85, 0x80..=0x9E) => { self.put(&[d - 0x80 + 0x60], 1); 2 }
            (0x85, 0x9F..=0xDD) => { self.put(&[d - 0x9F + 0xA1], 1); 2 }
            (0xEB, 0x9F..=0xFC) | (0xEC, 0x40..=0x9E) => { self.put(&[0x81, 0xAC], 2); 2 }   // PC-98 の外字 (76・77 区)。字の形は文書に無いので 〓
            (0x81..=0x9F | 0xE0..=0xFC, 0x40..=0x7E | 0x80..=0xFC) => { self.put(&[c, d], 2); 2 }
            _ => 0,
        }
    }
    /// 次の 1 字の見た目の印 (12 大きさ・半角など、11 下線、1D は Ver.4) を読み、進めるバイト数を返す。印でなければ 0
    fn look(&mut self, c: u8, d: u8, e: u8) -> usize {
        match c {
            0x12 => {
                if e & 0x80 != 0 { self.next.size = (e as usize & 7) << 8 | d as usize; }
                else if e & 2 != 0 { self.next.size = self.base * 2 / 3; }
                else { self.next.flags = d & 0x23 | quarter(d & 0x10 != 0, e & 1 != 0); }   // 【変更 0.12121】1/4 の字
                3
            }
            0x11 => { self.next.gothic = self.gothic.contains(&(d as usize | (e as usize) << 8)); 3 }   // 【変更 0.12121】書体の番号 (0.12093 までは下線と取り違えていた)
            0x1D => {   // 【変更 0.12711】ビット 3 は縦倍 (0x20)、ビット 5 は標準の 2/3 の大きさ
                self.next.flags = d & 0x03 | (d & 8) << 2 | quarter(d & 4 != 0, d & 0x10 != 0);
                if d & 0x20 != 0 { self.next.size = self.base * 2 / 3; }
                2
            }
            _ => 0,
        }
    }
    fn tab(&mut self) {   // タブ。罫線のある行の桁は 8 桁ごとに進める
        let n = 8 - self.at() % 8;
        self.next = Look::default();
        self.put(b"\t", n);
    }
}

/// 【追加 0.12121】1/4 の字の flags (4 下付き、8 上付き)
fn quarter(on: bool, up: bool) -> u8 { if !on { 0 } else if up { 8 } else { 4 } }

/// 【追加 0.12001】貼った花子の図の控え
fn old_figures(b: &[u8], ver: usize) -> Vec<taro_fig::Figure> {
    let (dir, max, base, unit) = (u16_at(b, 0xe2), u16_at(b, 0xe4), u16_at(b, 0xe6), u16_at(b, 0xe8));
    if dir < 0x100 || base == 0 || unit < 32 { return Vec::new(); }
    let mut heads = Vec::new();
    for i in 0..max.min(SECTIONS) {
        let Some(h) = b.get(dir + i * 64..dir + i * 64 + 64) else { break };
        if h[..4] == [0xFF; 4] { break; }
        heads.push(if ver == 3 { u32_at(h, 8) } else { u16_at(h, 8) });
    }
    taro_fig::figures(b, base, unit, &block_table(b, ver, base, unit), &heads)
}

/// Ver.4〜6 の本文の区画を段落に分ける。org は b の始まりの、本文の中の位置 (飾りの並びを引くのに使う)
fn paragraphs(b: &[u8], org: usize, ver: usize, depth: usize, out: &mut Build) {
    paragraphs_in(b, org, ver, depth, out);
    out.close();
}
/// paragraphs の本体。行の途中の欄にも使うので、終わりで段落を閉じない
fn paragraphs_in(b: &[u8], org: usize, ver: usize, depth: usize, out: &mut Build) {
    let (mut i, mut put) = (0, 0);
    let at = |i: usize| b.get(i).copied().unwrap_or(0);
    while i < b.len() && out.out.len() < PARAS {
        if depth == 0 { out.row(i); out.spot(i, &mut put); }
        out.deco = out.decos.at(org + i);
        // 【追加 0.12151】Ver.4 の均等割付。飾りの続く範囲が割り付ける幅で、終わりの A5 (半角の中黒) は幅を示すだけの詰め物
        if ver == 1 && let Some(to) = out.decos.spread_end(org + i).and_then(|to| to.checked_sub(org)).filter(|&to| to <= b.len()) {
            let end = b[i..to].iter().rposition(|&c| c != 0xA5).map_or(i, |k| i + k + 1);
            if spread(&b[i..end], org + i, None, to - end, out) { i = to; continue; }
        }
        let (c, d) = (at(i), at(i + 1));
        let n = out.char(c, d);
        if n > 0 { i += n; continue; }
        let len = u16_at(b, i + 2);
        i += match c {
            0xFE => {
                match d { 0x41 | 0x47 => out.end(false), 0x42 => out.page(), 0x45 | 0x46 | 0x48 => out.end(true), _ => {} }
                2
            }
            0xFD => { if d & 15 != 0 { out.mark((d & 15, [1; 4], if d < 0x80 { 1 } else { 2 }, [0; 4])); } 2 }
            0x1F if d == 0 => { if let Some(f) = out.saved.take() { out.form.feed = f; } out.under(b.get(i + 4..i + len).unwrap_or(&[]), org + i + 4); len.max(4) }
            0x1E if d == 1 => len.max(4),
            0x1E if d == 0x80 && at(i + 8) | at(i + 9) | at(i + 10) | at(i + 11) == 0 => len.max(12),   // 物の参照だけのもの
            0x1E if d == 4 && len > 24 && i + len <= b.len() && spread(&b[i + 12..i + len], org + i + 12, Some(u16_at(b, i + 4)), 0, out) => len,
            0x1E if matches!(d, 0x80 | 4) => 12,   // 見出しだけ飛ばす (中の文字は本文)
            0x1E if d == 5 && len >= 30 && i + len <= b.len() && depth < BOXES => {   // 表の中の欄。中身の段落の終わりは行の終わりではない
                let mut inner = Build { base: out.base, decos: std::mem::take(&mut out.decos), gothic: std::mem::take(&mut out.gothic), ..Build::default() };
                paragraphs(&b[i + 30..i + len], org + i + 30, ver, depth + 1, &mut inner);
                (out.decos, out.gothic) = (std::mem::take(&mut inner.decos), std::mem::take(&mut inner.gothic));
                out.boxed(u16_at(b, i + 4), inner.finish());
                len
            }
            0x1E if d == 5 => 30,
            // Ver.4 の欄。+4 が種類 (3・4・11 は字のある欄)、+8 が幅 (半角の桁)。字の長さが幅より短ければ残りは空き、長ければ前の余りは字ではない
            0x1E if d == 0 && len >= 20 && i + len <= b.len() && matches!(u16_at(b, i + 4), 3 | 4 | 11) && depth < BOXES => {
                let (width, from) = (u16_at(b, i + 8), out.col);
                // 【追加 0.12151】種類 3 で番号 (+16、1 から) のあるものは貼った図の場所。図のかかる行ごとにあり、+18 が 0 の行の 22 バイト目から図の幅と高さ
                if u16_at(b, i + 4) == 3 && (1..=out.figs).contains(&u16_at(b, i + 16)) {
                    if u16_at(b, i + 18) == 0 && len >= 28 { out.pin(u16_at(b, i + 16) - 1, u16_at(b, i + 22), u16_at(b, i + 24)); }
                    out.blanks(from, width);
                    i += len;
                    continue;
                }
                let body = (i + 20).max((i + len).saturating_sub(width));
                paragraphs_in(&b[body..i + len], org + body, ver, depth + 1, out);
                out.blanks(from, width);
                len
            }
            // 【追加 0.12471】Ver.6 の空白の欄: [1E 00][長さ 12][空白の桁数 u16][6 バイト]。0.12431 までは 20 バイト飛ばして、後ろの字が 8 バイト欠けていた
            // (見本の 1 文書・23 か所。Ver.4 の 1E 00 は 1,789 個とも長さ 20 以上、Ver.5 には無い)
            0x1E if d == 0 && ver == 3 && len == 12 => { out.blanks(out.col, u16_at(b, i + 4)); 12 }
            // 【追加 0.12821】Ver.4 の行送りの指定: [1E 00][長さ 20][種類 10]…[+16 折り返し][+18 行の終わり]。値は 1F 00 の種類 4 と同じ (1 = 0、2 = 1/2 …)。その行だけに使う (次の行の頭で戻す)
            0x1E if d == 0 && ver == 1 && len == 20 && i + 20 <= b.len() && u16_at(b, i + 4) == 10 => { out.saved.get_or_insert(out.form.feed); out.form.feed = [u16_at(b, i + 16), u16_at(b, i + 18)]; 20 }
            0x1E if d == 0 => 20,
            0x1C => { out.put(&[0x81, 0xAC], 2); 3 }   // 外字は 〓 (Shift_JIS の 81AC)
            0x11 | 0x12 | 0x1D => out.look(c, d, at(i + 2)),
            0x09 => { out.tab(); if ver == 1 { 3 } else { 1 } }
            _ => 1,   // 意味の分からない制御は飛ばす
        };
    }
}

/// 均等割付の欄 (1E 04)。欄の幅 (半角の桁) に合わせて、字の間へ空白を同じように配る。文字だけの欄でなければ何もせず false。
/// 【変更 0.12151】width が None なら、字の幅に tail 桁を足した幅にする (Ver.4)
fn spread(b: &[u8], org: usize, width: Option<usize>, tail: usize, out: &mut Build) -> bool {
    let (b, org) = if b.starts_with(&[0x1E, 0x80]) { (&b[12..], org + 12) } else { (b, org) };   // 中の見出し
    let mut probe = Build { base: out.base, now: out.now, next: out.next, ..Build::default() };
    let (mut ends, mut i) = (Vec::new(), 0);
    let at = |i: usize| b.get(i).copied().unwrap_or(0);
    while i < b.len() {
        let n = probe.char(at(i), at(i + 1));
        if n > 0 { i += n; ends.push(i); continue; }
        match probe.look(at(i), at(i + 1), at(i + 2)) { 0 => return false, n => i += n }   // 見た目の印は次の字に付く
    }
    if ends.is_empty() || probe.line.any() { return false; }
    let pad = width.map_or(tail, |w| w.saturating_sub(probe.at()));
    if pad > WIDE_PAD { return false; }
    let gaps = (ends.len() - 1).max(1);
    i = 0;
    for (k, &to) in ends.iter().enumerate() {
        while i < to { out.deco = out.decos.at(org + i); i += match out.look(at(i), at(i + 1), at(i + 2)) { 0 => out.char(at(i), at(i + 1)).max(1), n => n }; }
        if k < gaps { for _ in pad * k / gaps..pad * (k + 1) / gaps { out.char(b' ', 0); } }
    }
    true
}

/// Ver.2・3 (.jxw) の本文 (Shift_JIS の文字と CR LF だけのファイル) を段落に分ける。制御のバイトが多ければ None
fn plain(b: &[u8], atr: &[u8]) -> Option<Vec<Para>> {
    let b = &b[..b.iter().position(|&c| c == 0x1A).unwrap_or(b.len())];   // 1A が終わり
    if b.is_empty() || !b.contains(&b'\n') { return None; }
    let (mut out, mut i, mut bad) = (Build { decos: decos_atr(atr, b.len()), ..Build::default() }, 0, 0usize);
    let mut wide = false;   // 【追加 0.12711】0E から 0F までは横倍
    while i < b.len() && out.out.len() < PARAS {
        out.deco = out.decos.at(i);   // 【追加 0.12121】
        out.deco.wide = wide;
        let (c, d) = (b[i], b.get(i + 1).copied().unwrap_or(0));
        let n = out.char(c, d);
        if n > 0 { i += n; continue; }
        match c {
            b'\n' => { while out.run.last() == Some(&b' ') && !out.line.any() { out.run.pop(); } out.end(false); wide = false; }
            b'\r' => {}
            0x0E => wide = true,
            0x0F => wide = false,
            0x09 => out.tab(),
            0x0C => out.page(),
            _ => bad += 1,
        }
        i += 1;
    }
    (bad * 100 <= b.len()).then(|| out.finish())
}

/// Ver.2・3 の用紙の設定 (.ctl) から用紙と表題を読む。文字の大きさの決まりは分からないので 3.4 mm とし、字送りより大きければ taro_old が字送りの大きさにする
fn page_ctl(b: &[u8]) -> (Option<Page>, String) {
    if b.len() < 0x80 || !matches!(b[0], b'v' | b'V') || b[3] != b'.' { return (None, String::new()); }
    let v = |o: usize| u16_at(b, o) * 4;   // 0.1 mm → 1/40 mm
    let p = Page { h: v(0x16), w: v(0x18), left: v(0x20), right: v(0x22), top: v(0x24), bottom: v(0x26), chars: u16_at(b, 0x28), lines: u16_at(b, 0x2a), size: 136, gap: None };
    (sane(p), title(&b[0x40..0x80]))
}
/// .ctl が無いときの用紙。いちばん長い行が入る字数 (半角 80〜200 桁) の A4 (半角 100 桁を超えるなら横) にする。折り返して表の罫線が崩れるより、小さくても形が残るほうを取る
fn page_guess(paras: &[Para]) -> Option<Page> {
    let wide = |t: &Rich| t.0.iter().flat_map(|x| x.0.chars()).map(|c| if (c as u32) < 0x100 || (0xFF61..=0xFF9F).contains(&(c as u32)) { 1 } else { 2 }).sum::<usize>();
    let most = paras.iter().map(|p| match p {
        Para::Text(_, t, _) => wide(t),
        Para::Rule(_, l, _) => l.marks.iter().map(|m| m.0 + m.1.2).chain(l.cells.iter().map(|c| c.1)).max().unwrap_or(0),
    }).max().unwrap_or(0).next_multiple_of(2);
    let (chars, on_side) = (most.clamp(80, 200), most > 100);
    let (w, h) = if on_side { (11880, 8400) } else { (8400, 11880) };
    let lines = (h - 1600) * chars / (w - 1600) / 4;   // 行送りは全角の字送りの 2 倍ほど
    sane(Page { w, h, left: 800, right: 800, top: 800, bottom: 800, chars, lines, size: 136, gap: None })
}
/// 表題 (Shift_JIS、0 で終わる)
fn title(t: &[u8]) -> String { sjis_decode(&t[..t.iter().position(|&c| c == 0).unwrap_or(t.len())]).trim().to_string() }

// ---- Ver.4 のかき混ぜ
pub(crate) fn step(x: u16, k: u16) -> u16 { x.rotate_left(1) ^ if x & 0x80 != 0 { k } else { 0 } }   // 鍵の列の次の値
/// 鍵の列で元に戻す
pub(crate) fn unmix(b: &[u8], start: u16, k: u16) -> Vec<u8> {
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
        let two = matches!(c, 0x81..=0x84 | 0x88..=0x9F | 0xE0..=0xEA) && matches!(d, 0x40..=0x7E | 0x80..=0xFC)
            || matches!((c, d), (0xFE, 0x41) | (0xFD, 0x83..) | (0x1D | 0x1F, _));
        if two { ok += 2; i += 2; continue; }
        if matches!(c, 0 | 0x20..=0x7E) { ok += 1; }
        i += 1;
    }
    ok as f64 / b.len().max(1) as f64
}
/// Ver.4 の本文の区画を元に戻す。文字として読めなければ None
fn unmix_body(b: &[u8]) -> Option<Vec<u8>> {
    let head = &b[..b.len().min(V4_BLOCK)];
    let (mut start, mut best) = (0u16, -1.0);
    for hi in 0..=255u16 {
        for lo in [0x26, 0x27] {
            let s = hi << 8 | lo;
            let v = text_like(&unmix(head, s, s ^ 0xC245));
            if v > best { (start, best) = (s, v); }
        }
    }
    (best >= V4_LIKE).then(|| unmix(b, start, start ^ 0xC245))
}

/// 用紙の値が筋の通るものだけを返す
fn sane(p: Page) -> Option<Page> {
    let ok = (2000..=40000).contains(&p.w) && (2000..=40000).contains(&p.h) && p.left + p.right + 400 < p.w && p.top + p.bottom + 400 < p.h
        && (8..=400).contains(&p.chars) && (1..=200).contains(&p.lines) && (40..=2000).contains(&p.size);
    ok.then_some(p)
}

/// Ver.5・6 の書式の区画から用紙を読む
fn page_v56(b: &[u8]) -> Option<Page> {
    let (mut paper, mut grid) = (None, None);
    for (tag, c) in records(b) {
        if tag == 0x3061 && c.len() >= 16 { paper = Some([4, 6, 8, 10, 12, 14].map(|o| u16_at(c, o))); }
        if tag == 0x3062 && c.len() >= 22 { grid = Some([2, 14, 20, 4].map(|o| u16_at(c, o))); }
    }
    let (p, g) = (paper?, grid?);
    let gap = p[1].checked_sub(p[2] + p[3]).and_then(|w| w.checked_sub(g[0] * g[3] * 2)).filter(|_| g[0] * g[3] > 0);   // 【追加 0.12151】字数 × 字送りの行が 2 つ入るなら 2 段組 (見本 1 つから。段の数の欄は見つかっていない)
    sane(Page { h: p[0], w: p[1], left: p[2], right: p[3], top: p[4], bottom: p[5], chars: g[0], lines: g[1], size: g[2], gap })
}

/// Ver.4 の書式の区画から用紙を読む。並びは固定で、0x2a から用紙、0x18c に文字の大きさ
fn page_v4(b: &[u8]) -> Option<Page> {
    if b.len() < 2 { return None; }
    let start = u16::from_be_bytes([b[0], b[1]]);   // 元の頭の 2 バイトが 0 なので、鍵の列の最初の値がそのまま出ている
    let c = unmix(b, start, start ^ 0xF789);
    let v = |o: usize| u16_at(&c, o);
    // 【追加 0.12151】2 段組。0x48 が段の間、0x4e が 0 の文書だけが 2 段だった (見本 3 つ)。取り違えないよう、1 行の字が段に入ることも確かめる
    let gap = (v(0x4e) == 0 && v(0x34) + v(0x36) + v(0x48) + v(0x3c) * v(0x18c) <= v(0x2c)).then_some(v(0x48));
    sane(Page { h: v(0x2a), w: v(0x2c), left: v(0x34), right: v(0x36), top: v(0x38), bottom: v(0x3a), chars: v(0x3c), lines: v(0x3e), size: v(0x18c), gap })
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

/// 【追加 0.12151】横線の線種と、黒でなければ色を足して閉じる
fn put_kind(j: &mut Json, (kind, color): (u8, u8)) { j.sep().num(kind as f64); if color != 0 { j.sep().num(color as f64); } j.raw("]"); }
/// 罫線のある行を JSON にする: cells [[左, 右, 文字]]、v 縦線 [[位置, 上に出る, 下に出る, 線種, 線種 (, 色, 色)]]、m 横線 [[左, 右, 線種 (, 色)]]、u 行の下の横線 (m と同じ形)、w 行の幅。
/// 位置は jtd-layout の格子 (全角 1 字の 1/4) で、線は罫線の字の中央を通る
fn put_line(j: &mut Json, pb: bool, l: &Line, f: &Form) {
    j.raw("{").k("b").num(pb as u8 as f64).k("cells").raw("[");
    let mut width = 0;
    for (a, z, t) in &l.cells { width = width.max(z * 2); j.sep().raw("[").num((a * 2) as f64).sep().num((z * 2) as f64).sep(); t.json(j); j.raw("]"); }
    j.raw("]").k("v").raw("[");
    let mut across: Vec<(usize, usize, (u8, u8))> = Vec::new();
    for &(c, (dirs, [down, up, right, left], w, ink)) in &l.marks {
        let x = c * 2;   // 字の幅は格子 w × 2 つ分なので、中央は x + w
        width = width.max(x + w * 2);
        if dirs & 3 != 0 {
            j.sep().raw("[").num((x + w) as f64).sep().raw(if dirs & 2 != 0 { "true" } else { "false" }).sep().raw(if dirs & 1 != 0 { "true" } else { "false" });
            j.sep().num(up as f64).sep().num(down as f64);
            if ink[0] | ink[1] != 0 { j.sep().num(ink[1] as f64).sep().num(ink[0] as f64); }   // 【追加 0.12151】色 (上, 下)
            j.raw("]");
        }
        for (bit, a, z, kind) in [(8, x, x + w, (left, ink[3])), (4, x + w, x + w * 2, (right, ink[2]))] {   // 【変更 0.12121】左右で線種が違うことがある
            if dirs & bit == 0 { continue; }
            match across.last_mut() { Some(p) if p.1 == a && p.2 == kind => p.1 = z, _ => across.push((a, z, kind)) }   // 続く横線は 1 本に
        }
    }
    j.raw("]").k("m").raw("[");
    for (a, z, k) in across { j.sep().raw("[").num(a as f64).sep().num(z as f64); put_kind(j, k); }
    j.raw("]").k("u").raw("[");
    for &(a, z, k) in &l.below { width = width.max(z); j.sep().raw("[").num(a as f64).sep().num(z as f64); put_kind(j, k); }
    j.raw("]").k("w").num(width as f64);
    f.json(j);
    j.raw("}");
}

/// 【追加 0.12121】柱: 場所 (jtd-layout の番号。2 上、6 下の文字、8 下のページ番号)、揃え (0 左・1 中央・2 右)、用紙の端からの距離 (1/40 mm)、文字 (「?」がページ番号)
struct Head { place: u8, align: usize, dist: usize, text: String }
/// 【追加 0.12121】Ver.5・6 の書式の区画の記録を [印, 中身] で順に返す
fn records(b: &[u8]) -> Vec<(usize, &[u8])> {
    let (mut i, mut out) = (4, Vec::new());
    while i + 4 <= b.len() {
        let (tag, len) = (u16_at(b, i), u16_at(b, i + 2));
        if len < 4 || i + len > b.len() { break; }
        out.push((tag, &b[i + 4..i + len]));
        i += len;
    }
    out
}
/// 【追加 0.12121】柱とページ番号、開始のページ番号。
/// 0x306a ページ番号 (+2 のビット 0 が出す印、+4 から「- ? -」の形の文字)、0x306c (+4 下の端からの距離)、0x3069 (+8 開始の番号)、
/// 0x3071・0x3073 上・下の柱 (+2 端からの距離、+4 の下の 2 ビットが揃えで 3 は出さない)、0x3072・0x3074 その文字。「％Ｆ」はファイル名、「％Ｄ」「％Ｔ」は印刷した日付と時刻 (出せないので除く)
fn heads(b: &[u8], file: &str) -> (Vec<Head>, usize) {
    let r = records(b);
    let of = |tag: usize| r.iter().find(|x| x.0 == tag).map_or(&[][..], |x| x.1);
    let mut out = Vec::new();
    for (place, set, text) in [(2, 0x3071, 0x3072), (6, 0x3073, 0x3074)] {
        let (align, t) = (u16_at(of(set), 4) & 3, title(of(text).get(2..).unwrap_or(&[])));
        let t = t.replace("％Ｆ", file).replace("％Ｄ", "").replace("％Ｔ", "");
        if align < 3 && of(set).len() >= 6 && !t.trim().is_empty() { out.push(Head { place, align, dist: u16_at(of(set), 2), text: t }); }
    }
    let form = title(of(0x306a).get(4..).unwrap_or(&[]));
    if u16_at(of(0x306a), 2) & 1 != 0 && form.contains('?') { out.push(Head { place: 8, align: 1, dist: u16_at(of(0x306c), 4), text: form }); }
    (out, u16_at(of(0x3069), 8))
}
/// 【追加 0.12121】ゴシックの書体の番号。0x30a1 は 2 バイトの後に 64 バイトずつ [?][番号][…]、+8 が種類 (1 明朝、2 ゴシック、3 欧文)
fn gothic_faces(b: &[u8]) -> Vec<usize> {
    records(b).iter().filter(|x| x.0 == 0x30a1).flat_map(|x| x.1.get(2..).unwrap_or(&[]).as_chunks::<64>().0).filter(|f| f[8] == 2).map(|f| u16_at(&f[..], 2)).collect()
}

/// 古い一太郎の文書を読む。mode 0 = 「DOC\0」の文書 (Ver.4〜6)、1 = それ以外 (Ver.2・3。読めなければ文字を拾う)。q は Ver.2・3 の用紙の設定 (.ctl。無ければ長さ 0)、
/// a は Ver.2・3 の飾り (.atr。同じ)、f はファイル名 (UTF-8。柱の「％Ｆ」に入れる)。
/// 結果 (JSON): { ver, title, salvaged, page: [幅, 高さ, 左, 右, 上, 下, 半角の字数, 行数, 文字の大きさ (長さは mm、大きさは pt) (, 2 段組の段の間)] か null,
///   pics: 【追加 0.12001】貼った図 [[置き場所の番号 (本文の目印 U+F0000 + 番号。無ければ -1), 0 左・1 右・2 中央・3 左端から x, 枠の幅, 高さ, 図の幅, 高さ (mm), SVG, 図の文字, x (mm)]]、
///   rows: 【追加 0.12121】行の表で行を分けたか、heads: 柱 [[場所, 揃え, 用紙の端からの距離 mm, 文字]]、start: 開始のページ番号、
///   paras: [文字 (折り返しは \n。飾りがあれば [[文字, 大きさ pt か 0, 1 半角・2 横倍・4 下付き・8 上付き・32 縦倍, 下線の線種, ゴシック (, 1 太字・2 斜体・4 取消線・8 囲み・16 縦書き用の字形, 色 1〜7, 網掛け)]]) か { b: 改ページの後, t: 同じ, f・i・c (Form::json) } か { b, cells, v, m, u, w, f } (罫線のある行)] }。
/// 0 = 読めた、1 = この形ではない、2 = 本文を元に戻せない (Ver.4)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn taro_old(p: *const u8, n: usize, q: *const u8, m: usize, a: *const u8, z: usize, f: *const u8, w: usize, mode: u32) -> i32 { unsafe {
    let b = bytes(p, n);
    let (mut paras, mut page, mut ver, mut name, mut salvaged) = (Vec::new(), None, 0, String::new(), false);
    let (mut pics, mut spots) = (Vec::new(), Vec::new());
    let (mut top, mut start, mut rows) = (Vec::new(), 1, false);
    if mode == 1 {
        if m > 0 { (page, name) = page_ctl(bytes(q, m)); }
        match plain(b, bytes(a, z)) {
            Some(v) => { paras = v; page = page.or_else(|| page_guess(&paras)); }
            None => { salvaged = true; paras.extend(salvage(b).into_iter().map(|t| Para::Text(false, Rich(vec![(t, Look::default())]), Form::default()))); }
        }
        if paras.is_empty() { return 1; }
    } else {
        if b.len() < 0x100 || &b[..4] != b"DOC\0" { return 1; }
        ver = u16_at(b, 0x12);
        if !(1..=3).contains(&ver) { return 1; }
        name = title(&b[0x40..0x80]);
        let secs = sections(b, ver);
        if let Some(s) = secs.iter().find(|s| s.kind == 0) { page = if ver == 1 { page_v4(&s.data) } else { page_v56(&s.data) }; }
        let of = |kind: usize| secs.iter().find(|s| s.kind == kind && !s.fig).map_or(&[][..], |s| &s.data);
        if ver > 1 {   // 【追加 0.12001】貼った花子の図
            pics = old_figures(b, ver);
            (top, start) = heads(of(0), &String::from_utf8_lossy(bytes(f, w)));   // 【追加 0.12121】柱とページ番号
            if !pics.is_empty() { spots = taro_fig::places(of(21), of(14)); }
            spots.retain(|p| p.fig < pics.len());
        }
        if ver == 1 && let Some(s) = secs.iter().find(|s| s.fig && s.kind == 4) {   // 【追加 0.12151】【変更 0.12171】図の中の文字 (種類 2) と、物の目次 (種類 7)
            let of = |k: usize| secs.iter().find(|s| s.fig && s.kind == k).map_or(&[][..], |s| &s.data);
            pics = taro_fig::figures_v4(&s.data, of(2), of(7));
        }
        let mut build = Build { figs: if ver == 1 { pics.len() } else { 0 }, spots: spots.iter().map(|p| p.at).collect(), base: page.as_ref().map_or(0, |p| p.size), gothic: if ver > 1 { gothic_faces(of(0)) } else { Vec::new() }, ..Build::default() };
        let (mut found, mut locked) = (false, false);
        for s in secs.iter().filter(|s| s.kind == 2 && !s.fig) {
            if ver == 1 {
                match unmix_body(&s.data) { Some(t) => {
                    if !found { build.decos = decos_v4(of(3), t.len()); }   // 【追加 0.12121】飾りは 1 つ目の本文のもの
                    found = true;
                    paragraphs(&t, 0, ver, 0, &mut build);
                    build.decos = Decos::default();
                } None => locked = true }
            } else {
                let len = u32_at(&s.data, 0).min(s.data.len());
                if len > 4 {
                    if !found { (build.decos, build.rows) = (decos_v56(of(3), of(15), len - 4), row_table(of(14), len - 4)); rows = !build.rows.is_empty(); }   // 【追加 0.12121】
                    paragraphs(&s.data[4..len], 0, ver, 0, &mut build);
                    (build.decos, build.rows) = (Decos::default(), Vec::new());
                }
                found = true;
            }
        }
        // 【追加 0.12121】目録に項目が 1 つも無いのは、何も書かずに保存した文書 (中身は空)
        found |= secs.is_empty() && b.get(u16_at(b, 0xe2)..).is_some_and(|d| d.starts_with(&[0xFF; 4]));
        if !found { return if locked { 2 } else { 1 }; }
        for &(fig, col, w, h) in &build.places { spots.push(taro_fig::Place { at: 0, fig, side: 3, w, h, x: page.as_ref().map_or(0, |p| col * p.across() / p.chars) }); }   // 【追加 0.12151】
        paras = build.finish();
    }
    let mut j = Json::new();
    j.raw("{").k("ver").num(ver as f64).k("title").str(&name).k("salvaged").raw(if salvaged { "true" } else { "false" }).k("page");
    match page {
        None => { j.raw("null"); }
        Some(p) => {
            j.raw("[");
            for v in [p.w, p.h, p.left, p.right, p.top, p.bottom] { j.sep().num(v as f64 / 40.0); }
            // 字送りより大きい文字は、字送りの大きさにする (古い一太郎は升目に字を置くので、1 行の字数は変わらない)
            let size = (p.size as f64).min(p.across() as f64 / p.chars as f64 * 2.0);
            j.sep().num(p.chars as f64).sep().num(p.lines as f64).sep().num((size / 40.0 * 72.0 / 25.4 * 2.0).round() / 2.0);
            if let Some(g) = p.gap { j.sep().num(g as f64 / 40.0); }   // 【追加 0.12151】段の間 (mm)
            j.raw("]");
        }
    }
    j.k("pics").raw("[");
    let mut svg_total = 0usize;   // 【追加】同じ図を指す置き場所が多くても、SVG の写しは合わせて 64 MiB まで
    let mut put = |at: f64, side: usize, w: usize, h: usize, x: usize, f: &taro_fig::Figure| {
        svg_total = svg_total.saturating_add(f.svg.len());
        let svg = if svg_total > 64 << 20 { "" } else { &f.svg[..] };
        j.sep().raw("[").num(at).sep().num(side as f64);
        for v in [w, h, f.w, f.h] { j.sep().num(v as f64 / 40.0); }
        j.sep().str(svg).sep().str(&f.text).sep().num(x as f64 / 40.0).raw("]");
    };
    for (i, p) in spots.iter().enumerate() { put(i as f64, p.side, p.w, p.h, p.x, &pics[p.fig]); }
    for (i, f) in pics.iter().enumerate() { if !spots.iter().any(|p| p.fig == i) { put(-1.0, 0, f.w, f.h, 0, f); } }   // 置き場所の分からない図
    // 【追加 0.12121】
    j.raw("]").k("rows").raw(if rows { "true" } else { "false" }).k("start").num(if (1..=9999).contains(&start) { start as f64 } else { 1.0 }).k("heads").raw("[");
    for h in &top { j.sep().raw("[").num(h.place as f64).sep().num(h.align as f64).sep().num(h.dist as f64 / 40.0).sep().str(&h.text).raw("]"); }
    j.raw("]").k("paras").raw("[");
    for p in &paras {
        j.sep();
        match p {
            Para::Text(false, t, f) if *f == Form::default() => t.json(&mut j),
            Para::Text(pb, t, f) => { j.raw("{").k("b").num(*pb as u8 as f64).k("t"); t.json(&mut j); f.json(&mut j); j.raw("}"); }
            Para::Rule(pb, l, f) => put_line(&mut j, *pb, l, f),
        }
    }
    j.raw("]}");
    set_result(j.s.into_bytes());
    0
}}
