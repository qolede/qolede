// 【追加 0.1598】TIFF の展開: CCITT (MH・G3・G4、非圧縮モード) と LZW (TIFF 5 の形と古い形)。src/tiff/tiff-decoder.ts の
// BitReader・readRun・readUncompressed・decode1DRow・decode2DRow・skipEol・decodeCCITT・decodeLZW (0.975〜0.1597) をそのまま写した。
// 壊れたデータでの止まり方 (行の途中まで・表に無い符号) も同じ。CCITT は行ごとの変化点の並びを返し、絵を作るのは JS。
use crate::{bytes, set_result};

const WHITE_TERM: [(u16, &str); 64] = [(0, "00110101"), (1, "000111"), (2, "0111"), (3, "1000"), (4, "1011"), (5, "1100"), (6, "1110"), (7, "1111"), (8, "10011"), (9, "10100"), (10, "00111"), (11, "01000"), (12, "001000"), (13, "000011"), (14, "110100"), (15, "110101"), (16, "101010"), (17, "101011"), (18, "0100111"), (19, "0001100"), (20, "0001000"), (21, "0010111"), (22, "0000011"), (23, "0000100"), (24, "0101000"), (25, "0101011"), (26, "0010011"), (27, "0100100"), (28, "0011000"), (29, "00000010"), (30, "00000011"), (31, "00011010"), (32, "00011011"), (33, "00010010"), (34, "00010011"), (35, "00010100"), (36, "00010101"), (37, "00010110"), (38, "00010111"), (39, "00101000"), (40, "00101001"), (41, "00101010"), (42, "00101011"), (43, "00101100"), (44, "00101101"), (45, "00000100"), (46, "00000101"), (47, "00001010"), (48, "00001011"), (49, "01010010"), (50, "01010011"), (51, "01010100"), (52, "01010101"), (53, "00100100"), (54, "00100101"), (55, "01011000"), (56, "01011001"), (57, "01011010"), (58, "01011011"), (59, "01001010"), (60, "01001011"), (61, "00110010"), (62, "00110011"), (63, "00110100")];   // ITU-T T.4 の符号の表 (白・黒の終端符号 0〜63、白・黒の組立符号 64〜1728、白黒共通の延長組立符号 1792〜2560)。(長さ, 符号のビット)
const WHITE_MAKEUP: [(u16, &str); 27] = [(64, "11011"), (128, "10010"), (192, "010111"), (256, "0110111"), (320, "00110110"), (384, "00110111"), (448, "01100100"), (512, "01100101"), (576, "01101000"), (640, "01100111"), (704, "011001100"), (768, "011001101"), (832, "011010010"), (896, "011010011"), (960, "011010100"), (1024, "011010101"), (1088, "011010110"), (1152, "011010111"), (1216, "011011000"), (1280, "011011001"), (1344, "011011010"), (1408, "011011011"), (1472, "010011000"), (1536, "010011001"), (1600, "010011010"), (1664, "011000"), (1728, "010011011")];
const BLACK_TERM: [(u16, &str); 64] = [(0, "0000110111"), (1, "010"), (2, "11"), (3, "10"), (4, "011"), (5, "0011"), (6, "0010"), (7, "00011"), (8, "000101"), (9, "000100"), (10, "0000100"), (11, "0000101"), (12, "0000111"), (13, "00000100"), (14, "00000111"), (15, "000011000"), (16, "0000010111"), (17, "0000011000"), (18, "0000001000"), (19, "00001100111"), (20, "00001101000"), (21, "00001101100"), (22, "00000110111"), (23, "00000101000"), (24, "00000010111"), (25, "00000011000"), (26, "000011001010"), (27, "000011001011"), (28, "000011001100"), (29, "000011001101"), (30, "000001101000"), (31, "000001101001"), (32, "000001101010"), (33, "000001101011"), (34, "000011010010"), (35, "000011010011"), (36, "000011010100"), (37, "000011010101"), (38, "000011010110"), (39, "000011010111"), (40, "000001101100"), (41, "000001101101"), (42, "000011011010"), (43, "000011011011"), (44, "000001010100"), (45, "000001010101"), (46, "000001010110"), (47, "000001010111"), (48, "000001100100"), (49, "000001100101"), (50, "000001010010"), (51, "000001010011"), (52, "000000100100"), (53, "000000110111"), (54, "000000111000"), (55, "000000100111"), (56, "000000101000"), (57, "000001011000"), (58, "000001011001"), (59, "000000101011"), (60, "000000101100"), (61, "000001011010"), (62, "000001100110"), (63, "000001100111")];
const BLACK_MAKEUP: [(u16, &str); 27] = [(64, "0000001111"), (128, "000011001000"), (192, "000011001001"), (256, "000001011011"), (320, "000000110011"), (384, "000000110100"), (448, "000000110101"), (512, "0000001101100"), (576, "0000001101101"), (640, "0000001001010"), (704, "0000001001011"), (768, "0000001001100"), (832, "0000001001101"), (896, "0000001110010"), (960, "0000001110011"), (1024, "0000001110100"), (1088, "0000001110101"), (1152, "0000001110110"), (1216, "0000001110111"), (1280, "0000001010010"), (1344, "0000001010011"), (1408, "0000001010100"), (1472, "0000001010101"), (1536, "0000001011010"), (1600, "0000001011011"), (1664, "0000001100100"), (1728, "0000001100101")];
const EXT_MAKEUP: [(u16, &str); 13] = [(1792, "00000001000"), (1856, "00000001100"), (1920, "00000001101"), (1984, "000000010010"), (2048, "000000010011"), (2112, "000000010100"), (2176, "000000010101"), (2240, "000000010110"), (2304, "000000010111"), (2368, "000000011100"), (2432, "000000011101"), (2496, "000000011110"), (2560, "000000011111")];

/// 長さ別の引き表 (長さ 2〜14: 符号値 → 長さ。無ければ -1)
struct Table { by_len: Vec<Vec<i32>> }
// 表は 1 度だけ作る (ブロック・領域ごとに作ると、行の少ない絵で表作りが大半になる)
static WHITE_TABLE: std::sync::LazyLock<Table> = std::sync::LazyLock::new(|| build(&[&WHITE_TERM, &WHITE_MAKEUP, &EXT_MAKEUP]));
static BLACK_TABLE: std::sync::LazyLock<Table> = std::sync::LazyLock::new(|| build(&[&BLACK_TERM, &BLACK_MAKEUP, &EXT_MAKEUP]));
fn build(lists: &[&[(u16, &str)]]) -> Table {   // 符号の表を長さ別の引き表にする
    let mut by_len: Vec<Vec<i32>> = (0..15).map(|l| vec![-1; 1usize << l]).collect();
    for list in lists { for &(run, bits) in list.iter() { let v = bits.bytes().fold(0usize, |a, c| a * 2 + (c - b'0') as usize); by_len[bits.len()][v] = run as i32; } }
    Table { by_len }
}

struct Br<'a> { d: &'a [u8], pos: i64, len: i64 }   // ビットの読み手 (上位ビットから読む)。pos = ビットの位置、len = 全体のビット数。終わりを越えた所は 0 として読む
impl<'a> Br<'a> {
    #[inline]
    fn byte(&self, i: i64) -> u32 { if i >= 0 && (i as usize) < self.d.len() { self.d[i as usize] as u32 } else { 0 } }   // i バイト目 (範囲の外は 0)
    #[inline]
    fn peek(&self, n: u32) -> u32 {   // 先の n ビットを見る (進めない)。17 ビットまでは 3 バイトをまとめて読み、それより長いときは 1 ビットずつ
        let p = self.pos;
        if n <= 17 && p >= 0 {
            let b = p >> 3;
            return (((self.byte(b) << 16) | (self.byte(b + 1) << 8) | self.byte(b + 2)) >> (24 - (p & 7) as u32 - n)) & ((1u32 << n) - 1);
        }
        let mut v = 0u32;
        for i in 0..n as i64 {
            let q = p + i;
            let bit = if q < self.len && q >= 0 { (self.d[(q >> 3) as usize] as u32 >> (7 - (q & 7))) & 1 } else { 0 };
            v = (v << 1) | bit;
        }
        v
    }
    #[inline] fn skip(&mut self, n: u32) { self.pos += n as i64; }
    #[inline] fn read(&mut self, n: u32) -> u32 { let v = self.peek(n); self.pos += n as i64; v }
    #[inline] fn eof(&self) -> bool { self.pos >= self.len }
    #[inline] fn align(&mut self) { self.pos = (self.pos + 7) & !7; }
}

fn read_run(br: &mut Br, t: &Table) -> i64 {   // 白または黒の長さを 1 つ読む: 組立符号 (64 以上) が続く間は足し、終端符号 (64 未満) で終わる。 短い符号から順に表を引く。表に無い符号なら、それまでの合計 (無ければ -1) を返す
    let mut total: i64 = 0;
    for _ in 0..64 {
        let (mut found, mut flen) = (-1i32, 0u32);
        let v14 = br.peek(14);
        for len in 2..=14u32 {
            let v = (v14 >> (14 - len)) as usize;
            let r = t.by_len[len as usize][v];
            if r >= 0 { found = r; flen = len; break; }
        }
        if found < 0 { return if total > 0 { total } else { -1 }; }
        br.skip(flen);
        total += found as i64;
        if found < 64 { return total; }
    }
    total
}

fn read_uncompressed(br: &mut Br, width: i64, pos: &mut i64, color: &mut u32, ch: &mut Vec<i64>) -> bool {   // 非圧縮モード (T.4 の拡張): 1 の前の 0 の数 z で、z ≦ 4 は白 z 個と黒 1 個、z = 5 は白 5 個、 z ≧ 6 は白 z - 6 個で抜け、次の 1 ビットが続きの色。色が変わった所を変化点として ch に足す
    let put = |c: u32, pos: &mut i64, color: &mut u32, ch: &mut Vec<i64>| {
        if *pos >= width { return; }
        if c != *color { ch.push(*pos); *color = c; }
        *pos += 1;
    };
    for _ in 0..(1u32 << 20) {
        if br.eof() { return false; }
        let mut z = 0u32;
        while z < 11 && br.peek(z + 1) == 0 { z += 1; }
        if z >= 11 { return false; }
        br.skip(z + 1);
        if z <= 4 { for _ in 0..z { put(0, pos, color, ch); } put(1, pos, color, ch); }
        else if z == 5 { for _ in 0..5 { put(0, pos, color, ch); } }
        else {
            for _ in 0..(z - 6) { put(0, pos, color, ch); }
            let t = br.read(1);
            if t != *color { ch.push(*pos); *color = t; }
            return true;
        }
    }
    false
}

fn decode_1d(br: &mut Br, width: i64, ch: &mut Vec<i64>, w: &Table, b: &Table) -> bool {   // 1 次元の行 (MH・G3 の 1 次元): 白と黒の長さが交互に続く。000000001111 は非圧縮モードへ入る印
    let (mut pos, mut color) = (0i64, 0u32);
    while pos < width {
        if br.peek(12) == 15 {
            br.skip(12);
            if !read_uncompressed(br, width, &mut pos, &mut color, ch) { return false; }
            continue;
        }
        let run = read_run(br, if color != 0 { b } else { w });
        if run < 0 { return false; }
        pos += run;
        if pos > width { pos = width; }
        ch.push(pos);
        color ^= 1;
    }
    true
}

fn decode_2d(br: &mut Br, width: i64, rf: &[i64], ch: &mut Vec<i64>, w: &Table, b: &Table) -> bool {   // 2 次元の行 (G3 の 2 次元・G4): 前の行 rf の変化点 b1・b2 を基に読む。符号は 1 = 垂直 0、001 = 水平 (長さ 2 つ)、0001 = パス、011・000011・0000011 = 右へ 1〜3、010・000010・0000010 = 左へ 1〜3、0000001111 = 非圧縮モード
    let (mut a0, mut color, mut i) = (-1i64, 0u32, 0usize);
    while a0 < width {   // a0 = 今の位置 (行の初めは -1)。b1 = a0 より右で、今の色と反対の色に変わる前の行の変化点、b2 = その次
        while i > 0 && rf[i - 1] > a0 { i -= 1; }
        while i < rf.len() && rf[i] <= a0 { i += 1; }
        if (i & 1) as u32 != color { i += 1; }
        let mut b1 = if i < rf.len() { rf[i] } else { width };
        let mut b2 = if i + 1 < rf.len() { rf[i + 1] } else { width };
        if b1 > width { b1 = width; }
        if b2 > width { b2 = width; }
        if br.peek(1) == 1 { br.skip(1); ch.push(b1); a0 = b1; color ^= 1; }
        else if br.peek(3) == 1 {
            br.skip(3);
            let s = if a0 < 0 { 0 } else { a0 };
            let r1 = read_run(br, if color != 0 { b } else { w });
            let r2 = read_run(br, if color != 0 { w } else { b });
            if r1 < 0 || r2 < 0 { return false; }
            let a1 = width.min(s + r1);
            let a2 = width.min(a1 + r2);
            ch.push(a1); ch.push(a2);
            a0 = a2;
        } else if br.peek(4) == 1 { br.skip(4); a0 = b2; }
        else if br.peek(3) == 3 { br.skip(3); let p = width.min(b1 + 1); ch.push(p); a0 = p; color ^= 1; }
        else if br.peek(3) == 2 { br.skip(3); let p = 0.max(b1 - 1); ch.push(p); a0 = p; color ^= 1; }
        else if br.peek(6) == 3 { br.skip(6); let p = width.min(b1 + 2); ch.push(p); a0 = p; color ^= 1; }
        else if br.peek(6) == 2 { br.skip(6); let p = 0.max(b1 - 2); ch.push(p); a0 = p; color ^= 1; }
        else if br.peek(7) == 3 { br.skip(7); let p = width.min(b1 + 3); ch.push(p); a0 = p; color ^= 1; }
        else if br.peek(7) == 2 { br.skip(7); let p = 0.max(b1 - 3); ch.push(p); a0 = p; color ^= 1; }
        else if br.peek(10) == 15 {
            br.skip(10);
            let mut pos = if a0 < 0 { 0 } else { a0 };
            if !read_uncompressed(br, width, &mut pos, &mut color, ch) { return false; }
            a0 = pos;
        } else { return false; }
    }
    true
}

fn skip_eol(br: &mut Br) -> bool {   // 行の終わりの印 EOL (000000000001) と、その前の埋めの 0 を読み飛ばす。読み飛ばしたかを返す
    let mut skipped = false;
    for _ in 0..64 {
        if br.eof() { return skipped; }
        if br.peek(12) == 1 { br.skip(12); skipped = true; continue; }
        if br.peek(1) == 0 && br.peek(12) == 0 { br.skip(1); continue; }
        break;
    }
    skipped
}

/// CCITT を展開し、行ごとの変化点を返す。result は i32 の並び: 行ごとに [変化点の数, 変化点…]。返すのは行の数。
/// mode: 2 = MH、3 = G3、4 = G4
pub(crate) fn ccitt_rows(d: &[u8], width: i32, height: i32, mode: i32, t4options: i32, byte_align: i32) -> (Vec<i32>, i32) {   // 【変更 0.6931】中身は前の ccitt。tiff_page (ブロックを絵にする) からも呼ぶ
    let (wt, bt) = (&*WHITE_TABLE, &*BLACK_TABLE);
    let mut br = Br { d, pos: 0, len: d.len() as i64 * 8 };
    let width = width as i64;
    let mut rf: Vec<i64> = vec![width, width];   // 前の行の変化点 (初めの行は全部白なので、幅だけ)
    let g3_2d = mode == 3 && (t4options & 1) != 0;
    let mut out: Vec<i32> = Vec::new();
    let mut rows = 0;
    for _ in 0..height.max(0) {
        if br.eof() { break; }
        let mut ch: Vec<i64> = Vec::new();
        
        let ok = if mode == 2 { br.align(); if byte_align == 2 { br.pos = (br.pos + 15) & !15; } decode_1d(&mut br, width, &mut ch, &wt, &bt) }   // MH は行ごとにバイトの境目から始まる。G3 は行の前の EOL を飛ばし、2 次元の印 (T4Options の 1 ビット目) があれば 1 ビットで 1 次元・2 次元を見分ける
        else if mode == 3 {
            skip_eol(&mut br);
            let row2d = if g3_2d { br.read(1) == 0 } else { false };
            if row2d { decode_2d(&mut br, width, &rf, &mut ch, &wt, &bt) } else { decode_1d(&mut br, width, &mut ch, &wt, &bt) }
        } else {
            if byte_align != 0 { br.align(); }
            decode_2d(&mut br, width, &rf, &mut ch, &wt, &bt)
        };
        if !ok && ch.is_empty() { break; }   // 1 つも読めない行で止める (途中まで読めた行は返す)
        out.push(ch.len() as i32);
        for &c in &ch { out.push(c as i32); }
        rows += 1;
        ch.push(width); ch.push(width);   // 次の行の 2 次元で b1・b2 を探すため、終わりに幅を 2 つ足して前の行にする
        rf = ch;
    }
    (out, rows)
}

/// 【追加 0.12361】JBIG2 の中の MMR (T.6) を解き、1 画素 1 ビット (1 = 黒、行はバイトに詰める) の絵と、使ったバイトの数を返す。
/// 終わりの印 (EOFB) があれば飛ばし、バイトの境目まで進める (中間調の面は続けて並ぶので、次の面の位置が要る)
pub(crate) fn mmr_bitmap(d: &[u8], width: usize, height: usize) -> (Vec<u8>, usize) {
    let (wt, bt) = (&*WHITE_TABLE, &*BLACK_TABLE);
    let mut br = Br { d, pos: 0, len: d.len() as i64 * 8 };
    let bpl = width.div_ceil(8);
    let mut out = vec![0u8; bpl * height];
    let mut rf: Vec<i64> = vec![width as i64, width as i64];
    for y in 0..height {
        if br.eof() { break; }
        let mut ch: Vec<i64> = Vec::new();
        let ok = decode_2d(&mut br, width as i64, &rf, &mut ch, &wt, &bt);
        if !ok { break; }
        ch.push(width as i64); ch.push(width as i64);
        let row = &mut out[y * bpl..(y + 1) * bpl];
        for run in ch.as_chunks::<2>().0 {   // 偶数番目で黒になり、奇数番目で白に戻る
            for x in run[0].max(0)..run[1].min(width as i64) { row[(x >> 3) as usize] |= 0x80 >> (x & 7); }
        }
        rf = ch;
    }
    if br.peek(24) == 0x1001 { br.skip(24); }
    br.align();
    (out, ((br.pos >> 3) as usize).min(d.len()))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ccitt(data: *const u8, len: usize, width: i32, height: i32, mode: i32, t4options: i32, byte_align: i32) -> i32 { unsafe {   // CCITT の圧縮を解き、行ごとの [変わり目の数, 変わり目…] を結果に入れて、行の数を返す
    let (out, rows) = ccitt_rows(bytes(data, len), width, height, mode, t4options, byte_align);
    let mut v: Vec<u8> = Vec::with_capacity(out.len() * 4);
    for x in out { v.extend_from_slice(&x.to_le_bytes()); }
    set_result(v);
    rows
}}

/// TIFF の LZW を expected バイトまで展開する (足りなければ 0 のまま)。compat は古い形。guard は読む符号の数の上限
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lzw(data: *const u8, len: usize, expected: usize, compat: i32, guard: u32) { unsafe { set_result(lzw_vec(bytes(data, len), expected, compat, guard)); }}
pub(crate) fn lzw_vec(u8s: &[u8], expected: usize, compat: i32, guard: u32) -> Vec<u8> {   // 【変更 0.6931】中身は前の lzw (tiff_page からも呼ぶ)
    let mut out = vec![0u8; expected];
    let mut o = 0usize;
    let mut prefix = [0i32; 4096]; let mut suffix = [0u8; 4096]; let mut first = [0u8; 4096]; let mut length = [0i32; 4096];   // 辞書: prefix = 前の項目 (-1 は 1 文字)、suffix = 最後の文字、first = 最初の文字、length = 長さ。0〜255 は 1 文字、256 = 消去、257 = 終わり
    for i in 0..256 { prefix[i] = -1; suffix[i] = i as u8; first[i] = i as u8; length[i] = 1; }
    let mut dict_len = 258usize;
    let (mut bit_len, mut bit_pos) = (9u32, 0usize);
    let total = u8s.len() * 8;
    let mut prev: i32 = -1;
    let at = |i: usize| -> u32 { if i < u8s.len() { u8s[i] as u32 } else { 0 } };
    let compat = compat != 0;
    for _ in 0..guard {
        let code = if bit_pos + bit_len as usize > total { 257 } else {   // 符号を bit_len ビット読む。TIFF 5 の形は上位ビットから、古い形 (compat) は下位ビットから。読み切ったら終わり (257) とする
            let b = bit_pos >> 3;
            let v = if compat { ((at(b) | (at(b + 1) << 8) | (at(b + 2) << 16)) >> (bit_pos & 7)) & ((1 << bit_len) - 1) }
                else { (((at(b) << 16) | (at(b + 1) << 8) | at(b + 2)) >> (24 - (bit_pos & 7) as u32 - bit_len)) & ((1 << bit_len) - 1) };
            bit_pos += bit_len as usize;
            v as usize
        };
        if code == 257 { break; }
        if code == 256 { dict_len = 258; bit_len = 9; prev = -1; continue; }
           // 辞書にある符号はそのまま、まだ無い符号 (= 次に足す項目) は「前の項目 + 前の項目の最初の文字」
        let entry = if code < dict_len { code }
        else if prev >= 0 {
            if dict_len >= 4096 { break; }
            let p = prev as usize;
            prefix[dict_len] = prev; suffix[dict_len] = first[p]; first[dict_len] = first[p]; length[dict_len] = length[p] + 1;
            dict_len
        } else { break; };
        let l = length[entry] as usize;
        let mut k = entry as i32; let mut a = o as i64 + l as i64 - 1;   // 項目を後ろの文字からたどり、出力の o からの位置に書く (expected を越える分は捨てる)
        while k >= 0 { if (a as usize) < expected && a >= 0 { out[a as usize] = suffix[k as usize]; } k = prefix[k as usize]; a -= 1; }
        o = expected.min(o + l);
        if prev >= 0 && dict_len < 4096 {   // 前の項目 + 今の項目の最初の文字を辞書に足す
            if entry != dict_len { let p = prev as usize; prefix[dict_len] = prev; suffix[dict_len] = first[entry]; first[dict_len] = first[p]; length[dict_len] = length[p] + 1; }
            dict_len += 1;
        }
        prev = entry as i32;
        let early = if compat { 0 } else { 1 };   // 符号の幅を 9 → 10 → 11 → 12 ビットに広げる。TIFF 5 の形は 1 つ早く広げる (libtiff と同じ)
        if dict_len + early >= 512 && bit_len == 9 { bit_len = 10; }
        else if dict_len + early >= 1024 && bit_len == 10 { bit_len = 11; }
        else if dict_len + early >= 2048 && bit_len == 11 { bit_len = 12; }
        if o >= expected { break; }
    }
    out
}

// 【追加 0.6342】PackBits (32773) と横の差分 (Predictor 2) を戻す。src/tiff/tiff-decoder.ts の decodePackBits・applyPredictor
// (0.6341 まで。tests/unit/ref/tiff-more-ts.ts に凍結) をそのまま写した。TS の配列の外の読み (undefined) は 0 として書かれる。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn packbits(data: *const u8, len: usize, expected: usize) -> u32 { unsafe { set_result(packbits_vec(bytes(data, len), expected)); 0 }}
pub(crate) fn packbits_vec(s: &[u8], expected: usize) -> Vec<u8> {   // 【変更 0.6931】中身は前の packbits (tiff_page からも呼ぶ)
    let len = s.len();
    let mut out = vec![0u8; expected];
    let (mut o, mut i) = (0usize, 0usize);
    while i < len && o < expected {
        let n = s[i] as usize;
        i += 1;
        if n < 128 {
            let mut k = 0;
            while k < n + 1 && o < expected && i < len { out[o] = s[i]; o += 1; i += 1; k += 1; }
        } else if n > 128 {
            let v = if i < len { s[i] } else { 0 };
            i += 1;
            let e = (o + 257 - n).min(expected);
            out[o..e].fill(v);
            o = e;
        }   // 128 は何もしない
    }
    out
}

/// 横の差分を戻す (その場で書き換える)。bps は 8・16・32・64 (ほかは何もしない)。le = 1 なら小さい桁が先
#[unsafe(no_mangle)]
pub unsafe extern "C" fn predictor2(data: *mut u8, len: usize, width: usize, spp: usize, bps: u32, le: u32) { unsafe {
    if len == 0 { return; }
    predictor2_slice(std::slice::from_raw_parts_mut(data, len), width, spp, bps, le);
}}
pub(crate) fn predictor2_slice(b: &mut [u8], width: usize, spp: usize, bps: u32, le: u32) {   // 【変更 0.6931】中身は前の predictor2 (tiff_page からも呼ぶ)
    if b.is_empty() { return; }
    let nb = (bps / 8) as usize;
    if !(bps == 8 || bps == 16 || bps == 32 || bps == 64) { return; }
    let row_samples = width * spp;
    let row = row_samples * nb;
    if row == 0 { return; }
    let le = le != 0;
    for r in b.chunks_mut(row) {
        let mut x = spp;
        while x < row_samples {
            let at = x * nb;
            if at + nb > r.len() { break; }
            let prev = at - spp * nb;
            match nb {
                1 => r[at] = r[at].wrapping_add(r[prev]),
                2 => {
                    let g = |p: usize| if le { u16::from_le_bytes([r[p], r[p + 1]]) } else { u16::from_be_bytes([r[p], r[p + 1]]) };
                    let v = g(at).wrapping_add(g(prev));
                    r[at..at + 2].copy_from_slice(&if le { v.to_le_bytes() } else { v.to_be_bytes() });
                }
                4 => {
                    let g = |p: usize| { let a = [r[p], r[p + 1], r[p + 2], r[p + 3]]; if le { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) } };
                    let v = g(at).wrapping_add(g(prev));
                    r[at..at + 4].copy_from_slice(&if le { v.to_le_bytes() } else { v.to_be_bytes() });
                }
                _ => {
                    let g = |p: usize| { let mut a = [0u8; 8]; a.copy_from_slice(&r[p..p + 8]); if le { u64::from_le_bytes(a) } else { u64::from_be_bytes(a) } };
                    let v = g(at).wrapping_add(g(prev));
                    r[at..at + 8].copy_from_slice(&if le { v.to_le_bytes() } else { v.to_be_bytes() });
                }
            }
            x += 1;
        }
    }
}

// 【追加 0.6345】読んだ標本 (0〜255 にそろえたもの) を画面に出す RGBA にする。src/tiff/tiff-decoder.ts の colorToRgba・grayToRgba
// (0.953〜0.6344。tests/unit/ref/tiff-rgba-ts.ts に凍結) をそのまま写した。絵が大きいと標本と RGBA の両方を部品のメモリーに
// 置けないので、呼ぶ側が画素の範囲を区切って何度も呼ぶ (data は n 画素 × spp バイト)。

/// JS の Math.round と同じ丸め (半分は +∞ の向き。NaN は NaN のまま)
#[inline]
pub(crate) fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}
/// JS で Uint8Array に数を書いたときと同じ (ここでは 0〜255 の整数か NaN だけが来る。NaN は 0)
#[inline]
pub(crate) fn to_u8(x: f64) -> u8 { if x.is_nan() { 0 } else { x as u8 } }

/// RGB・YCbCr (変換後) を RGBA にする。flags: 1 = 透明度あり (4 番目の標本)、2 = 透明度を掛けてある、4 = rbw (黒と白の値 6 つ) を使う
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_color(data: *const u8, n: usize, spp: usize, flags: u32, rbw: *const f64) -> u32 { unsafe {
    let s = bytes(data, n * spp);
    let has_alpha = flags & 1 != 0;
    let premul = flags & 2 != 0;
    let rb: [f64; 6] = if flags & 4 != 0 { [*rbw, *rbw.add(1), *rbw.add(2), *rbw.add(3), *rbw.add(4), *rbw.add(5)] } else { [0.0; 6] };
    let use_rb = flags & 4 != 0;
    let expand = |v: u8, k: usize| -> f64 {
        let v = v as f64;
        let (lo, hi) = (rb[2 * k], rb[2 * k + 1]);
        if !use_rb || !(hi > lo) { return v; }
        let t = js_round((v - lo) * 255.0 / (hi - lo));
        if t < 0.0 { 0.0 } else if t > 255.0 { 255.0 } else { t }
    };
    let mut out = vec![0u8; n * 4];
    // よくある形 (広げない・掛けていない) は写すだけ
    if !use_rb && !premul {
        if spp == 3 {
            for (o, p) in out.as_chunks_mut::<4>().0.iter_mut().zip(s.as_chunks::<3>().0) { o[0] = p[0]; o[1] = p[1]; o[2] = p[2]; o[3] = 255; }
        } else {
            for (o, p) in out.as_chunks_mut::<4>().0.iter_mut().zip(s.chunks_exact(spp)) { o[0] = p[0]; o[1] = p[1]; o[2] = p[2]; o[3] = if has_alpha { p[3] } else { 255 }; }
        }
        set_result(out);
        return 0;
    }
    // 広げた値は標本の値 (256 通り) と欄 (3 つ) だけで決まるので、先に表にする (NaN もそのまま入る)
    let mut lut = [[0f64; 256]; 3];
    for k in 0..3 { for v in 0..256 { lut[k][v] = expand(v as u8, k); } }
    for i in 0..n {
        let p = i * spp;
        let (mut r, mut g, mut b) = (lut[0][s[p] as usize], lut[1][s[p + 1] as usize], lut[2][s[p + 2] as usize]);
        let a = if has_alpha { s[p + 3] } else { 255 };
        if premul && a > 0 && a < 255 {
            let af = a as f64;
            // Math.min(255, NaN) は NaN
            let m = |x: f64| -> f64 { let y = js_round(x * 255.0 / af); if y.is_nan() { y } else { y.min(255.0) } };
            r = m(r); g = m(g); b = m(b);
        }
        let o = i * 4;
        out[o] = to_u8(r); out[o + 1] = to_u8(g); out[o + 2] = to_u8(b); out[o + 3] = a;
    }
    set_result(out);
    0
}}

/// 灰色を RGBA にする。flags: 1 = 0 が白 (反転)、2 = 2 番目の標本は掛けた透明度 (ExtraSamples 1)、4 = 2 番目の標本を透明度にする (1 か 2)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tiff_gray(data: *const u8, n: usize, spp: usize, flags: u32) -> u32 { unsafe {
    let s = bytes(data, n * spp);
    let mut out = vec![0u8; n * 4];
    for i in 0..n {
        let p = i * spp;
        let mut g = s[p] as u32;
        if flags & 1 != 0 { g = 255 - g; }
        if spp >= 2 && flags & 2 != 0 {
            let a = s[p + 1] as u32;
            // Math.round(g × 255 / a) を整数で (半分は上に丸める = (2 g × 255 + a) / (2 a) の切り捨て。分母が 254 までなので小数の誤差で食い違わない)
            if a > 0 && a < 255 { g = ((2 * g * 255 + a) / (2 * a)).min(255); }
        }
        let o = i * 4;
        out[o] = g as u8; out[o + 1] = g as u8; out[o + 2] = g as u8;
        out[o + 3] = if spp >= 2 && flags & 4 != 0 { s[p + 1] } else { 255 };
    }
    set_result(out);
    0
}}
