// 【追加 0.10611】一太郎の本文の字句を段落・表・改ページ・画像の参照の組の並び (blocks) にする所と、枠 (LayoutBoxText) の文字
// (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、なるべく Rust/WebAssembly で。直すときに両方を触らずに済むように」)。
// 0.10610 までの src/office-core/jtd/entry.ts の paragraphs (0.247・0.249 表・0.251 文字の無い表・0.254 画像の参照) と layoutBoxes (0.249) をそのまま写した。
// 前の TypeScript は tests/unit/ref/jtd-ts.ts に凍結し、tests/unit/wasm-kernels-10611.test.ts が同じ結果かを比べる。
//   jtd_paragraphs: 字句 (jtd_parse の結果と同じ形を JS が作って渡す) → blocks を u32 の並びで (文字は字句の番号と位置。JS が字句の文字から切り出し、画像の参照は字句の物に戻す)
//   jtd_layout_boxes: LayoutBoxText → [{ index, truncated, blocks }] の JSON。画像の参照は字句の物 ({ kind, frameRef, byteStart }) のまま
//
// blocks の形: 段落 = { items: [{ text } | { base, rt }] }、改ページ = { page: true }、
//   表 = { rows: [[セル = 段落の配列, …], …] } (セルの印で始まり、制御コード 0x0E で行が終わる)、画像の参照の組 = { anchors: [字句, …] }

use crate::jtd::scan::parse_tokens;
use crate::jtd::pic::json_u16;
use crate::{bytes, set_result};

/// 段落の中の 1 つ。Text は字句 k の文字の s から l 字 (改行で分けた片)、Whole は字句 k (インライン) の文字そのまま、Ruby は字句 k (親文字) と k + 1 (読み)
pub(crate) enum Item { Text(u32, u32, u32), Whole(u32), Ruby(u32) }
pub(crate) enum Block { Para(Vec<Item>), Page, Table(Vec<Vec<Vec<Block>>>), Anchors(Vec<u32>) }   // 本文のかたまり (Para 段落・Page 改ページ・Table 表 (行・セル・中身)・Anchors 図などの目印の番号)

/// office-core/jtd/entry.ts の space (\s とは少し違う: 0x1C〜0x1F を含み、0xA0・0x2007・0x202F・0xFEFF を含まない)。サロゲートは空白でない
fn space(c: u16) -> bool {
    matches!(c, 9..=13 | 0x1c..=0x20 | 0x1680 | 0x2000..=0x2006 | 0x2008..=0x200a | 0x2028 | 0x2029 | 0x205f | 0x3000)
}
pub(crate) fn blank(s: &[u16]) -> bool { s.iter().all(|&c| space(c)) }   // 空白の字だけか
/// 本文の後ろに付く書式領域のかけら: /^[\sЀҐ︔​]*$/ (JS の \s と Ѐ・Ґ・︔・ゼロ幅の空白)
fn junk(s: &[u16]) -> bool {
    s.iter().all(|&c| matches!(c, 9..=13 | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff | 0x400 | 0x490 | 0xfe14 | 0x200b))
}
/// 表の見えている文字がすべて空白か (office-core/jtd/entry.ts の blank(textOf([table])))。ルビは親文字だけ
fn table_blank(rows: &[Vec<Vec<Block>>], toks: &[Tok]) -> bool {
    rows.iter().all(|r| r.iter().all(|c| c.iter().all(|b| match b {
        Block::Para(items) => items.iter().all(|x| blank(item_text(x, toks))),
        _ => true,
    })))
}
/// 項目の見えている文字 (ルビは親文字)
pub(crate) fn item_text<'a>(x: &Item, toks: &[Tok<'a>]) -> &'a [u16] {
    match *x { Item::Text(k, s, l) => &toks[k as usize].text[s as usize..(s + l) as usize], Item::Whole(k) | Item::Ruby(k) => toks[k as usize].text }
}

pub(crate) struct Tok<'a> { pub(crate) kind: u32, pub(crate) a: u32, pub(crate) b: u32, pub(crate) text: &'a [u16] }   // 字句 1 つ (種類・値 2 つ・文字)

struct State { out: Vec<Block>, cur: Vec<Item>, table: Option<Vec<Vec<Vec<Block>>>>, row: Option<Vec<Vec<Block>>>, cell: Option<Vec<Block>> }   // 字句をかたまりに組み立てる作業の状態 (出力・今の段落・今の表と行とセル)
impl State {
    fn target(&mut self) -> &mut Vec<Block> { match self.cell.as_mut() { Some(c) => c, None => &mut self.out } }   // いまの書き込み先 (セルの中ならそのセル、そうでなければ本文)
    fn end(&mut self) { let items = std::mem::take(&mut self.cur); self.target().push(Block::Para(items)); }   // いまの段落を閉じて書き込み先に足す
    fn end_cell(&mut self) {   // セルを閉じて行に足す (中身が空なら空の段落を 1 つ入れる)
        if let Some(c) = self.cell.as_ref() {
            if !self.cur.is_empty() || c.is_empty() { self.end(); }
            let c = self.cell.take().unwrap();
            if let Some(r) = self.row.as_mut() { r.push(c); }
        }
    }
    fn end_row(&mut self) {   // 行を閉じて表に足す
        self.end_cell();
        if let Some(r) = self.row.take() && let Some(t) = self.table.as_mut() { t.push(r); }
    }
    fn end_table(&mut self, toks: &[Tok]) {   // 表を閉じて本文に足す (中身がすべて空の表は足さない)
        self.end_row();
        if let Some(t) = self.table.take() && !t.is_empty() && !table_blank(&t, toks) { self.out.push(Block::Table(t)); }
    }
}

/// office-core/jtd/entry.ts の paragraphs
pub(crate) fn paragraphs(toks: &[Tok]) -> Vec<Block> {
    let mut s = State { out: Vec::new(), cur: Vec::new(), table: None, row: None, cell: None };
    let mut k = 0;
    while k < toks.len() {
        let t = &toks[k];
        match t.kind {
            4 => {
                if s.table.is_none() { if !s.cur.is_empty() { s.end(); } s.table = Some(Vec::new()); }
                s.end_cell();
                if s.row.is_none() { s.row = Some(Vec::new()); }
                s.cell = Some(Vec::new());
            }
            3 if t.a == 14 => {
                if s.table.is_some() { s.end_row(); }
                else if !s.cur.is_empty() && !s.cur.iter().all(|x| !matches!(x, Item::Ruby(_)) && blank(item_text(x, toks))) { s.end(); }
            }
            0 => {
                // 表の行が終わった後に文字が来たら、表はそこまで
                let tx = t.text;
                if s.table.is_some() && s.row.is_none() { if blank(tx) { k += 1; continue; } s.end_table(toks); }
                // tx.replace(/\r\n?/g, '\n').split(/[\n\v]/) の i 番目の前で段落を閉じ、空でない片を足す
                let mut from = 0;
                let mut i = 0;
                while i <= tx.len() {
                    let c = if i < tx.len() { tx[i] } else { 0 };
                    if i == tx.len() || c == 10 || c == 11 || c == 13 {
                        if i > from { s.cur.push(Item::Text(k as u32, from as u32, (i - from) as u32)); }
                        if i == tx.len() { break; }
                        if c == 13 && i + 1 < tx.len() && tx[i + 1] == 10 { i += 1; }
                        s.end();
                        from = i + 1;
                    }
                    i += 1;
                }
            }
            1 => {
                if s.table.is_some() && s.row.is_none() { s.end_table(toks); }
                let n = toks.get(k + 1);
                if t.a == 3 && n.is_some_and(|n| n.kind == 2 && n.a == 0x82) { s.cur.push(Item::Ruby(k as u32)); k += 1; }
                else { s.cur.push(Item::Whole(k as u32)); }
            }
            3 if t.a == 12 => {
                s.end_table(toks);
                if !s.cur.is_empty() { s.end(); }
                s.out.push(Block::Page);
            }
            5 => {
                // 画像の参照。間に文字の無い参照は 1 つの組 (横に並べる) にまとめる
                if !s.cur.is_empty() { s.end(); }
                let list = s.target();
                if let Some(Block::Anchors(a)) = list.last_mut() { a.push(k as u32); } else { list.push(Block::Anchors(vec![k as u32])); }
            }
            _ => {}
        }
        k += 1;
    }
    s.end_table(toks);
    if !s.cur.is_empty() { s.end(); }
    // 本文の後ろに付く書式領域のかけら (Ѐ Ґ ︔ など) と空の段落は落とす
    while let Some(p) = s.out.last() {
        let drop = match p { Block::Page => true, Block::Para(items) => items.iter().all(|x| !matches!(x, Item::Ruby(_)) && junk(item_text(x, toks))), _ => false };
        if drop { s.out.pop(); } else { break; }
    }
    s.out
}

/// blocks の JSON (枠の文字)。画像の参照は字句の物 ({ kind, frameRef, byteStart }) で書く
pub(crate) fn write_blocks(o: &mut Vec<u8>, blocks: &[Block], toks: &[Tok]) {
    o.push(b'[');
    for (i, b) in blocks.iter().enumerate() {
        if i > 0 { o.push(b','); }
        match b {
            Block::Para(items) => {
                o.extend_from_slice(b"{\"items\":[");
                for (j, x) in items.iter().enumerate() {
                    if j > 0 { o.push(b','); }
                    match x {
                        &Item::Ruby(k) => { o.extend_from_slice(b"{\"base\":"); json_u16(o, toks[k as usize].text); o.extend_from_slice(b",\"rt\":"); json_u16(o, toks[k as usize + 1].text); o.push(b'}'); }
                        _ => { o.extend_from_slice(b"{\"text\":"); json_u16(o, item_text(x, toks)); o.push(b'}'); }
                    }
                }
                o.extend_from_slice(b"]}");
            }
            Block::Page => o.extend_from_slice(b"{\"page\":true}"),
            Block::Table(rows) => {
                o.extend_from_slice(b"{\"rows\":[");
                for (j, r) in rows.iter().enumerate() {
                    if j > 0 { o.push(b','); }
                    o.push(b'[');
                    for (m, c) in r.iter().enumerate() { if m > 0 { o.push(b','); } write_blocks(o, c, toks); }
                    o.push(b']');
                }
                o.extend_from_slice(b"]}");
            }
            Block::Anchors(a) => {
                o.extend_from_slice(b"{\"anchors\":[");
                for (j, &k) in a.iter().enumerate() {
                    if j > 0 { o.push(b','); }
                    let t = &toks[k as usize];
                    o.extend_from_slice(format!("{{\"kind\":\"imageAnchor\",\"frameRef\":{},\"byteStart\":{}}}", t.a, t.b).as_bytes());
                }
                o.extend_from_slice(b"]}");
            }
        }
    }
    o.push(b']');
}

pub(crate) fn toks_of<'a>(raw: &[[u32; 4]], text: &'a [u16]) -> Vec<Tok<'a>> {   // 生の (種類・値・文字の範囲) の並びから、文字の断片つきの記号の並びを作る
    let sl = |s: u32, n: u32| -> &'a [u16] { let s = (s as usize).min(text.len()); &text[s..(s + n as usize).min(text.len())] };
    raw.iter().map(|t| match t[0] {
        0 => Tok { kind: 0, a: 0, b: 0, text: sl(t[1], t[2]) },
        1 | 2 => Tok { kind: t[0], a: t[1], b: 0, text: sl(t[2], t[3]) },
        k => Tok { kind: k, a: t[1], b: t[2], text: &[] },
    }).collect()
}

/// 【jtd_paragraphs】字句 → blocks (put_blocks の u32 の並び)。data は jtd_parse の結果と同じ形 (字句の数 n、字の数 m、字句ごとに u32 の 4 つ組、字 (u16 LE) × m)。
/// 形が合わなければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_paragraphs(data: *const u8, len: usize) -> u32 { unsafe {
    let d = bytes(data, len);
    if d.len() < 8 { return 0; }
    let w = |p: usize| u32::from_le_bytes([d[p], d[p + 1], d[p + 2], d[p + 3]]);
    let (n, m) = (w(0) as usize, w(4) as usize);
    let base = 8 + n * 16;
    if d.len() < base + m * 2 { return 0; }
    let raw: Vec<[u32; 4]> = (0..n).map(|i| { let q = 8 + i * 16; [w(q), w(q + 4), w(q + 8), w(q + 12)] }).collect();
    let text: Vec<u16> = d[base..base + m * 2].as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let toks = toks_of(&raw, &text);
    let blocks = paragraphs(&toks);
    let mut o: Vec<u32> = Vec::with_capacity(n * 2 + 16);
    put_blocks(&mut o, &blocks);
    set_result(o.iter().flat_map(|v| v.to_le_bytes()).collect());
    1
}}
/// blocks を u32 の並びにする (office-core/jtd/wasm.ts の jtdParagraphs が物にする)。[ブロックの数, ブロック…]。
/// 段落 [0, 項目の数, 項目…] (項目 [0, 字句, 始まり, 長さ] 文字の片・[1, 字句] インラインの文字そのまま・[2, 字句] ルビ (字句と次の字句))、
/// 改ページ [1]、表 [2, 行の数, 行ごとに [セルの数, セルごとに blocks]]、画像の参照の組 [3, 数, 字句…]
pub(crate) fn put_blocks(o: &mut Vec<u32>, blocks: &[Block]) {
    o.push(blocks.len() as u32);
    for b in blocks {
        match b {
            Block::Para(items) => {
                o.push(0); o.push(items.len() as u32);
                for x in items { match *x { Item::Text(k, s, l) => o.extend_from_slice(&[0, k, s, l]), Item::Whole(k) => o.extend_from_slice(&[1, k]), Item::Ruby(k) => o.extend_from_slice(&[2, k]) } }
            }
            Block::Page => o.push(1),
            Block::Table(rows) => {
                o.push(2); o.push(rows.len() as u32);
                for r in rows { o.push(r.len() as u32); for c in r { put_blocks(o, c); } }
            }
            Block::Anchors(a) => { o.push(3); o.push(a.len() as u32); o.extend_from_slice(a); }
        }
    }
}

/// 【jtd_layout_boxes】枠 (レイアウト枠) の中の文字 (LayoutBoxText)。TextV.01 の区間ごとに 1 つの枠として読む (jtd.ts の layoutBoxes)。
/// 区間の境目は OpenJTD の資料 (RFC 0003) と実データで確かめたもの。枠の位置 (用紙の座標) はまだ読めない。
/// 結果は [{ index, truncated, blocks }] の JSON。scan は PARA_HEAD_SCAN、limit は JTD_LAYOUT_BOXES (枠の数がこれを超えたら止める)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_layout_boxes(data: *const u8, len: usize, scan: u32, limit: u32) -> u32 { unsafe {
    set_result(layout_boxes(bytes(data, len), scan, limit, false).0);
    1
}}
/// 【追加 0.10731】jtd_layout_boxes の本体 (JSON と書いた枠の数)。shown: 見えている文字がすべて空白の枠を除く (readJtd の boxes。jtd_read.rs)。index は除く前の番号のまま
pub(crate) fn layout_boxes(d: &[u8], scan: u32, limit: u32, shown: bool) -> (Vec<u8>, usize) {
    const SEGMENT: &[u8] = b"TextV.01";
    let at = |p: usize| p + 8 <= d.len() && &d[p..p + 8] == SEGMENT;
    let mut o: Vec<u8> = vec![b'['];
    let mut count_boxes: u64 = 0;
    let mut written = 0usize;
    let mut p: usize = 0;
    while p + 12 <= d.len() {
        if !at(p) { p += 1; continue; }
        let count = u32::from_be_bytes([d[p + 8], d[p + 9], d[p + 10], d[p + 11]]) as u64;
        let start = p + 12;
        let declared_end = start as u64 + count * 2;
        let mut end = (d.len() as u64).min(declared_end) as usize;
        let mut q = start;
        while q + 8 <= end { if at(q) { end = q; break; } q += 1; }
        end = start + (end - start) / 2 * 2;
        let mut wrapped = vec![0u8; 32 + end - start];
        wrapped[0..8].copy_from_slice(b"SsmgV.01");
        wrapped[20..28].copy_from_slice(SEGMENT);
        wrapped[28..32].copy_from_slice(&(((end - start) / 2) as u32).to_be_bytes());
        wrapped[32..].copy_from_slice(&d[start..end]);
        let (raw, text) = parse_tokens(&wrapped, scan);
        let toks = toks_of(&raw, &text);
        let blocks = paragraphs(&toks);
        if !shown || !blank(&text_of(&blocks, &toks)) {
            if o.len() > 1 { o.push(b','); }
            o.extend_from_slice(format!("{{\"index\":{},\"truncated\":{},\"blocks\":", count_boxes, (end as u64) < declared_end).as_bytes());
            write_blocks(&mut o, &blocks, &toks);
            o.push(b'}');
            written += 1;
        }
        count_boxes += 1;
        p = end.max(p + 12);
        if count_boxes > limit as u64 { break; }
    }
    o.push(b']');
    (o, written)
}
/// 【追加 0.10731】段落・表から見えている文字だけ (jtd.ts の textOf。ルビは親文字)
pub(crate) fn text_of(blocks: &[Block], toks: &[Tok]) -> Vec<u16> {
    let mut s: Vec<u16> = Vec::new();
    fn walk(s: &mut Vec<u16>, blocks: &[Block], toks: &[Tok]) {   // ブロックをたどって文字を s に足す
        for b in blocks {
            match b {
                Block::Para(items) => for x in items { s.extend_from_slice(item_text(x, toks)); },
                Block::Table(rows) => for r in rows { for c in r { walk(s, c, toks); } },
                _ => {}
            }
        }
    }
    walk(&mut s, blocks, toks);
    s
}
