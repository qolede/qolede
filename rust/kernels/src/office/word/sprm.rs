// 【追加 0.9828】Word 97-2003 と Word 6.0 / 95 の書式の指定 (sprm) の並びを読み、値を取り出した「指図」の並びにする。
// 0.9827 までは src/office-core/word/reader.ts の docSprms・docSprms6 (番号と長さ) と applyChp・applyPap・セクションの switch (値の読み) の
// TypeScript (tests/unit/ref/doc-sprm-ts.ts に凍結) で、読み方は同じ。どの番号がどの書式か・値が何バイトのどの形かはここだけが知り、
// JS は指図の種類ごとに書式の入れ物へ入れるだけ (書体の名前・色の表を引く・網かけの色を混ぜるのは JS)。
//
// 指図は 4 個の数 (種類, a, b, c) で、種類は下の OP_*。JS の側の表 (doc.ts の SOP) と同じ番号にする。
// 範囲の終わりはファイルの長さで抑える (0.9827 までは抑えず、壊れたファイルでは外の「無い」値を読んでいた)。
//
// 出力: OUT_F64 = [指図の数, 指図 × 4 ...]。戻り値: 0。
use crate::bytes;
use crate::office::word::fmt::{ico_rgb, shd_blend, shd_pct};

// ---- 文字の書式 ----
pub(crate) const OP_B: f64 = 1.0;        // 太字 (a = 切り替えの値: 0 切・1 入・0x80 スタイルのまま・ほかは逆)
pub(crate) const OP_I: f64 = 2.0;        // 斜体
pub(crate) const OP_STRIKE: f64 = 3.0;   // 取り消し線
pub(crate) const OP_VANISH: f64 = 4.0;   // 隠し文字
pub(crate) const OP_DEL: f64 = 5.0;      // 変更履歴の削除
pub(crate) const OP_DSTRIKE: f64 = 6.0;  // 二重取り消し線
pub(crate) const OP_U: f64 = 10.0;       // 下線の種類
pub(crate) const OP_SZ: f64 = 11.0;      // 大きさ (半ポイント)
pub(crate) const OP_ICO: f64 = 12.0;     // 色 (16 色の表の番号)
pub(crate) const OP_CV: f64 = 13.0;      // 色 (a = r・b = g・c = b、自動は a = -1)
pub(crate) const OP_VA: f64 = 14.0;      // 上付き・下付き
pub(crate) const OP_HL: f64 = 15.0;      // 蛍光ペン (16 色の表の番号)
pub(crate) const OP_SPEC: f64 = 16.0;    // 特別な文字
pub(crate) const OP_PIC: f64 = 17.0;     // 図の位置
pub(crate) const OP_FA: f64 = 18.0;      // 欧文の書体の番号
pub(crate) const OP_FE: f64 = 19.0;      // 和文の書体の番号
pub(crate) const OP_FO: f64 = 20.0;      // その他の書体の番号 (箇条書きの印の書体だけで使う)
pub(crate) const OP_ISTDC: f64 = 21.0;   // 文字スタイル
pub(crate) const OP_KCD: f64 = 22.0;     // 傍点
pub(crate) const OP_SCALE: f64 = 23.0;   // 文字の幅の倍率
pub(crate) const OP_SPC: f64 = 24.0;     // 文字の間隔
pub(crate) const OP_CBRC: f64 = 25.0;    // 囲み線 (a = 太さ・b = 種類・c = 色 r | g << 8 | b << 16、自動は -1)
pub(crate) const OP_CBRC80: f64 = 26.0;  // 囲み線 (a = 太さ・b = 種類・c = 16 色の表の番号)
pub(crate) const OP_CSHD: f64 = 27.0;    // 網かけ (a = 前景の COLORREF・b = 背景・c = 模様)
pub(crate) const OP_CSHD80: f64 = 28.0;  // 網かけ (Word 97 より前の形 2 バイト)
pub(crate) const OP_FE_LAYOUT: f64 = 29.0;   // 組文字・割注・括弧 (2 バイト)
pub(crate) const OP_SYM: f64 = 30.0;     // 記号 (a = 書体の番号・b = 文字)
pub(crate) const OP_EMBOSS: f64 = 31.0;   // 【追加 0.13011】浮き出し・浮き彫り
pub(crate) const OP_SHADOW: f64 = 32.0;   // 【追加 0.13011】影付き
pub(crate) const OP_OUTLINE: f64 = 33.0;  // 【追加 0.13011】中抜き
pub(crate) const OP_SMALLCAPS: f64 = 34.0;   // 【追加 0.13011】小型英大文字
pub(crate) const OP_CAPS: f64 = 35.0;     // 【追加 0.13011】すべて大文字
// ---- 段落の書式 ----
pub(crate) const OP_JC: f64 = 40.0;
pub(crate) const OP_IND_L: f64 = 41.0;
pub(crate) const OP_IND_R: f64 = 42.0;
pub(crate) const OP_IND_F: f64 = 43.0;
pub(crate) const OP_SP_B: f64 = 44.0;
pub(crate) const OP_SP_A: f64 = 45.0;
pub(crate) const OP_LINE: f64 = 46.0;    // 行間 (a = 値・b = 倍数か 1/0)
pub(crate) const OP_IN_TABLE: f64 = 47.0;
pub(crate) const OP_TTP: f64 = 48.0;
pub(crate) const OP_ITAP: f64 = 49.0;
pub(crate) const OP_INNER_CELL: f64 = 50.0;
pub(crate) const OP_INNER_TTP: f64 = 51.0;
pub(crate) const OP_PBB: f64 = 52.0;
pub(crate) const OP_TDEF: f64 = 53.0;    // 表の行の書式 (a〜b はバイトの範囲。中を読むのは今は JS の readTap)
pub(crate) const OP_ROW_H: f64 = 54.0;
pub(crate) const OP_SHD80: f64 = 55.0;   // 範囲
pub(crate) const OP_SHD: f64 = 56.0;     // 範囲
pub(crate) const OP_PSHD: f64 = 94.0;    // 段落の網掛け (a = 前景・b = 背景・c = 模様)
pub(crate) const OP_PSHD80: f64 = 95.0;  // 段落の網掛け (Word 97 より前の形 2 バイト)
pub(crate) const OP_TBRC: f64 = 57.0;    // 範囲
pub(crate) const OP_TBRC80: f64 = 58.0;  // 範囲
pub(crate) const OP_TSETBRC: f64 = 59.0; // 範囲と罫線の大きさ (c = 8 か 4)
pub(crate) const OP_TJC: f64 = 61.0;
pub(crate) const OP_ILFO: f64 = 62.0;
pub(crate) const OP_ILVL: f64 = 63.0;
pub(crate) const OP_ANLD: f64 = 64.0;   // 【追加】Word 6.0 / 95 の自動の番号の指定 (範囲。中を読むのは JS)
pub(crate) const OP_NLVL: f64 = 65.0;   // 【追加】Word 6.0 / 95 の番号の段 (0 = 無し・1〜9 見出し・10 番号・11 箇条書き)
pub(crate) const OP_TABS: f64 = 66.0;   // 【追加】タブ位置の指定 (範囲。c = 1 は sprmPChgTabs の形)
pub(crate) const OP_SBKC: f64 = 67.0;   // 【追加】セクションの始め方 (0 = 改ページしない)
pub(crate) const OP_W6TB: f64 = 68.0;   // 【追加】Word 6.0 / 95 の表の罫線の指定がある
// ---- セクション ----
pub(crate) const OP_PG_W: f64 = 80.0;
pub(crate) const OP_PG_H: f64 = 81.0;
pub(crate) const OP_M_L: f64 = 82.0;
pub(crate) const OP_M_R: f64 = 83.0;
pub(crate) const OP_M_T: f64 = 84.0;     // 絶対値にしてある
pub(crate) const OP_M_B: f64 = 85.0;     // 絶対値にしてある
pub(crate) const OP_COLS: f64 = 86.0;    // 段の数 (足した後)
pub(crate) const OP_PITCH: f64 = 87.0;
pub(crate) const OP_CLM: f64 = 88.0;
pub(crate) const OP_VERTICAL: f64 = 89.0;    // 縦書き 1/0
pub(crate) const OP_TITLE_PG: f64 = 90.0;    // 1/0
pub(crate) const OP_HDR_TOP: f64 = 91.0;
pub(crate) const OP_FTR_BOTTOM: f64 = 92.0;
pub(crate) const OP_IHDT6: f64 = 93.0;   // Word 6.0 / 95 のセクションのヘッダー・フッターの印

const MODE_W6: u32 = 1;
const MODE_CJK95: u32 = 2;

/// Word 6.0 / 95 の番号 → (長さ。-1 は次の 1 バイトが長さ、-2 は次の 2 バイト, 同じ意味の Word 97 の番号。0 は読まない)。
/// 番号と長さは Word 6.0 / 95 のファイル形式の資料による。表に無い番号に出会ったら、そこで読むのをやめる
fn w6_entry(n: u8, cjk: bool) -> Option<(i32, u16)> {
    if cjk {
        match n { 111 => return Some((2, 0x4A4F)), 112 => return Some((2, 0x4A50)), 113..=116 => return Some((2, 0)), _ => {} }
    }
    Some(match n {
        2 => (2, 0), 3 => (-1, 0), 4 => (1, 0), 5 => (1, 0x2403), 6..=8 => (1, 0), 9 => (1, 0x2407), 10 | 11 => (1, 0), 12 => (-1, 0xC63E),
        13 => (1, 0x25FF), 14 => (1, 0), 15 => (-1, 0xC60D), 16 => (2, 0x840E), 17 => (2, 0x840F), 18 => (2, 0), 19 => (2, 0x8411), 20 => (4, 0x6412), 21 => (2, 0xA413),
        22 => (2, 0xA414), 23 => (-1, 0xC615), 24 => (1, 0x2416), 25 => (1, 0x2417), 26..=28 => (2, 0), 29 => (1, 0), 30..=36 => (2, 0),
        37 => (1, 0), 38..=43 => (2, 0), 44 => (1, 0), 45..=49 => (2, 0), 50 | 51 => (1, 0), 52 => (-1, 0),
        65 => (1, 0x0800), 66 | 67 => (1, 0), 68 => (-1, 0x6A03), 69 => (2, 0), 70 => (4, 0), 71 => (1, 0), 72 => (2, 0), 73 => (3, 0), 74 => (-1, 0x6A09), 75 => (1, 0),
        80 => (2, 0x4A30), 81 | 82 => (-1, 0), 83 => (0, 0), 85 => (1, 0x0835), 86 => (1, 0x0836), 87 => (1, 0x0837), 88 => (1, 0x0838), 89 => (1, 0x0839), 90 => (1, 0x083A), 91 => (1, 0x083B),
        92 => (1, 0x083C), 93 => (2, 0x4A4F), 94 => (1, 0x2A3E), 95 => (3, 0), 96 | 97 => (2, 0), 98 => (1, 0x2A42),
        99 => (2, 0x4A43), 100 => (1, 0), 101 => (2, 0), 102 => (1, 0), 103 => (-1, 0), 104 => (1, 0x2A48), 105 | 106 => (-1, 0), 107 => (2, 0),
        108 => (-1, 0), 109 | 110 => (2, 0), 117 => (1, 0x0855), 118 | 119 => (1, 0), 120 => (12, 0), 121..=124 => (2, 0),
        131 | 132 => (1, 0), 133 => (-1, 0), 136 | 137 => (3, 0), 138 | 139 => (1, 0), 140 | 141 => (2, 0),
        142 => (1, 0x3009), 143 => (1, 0x300A), 144 => (2, 0x500B), 145 => (2, 0), 146 | 147 => (1, 0), 148 | 149 => (2, 0), 150 | 151 => (1, 0),
        152 => (1, 0), 153 => (1, 0x3014), 154 | 155 => (2, 0), 156 => (2, 0xB017), 157 => (2, 0xB018), 158 | 159 => (1, 0), 160 | 161 => (2, 0),
        162 => (1, 0), 164 => (2, 0xB01F), 165 => (2, 0xB020), 166 => (2, 0xB021), 167 => (2, 0xB022), 168 => (2, 0x9023), 169 => (2, 0x9024), 170 => (2, 0),
        171 => (2, 0), 182..=184 => (2, 0), 185 | 186 => (1, 0), 187 => (12, 0x25FE), 188 => (-2, 0), 189 => (2, 0x9407), 190 => (-2, 0xD608),
        191 => (-1, 0xD609), 192 => (4, 0), 193 => (5, 0), 194 => (4, 0), 195 => (2, 0), 196 => (4, 0), 197 | 198 => (2, 0), 199 => (5, 0), 200 => (4, 0),
        _ => return None,
    })
}

/// sprmPChgTabs の値の長さ
/// sprmPChgTabs の長さの欄が 255 のときは、中身 (消すタブの数と 4 バイトずつ、足すタブの数と 3 バイトずつ) から長さを出す ([MS-DOC] PChgTabsOperand)
pub(crate) fn chg_tabs_len(b: &[u8], p: usize) -> i64 {
    let Some(&del) = b.get(p) else { return -1 };
    let Some(&add) = b.get(p + 1 + del as usize * 4) else { return -1 };
    2 + del as i64 * 4 + add as i64 * 3
}
fn sprms(b: &[u8], mut p: usize, end: usize, mode: u32, out: &mut Vec<(u16, usize, usize)>) {   // p〜end の書式の指定を (Word 97 の番号・値の位置・値の長さ) にして out に足す
    let end = end.min(b.len());
    if mode & MODE_W6 == 0 {
        while p + 2 <= end {
            let sprm = u16::from_le_bytes([b[p], b[p + 1]]);
            p += 2;
            let len: i64 = match sprm >> 13 {
                0 | 1 => 1,
                2 | 4 | 5 => 2,
                3 => 4,
                7 => 3,
                _ => {
                    if sprm == 0xD608 || sprm == 0xD606 {
                        if p + 2 > end { return; }
                        let l = u16::from_le_bytes([b[p], b[p + 1]]) as i64 - 1;
                        p += 2;
                        l
                    } else {
                        if p >= end { return; }
                        let l = b[p] as i64;
                        p += 1;
                        if sprm == 0xC615 && l == 255 { chg_tabs_len(b, p) } else { l }
                    }
                }
            };
            if len < 0 || p + len as usize > end { return; }
            out.push((sprm, p, len as usize));
            p += len as usize;
        }
    } else {
        let cjk = mode & MODE_CJK95 != 0;
        while p < end {
            let Some((l0, w97)) = w6_entry(b[p], cjk) else { return };
            p += 1;
            let len: i64 = match l0 {
                -1 => { if p >= end { return; } let l = b[p] as i64; p += 1; l }
                -2 => { if p + 2 > end { return; } let l = u16::from_le_bytes([b[p], b[p + 1]]) as i64 - 1; p += 2; l }
                n => n as i64,
            };
            if len < 0 || p + len as usize > end { return; }
            let len = len as usize;
            if w97 == 0x6A03 { if len >= 4 { out.push((w97, p, 4)); } }   // 図の位置 (Word 6 は長さの付いた形)
            else if w97 != 0 {
                out.push((w97, p, len));
                if w97 == 0x4A4F && !cjk { out.push((0x4A50, p, len)); }   // 欧文の Word 6.0 / 95 は書体 1 つ (CJK は 112 が和文)
            }
            p += len;
        }
    }
}

/// 書式の指定の並び (ptr〜ptr+len。JS はファイルの s〜e だけを写して渡す) を指図にする (mode: 1 = Word 6.0 / 95、2 を足すと
/// 日本語などの Word 95)。指図の中のバイトの範囲はファイルの位置 (base = 写した所の頭の位置を足す) で返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_sprm_ops(ptr: *const u8, len: usize, mode: u32, base: f64) -> i32 { unsafe {
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    ops_into(bytes(ptr, len), 0, len, mode, base, out);
    0
}}

/// b の lo〜hi の書式の指定を指図にして out に足す ([数, 指図 …])。範囲の位置は base + b の中の位置
pub(crate) fn ops_into(b: &[u8], lo: usize, hi: usize, mode: u32, base: f64, out: &mut Vec<f64>) {
    let mut list = Vec::new();
    sprms(b, lo, hi, mode, &mut list);
    let head = out.len();
    out.push(0.0);
    // 値はすべて範囲の中 (長さを確かめた後) にある。範囲の外になりうるものは長さを確かめてから読む
    let u8v = |o: usize| b[o] as f64;
    let u16v = |o: usize| u16::from_le_bytes([b[o], b[o + 1]]) as f64;
    let i16v = |o: usize| i16::from_le_bytes([b[o], b[o + 1]]) as f64;
    let u32v = |o: usize| u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as f64;
    let i32v = |o: usize| i32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as f64;
    let rgb = |o: usize| if b[o + 3] == 0xFF { -1.0 } else { (b[o] as u32 | (b[o + 1] as u32) << 8 | (b[o + 2] as u32) << 16) as f64 };
    let w6 = mode & MODE_W6 != 0;
    let mut n = 0usize;
    for (sprm, o, l) in list {
        let op: [f64; 4] = match sprm {
            // 文字
            0x0835 => [OP_B, u8v(o), 0.0, 0.0],
            0x0836 => [OP_I, u8v(o), 0.0, 0.0],
            0x0837 => [OP_STRIKE, u8v(o), 0.0, 0.0],
            0x0854 | 0x0858 => [OP_EMBOSS, u8v(o), 0.0, 0.0],
            0x0839 => [OP_SHADOW, u8v(o), 0.0, 0.0],
            0x0838 => [OP_OUTLINE, u8v(o), 0.0, 0.0],
            0x083A => [OP_SMALLCAPS, u8v(o), 0.0, 0.0],
            0x083B => [OP_CAPS, u8v(o), 0.0, 0.0],
            0x083C => [OP_VANISH, u8v(o), 0.0, 0.0],
            0x0800 => [OP_DEL, u8v(o), 0.0, 0.0],
            0x2A53 => [OP_DSTRIKE, u8v(o), 0.0, 0.0],
            0x2A3E => [OP_U, u8v(o), 0.0, 0.0],
            0x4A43 => [OP_SZ, u16v(o), 0.0, 0.0],
            0x2A42 => [OP_ICO, u8v(o), 0.0, 0.0],
            0x6870 => if b[o + 3] == 0xFF { [OP_CV, -1.0, 0.0, 0.0] } else { [OP_CV, u8v(o), u8v(o + 1), u8v(o + 2)] },
            0x2A48 => [OP_VA, u8v(o), 0.0, 0.0],
            0x2A0C => [OP_HL, u8v(o), 0.0, 0.0],
            0x0855 => [OP_SPEC, u8v(o), 0.0, 0.0],
            0x6A03 => [OP_PIC, u32v(o), 0.0, 0.0],
            0x4A4F => [OP_FA, u16v(o), 0.0, 0.0],
            0x4A50 => [OP_FE, u16v(o), 0.0, 0.0],
            0x4A51 => [OP_FO, u16v(o), 0.0, 0.0],
            0x4A30 => [OP_ISTDC, u16v(o), 0.0, 0.0],
            0x2A34 => [OP_KCD, u8v(o), 0.0, 0.0],
            0x4852 => [OP_SCALE, u16v(o), 0.0, 0.0],
            0x8840 => [OP_SPC, i16v(o), 0.0, 0.0],
            0xCA72 => if l >= 8 { [OP_CBRC, u8v(o + 4), u8v(o + 5), rgb(o)] } else { continue },
            0x6865 => [OP_CBRC80, u8v(o), u8v(o + 1), u8v(o + 2)],
            0xCA71 => if l >= 10 { [OP_CSHD, u32v(o), u32v(o + 4), u16v(o + 8)] } else { continue },
            0x4866 => [OP_CSHD80, u16v(o), 0.0, 0.0],
            0xC64D => if l >= 10 { [OP_PSHD, u32v(o), u32v(o + 4), u16v(o + 8)] } else { continue },
            0x442D => [OP_PSHD80, u16v(o), 0.0, 0.0],
            0xCA78 => if l >= 2 { [OP_FE_LAYOUT, u16v(o), 0.0, 0.0] } else { continue },
            0x6A09 => if l >= 3 { [OP_SYM, u16v(o), if l >= 4 { u16v(o + 2) } else { u8v(o + 2) }, 0.0] } else { continue },
            // 段落
            0x2403 | 0x2461 => [OP_JC, u8v(o), 0.0, 0.0],
            0x840F | 0x845E => [OP_IND_L, i16v(o), 0.0, 0.0],
            0x840E | 0x845D => [OP_IND_R, i16v(o), 0.0, 0.0],
            0x8411 | 0x8460 => [OP_IND_F, i16v(o), 0.0, 0.0],
            0xA413 => [OP_SP_B, u16v(o), 0.0, 0.0],
            0xA414 => [OP_SP_A, u16v(o), 0.0, 0.0],
            0x6412 => [OP_LINE, i16v(o), (u16v(o + 2) == 1.0) as u8 as f64, 0.0],
            0x2416 => [OP_IN_TABLE, u8v(o), 0.0, 0.0],
            0x2417 => [OP_TTP, u8v(o), 0.0, 0.0],
            0x6649 => [OP_ITAP, i32v(o), 0.0, 0.0],
            0x244B => [OP_INNER_CELL, u8v(o), 0.0, 0.0],
            0x244C => [OP_INNER_TTP, u8v(o), 0.0, 0.0],
            0x2407 => [OP_PBB, u8v(o), 0.0, 0.0],
            0xD608 => [OP_TDEF, base + o as f64, base + (o + l) as f64, 0.0],
            0x9407 => [OP_ROW_H, i16v(o), 0.0, 0.0],
            0xD609 => [OP_SHD80, base + o as f64, base + (o + l) as f64, 0.0],
            0xD612 => [OP_SHD, base + o as f64, base + (o + l) as f64, 0.0],
            0xD613 => [OP_TBRC, base + o as f64, base + (o + l) as f64, 0.0],
            0xD605 => [OP_TBRC80, base + o as f64, base + (o + l) as f64, 0.0],
            0xD62F => [OP_TSETBRC, base + o as f64, base + (o + l) as f64, 8.0],
            0xD620 => [OP_TSETBRC, base + o as f64, base + (o + l) as f64, 4.0],
            0x5400 | 0x548A => [OP_TJC, u16v(o), 0.0, 0.0],
            0x460B => [OP_ILFO, i16v(o), 0.0, 0.0],
            0x260A => [OP_ILVL, u8v(o), 0.0, 0.0],
            // Word 6.0 / 95 の sprm 12・13 (w6_entry が内部の番号にする)。Word 97 の 0xC63E は ilfo の表に移るので読まない
            0xC63E => if w6 { [OP_ANLD, base + o as f64, base + (o + l) as f64, 0.0] } else { continue },
            0x25FF => if w6 { [OP_NLVL, u8v(o), 0.0, 0.0] } else { continue },
            0x25FE => if w6 { [OP_W6TB, 1.0, 0.0, 0.0] } else { continue },
            0xC60D | 0xC615 => [OP_TABS, base + o as f64, base + (o + l) as f64, (sprm == 0xC615) as u8 as f64],
            0x3009 => [OP_SBKC, u8v(o), 0.0, 0.0],
            // セクション
            0xB01F => [OP_PG_W, u16v(o), 0.0, 0.0],
            0xB020 => [OP_PG_H, u16v(o), 0.0, 0.0],
            0xB021 => [OP_M_L, u16v(o), 0.0, 0.0],
            0xB022 => [OP_M_R, u16v(o), 0.0, 0.0],
            0x9023 => [OP_M_T, i16v(o).abs(), 0.0, 0.0],
            0x9024 => [OP_M_B, i16v(o).abs(), 0.0, 0.0],
            0x500B => [OP_COLS, u16v(o) + 1.0, 0.0, 0.0],
            0x9031 => [OP_PITCH, i16v(o), 0.0, 0.0],
            0x5032 => [OP_CLM, u16v(o), 0.0, 0.0],
            // 1・3・5 は行の中を上から下へ、次の行は左へ ([MS-DOC] sprmSTextFlow・[MS-ODRAW] MSOTXFL)
            0x5033 => { let f = u16v(o); [OP_VERTICAL, (f == 1.0 || f == 3.0 || f == 5.0) as u8 as f64, 0.0, 0.0] }
            0x300A => [OP_TITLE_PG, (b[o] != 0) as u8 as f64, 0.0, 0.0],
            0xB017 => [OP_HDR_TOP, u16v(o), 0.0, 0.0],
            0xB018 => [OP_FTR_BOTTOM, u16v(o), 0.0, 0.0],
            0x3014 => if w6 { [OP_IHDT6, u8v(o), 0.0, 0.0] } else { continue },
            _ => continue,
        };
        out.extend_from_slice(&op);
        n += 1;
    }
    out[head] = n as f64;
}

// 【追加 0.9829】表の行の書式: 列の境目・セルの結合と罫線 (sprmTDefTable。Word 6.0 / 95 は 190)・塗り (Shd・Shd80)・表全体の罫線
// (Brc・Brc80 × 6)・セルの範囲の罫線 (sprmTSetBrc)。0.9828 までは doc.ts の readTap (tests/unit/ref/doc-ts.ts) で、読み方は同じ。
// 入力: prm = [base, w6, tdef の始め・終わり, shd, shd80, tbrc, tbrc80 (無いものは NaN), セルの範囲の罫線の数, (始め, 終わり, 罫線の大きさ 8 か 4) …]、
//   data = WordDocument の base からの切れ端 (範囲のすべてと、列の境目の表 (tdef の始め + 513 まで) を含む。ファイルの終わりで切れる)。
// 出力: OUT_F64 = [左端 (読めなければ NaN), セルの数, 表全体の罫線があるか, 罫線 × 6, セル × (幅, 結合, 先頭, 縦の結合, 縦の結合の始め,
//   縦の揃え, 縦書き, 罫線があるか, 罫線 × 4 (上・左・下・右), 塗りの種類 (0 なし・1 RGB・2 16 色の表の番号), 塗りの値)]。
//   罫線は 5 個 (0 = 無い (null)・1 = 色の欄なし・2 = 色は自動 (null)・3 = 色あり, 太さ, 種類, 色の番号, 色 r | g << 8 | b << 16)。
// 戻り値: 0、-1 = 列の境目がファイルの外 (TypeScript では DataView の RangeError)。
type Brc = [f64; 5];
const NO_BRC: Brc = [0.0, 0.0, 0.0, 0.0, 0.0];

#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_tap(prm: *const f64, nprm: usize, data: *const u8, len: usize) -> i32 { unsafe {   // 表の行の書式を読む (入力・出力・戻り値は上の説明)
    let p = std::slice::from_raw_parts(prm, nprm);
    let d = bytes(data, len);
    let base = p[0];
    let w6 = p[1] != 0.0;
    // ファイルの位置 → 切れ端の中 (外は None)
    let at = |pos: f64| -> Option<usize> { let i = pos - base; if i >= 0.0 && i < len as f64 { Some(i as usize) } else { None } };
    let byte = |pos: f64| at(pos).map(|i| d[i] as f64);
    let u16v = |pos: f64| match (at(pos), at(pos + 1.0)) { (Some(i), Some(_)) => Some(u16::from_le_bytes([d[i], d[i + 1]]) as f64), _ => None };
    let i16v = |pos: f64| match (at(pos), at(pos + 1.0)) { (Some(i), Some(_)) => Some(i16::from_le_bytes([d[i], d[i + 1]]) as f64), _ => None };
    let b0 = |pos: f64| byte(pos).unwrap_or(f64::NAN);
    let brc80 = |o: f64| -> Brc { [1.0, b0(o), b0(o + 1.0), b0(o + 2.0), 0.0] };
    let brc8 = |o: f64| -> Brc {
        if b0(o + 3.0) == 255.0 { [2.0, b0(o + 4.0), b0(o + 5.0), 0.0, 0.0] }
        else { [3.0, b0(o + 4.0), b0(o + 5.0), 0.0, b0(o) + b0(o + 1.0) * 256.0 + b0(o + 2.0) * 65536.0] }
    };
    // Word 6.0 / 95 の罫線 2 バイト (doc.ts の brcWord6 と同じ)
    let brc6 = |o: f64| -> Brc {
        let v = u16v(o).unwrap_or(0.0) as u32;
        let (mut w, mut ty) = (v & 7, (v >> 3) & 3);
        if w > 5 { ty = w; w = 1; }
        [1.0, (w * 6) as f64, ty as f64, ((v >> 6) & 0x1F) as f64, 0.0]
    };
    let (ts, te) = (p[2], p[3]);
    // 列の境目
    let mut x: Vec<f64> = Vec::new();
    let n = byte(ts);
    if let Some(n) = n {
        for i in 0..=(n as usize) {
            match i16v(ts + 1.0 + i as f64 * 2.0) { Some(v) => x.push(v), None => return -1 }
        }
    }
    struct Cell { f: [f64; 7], brc: Option<[Brc; 4]>, shd: (f64, f64) }   // 表の行のセル 1 つ (結合などの値 7 つ・罫線 4 本・塗り)
    let mut cells: Vec<Cell> = Vec::new();
    if let Some(n) = n {
        let tc_base = ts + 1.0 + (n + 1.0) * 2.0;
        let tc_size = if w6 { 10.0 } else { 20.0 };
        for i in 0..(n as usize) {
            let o = tc_base + i as f64 * tc_size;
            let ok = o + tc_size <= te;
            let f = if ok { u16v(o).unwrap_or(0.0) as u32 } else { 0 };
            let w = x[i + 1] - x[i];
            cells.push(if w6 {
                Cell { f: [w, (f & 2 != 0) as u8 as f64, (f & 1 != 0) as u8 as f64, 0.0, 0.0, 0.0, 0.0],
                    brc: if ok { Some([brc6(o + 2.0), brc6(o + 4.0), brc6(o + 6.0), brc6(o + 8.0)]) } else { None }, shd: (0.0, 0.0) }
            } else {
                Cell { f: [w, (f & 2 != 0) as u8 as f64, (f & 1 != 0) as u8 as f64, (f & 0x20 != 0) as u8 as f64, (f & 0x40 != 0) as u8 as f64,
                    ((f >> 7) & 3) as f64, (f & 4 != 0) as u8 as f64],
                    brc: if ok { Some([brc80(o + 4.0), brc80(o + 8.0), brc80(o + 12.0), brc80(o + 16.0)]) } else { None }, shd: (0.0, 0.0) }
            });
        }
    }
    // 塗り (Shd: 前景 4 + 背景 4 + 模様 2 バイト。Shd80: 2 バイト)
    let (ss, se, s8s, s8e) = (p[4], p[5], p[6], p[7]);
    if !ss.is_nan() {
        let (mut i, mut o) = (0usize, ss);
        while o + 10.0 <= se && i < cells.len() {
            let z = |k: f64| b0(o + k);
            if !(z(4.0) == 0.0 && z(5.0) == 0.0 && z(6.0) == 0.0 && z(7.0) == 0.0 && u16v(o + 8.0) == Some(0.0)) {
                // 【変更 0.13191】割合の模様は、地の色に模様の色を割合で混ぜる (前は地の色だけで、黒い地の網掛けが真っ黒になった)
                let rgb = |k: f64| if z(k + 3.0) == 255.0 { None } else { Some([z(k), z(k + 1.0), z(k + 2.0)]) };
                let c = match u16v(o + 8.0).and_then(shd_pct) { Some(p) if p > 0.0 => Some(shd_blend(rgb(0.0), rgb(4.0), p)), _ => rgb(4.0) };
                if let Some(c) = c { cells[i].shd = (1.0, c[0] + c[1] * 256.0 + c[2] * 65536.0); }
            }
            i += 1; o += 10.0;
        }
    } else if !s8s.is_nan() {
        let (mut i, mut o) = (0usize, s8s);
        while o + 2.0 <= s8e && i < cells.len() {
            let v = u16v(o).unwrap_or(0.0) as u32;
            let back = (v >> 5) & 0x1F;
            // 16 色の表の 1〜16 が色 (0 は自動)
            let ipat = (v >> 10) & 0x3F;
            match shd_pct(ipat as f64) {
                Some(p) if p > 0.0 => { let c = shd_blend(ico_rgb((v & 0x1F) as f64), ico_rgb(back as f64), p); cells[i].shd = (1.0, c[0] + c[1] * 256.0 + c[2] * 65536.0); }
                _ => if (1..=16).contains(&back) && ipat != 0 { cells[i].shd = (2.0, back as f64); }
            }
            i += 1; o += 2.0;
        }
    }
    // 表全体の罫線 (上・左・下・右・内の横・内の縦)
    let six = |s: f64, e: f64, size: f64, eight: bool| -> Option<[Brc; 6]> {
        if s.is_nan() || e - s < size * 6.0 { return None; }
        let mut b = [NO_BRC; 6];
        for (i, x) in b.iter_mut().enumerate() { let o = s + i as f64 * size; *x = if eight { brc8(o) } else { brc80(o) }; }
        Some(b)
    };
    let tb = six(p[8], p[9], 8.0, true).or_else(|| six(p[10], p[11], 4.0, false));
    // セルの範囲の罫線 (始めのセル・終わりのセル (含まない)・当てる辺の印 (上 1・左 2・下 4・右 8)・罫線)
    let nset = p[12] as usize;
    for k in 0..nset {
        let (a, e, size) = (p[13 + k * 3], p[14 + k * 3], p[15 + k * 3]);
        if e - a < 3.0 + size { continue; }
        let (first, bits) = (b0(a), b0(a + 2.0) as u32);
        let lim = b0(a + 1.0).min(cells.len() as f64);
        let b = if size == 8.0 { brc8(a + 3.0) } else { brc80(a + 3.0) };
        let mut i = first;
        while i < lim {
            let c = &mut cells[i as usize];
            let cur = c.brc.unwrap_or([NO_BRC; 4]);
            c.brc = Some([if bits & 1 != 0 { b } else { cur[0] }, if bits & 2 != 0 { b } else { cur[1] },
                if bits & 4 != 0 { b } else { cur[2] }, if bits & 8 != 0 { b } else { cur[3] }]);
            i += 1.0;
        }
    }
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    out.extend_from_slice(&[x.first().copied().unwrap_or(f64::NAN), cells.len() as f64, tb.is_some() as u8 as f64]);
    for b in tb.unwrap_or([NO_BRC; 6]) { out.extend_from_slice(&b); }
    for c in &cells {
        out.extend_from_slice(&c.f);
        out.push(c.brc.is_some() as u8 as f64);
        for b in c.brc.unwrap_or([NO_BRC; 4]) { out.extend_from_slice(&b); }
        out.extend_from_slice(&[c.shd.0, c.shd.1]);
    }
    0
}}
