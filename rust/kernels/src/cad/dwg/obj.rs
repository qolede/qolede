// 【追加 DWG を Rust へ 段 1 (0.9851)】DWG のオブジェクトを開く所 (版ごとの読み手の分け方) と、図形の共通の見出し・共通のハンドル (0.9871)。
// 0.9811 までは TypeScript の Dwg2000Parser・Dwg2004Parser の createObjReader、Dwg2007Parser・Dwg2010Parser の createObjCtx、
// BaseDwgParser の _openEntity・_commonHandles が読んでいた (凍結した写しは tests/unit/ref/dwg-ts/)。読む順・止まり方は同じ。
// JS は結果の位置で DwgBitReader を作り、続き (図形ごとの本体) を読む。ハンドルは解決せずに (code, offset) で返す (解決は JS)。
// 受け渡し: dwg_obj_set でオブジェクトの区画 (R2000 まではファイル全体) を 1 度置く。結果は REC (f64 の並び、dwg_rec_ptr) と
// RESULT (代理図形・拡張データのバイト)。状態の値: 0 = できた、それ以外は dwg_bits の E_* (JS が同じ文の FormatError にする)。
use crate::cad::dwg::bits::{bit_at, object_size, Bits, HRef, R, E_HSTREAM};
use crate::{bytes, set_result};

static mut DATA: (*const u8, usize) = (std::ptr::null(), 0);
static mut MTEXT_TYPES: Vec<i32> = Vec::new();
/// 結果の並び (JS は Float64Array で読む)。1 回の呼び出しで使うのは 64 まで
pub(crate) static mut REC: [f64; 64] = [0.0; 64];

pub(crate) fn data<'a>() -> &'a [u8] { unsafe { let (p, n) = DATA; bytes(p, n) } }   // 置いてあるオブジェクトの区画
pub(crate) fn rec() -> &'static mut [f64; 64] { unsafe { &mut *(&raw mut REC) } }   // 静的な REC を返す

#[unsafe(no_mangle)]
pub extern "C" fn dwg_rec_ptr() -> *const f64 { (&raw const REC).cast::<f64>() }   // 記録 REC の位置
/// オブジェクトの区画を置く (受け皿は JS が alloc8 でもらい、読み終えるまで持つ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_obj_set(p: *const u8, n: usize) { unsafe { DATA = (p, n); }}
/// 拡張データを控える型 (クラス番号を寄せた後に MTEXT = 44 になる生の型の番号) を置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_obj_mtext_types(p: *const i32, n: usize) { unsafe {
    MTEXT_TYPES = if n == 0 { Vec::new() } else { std::slice::from_raw_parts(p, n).to_vec() };
}}
fn wants_eed(t: i32) -> bool { unsafe { (*(&raw const MTEXT_TYPES)).contains(&t) } }   // 拡張データを控える型か

/// ハンドルを rec[at..at+5] に置く: code, 値 (2^53 未満ならそのまま、ほかは -1), 値を 40 ビットずつ 3 つに分けたもの (上から)
pub(crate) fn put_h(at: usize, h: Option<HRef>) {
    let r = rec();
    match h {
        None => { r[at] = -1.0; r[at + 1] = 0.0; }
        Some(h) => {
            r[at] = h.code as f64;
            if h.offset < (1u128 << 53) { r[at + 1] = h.offset as f64; } else {
                r[at + 1] = -1.0;
                let m = (1u128 << 40) - 1;
                r[at + 2] = (h.offset >> 80) as f64; r[at + 3] = ((h.offset >> 40) & m) as f64; r[at + 4] = (h.offset & m) as f64;
            }
        }
    }
}

/// 拡張データ (EED) を読む (前の TS の DwgHelpers.readEed)。want なら塊の中身を項目にして (eed_decode) out に足し、項目の数を返す。want でなければ読み飛ばして -1。
/// 【変更 0.10962】0.10961 までは塊ごとに (長さ u32 LE, バイト) を返し、中身は JS (DwgHelpers.decodeEed) が読んだ
fn read_eed(r: &mut Bits, want: bool, ver: i32, out: &mut Vec<u8>) -> R<i32> {
    let mut n = 0;
    let mut size = r.bs()?;
    let mut buf: Vec<u8> = Vec::new();
    while size > 0 {
        r.handle()?;
        if !want { r.skip(size as f64 * 8.0); } else {
            buf.clear();
            for _ in 0..size { let b = r.ub()?; buf.push(b as u8); }
            eed_decode(&buf, ver, out, &mut n);
        }
        size = r.bs()?;
    }
    Ok(if want { n } else { -1 })
}

/// 【追加 0.10962】拡張データの塊 1 つの中身を項目にする (0.10961 までの DwgHelpers.decodeEed)。並びは ODA 仕様書 (EED): 種類 RC の後、
/// 0 は文字 (R2007 からは長さ RS・UTF-16、その前は長さ RC・コードページ RS・バイト)、2 は括弧 RC、3・5 はハンドル 8 バイト、4 はバイナリ (長さ RC)、
/// 10〜13 は 3RD、40〜42 は RD、70 は RS、71 は RL。知らない種類・足りない所で止める (足りない所の扱いは JS の DataView・配列と同じ)。
/// 項目は全部で 4096 個まで (n は塊をまたいで数える)。out に項目ごとに 群コード i32 LE・種類 u8 と中身を足す:
/// 種類 0 = 1 バイト 1 字 (u32 の長さとバイト)、1 = UTF-16 (u32 の字数と 2 バイトずつ)、2 = 数 (f64 LE。JS が String で文字にする)
fn eed_decode(b: &[u8], ver: i32, out: &mut Vec<u8>, n: &mut i32) {
    let len = b.len();
    let mut i = 0usize;
    let head = |out: &mut Vec<u8>, code: i32, kind: u8| { out.extend_from_slice(&code.to_le_bytes()); out.push(kind); };
    let text = |out: &mut Vec<u8>, code: i32, s: &[u8]| { out.extend_from_slice(&code.to_le_bytes()); out.push(0); out.extend_from_slice(&(s.len() as u32).to_le_bytes()); out.extend_from_slice(s); };
    let num = |out: &mut Vec<u8>, code: i32, x: f64| { out.extend_from_slice(&code.to_le_bytes()); out.push(2); out.extend_from_slice(&x.to_le_bytes()); };
    let f64_at = |i: usize| f64::from_le_bytes(b[i..i + 8].try_into().unwrap());
    while i < len && *n < 4096 {
        let t = b[i]; i += 1;
        match t {
            0 if ver >= 21 => {
                if i + 2 > len { break; }
                let k = (b[i] as usize) | ((b[i + 1] as usize) << 8); i += 2;
                if i + 2 * k > len { break; }
                head(out, 1000, 1); out.extend_from_slice(&(k as u32).to_le_bytes()); out.extend_from_slice(&b[i..i + 2 * k]);
                i += 2 * k; *n += 1;
            }
            0 => {
                // 長さが無い (区画の終わり) ときは空の文字を足して止まる。足りないバイトは 0 の字 (JS の b[i] が undefined のとき)
                if i >= len { text(out, 1000, &[]); *n += 1; break; }
                let k = b[i] as usize; i += 3;
                let s: Vec<u8> = (0..k).map(|j| b.get(i + j).copied().unwrap_or(0)).collect();
                text(out, 1000, &s); *n += 1;
                i += k;
            }
            2 => { let v = b.get(i).copied().unwrap_or(0); i += 1; text(out, 1002, if v != 0 { b"}" } else { b"{" }); *n += 1; }
            3 | 5 => {
                if i + 8 > len { break; }
                let mut h: Vec<u8> = Vec::new();
                for k in 0..8 { for c in format!("{:02X}", b[i + k]).bytes() { h.push(c); } }
                let z = h.iter().take(h.len() - 1).take_while(|&&c| c == b'0').count();
                text(out, 1000 + t as i32, &h[z..]); *n += 1;
                i += 8;
            }
            4 => {
                if i >= len { text(out, 1004, &[]); *n += 1; break; }
                let k = b[i] as usize; i += 1 + k; text(out, 1004, &[]); *n += 1;
            }
            10..=13 => {
                let mut cut = false;
                for k in 0..3 { if i + k * 8 + 8 > len { cut = true; break; } num(out, 1000 + t as i32 + k as i32 * 10, f64_at(i + k * 8)); *n += 1; }
                if cut { break; }
                i += 24;
            }
            40..=42 => { if i + 8 > len { break; } num(out, 1000 + t as i32, f64_at(i)); *n += 1; i += 8; }
            70 => { if i + 2 > len { break; } num(out, 1070, i16::from_le_bytes([b[i], b[i + 1]]) as f64); *n += 1; i += 2; }
            71 => { if i + 4 > len { break; } num(out, 1071, i32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as f64); *n += 1; i += 4; }
            _ => break,
        }
    }
}

/// 【追加 0.10962】置いたデータの pos バイト目から len バイトを拡張データの塊 1 つとして項目にする (試験と、塊だけを持つ所のため)。
/// REC 8 = 項目の数。RESULT = 項目 (eed_decode と同じ形)
#[unsafe(no_mangle)]
pub extern "C" fn dwg_eed_decode(pos: f64, len: f64, ver: i32) -> i32 {
    let d = data();
    let (a, e) = (pos as usize, ((pos + len) as usize).min(d.len()));
    let mut out = Vec::new();
    let mut n = 0;
    eed_decode(&d[a.min(e)..e], ver, &mut out, &mut n);
    rec()[8] = n as f64;
    set_result(out);
    0
}

/// オブジェクトを開く (BaseDwgParser.getObjectReaderAndType の読み)。mode: 0 = R13〜R2004 (createObjReader)、1 = R2007、2 = R2010 以降。
/// offset は JS が確かめた 0 以上の整数。REC:
///   1 型 (生の番号)・2 読み手の始まり・3 読み手の終わり・4 読み手の今の位置・5 start (mode 2 は NaN)・6 ds (mode 0 は 0、mode 2 は NaN)
///   7 文字の読み手の有無・8 その始まり・9 終わり・10 ハンドルの読み手の有無・11 始まり・12 終わり
///   13〜17 自己ハンドル (mode 2)・18 拡張データの項目の数 (mode 2 で控えるとき。ほかは -1。中身は RESULT、eed_decode の形)
#[unsafe(no_mangle)]
pub extern "C" fn dwg_obj_open(offset: f64, mode: i32) -> i32 {
    match obj_open(offset as i64, mode) { Ok(()) => 0, Err(e) => e }
}
fn obj_open(offset: i64, mode: i32) -> R<()> {   // dwg_obj_open の中身
    let d = data();
    let (size, mut pos) = object_size(d, offset)?;
    let r = rec();
    r[7] = 0.0; r[10] = 0.0; r[18] = -1.0;
    if mode == 0 {
        let mut b = Bits::new(d, pos * 8, (pos + size) * 8);
        r[1] = b.bs()? as f64;
        r[2] = (pos * 8) as f64; r[3] = ((pos + size) * 8) as f64; r[4] = b.pos as f64; r[5] = (pos * 8) as f64; r[6] = 0.0;
        return Ok(());
    }
    if mode == 1 {
        let (start, end) = (pos * 8, (pos + size) * 8);
        let mut b = Bits::new(d, start, end);
        let t = b.bs()?;
        let ds = b.rl()? as i64;
        r[1] = t as f64; r[2] = start as f64; r[3] = end as f64; r[4] = b.pos as f64; r[5] = start as f64; r[6] = ds as f64;
        // 文字列の流れ (データの終わりの印から)。境界の確かめは TS (mathacad Dwg2007Parser.java の移植) と同じ
        let has_bit = start + ds - 1;
        if has_bit > start && has_bit < end && bit_at(d, has_bit) == 1 {
            let rs_bit = has_bit - 16;
            if rs_bit >= start {
                let mut sz = Bits::new(d, rs_bit, has_bit).urs()? as i64;
                let mut info = 17;
                if sz & 0x8000 != 0 {
                    let hi_bit = rs_bit - 16;
                    if hi_bit >= start {
                        let hi = Bits::new(d, hi_bit, rs_bit).urs()? as i64;
                        sz = (sz & 0x7FFF) | (hi << 15);
                        info += 16;
                    }
                }
                let s_end = start + ds - info;
                let s_start = s_end - sz;
                if s_start >= start && s_start < s_end { r[7] = 1.0; r[8] = s_start as f64; r[9] = s_end as f64; }
            }
        }
        return Ok(());
    }
    // R2010 以降: ハンドルの流れのビット数 (MC、5 バイトまで)。区画の外は undefined → 0 として止まる (TS と同じ)
    let (mut hbits, mut sh): (i32, i32) = (0, 0);
    loop {
        if sh >= 35 { return Err(E_HSTREAM); }
        let b = if pos >= 0 && (pos as usize) < d.len() { d[pos as usize] as i32 } else { 0 };
        pos += 1;
        hbits |= (b & 0x7F).wrapping_shl(sh as u32);
        sh += 7;
        if b & 0x80 == 0 { break; }
    }
    let data_start = pos * 8;
    let bitsize = size * 8 - hbits as i64;
    let h_start = data_start + bitsize;
    let (mut s_start, mut s_end) = (h_start, h_start);
    let hs_bit = h_start - 1;
    if hs_bit >= data_start && bit_at(d, hs_bit) == 1 {
        let rs_bit = hs_bit - 16;
        if rs_bit >= data_start {
            let mut sz = Bits::new(d, rs_bit, hs_bit).urs()? as i64;
            let mut info = 17;
            if sz & 0x8000 != 0 {
                let hi_bit = rs_bit - 16;
                if hi_bit >= data_start {
                    sz = (sz & 0x7FFF) | ((Bits::new(d, hi_bit, rs_bit).urs()? as i64) << 15);
                    info += 16;
                }
            }
            s_end = h_start - info;
            s_start = s_end - sz;
            if s_start < data_start { s_start = s_end; }
        }
    }
    let mut b = Bits::new(d, data_start, s_start);
    let t = b.ot()?;
    let self_h = b.handle()?;
    let mut out = Vec::new();
    let n = read_eed(&mut b, wants_eed(t), 24, &mut out)?;
    r[1] = t as f64; r[2] = data_start as f64; r[3] = s_start as f64; r[4] = b.pos as f64; r[5] = f64::NAN; r[6] = f64::NAN;
    if s_start < s_end { r[7] = 1.0; r[8] = s_start as f64; r[9] = s_end as f64; }
    r[10] = 1.0; r[11] = h_start as f64; r[12] = ((pos + size) * 8) as f64;
    put_h(13, Some(self_h));
    r[18] = n as f64;
    if n > 0 { set_result(out); }
    Ok(())
}

/// 図形の共通の見出し (BaseDwgParser._openEntity の読み)。開いた読み手の位置 pos・終わり end から読む。
/// flags: 1 = 大きさ (ds) は読み済み (R2007 から)、2 = 自己ハンドルと拡張データは読み済み (R2010 から)、4 = 拡張データを控える (MTEXT)。
/// gfx_max は控える代理図形の上限 (CAD_PROXY_GFX_BYTES)。REC:
///   1 読み終えた位置・2 ds (読んだときだけ。読まなければ NaN)・3〜7 自己ハンドル (読んだとき)・8 拡張データの項目の数 (-1 = 控えない)
///   9 代理図形のバイト数 (-1 = 無し)・10 mode・11 反応の数・12 外部辞書なし・13 画層が ByLayer の線種・14 リンクなし・15 色
///   16 実 RGB (NaN = 無し)・17 色見本あり・18 透明度 (NaN = 無し)・19 線種の尺度・20 線種・21 印刷スタイル・22 材質・23 影・24 表示の数
///   25 非表示・26 線幅。RESULT は代理図形のバイトの後に拡張データ (0.10962 から項目。eed_decode の形)
#[unsafe(no_mangle)]
pub extern "C" fn dwg_ent_head(pos: f64, end: f64, ver: i32, flags: i32, gfx_max: f64) -> i32 {
    match ent_head(pos as i64, end as i64, ver, flags, gfx_max) { Ok(()) => 0, Err(e) => e }
}
fn ent_head(pos: i64, end: i64, v: i32, flags: i32, gfx_max: f64) -> R<()> {   // dwg_ent_head の中身
    let mut r = Bits::new(data(), pos, end);
    let o = rec();
    o[2] = f64::NAN; o[3] = -1.0; o[8] = -1.0; o[9] = -1.0;
    if flags & 1 == 0 && v >= 15 { o[2] = r.rl()? as f64; }
    let mut out: Vec<u8> = Vec::new();
    let mut eed = -1;
    if flags & 2 == 0 {
        let h = r.handle()?;
        put_h(3, Some(h));
        eed = read_eed(&mut r, flags & 4 != 0, v, &mut out)?;
    }
    // 代理図形: R2010 から大きさは BLL、その前は RL。上限より大きい・残りが足りないものは読み飛ばす
    let mut gfx_len = -1i64;
    if r.bit()? {
        let g = if v >= 24 { r.bll()? } else { r.rl()? as f64 };
        if g >= 8.0 && g <= gfx_max && r.pos as f64 + g * 8.0 <= r.end as f64 {
            let n = g as i64;
            let mut gb = Vec::with_capacity(n as usize);
            for _ in 0..n { gb.push(r.ub()? as u8); }
            gfx_len = n;
            // 代理図形を先に、拡張データを後に置く
            gb.extend_from_slice(&out);
            out = gb;
        } else { r.skip(g * 8.0); }
    }
    if v <= 14 { o[2] = r.rl()? as f64; }
    let mode = r.bb()?;
    let reac = r.bl()?;
    let xdic_missing = if v >= 18 { r.bit()? } else { false };
    if v >= 27 { r.bit()?; }   // has_ds_data
    let by_layer_lt = if v <= 14 { r.bit()? } else { false };
    let no_links = if v <= 15 { r.bit()? } else { true };
    let col = if v >= 18 { r.enc()? } else { r.bs()? & 0x1FF };
    let lt_scale = r.bd()?;
    let lt_f = if v >= 15 { r.bb()? } else { 0 };
    let pl_f = if v >= 15 { r.bb()? } else { 0 };
    let mat_f = if v >= 21 { r.bb()? } else { 0 };
    let sh_f = if v >= 21 { r.ub()? } else { 0 };
    let mut vis = 0;
    if v >= 24 { for _ in 0..3 { if r.bit()? { vis += 1; } } }
    let invis = r.bs()?;
    let lw = if v >= 15 { r.ub()? } else { 29 };
    o[1] = r.pos as f64;
    o[8] = eed as f64; o[9] = gfx_len as f64;
    o[10] = mode as f64; o[11] = reac as f64; o[12] = xdic_missing as i32 as f64; o[13] = by_layer_lt as i32 as f64; o[14] = no_links as i32 as f64;
    o[15] = col as f64;
    o[16] = if v >= 18 { r.last_rgb.map_or(f64::NAN, |x| x as f64) } else { f64::NAN };
    o[17] = (v >= 18 && r.last_has_book) as i32 as f64;
    o[18] = if v >= 18 { r.last_transp.map_or(f64::NAN, |x| x as f64) } else { f64::NAN };
    o[19] = lt_scale; o[20] = lt_f as f64; o[21] = pl_f as f64; o[22] = mat_f as f64; o[23] = sh_f as f64; o[24] = vis as f64;
    o[25] = invis as f64; o[26] = lw as f64;
    if !out.is_empty() { set_result(out); }
    Ok(())
}

/// 図形の共通のハンドル (BaseDwgParser._commonHandles の読み)。ハンドルの読み手の位置 pos・終わり end から読む。
/// a: [mode, 反応の数, 外部辞書なし, 画層が ByLayer の線種, リンクなし, 色見本あり, 線種, 材質, 影, 印刷スタイル, 表示の数]。REC:
///   1 読み終えた位置 (止まったときは止まった位置)・2 読めた所の印 (1 所有者、2 リンクの所に来た、4 前、8 次、16 色見本、32 全部)
///   3 所有者・8 画層・13 線種 (無ければ code -1)・18 前・23 次・28 色見本 (それぞれ 5 つ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dwg_ent_handles(pos: f64, end: f64, ver: i32, a: *const f64) -> i32 { unsafe {
    let a = std::slice::from_raw_parts(a, 11);
    let mut r = Bits::new(data(), pos as i64, end as i64);
    let res = ent_handles(&mut r, ver, a);
    let o = rec();
    o[1] = r.pos as f64;
    match res { Ok(()) => 0, Err(e) => e }
}}
fn ent_handles(r: &mut Bits, v: i32, a: &[f64]) -> R<()> {   // dwg_ent_handles の中身
    let o = rec();
    let (mode, reac, xdic_missing, by_layer_lt, no_links, has_book) = (a[0] as i32, a[1] as i64, a[2] != 0.0, a[3] != 0.0, a[4] != 0.0, a[5] != 0.0);
    let (lt_f, mat_f, sh_f, pl_f, vis) = (a[6] as i32, a[7] as i32, a[8] as i32, a[9] as i32, a[10] as i64);
    let mut fl = 0;
    o[2] = 0.0;
    for at in [3, 8, 13, 18, 23, 28] { put_h(at, None); }
    if mode == 0 { put_h(3, Some(r.handle()?)); fl |= 1; o[2] = fl as f64; }
    let mut i = 0i64;
    while i < reac { r.handle()?; i += 1; }
    if !xdic_missing { r.handle()?; }
    if v <= 14 {
        put_h(8, Some(r.handle()?));
        if !by_layer_lt { put_h(13, Some(r.handle()?)); }
    }
    if v <= 15 {
        fl |= 2; o[2] = fl as f64;
        if !no_links {
            put_h(18, Some(r.handle()?)); fl |= 4; o[2] = fl as f64;
            put_h(23, Some(r.handle()?)); fl |= 8; o[2] = fl as f64;
        }
    }
    if has_book { put_h(28, Some(r.handle()?)); fl |= 16; o[2] = fl as f64; }
    if v >= 15 {
        put_h(8, Some(r.handle()?));
        if lt_f == 3 { put_h(13, Some(r.handle()?)); }
        if mat_f == 3 { r.handle()?; }
        if v >= 21 && sh_f == 3 { r.handle()?; }
        if pl_f == 3 { r.handle()?; }
        let mut i = 0i64;
        while i < vis { r.handle()?; i += 1; }
    }
    fl |= 32; o[2] = fl as f64;
    Ok(())
}

/// 【追加 0.10891】表のオブジェクトの共通の見出し (BaseDwgParser._objHead の読み、0.10821 までの TypeScript と同じ並び)。
/// flags: 1 = 大きさ (ds) は読み済み、2 = 自己ハンドルと拡張データは読み済み。R13・R14 は自己ハンドルの後に大きさ (RL)、
/// R2004 より前は外部辞書の有無のビットが無い。REC: 1 読み終えた位置 (止まったときも)、2 ds (読んだときだけ。読まなければ NaN)、
/// 3 反応の数、4 外部辞書なし (0 / 1)
#[unsafe(no_mangle)]
pub extern "C" fn dwg_obj_tbl_head(pos: f64, end: f64, ver: i32, flags: i32) -> i32 {
    let mut r = Bits::new(data(), pos as i64, end as i64);
    let st = tbl_head(&mut r, ver, flags).map(|(reac, xdm)| { let o = rec(); o[3] = reac as f64; o[4] = xdm as i32 as f64; });
    rec()[1] = r.pos as f64;
    match st { Ok(()) => 0, Err(e) => e }
}
/// 表の見出しを読み、(反応の数, 外部辞書なし) を返す。読んだ大きさ (ds) は読めた時点で REC[2] に置く (読まなければ NaN)
pub(crate) fn tbl_head(r: &mut Bits, ver: i32, flags: i32) -> R<(i32, bool)> {
    rec()[2] = f64::NAN;
    if flags & 1 == 0 && ver >= 15 { let ds = r.rl()?; rec()[2] = ds as f64; }
    if flags & 2 == 0 {
        r.handle()?;
        let mut eed = r.bs()?;
        while eed > 0 {
            r.handle()?;
            r.skip(eed as f64 * 8.0);
            eed = r.bs()?;
        }
    }
    if ver <= 14 { let ds = r.rl()?; rec()[2] = ds as f64; }
    let reac = r.bl()?;
    let xdm = if ver >= 18 { r.bit()? } else { false };
    if ver >= 27 { r.bit()?; }   // has_ds_data
    Ok((reac, xdm))
}
