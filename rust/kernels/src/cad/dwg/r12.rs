// 【追加 0.9731】R12 以前の DWG (AutoCAD 1.x〜R11/R12) の読み取り。src/cad-engine/dwg-r12.ts の DwgR12Reader (0.9721 まで TypeScript。
// tests/unit/ref/dwg-r12-ts.ts に凍結) のうち、バイトを読む所をそのまま写した: 頭の変数・表 (画層・文字スタイル・線種・ブロック・APPID)・
// 図形の節とブロックの節と追加の節の記録の列 (JUMP・消した図形・記録の数の上限)・図形の記録 1 つ・拡張データ・REPEAT〜ENDREP・
// AutoCAD 1.x の図形の列。結果は DXF の群コードの並び (dxf.ts の DxfReader.parseCodes に渡すもの) で、読み飛ばしの知らせとその順、
// 止まる所と止まり方 (例外の知らせ) も同じ。
// 文字にする所は JS に残した (コードページ・Shift_JIS の見分けは TextDecoder。数の文字は JS の String)。そのため群コードの値は
//   「種類 (tag) と数 2 つ」で返す: 数そのもの・ファイルの中の文字のバイトの範囲・表の番号 (画層・文字スタイル・APPID・線種・ブロック)・
//   ハンドルの 16 進のバイトの範囲・決まった文字 (LITS の番号) など。JS がこれを文字にして DxfCode にする。
// 実数の計算 (ラジアン → 度の x * 180 / π、日時の 日 + ミリ秒 / 864e5) は JS と同じ順の f64 の演算なので値は 1 ビットも同じ。
// 受け渡し: dwg_r12(ファイル, 長さ, 形の世代, 件数の上限) → 0 = 読めた、1 = 読めない (RESULT が例外の知らせの UTF-8)。
//   読めたとき f64 の置き場 (f64_ptr・f64_len) に [コードページ, 表 6 つの行の数, 行ごとに (旗, 名前の位置, 名前の長さ), 群コードの数,
//   群コードごとに (群コード, tag, x, y)]、RESULT に UTF-8 で「LITS を \n でつないだもの \0 読み飛ばしの知らせ (場所 \x1f 知らせ を \x1e で
//   つないだもの) \0 控えきれなかった知らせの数」。
use crate::{bytes, set_result};
use std::collections::BTreeSet;

/// 群コードの値に使う決まった文字。番号は下の L_* (JS は RESULT から受け取って引く)
const LITS: &[&str] = &[
    "SECTION", "HEADER", "ENDSEC", "TABLES", "TABLE", "ENDTAB", "BLOCKS", "ENTITIES", "EOF", "$ACADVER", "CONTINUOUS",
    "LINE", "POINT", "CIRCLE", "SHAPE", "TEXT", "ARC", "TRACE", "SOLID", "BLOCK", "ENDBLK", "INSERT", "ATTDEF", "ATTRIB", "SEQEND",
    "JUMP", "POLYLINE", "VERTEX", "3DLINE", "3DFACE", "DIMENSION", "VIEWPORT", "REPEAT", "ENDREP", "LOAD",
    "LTYPE", "LAYER", "STYLE", "APPID",
    "$INSBASE", "$PLINEGEN", "$EXTMIN", "$EXTMAX", "$LIMMIN", "$LIMMAX", "$FILLMODE", "$LTSCALE", "$TEXTSIZE", "$ATTMODE",
    "$DIMSCALE", "$DIMASZ", "$DIMTXT", "$PDMODE", "$PDSIZE",
    "$TDCREATE", "$TDUPDATE", "$TDINDWG", "{", "}",
];
const L_SECTION: u16 = 0; const L_HEADER: u16 = 1; const L_ENDSEC: u16 = 2; const L_TABLES: u16 = 3; const L_TABLE: u16 = 4;
const L_ENDTAB: u16 = 5; const L_BLOCKS: u16 = 6; const L_ENTITIES: u16 = 7; const L_EOF: u16 = 8; const L_ACADVER: u16 = 9;
const L_CONTINUOUS: u16 = 10;
const L_LINE: u16 = 11; const L_POINT: u16 = 12; const L_CIRCLE: u16 = 13; const L_SHAPE: u16 = 14; const L_TEXT: u16 = 15;
const L_ARC: u16 = 16; const L_TRACE: u16 = 17; const L_SOLID: u16 = 18; const L_BLOCK: u16 = 19; const L_ENDBLK: u16 = 20;
const L_INSERT: u16 = 21; const L_ATTDEF: u16 = 22; const L_ATTRIB: u16 = 23; const L_SEQEND: u16 = 24; const L_JUMP: u16 = 25;
const L_POLYLINE: u16 = 26; const L_VERTEX: u16 = 27; const L_3DLINE: u16 = 28; const L_3DFACE: u16 = 29; const L_DIMENSION: u16 = 30;
const L_VIEWPORT: u16 = 31; const L_REPEAT: u16 = 32; const L_ENDREP: u16 = 33; const L_LOAD: u16 = 34;
const L_LTYPE: u16 = 35; const L_LAYER: u16 = 36; const L_STYLE: u16 = 37; const L_APPID: u16 = 38;
const L_LTSCALE: u16 = 46; const L_TEXTSIZE: u16 = 47; const L_EXTMIN: u16 = 41; const L_EXTMAX: u16 = 42;
const L_LIMMIN: u16 = 43; const L_LIMMAX: u16 = 44;
const L_OPEN: u16 = 57; const L_CLOSE: u16 = 58;

/// 値の種類 (JS の cad-engine/dwg/r12.ts の fromKernel と同じ番号)
const T_NUM: u8 = 0;   // x = 数 (JS の String(x))
const T_STR: u8 = 1;   // x = 文字のバイトの位置、y = 長さ (JS の str)
const T_STR_DIM: u8 = 2;   // T_STR のうち、空白だけなら空 (寸法の文字)
const T_LAYER: u8 = 3;   // x = 画層の表の番号 (rowName('LAYER', x, '0'))
const T_STYLE: u8 = 4;   // x = 文字スタイルの表の番号 (rowName('STYLE', x, 'STANDARD'))
const T_APPID: u8 = 5;   // x = APPID の表の番号 (rowName('APPID', x, 'ACAD'))
const T_LTYPE: u8 = 6;   // x = 線種の番号、y = 1 なら無いときは CONTINUOUS (0 は BYLAYER)。ltypeName
const T_BLOCK: u8 = 7;   // x = ブロックの表の番号 (blockNames[x] || '')
const T_HANDLE: u8 = 8;   // x・y = バイトの範囲。16 進にして頭の 0 を除き大文字
const T_HEX: u8 = 9;   // x・y = バイトの範囲。16 進の大文字 (1004)
const T_LIT: u8 = 10;   // x = LITS の番号
const T_VER: u8 = 11;   // 版の文字 ($ACADVER)
const T_REPNAME: u8 = 12;   // '*REPEAT' + x
const T_ROWNAME: u8 = 13;   // x = 表 (TABLES の番号)、y = 行。その行の名前

/// 頭にある表: 名前・見出しの位置。並びは JS の TABLE_AT と同じ (読み飛ばしの知らせの順)
const TABLES: [(u16, &str, usize); 6] = [
    (L_BLOCK, "BLOCK", 0x2c), (L_LAYER, "LAYER", 0x36), (L_STYLE, "STYLE", 0x40), (L_LTYPE, "LTYPE", 0x4a), (0, "VIEW", 0x54), (L_APPID, "APPID", 0x512),
];
const TB_BLOCK: usize = 0; const TB_LAYER: usize = 1; const TB_STYLE: usize = 2; const TB_LTYPE: usize = 3; const TB_APPID: usize = 5;
/// 頭の変数: [LITS の番号, 位置, 群コード, 実数か]
const HEADER_VARS: [(u16, usize, &[i32], bool); 15] = [
    (39, 0x5e, &[10, 20, 30], true), (40, 0x76, &[70], false), (L_EXTMIN, 0x78, &[10, 20, 30], true), (L_EXTMAX, 0x90, &[10, 20, 30], true),
    (L_LIMMIN, 0xa8, &[10, 20], true), (L_LIMMAX, 0xb8, &[10, 20], true), (45, 0x12c, &[70], false), (L_LTSCALE, 0x132, &[40], true),
    (L_TEXTSIZE, 0x13a, &[40], true), (48, 0x192, &[70], false), (49, 0x1a3, &[40], true), (50, 0x1ab, &[40], true),
    (51, 0x1db, &[40], true), (52, 0x35d, &[70], false), (53, 0x35f, &[40], true),
];
/// 頭の日時の変数: [LITS の番号, 位置, 長さ (編集時間) か]
const TIME_VARS: [(u16, usize, bool); 3] = [(54, 0x31f, false), (55, 0x327, false), (56, 0x32f, true)];
const SEC_MAIN: usize = 0; const SEC_BLOCK: usize = 1; const SEC_EXTRA: usize = 2;
const E_OVER: &str = "R12 の記録の終わりを越えて読もうとした";
/// 読めないときの知らせ (決まった文)。AutoCAD 1.x の知らない種類だけは Ctx.r1_kind に種類と位置を置いて E_R1_KIND を返す
type Res<T> = Result<T, &'static str>;
const E_R1_KIND: &str = "AutoCAD 1.x の図形の種類";

/// 図形の種類の番号 → LITS の番号 (KINDS)
fn kinds(k: u32) -> Option<u16> {
    Some(match k {
        1 => L_LINE, 2 => L_POINT, 3 => L_CIRCLE, 4 => L_SHAPE, 7 => L_TEXT, 8 => L_ARC, 9 => L_TRACE, 11 => L_SOLID, 12 => L_BLOCK, 13 => L_ENDBLK,
        14 => L_INSERT, 15 => L_ATTDEF, 16 => L_ATTRIB, 17 => L_SEQEND, 18 => L_JUMP, 19 => L_POLYLINE, 20 => L_VERTEX, 21 => L_3DLINE, 22 => L_3DFACE,
        23 => L_DIMENSION, 24 => L_VIEWPORT, _ => return None,
    })
}
/// R10 より前で KINDS と違う番号 (OLD_KINDS)
fn old_kinds(k: u32) -> Option<u16> { match k { 5 => Some(L_REPEAT), 6 => Some(L_ENDREP), 18 => Some(L_POLYLINE), _ => None } }

#[derive(Clone, Copy)]
struct C { code: i32, tag: u8, x: f64, y: f64 }
/// 記録 1 つ = 置き場 (Ctx.ar) の中の範囲。先頭はいつも群コード 0 の T_LIT (図形の名前)。記録ごとに Vec を作らない (速さとメモリー)
#[derive(Clone, Copy)]
struct Rec { s: usize, e: usize }
#[inline] fn num(code: i32, x: f64) -> C { C { code, tag: T_NUM, x, y: 0.0 } }
#[inline] fn lit(code: i32, l: u16) -> C { C { code, tag: T_LIT, x: l as f64, y: 0.0 } }
#[inline] fn tg(code: i32, tag: u8, x: f64, y: f64) -> C { C { code, tag, x, y } }
#[inline] fn name_of(ar: &[C], r: Rec) -> u16 { ar[r.s].x as u16 }

/// 範囲を確かめながら読む小道具 (R12Bytes。リトルエンディアン)
struct B<'a> { d: &'a [u8], pos: usize, end: usize }
impl<'a> B<'a> {
    #[inline(never)] fn need(&self, n: usize) -> Res<()> { if self.pos + n > self.end { Err(E_OVER) } else { Ok(()) } }
    #[inline(never)] fn u8v(&mut self) -> Res<u8> { self.need(1)?; let v = self.d[self.pos]; self.pos += 1; Ok(v) }
    #[inline(never)] fn i16(&mut self) -> Res<i16> { self.need(2)?; let v = i16::from_le_bytes([self.d[self.pos], self.d[self.pos + 1]]); self.pos += 2; Ok(v) }
    #[inline(never)] fn u16(&mut self) -> Res<u16> { self.need(2)?; let v = u16::from_le_bytes([self.d[self.pos], self.d[self.pos + 1]]); self.pos += 2; Ok(v) }
    #[inline(never)] fn i32(&mut self) -> Res<i32> { self.need(4)?; let p = self.pos; let v = i32::from_le_bytes([self.d[p], self.d[p + 1], self.d[p + 2], self.d[p + 3]]); self.pos += 4; Ok(v) }
    #[inline(never)] fn f64(&mut self) -> Res<f64> { self.need(8)?; let v = rd_f64(self.d, self.pos); self.pos += 8; Ok(v) }
    /// n バイトの範囲 (位置, 長さ)
    #[inline(never)] fn bytes(&mut self, n: usize) -> Res<(usize, usize)> { self.need(n)?; let p = self.pos; self.pos += n; Ok((p, n)) }
    /// 長さ (RS) の後に文字のバイト。終わりの NUL は捨てる
    fn text(&mut self) -> Res<(usize, usize)> { let n = self.u16()? as usize; let (p, n) = self.bytes(n)?; Ok((p, nul_len(self.d, p, n))) }
}
#[inline] fn rd_u16(d: &[u8], at: usize) -> u16 { u16::from_le_bytes([d[at], d[at + 1]]) }
#[inline] fn rd_i16(d: &[u8], at: usize) -> i16 { i16::from_le_bytes([d[at], d[at + 1]]) }
#[inline] fn rd_u32(d: &[u8], at: usize) -> u32 { u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]) }
#[inline] fn rd_i32(d: &[u8], at: usize) -> i32 { i32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]) }
#[inline] fn rd_f64(d: &[u8], at: usize) -> f64 { let mut b = [0u8; 8]; b.copy_from_slice(&d[at..at + 8]); f64::from_le_bytes(b) }
/// p から n バイトのうち、最初の NUL の前までの長さ
#[inline] fn nul_len(d: &[u8], p: usize, n: usize) -> usize { d[p..p + n].iter().position(|&x| x == 0).unwrap_or(n) }
/// ラジアン → 度 (JS の x * 180 / Math.PI と同じ順)
#[inline] fn deg(x: f64) -> f64 { x * 180.0 / std::f64::consts::PI }

struct Row { flag: u8, ns: usize, nl: usize, start: usize, size: usize }   // 表の 1 行 (印・名前の位置と長さ・記録の位置と大きさ)
impl Row { fn live(&self) -> bool { self.flag & 0x80 == 0 && self.nl > 0 } }

/// 読み飛ばしの知らせ (ParseWarn.skip に渡す場所と知らせ)。多すぎる分は数だけ (JS は最初の 5 件しか控えない)
struct Warns { list: Vec<(String, String)>, extra: u64 }
const WARN_KEEP: usize = 1000;
impl Warns {
    fn push(&mut self, at: &str, msg: String) { if self.list.len() < WARN_KEEP { self.list.push((at.into(), msg)); } else { self.extra += 1; } }   // 読み取りの知らせを足す (WARN_KEEP 件まで控え、後は数だけ)
}

struct Ctx<'a> {   // R12 以前の DWG を読む作業の状態
    d: &'a [u8],
    generation: u32,
    r11: bool,
    crc: usize,
    pad: usize,
    item_max: u64,
    tables: [Vec<Row>; 6],
    sections: [(usize, usize); 3],
    skipped: Vec<(String, u32)>,
    budget: i64,
    warns: Warns,
    /// AutoCAD 1.x の知らない種類と位置 (E_R1_KIND のとき)
    r1_kind: (u32, usize),
    /// 群コードの置き場 (記録はこの中の範囲)
    ar: Vec<C>,
    /// 出す順 (置き場の中の範囲の並び)
    order: Vec<Rec>,
    /// 記録 1 つを組み立てる器 (使い回す)
    tmp: Vec<C>,
    /// walk で読んだ位置の印 (ファイルの 1 バイトに 1 ビット。walk の終わりに seen_list で消す)
    seen: Vec<u64>,
    seen_list: Vec<usize>,
}

impl<'a> Ctx<'a> {
    /// 群コードを置き場に入れて記録にする
    fn push_rec(&mut self, codes: &[C]) -> Rec { let s = self.ar.len(); self.ar.extend_from_slice(codes); Rec { s, e: self.ar.len() } }
    /// out にためた群コードを置き場に入れ、出す順に足す
    fn flush(&mut self, out: &mut Vec<C>) { if !out.is_empty() { let r = self.push_rec(out); self.order.push(r); out.clear(); } }
    fn skip_kind(&mut self, k: String) {   // 読み飛ばした図形の種類 k を数える
        if let Some(e) = self.skipped.iter_mut().find(|e| e.0 == k) { e.1 += 1; } else { self.skipped.push((k, 1)); }
    }
    fn finish_kinds(&mut self) {   // 読み飛ばした図形を、種類ごとの知らせにまとめる
        for (k, c) in std::mem::take(&mut self.skipped) { self.warns.push("DwgR12Reader", format!("{k} を {c} 個読み飛ばした")); }
    }

    /// read: 頭の変数と表を読み、図形の節とブロックの節の図形を DXF の群コードにする。戻り値は (コードページ, 群コード)
    fn read(&mut self, out: &mut Vec<C>) -> Res<u32> {
        let d = self.d;
        let n = d.len();
        if n < 0x100 { return Err("R12 の DWG の頭が短い"); }
        if self.generation == 1 { self.read_r1(out)?; return Ok(0); }
        let ent_start = rd_u32(d, 0x14) as u64;
        let ent_end = rd_u32(d, 0x18) as u64;
        if !(ent_start >= 0x60 && ent_start <= ent_end && ent_end <= n as u64) { return Err("R12 の DWG の図形の節の位置が正しくない"); }
        let head_end = ent_start as usize - 2;
        let mut cp = 0u32;
        if self.r11 && 0x3fb <= head_end { cp = rd_u16(d, 0x3f9) as u32; }
        let sec = |start: u32, raw: u32| -> (usize, usize) {
            let size = (raw & 0x3fffffff) as u64;
            if start > 0 && start as u64 + size <= n as u64 { (start as usize, size as usize) } else { (0, 0) }
        };
        self.sections[SEC_MAIN] = (ent_start as usize, (ent_end - ent_start) as usize);
        self.sections[SEC_BLOCK] = sec(rd_u32(d, 0x1c), rd_u32(d, 0x20));
        self.sections[SEC_EXTRA] = if 0x2c <= head_end { sec(rd_u32(d, 0x24), rd_u32(d, 0x28)) } else { (0, 0) };
        let total: u64 = self.sections.iter().map(|s| s.1 as u64).sum();
        self.budget = 2 * total.div_ceil(8) as i64 + 64;
        for (ti, &(_, name, at)) in TABLES.iter().enumerate() {
            self.tables[ti] = if at + 10 <= head_end { self.read_table(name, at) } else { Vec::new() };
        }
        let block_ok: Vec<bool> = self.tables[TB_BLOCK].iter().map(|r| r.live()).collect();

        out.push(lit(0, L_SECTION)); out.push(lit(2, L_HEADER));
        out.push(lit(9, L_ACADVER)); out.push(tg(1, T_VER, 0.0, 0.0));
        let ext_ok = 0xa8 <= head_end && rd_f64(d, 0x78) <= rd_f64(d, 0x90);
        for &(name, at, cs, real) in HEADER_VARS.iter() {
            if at + (if real { 8 * cs.len() } else { 2 }) > head_end { continue; }
            let old_ok = matches!(name, L_LIMMIN | L_LIMMAX | L_LTSCALE | L_TEXTSIZE);
            if self.generation < 6 && !old_ok { continue; }
            if self.generation < 6 && (name == L_LTSCALE || name == L_TEXTSIZE) && !(rd_f64(d, at) > 0.0) { continue; }
            if (name == L_EXTMIN || name == L_EXTMAX) && !ext_ok { continue; }
            out.push(lit(9, name));
            for (k, &c) in cs.iter().enumerate() { out.push(num(c, if real { rd_f64(d, at + 8 * k) } else { rd_i16(d, at) as f64 })); }
        }
        if self.generation >= 6 {
            for &(name, at, span) in TIME_VARS.iter() {
                if at + 8 > head_end { continue; }
                let dd = rd_i32(d, at); let ms = rd_i32(d, at + 4);
                if !((0..86_400_000).contains(&ms) && (if span { dd >= 0 } else { dd > 0 }) && dd < 10_000_000) { continue; }
                let v = dd as f64 + ms as f64 / 864e5;
                if span && !(v > 0.0) { continue; }
                out.push(lit(9, name)); out.push(num(40, v));
            }
        }
        out.push(lit(0, L_ENDSEC));
        out.push(lit(0, L_SECTION)); out.push(lit(2, L_TABLES));
        for &ti in [TB_LTYPE, TB_LAYER, TB_STYLE, TB_APPID].iter() {
            out.push(lit(0, L_TABLE)); out.push(lit(2, TABLES[ti].0));
            for i in 0..self.tables[ti].len() { if self.tables[ti][i].live() { self.table_record(ti, i, out); } }
            out.push(lit(0, L_ENDTAB));
        }
        out.push(lit(0, L_ENDSEC));
        // 図形の節を先に読む (記録の数の残りをブロックの細工に使い切られても、図形は描く)
        let mut reps: Vec<Vec<Rec>> = Vec::new();
        let walked = self.walk(SEC_MAIN, 0, false);
        let main_recs = repeats(&mut self.ar, walked, &mut reps);
        out.push(lit(0, L_SECTION)); out.push(lit(2, L_BLOCKS));
        self.flush(out);
        for rb in &reps { self.order.extend_from_slice(rb); }
        let bsec = self.sections[SEC_BLOCK];
        if bsec.1 > 0 && self.tables[TB_BLOCK].iter().all(|r| r.size >= 39) {
            // R11/R12: 表の行が、ブロックの節の中の始まりの位置 (RL、上の 8 ビットは印) を持つ
            for i in 0..self.tables[TB_BLOCK].len() {
                if !block_ok[i] { continue; }
                let off = (rd_u32(d, self.tables[TB_BLOCK][i].start + 35) & 0x00ffffff) as usize;
                if off < bsec.1 { let recs = self.walk(SEC_BLOCK, off, true); self.add_block(recs, i, &block_ok, out); }
            }
        } else if bsec.1 > 0 {
            // R10: 表に位置が無い。節の頭から BLOCK〜ENDBLK を順に読み、消していない表の行に順に当てる
            let all = self.walk(SEC_BLOCK, 0, false);
            let live: Vec<usize> = (0..block_ok.len()).filter(|&i| block_ok[i]).collect();
            let mut cur: Vec<Rec> = Vec::new();
            let mut k = 0usize;
            for x in all {
                let nm = name_of(&self.ar, x);
                if nm == L_BLOCK { cur = Vec::new(); }
                cur.push(x);
                if nm == L_ENDBLK {
                    let c = std::mem::take(&mut cur);
                    if k < live.len() { self.add_block(c, live[k], &block_ok, out); }
                    k += 1;
                }
            }
        }
        out.push(lit(0, L_ENDSEC));
        out.push(lit(0, L_SECTION)); out.push(lit(2, L_ENTITIES));
        self.flush(out);
        self.order.extend_from_slice(&main_recs);
        out.push(lit(0, L_ENDSEC));
        out.push(lit(0, L_EOF));
        self.flush(out);
        self.finish_kinds();
        Ok(cp)
    }

    /// ブロック 1 つの記録を、表の名前・旗にして足す (addBlock)
    fn add_block(&mut self, mut recs: Vec<Rec>, i: usize, block_ok: &[bool], out: &mut Vec<C>) {
        if i >= block_ok.len() || !block_ok[i] { return; }
        let Some(j) = recs.iter().position(|&x| name_of(&self.ar, x) == L_BLOCK) else { return; };
        // 名前は表のもの (記録の 2 は無いか、番号の無い *D のことがある)。70 は表の旗 (4 = 外部参照)
        let b = recs[j];
        let mut nb: Vec<C> = Vec::with_capacity(b.e - b.s + 2);
        nb.push(self.ar[b.s]);
        nb.extend(self.ar[b.s + 1..b.e].iter().copied().filter(|c| c.code != 2 && c.code != 70));
        nb.push(tg(2, T_BLOCK, i as f64, 0.0));
        nb.push(num(70, (self.tables[TB_BLOCK][i].flag & 0x7f) as f64));
        recs[j] = self.push_rec(&nb);
        self.flush(out);
        self.order.extend_from_slice(&recs);
    }

    /// AutoCAD 1.x (AC1.2・AC1.40・AC1.50) の図形の列 (readR1)
    fn read_r1(&mut self, out: &mut Vec<C>) -> Res<()> {
        let d = self.d;
        let end = rd_u32(d, 0x24) as u64;
        if end < 0x202 || end > d.len() as u64 { return Err("AutoCAD 1.x の DWG の図形の列の終わりが正しくない"); }
        let end = end as usize;
        let mut b = B { d, pos: 0x202, end };
        let mut layers: BTreeSet<i32> = BTreeSet::new();
        layers.insert(0);
        let mut blocks: Vec<Rec> = Vec::new();
        let mut ents: Vec<Rec> = Vec::new();
        let (mut in_block, mut count) = (false, 0u64);
        while b.pos < end {
            count += 1;
            if count > self.item_max { self.warns.push("DwgR12Reader.readR1", "図形が多すぎる。残りは読まない".into()); break; }
            let t = b.i16()?;
            let kind = (t as i32).unsigned_abs();
            let lay = b.i16()?;
            let name = old_kinds(kind).or_else(|| kinds(kind)).unwrap_or(if kind == 10 { L_LOAD } else { u16::MAX });
            let rec = &mut self.tmp;
            rec.clear();
            rec.push(lit(0, name)); rec.push(num(8, lay as f64));
            macro_rules! p2 { ($c:expr) => {{ let x = b.f64()?; let y = b.f64()?; rec.push(num($c, x)); rec.push(num($c + 10, y)); }} }
            macro_rules! put { ($c:expr, $v:expr) => {{ let v = $v; rec.push(num($c, v)); }} }
            macro_rules! text { ($c:expr) => {{ let (p, l) = b.text()?; rec.push(tg($c, T_STR, p as f64, l as f64)); }} }
            match kind {
                1 => { p2!(10); p2!(11); }
                2 => { p2!(10); }
                3 => { p2!(10); put!(40, b.f64()?); }
                8 => { p2!(10); put!(40, b.f64()?); put!(50, deg(b.f64()?)); put!(51, deg(b.f64()?)); }
                4 => { b.bytes(32)?; b.u16()?; }   // SHAPE: 形のファイルが要るので描かない
                7 => { p2!(10); put!(40, b.f64()?); put!(50, deg(b.f64()?)); text!(1); }
                9 | 11 => { for c in 10..14 { p2!(c); } }
                10 => { b.text()?; }   // 形のファイルの読み込み (LOAD)
                12 => { text!(2); p2!(10); put!(70, 0.0); }
                13 => {}
                14 => { text!(2); p2!(10); put!(41, b.f64()?); put!(42, b.f64()?); put!(50, deg(b.f64()?)); }
                5 => {}
                6 => { put!(71, b.u16()? as f64); put!(70, b.u16()? as f64); put!(45, b.f64()?); put!(44, b.f64()?); }
                _ => { self.r1_kind = (kind, b.pos - 4); return Err(E_R1_KIND); }
            }
            if t < 0 || kind == 4 || kind == 10 { if kind == 4 && t >= 0 { self.skip_kind("SHAPE".into()); } continue; }
            layers.insert(lay as i32);
            if kind == 12 { in_block = true; }
            let tmp = std::mem::take(&mut self.tmp);
            let r = self.push_rec(&tmp);
            self.tmp = tmp;
            if in_block { blocks.push(r); } else { ents.push(r); }
            if kind == 13 { in_block = false; }
        }
        let mut reps: Vec<Vec<Rec>> = Vec::new();
        let top = repeats(&mut self.ar, ents, &mut reps);
        let block_recs = repeats(&mut self.ar, blocks, &mut reps);
        out.push(lit(0, L_SECTION)); out.push(lit(2, L_HEADER)); out.push(lit(9, L_ACADVER)); out.push(tg(1, T_VER, 0.0, 0.0)); out.push(lit(0, L_ENDSEC));
        out.push(lit(0, L_SECTION)); out.push(lit(2, L_TABLES)); out.push(lit(0, L_TABLE)); out.push(lit(2, L_LAYER));
        for &l in &layers { out.push(lit(0, L_LAYER)); out.push(num(2, l as f64)); out.push(num(70, 0.0)); out.push(num(62, 7.0)); out.push(lit(6, L_CONTINUOUS)); }
        out.push(lit(0, L_ENDTAB)); out.push(lit(0, L_ENDSEC));
        out.push(lit(0, L_SECTION)); out.push(lit(2, L_BLOCKS));
        self.flush(out);
        for rb in &reps { self.order.extend_from_slice(rb); }
        self.order.extend_from_slice(&block_recs);
        out.push(lit(0, L_ENDSEC));
        out.push(lit(0, L_SECTION)); out.push(lit(2, L_ENTITIES));
        self.flush(out);
        self.order.extend_from_slice(&top);
        out.push(lit(0, L_ENDSEC)); out.push(lit(0, L_EOF));
        self.flush(out);
        self.finish_kinds();
        Ok(())
    }

    /// 表を読む (readTable)。消した行も番号をそろえるために残す
    fn read_table(&mut self, name: &str, at: usize) -> Vec<Row> {
        let d = self.d;
        let size = rd_u16(d, at) as u64; let count = rd_u16(d, at + 2) as u64; let start = rd_u32(d, at + 6) as u64;
        if count == 0 { return Vec::new(); }
        if size < 35 || count > self.item_max || start + size * count > d.len() as u64 {
            self.warns.push("DwgR12Reader.readTable", format!("{name} の表の位置か大きさが正しくない"));
            return Vec::new();
        }
        let (size, start) = (size as usize, start as usize);
        (0..count as usize).map(|i| {
            let s = start + i * size;
            Row { flag: d[s], ns: s + 1, nl: nul_len(d, s + 1, 32), start: s, size }
        }).collect()
    }

    /// 表の行を DXF の群コードにする (tableRecord)
    fn table_record(&self, ti: usize, i: usize, out: &mut Vec<C>) {
        let d = self.d;
        let r = &self.tables[ti][i];
        out.push(lit(0, TABLES[ti].0)); out.push(tg(2, T_ROWNAME, ti as f64, i as f64)); out.push(num(70, (r.flag & 0x7f) as f64));
        let (s, len) = (r.start, r.size);
        let f = |o: usize| -> f64 { if o + 8 <= len { rd_f64(d, s + o) } else { 0.0 } };
        let cstr = |code: i32, a: usize, b: usize| -> C { let a2 = a.min(len); let e = b.min(len).max(a2); tg(code, T_STR, (s + a2) as f64, nul_len(d, s + a2, e - a2) as f64) };
        let q = 33 + self.pad;
        if ti == TB_LAYER && len >= q + 4 {
            out.push(num(62, rd_i16(d, s + q) as f64)); out.push(tg(6, T_LTYPE, rd_i16(d, s + q + 2) as f64, 1.0));
        } else if ti == TB_STYLE && len >= q + 33 {
            out.push(num(40, f(q))); out.push(num(41, f(q + 8))); out.push(num(50, deg(f(q + 16))));
            out.push(num(71, d[s + q + 24] as f64)); out.push(num(42, f(q + 25))); out.push(cstr(3, q + 33, q + 97)); out.push(cstr(4, q + 97, q + 161));
        } else if ti == TB_LTYPE && len >= q + 58 {
            let nd = (d[s + q + 49] as usize).min(12);
            out.push(cstr(3, q, q + 48)); out.push(num(72, d[s + q + 48] as f64)); out.push(num(73, nd as f64)); out.push(num(40, f(q + 50)));
            let mut j = 0;
            while j < nd && q + 58 + 8 * j + 8 <= len { out.push(num(49, f(q + 58 + 8 * j))); j += 1; }
        }
    }

    /// 節の中の記録をたどる (walk)。JUMP は行き先へ移る。同じ所を 2 度読まない。until_endblk なら ENDBLK で止まる
    fn walk(&mut self, section: usize, offset: usize, until_endblk: bool) -> Vec<Rec> {
        if self.seen.is_empty() { self.seen = vec![0u64; self.d.len() / 64 + 1]; }
        let out = self.walk_in(section, offset as u64, until_endblk);
        for p in std::mem::take(&mut self.seen_list) { self.seen[p >> 6] = 0; }   // 印を消す (次の walk のため)
        out
    }
    fn walk_in(&mut self, mut s: usize, mut off: u64, until_endblk: bool) -> Vec<Rec> {   // walk の中身 (節 s の off から)
        let d = self.d;
        let mut out: Vec<Rec> = Vec::new();
        loop {
            let (st, sz) = self.sections[s];
            if sz == 0 || off >= sz as u64 { break; }
            let at = st + off as usize;
            self.budget -= 1;
            if self.budget < 0 {
                if self.budget == -1 { self.warns.push("DwgR12Reader.walk", "記録を節の大きさより多く読もうとした (ブロックの位置が重なっている)。残りは読まない".into()); }
                break;
            }
            if self.seen[at >> 6] & (1u64 << (at & 63)) != 0 { self.warns.push("DwgR12Reader.walk", "JUMP の行き先が輪になっている".into()); break; }
            self.seen[at >> 6] |= 1u64 << (at & 63);
            self.seen_list.push(at);
            if at + 4 > st + sz { break; }
            let kind = d[at] as u32;
            let size = rd_u16(d, at + 2) as usize;
            if size < self.crc + 8 || at + size > st + sz {
                self.warns.push("DwgR12Reader.walk", format!("記録の大きさが正しくない ({size}, 位置 0x{at:x})"));
                break;
            }
            off += size as u64;
            if kind & 0x7f == 18 && self.generation >= 6 {   // JUMP (R10 より前の 18 は POLYLINE)
                if kind & 0x80 != 0 { continue; }
                let raw = rd_u32(d, at + 4);
                let flag = raw >> 24;
                let mut to: Option<(usize, u64)> = None;
                if flag == 0x40 { to = Some((SEC_BLOCK, (raw & 0xffffff) as u64)); }
                else if flag == 0x80 { to = Some((SEC_EXTRA, (raw & 0xffffff) as u64)); }
                else if flag == 0 {
                    for k in [SEC_MAIN, SEC_BLOCK, SEC_EXTRA] {
                        let (ts, tz) = self.sections[k];
                        if tz > 0 && raw as u64 >= ts as u64 && raw as u64 <= ts as u64 + tz as u64 { to = Some((k, raw as u64 - ts as u64)); break; }
                    }
                    if to.is_none() { to = Some((SEC_MAIN, raw as u64)); }
                }
                let Some((ns, no)) = to else {
                    self.warns.push("DwgR12Reader.walk", format!("JUMP の行き先の印が正しくない (0x{flag:x})"));
                    break;
                };
                s = ns; off = no;
                continue;
            }
            if kind & 0x80 != 0 { continue; }   // 消した図形
            let name = if self.generation < 6 { old_kinds(kind).or_else(|| kinds(kind)) } else { kinds(kind) };
            let name = match name {
                Some(L_SHAPE) => { self.skip_kind("SHAPE".into()); continue; }
                None => { self.skip_kind(format!("種類 {kind}")); continue; }
                Some(n) => n,
            };
            match self.entity(name, at, size) {
                Ok(Some(rec)) => out.push(rec),
                Ok(None) => {}
                Err(e) => self.warns.push(&format!("DwgR12Reader.entity ({})", LITS[name as usize]), e.into()),
            }
            if until_endblk && name == L_ENDBLK { break; }
        }
        out
    }

    /// 図形の記録 1 つを DXF の群コードにする (entity)。at は記録の頭、size は (R11 からは CRC を含む) 大きさ
    fn entity(&mut self, name: u16, at: usize, size: usize) -> Res<Option<Rec>> {
        let mut buf = std::mem::take(&mut self.tmp);
        buf.clear();
        let r = self.entity_body(name, at, size, &mut buf);
        let out = match r { Ok(true) => Ok(Some(self.push_rec(&buf))), Ok(false) => Ok(None), Err(e) => Err(e) };
        self.tmp = buf;
        out
    }
    fn entity_body(&mut self, name: u16, at: usize, size: usize, rec: &mut Vec<C>) -> Res<bool> {   // entity の中身 (群コードを rec に足す。図形にしないときは false)
        let d = self.d;
        let mut e = Ent {
            b: B { d, pos: at + 8, end: at + size - self.crc },
            rec,
            opts: rd_u16(d, at + 6) as u32,
            old: self.generation < 6,
            elev: 0.0,
            no_elev: matches!(name, L_LINE | L_POINT | L_3DFACE | L_3DLINE),
        };
        let flags = d[at + 1];
        let layer = rd_i16(d, at + 4);
        let dxf_name = if name == L_3DLINE { L_LINE } else { name };
        e.rec.push(lit(0, dxf_name));
        if name != L_JUMP { e.rec.push(tg(8, T_LAYER, layer as f64, 0.0)); }
        let mut extra = 0u8;
        let mut eed: Vec<C> = Vec::new();
        if self.r11 && flags & 64 != 0 { extra = e.b.u8v()?; if extra & 1 != 0 { e.put(67, 1.0); } }
        if extra & 2 != 0 { self.eed(&mut e.b, &mut eed)?; }
        if flags & 1 != 0 { let v = e.b.u8v()?; e.put(62, v as f64); }
        if flags & 2 != 0 { let v = if self.r11 { e.b.i16()? as f64 } else { e.b.u8v()? as f64 }; e.rec.push(tg(6, T_LTYPE, v, 0.0)); }
        // 標高 (30)。LINE・POINT・3DFACE・3DLINE は、この旗が「点が 2 次元」の意味で、値は持たない。R10 より前はどの種類も旗 4 が標高
        let old = e.old;
        let flat = old || flags & 4 != 0;
        if flags & 4 != 0 && (old || !e.no_elev) { e.elev = e.b.f64()?; if !old || !e.no_elev { let v = e.elev; e.put(30, v); } }
        if flags & 8 != 0 { e.d(39)?; }
        if flags & 32 != 0 { let hl = e.b.u8v()? as usize; let (p, l) = e.b.bytes(hl)?; e.rec.push(tg(5, T_HANDLE, p as f64, l as f64)); }
        if extra & 4 != 0 { e.b.u16()?; }   // ビューポートの参照
        let dim = |flat: bool| -> u8 { if flat { 2 } else { 3 } };
        match name {
            L_LINE => { e.pt(10, dim(flat))?; e.pt(11, dim(flat))?; e.ext(1)?; }
            L_3DLINE => {
                if old {   // R10 より前は X・Y の後の Z がそれぞれ有無の旗 (1・2) ごと。無ければ標高
                    e.d(10)?; e.d(20)?; let z = if e.opts & 1 != 0 { e.b.f64()? } else { e.elev }; e.put(30, z);
                    e.d(11)?; e.d(21)?; let z = if e.opts & 2 != 0 { e.b.f64()? } else { e.elev }; e.put(31, z);
                } else { e.pt(10, dim(flat))?; e.pt(11, dim(flat))?; e.ext(1)?; }
            }
            L_POINT => { e.pt(10, dim(flat))?; e.ext(1)?; if e.opts & 2 != 0 { e.ang(50)?; } }
            L_CIRCLE | L_ARC => {
                e.pt(10, 2)?; e.d(40)?;
                if name == L_ARC { e.ang(50)?; e.ang(51)?; }
                e.ext(1)?; if e.opts & 2 != 0 { e.d(30)?; }
            }
            L_TEXT | L_ATTRIB | L_ATTDEF => {
                e.pt(10, 2)?; e.d(40)?; e.text(1, T_STR)?;
                let sh: u32 = if name == L_TEXT { 1 } else { 2 };
                if name == L_ATTDEF { e.text(3, T_STR)?; }
                if name != L_TEXT { e.text(2, T_STR)?; let v = e.b.u8v()?; e.put(70, v as f64); if e.opts & 1 != 0 { e.b.u8v()?; } }
                if e.opts & sh != 0 { e.ang(50)?; }
                if e.opts & (sh * 2) != 0 { e.d(41)?; }
                if e.opts & (sh * 4) != 0 { e.ang(51)?; }
                if e.opts & (sh * 8) != 0 { let v = e.b.u8v()?; e.rec.push(tg(7, T_STYLE, v as f64, 0.0)); }
                if e.opts & (sh * 16) != 0 { let v = e.b.u8v()?; e.put(71, v as f64); }
                if e.opts & (sh * 32) != 0 { let v = e.b.u8v()?; e.put(72, v as f64); }
                if e.opts & (sh * 64) != 0 { e.pt(11, 2)?; }
                e.ext(sh * 128)?;
                if e.opts & (sh * 256) != 0 { let v = e.b.u8v()?; e.put(if name == L_TEXT { 73 } else { 74 }, v as f64); }
            }
            L_BLOCK => { e.pt(10, 2)?; if e.opts & 2 != 0 { e.text(1, T_STR)?; } if e.opts & 4 != 0 { e.text(2, T_STR)?; } }
            L_ENDBLK | L_SEQEND | L_REPEAT => {}
            L_INSERT => {
                let bi = e.b.i16()?; e.rec.push(tg(2, T_BLOCK, bi as f64, 0.0));
                e.pt(10, 2)?;
                for (bit, code) in [(1u32, 41), (2, 42), (4, 50), (8, 43), (16, 70), (32, 71), (64, 44), (128, 45)] {
                    if e.opts & bit == 0 { continue; }
                    if code == 70 || code == 71 { let v = e.b.i16()?; e.put(code, v as f64); }
                    else if code == 50 { e.ang(50)?; }
                    else { e.d(code)?; }
                }
                e.ext(256)?;
                if flags & 128 != 0 { e.put(66, 1.0); }
            }
            L_POLYLINE => {
                e.put(66, 1.0); e.put(10, 0.0); e.put(20, 0.0);
                if e.opts & 1 != 0 { let v = e.b.u8v()?; e.put(70, v as f64); }
                if e.opts & 2 != 0 { e.d(40)?; }
                if e.opts & 4 != 0 { e.d(41)?; }
                e.ext(8)?;
                for (bit, code) in [(16u32, 71), (32, 72), (64, 73), (128, 74), (256, 75)] { if e.opts & bit != 0 { let v = e.b.i16()?; e.put(code, v as f64); } }
            }
            L_VERTEX => {
                if e.opts & 0x4000 == 0 { e.pt(10, 2)?; } else { e.put(10, 0.0); e.put(20, 0.0); }
                if e.opts & 1 != 0 { e.d(40)?; }
                if e.opts & 2 != 0 { e.d(41)?; }
                if e.opts & 4 != 0 { e.d(42)?; }
                if e.opts & 8 != 0 { let v = e.b.u8v()?; e.put(70, v as f64); }
                if e.opts & 16 != 0 { e.ang(50)?; }
                for i in 0..4 { if e.opts & (32 << i) != 0 { let v = e.b.i16()?; e.put(71 + i, v as f64); } }
            }
            L_SOLID | L_TRACE => { for c in 10..14 { e.pt(c, 2)?; } e.ext(1)?; }
            L_3DFACE => { for c in 10..14 { e.pt(c, dim(flat))?; } if e.opts & 1 != 0 { let v = e.b.i16()?; e.put(70, v as f64); } }
            L_DIMENSION => {
                // 寸法の絵はブロック (表の番号)。並びは 12・70・1・13・14・15・16・40・50・53・210
                let bi = e.b.i16()?; e.rec.push(tg(2, T_BLOCK, bi as f64, 0.0));
                let p3: u8 = if old { 2 } else { 3 };
                e.pt(10, p3)?; e.pt(11, 2)?;
                if e.opts & 1 != 0 { e.pt(12, 2)?; }
                if e.opts & 2 != 0 { let v = e.b.u8v()?; e.put(70, v as f64); }
                if e.opts & 4 != 0 { e.text(1, T_STR_DIM)?; }   // 空白だけは「測った値」
                if e.opts & 8 != 0 { e.pt(13, p3)?; }
                if e.opts & 16 != 0 { e.pt(14, p3)?; }
                if e.opts & 32 != 0 { e.pt(15, p3)?; }
                if e.opts & 64 != 0 { e.pt(16, 2)?; }
                if e.opts & 128 != 0 { e.d(40)?; }
                if e.opts & 256 != 0 { e.ang(50)?; }
                if e.opts & 0x400 != 0 { e.ang(53)?; }
                e.ext(0x4000)?;
            }
            L_ENDREP => {   // 行の数・列の数 (RS)、行の間隔・列の間隔
                let a = e.b.u16()?; e.put(71, a as f64); let c = e.b.u16()?; e.put(70, c as f64); e.d(45)?; e.d(44)?;
            }
            L_VIEWPORT => { e.pt(10, 3)?; e.d(40)?; e.d(41)?; let v = e.b.i16()?; e.put(69, v as f64); e.put(68, 1.0); }
            _ => return Ok(false),
        }
        e.rec.extend(eed);
        Ok(true)
    }

    /// 拡張データ (長さ RS の後に、型 RC と値の並び) を DXF の 1000 番台の群コードにする (eed)。中の壊れは知らせて、読めた所までを残す
    fn eed(&mut self, b: &mut B, out: &mut Vec<C>) -> Res<()> {
        let len = b.u16()? as usize;
        let end = b.pos + len;
        if end > b.end { return Err("拡張データの長さが正しくない"); }
        let mut sub = B { d: b.d, pos: b.pos, end };
        b.pos = end;
        let r = (|| -> Res<()> {
            while sub.pos < end {
                let t = sub.u8v()?;
                match t {
                    0 => { let n = sub.u8v()? as usize; let (p, l) = sub.bytes(n)?; out.push(tg(1000, T_STR, p as f64, l as f64)); }
                    1 => { let v = sub.u16()?; out.push(tg(1001, T_APPID, v as f64, 0.0)); }
                    2 => { let v = sub.u8v()?; out.push(lit(1002, if v != 0 { L_CLOSE } else { L_OPEN })); }
                    3 => { let v = sub.u16()?; out.push(tg(1003, T_LAYER, v as f64, 0.0)); }
                    4 => { let n = sub.u8v()? as usize; let (p, l) = sub.bytes(n)?; out.push(tg(1004, T_HEX, p as f64, l as f64)); }
                    5 => { let (p, l) = sub.bytes(8)?; out.push(tg(1005, T_HANDLE, p as f64, l as f64)); }
                    10..=15 => { let t = t as i32; let x = sub.f64()?; out.push(num(1000 + t, x)); let y = sub.f64()?; out.push(num(1010 + t, y)); let z = sub.f64()?; out.push(num(1020 + t, z)); }
                    40..=42 => { let x = sub.f64()?; out.push(num(1000 + t as i32, x)); }
                    70 => { let v = sub.i16()?; out.push(num(1070, v as f64)); }
                    71 => { let v = sub.i32()?; out.push(num(1071, v as f64)); }
                    _ => break,   // 知らない型: 後ろは読めない
                }
            }
            Ok(())
        })();
        if let Err(m) = r { self.warns.push("DwgR12Reader.eed", m.into()); }
        Ok(())
    }
}

/// 図形の記録 1 つを読む間の小道具 (entity の中の d・ang・pt・opt・ext)
struct Ent<'a, 'r> { b: B<'a>, rec: &'r mut Vec<C>, opts: u32, old: bool, elev: f64, no_elev: bool }
impl<'a, 'r> Ent<'a, 'r> {
    #[inline(never)] fn put(&mut self, code: i32, v: f64) { self.rec.push(num(code, v)); }
    #[inline(never)] fn d(&mut self, code: i32) -> Res<()> { let v = self.b.f64()?; self.put(code, v); Ok(()) }
    #[inline(never)] fn ang(&mut self, code: i32) -> Res<()> { let v = self.b.f64()?; self.put(code, deg(v)); Ok(()) }
    /// 点 (2 次元で高度を持つ図形は、R10 より前なら標高を z に)
    #[inline(never)] fn pt(&mut self, code: i32, dims: u8) -> Res<()> {
        self.d(code)?; self.d(code + 10)?;
        if dims == 3 { self.d(code + 20)?; }
        else if self.old && self.elev != 0.0 && !self.elev.is_nan() && self.no_elev { let v = self.elev; self.put(code + 20, v); }
        Ok(())
    }
    /// 押し出しの向き (210)。旗のビットが立っているときだけ
    #[inline(never)] fn ext(&mut self, bit: u32) -> Res<()> { if self.opts & bit != 0 { self.pt(210, 3)?; } Ok(()) }
    #[inline(never)] fn text(&mut self, code: i32, tag: u8) -> Res<()> { let (p, l) = self.b.text()?; self.rec.push(tg(code, tag, p as f64, l as f64)); Ok(()) }
}

/// REPEAT〜ENDREP (AutoCAD 2.x) を、間の図形の無名のブロックと、それを格子に並べる INSERT にする (repeats)。ブロックは out に足す
fn repeats(ar: &mut Vec<C>, recs: Vec<Rec>, out: &mut Vec<Vec<Rec>>) -> Vec<Rec> {
    if !recs.iter().any(|&r| name_of(ar, r) == L_REPEAT) { return recs; }
    let add = |ar: &mut Vec<C>, codes: &[C]| -> Rec { let s = ar.len(); ar.extend_from_slice(codes); Rec { s, e: ar.len() } };
    let mut top: Vec<Rec> = Vec::new();
    let mut cur: Option<Vec<Rec>> = None;
    for r in recs {
        let k = name_of(ar, r);
        if k == L_REPEAT { if let Some(c) = cur.take() { top.extend(c); } cur = Some(Vec::new()); continue; }
        if k == L_ENDREP {
            let Some(c) = cur.take() else { continue; };
            let n = (out.len() + 1) as f64;
            let mut blk: Vec<Rec> = Vec::with_capacity(c.len() + 2);
            blk.push(add(ar, &[lit(0, L_BLOCK), num(8, 0.0), tg(2, T_REPNAME, n, 0.0), num(70, 1.0), num(10, 0.0), num(20, 0.0)]));
            blk.extend(c);
            blk.push(add(ar, &[lit(0, L_ENDBLK), num(8, 0.0)]));
            out.push(blk);
            let mut ins: Vec<C> = vec![lit(0, L_INSERT), tg(2, T_REPNAME, n, 0.0), num(10, 0.0), num(20, 0.0)];
            ins.extend_from_slice(&ar[r.s + 1..r.e]);
            top.push(add(ar, &ins));
            continue;
        }
        match cur.as_mut() { Some(c) => c.push(r), None => top.push(r) }
    }
    if let Some(c) = cur { top.extend(c); }   // ENDREP の無い REPEAT: 1 つだけ描く
    top
}

/// R12 以前の DWG を読む。gen は形の世代 (cad-engine/dwg/r12.ts の DWG_OLD_GEN: 1 = AutoCAD 1.x、2 = 2.x、3 = 2.6、4 = R9、6 = R10・R11 試作、9 = R11/R12)、
/// item_max は件数の上限 (limits.ts の DWG_ITEM_COUNT)。0 = 読めた、1 = 読めない (RESULT が知らせ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_r12(data: *const u8, len: usize, generation: u32, item_max: u32) -> u32 { unsafe {
    let d = bytes(data, len);
    let r11 = generation >= 9;
    let mut cx = Ctx {
        d, generation, r11, crc: if r11 { 2 } else { 0 }, pad: if r11 { 2 } else { 0 }, item_max: item_max as u64,
        tables: Default::default(), sections: [(0, 0); 3], skipped: Vec::new(), budget: i64::MAX,
        warns: Warns { list: Vec::new(), extra: 0 }, r1_kind: (0, 0),
        ar: Vec::new(), order: Vec::new(), tmp: Vec::with_capacity(64), seen: Vec::new(), seen_list: Vec::new(),
    };
    let mut codes: Vec<C> = Vec::new();
    let out = &mut *(&raw mut crate::OUT_F64);
    out.clear();
    match cx.read(&mut codes) {
        Err(m) => {
            let m = if m == E_R1_KIND { format!("{} {} は知らない (位置 0x{:x})", m, cx.r1_kind.0, cx.r1_kind.1) } else { m.into() };
            set_result(m.into_bytes());
            1
        }
        Ok(cp) => {
            cx.seen = Vec::new();
            let rows: usize = cx.tables.iter().map(|t| t.len()).sum();
            let total: usize = cx.order.iter().map(|r| r.e - r.s).sum();
            out.reserve_exact(8 + rows * 3 + total * 3);
            out.push(cp as f64);
            for t in &cx.tables { out.push(t.len() as f64); }
            for t in &cx.tables { for r in t { out.extend_from_slice(&[r.flag as f64, r.ns as f64, r.nl as f64]); } }
            out.push(total as f64);
            // 群コード 1 つに 3 つ: 群コード × 16 + tag、x、y
            for r in &cx.order { for c in &cx.ar[r.s..r.e] { out.extend_from_slice(&[(c.code * 16 + c.tag as i32) as f64, c.x, c.y]); } }
            cx.ar = Vec::new();
            let mut s = LITS.join("\n");
            s.push('\0');
            for (i, (a, m)) in cx.warns.list.iter().enumerate() { if i > 0 { s.push('\x1e'); } s.push_str(a); s.push('\x1f'); s.push_str(m); }
            s.push('\0');
            s.push_str(&cx.warns.extra.to_string());
            set_result(s.into_bytes());
            0
        }
    }
}}

