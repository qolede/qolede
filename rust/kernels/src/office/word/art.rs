// 【追加 0.9834】Word 97-2003・6.0/95 の図と浮動する図形 (OfficeArt) を読む。
// 0.9833 までの TypeScript (src/office-core/word/reader.ts の docPicture・artWalk・inflateZlibBytes と doc-art.ts の readDocShapes、
// office-core/common/dib.ts の dibToBmp) は tests/unit/ref/doc-ts.ts・doc-art-ts.ts に凍結し、試験 wasm-kernels-9834 で突き合わせる。
// JS は返った数と文字から物 (画像の URL・図形) を組むだけ。EMF・WMF を SVG にする所 (一太郎の部品) は JS のまま
use crate::{bytes, set_result};

fn u16le(d: &[u8], p: usize) -> u32 { d[p] as u32 | (d[p + 1] as u32) << 8 }   // 位置 p の 16 ビット整数 (リトルエンディアン)
fn u32le(d: &[u8], p: usize) -> u32 { u16le(d, p) | u16le(d, p + 2) << 16 }   // 位置 p の 32 ビット整数 (リトルエンディアン)
fn i16le(d: &[u8], p: usize) -> i32 { u16le(d, p) as u16 as i16 as i32 }   // 位置 p の符号つき 16 ビット整数 (リトルエンディアン)
fn i32le(d: &[u8], p: usize) -> i32 { u32le(d, p) as i32 }   // 位置 p の 32 ビットの符号つきの数 (下位が先)
/// JS の Math.round (端数 0.5 は大きい方へ)
use crate::base::jsnum::js_round;   // 【変更 0.9838】JS の Math.round は jsnum.rs (1 か所)

/// DIB (BMP のファイルの頭が無い画像) に BMP の頭 14 バイトを付ける。40 バイトより短ければそのまま
pub(crate) fn dib_bmp(dib: &[u8]) -> Vec<u8> {
    if dib.len() < 40 { return dib.to_vec(); }
    let hs = u32le(dib, 0) as u64;
    let bits = u16le(dib, 14);
    let comp = u32le(dib, 16);
    let mut pal = u32le(dib, 32) as u64;
    if pal == 0 && bits <= 8 { pal = 1u64 << bits; }
    let off = (14 + hs + pal * 4 + if comp == 3 && hs == 40 { 12 } else { 0 }) as u32;   // JS の setUint32 と同じく 32 ビットに切る
    let n = (14 + dib.len()) as u32;
    let mut out = Vec::with_capacity(14 + dib.len());
    out.extend_from_slice(&[0x42, 0x4D]);
    out.extend_from_slice(&n.to_le_bytes());
    out.extend_from_slice(&[0, 0, 0, 0]);
    out.extend_from_slice(&off.to_le_bytes());
    out.extend_from_slice(dib);
    out
}

/// zlib の形の Deflate を展開する (ブラウザの DecompressionStream('deflate') と同じく、頭・Adler-32 の誤りと後ろの余りは壊れ)。
/// cap を超えたら None
pub(crate) fn zlib(src: &[u8], cap: usize) -> Option<Vec<u8>> {
    if src.len() < 2 { return None; }
    let (cmf, flg) = (src[0] as u32, src[1] as u32);
    if cmf & 0x0F != 8 || cmf >> 4 > 7 || (cmf << 8 | flg) % 31 != 0 || flg & 0x20 != 0 { return None; }
    let Ok((out, used)) = crate::codec::inflate::run(src, 2, &[], cap) else { return None; };
    let tail = 2 + used;
    if tail + 4 != src.len() { return None; }
    let (mut a, mut b) = (1u32, 0u32);
    for &x in &out { a = (a + x as u32) % 65521; b = (b + a) % 65521; }
    if (b << 16 | a) != u32::from_be_bytes([src[tail], src[tail + 1], src[tail + 2], src[tail + 3]]) { return None; }
    Some(out)
}

/// 見つけた図。Meta = EMF・WMF の中身 (範囲・圧縮の印・展開後の大きさ・0.01 mm の幅と高さ)、Label = 札 (描けない形)、
/// Bytes = 画像のバイト (範囲と DIB か)
enum Blip { Meta { emf: bool, s: usize, e: usize, comp: u8, size: u32, w: f64, h: f64 }, Label { emf: bool }, Bytes { s: usize, e: usize, dib: bool } }

/// 【追加 0.11931】OfficeArt の記録の長さ (見出し s の 4 バイト目から)。流れの長さまでにする: 壊れた長さをそのまま足すと 32 ビットであふれて
/// 位置が後ろへ戻り、同じ記録を回り続けた。どの範囲の終わりも流れの長さ以下なので、範囲の求まり方は変わらない
fn rec_len(d: &[u8], s: usize) -> usize { (u32le(d, s + 4) as usize).min(d.len()) }

/// OfficeArt の記録を s から e まで見て、最初の図 (BLIP) を探す (入れ物と BSE の中にも入る。深さ 8 まで)
fn art_walk(d: &[u8], mut s: usize, e: usize, depth: u32) -> Option<Blip> {
    while s + 8 <= e && depth < 8 {
        let vi = u16le(d, s);
        let ty = u16le(d, s + 2);
        let len = rec_len(d, s);
        let body = s + 8;
        let bend = e.min(body + len);
        if vi & 0xF == 0xF {
            if let Some(r) = art_walk(d, body, bend, depth + 1) { return Some(r); }
        } else if ty == 0xF007 {
            // BSE: 36 バイトと名前の後に BLIP (名前の長さのバイトがファイルの外なら探さない)
            if body + 33 < d.len() && let Some(r) = art_walk(d, body + 36 + d[body + 33] as usize, bend, depth + 1) { return Some(r); }
        } else if (0xF018..=0xF117).contains(&ty) {
            let inst = vi >> 4;
            if ty == 0xF01A || ty == 0xF01B {
                let emf = ty == 0xF01A;
                let h = body + 16 + if inst == (if emf { 0x3D5 } else { 0x217 }) { 16 } else { 0 };
                if h + 34 > bend { return Some(Blip::Label { emf }); }
                let cb = u32le(d, h + 28) as usize;
                let ds = h + 34;
                return Some(Blip::Meta { emf, s: ds, e: bend.min(ds.saturating_add(cb)).max(ds), comp: d[h + 32], size: u32le(d, h),
                    w: js_round(i32le(d, h + 20) as f64 / 360.0), h: js_round(i32le(d, h + 24) as f64 / 360.0) });
            }
            if ty == 0xF01C { return Some(Blip::Label { emf: false }); }
            let two = match ty { 0xF01D | 0xF02A => inst == 0x46B || inst == 0x6E3, 0xF01E => inst == 0x6E1, 0xF01F => inst == 0x7A9, 0xF029 => inst == 0x6E5, _ => false };
            let q = body + 16 + if two { 16 } else { 0 } + 1;
            let end = bend.min(d.len());
            return Some(Blip::Bytes { s: q.min(end), e: end, dib: ty == 0xF01F });
        }
        s = bend;
    }
    None
}

/// 図のバイトの在りか。Own = 作ったバイト (展開・BMP の頭)、At = 渡されたバイトの範囲 (写さずに JS が元から切る)
enum Got { Own(Vec<u8>), At(usize, usize) }
impl Got {
    /// out に [在りか (0 = RESULT・1 = 渡したバイト), 位置, 長さ] を足し、Own なら blob に足す
    fn put(self, base: usize, out: &mut Vec<f64>, blob: &mut Vec<u8>) {
        match self {
            Got::Own(v) => { out.extend_from_slice(&[0.0, blob.len() as f64, v.len() as f64]); blob.extend_from_slice(&v); }
            Got::At(s, e) => out.extend_from_slice(&[1.0, (base + s) as f64, (e - s) as f64]),
        }
    }
}

/// 図を out に [種類, 幅, 高さ] と足し、バイトの在りかを返す。種類: 0 = 無し、1 = 画像、2 = EMF、3 = WMF (RESULT は展開した中身)、
/// 4 = EMF の札、5 = WMF の札。cap は展開の上限
fn emit_blip(d: &[u8], b: Option<Blip>, cap: usize, out: &mut Vec<f64>) -> Got {
    match b {
        None => { out.extend_from_slice(&[0.0, 0.0, 0.0]); Got::At(0, 0) }
        Some(Blip::Label { emf }) => { out.extend_from_slice(&[if emf { 4.0 } else { 5.0 }, 0.0, 0.0]); Got::At(0, 0) }
        Some(Blip::Bytes { s, e, dib }) => { out.extend_from_slice(&[1.0, 0.0, 0.0]); if dib { Got::Own(dib_bmp(&d[s..e])) } else { Got::At(s, e) } }
        Some(Blip::Meta { emf, s, e, comp, size, w, h }) => {
            let data = &d[s..e];
            if comp != 0 { out.extend_from_slice(&[if emf { 2.0 } else { 3.0 }, w, h]); return Got::At(s, e); }
            match zlib(data, if size == 0 { cap } else { cap.min(size as usize) }) {
                Some(v) => { out.extend_from_slice(&[if emf { 2.0 } else { 3.0 }, w, h]); Got::Own(v) }
                None => { out.extend_from_slice(&[if emf { 4.0 } else { 5.0 }, 0.0, 0.0]); Got::At(0, 0) }
            }
        }
    }
}

/// OfficeArt の記録の並びから図を探す (浮動する図の BLIP の記録)。出力 OUT_F64 = [種類, 幅, 高さ, 在りか, 位置, 長さ] (emit_blip・Got)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_art_blip(ptr: *const u8, len: usize, cap: usize) -> u32 { unsafe {
    let d = bytes(ptr, len);
    let mut out = Vec::with_capacity(3);
    let mut blob = Vec::new();
    emit_blip(d, art_walk(d, 0, d.len(), 0), cap, &mut out).put(0, &mut out, &mut blob);
    *(&raw mut crate::OUT_F64) = out;
    set_result(blob);
    0
}}

/// 本文の図 1 つ (PICF + OfficeArt、Word 6.0 / 95 は PICF + WMF)。out に [有るか, 幅 (twip), 高さ (twip), 種類, 幅, 高さ] を足し、バイトを返す。
/// 種類は emit_blip と同じほか 6 = Word 6.0 / 95 の WMF (幅・高さは 0.01 mm、バイトは WMF)
fn pic_one(d: &[u8], off: f64, word6: bool, cap: usize, out: &mut Vec<f64>) -> Got {
    let len = d.len();
    let need = if word6 { 58.0 } else { 68.0 };
    if !(off >= 0.0 && off + need <= len as f64) || off.fract() != 0.0 { out.extend_from_slice(&[0.0; 6]); return Got::At(0, 0); }
    let off = off as usize;
    let lcb = u32le(d, off) as usize;
    let cbh = u16le(d, off + 4) as usize;
    let mm = u16le(d, off + 6);
    let w = i16le(d, off + 28) as f64 * u16le(d, off + 32) as f64 / 1000.0;
    let h = i16le(d, off + 30) as f64 * u16le(d, off + 34) as f64 / 1000.0;
    out.extend_from_slice(&[1.0, w, h]);
    if word6 {
        if !(1..=8).contains(&mm) || cbh < 58 || lcb <= cbh { out.extend_from_slice(&[0.0, 0.0, 0.0]); return Got::At(0, 0); }
        let e = len.min(off.saturating_add(lcb));
        let s = (off + cbh).min(e);
        let hmm = |v: i32, goal: i32| if v > 0 { v as f64 } else { js_round(goal as f64 * 2540.0 / 1440.0) };
        out.extend_from_slice(&[6.0, hmm(i16le(d, off + 8), i16le(d, off + 28)), hmm(i16le(d, off + 10), i16le(d, off + 30))]);
        return Got::At(s, e);
    }
    let mut p = off + cbh;
    let mut ok = true;
    if mm == 0x66 { if p < len { p += 1 + d[p] as usize; } else { ok = false; } }
    let e = len.min(off.saturating_add(lcb));
    emit_blip(d, if ok { art_walk(d, p, e, 0) } else { None }, cap, out)
}

/// 本文の図をまとめて読む。大きな Data の流れを全部写さないよう、JS は図ごとの切れ端 (図の位置から PICF の長さか 65,604 バイトの
/// 大きい方まで。PICF の読みが届くのはそこまで) を続けて置き、spans に (始め, 長さ) を n 組渡す。図の位置は切れ端の頭 (0)。
/// 出力 OUT_F64 = 図ごとに [有るか, 幅, 高さ, 種類, 幅, 高さ, 在りか, 位置, 長さ] (pic_one・Got。位置は置いたバイトの中)、作ったバイトは RESULT
#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_pics(ptr: *const u8, len: usize, spans: *const f64, n: usize, word6: u32, cap: usize) -> u32 { unsafe {
    let d = bytes(ptr, len);
    let spans = if n == 0 { &[][..] } else { std::slice::from_raw_parts(spans, n * 2) };
    let mut out = Vec::with_capacity(n * 9);
    let mut blob = Vec::new();
    for sp in spans.as_chunks::<2>().0 {
        let s = (sp[0] as usize).min(len);
        let e = (s + sp[1] as usize).min(len);
        pic_one(&d[s..e], 0.0, word6 != 0, cap, &mut out).put(s, &mut out, &mut blob);
    }
    *(&raw mut crate::OUT_F64) = out;
    set_result(blob);
    0
}}

/// 【追加 0.13011】図の性質 (OfficeArt の FOPT) の切り取り・明るさ・コントラスト・白黒を探す (入れ物の中にも入る。深さ 8 まで)
fn art_fx(d: &[u8], mut s: usize, e: usize, depth: u32, fx: &mut [f64; 7], sh: &mut Fill) {
    while s + 8 <= e && depth < 8 {
        let vi = u16le(d, s);
        let ty = u16le(d, s + 2);
        let body = s + 8;
        let bend = e.min(body + rec_len(d, s));
        if vi & 0xF == 0xF { art_fx(d, body, bend, depth + 1, fx, sh); }
        else if ty == 0xF00B {
            let (mut q, mut i) = (body, 0);
            while i < vi >> 4 && q + 6 <= bend {
                let id = u16le(d, q) & 0x3FFF;
                let v = u32le(d, q + 2);
                match id {
                    0x100..=0x103 => fx[(id - 0x100) as usize] = v as i32 as f64 / 65536.0,
                    0x108 => fx[4] = v as f64 / 65536.0,
                    0x109 => fx[5] = v as i32 as f64 / 32768.0,
                    // 下位が値、上位 16 ビットが「その値を使う」旗 (4 = 灰色の濃淡、2 = 白と黒)
                    0x13F => fx[6] = if v & 0x0002_0000 != 0 && v & 2 != 0 { 2.0 } else if v & 0x0004_0000 != 0 && v & 4 != 0 { 1.0 } else { 0.0 },
                    0x104 | 0x105 => sh.pic = true,
                    0x181 => sh.color = Some(v),
                    0x1BF => sh.off = v & 0x0010_0000 != 0 && v & 0x10 == 0,
                    _ => {}
                }
                i += 1;
                q += 6;
            }
        }
        s = bend;
    }
}

/// 【追加】図形の塗り。画像 (pib・ファイル名) の無い行内の図形で塗りがあるもの (水平線) を見分ける
#[derive(Default)]
struct Fill { pic: bool, color: Option<u32>, off: bool }

/// 本文の図ごとの [切り取り 上・下・左・右 (割合)、コントラスト (1 が変えない)、明るさ (0 が変えない)、0 色・1 灰色・2 白黒、画像の無い図形の塗りの色 (COLORREF。無ければ -1)] を OUT_F64 に置く。
/// spans は doc_pics と同じ (Word 97 からの PICF だけ)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_pic_fx(ptr: *const u8, len: usize, spans: *const f64, n: usize) -> u32 { unsafe {
    let d = bytes(ptr, len);
    let spans = if n == 0 { &[][..] } else { std::slice::from_raw_parts(spans, n * 2) };
    let mut out = Vec::with_capacity(n * 8);
    for sp in spans.as_chunks::<2>().0 {
        let s = (sp[0] as usize).min(len);
        let d = &d[s..(s + sp[1] as usize).min(len)];
        let mut fx = [0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0];
        let mut sh = Fill::default();
        if d.len() >= 68 {
            let cbh = u16le(d, 4) as usize;
            let mut p = cbh;
            if u16le(d, 6) == 0x66 && p < d.len() { p += 1 + d[p] as usize; }
            art_fx(d, p, d.len().min(u32le(d, 0) as usize), 0, &mut fx, &mut sh);
        }
        out.extend_from_slice(&fx);
        out.push(match sh.color { Some(c) if !sh.pic && !sh.off && c >> 24 == 0 => c as f64, _ => -1.0 });
    }
    *(&raw mut crate::OUT_F64) = out;
    0
}}

/// DIB に BMP の頭を付ける (RTF の図)。RESULT に置く
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dib_to_bmp(ptr: *const u8, len: usize) -> u32 { unsafe {
    set_result(dib_bmp(bytes(ptr, len)));
    0
}}

#[derive(Clone, Copy)]
struct Rec { inst: u32, ty: u32, body: usize, end: usize }   // OfficeArt の記録 1 つ (instance・種類・中身の始めと終わり)
/// OfficeArt の記録 (見出し 8 バイト) を s から e まで順に取り出す (次は body + 長さ から。e を越えれば終わり)
fn recs(d: &[u8], mut s: usize, e: usize) -> Vec<Rec> {
    let mut v = Vec::new();
    while s + 8 <= e {
        let vi = u16le(d, s);
        let len = rec_len(d, s);
        let body = s + 8;
        v.push(Rec { inst: vi >> 4, ty: u16le(d, s + 2), body, end: e.min(body + len) });
        s = body + len;
    }
    v
}
fn first_rec(d: &[u8], s: usize, e: usize) -> Option<Rec> {   // s から始まる記録 1 つの見出し (8 バイト取れなければ None)
    if s + 8 > e { return None; }
    let vi = u16le(d, s);
    let len = rec_len(d, s);
    Some(Rec { inst: vi >> 4, ty: u16le(d, s + 2), body: s + 8, end: e.min(s + 8 + len) })
}

/// OPT の性質の番号 → RTF の図形の性質の名前と、符号つきで読むか
fn opt_name(id: u32) -> Option<(&'static str, bool)> {
    Some(match id {
        0x004 => ("rotation", true), 0x081 => ("dxTextLeft", false), 0x082 => ("dyTextTop", false), 0x083 => ("dxTextRight", false), 0x084 => ("dyTextBottom", false),
        0x140 => ("geoLeft", true), 0x141 => ("geoTop", true), 0x142 => ("geoRight", true), 0x143 => ("geoBottom", true), 0x147 => ("adjustValue", true),
        0x181 => ("fillColor", false), 0x182 => ("fillOpacity", false), 0x1C0 => ("lineColor", false), 0x1CB => ("lineWidth", false), 0x1CE => ("lineDashing", false),
        0x1D0 => ("lineStartArrowhead", false), 0x1D1 => ("lineEndArrowhead", false), 0x390 => ("posrelh", true), 0x392 => ("posrelv", true),
        _ => return None,
    })
}
/// 真偽の性質の組 (名前, 値のビット, 使う印のビット)
fn opt_bools(id: u32) -> &'static [(&'static str, u32, u32)] {
    match id {
        0x1BF => &[("fFilled", 0x10, 0x100000)],
        0x1FF => &[("fLine", 0x08, 0x80000)],
        0x3BF => &[("fHidden", 0x02, 0x20000), ("fBehindDocument", 0x20, 0x200000), ("fLayoutInCell", 0x8000, 0x80000000)],
        _ => &[],
    }
}

struct Shapes<'a> { tbl: &'a [u8], wd_len: usize, bse: Vec<Rec>, blips: Vec<(u32, f64)>, blip_list: Vec<[f64; 3]>, text: Vec<u8> }   // 図形の木を読む作業の状態 (表の流れ・図の一覧・見つけた図・文字)
impl<'a> Shapes<'a> {
    /// 図の番号 (pib、1 から) → 図の表の番号 (同じ図は同じ番号)。無ければ -1
    fn blip_of(&mut self, pib: u32) -> f64 {
        if let Some(&(_, i)) = self.blips.iter().find(|(p, _)| *p == pib) { return i; }
        let r = self.blip_at(pib);
        let i = match r { Some(x) => { self.blip_list.push(x); (self.blip_list.len() - 1) as f64 } None => -1.0 };
        self.blips.push((pib, i));
        i
    }
    /// BSE の中に埋め込んだ図 (表の流れ = 0) か、WordDocument の foDelay の位置の図 (= 1)。[流れ, 位置, 長さ]
    fn blip_at(&self, pib: u32) -> Option<[f64; 3]> {
        let b = *self.bse.get((pib as usize).wrapping_sub(1))?;
        if b.ty != 0xF007 || b.body + 36 > b.end { return None; }
        let cb_name = self.tbl[b.body + 33] as usize;
        if b.end > b.body + 36 + cb_name + 8 { let s = b.body + 36 + cb_name; return Some([0.0, s as f64, (b.end - s) as f64]); }
        let size = u32le(self.tbl, b.body + 20) as usize;
        let fo = u32le(self.tbl, b.body + 28);
        if fo == 0xFFFF_FFFF || fo as u64 + 8 > self.wd_len as u64 { return None; }
        let fo = fo as usize;
        Some([1.0, fo as f64, (self.wd_len.min(fo.saturating_add(size)) - fo) as f64])
    }
    /// 図形の性質を "名前=値\n" の並びで text に足す。図の番号 (pib) を返す
    fn read(&mut self, r: Rec) -> u32 {
        let d = self.tbl;
        let mut pib = 0;
        for c in recs(d, r.body, r.end) {
            if c.ty == 0xF00A { self.prop("shapeType", &c.inst.to_string()); }
            else if c.ty == 0xF009 && c.body + 16 <= c.end { for (i, k) in ["groupLeft", "groupTop", "groupRight", "groupBottom"].iter().enumerate() { self.prop(k, &i32le(d, c.body + i * 4).to_string()); } }
            else if c.ty == 0xF00F && c.body + 16 <= c.end { for (i, k) in ["relLeft", "relTop", "relRight", "relBottom"].iter().enumerate() { self.prop(k, &i32le(d, c.body + i * 4).to_string()); } }
            else if c.ty == 0xF00B || c.ty == 0xF122 {
                let mut q = c.body;
                let mut i = 0;
                while i < c.inst && q + 6 <= c.end {
                    let id = u16le(d, q) & 0x3FFF;
                    let v = u32le(d, q + 2);
                    i += 1;
                    q += 6;
                    if id == 0x104 { pib = v; continue; }
                    if let Some((name, signed)) = opt_name(id) { self.prop(name, &if signed { (v as i32).to_string() } else { v.to_string() }); }
                    for &(k, bit, used) in opt_bools(id) { if v & used != 0 { self.prop(k, if v & bit != 0 { "1" } else { "0" }); } }
                }
            }
        }
        pib
    }
    fn prop(&mut self, k: &str, v: &str) { self.text.extend_from_slice(k.as_bytes()); self.text.push(b'='); self.text.extend_from_slice(v.as_bytes()); self.text.push(b'\n'); }   // 「名前=値」の 1 行を足す
    /// 図形の入れ物 1 つを [グループか, 性質の文字の位置, 長さ, 図の表の番号, 子の数] と子 (同じ形) で out に足す。読めなければ false
    fn node(&mut self, sp: Rec, depth: u32, out: &mut Vec<f64>) -> bool {
        let d = self.tbl;
        if sp.ty == 0xF003 {
            if depth > 8 { return false; }
            let at = out.len();
            out.extend_from_slice(&[1.0, 0.0, 0.0, -1.0, 0.0]);
            let mut kids = 0;
            for (i, c) in recs(d, sp.body, sp.end).into_iter().enumerate() {
                if i == 0 {
                    let s = self.text.len();
                    self.read(c);
                    out[at + 1] = s as f64;
                    out[at + 2] = (self.text.len() - s) as f64;
                    continue;
                }
                if self.node(c, depth + 1, out) { kids += 1; }
            }
            out[at + 4] = kids as f64;
            return true;
        }
        if sp.ty != 0xF004 { return false; }
        let s = self.text.len();
        let pib = self.read(sp);
        let n = self.text.len() - s;
        let blip = if pib > 0 { self.blip_of(pib) } else { -1.0 };
        out.extend_from_slice(&[0.0, s as f64, n as f64, blip, 0.0]);
        true
    }
}

/// 浮動する図・図形 (FSPA と DggInfo。[MS-DOC] 2.9.84・2.9.172)。WordDocument は長さ (wl) だけ受け取る (大きな文書を部品に写さない)。
/// 出力 OUT_F64 = [図形の木の数, 木 (node の形) …, 図の数, (流れ, 位置, 長さ) …, 置く所の数, (文字位置, 木の番号, 左, 上, 右, 下, 横の測り方, 縦の測り方, 文字の後ろか) …]。
/// 測り方: 横 0 margin・1 page・2 column・3 ignore、縦 0 margin・1 page・2 para・3 ignore。性質の文字は RESULT
#[unsafe(no_mangle)]
pub unsafe extern "C" fn doc_shapes(tp: *const u8, tl: usize, wl: usize, spa_fc: f64, spa_lcb: f64, dgg_fc: f64, dgg_lcb: f64) -> u32 { unsafe {
    let tbl = bytes(tp, tl);
    let mut trees: Vec<f64> = Vec::new();
    let mut places: Vec<f64> = Vec::new();
    let mut st = Shapes { tbl, wd_len: wl, bse: Vec::new(), blips: Vec::new(), blip_list: Vec::new(), text: Vec::new() };
    let mut n_trees = 0usize;
    let ok = spa_lcb >= 34.0 && dgg_lcb >= 8.0 && spa_fc + spa_lcb <= tl as f64 && dgg_fc + dgg_lcb <= tl as f64;
    'body: {
        if !ok { break 'body; }
        let (spa_fc, spa_lcb, dgg_fc, dgg_lcb) = (spa_fc as usize, spa_lcb as usize, dgg_fc as usize, dgg_lcb as usize);
        let d_end = dgg_fc + dgg_lcb;
        let mut p = dgg_fc;
        if let Some(r) = recs(tbl, p, d_end).first() {
            if r.ty == 0xF000 { for c in recs(tbl, r.body, r.end) { if c.ty == 0xF001 { st.bse.extend(recs(tbl, c.body, c.end)); } } }
            p = r.end;
        }
        let mut dg: Option<Rec> = None;
        while p + 9 <= d_end && dg.is_none() {
            let lbl = tbl[p];
            let r = match first_rec(tbl, p + 1, d_end) { Some(r) if r.ty == 0xF002 => r, _ => break };
            if lbl == 0 { dg = Some(r); }
            p = r.end;
        }
        let Some(dg) = dg else { break 'body; };
        let spid_of = |sp: Rec| -> f64 {
            for c in recs(tbl, sp.body, sp.end) { if c.ty == 0xF00A && c.body + 4 <= c.end { return u32le(tbl, c.body) as f64; } }
            -1.0
        };
        let mut top: Vec<(f64, Rec)> = Vec::new();
        let mut set_top = |k: f64, r: Rec| { if let Some(e) = top.iter_mut().find(|(s, _)| *s == k) { e.1 = r; } else { top.push((k, r)); } };
        for r in recs(tbl, dg.body, dg.end) {
            if r.ty != 0xF003 { continue; }
            for (i, c) in recs(tbl, r.body, r.end).into_iter().enumerate() {
                if i == 0 { continue; }
                if c.ty == 0xF004 { set_top(spid_of(c), c); }
                else if c.ty == 0xF003 && let Some(f) = first_rec(tbl, c.body, c.end) { set_top(spid_of(f), c); }
            }
        }
        let n = (spa_lcb - 4) / 30;
        let mut ctxs: Vec<(u32, f64, bool, bool)> = Vec::new();   // spid → 木の番号 (-1 = 読めない)・横・縦の位置の性質が有るか
        for i in 0..n {
            let cp = u32le(tbl, spa_fc + i * 4);
            let o = spa_fc + (n + 1) * 4 + i * 26;
            let spid = u32le(tbl, o);
            let Some(&(_, sp)) = top.iter().find(|(s, _)| *s == spid as f64) else { continue; };
            let ctx = match ctxs.iter().find(|c| c.0 == spid) {
                Some(&c) => c,
                None => {
                    let t0 = st.text.len();
                    let at = trees.len();
                    let c = if st.node(sp, 0, &mut trees) {
                        let s = trees[at + 1] as usize;
                        let txt = &st.text[s..s + trees[at + 2] as usize];
                        let has = |k: &[u8]| txt.split(|&b| b == b'\n').any(|l| l.len() > k.len() && l.starts_with(k) && l[k.len()] == b'=');
                        n_trees += 1;
                        (spid, (n_trees - 1) as f64, has(b"posrelh"), has(b"posrelv"))
                    } else { trees.truncate(at); st.text.truncate(t0); (spid, -1.0, false, false) };
                    ctxs.push(c);
                    c
                }
            };
            if ctx.1 < 0.0 { continue; }
            let fl = u16le(tbl, o + 20);
            let bx = if ctx.2 { 3.0 } else { [0.0, 1.0, 2.0, 2.0][((fl >> 1) & 3) as usize] };
            let by = if ctx.3 { 3.0 } else { [0.0, 1.0, 2.0, 2.0][((fl >> 3) & 3) as usize] };
            places.extend_from_slice(&[cp as f64, ctx.1, i32le(tbl, o + 4) as f64, i32le(tbl, o + 8) as f64, i32le(tbl, o + 12) as f64, i32le(tbl, o + 16) as f64,
                bx, by, if fl & 0x4000 != 0 { 1.0 } else { 0.0 }]);
        }
    }
    let mut out = Vec::with_capacity(3 + trees.len() + st.blip_list.len() * 3 + places.len());
    out.push(n_trees as f64);
    out.extend_from_slice(&trees);
    out.push(st.blip_list.len() as f64);
    for b in &st.blip_list { out.extend_from_slice(b); }
    out.push((places.len() / 9) as f64);
    out.extend_from_slice(&places);
    *(&raw mut crate::OUT_F64) = out;
    set_result(st.text);
    0
}}
