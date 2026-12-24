// 【追加 0.10751】.ppt の記録 ([MS-PPT] 2.3.1 RecordHeader)。頭 8 バイト: recVer (4 ビット)・recInstance (12 ビット)・recType・recLen。
// recVer が 0xF なら入れ物 (子の記録が並ぶ)。recLen が流れを超えるときは流れの終わりで切る (壊れたファイルを読み飛ばす)。
#[derive(Clone, Copy, Debug)]
pub struct Rec { pub ver: u16, pub inst: u16, pub typ: u16, pub pos: usize, pub start: usize, pub end: usize, pub cut: bool }

pub fn u16le(d: &[u8], p: usize) -> u32 { if p + 2 <= d.len() { d[p] as u32 | (d[p + 1] as u32) << 8 } else { 0 } }   // p の 2 バイトの数 (外なら 0)
pub fn u32le(d: &[u8], p: usize) -> u32 { u16le(d, p) | u16le(d, p + 2) << 16 }   // p の 4 バイトの数 (外なら 0)
pub fn i32le(d: &[u8], p: usize) -> i32 { u32le(d, p) as i32 }   // p の 4 バイトの符号つきの数

pub fn rec_at(d: &[u8], p: usize) -> Option<Rec> {   // p の記録の見出しを読む
    if p.checked_add(8)? > d.len() { return None; }
    let a = u16le(d, p) as u16;
    let len = u32le(d, p + 4) as usize;
    let start = p + 8;
    let end = start.saturating_add(len);
    let cut = end > d.len();
    Some(Rec { ver: a & 0xF, inst: a >> 4, typ: u16le(d, p + 2) as u16, pos: p, start, end: end.min(d.len()), cut })
}
impl Rec {
    pub fn len(&self) -> usize { self.end - self.start }   // 中身のバイト数
}
/// 入れ物の子の記録 (順に)
pub struct Kids<'a> { d: &'a [u8], p: usize, end: usize }
pub fn kids<'a>(d: &'a [u8], r: &Rec) -> Kids<'a> { Kids { d, p: r.start, end: r.end } }   // 子の記録を順に取り出す
impl<'a> Iterator for Kids<'a> {
    type Item = Rec;   // 記録 1 つ
    fn next(&mut self) -> Option<Rec> {   // 次の子の記録 (親からはみ出せば切り詰めて印を付ける)
        if self.p + 8 > self.end { return None; }
        let mut r = rec_at(self.d, self.p)?;
        if r.end > self.end { r.end = self.end; r.cut = true; }
        self.p = r.end.max(self.p + 8);
        Some(r)
    }
}
pub fn kid(d: &[u8], r: &Rec, typ: u16) -> Option<Rec> { kids(d, r).find(|k| k.typ == typ) }   // 種類の合う初めの子

// 記録の種類 ([MS-PPT] 2.13.24 RecordType)
pub const RT_DOCUMENT: u16 = 0x03E8;
pub const RT_DOCUMENT_ATOM: u16 = 0x03E9;
pub const RT_SLIDE: u16 = 0x03EE;
pub const RT_SLIDE_ATOM: u16 = 0x03EF;
pub const RT_NOTES: u16 = 0x03F0;
pub const RT_SLIDE_PERSIST_ATOM: u16 = 0x03F3;
pub const RT_MAIN_MASTER: u16 = 0x03F8;
pub const RT_SLIDE_LIST_WITH_TEXT: u16 = 0x0FF0;
pub const RT_USER_EDIT_ATOM: u16 = 0x0FF5;
pub const RT_CURRENT_USER_ATOM: u16 = 0x0FF6;
pub const RT_PERSIST_DIRECTORY_ATOM: u16 = 0x1772;
pub const RT_CRYPT_SESSION10: u16 = 0x2F14;
