// 【追加 DWG を Rust へ 段 1 (0.9851)】DWG のオブジェクトのビット読み (src/cad-engine/dwg-bits.ts の DwgBitReader と同じ振る舞い)。
// 計画: /mnt/project-files/dwg-bits-wasm-plan/ の改訂 3 (読みは Rust だけ、TS は物を作るだけ)。
// 位置はビットで数え、JS の数と同じに扱えるよう i64 で持つ (区画の外・負の位置へ動くこともある)。止まり方も TS と同じ:
//   1 ビット読み … 位置が終わり以上か負なら E_END (位置は動かさない)
//   8 ビット読み … 位置が負か、8 ビット先が終わりを越えるなら E_END (位置は動かさない)
//   読み飛ばし (skip) … 確かめずに動かす
// 数の型も JS と同じにする (RL は符号つき 32 ビット、BS の 0 番は符号つき 16 ビット、BLL は f64 に足し込む)。

/// DWG の記録が区画の終わりを越えています
pub(crate) const E_END: i32 = 1;
/// MC: 継続バイトが多すぎます (段 2 から使う)
#[allow(dead_code)]
pub(crate) const E_MC: i32 = 2;
/// DWG のオブジェクトの大きさの記録が正しくありません
pub(crate) const E_SIZE: i32 = 3;
/// DWG のオブジェクトの位置がオブジェクトの区画の外です
pub(crate) const E_OUTSIDE: i32 = 4;
/// DWG のオブジェクトのハンドルの流れの大きさの記録が正しくありません
pub(crate) const E_HSTREAM: i32 = 5;

/// 【追加 0.9921】LWPOLYLINE の件数が大きすぎます (JS は RangeError にする)
pub(crate) const E_LWPL_COUNT: i32 = 6;
/// 【追加 0.10642】SPLINE の件数が大きすぎます (JS は RangeError にする)
pub(crate) const E_SPL_COUNT: i32 = 7;
/// 【追加 0.10721】MULTILEADER の数が正しくありません (JS は RangeError にし、数は REC 40)
pub(crate) const E_ML_COUNT: i32 = 8;
/// 【追加 0.10722】HATCH: 〜の数が正しくない (JS は RangeError にし、数は REC 40、何の数かは REC 41)
pub(crate) const E_HATCH_COUNT: i32 = 9;
/// 【追加 0.10722】HATCH: 辺の種類が正しくない (JS は RangeError にし、種類は REC 40)
pub(crate) const E_HATCH_EDGE: i32 = 10;
/// 【追加 0.10821】R2018 の複数行の属性の注釈の尺度の版が 10 を越える (RangeError)
pub(crate) const E_ATT_SCALE: i32 = 11;
/// 【追加 0.10821】R2018 の複数行の属性の段の数が範囲の外 (RangeError、REC 42 = その数)
pub(crate) const E_ATT_COLS: i32 = 12;
/// 【追加 0.10952】図形の中の ACIS (版 1) の長さの合計が上限を越える (RangeError)
pub(crate) const E_ACIS_BIG: i32 = 13;
/// 【追加 0.11002】HATCH のスプラインの辺の次数が制御点の数以上で、制御点の外を見た (0.11001 までの JS の splineEdgePoints の TypeError と同じ文にする)
pub(crate) const E_SPL_CTRL: i32 = 14;

pub(crate) type R<T> = Result<T, i32>;   // 読みの結果 (だめなら誤り i32)

/// ハンドルの参照 (readHandle の結果)。offset は 15 バイト (120 ビット) まで
#[derive(Clone, Copy, Default)]
pub(crate) struct HRef { pub code: i32, pub offset: u128 }

/// JS の `x >> 3` などのための ToInt32 (整数の値だけを扱う。2^31 以上は回り込む)
#[inline]
pub(crate) fn js_i32(x: i64) -> i32 { x as i32 }

/// データの bit 番目のビット (JS の `(d[bit >> 3] >> (7 - (bit & 7))) & 1`。配列の外は undefined → 0)
#[inline]
pub(crate) fn bit_at(d: &[u8], bit: i64) -> u32 {
    let i = js_i32(bit) >> 3;
    if i < 0 { return 0; }
    match d.get(i as usize) { Some(&b) => ((b as u32) >> (7 - (js_i32(bit) & 7) as u32)) & 1, None => 0 }
}

pub(crate) struct Bits<'a> {   // DWG のビットの流れの読み手 (pos・end はビットの位置。last_… は直前に読んだ色)
    pub d: &'a [u8],
    pub pos: i64,
    pub end: i64,
    pub last_rgb: Option<i32>,
    pub last_transp: Option<i32>,
    pub last_has_book: bool,
}

impl<'a> Bits<'a> {
    /// new DwgBitReader(data, startBit, endBit)。終わりはデータの長さを超えない
    pub fn new(d: &'a [u8], start: i64, end: i64) -> Self {
        let len8 = d.len() as i64 * 8;
        Bits { d, pos: start, end: if end < len8 { end } else { len8 }, last_rgb: None, last_transp: None, last_has_book: false }
    }
    #[inline]
    pub fn bit(&mut self) -> R<bool> {   // ビットを 1 つ読む (範囲外はエラー)
        let p = self.pos;
        if p >= self.end || p < 0 { return Err(E_END); }
        let b = (self.d[(p >> 3) as usize] >> (7 - (p & 7))) & 1;
        self.pos = p + 1;
        Ok(b == 1)
    }
    /// readBits(n) (JS の 32 ビットの左シフト)
    #[inline]
    pub fn bits(&mut self, n: u32) -> R<i32> {
        let mut r: i32 = 0;
        for _ in 0..n { r = (r.wrapping_shl(1)) | (self.bit()? as i32); }
        Ok(r)
    }
    #[inline]
    pub fn ub(&mut self) -> R<i32> {   // 8 ビット (ビット位置が途中でもよい) を読む
        let p = self.pos;
        if p < 0 || p + 8 > self.end { return Err(E_END); }
        let i = (p >> 3) as usize;
        let s = (p & 7) as u32;
        self.pos = p + 8;
        if s == 0 { return Ok(self.d[i] as i32); }
        // p + 8 <= end <= 長さ × 8 なので、s > 0 のとき d[i + 1] はある
        Ok((((self.d[i] as i32) << s) | ((self.d[i + 1] as i32) >> (8 - s))) & 0xFF)
    }
    #[inline]
    pub fn rs(&mut self) -> R<i32> { let v = self.ub()? | (self.ub()? << 8); Ok(if v >= 0x8000 { v - 0x10000 } else { v }) }   // 符号つき 16 ビットを読む
    #[inline]
    pub fn urs(&mut self) -> R<i32> { Ok(self.ub()? | (self.ub()? << 8)) }   // 符号なし 16 ビットを読む
    #[inline]
    pub fn rl(&mut self) -> R<i32> {   // 符号つき 32 ビットを読む
        let a = self.ub()?; let b = self.ub()?; let c = self.ub()?; let d = self.ub()?;
        Ok(a | (b << 8) | (c << 16) | d.wrapping_shl(24))
    }
    #[inline]
    pub fn rd(&mut self) -> R<f64> {   // 64 ビット浮動小数を読む
        let mut b = [0u8; 8];
        for x in b.iter_mut() { *x = self.ub()? as u8; }
        Ok(f64::from_le_bytes(b))
    }
    #[inline]
    pub fn bb(&mut self) -> R<i32> { self.bits(2) }   // 2 ビットを読む
    #[inline]
    pub fn bs(&mut self) -> R<i32> {   // ビット短整数 (BS) を読む (0=16 ビット・1=8 ビット・2=0・3=256)
        Ok(match self.bits(2)? { 0 => self.rs()?, 1 => self.ub()?, 2 => 0, _ => 256 })
    }
    #[inline]
    pub fn bl(&mut self) -> R<i32> {   // ビット長整数 (BL) を読む (0=32 ビット・1=8 ビット・それ以外=0)
        Ok(match self.bits(2)? { 0 => self.rl()?, 1 => self.ub()?, _ => 0 })
    }
    #[inline]
    pub fn bd(&mut self) -> R<f64> {   // ビット倍精度 (BD) を読む (0=64 ビット・1=1.0・それ以外=0.0)
        Ok(match self.bits(2)? { 0 => self.rd()?, 1 => 1.0, _ => 0.0 })
    }
    /// BLL: 長さは 3 ビットの数、値は f64 に足し込む (JS と同じ丸め)
    pub fn bll(&mut self) -> R<f64> {
        let n = self.bits(3)?;
        let (mut r, mut mul) = (0f64, 1f64);
        for _ in 0..n { r += self.ub()? as f64 * mul; mul *= 256.0; }
        Ok(r)
    }
    #[inline]
    pub fn ot(&mut self) -> R<i32> {   // オブジェクトの種類 (OT) を読む
        Ok(match self.bits(2)? { 0 => self.ub()?, 1 => self.ub()? + 0x1F0, _ => self.urs()? })
    }
    pub fn handle(&mut self) -> R<HRef> {   // ハンドル参照 (コードと値) を読む
        let code = self.bits(4)?;
        let counter = self.bits(4)?;
        let mut off: u128 = 0;
        for _ in 0..counter { off = off * 256 + self.ub()? as u128; }
        Ok(HRef { code, offset: off })
    }
    /// readText の読み進め (文字にはしない。長さ 0 以下なら読まない)
    pub fn skip_text(&mut self) -> R<()> {
        let n = self.bs()?;
        for _ in 0..n.max(0) { self.ub()?; }
        Ok(())
    }
    /// readENC (R2004 から)。色の番号を返し、実 RGB・透明度・色見本の有無を控える
    pub fn enc(&mut self) -> R<i32> {
        let c = self.bs()?;
        self.last_rgb = None;
        self.last_has_book = c & 0x4000 != 0;
        if c & 0x4000 == 0 && c & 0x8000 != 0 { self.last_rgb = Some(self.bl()? & 0xFFFFFF); }
        if c & 0x2000 != 0 { self.last_transp = Some(self.bl()?); }
        if c & 0x4100 == 0x4100 { self.skip_text()?; }
        if c & 0x4200 == 0x4200 { self.skip_text()?; }
        Ok(c & 0x1FF)
    }
    /// 【追加 0.9871】DD: 既定の値つきの実数 (readDD)。1 は下の 4 バイト、2 は下の 6 バイトを入れ替える (並びは Java 版と同じ)
    pub fn dd(&mut self, def: f64) -> R<f64> {
        match self.bits(2)? {
            0 => Ok(def),
            3 => self.rd(),
            1 => {
                let mut v = def.to_bits() & !0xFFFF_FFFFu64;
                for i in 0..4 { v |= (self.ub()? as u64) << (8 * i); }
                Ok(f64::from_bits(v))
            }
            _ => {
                let mut b = [0u64; 6];
                for x in b.iter_mut() { *x = self.ub()? as u64; }
                let low = (b[1] << 40) | (b[0] << 32) | (b[5] << 24) | (b[4] << 16) | (b[3] << 8) | b[2];
                Ok(f64::from_bits(low | (def.to_bits() & 0xFFFF_0000_0000_0000)))
            }
        }
    }
    /// 【追加 0.9871】3BD
    #[inline]
    pub fn bd3(&mut self) -> R<[f64; 3]> { Ok([self.bd()?, self.bd()?, self.bd()?]) }
    /// 【追加 0.9871】2RD
    #[inline]
    pub fn rd2(&mut self) -> R<[f64; 2]> { Ok([self.rd()?, self.rd()?]) }
    /// 【追加 0.9871】BE: 押し出しの向き (R14 までは 3BD、R2000 からは 1 ビットで 0,0,1)
    pub fn be(&mut self, pre: bool) -> R<[f64; 3]> {
        if pre { return self.bd3(); }
        if self.bit()? { Ok([0.0, 0.0, 1.0]) } else { self.bd3() }
    }
    /// 【追加 0.9871】BT: 厚さ (R14 までは BD、R2000 からは 1 ビットで 0)
    pub fn bt(&mut self, pre: bool) -> R<f64> {
        if pre { return self.bd(); }
        if self.bit()? { Ok(0.0) } else { self.bd() }
    }
    /// 【追加 0.9924】readText のバイト (長さ BS、0 以下なら空)。文字にするのは JS (TextDecoder)。out に足し、(始まり, 長さ) を返す
    pub fn text_raw(&mut self, out: &mut Vec<u8>) -> R<(usize, usize)> {
        let n = self.bs()?;
        let at = out.len();
        for _ in 0..n.max(0) { let b = self.ub()?; out.push(b as u8); }
        Ok((at, out.len() - at))
    }
    /// 【追加 0.9924】readTU のバイト (字数 BS、0 以下なら空。1 字 2 バイト、UTF-16LE)
    pub fn tu_raw(&mut self, out: &mut Vec<u8>) -> R<(usize, usize)> {
        let n = self.bs()?;
        let at = out.len();
        for _ in 0..n.max(0) { let a = self.ub()?; let b = self.ub()?; out.push(a as u8); out.push(b as u8); }
        Ok((at, out.len() - at))
    }
    /// skip(n) (確かめない)。JS の数で表せないほど遠くへ動くときは、次の読みが必ず止まる所へ置く
    #[inline]
    pub fn skip(&mut self, n: f64) {
        let p = self.pos as f64 + n;
        self.pos = if p >= 4.0e18 { i64::MAX / 2 } else if p <= -4.0e18 { i64::MIN / 2 } else { p as i64 };
    }
}

/// DwgHelpers.objectSize: オブジェクトの大きさ (MS、3 語まで) と本体の始まりのバイト位置
pub(crate) fn object_size(u: &[u8], mut pos: i64) -> R<(i64, i64)> {
    let (mut size, mut mul) = (0i64, 1i64);
    for k in 0.. {
        if k >= 3 { return Err(E_SIZE); }
        if !(pos >= 0 && pos + 2 <= u.len() as i64) { return Err(E_OUTSIDE); }
        let w = u[pos as usize] as i64 | ((u[pos as usize + 1] as i64) << 8);
        pos += 2;
        size += (w & 0x7FFF) * mul;
        mul *= 0x8000;
        if w & 0x8000 == 0 { return Ok((size, pos)); }
    }
    unreachable!()
}
