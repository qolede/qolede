// 【追加 0.6961】Jw_cad の JWW・JWS の読み取りのうち、バイトをなめる所 (src/cad-engine/jww.ts の JwwBinaryReader の読み)。
// 作者の方針「速さが同等なら Rust/WebAssembly にする」による (処理全般の WASM 化 4)。
// JWW は MFC の CArchive の書き方で、どこを何として読むかは前に読んだ値で決まる (版・クラスの印・線種 100 の点・線色 10 のソリッドなど)。
// ここは jww.ts と同じ順に読み進め、読んだ値を「テープ」(鍵 = 位置 × 8 + 種類 の u32 の並びと、値の f64 の並び) にして返す。
// jww.ts の読み手はテープの次の組が今の位置と種類に合えばその値を使い、合わなければ以後はファイルから読む (どこで食い違っても結果は同じ)。
// 図形・レイヤ・色・文字 (CP932・UTF-8) を作るのはこれまでどおり TypeScript。
//   jww_tape(mode 0): 見出し (JwwReader.readHeader の並び)
//   jww_tape(mode 1): 図形の一覧 (start から count 個) → 部分図の一覧 → 同梱画像の一覧 (JwwReader.readBody・parseBlockDefinitions・readImageList)
//   jww_first_class: 図形のクラスの印 (FF FF・スキーマ・名前) を前から探し、一番前の位置 (JwwBinaryReader.findMfcClassTag を 7 つの名前で)
// 種類: 1 = BYTE、2 = WORD、3 = DWORD (符号つき)、4 = 実数。

use crate::bytes;
use std::collections::HashMap;

const KINDS: [&[u8]; 7] = [b"CDataSen", b"CDataMoji", b"CDataEnko", b"CDataTen", b"CDataBlock", b"CDataSolid", b"CDataSunpou"];
const IMAGE_ENTRIES: u32 = 10000;   // jww.ts の JWW_IMAGE_ENTRIES と同じ

struct T<'a> { b: &'a [u8], pos: usize, keys: Vec<u32>, vals: Vec<f64> }   // 読み手 (keys・vals がテープ)
type R<V> = Result<V, ()>;   // 失敗 = ファイルの終わり・壊れ (テープはそこまで)

impl<'a> T<'a> {
    fn need(&self, n: usize) -> R<()> { if self.pos + n > self.b.len() { Err(()) } else { Ok(()) } }
    fn put(&mut self, kind: u8, v: f64) { self.keys.push((self.pos * 8 + kind as usize) as u32); self.vals.push(v); }
    fn u8(&mut self) -> R<u32> { self.need(1)?; let v = self.b[self.pos] as u32; self.put(1, v as f64); self.pos += 1; Ok(v) }
    fn u16(&mut self) -> R<u32> { self.need(2)?; let v = u16::from_le_bytes([self.b[self.pos], self.b[self.pos + 1]]) as u32; self.put(2, v as f64); self.pos += 2; Ok(v) }
    fn i32(&mut self) -> R<i32> {
        self.need(4)?;
        let p = self.pos;
        let v = i32::from_le_bytes([self.b[p], self.b[p + 1], self.b[p + 2], self.b[p + 3]]);
        self.put(3, v as f64);
        self.pos += 4;
        Ok(v)
    }
    fn f64(&mut self) -> R<f64> {
        self.need(8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(&self.b[self.pos..self.pos + 8]);
        let v = f64::from_le_bytes(a);
        self.put(4, v);
        self.pos += 8;
        Ok(v)
    }
    fn skip(&mut self, n: usize) -> R<()> { self.need(n)?; self.pos += n; Ok(()) }   // readBytes (テープには載せない)
    fn remaining(&self) -> usize { self.b.len().saturating_sub(self.pos) }
    /// readCString (長さの規則は MFC の AfxReadStringLength。中身は TypeScript が位置から読む)
    fn cstring(&mut self) -> R<()> {
        let mut unicode = false;
        let mut len = self.u8()? as u64;
        if len == 0xFF {
            let mut word: i64 = self.u16()? as i64;
            if word == 0xFFFE {
                unicode = true;
                len = self.u8()? as u64;
                word = if len == 0xFF { self.u16()? as i64 } else { -1 };
            }
            if word >= 0 { len = if word == 0xFFFF { self.i32()? as u32 as u64 } else { word as u64 }; }
        }
        if len == 0 { return Ok(()); }
        let byte_len = if unicode { len * 2 } else { len };
        if byte_len > self.remaining() as u64 { return Err(()); }
        self.skip(byte_len as usize)
    }
    /// readCount (WORD、0xFFFF なら DWORD)
    fn count(&mut self) -> R<u32> { let w = self.u16()?; if w == 0xFFFF { Ok(self.i32()? as u32) } else { Ok(w) } }
}

/// クラスの番号の表 (MfcClassTracker)。名前は KINDS の番号、CDataList は 7、ほかは 8
struct Mfc { count: u32, at: HashMap<u32, u8> }
const LIST: u8 = 7;
const OTHER: u8 = 8;
const EMPTY: u8 = 255;   // 空のオブジェクト

/// readMfcClassTag。クラスの番号 (EMPTY は空のオブジェクト)。覚えていない番号・既出の参照は失敗
fn class_tag(t: &mut T, mfc: &mut Mfc) -> R<u8> {
    let tag = t.u16()?;
    if tag == 0xFFFF {
        t.u16()?;
        let n = t.u16()? as usize;
        t.need(n)?;
        let name = &t.b[t.pos..t.pos + n];
        let k = KINDS.iter().position(|x| *x == name).map(|i| i as u8).unwrap_or(if name == b"CDataList" { LIST } else { OTHER });
        t.pos += n;
        mfc.at.insert(mfc.count, k);
        mfc.count += 2;   // registerClass と registerObject
        return Ok(k);
    }
    let big: u32 = if tag == 0x7FFF { t.i32()? as u32 } else { ((tag & 0x8000) << 16) | (tag & 0x7FFF) };
    if big & 0x8000_0000 != 0 {
        let pid = big & 0x7FFF_FFFF;
        if pid == 0 { return Ok(EMPTY); }
        let k = *mfc.at.get(&pid).ok_or(())?;
        mfc.count += 1;
        return Ok(k);
    }
    if big == 0 { return Ok(EMPTY); }
    Err(())
}

/// readCDataBase。(線種の BYTE, 線色の WORD)
fn base(t: &mut T, version: i32) -> R<(u32, u32)> {
    t.i32()?;
    let style = t.u8()?;
    let color = t.u16()?;
    if version >= 351 { t.u16()?; }
    t.u16()?; t.u16()?; t.u16()?;
    Ok((style, color))
}
fn sen(t: &mut T, v: i32) -> R<()> { base(t, v)?; for _ in 0..4 { t.f64()?; } Ok(()) }
fn moji(t: &mut T, v: i32) -> R<()> {
    base(t, v)?;
    for _ in 0..4 { t.f64()?; }
    t.i32()?;
    for _ in 0..4 { t.f64()?; }
    t.cstring()?;
    t.cstring()
}
fn ten(t: &mut T, v: i32) -> R<()> {
    let (style, _) = base(t, v)?;
    t.f64()?; t.f64()?; t.i32()?;
    if style == 100 { t.i32()?; t.f64()?; t.f64()?; }
    Ok(())
}
/// parseEntityInto
fn entity(t: &mut T, k: u8, v: i32) -> R<()> {
    match k {
        0 => sen(t, v),
        1 => moji(t, v),
        2 => { base(t, v)?; for _ in 0..7 { t.f64()?; } t.i32()?; Ok(()) }   // CDataEnko
        3 => ten(t, v),
        4 => { base(t, v)?; for _ in 0..5 { t.f64()?; } t.i32()?; Ok(()) }   // CDataBlock
        5 => { let (_, color) = base(t, v)?; for _ in 0..8 { t.f64()?; } if color == 10 { t.i32()?; } Ok(()) }   // CDataSolid
        6 => {   // CDataSunpou
            base(t, v)?;
            sen(t, v)?;
            moji(t, v)?;
            if v >= 420 {
                t.u16()?;
                sen(t, v)?; sen(t, v)?;
                for _ in 0..4 { ten(t, v)?; }
            }
            Ok(())
        }
        _ => Err(()),
    }
}

/// readBody の図形の一覧・parseBlockDefinitions・readImageList の並び
fn body(t: &mut T, version: i32, n: u32) {
    let mut mfc = Mfc { count: 1, at: HashMap::new() };
    let mut list_done = true;
    for _ in 0..n {
        let k = match class_tag(t, &mut mfc) { Ok(k) => k, Err(()) => { list_done = false; break; } };
        if k == EMPTY { continue; }
        if entity(t, k, version).is_err() { list_done = false; break; }
    }
    let blocks_done = blocks(t, &mut mfc, version).unwrap_or(false);
    if version >= 700 && list_done && blocks_done { let _ = images(t); }
}
fn blocks(t: &mut T, mfc: &mut Mfc, version: i32) -> R<bool> {
    if t.remaining() < 2 { return Ok(false); }
    let b_cnt = t.count()?;
    if b_cnt > 0 && b_cnt < 0xFFFF && t.remaining() >= 4 && u32::from_le_bytes([t.b[t.pos], t.b[t.pos + 1], t.b[t.pos + 2], t.b[t.pos + 3]]) == 0xFFFF_0000 { t.pos += 2; }
    for _ in 0..b_cnt {
        let k = class_tag(t, mfc)?;
        if k == EMPTY { continue; }
        if k != LIST { return Ok(false); }
        base(t, version)?;
        t.i32()?; t.i32()?; t.i32()?;
        t.cstring()?;
        let n = t.count()?;
        for _ in 0..n {
            let c = class_tag(t, mfc)?;
            if c == EMPTY { continue; }
            if entity(t, c, version).is_err() { return Ok(false); }
        }
    }
    Ok(true)
}
fn images(t: &mut T) -> R<()> {
    if t.remaining() < 4 { return Ok(()); }
    let n = t.i32()? as u32;
    if n > IMAGE_ENTRIES { return Err(()); }
    for _ in 0..n {
        t.cstring()?;
        let size = t.i32()? as u32 as usize;
        t.skip(size)?;
    }
    Ok(())
}

/// readHeader の並び (値で並びが変わる所は jww.ts と同じに決める)
fn header(t: &mut T) -> R<()> {
    t.pos = 8;
    let ver = t.i32()?;
    t.cstring()?;
    t.i32()?; t.i32()?;
    t.pos += 16 * 148;   // setPosition (読まずに進める)
    for _ in 0..20 { t.i32()?; }
    t.i32()?;
    for _ in 0..3 { t.f64()?; }
    t.i32()?; t.i32()?;
    for _ in 0..5 { t.f64()?; }
    for _ in 0..(16 * 16 + 16) { t.cstring()?; }
    t.f64()?; t.f64()?; t.i32()?; t.f64()?;
    if ver >= 300 { t.f64()?; t.f64()?; }
    t.i32()?;
    for _ in 0..2 { t.f64()?; t.f64()?; t.f64()?; }
    if ver >= 300 { for _ in 0..8 { t.f64()?; t.f64()?; t.f64()?; t.i32()?; } } else { for _ in 0..4 { t.f64()?; t.f64()?; t.f64()?; } }
    if ver >= 300 { for _ in 0..3 { t.f64()?; } t.i32()?; for _ in 0..3 { t.f64()?; } t.i32()?; }
    for _ in 0..11 { t.f64()?; }
    let ok = |c: i32| (c as u32) <= 0xFF_FFFF;
    for _ in 0..=9 { let c = t.i32()?; t.i32()?; if !ok(c) { return Ok(()); } }
    let pattern = |t: &mut T| -> R<i32> { t.i32()?; let unit = t.i32()?; t.i32()?; t.i32()?; Ok(unit) };
    for _ in 0..=9 { t.i32()?; t.i32()?; t.f64()?; }
    let mut plausible = true;
    for _ in 0..8 { let u = pattern(t)?; if !(1..=32).contains(&u) { plausible = false; } }
    for _ in 0..5 { for _ in 0..5 { t.i32()?; } }
    for _ in 0..4 { let u = pattern(t)?; if !(1..=32).contains(&u) { plausible = false; } }
    let _ = plausible;
    for _ in 0..11 { t.i32()?; }
    if ver >= 420 {
        for _ in 0..5 { t.i32()?; }
        for _ in 0..9 { t.f64()?; }
        t.i32()?; t.i32()?;
        for _ in 0..=256 { let c = t.i32()?; t.i32()?; if !ok(c) { return Ok(()); } }
        for _ in 0..=256 { t.cstring()?; t.i32()?; t.i32()?; t.f64()?; }
        for _ in 0..33 { pattern(t)?; }
        for _ in 0..33 {
            t.cstring()?;
            let segs = t.i32()?;
            let mut bad = segs > 10;
            for _ in 0..10 { let v = t.f64()?; if !v.is_finite() || v < 0.0 { bad = true; } }
            if bad { return Err(()); }
        }
    }
    Ok(())
}

static mut KEYS: Vec<u32> = Vec::new();   // 最後に作ったテープ (jww_keys_ptr・jww_vals_ptr・jww_tape_len で読み、jww_tape_free で放す)
static mut VALS: Vec<f64> = Vec::new();

/// テープを作る (mode 0 = 見出し、1 = 図形・部分図・画像)。返す値は mode 0 なら jww_first_class (同じファイルを 2 度置かないため)、1 なら 0。
/// 鍵が u32 に収まる 512 MB までのファイルだけ (それより大きければ空のテープ)
#[no_mangle]
pub unsafe extern "C" fn jww_tape(p: *const u8, n: usize, mode: u32, start: usize, version: i32, count: u32) -> f64 {
    let b = bytes(p, n);
    let cap = if mode == 0 { 4096 } else { n / 6 };
    let mut t = T { b, pos: start.min(n), keys: Vec::with_capacity(cap), vals: Vec::with_capacity(cap) };
    if n < (1 << 29) { if mode == 0 { let _ = header(&mut t); } else { body(&mut t, version, count); } }
    KEYS = t.keys;
    VALS = t.vals;
    if mode == 0 { jww_first_class(p, n) } else { 0.0 }
}
#[no_mangle]
pub unsafe extern "C" fn jww_keys_ptr() -> *const u32 { (*std::ptr::addr_of!(KEYS)).as_ptr() }   // テープの鍵の先頭
#[no_mangle]
pub unsafe extern "C" fn jww_vals_ptr() -> *const f64 { (*std::ptr::addr_of!(VALS)).as_ptr() }   // テープの値の先頭
#[no_mangle]
pub unsafe extern "C" fn jww_tape_len() -> usize { (*std::ptr::addr_of!(KEYS)).len() }   // テープの組の数
#[no_mangle]
pub unsafe extern "C" fn jww_tape_free() { KEYS = Vec::new(); VALS = Vec::new(); }   // テープを放す (JS が写し終えたら呼ぶ)

/// findMfcClassTag を 7 つの名前で呼んで一番前 (0 より後ろ) の位置。無ければ -1
#[no_mangle]
pub unsafe extern "C" fn jww_first_class(p: *const u8, n: usize) -> f64 {
    let b = bytes(p, n);
    let mut best: i64 = -1;
    for name in KINDS.iter() {
        let limit = n as i64 - 6 - name.len() as i64;
        let mut found: i64 = -1;
        let mut i: i64 = 0;
        while i < limit {
            let u = i as usize;
            if b[u] == 0xFF && b[u + 1] == 0xFF && u16::from_le_bytes([b[u + 4], b[u + 5]]) as usize == name.len() && &b[u + 6..u + 6 + name.len()] == *name { found = i; break; }
            i += 1;
        }
        if found > 0 && (best == -1 || found < best) { best = found; }
    }
    best as f64
}
