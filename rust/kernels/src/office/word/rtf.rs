//! 【追加 0.9838】RTF (リッチテキスト形式) を読む (src/office-core/rtf.ts の readRtf の読みの所を移した。0.9837 までの TypeScript は
//! tests/unit/ref/rtf-ts.ts)。
//!
//! 制御語と { } の組を順に読み、書体・色・段落と文字の書式・表の行の定義・セクション・図のバイト・図形の性質・脚注・
//! テキストボックス・文書の情報を集めて、JS が物を組むための「指図」の並び (OUT_F64) と、バイト・JSON (RESULT) を返す。
//! JS に残すのは、文字のコードページでのデコード (TextDecoder)・図を画像にする所・図形を描く物にする所 (rtf-shape.ts) と、
//! 本文の項目・段落の数を数えて並べる所だけ。
//! 書体の名前は、読み終えた所で JS の js_rtf_font に渡してデコードしてもらい、番号と「空 (空白だけ) か」を返してもらう
//! (書体の名前が空なら、文字の書体は既定の書体になる。デコードしないと空かどうか分からない)。
//!
//! 指図 (OUT_F64)。文字の断片 (種類, a, b, c) は 0 = ファイルの a〜b のバイトを 1 字ずつ (ASCII)、1 = RESULT の a から b バイトを
//! 符号 c (LABELS の番号) でデコード、3 = 文字 a (UTF-16 の 1 単位)
//!   1 本文の文字 (続けて足すか, 文字の書式, 断片 ×4)   2 文字の書式の定義 (番号, JSON の位置, 長さ)
//!   3 文字の書式の書体を後から入れる (番号, 0 = 欧文・1 = 和文, 書体の番号 (無ければ -1))
//!   4 段落 (段落の書式の JSON の位置, 長さ, セルの中か)   5 セルの終わり (段落の書式)   6 行の終わり (段落の書式, 行の書式の JSON)
//!   7 セクションの終わり (段落の書式, 表の中か, 用紙の JSON, 前に続けるか)   8 改行  9 段区切り  10 改ページ
//!   11 脚注の印 (番号, 文字の書式)   12 図 (行き先, 種類, picw, pich, picwgoal, pichgoal, 拡大 x, y, 切り抜き l, t, r, b (無ければ NaN), バイトの位置, 長さ)
//!   13 図形の定義 (番号, JSON の位置, 長さ)   14 本文の図形 (番号)   15 テキストボックスの文字 (文字の番号。空白だけなら出さない)
//!   16 脚注の文字 (文字の番号)   17 終わり (下の rtf_read を見る)
//! 文字 (脚注・テキストボックス・情報) は OUT_F64 の頭の「後ろ」の部分に、文字の数, (断片の数, 断片 …) … で並べる (rtf_read を見る)

use crate::set_result;
use std::collections::HashMap;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    /// 書体の名前 (バイト) を符号 cp でデコードし、semi なら末尾の ; を外し、前後の空白を外して JS に覚えてもらう。戻り値 = 番号 × 2 + 空か
    fn js_rtf_font(p: *const u8, n: usize, cp: *const u8, cpn: usize, semi: i32) -> i32;
}

const LABELS: [&str; 19] = ["windows-1252", "macintosh", "shift_jis", "euc-kr", "gbk", "big5", "cp437", "cp850", "windows-874", "utf-8",
    "windows-1250", "windows-1251", "windows-1252", "windows-1253", "windows-1254", "windows-1255", "windows-1256", "windows-1257", "windows-1258"];
const W1252: u8 = 0;
const UTF8: u8 = 9;
fn win(n: u32) -> u8 { if n == 1252 { W1252 } else { 10 + (n - 1250) as u8 } }   // Windows の符号表 (1250〜1258) の番号を LABELS の添字にする
fn charset_cp(v: f64) -> Option<u8> {   // \fcharset の値から符号表の番号を返す (未知は None)
    Some(match v as i64 {
        77 => 1, 128 => 2, 129 | 130 => 3, 134 => 4, 136 => 5, 161 => win(1253), 162 => win(1254), 163 => win(1258), 177 => win(1255),
        178 => win(1256), 186 => win(1257), 204 => win(1251), 222 => 8, 238 => win(1250), 255 => 6, _ => return None,
    })
}
fn cpg_label(v: f64) -> Option<u8> {   // \cpg の値 (符号ページ) から符号表の番号を返す (未知は None)
    if v.fract() != 0.0 { return None; }
    Some(match v as i64 {
        437 => 6, 850 => 7, 874 => 8, 932 => 2, 936 => 4, 949 => 3, 950 => 5, 10000 => 1, 10001 => 2, 65001 => UTF8,
        n @ 1250..=1258 => win(n as u32), _ => return None,
    })
}
fn dbcs(cp: u8) -> bool { (2..=5).contains(&cp) }   // 2 バイト文字の符号表か (Shift_JIS・EUC-KR・GBK・Big5)
fn is_lead(cp: u8, b: u8) -> bool { if cp == 2 { (0x81..=0x9F).contains(&b) || (0xE0..=0xFC).contains(&b) } else { (0x81..=0xFE).contains(&b) } }   // 符号表 cp で b が 2 バイト文字の 1 バイト目か

const SKIP: &[&str] = &["stylesheet", "header", "headerl", "headerr", "headerf", "footer", "footerl", "footerr", "footerf", "nonshppict",
    "xe", "tc", "txe", "rxe", "revtbl", "filetbl", "listtable", "listoverridetable", "rsidtbl", "annotation", "atnid", "atnauthor", "atndate",
    "ftnsep", "ftnsepc", "aftnsep", "aftnsepc", "protusertbl", "userprops", "nonesttables", "fldinst", "datafield", "objdata", "objclass",
    "pgdsctbl", "template", "keywords", "comment", "doccomm", "hlinkbase", "pnseclvl", "pn", "pntxta", "pntxtb", "background", "themedata",
    "colorschememapping", "latentstyles", "datastore", "xmlnstbl", "generator", "falt", "panose", "bkmkstart", "bkmkend"];
const INFO: [&str; 8] = ["title", "subject", "author", "operator", "creatim", "revtim", "company", "manager"];
fn symbol(w: &str) -> Option<u16> {   // \emdash や \bullet などの記号の語から文字を返す
    Some(match w {
        "emdash" => 0x2014, "endash" => 0x2013, "bullet" => 0x2022, "lquote" => 0x2018, "rquote" => 0x2019, "ldblquote" => 0x201C,
        "rdblquote" => 0x201D, "emspace" => 0x2003, "enspace" => 0x2002, "qmspace" => 0x2005, "zwj" => 0x200D, "zwnj" => 0x200C,
        "ltrmark" => 0x200E, "rtlmark" => 0x200F, "zwbo" => 0x200B, "zwnbo" => 0xFEFF, _ => return None,
    })
}
fn border_type(w: &str) -> f64 { match w { "brdrnone" | "brdrnil" | "brdrtbl" => 0.0, "brdrdb" | "brdrtriple" | "brdrthtnsg" | "brdrtnthsg" => 3.0, _ => 1.0 } }   // 罫線の語から線の種類の番号を返す (なし 0・二重 3・それ以外 1)
const PICT_TYPES: [&str; 9] = ["", "png", "jpeg", "emf", "wmf", "dib", "ddb", "pict", "os2"];   // 図の種類 (12 の指図の番号)

const RTF_GROUP_DEPTH: usize = 10000;   // src/common/limits.ts と同じ
const RTF_ROW_CELLS: usize = 256;
const DOC_TABLE_CELLS: f64 = 200000.0;
const ODT_DEPTH: usize = 64;

#[derive(Clone, Copy, PartialEq)]
enum Dest { Body, Note, Shptxt, Skip, Pict, Fonttbl, Colortbl, Info(u8), SkipInfo, Upr, Sn, Sv, Shpinst, Inst }   // 今の文字の行き先 (本文・注・図形の文字・画像・書体の表など)

#[derive(Clone, Copy, Default, PartialEq)]
struct Pap { istd: f64, jc: Option<f64>, ind_l: Option<f64>, ind_r: Option<f64>, ind_f: Option<f64>, sp_b: Option<f64>, sp_a: Option<f64>,   // 段落の書式 (無い欄は None = 既定)
    line: Option<f64>, mult: Option<bool>, pbb: Option<bool>, in_table: Option<bool> }

#[derive(Clone)]
struct Chp { b: bool, i: bool, u: f64, strike: bool, sz: f64, color: Option<u32>, hl: Option<u32>, va: f64, vanish: bool, caps: bool, scaps: bool, shadow: bool, outline: bool, fa: Option<i32>, fe: Option<i32>, shared: bool }
fn base_r() -> Chp { Chp { b: false, i: false, u: 0.0, strike: false, sz: 24.0, color: None, hl: None, va: 0.0, vanish: false, caps: false, scaps: false, shadow: false, outline: false, fa: None, fe: None, shared: false } }   // 文字の書式の既定値 (Chp)

#[derive(Clone, Copy)]
struct St { dest: Dest, r: usize, fa: f64, fe: f64, fmode: u8, uc: f64, p: Pap, in_table: bool, shp: Option<usize>, del: bool, upr_back: Option<Dest> }   // { } ごとに積む状態 (行き先・文字と段落の書式・表の中か・図形など)

#[derive(Clone, Copy)]
struct Brc { w: f64, ty: f64, color: Option<u32> }
fn new_brc() -> Brc { Brc { w: 0.0, ty: 1.0, color: None } }   // 罫線の既定値 (太さ 0・実線・色なし)
#[derive(Clone, Default)]
struct CellDef { merged: bool, first: bool, vmerge: bool, vrestart: bool, valign: f64, vertical: bool, brc: [Option<Brc>; 4],   // 表のセル 1 つの指定 (結合・縦の揃え・縦書き・罫線・塗り)
    cb: Option<Option<u32>>, cf: Option<Option<u32>>, pct: Option<f64>, shd: Option<u32> }
#[derive(Clone, Default)]
struct RowDef { left: f64, row_h: f64, right: Vec<f64>, cells: Vec<CellDef>, brd: [Option<Brc>; 6] }   // brd: t l b r h v
#[derive(Clone, Copy, PartialEq)]
enum BrcRef { None, Row(usize), Cell(usize), Loose }   // 今指定している罫線の持ち主 (行・セル・それ以外)

#[derive(Clone, Copy)]
struct Sect { pg_w: f64, pg_h: f64, m_t: f64, m_b: f64, m_l: f64, m_r: f64, cols: f64 }   // 用紙の指定 (大きさ・余白・段の数)

struct Pict { ty: u8, picw: f64, pich: f64, goal_w: f64, goal_h: f64, sx: f64, sy: f64, crop: [f64; 4], bytes: Vec<u8>, hi: i32 }   // 画像 1 つ (種類・大きさ・縮尺・切り取り・中身。hi は 16 進の上の桁の残り)

enum CtlV { N(f64), S(&'static str) }   // 図形の制御語の値 (数か文字)
struct Shape { grp: bool, ctl: Vec<(&'static str, CtlV)>, props: Vec<(Vec<u8>, Vec<u8>)>, children: Vec<usize>, text: Option<usize>, text_sz: f64, img: Option<usize> }   // 図形 1 つ (組か・制御語・性質・子・中の文字・画像)

type Piece = [f64; 4];   // 文字の切れ端 1 つ (4 つの数)

// ---- JSON ----
// 【変更 0.9838】数は jsutil.rs の json_num_push (1 か所)
use crate::base::jsutil::json_num_push as num;
fn color(s: &mut String, c: Option<u32>) {   // 色を "#RRGGBB" で JSON に足す (無ければ null)
    use std::fmt::Write;
    match c { Some(v) => { let _ = write!(s, "\"#{v:06X}\""); } None => s.push_str("null") }
}
fn latin1(s: &mut String, b: &[u8]) {   // バイト列を Latin-1 の JSON 文字列にして足す (" \ 制御文字は逃がす)
    use std::fmt::Write;
    s.push('"');
    for &c in b {
        match c { b'"' => s.push_str("\\\""), b'\\' => s.push_str("\\\\"), 0..=0x1F => { let _ = write!(s, "\\u{c:04x}"); } _ => s.push(c as char) }
    }
    s.push('"');
}
fn opt(s: &mut String, k: &str, v: Option<f64>) { if let Some(v) = v { s.push_str(",\""); s.push_str(k); s.push_str("\":"); num(s, v); } }   // 値があれば ,"k":数 を足す
fn optb(s: &mut String, k: &str, v: Option<bool>) { if let Some(v) = v { s.push_str(",\""); s.push_str(k); s.push_str("\":"); s.push_str(if v { "true" } else { "false" }); } }   // 値があれば ,"k":true/false を足す
fn bool_s(b: bool) -> &'static str { if b { "true" } else { "false" } }   // 真偽を "true"/"false" にする
use crate::base::jsnum::js_round;   // 【変更 0.9838】JS の Math.round は jsnum.rs (1 か所)
fn to_hex(r: f64, g: f64, b: f64) -> u32 {   // R,G,B (0〜255) を 0xRRGGBB の整数にする
    let c = |v: f64| { let x = js_round(v); if x.is_nan() { 0 } else { x.clamp(0.0, 255.0) as u32 } };
    (c(r) << 16) | (c(g) << 8) | c(b)
}
fn trim_ws(c: u8) -> bool { matches!(c, 9..=13 | 32 | 0xA0) }   // 前後を除く空白のバイトか
fn trim_l1(b: &[u8]) -> &[u8] {   // Latin-1 のバイト列の前後の空白を除く
    let (mut a, mut e) = (0, b.len());
    while a < e && trim_ws(b[a]) { a += 1; }
    while e > a && trim_ws(b[e - 1]) { e -= 1; }
    &b[a..e]
}

struct Rd<'a> {   // RTF を読む作業の状態
    u8: &'a [u8],
    ops: Vec<f64>, pool: Vec<u8>, strings: Vec<Vec<Piece>>,
    json_at: HashMap<String, (usize, usize)>,
    ansi: u8, deff: f64,
    fonts: HashMap<i64, (i32, bool, Option<u8>)>,
    colors: Vec<Option<u32>>, color_cur: Option<[f64; 3]>,
    font_no: f64, font_cp: Option<u8>, font_name: Vec<u8>,
    info_text: [Option<usize>; 8], info_date: [Option<[f64; 5]>; 8], pages: Option<f64>,
    doc_sect: Sect, sect: Sect, grid_on: bool, grid_pitch: f64, sect_cont: bool,
    rs: Vec<Chp>, st: St, stack: Vec<St>, own_r: bool, own_r_stack: Vec<bool>,
    last_r: Option<usize>,
    row: RowDef, cell: CellDef, brc: BrcRef, loose: Brc, tap_cells: f64,
    note_no: f64, note_buf: usize, box_buf: usize, box_sz: f64,
    bytes: Vec<u8>, bytes_cp: u8, trail: bool,
    pict: Option<Pict>, pict_owner: isize, note_start: isize, box_start: isize,
    shapes: Vec<Shape>, shape_stack: Vec<(usize, usize)>, shp_inst: Vec<bool>,
    sn: Vec<u8>, sv: Vec<u8>, sv_name: Vec<u8>, sv_start: isize,
    skip: f64, imgs: usize,
    // 欄の命令 (\fldinst): 集めている文字の置き場・始まりの深さ。結果が空の欄は欄の終わりで命令から出す (欄の深さ, 置き場, 書式, その時の文字・図・図形の数)
    inst_buf: usize, inst_start: usize, fields: Vec<(usize, usize, usize, (usize, usize, usize))>, body_puts: usize,
}

impl Rd<'_> {
    fn new_string(&mut self) -> usize { self.strings.push(Vec::new()); self.strings.len() - 1 }   // 文字列の置き場を 1 つ増やして番号を返す
    fn json(&mut self, s: String) -> (f64, f64) {   // JSON の文を溜め場に入れて (位置, 長さ) を返す (同じ文は 1 度だけ入れる)
        if let Some(&(o, l)) = self.json_at.get(&s) { return (o as f64, l as f64); }
        let o = self.pool.len();
        self.pool.extend_from_slice(s.as_bytes());
        self.json_at.insert(s, (o, self.pool.len() - o));
        (o as f64, (self.pool.len() - o) as f64)
    }
    fn font(&self, no: f64) -> Option<(i32, bool, Option<u8>)> { if no.is_finite() { self.fonts.get(&(no as i64)).copied() } else { None } }   // フォント番号 no の (符号表・記号か・字体) を返す
    fn font_set(&mut self, no: f64, semi: bool) {   // フォント no を JS 側に問い合わせて (字体の番号・記号か) を覚える
        let cp = self.font_cp.unwrap_or(self.ansi);
        let l = LABELS[cp as usize];
        let x = unsafe { js_rtf_font(self.font_name.as_ptr(), self.font_name.len(), l.as_ptr(), l.len(), semi as i32) };
        self.fonts.insert(no as i64, (x >> 1, x & 1 != 0, self.font_cp));
    }
    fn r_json(&self, r: &Chp) -> String {   // 文字の書式を JSON の文にする
        let mut s = String::from("{\"b\":");
        s.push_str(bool_s(r.b)); s.push_str(",\"i\":"); s.push_str(bool_s(r.i)); s.push_str(",\"u\":"); num(&mut s, r.u);
        s.push_str(",\"strike\":"); s.push_str(bool_s(r.strike)); s.push_str(",\"sz\":"); num(&mut s, r.sz);
        s.push_str(",\"color\":"); color(&mut s, r.color); s.push_str(",\"hl\":"); color(&mut s, r.hl);
        s.push_str(",\"va\":"); num(&mut s, r.va); s.push_str(",\"vanish\":"); s.push_str(bool_s(r.vanish));
        s.push_str(",\"fA\":"); match r.fa { Some(e) => num(&mut s, e as f64), None => s.push_str("null") }
        s.push_str(",\"fE\":"); match r.fe { Some(e) => num(&mut s, e as f64), None => s.push_str("null") }
        for (k, v) in [("caps", r.caps), ("smallCaps", r.scaps), ("shadow", r.shadow), ("outline", r.outline)] { if v { s.push_str(",\""); s.push_str(k); s.push_str("\":true"); } }
        s.push_str(",\"spec\":false,\"pic\":null,\"istdC\":0}");
        s
    }
    /// 文字の書式を本文の項目が指すようにする (sharedR。JS に定義を渡す)
    fn share_r(&mut self, id: usize) {
        if self.rs[id].shared { return; }
        self.rs[id].shared = true;
        let j = self.r_json(&self.rs[id]);
        let (o, l) = self.json(j);
        self.ops.extend_from_slice(&[2.0, id as f64, o, l]);
    }
    fn edit_r(&mut self) -> &mut Chp {   // いまの文字の書式を書き換えられる形で返す (共有されていれば写して分ける)
        let id = self.st.r;
        if !self.own_r || self.rs[id].shared {
            let mut c = self.rs[id].clone();
            c.shared = false;
            self.rs.push(c);
            self.st.r = self.rs.len() - 1;
            self.own_r = true;
        }
        self.last_r = None;
        let id = self.st.r;
        &mut self.rs[id]
    }
    fn p_json(&mut self) -> (f64, f64) {   // いまの段落の書式を JSON にして (位置, 長さ) を返す
        let p = self.st.p;
        let mut s = String::from("{\"istd\":");
        num(&mut s, p.istd);
        opt(&mut s, "jc", p.jc); opt(&mut s, "indL", p.ind_l); opt(&mut s, "indR", p.ind_r); opt(&mut s, "indF", p.ind_f);
        opt(&mut s, "spB", p.sp_b); opt(&mut s, "spA", p.sp_a); opt(&mut s, "line", p.line); optb(&mut s, "mult", p.mult); optb(&mut s, "pbb", p.pbb);
        optb(&mut s, "inTable", p.in_table);
        s.push('}');
        self.json(s)
    }
    fn sect_json(&mut self) -> (f64, f64) {   // いまの節 (セクション) の書式を JSON にして (位置, 長さ) を返す
        let t = self.sect;
        let mut s = String::from("{\"pgW\":");
        num(&mut s, t.pg_w); s.push_str(",\"pgH\":"); num(&mut s, t.pg_h); s.push_str(",\"mT\":"); num(&mut s, t.m_t); s.push_str(",\"mB\":"); num(&mut s, t.m_b);
        s.push_str(",\"mL\":"); num(&mut s, t.m_l); s.push_str(",\"mR\":"); num(&mut s, t.m_r); s.push_str(",\"cols\":"); num(&mut s, t.cols);
        s.push_str(",\"pitch\":");
        if self.grid_on && self.grid_pitch > 0.0 { num(&mut s, self.grid_pitch / 20.0); } else { s.push_str("null"); }
        s.push('}');
        self.json(s)
    }
    fn brc_json(s: &mut String, b: Option<Brc>) {   // 罫線の書式を JSON の文にして足す
        match b {
            Some(b) => { s.push_str("{\"w\":"); num(s, b.w); s.push_str(",\"type\":"); num(s, b.ty); s.push_str(",\"ico\":0,\"color\":"); color(s, b.color); s.push('}'); }
            None => s.push_str("{\"w\":0,\"type\":0,\"ico\":0}"),
        }
    }
    fn tap_json(&mut self) -> (f64, f64) {   // 作りかけの表の行を JSON にする。セルごとの印 (結合・縦結合・縦書き・揃え・色・割合) と右端の位置を出し、(置き場の位置, 長さ) を返す
        let rd = &self.row;
        let mut s = String::from("{\"left\":");
        num(&mut s, rd.left);
        s.push_str(",\"cells\":[");
        let mut x = rd.left;
        let n = rd.cells.len();
        for (i, c) in rd.cells.iter().enumerate() {
            let r = rd.right[i];
            let last = i == n - 1;
            if i > 0 { s.push(','); }
            s.push_str("{\"merged\":"); s.push_str(bool_s(c.merged)); s.push_str(",\"first\":"); s.push_str(bool_s(c.first));
            s.push_str(",\"vmerge\":"); s.push_str(bool_s(c.vmerge)); s.push_str(",\"vrestart\":"); s.push_str(bool_s(c.vrestart));
            s.push_str(",\"valign\":"); num(&mut s, c.valign); s.push_str(",\"vertical\":"); s.push_str(bool_s(c.vertical));
            if let Some(v) = c.cb { s.push_str(",\"cb\":"); color(&mut s, v); }
            if let Some(v) = c.cf { s.push_str(",\"cf\":"); color(&mut s, v); }
            if let Some(v) = c.pct { s.push_str(",\"pct\":"); num(&mut s, v); }
            if let Some(v) = c.shd { s.push_str(",\"shd\":"); color(&mut s, Some(v)); }
            s.push_str(",\"w\":"); num(&mut s, r - x);
            s.push_str(",\"brc\":{");
            for (k, (name, ci)) in [("t", 0usize), ("l", 1), ("b", 2), ("r", 3)].iter().enumerate() {
                // 罫線: セルのもの → 行のもの (左は 1 つ目のセルなら l、ほかは v。右は最後のセルなら r、ほかは v) → 上下は h → 無し
                let rk = match *ci { 0 => 0, 2 => 2, 1 => if i > 0 { 5 } else { 1 }, _ => if last { 3 } else { 5 } };
                let b = c.brc[*ci].or(rd.brd[rk]).or(if *ci == 0 || *ci == 2 { rd.brd[4] } else { None });
                if k > 0 { s.push(','); }
                s.push('"'); s.push_str(name); s.push_str("\":");
                Self::brc_json(&mut s, b);
            }
            s.push_str("}}");
            x = r;
        }
        s.push_str("],\"rowH\":");
        num(&mut s, rd.row_h);
        s.push('}');
        self.json(s)
    }

    // ---- 文字を出す ----
    fn font_cp_of(&self) -> u8 {   // 今の書体の文字コード (決まっていなければ文書のもの)
        if matches!(self.st.dest, Dest::Info(_)) { return self.ansi; }
        match self.font(if self.st.fmode == 2 { self.st.fe } else { self.st.fa }) { Some((_, _, Some(cp))) => cp, _ => self.ansi }
    }
    fn flush(&mut self) {   // 溜めたバイトを 1 つの文字列の手順として出す (UTF-8 の BOM だけなら出さない)
        if self.bytes.is_empty() { return; }
        let b = std::mem::take(&mut self.bytes);
        self.trail = false;
        // UTF-8 の BOM だけなら TextDecoder は空の文字にする (出さない)
        if self.bytes_cp == UTF8 && b == [0xEF, 0xBB, 0xBF] { return; }
        let o = self.pool.len();
        self.pool.extend_from_slice(&b);
        self.put([1.0, o as f64, b.len() as f64, self.bytes_cp as f64]);
    }
    fn push_byte(&mut self, b: u8) {   // 1 バイト足す (符号表が変わったら先に出す)
        let cp = self.font_cp_of();
        if !self.bytes.is_empty() && cp != self.bytes_cp && !self.trail { self.flush(); }
        if self.bytes.is_empty() { self.bytes_cp = cp; }
        self.bytes.push(b);
        self.trail = if self.trail { false } else { dbcs(self.bytes_cp) && is_lead(self.bytes_cp, b) };
    }
    /// 今の行き先に文字 (空でない断片) を足す
    fn put(&mut self, pc: Piece) {
        if self.st.del { return; }
        match self.st.dest {
            Dest::Body => {
                let id = self.st.r;
                if self.rs[id].vanish { return; }
                self.body_puts += 1;
                if self.last_r == Some(id) {
                    self.ops.extend_from_slice(&[1.0, 1.0, id as f64]);
                } else {
                    // 書体の名前はここで入れる (表を読み終えてから \f を書く RTF もあるので)
                    let mut patch = Vec::new();
                    if self.rs[id].fa.is_none() {
                        let v = match self.font(self.st.fa) { Some((e, false, _)) => Some(e), _ => self.font(self.deff).map(|f| f.0) };
                        self.rs[id].fa = v;
                        if v.is_some() { patch.push((0.0, v)); }
                    }
                    if self.rs[id].fe.is_none() {
                        let v = match self.font(self.st.fe) { Some((e, false, _)) => Some(e), _ => self.rs[id].fa };
                        self.rs[id].fe = v;
                        if v.is_some() { patch.push((1.0, v)); }
                    }
                    if self.rs[id].shared {
                        for (k, v) in patch { self.ops.extend_from_slice(&[3.0, id as f64, k, v.map_or(-1.0, |e| e as f64)]); }
                    } else { self.share_r(id); }
                    self.ops.extend_from_slice(&[1.0, 0.0, id as f64]);
                    self.last_r = Some(id);
                }
                self.ops.extend_from_slice(&pc);
            }
            Dest::Note => { let s = self.note_buf; self.strings[s].push(pc); }
            Dest::Inst => { let s = self.inst_buf; self.strings[s].push(pc); }
            Dest::Shptxt => {
                if self.box_sz == 0.0 { self.box_sz = self.rs[self.st.r].sz; }
                let s = self.box_buf;
                self.strings[s].push(pc);
            }
            Dest::Info(k) => {
                let s = match self.info_text[k as usize] { Some(s) => s, None => { let s = self.new_string(); self.info_text[k as usize] = Some(s); s } };
                self.strings[s].push(pc);
            }
            _ => {}
        }
    }
    fn put_char(&mut self, c: u16) { self.put([3.0, c as f64, 0.0, 0.0]); }   // 1 文字の手順を足す
    fn text(&mut self, c: u8) {   // 文字の 1 バイトを、今の行き先 (書体の表・色の表・本文など) に入れる
        // 書体の表・色の表は ; で 1 つが終わる
        match self.st.dest {
            Dest::Fonttbl => {
                if c == b';' {
                    if self.font_no >= 0.0 { let no = self.font_no; self.font_set(no, false); }
                    self.font_no = -1.0; self.font_cp = None; self.font_name.clear();
                } else if self.font_no >= 0.0 { self.font_name.push(c); }
                return;
            }
            Dest::Colortbl => {
                if c == b';' { let v = self.color_cur.map(|c| to_hex(c[0], c[1], c[2])); self.colors.push(v); self.color_cur = None; }
                return;
            }
            Dest::Sn => { self.sn.push(c); return; }
            Dest::Sv => { self.sv.push(c); return; }
            Dest::Skip | Dest::Pict | Dest::Shpinst => return,
            _ => {}
        }
        if c >= 0x80 || self.trail { self.push_byte(c); return; }
        self.flush();
        self.put_char(c as u16);
    }

    // ---- 段落・セル・行・セクションの終わり ----
    fn end_para(&mut self, cell: bool) {   // 段落 (cell ならセル) の終わりの手順を足す
        self.flush();
        match self.st.dest {
            Dest::Note => { let s = self.note_buf; self.strings[s].push([3.0, 10.0, 0.0, 0.0]); return; }
            Dest::Shptxt => { let s = self.box_buf; self.strings[s].push([3.0, 10.0, 0.0, 0.0]); return; }
            Dest::Body => {}
            _ => return,
        }
        let (o, l) = self.p_json();
        self.ops.extend_from_slice(&[4.0, o, l, if cell || self.st.in_table { 1.0 } else { 0.0 }]);
        self.last_r = None;
    }
    fn end_cell(&mut self) {   // セルの終わり (本文のとき段落を出して手順 5 を足す)
        if self.st.dest != Dest::Body { return; }
        self.flush();
        let (o, l) = self.p_json();
        self.ops.extend_from_slice(&[5.0, o, l]);
        self.last_r = None;
    }
    fn end_row(&mut self) -> Result<(), i32> {   // 行の終わり (手順 6 を足す。セルの数が上限を超えたら -3)
        if self.st.dest != Dest::Body { return Ok(()); }
        self.flush();
        self.tap_cells += self.row.cells.len() as f64;
        if self.tap_cells > DOC_TABLE_CELLS { return Err(-3); }
        let (o, l) = self.p_json();
        let (to, tl) = self.tap_json();
        self.ops.extend_from_slice(&[6.0, o, l, to, tl]);
        self.last_r = None;
        Ok(())
    }
    fn end_sect(&mut self) {   // 節の終わり (手順 7 を足す)
        self.flush();
        let (o, l) = self.p_json();
        let (so, sl) = self.sect_json();
        let in_t = if self.st.in_table { 1.0 } else { 0.0 };
        let cont = if self.sect_cont { 1.0 } else { 0.0 };
        self.ops.extend_from_slice(&[7.0, o, l, in_t, so, sl, cont]);
        self.last_r = None;
    }
    fn item(&mut self, op: f64) { self.ops.push(op); self.last_r = None; }   // 手順の符号だけを足す

    // ---- 図 ----
    fn end_pict(&mut self, p: Pict) {   // 図の終わり。本文か図形に図を足す
        // 本文の図と、図形の図 (脚注・テキストボックスの図は出さない)。図形の中の図 (図の枠の pib) は図形に持たせる
        let in_shape = !self.shape_stack.is_empty() && matches!(self.st.dest, Dest::Shpinst | Dest::Sv);
        if self.st.dest != Dest::Body && !in_shape { return; }
        let id = self.imgs;
        self.imgs += 1;
        let target = if in_shape {
            let c = self.shape_stack.last().unwrap().0;
            let s75 = self.shapes[c].props.iter().any(|(k, v)| k == b"shapeType" && v == b"75");
            if self.shapes[c].img.is_none() && (s75 || self.sv_name.starts_with(b"pib")) { self.shapes[c].img = Some(id); 1.0 } else { 2.0 }
        } else { self.flush(); self.last_r = None; 0.0 };
        let o = self.pool.len();
        self.pool.extend_from_slice(&p.bytes);
        self.ops.extend_from_slice(&[12.0, target, p.ty as f64, p.picw, p.pich, p.goal_w, p.goal_h, p.sx, p.sy, p.crop[0], p.crop[1], p.crop[2], p.crop[3], o as f64, p.bytes.len() as f64]);
    }
    fn shape_json(&mut self, id: usize) -> (f64, f64) {   // 図形 id の記録 (グループの印・制御語の値・図形の性質) を JSON にし、(置き場の位置, 長さ) を返す
        use std::fmt::Write;
        let c = &self.shapes[id];
        let mut s = String::from("{\"grp\":");
        s.push_str(bool_s(c.grp));
        s.push_str(",\"ctl\":{");
        for (k, (name, v)) in c.ctl.iter().enumerate() {
            if k > 0 { s.push(','); }
            let _ = write!(s, "\"{name}\":");
            match v { CtlV::N(x) => num(&mut s, *x), CtlV::S(t) => { let _ = write!(s, "\"{t}\""); } }
        }
        s.push_str("},\"props\":{");
        for (k, (name, v)) in c.props.iter().enumerate() {
            if k > 0 { s.push(','); }
            latin1(&mut s, name); s.push(':'); latin1(&mut s, v);
        }
        s.push_str("},\"children\":[");
        for (k, ch) in c.children.iter().enumerate() { if k > 0 { s.push(','); } let _ = write!(s, "{ch}"); }
        s.push_str("],\"text\":");
        match c.text { Some(t) => { let _ = write!(s, "{t}"); } None => s.push_str("-1") }
        s.push_str(",\"textSz\":"); num(&mut s, c.text_sz);
        s.push_str(",\"img\":");
        match c.img { Some(t) => { let _ = write!(s, "{t}"); } None => s.push_str("-1") }
        s.push('}');
        let pos = self.pool.len();
        self.pool.extend_from_slice(s.as_bytes());
        (pos as f64, s.len() as f64)
    }

    // ---- 制御語 ----
    fn control(&mut self, word: &str, has: bool, v: f64) -> Result<(), i32> {   // 制御語 1 つを処理する (has = 数が付いているか、v = その数)
        let on = !has || v != 0.0;
        if self.st.dest == Dest::Shpinst && !self.shape_stack.is_empty() {   // 図形の位置
            let c = self.shape_stack.last().unwrap().0;
            let key = match word { "shpleft" => Some("left"), "shptop" => Some("top"), "shpright" => Some("right"), "shpbottom" => Some("bottom"),
                "shpz" => Some("z"), "shpwr" => Some("wr"), "shpfblwtxt" => Some("below"), _ => None };
            let ctl = &mut self.shapes[c].ctl;
            let mut set = |k: &'static str, x: CtlV| { if let Some(e) = ctl.iter_mut().find(|e| e.0 == k) { e.1 = x; } else { ctl.push((k, x)); } };
            if let Some(k) = key { set(k, CtlV::N(v)); }
            else if let Some(x) = word.strip_prefix("shpbx").and_then(|x| ["page", "margin", "column", "ignore"].into_iter().find(|y| *y == x)) { set("bx", CtlV::S(x)); }
            else if let Some(x) = word.strip_prefix("shpby").and_then(|x| ["page", "margin", "para", "ignore"].into_iter().find(|y| *y == x)) { set("by", CtlV::S(x)); }
            return Ok(());
        }
        match self.st.dest { Dest::Skip | Dest::Shpinst | Dest::Sn | Dest::Sv | Dest::Upr => return Ok(()), _ => {} }
        // 欄の命令の中は、文字に関わる制御語だけを読む (段落・表・区切りは動かさない)
        if self.st.dest == Dest::Inst && !matches!(word, "u" | "uc" | "f" | "af" | "loch" | "hich" | "dbch" | "rtlch" | "ltrch" | "plain") { return Ok(()); }
        if self.st.dest == Dest::Pict
            && let Some(p) = self.pict.as_mut() {
                match word {
                    "pngblip" => p.ty = 1, "jpegblip" => p.ty = 2, "emfblip" => p.ty = 3, "wmetafile" => p.ty = 4, "dibitmap" => p.ty = 5,
                    "wbitmap" => p.ty = 6, "macpict" => p.ty = 7, "pmmetafile" => p.ty = 8,
                    "picw" => p.picw = v, "pich" => p.pich = v, "picwgoal" => p.goal_w = v, "pichgoal" => p.goal_h = v,
                    "picscalex" => p.sx = if v != 0.0 { v } else { 100.0 }, "picscaley" => p.sy = if v != 0.0 { v } else { 100.0 },
                    "piccropl" => p.crop[0] = v, "piccropt" => p.crop[1] = v, "piccropr" => p.crop[2] = v, "piccropb" => p.crop[3] = v,
                    _ => {}
                }
                return Ok(());
            }
        if self.st.dest == Dest::Fonttbl {
            match word {
                "f" => { self.font_no = v; self.font_cp = None; self.font_name.clear(); }
                "fcharset" => self.font_cp = if v == 1.0 { None } else if v == 0.0 || v == 2.0 { Some(W1252) } else { charset_cp(v) },
                "cpg" => if let Some(c) = cpg_label(v) { self.font_cp = Some(c); },
                _ => {}
            }
            return Ok(());
        }
        if self.st.dest == Dest::Colortbl {
            let k = match word { "red" => 0, "green" => 1, "blue" => 2, _ => return Ok(()) };
            self.color_cur.get_or_insert([0.0; 3])[k] = v;
            return Ok(());
        }
        if let Dest::SkipInfo | Dest::Info(_) = self.st.dest {
            match word {
                "nofpages" => self.pages = Some(v),
                // 題名・作成者などの \u
                "u" => { self.put_char(ucode(v)); self.skip = self.st.uc; }
                "uc" => self.st.uc = v.max(0.0),
                "yr" | "mo" | "dy" | "hr" | "min" => if let Dest::Info(k) = self.st.dest {
                    let d = self.info_date[k as usize].get_or_insert([0.0, 1.0, 1.0, 0.0, 0.0]);
                    d[["yr", "mo", "dy", "hr", "min"].iter().position(|x| *x == word).unwrap()] = v;
                },
                _ => {}
            }
            return Ok(());
        }
        let body = self.st.dest == Dest::Body;
        let col = |c: &Vec<Option<u32>>, v: f64| -> Option<u32> { if v >= 0.0 && (v as usize) < c.len() && v.fract() == 0.0 { c[v as usize] } else { None } };
        match word {
            // 文書
            "ansicpg" => if let Some(c) = cpg_label(v) { self.ansi = c; },
            "mac" => self.ansi = 1,
            "pc" => self.ansi = 6,    // IBM PC の符号ページ 437
            "pca" => self.ansi = 7,   // IBM PC の符号ページ 850
            "deff" => { self.deff = v; self.st.fa = v; self.st.fe = v; }
            "paperw" => { self.doc_sect.pg_w = v; self.sect.pg_w = v; }
            "paperh" => { self.doc_sect.pg_h = v; self.sect.pg_h = v; }
            "margl" => { self.doc_sect.m_l = v; self.sect.m_l = v; }
            "margr" => { self.doc_sect.m_r = v; self.sect.m_r = v; }
            "margt" => { self.doc_sect.m_t = v; self.sect.m_t = v; }
            "margb" => { self.doc_sect.m_b = v; self.sect.m_b = v; }
            // セクション
            "sectd" => { self.sect = self.doc_sect; self.grid_on = false; self.grid_pitch = 0.0; self.sect_cont = false; }
            "sbknone" => self.sect_cont = true,
            "sbkpage" | "sbkcol" | "sbkeven" | "sbkodd" => self.sect_cont = false,
            "pgwsxn" => self.sect.pg_w = v, "pghsxn" => self.sect.pg_h = v, "marglsxn" => self.sect.m_l = v, "margrsxn" => self.sect.m_r = v,
            "margtsxn" => self.sect.m_t = v, "margbsxn" => self.sect.m_b = v,
            "cols" => self.sect.cols = v.max(1.0),
            "sectlinegrid" => self.grid_pitch = v,
            "sectspecifyl" | "sectspecifycl" => self.grid_on = true,
            "sect" => if body { self.end_sect(); },
            // 段落
            "pard" => { self.st.p = Pap::default(); self.st.in_table = false; }
            "par" => self.end_para(false),
            "intbl" => { self.st.in_table = true; self.st.p.in_table = Some(true); }
            "cell" => self.end_cell(),
            "nestcell" | "nestrow" => self.end_para(true),
            "row" => self.end_row()?,
            "ql" => self.st.p.jc = Some(0.0), "qc" => self.st.p.jc = Some(1.0), "qr" => self.st.p.jc = Some(2.0), "qj" => self.st.p.jc = Some(3.0), "qd" => self.st.p.jc = Some(4.0),
            "li" | "lin" => self.st.p.ind_l = Some(v),
            "ri" | "rin" => self.st.p.ind_r = Some(v),
            "fi" => self.st.p.ind_f = Some(v),
            "sb" => self.st.p.sp_b = Some(v),
            "sa" => self.st.p.sp_a = Some(v),
            "sl" => self.st.p.line = Some(v),
            "slmult" => self.st.p.mult = Some(v == 1.0),
            "pagebb" => self.st.p.pbb = Some(on),
            "s" => self.st.p.istd = v,
            // 表の行の定義
            "trowd" => if body { self.row = RowDef::default(); self.cell = CellDef::default(); self.brc = BrcRef::None; },
            "trleft" => if body { self.row.left = v; },
            "trrh" => if body { self.row.row_h = v; },
            "trbrdrt" | "trbrdrl" | "trbrdrb" | "trbrdrr" | "trbrdrh" | "trbrdrv" => {
                let k = ["t", "l", "b", "r", "h", "v"].iter().position(|x| *x == &word[6..]).unwrap();
                self.row.brd[k] = Some(new_brc());
                self.brc = BrcRef::Row(k);
            }
            "clbrdrt" | "clbrdrl" | "clbrdrb" | "clbrdrr" => {
                let k = ["t", "l", "b", "r"].iter().position(|x| *x == &word[6..]).unwrap();
                self.cell.brc[k] = Some(new_brc());
                self.brc = BrcRef::Cell(k);
            }
            "brdrt" | "brdrl" | "brdrb" | "brdrr" | "brdrbtw" | "brdrbar" | "box" => { self.loose = new_brc(); self.brc = BrcRef::Loose; }   // 段落の罫線は描かない
            "brdrw" => if let Some(b) = self.brc_mut() { b.w = v * 0.4; },   // twip → 1/8 pt
            "brdrcf" => { let c = col(&self.colors, v); if let Some(b) = self.brc_mut() { b.color = c; } }
            "clcbpat" => self.cell.cb = Some(col(&self.colors, v)),
            "clcfpat" => self.cell.cf = Some(col(&self.colors, v)),
            "clshdng" => self.cell.pct = Some(v),
            "clvertalt" => self.cell.valign = 0.0, "clvertalc" => self.cell.valign = 1.0, "clvertalb" => self.cell.valign = 2.0,
            "cltxtbrl" | "cltxtbrlv" | "cltxtdtbrl" => self.cell.vertical = true,
            "clmgf" => self.cell.first = true,
            "clmrg" => self.cell.merged = true,
            "clvmgf" => { self.cell.vmerge = true; self.cell.vrestart = true; }
            "clvmrg" => self.cell.vmerge = true,
            // 1 行のセルの定義は RTF_ROW_CELLS 個まで
            "cellx" => if body {
                if self.row.cells.len() >= RTF_ROW_CELLS { self.cell = CellDef::default(); self.brc = BrcRef::None; return Ok(()); }
                let mut c = std::mem::take(&mut self.cell);
                cell_shade(&mut c);
                self.row.right.push(v);
                self.row.cells.push(c);
                self.brc = BrcRef::None;
            },
            // 文字
            "plain" => {
                let r = self.edit_r();
                *r = Chp { shared: r.shared, ..base_r() };
                self.st.fa = self.deff; self.st.fe = self.deff; self.st.fmode = 0;
            }
            "b" => self.edit_r().b = on,
            "i" => self.edit_r().i = on,
            "strike" | "striked" => self.edit_r().strike = on,
            "v" => self.edit_r().vanish = on,
            // 大文字・小型英大文字・影付き・中抜き (RTF 1.9.1 の文字の書式)
            "caps" => self.edit_r().caps = on,
            "scaps" => self.edit_r().scaps = on,
            "shad" => self.edit_r().shadow = on,
            "outl" => self.edit_r().outline = on,
            "deleted" => { self.flush(); self.st.del = on; }
            "ul" | "uld" | "uldash" | "uldashd" | "uldashdd" | "ulw" | "ulth" | "ulwave" | "ulhwave" | "ulthd" | "ulthdash" | "ulldash" | "ululdbwave" =>
                self.edit_r().u = if on { 1.0 } else { 0.0 },
            "uldb" => self.edit_r().u = if on { 3.0 } else { 0.0 },
            "ulnone" => self.edit_r().u = 0.0,
            "fs" => self.edit_r().sz = if v > 0.0 { v } else { 24.0 },
            "cf" => { let c = col(&self.colors, v); self.edit_r().color = c; }
            "highlight" | "chcbpat" => { let c = if v != 0.0 { col(&self.colors, v) } else { None }; self.edit_r().hl = c; }
            "super" => self.edit_r().va = 1.0,
            "sub" => self.edit_r().va = 2.0,
            "nosupersub" => self.edit_r().va = 0.0,
            "up" => self.edit_r().va = if v > 0.0 { 1.0 } else { 0.0 },
            "dn" => self.edit_r().va = if v > 0.0 { 2.0 } else { 0.0 },
            "loch" | "hich" => self.st.fmode = 1,
            "dbch" => self.st.fmode = 2,
            "rtlch" | "ltrch" => self.st.fmode = 0,
            "f" | "af" => {
                if word == "af" && self.st.fmode == 0 { return Ok(()); }   // \rtlch の後ろの \af は右から左の文字の書体
                self.flush();
                let name = self.font(v).map(|f| f.0);
                let fm = self.st.fmode;
                let r = self.edit_r();
                if fm == 2 { r.fe = name; } else if fm == 1 { r.fa = name; } else { r.fa = name; r.fe = name; }
                if fm == 2 { self.st.fe = v; } else if fm == 1 { self.st.fa = v; } else { self.st.fa = v; self.st.fe = v; }
            }
            // 文字の代わりのもの
            "tab" => { self.flush(); self.put_char(9); }
            "line" => { self.flush(); if self.st.dest == Dest::Body { self.item(8.0); } else { self.put_char(10); } }
            "column" => { self.flush(); if self.st.dest == Dest::Body { self.item(if self.st.in_table { 8.0 } else { 9.0 }); } else { self.put_char(10); } }
            "page" => { self.flush(); if self.st.dest == Dest::Body && !self.st.in_table { self.item(10.0); } }
            "chftn" => {
                self.flush();
                if self.st.dest == Dest::Body {
                    self.note_no += 1.0;
                    let id = self.st.r;
                    self.share_r(id);
                    self.ops.extend_from_slice(&[11.0, self.note_no, id as f64]);
                    self.last_r = None;
                }
            }
            "uc" => self.st.uc = v.max(0.0),
            "u" => { self.flush(); self.put_char(ucode(v)); self.skip = self.st.uc; }
            _ => {
                if let Some(c) = symbol(word) { self.flush(); self.put_char(c); return Ok(()); }
                // 罫線の種類 (\brdrs・\brdrdb など)
                if word.starts_with("brdr") && word != "brdrsp" { let t = border_type(word); if let Some(b) = self.brc_mut() { b.ty = t; } }
            }
        }
        Ok(())
    }
    fn brc_mut(&mut self) -> Option<&mut Brc> {   // いま設定中の罫線を書き換えられる形で返す (無ければ None)
        match self.brc {
            BrcRef::None => None,
            BrcRef::Row(k) => self.row.brd[k].as_mut(),
            BrcRef::Cell(k) => self.cell.brc[k].as_mut(),
            BrcRef::Loose => Some(&mut self.loose),
        }
    }
    /// 組の頭の制御語 (行き先)。false なら普通の制御語として読む
    fn destination(&mut self, word: &str, starred: bool) -> bool {
        // 欄の命令の中: 入れ子の欄は結果の文字だけを命令の続きにする (前に空白を置く)。図形・脚注などは読まない
        if self.st.dest == Dest::Inst {
            if word == "field" { self.put_char(32); return false; }
            if starred || SKIP.contains(&word) || matches!(word, "pict" | "footnote" | "shp" | "shpgrp" | "shptxt") { self.st.dest = Dest::Skip; return true; }
            return false;
        }
        if word == "fonttbl" { self.st.dest = Dest::Fonttbl; return true; }
        if word == "colortbl" { self.st.dest = Dest::Colortbl; return true; }
        if word == "info" { self.st.dest = Dest::SkipInfo; return true; }
        if self.st.dest == Dest::SkipInfo {
            if let Some(k) = INFO.iter().position(|x| *x == word) { self.st.dest = Dest::Info(k as u8); return true; }
            if word == "nofpages" { return false; }
            // \upr は同じ項目の ANSI 版と Unicode 版 (\*\ud) の組。Unicode 版だけを読む
            self.st.dest = if word == "upr" { Dest::Upr } else { Dest::Skip };
            return true;
        }
        if self.st.dest == Dest::Upr { self.st.dest = if word == "ud" { self.st.upr_back.unwrap_or(Dest::SkipInfo) } else { Dest::Skip }; return true; }
        // 本文・脚注・図形の文字の \upr (ANSI 版と Unicode 版の組) も Unicode 版だけを読む
        if word == "upr" && matches!(self.st.dest, Dest::Body | Dest::Note | Dest::Shptxt) { self.flush(); self.st.upr_back = Some(self.st.dest); self.st.dest = Dest::Upr; return true; }
        if word == "pict" {
            self.pict = Some(Pict { ty: 0, picw: 0.0, pich: 0.0, goal_w: 0.0, goal_h: 0.0, sx: 100.0, sy: 100.0, crop: [f64::NAN; 4], bytes: Vec::new(), hi: -1 });
            self.pict_owner = self.stack.len() as isize;
            self.st.dest = Dest::Pict;
            return true;
        }
        if word == "footnote" { self.flush(); self.note_buf = self.new_string(); self.st.dest = Dest::Note; self.note_start = self.stack.len() as isize; return true; }
        if word == "shp" || word == "shpgrp" {   // 図形を読む
            self.flush();
            // 図形のグループの入れ子は ODT_DEPTH 段まで
            if self.shape_stack.len() >= ODT_DEPTH { self.st.dest = Dest::Skip; return true; }
            self.shp_inst.push(false);
            self.st.shp = Some(self.shp_inst.len() - 1);
            self.shapes.push(Shape { grp: word == "shpgrp", ctl: Vec::new(), props: Vec::new(), children: Vec::new(), text: None, text_sz: 0.0, img: None });
            self.shape_stack.push((self.shapes.len() - 1, self.stack.len()));
            return false;
        }
        if self.st.dest == Dest::Shpinst && !self.shape_stack.is_empty() {
            if word == "sp" { return true; }
            if word == "sn" { self.st.dest = Dest::Sn; self.sn.clear(); return true; }
            if word == "sv" { self.st.dest = Dest::Sv; self.sv.clear(); self.sv_name = trim_l1(&self.sn).to_vec(); self.sv_start = self.stack.len() as isize; return true; }
        }
        if word == "shpinst" { if let Some(s) = self.st.shp { self.shp_inst[s] = true; } self.st.dest = Dest::Shpinst; return true; }
        if word == "shptxt" { self.st.dest = Dest::Shptxt; self.box_buf = self.new_string(); self.box_sz = 0.0; self.box_start = self.stack.len() as isize; return true; }
        if word == "shprslt" { if self.st.shp.is_some_and(|s| self.shp_inst[s]) { self.st.dest = Dest::Skip; } return true; }
        // 本文の欄の命令は集める (結果が空の欄の文字を作るため)。ほかの所の命令は読み飛ばす
        if word == "fldinst" && self.st.dest == Dest::Body {
            self.flush(); self.inst_buf = self.new_string(); self.inst_start = self.stack.len(); self.st.dest = Dest::Inst; return true;
        }
        if word == "shppict" { return true; }   // \* だが、図はここにある (\nonshppict が古い読み手への代わり)
        if SKIP.contains(&word) || starred { self.st.dest = Dest::Skip; return true; }
        false
    }
    fn pop(&mut self) { if let Some(s) = self.stack.pop() { self.st = s; self.own_r = self.own_r_stack.pop().unwrap_or(true); } }   // グループの終わりで書式をひとつ前に戻す

    fn run(&mut self) -> Result<(), i32> {   // RTF の字句を先頭から最後まで読む本体。制御語・文字・グループの { } を見て、文字・表・図形・書体表・色表などを集める
        let u8 = self.u8;
        let n = u8.len();
        let (mut i, mut group_head, mut starred) = (0usize, false, false);
        let alpha = |x: u8| x.is_ascii_alphabetic();
        while i < n {
            let c = u8[i];
            if c == b'{' {
                if self.stack.len() >= RTF_GROUP_DEPTH { return Err(-2); }
                self.flush();
                self.skip = 0.0;
                self.stack.push(self.st);
                self.own_r_stack.push(self.own_r);
                self.own_r = false;
                self.last_r = None;
                group_head = true; starred = false;
                i += 1;
                continue;
            }
            if c == b'}' {
                self.flush();
                self.skip = 0.0;
                let was = self.st;
                if was.dest == Dest::Pict && self.pict.is_some() && self.stack.len() as isize == self.pict_owner {
                    let p = self.pict.take().unwrap();
                    self.pict_owner = -1;
                    self.pop();
                    self.end_pict(p);
                    i += 1;
                    continue;
                }
                let depth = self.stack.len() as isize;
                if was.dest == Dest::Note && depth == self.note_start { self.ops.extend_from_slice(&[16.0, self.note_buf as f64]); self.note_buf = self.new_string(); self.note_start = -1; }
                if was.dest == Dest::Shptxt && depth == self.box_start {
                    // 図形の中の文字は図形に持たせる (描けない所の図形の文字だけ、末尾にまとめる)
                    if let Some(&(c, _)) = self.shape_stack.last() { self.shapes[c].text = Some(self.box_buf); self.shapes[c].text_sz = self.box_sz; }
                    else { self.ops.extend_from_slice(&[15.0, self.box_buf as f64]); }
                    self.box_buf = self.new_string();
                    self.box_start = -1;
                }
                if was.dest == Dest::Sv && depth == self.sv_start
                    && let Some(&(c, _)) = self.shape_stack.last() {
                        let (k, v) = (self.sv_name.clone(), trim_l1(&self.sv).to_vec());
                        let props = &mut self.shapes[c].props;
                        if let Some(e) = props.iter_mut().find(|e| e.0 == k) { e.1 = v; } else { props.push((k, v)); }
                        self.sv_start = -1;
                    }
                let made = (self.body_puts, self.imgs, self.shapes.len());
                if was.dest == Dest::Inst && self.stack.len() == self.inst_start {
                    self.fields.push((self.stack.len().saturating_sub(1), self.inst_buf, was.r, made));
                } else if let Some(&(d, buf, r, n)) = self.fields.last()
                    && self.stack.len() <= d {
                        self.fields.pop();
                        if made == n && self.st.dest == Dest::Body {   // 結果の文字も図も無かった
                            let keep = self.st.r;
                            self.st.r = r; self.last_r = None;
                            self.put([9.0, buf as f64, 0.0, 0.0]);
                            self.st.r = keep; self.last_r = None;
                        }
                    }
                let shape_end = match self.shape_stack.last() { Some(&(c, d)) if d == self.stack.len() => { self.shape_stack.pop(); Some(c) } _ => None };
                if was.dest == Dest::Fonttbl && self.font_no >= 0.0 && !self.font_name.is_empty() { let no = self.font_no; self.font_set(no, true); }
                if !self.stack.is_empty() { self.pop(); }
                if was.dest == Dest::Fonttbl && self.st.dest != Dest::Fonttbl { self.font_no = -1.0; self.font_name.clear(); }
                if let Some(c) = shape_end {
                    let (o, l) = self.shape_json(c);
                    self.ops.extend_from_slice(&[13.0, c as f64, o, l]);
                    if let Some(&(p, _)) = self.shape_stack.last() { self.shapes[p].children.push(c); }   // グループの中
                    else if self.st.dest == Dest::Body { self.ops.extend_from_slice(&[14.0, c as f64]); }
                    else if let Some(t) = self.shapes[c].text { self.ops.extend_from_slice(&[15.0, t as f64]); }
                }
                // 文書の外の組 ({\rtf1 …}) が閉じたら終わり
                if self.stack.is_empty() { break; }
                self.last_r = None;
                group_head = false;
                i += 1;
                continue;
            }
            if c == b'\\' {
                let Some(&d) = u8.get(i + 1) else { break };
                if alpha(d) {
                    let mut j = i + 1;
                    while j < n && alpha(u8[j]) && j - i < 34 { j += 1; }
                    let word = std::str::from_utf8(&u8[i + 1..j]).unwrap_or("");
                    let (mut has, mut v, mut neg) = (false, 0.0f64, false);
                    if u8.get(j) == Some(&b'-') && u8.get(j + 1).is_some_and(|x| x.is_ascii_digit()) { neg = true; j += 1; }
                    while j < n && u8[j].is_ascii_digit() { v = v * 10.0 + (u8[j] - b'0') as f64; has = true; j += 1; if v > 1e10 { v = 1e10; } }
                    if neg { v = -v; }
                    if u8.get(j) == Some(&b' ') { j += 1; }
                    i = j;
                    if word == "bin" {   // 生のバイトが v 個続く
                        let end = n.min(i + v.max(0.0).min(n as f64) as usize);
                        if self.st.dest == Dest::Pict && let Some(p) = self.pict.as_mut() { p.bytes.extend_from_slice(&u8[i..end]); }
                        i = end;
                        group_head = false;
                        continue;
                    }
                    if self.skip > 0.0 && word != "u" { self.skip -= 1.0; group_head = false; continue; }
                    self.flush();
                    if group_head {
                        group_head = false;
                        if self.destination(word, starred) { starred = false; continue; }
                        starred = false;
                    }
                    self.control(word, has, v)?;
                    continue;
                }
                // 記号 1 文字の制御
                i += 2;
                if d == b'\'' {   // \'xx
                    let hx = |x: Option<&u8>| match x { Some(&x) if x.is_ascii_hexdigit() => Some((x as char).to_digit(16).unwrap() as u8), _ => None };
                    let (Some(a), Some(b)) = (hx(u8.get(i)), hx(u8.get(i + 1))) else { continue };
                    i += 2;
                    group_head = false;
                    if self.skip > 0.0 { self.skip -= 1.0; continue; }
                    match self.st.dest {
                        Dest::Fonttbl | Dest::Colortbl => { self.text(a * 16 + b); continue; }
                        Dest::Skip | Dest::Pict | Dest::Shpinst | Dest::SkipInfo => continue,
                        _ => {}
                    }
                    self.push_byte(a * 16 + b);
                    continue;
                }
                if d == b'*' { starred = true; continue; }   // \* (group_head のまま)
                group_head = false;
                if self.skip > 0.0 { self.skip -= 1.0; continue; }
                match d {
                    b'\\' | b'{' | b'}' => self.text(d),
                    b'~' => { self.flush(); self.put_char(0xA0); }
                    b'_' => { self.flush(); self.put_char(0x2011); }
                    b'\n' | b'\r' => self.control("par", false, 0.0)?,   // \ + 改行 = \par
                    b'\t' => self.control("tab", false, 0.0)?,
                    _ => {}
                }
                continue;
            }
            if c == b'\r' || c == b'\n' { i += 1; continue; }
            group_head = false;
            if self.st.dest == Dest::Pict && let Some(p) = self.pict.as_mut() {
                // 図の 16 進の並びは、次の \ { } まで続けて読む (16 進でない字は飛ばす)
                let mut k = i;
                while k < n && !matches!(u8[k], b'\\' | b'{' | b'}') { k += 1; }
                for &c1 in &u8[i..k] {
                    let Some(v) = (c1 as char).to_digit(16) else { continue };
                    if p.hi < 0 { p.hi = v as i32; } else { p.bytes.push((p.hi * 16 + v as i32) as u8); p.hi = -1; }
                }
                i = k;
                continue;
            }
            if self.skip > 0.0 { self.skip -= 1.0; i += 1; continue; }
            if c == b'\t' { self.flush(); self.put_char(9); i += 1; continue; }
            if c < 0x20 { i += 1; continue; }   // そのままの制御文字は本文の文字ではない
            // 本文・脚注・テキストボックスの ASCII の字の並びは、次の \ { } 改行・制御文字・8 ビットの字の手前までまとめて出す
            if c < 0x80 && !self.trail && matches!(self.st.dest, Dest::Body | Dest::Note | Dest::Shptxt) {
                let mut k = i + 1;
                while k < n && !(u8[k] < 0x20 || u8[k] >= 0x80 || matches!(u8[k], b'\\' | b'{' | b'}')) { k += 1; }
                self.flush();
                self.put([0.0, i as f64, k as f64, 0.0]);
                i = k;
                continue;
            }
            self.text(c);
            i += 1;
        }
        Ok(())
    }
}

/// \u の値 (負なら 65536 を足す) を UTF-16 の 1 単位に (String.fromCharCode と同じく 65536 で割った余り)
fn ucode(v: f64) -> u16 { let x = if v < 0.0 { v + 65536.0 } else { v }; (x as i64).rem_euclid(65536) as u16 }
/// 塗り: 模様の色 (無ければ黒) を割合だけ、背景色 (無ければ白) に重ねた色
fn cell_shade(c: &mut CellDef) {
    let pct = c.pct.unwrap_or(0.0);
    let pct = if pct.is_nan() { 0.0 } else { pct.clamp(0.0, 10000.0) } / 10000.0;
    let cb = c.cb.flatten();
    if cb.is_none() && !(pct > 0.0) { return; }
    let rgb = |x: Option<u32>, d: f64| match x { Some(v) => [(v >> 16) as f64, ((v >> 8) & 0xFF) as f64, (v & 0xFF) as f64], None => [d; 3] };
    let f = rgb(c.cf.flatten(), 0.0);
    let bk = rgb(cb, 255.0);
    let m: Vec<f64> = (0..3).map(|k| f[k] * pct + bk[k] * (1.0 - pct)).collect();
    if m.iter().all(|&v| v > 254.5) { return; }
    c.shd = Some(to_hex(m[0], m[1], m[2]));
}

/// RTF (ptr, len) を読む。戻り値 0 = 読めた、-1 = RTF でない、-2 = 入れ子が深すぎる、-3 = 表のセルが多すぎる。
/// OUT_F64 = [後ろの長さ, 後ろ (文書の情報 8 × (文字の番号 (無ければ -1), 日時が有るか, 年, 月, 日, 時, 分), ページの数 (無ければ NaN),
/// 文字の数, (断片の数, 断片 …) …, 符号の名前の数, (位置, 長さ) …, 図の種類の名前の数, (位置, 長さ) …), 指図 …,
/// 17 終わり (段落の書式 2, 表の中か, 本文か, 行の書式 2, 行を足すと上限を超えるか, 用紙 2, 前に続けるか)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rtf_read(ptr: *const u8, len: usize) -> i32 { unsafe {
    let u8 = if len == 0 { &[][..] } else { std::slice::from_raw_parts(ptr, len) };
    if !u8.starts_with(b"{\\rtf") { return -1; }
    let st = St { dest: Dest::Body, r: 0, fa: 0.0, fe: 0.0, fmode: 0, uc: 1.0, p: Pap::default(), in_table: false, shp: None, del: false, upr_back: None };
    let sect = Sect { pg_w: 12240.0, pg_h: 15840.0, m_t: 1440.0, m_b: 1440.0, m_l: 1800.0, m_r: 1800.0, cols: 1.0 };
    let mut rd = Rd {
        u8, ops: Vec::new(), pool: Vec::new(), strings: Vec::new(), json_at: HashMap::new(), ansi: W1252, deff: 0.0, fonts: HashMap::new(),
        colors: Vec::new(), color_cur: None, font_no: -1.0, font_cp: None, font_name: Vec::new(), info_text: [None; 8], info_date: [None; 8], pages: None,
        doc_sect: sect, sect, grid_on: false, grid_pitch: 0.0, sect_cont: false, rs: vec![base_r()], st, stack: Vec::new(), own_r: true, own_r_stack: Vec::new(),
        last_r: None, row: RowDef::default(), cell: CellDef::default(), brc: BrcRef::None, loose: new_brc(), tap_cells: 0.0,
        note_no: 0.0, note_buf: 0, box_buf: 0, box_sz: 0.0, bytes: Vec::new(), bytes_cp: W1252, trail: false,
        pict: None, pict_owner: -1, note_start: -1, box_start: -1, shapes: Vec::new(), shape_stack: Vec::new(), shp_inst: Vec::new(),
        sn: Vec::new(), sv: Vec::new(), sv_name: Vec::new(), sv_start: -1, skip: 0.0, imgs: 0, inst_buf: 0, inst_start: 0, fields: Vec::new(), body_puts: 0,
    };
    rd.strings.push(Vec::new());   // 0: 使わない (脚注・テキストボックスの始めの前)
    if let Err(e) = rd.run() { return e; }
    rd.flush();
    // 終わり: 残りの段落 (JS が項目の有無を見る)・行・最後のセクション
    let (po, pl) = rd.p_json();
    let body = rd.st.dest == Dest::Body;
    let (to, tl) = if body { rd.tap_json() } else { (0.0, 0.0) };
    let over = rd.tap_cells + rd.row.cells.len() as f64 > DOC_TABLE_CELLS;
    let (so, sl) = rd.sect_json();
    let ops_end = [17.0, po, pl, if rd.st.in_table { 1.0 } else { 0.0 }, body as u8 as f64, to, tl, over as u8 as f64, so, sl, rd.sect_cont as u8 as f64];
    let mut tail: Vec<f64> = Vec::new();
    for k in 0..8 {
        tail.push(rd.info_text[k].map_or(-1.0, |s| s as f64));
        match rd.info_date[k] { Some(d) => { tail.push(1.0); tail.extend_from_slice(&d); } None => tail.extend_from_slice(&[0.0; 6]) }
    }
    tail.push(rd.pages.unwrap_or(f64::NAN));
    tail.push(rd.strings.len() as f64);
    for s in &rd.strings { tail.push(s.len() as f64); for p in s { tail.extend_from_slice(p); } }
    for names in [&LABELS[..], &PICT_TYPES[..]] {
        tail.push(names.len() as f64);
        for t in names { tail.push(rd.pool.len() as f64); tail.push(t.len() as f64); rd.pool.extend_from_slice(t.as_bytes()); }
    }
    let mut out = Vec::with_capacity(1 + tail.len() + rd.ops.len() + ops_end.len());
    out.push(tail.len() as f64);
    out.extend_from_slice(&tail);
    out.extend_from_slice(&rd.ops);
    out.extend_from_slice(&ops_end);
    *(&raw mut crate::OUT_F64) = out;
    set_result(std::mem::take(&mut rd.pool));
    0
}}
