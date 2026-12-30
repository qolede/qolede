// 【追加 0.10041】バイトを文字にする所 (WHATWG Encoding。ブラウザーの TextDecoder と同じ決まり) を OSS の encoding_rs に任せる。
// 0.10031 までは Shift_JIS だけ自前の表 (jsutil.rs の sjis_jis0208.bin) で、ほかの文字コードは JS の TextDecoder を呼んでいた
// (mime.rs の js_td、text_encoding.rs の js_td_enc・js_td8)。encoding_rs は Firefox が使う実装で、WHATWG の表から作られている。
//   td(バイト, 名前, fatal) = new TextDecoder(名前, { fatal }).decode(バイト)。名前が分からない・replacement・fatal で壊れていたら None。
//   td_enc(名前) = new TextDecoder(名前).encoding (小文字の本当の名前)。
//   td8(バイト, 名前) = td の字を UTF-8 で (字を数える所が使う)。
// BOM は TextDecoder と同じく、UTF-8・UTF-16 で文字コードに合う BOM だけを外す (new_decoder_with_bom_removal)。
use encoding_rs::{DecoderResult, Encoding, SHIFT_JIS};
use std::vec::Vec;

/// 名前 (JS の文字列) から文字コード。前後の ASCII の空白を外し、大文字小文字を問わない。replacement は TextDecoder と同じく作れない
pub(crate) fn enc(label: &[u16]) -> Option<&'static Encoding> {
    if label.iter().any(|&c| c >= 0x80) { return None; }
    let b: Vec<u8> = label.iter().map(|&c| c as u8).collect();
    Encoding::for_label_no_replacement(&b)
}
/// new TextDecoder(label).encoding
pub(crate) fn td_enc(label: &[u16]) -> Option<Vec<u16>> { enc(label).map(|e| e.name().to_ascii_lowercase().encode_utf16().collect()) }

/// 文字コード e でバイトを UTF-16 の文字に (fatal なら壊れた所で None)
pub(crate) fn decode16(e: &'static Encoding, b: &[u8], fatal: bool) -> Option<Vec<u16>> {
    let mut d = e.new_decoder_with_bom_removal();
    let mut out: Vec<u16> = vec![0; d.max_utf16_buffer_length(b.len())?];
    let n = if fatal {
        match d.decode_to_utf16_without_replacement(b, &mut out, true) { (DecoderResult::InputEmpty, _, n) => n, _ => return None }
    } else {
        let (_, _, n, _) = d.decode_to_utf16(b, &mut out, true);
        n
    };
    out.truncate(n);
    Some(out)
}
/// new TextDecoder(label, { fatal }).decode(b)
pub(crate) fn td(b: &[u8], label: &[u16], fatal: bool) -> Option<Vec<u16>> { decode16(enc(label)?, b, fatal) }
/// td の字を UTF-8 で (壊れた所は U+FFFD)。名前が分からなければ None
pub(crate) fn td8(b: &[u8], label: &[u16]) -> Option<String> {
    let mut d = enc(label)?.new_decoder_with_bom_removal();
    let mut out = String::with_capacity(d.max_utf8_buffer_length(b.len())?);
    let _ = d.decode_to_string(b, &mut out, true);
    Some(out)
}
/// Shift_JIS のバイトを字に (TextDecoder('shift_jis', { fatal }) と同じ)
pub(crate) fn sjis(b: &[u8], fatal: bool) -> Option<String> {
    if fatal { SHIFT_JIS.decode_without_bom_handling_and_without_replacement(b).map(|c| c.into_owned()) }
    else { Some(SHIFT_JIS.decode_without_bom_handling(b).0.into_owned()) }
}

/// 【追加 0.13271】Jw_cad の図面の文字の Shift_JIS (Jw_cad の画面で確かめた数え方)。第 1 バイトの値 (81〜9F・E0〜FC) は次のバイトが正しくなくても
/// 2 バイトで全角 1 字 (字にならない組は「・」)、単独の 80 は全角の空白。正しい並びは sjis(b, false) と同じ字になる
pub(crate) fn jw_sjis(b: &[u8]) -> String {
    if let Some(s) = sjis(b, true) && !b.contains(&0x80) { return s; }
    let mut out = String::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if matches!(c, 0x81..=0x9F | 0xE0..=0xFC) && i + 1 < b.len() {
            match sjis(&b[i..i + 2], true) { Some(t) => out.push_str(&t), None => out.push('\u{30FB}') }
            i += 2;
            continue;
        }
        if c == 0x80 { out.push('\u{3000}'); } else if let Some(t) = sjis(&b[i..i + 1], false) { out.push_str(&t); }
        i += 1;
    }
    out
}
