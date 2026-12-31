// 【追加 0.1600】DOS 版 Jw_cad の JWC の見出しと図形の記録の読み取り (src/cad-engine/jwc.ts の readHeader・readRecords を写した。
// 0.1599 までの TypeScript は tests/unit/ref/jwc-ts.ts)。作りの確かめと断る理由・その順は同じ。
// 文字 (CP932) は読まず、ファイルの中の位置と長さを返す (TypeScript の TextDecoder で読む)。用紙の mm に直す所・図面にする所は TypeScript。
// 出力は f64 (LE) の並び。並びは jwc.ts の fromKernel が読む:
//   見出し 19 個、グループ 16 × (状態 3・縮尺・書込みレイヤ・名前の位置と長さ、レイヤ 16 × (状態 3・名前の位置と長さ))、
//   文字の大きさの表 11 × 4、仮点 数 × 5、記録 (stage 1 のとき。種類の番号のあとに種類ごとの値)。
// 状態の値: 0 = できた、1 = 対応していない作り (UserError)、2 = 壊れている・途中で終わっている (FormatError)。2 つは result に知らせの UTF-8。

use crate::{bytes, set_result};

const FAMILY: &[u8] = b"jw_cad(c)data";   // 先頭の文字。FIXED_SIGNATURE は署名全体で、22・24 バイト目 (VARIANT_AT・VARIANT2_AT) だけが作りで変わる
const FIXED_SIGNATURE: &[u8] = b"jw_cad(c)data.......a.f.m...............";
const NAMES_AT_FLAG: usize = 20;   // 【追加 0.12861】'a' なら末尾にレイヤ名の区画がある、'.' なら無い
const VARIANT_AT: usize = 22;
const VARIANT2_AT: usize = 24;
const NAMES_SIZE: usize = 2304;   // レイヤ名 (8 バイト × 256) とグループ名 (16 バイト × 16) の置き場の大きさ。ファイルの最後にある
const SCALES_AT: usize = 1797;   // 見出しの中の位置: SCALES_AT = グループの縮尺の表、PRESETS_AT = 文字の大きさの表 (色・幅・高さ・間隔 × 11)
const PRESETS_AT: usize = 1709;

pub(crate) type R<T> = Result<T, (u8, String)>;   // 失敗は (状態の値 1 か 2, 知らせの文)
fn unsupported(at: usize, field: &str, why: &str) -> (u8, String) { (1, format!("対応していない作りの JWC です ({field}、{at} バイト目: {why})")) }   // 知らせの文を作る: unsupported = 対応していない作り、invalid = 壊れている、eof = 途中で終わっている
fn invalid(at: usize, field: &str, why: &str) -> (u8, String) { (2, format!("JWC の記録が壊れています ({field}、{at} バイト目: {why})")) }   // 記録が壊れているときの誤り (種類 2 と知らせの文)
fn eof(at: usize, field: &str) -> (u8, String) { (2, format!("JWC が途中で終わっています ({field}、{at} バイト目)")) }   // 途中で終わっているときの誤り (種類 2 と知らせの文)

struct B<'a> { u8: &'a [u8] }   // バイトの読み手。足りなければ「途中で終わっている」、数は有限でなければ壊れとする (field はどの欄かを知らせに出す名前)
impl<'a> B<'a> {
    fn need(&self, at: usize, n: usize, field: &str) -> R<()> { if at + n > self.u8.len() { Err(eof(at, field)) } else { Ok(()) } }   // 位置 at から n バイト読めるか確かめる (足りなければ誤り)
    fn u8at(&self, at: usize, field: &str) -> R<u8> { self.need(at, 1, field)?; Ok(self.u8[at]) }   // 位置 at の 1 バイト
    fn u16(&self, at: usize, field: &str) -> R<u32> { self.need(at, 2, field)?; Ok(u16::from_le_bytes([self.u8[at], self.u8[at + 1]]) as u32) }   // 位置 at の 16 ビット整数 (リトルエンディアン)
    fn u32(&self, at: usize, field: &str) -> R<u32> { self.need(at, 4, field)?; Ok(u32::from_le_bytes([self.u8[at], self.u8[at + 1], self.u8[at + 2], self.u8[at + 3]])) }   // 位置 at の 32 ビット整数 (リトルエンディアン)
    fn f32(&self, at: usize, field: &str) -> R<f64> {   // 位置 at の 32 ビット浮動小数を f64 にして返す
        let v = f32::from_bits(self.u32(at, field)?) as f64;
        if !v.is_finite() { return Err(invalid(at, field, "数が有限でない")); }
        Ok(v)
    }
    /// 決まった幅の名前の位置と長さ (NUL があればそこまで)
    fn name(&self, at: usize, width: usize, field: &str) -> R<(usize, usize)> {
        self.need(at, width, field)?;
        let n = self.u8[at..at + width].iter().position(|&c| c == 0).unwrap_or(width);
        Ok((at, n))
    }
}

struct Field<'a> { text: &'a str, at: usize }   // 見出しの CSV の欄 (前後の空白を除いた文字と、ファイルの中の位置)
fn field_int(f: &Field, name: &str) -> R<f64> {   // 0 以上の整数の欄 (32 ビットまで)
    if f.text.is_empty() || !f.text.bytes().all(|c| c.is_ascii_digit()) { return Err(invalid(f.at, name, "0 以上の整数でない")); }
    let mut v: u64 = 0;
    for c in f.text.bytes() { v = v.saturating_mul(10).saturating_add((c - b'0') as u64); }
    if v > 0xFFFF_FFFF { return Err(unsupported(f.at, name, "整数が大きすぎる")); }
    Ok(v as f64)
}
fn field_num(f: &Field, name: &str) -> R<f64> {   // 数の欄 (有限の数だけ)
    let v: f64 = match f.text.parse() { Ok(v) => v, Err(_) => return Err(invalid(f.at, name, "数でない")) };
    if !v.is_finite() { return Err(invalid(f.at, name, "数が有限でない")); }
    Ok(v)
}
fn csv<'a>(b: &B<'a>, start: usize, min: usize) -> R<Vec<Field<'a>>> {   // 見出しの中の CSV (start から 199 バイト、NUL まで)。後ろの埋めは NUL か空白、中は表示できる ASCII だけを認める。欄が min より少なければ断る
    b.need(start, 199, "header.csv")?;
    let data = &b.u8[start..start + 199];
    let end = data.iter().position(|&c| c == 0).unwrap_or(data.len());
    for i in end..data.len() { if data[i] != 0 && data[i] != 0x20 { return Err(unsupported(start + i, "header.csv", "CSV の後ろの埋め方が違う")); } }
    for i in 0..end { if data[i] < 0x20 || data[i] > 0x7E { return Err(invalid(start + i, "header.csv", "CSV に表示できない文字がある")); } }
    let text = std::str::from_utf8(&data[..end]).unwrap_or("");
    let mut out = Vec::new();
    let mut at = start;
    for raw in text.split(',') {
        let lead = raw.len() - raw.trim_start().len();
        out.push(Field { text: raw.trim(), at: at + lead });
        at += raw.len() + 1;
    }
    if out.len() < min { return Err(unsupported(start, "header.csv", &format!("欄が {} より少ない ({})", min, out.len()))); }
    Ok(out)
}
fn hex(s: &str, max: usize) -> Option<u64> {   // 16 進の数 (max 桁まで)
    if s.is_empty() || s.len() > max || !s.bytes().all(|c| c.is_ascii_hexdigit()) { return None; }
    let mut v = 0u64;
    for c in s.bytes() { v = v * 16 + (c as char).to_digit(16)? as u64; }
    Some(v)
}
fn far_pointer(f: &Field, name: &str) -> R<u64> {   // DOS の番地 (段:位置、16 進) を 1 つの数にする (【変更 0.12861】段 × 16 + 位置。0.12851 までは段 × 65536)
    let mut it = f.text.splitn(2, ':');
    let (a, b) = (it.next().unwrap_or(""), it.next());
    match (hex(a, 5), b.and_then(|b| hex(b, 4))) {
        (Some(s), Some(o)) => Ok(s * 16 + o),
        _ => Err(unsupported(f.at, name, "置き場の番地の書き方が違う")),
    }
}

/// 【追加 0.12861】文字の記録の番地 (下位 2 バイトが位置、上位 2 バイトが段) を 1 つの数にする
fn linear(v: u32) -> u32 { (v >> 16) * 16 + (v & 0xFFFF) }

pub(crate) struct Header {   // 見出しから読んだ値 (記録を読むのに使う)。counts = 線・円弧・文字・点・仮点の数、*_at = それぞれの記録の位置、 ref_base = 文字の記録の番地から引く基 (文字列の置き場の初めの番地)
    u16_scales: bool, header_size: usize, counts: [usize; 5], paper: f64, extent: f64, write: u32,
    lines_at: usize, arcs_at: usize, texts_at: usize, pool_at: usize, pool_len: usize, points_at: usize, names_at: usize, ref_base: u32,
    pub(crate) pen_mm: [f64; 6],   // 【追加】ペン番号 1〜6 の印刷の線の太さ (mm。print_widths)
}

/// 【追加】DOS 版の印刷の線の太さ (JWC 仕様書 7.4): 見出し 2 行目の 20〜25 欄目 (ペン番号 1〜6 の段階 0〜3) と 32 欄目 (細線)。
/// 欄の数が 30 未満の時と、6 欄のどれかが 0〜3 でない時は、6 欄とも既定の段階 (1〜3 = 0、4 = 1、5 = 2、6 = 3)。
/// Windows 版の書き出しは 1,2,3,4,5,6 を書き、これは段階ではない。1 ドットは 180 dpi の 25.4/180 mm
fn print_widths(fields: &[Field]) -> [f64; 6] {
    let int = |i: usize| fields.get(i).and_then(|f| f.text.trim().parse::<u32>().ok());
    let fine = int(31) == Some(1);
    let usable = fields.len() >= 30 && (19..25).all(|i| int(i).is_some_and(|s| s <= 3));
    let mut out = [0.0; 6];
    for (n, w) in out.iter_mut().enumerate() {
        let default = [0, 0, 0, 1, 2, 3][n];
        let step = if usable { int(19 + n).unwrap_or(default) } else { default };
        let dots = if fine { [1, 2, 3, 4] } else { [1, 3, 5, 7] }[step as usize];
        *w = dots as f64 * 25.4 / 180.0;
    }
    out
}

fn layer_state(b: &B, u16_scales: bool, index: usize, out: &mut Vec<f64>) -> R<()> {   // レイヤの状態 (編集できる・見える・2 ビット目) を 3 つ足す。index は 0〜15 がグループ、16 から先が 16 × グループ + レイヤ
    let edit_at = SCALES_AT + if u16_scales { 32 } else { 64 } + index;
    let edit = b.u8at(edit_at, "layer.edit")?;
    let visible = b.u8at(edit_at + 272, "layer.visible")?;
    out.extend_from_slice(&[(edit & 1) as f64, (visible != 0) as u8 as f64, ((edit & 2) != 0) as u8 as f64]);   // 【変更 0.12861】表示の状態は 0 でなければ表示 (0.12851 まではビット 0)
    Ok(())
}

pub(crate) fn read_header(u8: &[u8], text_pool_max: usize, records_max: usize, text_bytes: usize, out: &mut Vec<f64>) -> R<Header> {   // 見出しを読み、出力に見出し 19 個・グループとレイヤ・文字の大きさ・仮点を足す。 署名 → 3 つの CSV (200・400・600 バイト目) → 記録の並びと大きさの照合 → 文字列の置き場の照合の順に確かめる
    let b = B { u8 };
    for i in 0..u8.len().min(FAMILY.len()) {
        if u8[i] != FAMILY[i] { return Err((2, "DOS 版 Jw_cad の JWC 形式として見分けられませんでした (先頭が \"jw_cad(c)data\" ではありません)。".into())); }
    }
    // 署名
    b.need(0, FIXED_SIGNATURE.len(), "signature")?;
    for i in 0..FIXED_SIGNATURE.len() {
        if i != VARIANT_AT && i != VARIANT2_AT && !(i == NAMES_AT_FLAG && u8[i] == b'.') && u8[i] != FIXED_SIGNATURE[i] { return Err(unsupported(i, "signature", "知らない署名")); }
    }
    let (v, v2) = (u8[VARIANT_AT], u8[VARIANT2_AT]);
    let u16_scales = if v == b'f' && (v2 == b'm' || v2 == b'.') { false } else if v == b'.' && (v2 == b'm' || v2 == b'f' || v2 == b'.') { true } else {   // 縮尺の表の形: 22 バイト目が f なら f32 (見出し 2421 バイト)、. なら u16 (見出し 2389 バイト)。【変更 0.12861】24 バイト目が . (3 行目が値 1 個) も読む
        return Err(unsupported(if v == b'f' || v == b'.' { VARIANT2_AT } else { VARIANT_AT }, "signature", "知らない署名"));
    };
    let header_size = if u16_scales { 2389 } else { 2421 };
    b.need(0, header_size, "header")?;
    let fields = csv(&b, 200, 12)?;   // 200 バイト目の CSV: 図形の数 5 つ (0〜4)・書込みレイヤ (10)・用紙 (11)・座標の範囲 (30、無ければ 518)。 400 バイト目は形だけ確かめる。600 バイト目は文字列の置き場の始めと終わりの番地
    csv(&b, 400, 0)?;
    let storage = csv(&b, 600, 2)?;
    let pool_start_full = far_pointer(&storage[0], "header.string_pool_start")?;
    let pool_end_full = far_pointer(&storage[1], "header.string_pool_end")?;
    if pool_end_full < pool_start_full { return Err(unsupported(storage[1].at, "header.string_pool_end", "置き場の終わりが始まりより前")); }
    let pool_len64 = pool_end_full - pool_start_full;
    if pool_len64 > text_pool_max as u64 { return Err(unsupported(storage[1].at, "header.string_pool_end", "文字列の置き場が大きすぎる")); }
    let pool_len = pool_len64 as usize;
    let pool_start = (pool_start_full % 0x1_0000_0000) as u32;
    let names_len = if u8[NAMES_AT_FLAG] == b'.' { 0 } else { NAMES_SIZE };   // 【追加 0.12861】
    let mut c = [0usize; 5];
    let mut total = 0usize;
    for i in 0..5 {
        c[i] = field_int(&fields[i], "header.entity_count")? as usize;
        total += c[i];
        if total > records_max { return Err(unsupported(fields[i].at, "header.entity_count", "図形の数が多すぎる")); }
    }
    if c[4] > 100 { return Err(unsupported(fields[4].at, "header.temporary_points", "仮点が 100 を超える")); }
    let paper = field_int(&fields[11], "header.paper")?;
    if !(0.0..=14.0).contains(&paper) { return Err(unsupported(fields[11].at, "header.paper", "知らない用紙のコード")); }
    let extent = if fields.len() > 30 { field_num(&fields[30], "header.coordinate_extent")? } else { 518.0 };
    let pen_mm = print_widths(&fields);
    let write = field_int(&fields[10], "header.write_selection")?;
    if write > 255.0 { return Err(unsupported(fields[10].at, "header.write_selection", "書込みレイヤの値が大きすぎる")); }
    let write = write as u32;
    // 記録の並び
    let mut at = header_size;
    let lines_at = at; at += c[0] * 22;
    let arcs_at = at; at += c[1] * 32;
    let texts_at = at; at += c[2] * 24;
    let pool_at = at; at += pool_len;
    let points_at = at; at += c[3] * 12;
    let names_at = at; at += names_len;
    if u8.len() < at { return Err(eof(u8.len(), "file")); }
    if u8.len() > at { return Err(unsupported(at, "file", "ファイルの終わりに説明の付かないバイトがある")); }
    let ref_base = if c[2] == 0 { pool_start } else { linear(b.u32(texts_at + 16, "text.string_reference")?) };   // 【変更 0.12901】文字の記録が指す番地の基は、初めの文字の番地 (4 行目の置き場の始めの番地がずれている図面がある)
    let mut cursor = 0usize;   // 文字列の置き場は文字の記録の順に、NUL で終わる文字が隙間なく並んでいるはず (違えば断る)
    for i in 0..c[2] {
        let ref_at = texts_at + 24 * i + 16;
        let rel = linear(b.u32(ref_at, "text.string_reference")?).wrapping_sub(ref_base) as usize;
        if rel >= pool_len || rel < cursor { return Err(invalid(ref_at, "text.string_reference", "文字の番地が範囲の外か、重なっている")); }
        if rel != cursor { return Err(unsupported(ref_at, "text.string_reference", "文字列の置き場に説明の付かない隙間がある")); }
        let search_end = pool_len.min(cursor + text_bytes + 1);
        match u8[pool_at + cursor..pool_at + search_end].iter().position(|&x| x == 0) {
            Some(n) => cursor += n + 1,
            None => {
                if search_end - cursor > text_bytes { return Err(unsupported(pool_at + cursor, "text.content", &format!("文字が {text_bytes} バイトを超える"))); }
                return Err(invalid(pool_at + cursor, "text.content", "文字列の置き場の中に終わりの NUL が無い"));
            }
        }
    }
    for i in cursor..pool_len { if u8[pool_at + i] != 0 { return Err(unsupported(pool_at + i, "string_pool", "文字列の置き場にどの文字も指さないバイトがある")); } }
    // ここから出力: 見出し 19 個
    out.extend_from_slice(&[u16_scales as u8 as f64, header_size as f64, c[0] as f64, c[1] as f64, c[2] as f64, c[3] as f64, c[4] as f64,
        paper, extent, (write >> 4) as f64, (write & 15) as f64, lines_at as f64, arcs_at as f64, texts_at as f64, pool_at as f64,
        pool_len as f64, points_at as f64, names_at as f64, ref_base as f64]);
    let edit_at = SCALES_AT + if u16_scales { 32 } else { 64 };   // 書込みのグループ・レイヤの表は編集の表の 272 × 2 バイト後ろにある
    let write_at = edit_at + 272 * 2;
    for g in 0..16 {
        let scale = if u16_scales {
            let s = b.u16(SCALES_AT + 2 * g, "header.group.scale")?;
            if s == 0 { 1.0 } else { s as f64 }
        } else {
            let s = b.f32(SCALES_AT + 4 * g, "header.group.scale")?;
            if s <= 0.0 { return Err(invalid(SCALES_AT + 4 * g, "header.group.scale", "縮尺が正でない")); }
            s
        };
        layer_state(&b, u16_scales, g, out)?;
        let (na, nn) = if names_len == 0 { (0, 0) } else { b.name(names_at + 2048 + 16 * g, 16, "header.layer_group.name")? };
        out.extend_from_slice(&[scale, (u8[write_at + g] & 15) as f64, na as f64, nn as f64]);
        for l in 0..16 {
            layer_state(&b, u16_scales, 16 + 16 * g + l, out)?;
            let (na, nn) = if names_len == 0 { (0, 0) } else { b.name(names_at + 8 * (16 * g + l), 8, "header.layer.name")? };
            out.extend_from_slice(&[na as f64, nn as f64]);
        }
    }
    let mut presets = [[0u32; 4]; 11];
    for i in 0..11 {
        presets[i] = [b.u16(PRESETS_AT + 2 * i, "header.text_preset.color")?, b.u16(PRESETS_AT + 22 + 2 * i, "header.text_preset.width")?,
            b.u16(PRESETS_AT + 44 + 2 * i, "header.text_preset.height")?, b.u16(PRESETS_AT + 66 + 2 * i, "header.text_preset.spacing")?];
        for v in presets[i] { out.push(v as f64); }
    }
    for i in 1..=c[4] {   // 仮点: 位置は 800・1204 バイト目からの f32 の表、1608 バイト目から 1 バイトずつ グループ << 4 | レイヤ
        let packed = u8[1608 + i];
        let x = b.f32(800 + i * 4, "header.temporary_points.x")?;
        let y = b.f32(1204 + i * 4, "header.temporary_points.y")?;
        out.extend_from_slice(&[i as f64, x, y, (packed >> 4) as f64, (packed & 15) as f64]);
    }
    Ok(Header { u16_scales, header_size, counts: c, paper, extent, write, lines_at, arcs_at, texts_at, pool_at, pool_len, points_at, names_at, ref_base, pen_mm })
}

fn wrap(v: f64) -> f64 { let w = ((v % 360.0) + 360.0) % 360.0; if w >= 360.0 { 0.0 } else { w } }   // 角度を 0 以上 360 未満にする

/// 【追加 0.6211】線色 (at の 1 バイト) が 1〜9 の外なら、飛ばした印 [5, 位置, 色] を書いて true。
/// 【変更 0.12861】90 以上は「描かない」番号なので、印を書かずに黙って飛ばす
/// 【変更 0.13031】Windows 版の Jw_cad に合わせ、ペン番号 0・7 以上も線色 9 (補助線色) で読む。ただし座標や線種が壊れている記録は、
/// 前のとおり飛ばした印を書く (ok = 中身が読める)
fn skip_bad_color(b: &B, at: usize, ok: bool, out: &mut Vec<f64>) -> R<bool> {
    let v = b.u8at(at, "entity.pen_color")?;
    if (1..=6).contains(&v) || ok { return Ok(false); }
    if v < 90 { out.extend_from_slice(&[5.0, at as f64, v as f64]); }
    Ok(true)
}
fn pen(v: u8) -> u8 { if (1..=6).contains(&v) { v } else { 9 } }   // ペン番号 1〜6 以外は 9 にする
fn style_ok(s: u8) -> bool { (s & 0x0F) <= 9 || s == 10 || (11..=15).contains(&s) }   // 読める線種の番号か
/// at から n 個の単精度の座標が、どれも有限で大きすぎない
fn coords_ok(u8: &[u8], at: usize, n: usize) -> bool {
    (0..n).all(|i| u8.get(at + 4 * i..at + 4 * i + 4).is_some_and(|s| f32::from_le_bytes([s[0], s[1], s[2], s[3]]).abs() < 1.0e7))
}

pub(crate) fn read_records(u8: &[u8], h: &Header, text_bytes: usize, out: &mut Vec<f64>) -> R<()> {   // 図形の記録を読み、種類の番号 (1 = 線、2 = 円弧、3 = 文字、4 = 点) のあとに種類ごとの値を足す
    let b = B { u8 };
    let _ = (h.u16_scales, h.header_size, h.paper, h.extent, h.write, h.names_at);
    let stroke = |at: usize, out: &mut Vec<f64>| -> R<()> {   // 線の属性 6 バイト: 線種・線色・グループ << 4 | レイヤ・(空き)・フラグ 2 バイト
        b.need(at, 6, "entity.attributes")?;
        let style = u8[at];
        if !style_ok(style) { return Err(unsupported(at, "entity.pen_style", &format!("知らない線種 {style}"))); }   // 【変更 0.12861】10 は補助線
        let flags = b.u16(at + 4, "entity.flags")?;
        out.extend_from_slice(&[style as f64, pen(u8[at + 1]) as f64, (u8[at + 2] >> 4) as f64, (u8[at + 2] & 15) as f64, flags as f64]);
        Ok(())
    };
    let angle = |at: usize| -> R<f64> { Ok((b.u32(at, "arc.angle")? as i32) as f64 / 65536.0) };   // 円弧の角度は 16.16 の固定小数点 (符号つき、度)
    for i in 0..h.counts[0] {
        let at = h.lines_at + i * 22;
        // 【追加 0.6211】線色が 1〜9 の外の記録は、座標もでたらめな壊れた記録 (作者の見本の 2 つで確かめた)。図面全体は止めず、その記録だけ飛ばす
        if skip_bad_color(&b, at + 17, coords_ok(u8, at, 4) && u8.get(at + 16).is_some_and(|&s| style_ok(s)), out)? { continue; }
        let x1 = b.f32(at, "line.start")?; let y1 = b.f32(at + 4, "line.start")?;
        let x2 = b.f32(at + 8, "line.end")?; let y2 = b.f32(at + 12, "line.end")?;
        out.extend_from_slice(&[1.0, x1, y1, x2, y2]);
        stroke(at + 16, out)?;
    }
    for i in 0..h.counts[1] {
        let at = h.arcs_at + i * 32;
        if skip_bad_color(&b, at + 27, coords_ok(u8, at, 3) && u8.get(at + 26).is_some_and(|&s| style_ok(s)) && u8.get(at + 12..at + 14).is_some_and(|f| f != [0, 0]), out)? { continue; }   // 【追加 0.6211】
        let cx = b.f32(at, "arc.center")?; let cy = b.f32(at + 4, "arc.center")?;
        let r = b.f32(at + 8, "arc.radius")?;
        if r == 0.0 { continue; }   // 【追加 0.12901】半径 0 の記録は描く形が無いので飛ばして、図面は開く
        if r < 0.0 { return Err(invalid(at + 8, "arc.radius", "半径が正でない")); }
        let fl = b.u16(at + 12, "arc.flatness")?;
        if fl == 0 { return Err(invalid(at + 12, "arc.flatness", "扁平率が 0")); }
        let s0 = angle(at + 14)?; let e0 = angle(at + 18)?; let t0 = angle(at + 22)?;
        let closed = ((e0 - s0).abs() - 360.0).abs() <= 2.0 / 65536.0;   // 始めと終わりの差が 360 度 (誤差 2/65536 度まで) なら全周
        let start = wrap(s0);
        let end = if closed { start } else { wrap(e0) };
        out.extend_from_slice(&[2.0, cx, cy, r, fl as f64 / 10000.0, start, end, wrap(t0), (start == end) as u8 as f64]);
        stroke(at + 26, out)?;
    }
    for i in 0..h.counts[2] {
        let at = h.texts_at + i * 24;
        let x1 = b.f32(at, "text.start")?; let y1 = b.f32(at + 4, "text.start")?;
        let x2 = b.f32(at + 8, "text.end")?; let y2 = b.f32(at + 12, "text.end")?;
        let preset = b.u8at(at + 20, "text.preset")? as usize;
        if preset > 10 { return Err(unsupported(at + 20, "text.preset", "知らない文字の大きさの番号")); }
        if preset == 0 { continue; }   // 【追加 0.12991】文字種 0 は描かない (仕様書 4.3)
        let rel = linear(b.u32(at + 16, "text.string_reference")?).wrapping_sub(h.ref_base) as usize;
        let s_at = h.pool_at + rel;
        let lim = (s_at + (h.pool_len - rel).min(text_bytes + 1)).min(u8.len());
        let Some(n) = u8[s_at.min(lim)..lim].iter().position(|&x| x == 0) else { return Err(invalid(s_at, "text.content", "終わりの NUL が無い")); };
        let zero = x1 == x2 && y1 == y2;
        // 【変更 0.6211】長さ 0 の基線に文字があるものも読む (大きさの表を使う文字。作者の見本の 4 つにあり、1 字の文字だった)。0.6171 までは図面全体が読めなかった
        if !zero && n == 0 { return Err(unsupported(s_at, "text.content", "空の文字に基線がある")); }
        let lay = b.u8at(at + 21, "text.layer")?;
        out.extend_from_slice(&[3.0, x1, y1, x2, y2, (lay >> 4) as f64, (lay & 15) as f64, (preset + if b.u8at(at + 22, "text.flags")? & 0x20 != 0 { 256 } else { 0 }) as f64,   // 【追加 0.12871】256 = 縦字の印
            s_at as f64, n as f64]);
    }
    for i in 0..h.counts[3] {
        let at = h.points_at + i * 12;
        if skip_bad_color(&b, at + 9, coords_ok(u8, at, 2), out)? { continue; }   // 【追加 0.6211】
        let x = b.f32(at, "point.position")?; let y = b.f32(at + 4, "point.position")?;
        b.need(at + 8, 4, "point.attributes")?;
        let flags = b.u16(at + 10, "point.flags")?;
        out.extend_from_slice(&[4.0, x, y, (u8[at + 8] >> 4) as f64, (u8[at + 8] & 15) as f64, pen(u8[at + 9]) as f64, flags as f64]);
    }
    Ok(())
}

/// stage 0 = 見出しだけ、1 = 見出しと記録。上限 (文字列の置き場・図形の数・文字 1 つのバイト数) は TypeScript の limits.ts から
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jwc_read(data: *const u8, len: usize, stage: u32, pool_max: f64, records_max: f64, text_bytes: u32) -> i32 { unsafe {
    let u8 = bytes(data, len);
    let mut out: Vec<f64> = Vec::new();
    let r = read_header(u8, pool_max as usize, records_max as usize, text_bytes as usize, &mut out)
        .and_then(|h| if stage == 1 { read_records(u8, &h, text_bytes as usize, &mut out) } else { Ok(()) });
    match r {
        Ok(()) => {
            let mut v = Vec::with_capacity(out.len() * 8);
            for x in out { v.extend_from_slice(&x.to_le_bytes()); }
            set_result(v);
            0
        }
        Err((code, msg)) => { set_result(msg.into_bytes()); code as i32 }
    }
}}
