// 【追加 0.9970】音声ファイルの方式と中に書かれた情報 (WAV の fmt・LIST INFO・bext、MP3 の ID3v2・ID3v1・MPEG の区切りの見出し、FLAC の
// STREAMINFO・VORBIS_COMMENT) を読む。0.9969 までの TypeScript (src/app/formats/media/audio-tags.ts。tests/unit/ref/audio-tags-ts.ts に
// 凍結) をそのまま写した (読む順・上限・数の書き方 (toLocaleString('ja-JP')・Math.round)・文字の決まりも)。
// ファイルを読むのは JS (Blob は非同期)。受け渡しは「やり直し」: JS が読んだ切れ端を読んだ順に audio_feed で積み、audio_run は頭から
// 読み直して、積んだ分を使い切ったら次に読む位置と長さを返す。部品は呼ぶ側が音声ファイルの読みごとに自分だけの物を使う (openKernels。
// 空いた物は使い回す) ので、積んだ分がほかの読みと混ざらない。文字にする所は mime.rs (guessDecode・TextDecoder) を使う。
use std::vec::Vec;
use crate::base::mime::{guess_decode, js_space, lower, td, trim};
use crate::{group3, text_clear, text_push_u16, OUT_F64};

type S = Vec<u16>;   // UTF-16 の文字
fn s(a: &str) -> S { a.encode_utf16().collect() }   // &str を UTF-16 の列にする
fn cat(parts: &[&[u16]]) -> S { let mut o = S::new(); for p in parts { o.extend_from_slice(p); } o }   // 文字の断片をつなぐ

const TAG_BYTES: f64 = 1048576.0;
const WAV_CHUNKS: u32 = 256;

static mut CACHE: Vec<Vec<u8>> = Vec::new();
/// 読んだ切れ端を積む (読んだ順)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn audio_feed(p: *const u8, n: usize) { unsafe { (*(&raw mut CACHE)).push(crate::bytes(p, n).to_vec()); }}

/// 積んだ分を捨てる (次の音声ファイルの前と、読み終えた後)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn audio_reset() { unsafe { CACHE = Vec::new(); }}

struct Need(f64, f64);   // まだ渡されていない所 (位置, 長さ)。JS が読んで積み、もう一度呼ぶ
struct Rd<'a> { c: &'a [Vec<u8>], i: usize }   // JS が積んだ切れ端を、読む順に取り出す読み手
impl<'a> Rd<'a> {
    /// JS の read(off, len)。積んだ分を順に返し、無ければ読んでもらう
    fn rd(&mut self, off: f64, len: f64) -> Result<&'a [u8], Need> {
        if self.i < self.c.len() { self.i += 1; Ok(&self.c[self.i - 1]) } else { Err(Need(off, len)) }
    }
}
type R<T> = Result<T, Need>;   // 読みの結果 (だめなら誤り Need)

fn g(b: &[u8], i: u64) -> u32 { if i < b.len() as u64 { b[i as usize] as u32 } else { 0 } }   // 位置 i のバイト (範囲外は 0)
fn ascii(b: &[u8], o: u64, n: u64) -> S { let mut r = S::new(); let mut i = 0; while i < n && o + i < b.len() as u64 { r.push(b[(o + i) as usize] as u16); i += 1; } r }   // 位置 o から n バイトを ASCII の文字にする
fn u16le(b: &[u8], o: u64) -> u32 { g(b, o) | (g(b, o + 1) << 8) }   // 位置 o の 16 ビット (リトルエンディアン)
fn u32le(b: &[u8], o: u64) -> u32 { g(b, o) | (g(b, o + 1) << 8) | (g(b, o + 2) << 16) | (g(b, o + 3) << 24) }   // 位置 o の 32 ビット (リトルエンディアン)
fn be32(b: &[u8], o: u64) -> u32 { (g(b, o) << 24) | (g(b, o + 1) << 16) | (g(b, o + 2) << 8) | g(b, o + 3) }   // 位置 o の 32 ビット (ビッグエンディアン)
fn syncsafe(b: &[u8], o: u64) -> u32 { ((g(b, o) & 0x7f) << 21) | ((g(b, o + 1) & 0x7f) << 14) | ((g(b, o + 2) & 0x7f) << 7) | (g(b, o + 3) & 0x7f) }   // ID3 の長さ (4 バイト、各バイトの下 7 ビット)
/// subarray(a, e) (はみ出しは切り詰める)
fn unsync(raw: &[u8]) -> Vec<u8> {   // ID3 の非同期化を戻す (FF 00 → FF)
    let mut o = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() { o.push(raw[i]); if raw[i] == 0xFF && raw.get(i + 1) == Some(&0) { i += 1; } i += 1; }
    o
}
fn sub(b: &[u8], a: u64, e: u64) -> &[u8] { let n = b.len() as u64; let a = a.min(n); let e = e.min(n).max(a); &b[a as usize..e as usize] }   // 位置 a から e まで (範囲の外は切り詰める)
fn is(u: &[u16], a: &str) -> bool { u.len() == a.len() && u.iter().zip(a.bytes()).all(|(&c, b)| c == b as u16) }   // UTF-16 の列 u が文字列 a と等しいか

/// 0 で終わる文字 (後ろの 0・空白を除く)
fn zstr(b: &[u8]) -> S {
    let e = b.iter().position(|&c| c == 0).unwrap_or(b.len());
    let t = guess_decode(&b[..e]);
    let mut n = t.len();
    while n > 0 && (js_space(t[n - 1]) || t[n - 1] == 0) { n -= 1; }
    trim(&t[..n]).to_vec()
}
/// (r / 1000).toLocaleString('ja-JP', { maximumFractionDigits: 3 }) + ' kHz' (r は整数)
fn khz(r: u32) -> S {
    let mut t = group3((r / 1000) as u64);
    let f = r % 1000;
    if f > 0 { let x = format!("{f:03}"); t.push('.'); t.push_str(x.trim_end_matches('0')); }
    s(&(t + " kHz"))
}
fn ch_name(n: u32) -> S { if n == 1 { s("モノラル") } else if n == 2 { s("ステレオ") } else { s(&format!("{n} チャンネル")) } }   // チャンネルの数を画面の言葉に
/// JS の Math.round
fn js_round(x: f64) -> f64 { let f = x.floor(); if x - f >= 0.5 { f + 1.0 } else { f } }

/// wav-adpcm.ts の wavCodecName と同じ名前 (呼ぶ所は wav_codec_name も)
pub(crate) fn wav_name(tag: u32) -> S {
    let n = match tag {
        0x01 => "PCM", 0x02 => "Microsoft ADPCM", 0x03 => "浮動小数の PCM", 0x06 => "A-law", 0x07 => "μ-law", 0x11 => "IMA ADPCM", 0x22 => "TrueSpeech",
        0x31 => "GSM 6.10", 0x40 => "G.721 ADPCM", 0x42 => "G.723.1", 0x45 => "G.726 ADPCM", 0x50 => "MPEG 音声", 0x55 => "MP3", 0x64 => "G.726 ADPCM", 0x65 => "G.722 ADPCM",
        0x0161 => "WMA", 0x0162 => "WMA Pro", 0x2000 => "AC-3", 0x2001 => "DTS",
        _ => return s(&format!("方式 0x{tag:04X}")),
    };
    s(n)
}
/// 【追加 0.9970】WAV の方式の番号の名前 (wav-adpcm.ts の wavCodecName が呼ぶ)。OUT_TEXT に置き長さを返す
#[unsafe(no_mangle)]
pub extern "C" fn wav_codec_name(tag: f64) -> usize {
    text_clear();
    // 前の TS は名前の表を数で引き、無ければ tag.toString(16) (整数の値で呼ぶ)
    let n = if tag.is_finite() && tag >= 0.0 && tag.fract() == 0.0 && tag < 4294967296.0 { wav_name(tag as u32) } else { s("?") };
    text_push_u16(&n);
    n.len()
}

/// 方式の行と、題名などの行をまとめる (同じ項目は 1 つめだけ)
fn finish(codec: S, tech: Vec<S>, tags: Vec<(S, S)>) -> (S, Vec<(S, S)>) {
    let mut rows: Vec<(S, S)> = Vec::new();
    if !tech.is_empty() {
        let mut v = S::new();
        for (i, t) in std::iter::once(&codec).chain(tech.iter()).filter(|t| !t.is_empty()).enumerate() { if i > 0 { v.extend(s("・")); } v.extend_from_slice(t); }
        rows.push((s("音声の方式"), v));
    }
    let mut seen: Vec<S> = Vec::new();
    for (k, v) in tags {
        let c: S = v.into_iter().filter(|&c| !(c <= 8 || c == 0x0b || c == 0x0c || (0x0e..=0x1f).contains(&c))).collect();
        let t = trim(&c);
        if t.is_empty() || seen.contains(&k) { continue; }
        seen.push(k.clone());
        rows.push((k, if t.len() > 300 { cat(&[&t[..300], &s("…")]) } else { t.to_vec() }));
    }
    (codec, rows)
}
type Out = Option<(S, Vec<(S, S)>)>;   // 読めたタグ (形式の名前と、項目の名前・値の並び)

// ---- WAV ----
fn info_name(id: &[u16]) -> Option<&'static str> {   // WAV の INFO の項目の名前を画面の言葉に (出さない項目は None)
    let k: Vec<u8> = id.iter().map(|&c| c as u8).collect();
    if id.iter().any(|&c| c > 0xff) { return None; }
    Some(match &k[..] {
        b"INAM" => "題名", b"ICRD" => "録音・作成の日付", b"IART" => "作者", b"ICMT" => "コメント", b"ISBJ" => "件名", b"IKEY" => "キーワード",
        b"ISFT" => "作ったソフト", b"IENG" => "技術者", b"ISRC" => "出どころ", _ => return None,
    })
}
fn read_wav(r: &mut Rd, size: f64) -> R<Out> {   // WAV のタグ (LIST/INFO など) を読む
    let h = r.rd(0.0, 12.0)?;
    let id0 = ascii(h, 0, 4);
    if (!is(&id0, "RIFF") && !is(&id0, "RF64")) || !is(&ascii(h, 8, 4), "WAVE") { return Ok(None); }
    let mut codec = s("WAV"); let mut data_len = -1.0f64; let mut byte_rate = 0.0f64;
    let mut tech: Vec<S> = Vec::new(); let mut tags: Vec<(S, S)> = Vec::new();
    let mut p = 12.0f64;
    let mut ds_data: Option<f64> = None;   // RF64 の ds64 の data の大きさ (EBU Tech 3306)
    let mut n = 0;
    while n < WAV_CHUNKS && p + 8.0 <= size {
        n += 1;
        let ch = r.rd(p, 8.0)?;
        if ch.len() < 8 { break; }
        let id = ascii(ch, 0, 4); let mut len = u32le(ch, 4) as f64;
        let body = p + 8.0;
        if is(&id, "fmt ") && len >= 16.0 {
            let f = r.rd(body, len.min(64.0))?;
            let mut tag = u16le(f, 0);
            if tag == 0xFFFE && f.len() >= 26 && u16le(f, 16) >= 22 { tag = u16le(f, 24); }
            codec = cat(&[&s("WAV ("), &wav_name(tag), &s(")")]);
            byte_rate = u32le(f, 8) as f64;
            tech.push(khz(u32le(f, 4))); tech.push(ch_name(u16le(f, 2)));
            if u16le(f, 14) != 0 { tech.push(s(&format!("{} ビット", u16le(f, 14)))); }
        } else if is(&id, "ds64") && len >= 16.0 {
            let b = r.rd(body, 16.0)?;
            if b.len() >= 16 { ds_data = Some(u32le(b, 8) as f64 + u32le(b, 12) as f64 * 4294967296.0); }
        } else if is(&id, "data") {
            if len == 4294967295.0 && let Some(d) = ds_data { len = d; }
            data_len = if len == 4294967295.0 { size - body } else { len.min(size - body) };
        } else if is(&id, "LIST") && (4.0..=TAG_BYTES).contains(&len) {
            let b = r.rd(body, len)?;
            if is(&ascii(b, 0, 4), "INFO") {
                let mut q: u64 = 4;
                while q + 8 <= b.len() as u64 {
                    let sid = ascii(b, q, 4); let sl = u32le(b, q + 4) as u64;
                    if let Some(nm) = info_name(&sid) && q + 8 + sl <= b.len() as u64 { tags.push((s(nm), zstr(sub(b, q + 8, q + 8 + sl)))); }
                    q += 8 + sl + (sl & 1);
                }
            }
        } else if is(&id, "bext") && (338.0..=TAG_BYTES).contains(&len) {
            let b = r.rd(body, 338.0)?;
            let date: S = ascii(b, 320, 10).into_iter().filter(|&c| c != 0).collect();
            let date = trim(&date).to_vec();
            let time: S = ascii(b, 330, 8).into_iter().filter(|&c| c != 0).collect();
            let time: S = trim(&time).iter().map(|&c| if c == 45 || c == 46 { 58 } else { c }).collect();
            if !date.is_empty() { tags.push((s("録音・作成の日付"), trim(&cat(&[&date, &s(" "), &time])).to_vec())); }
            tags.push((s("説明"), zstr(sub(b, 0, 256))));
            tags.push((s("録音した機械・人"), zstr(sub(b, 256, 288))));
        }
        if len > size { break; }
        p = body + len + (len as u64 & 1) as f64;
    }
    let ends_pcm = codec.len() >= 4 && is(&codec[codec.len() - 4..], "PCM)");
    let has = |a: &str| { let x = s(a); codec.windows(x.len()).any(|w| w == &x[..]) };
    if data_len >= 0.0 && byte_rate > 0.0 && (ends_pcm || has("A-law") || has("μ-law")) {
        tech.push(s(&(group3(js_round(byte_rate * 8.0 / 1000.0) as u64) + " kbps")));
    }
    Ok(Some(finish(codec, tech, tags)))
}

// ---- MP3 ----
fn id3_name(id: &[u16]) -> Option<&'static str> {   // ID3 のフレームの名前を画面の言葉に (出さないものは None)
    let k: Vec<u8> = id.iter().map(|&c| c as u8).collect();
    Some(match &k[..] {
        b"TIT2" | b"TT2" => "題名", b"TPE1" | b"TP1" => "作者", b"TALB" | b"TAL" => "アルバム", b"TDRC" | b"TYER" | b"TYE" => "録音・作成の日付",
        b"TDRL" => "公開の日付", b"COMM" | b"COM" => "コメント", b"TSSE" | b"TSS" | b"TENC" | b"TEN" => "作ったソフト", _ => return None,
    })
}
/// ID3 の文字 (先頭 1 バイトが符号の種類)
fn id3_text(b: &[u8]) -> S {
    if b.is_empty() { return S::new(); }
    let enc = b[0]; let u = &b[1..];
    let d = match enc {
        1 => td(u, &s(if u.len() >= 2 && u[0] == 0xFE && u[1] == 0xFF { "utf-16be" } else { "utf-16le" }), false),
        2 => td(u, &s("utf-16be"), false),
        3 => td(u, &s("utf-8"), false),
        _ => None,
    }.unwrap_or_else(|| guess_decode(u));
    let d = if d.first() == Some(&0xFEFF) { &d[1..] } else { &d[..] };
    let mut o = S::new();
    for p in d.split(|&c| c == 0).filter(|p| !p.is_empty()) { if !o.is_empty() { o.extend(s(" / ")); } o.extend_from_slice(p); }
    o
}
/// 説明つきの枠 (COMM・TXXX) を [説明, 本文] に
fn id3_described(b: &[u8], lang: bool) -> (S, S) {
    let skip = if lang { 4 } else { 1 };
    if b.len() < skip + 1 { return (S::new(), S::new()); }
    let enc = b[0]; let rest = &b[skip..];
    let wide = enc == 1 || enc == 2;
    let mut e: Option<usize> = None;
    if wide { let mut i = 0; while i + 1 < rest.len() { if rest[i] == 0 && rest[i + 1] == 0 { e = Some(i); break; } i += 2; } } else { e = rest.iter().position(|&c| c == 0); }
    let (desc, body): (&[u8], &[u8]) = match e { None => (rest, &[]), Some(e) => (&rest[..e], &rest[(e + if wide { 2 } else { 1 }).min(rest.len())..]) };
    let text = |u: &[u8]| { let mut v = vec![enc]; v.extend_from_slice(&u[..u.len().min(4096)]); id3_text(&v) };
    (text(desc), text(body))
}
fn txxx_name(d: &[u16]) -> Option<&'static str> {   // TXXX の説明の文字から項目名を決める (知らなければ None)
    let l = lower(d);
    if is(&l, "comment") || is(&l, "description") { Some("コメント") } else if is(&l, "date") || is(&l, "creation_time") { Some("録音・作成の日付") } else { None }
}
fn four_digits(u: &[u16]) -> bool { u.len() == 4 && u.iter().all(|&c| (48..=57).contains(&c)) }   // 数字 4 つか (年)
/// ID3v2 の枠を読む。tags に足し、タグの終わりを返す
fn read_id3v2(r: &mut Rd, tags: &mut Vec<(S, S)>) -> R<f64> {
    let h = r.rd(0.0, 10.0)?;
    if !is(&ascii(h, 0, 3), "ID3") || h.len() < 10 { return Ok(0.0); }
    let ver = h[3]; let flags = h[5]; let size = syncsafe(h, 6) as f64;
    let end = 10.0 + size + if flags & 0x10 != 0 { 10.0 } else { 0.0 };
    let raw = r.rd(10.0, size.min(TAG_BYTES))?;
    let un: Vec<u8>;
    let b: &[u8] = if flags & 0x80 != 0 && ver < 4 {
        un = unsync(raw); &un
    } else { raw };
    let mut p: u64 = 0;
    if flags & 0x40 != 0 && ver >= 3 { p += if ver == 4 { syncsafe(b, 0) as u64 } else { be32(b, 0) as u64 + 4 }; }
    let id_len: u64 = if ver == 2 { 3 } else { 4 }; let head_len: u64 = if ver == 2 { 6 } else { 10 };
    let mut date = S::new(); let mut tdat = S::new();
    let bl = b.len() as u64;
    while p + head_len <= bl {
        let id = ascii(b, p, id_len);
        if !id.iter().all(|&c| (65..=90).contains(&c) || (48..=57).contains(&c)) { break; }
        let len: u64 = if ver == 2 { ((g(b, p + 3) << 16) | (g(b, p + 4) << 8) | g(b, p + 5)) as u64 } else if ver == 4 { syncsafe(b, p + 4) as u64 } else { be32(b, p + 4) as u64 };
        let ff = if ver == 2 { 0 } else { g(b, p + 9) };
        let body = sub(b, p + head_len, (p + head_len + len).min(bl));
        p += head_len + len;
        if ff & (if ver == 4 { 0x0C } else { 0xC0 }) != 0 { continue; }
        // 枠の頭に足される分 (まとまりの番号 1 バイト、2.4 の長さの表示 4 バイト) と、2.4 の枠ごとの非同期化
        let extra = if ver == 4 { ((ff & 0x40 != 0) as u64) + if ff & 0x01 != 0 { 4 } else { 0 } } else if ver == 3 { (ff & 0x20 != 0) as u64 } else { 0 };
        let body = sub(body, extra, body.len() as u64);
        let plain;
        let body = if ver == 4 && (ff & 0x02 != 0 || flags & 0x80 != 0) { plain = unsync(body); &plain[..] } else { body };
        if is(&id, "TDAT") || is(&id, "TDA") { tdat = id3_text(body); continue; }
        if is(&id, "TXXX") || is(&id, "TXX") {
            let (d, v) = id3_described(body, false);
            match txxx_name(&d) { Some("録音・作成の日付") => { if date.is_empty() { date = v; } } Some(nm) => tags.push((s(nm), v)), None => {} }
            continue;
        }
        let Some(name) = id3_name(&id) else { continue };
        let v = if is(&id, "COMM") || is(&id, "COM") { id3_described(body, true).1 } else { id3_text(body) };
        if name == "録音・作成の日付" { if date.is_empty() { date = v; } continue; }
        tags.push((s(name), v));
    }
    if four_digits(&date) && four_digits(&tdat) { date = cat(&[&date, &s("-"), &tdat[2..], &s("-"), &tdat[..2]]); }
    if !date.is_empty() { tags.push((s("録音・作成の日付"), date)); }
    Ok(end)
}
const MPA_RATES: [[u32; 3]; 4] = [[11025, 12000, 8000], [0, 0, 0], [22050, 24000, 16000], [44100, 48000, 32000]];
const K11: [u32; 15] = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448];
const K12: [u32; 15] = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384];
const K13: [u32; 15] = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const K21: [u32; 15] = [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256];
const K22: [u32; 15] = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
/// MPEG 音声の区切りの見出し: (版, 層, kbps, 周波数, モノラル)
fn mpa(b: &[u8], from: usize) -> Option<(&'static str, u32, u32, u32, bool)> {
    let mut i = from;
    while i + 4 <= b.len() {
        if b[i] != 0xFF || (b[i + 1] & 0xE0) != 0xE0 { i += 1; continue; }
        let v = (b[i + 1] >> 3) & 3; let l = (b[i + 1] >> 1) & 3; let br = (b[i + 2] >> 4) as usize; let sr = ((b[i + 2] >> 2) & 3) as usize;
        if v == 1 || l == 0 || br == 0 || br == 15 || sr == 3 { i += 1; continue; }
        let layer = 4 - l as u32;
        let t = if v == 3 { match layer { 1 => &K11, 2 => &K12, _ => &K13 } } else if layer == 1 { &K21 } else { &K22 };
        let ver = if v == 3 { "MPEG-1" } else if v == 2 { "MPEG-2" } else { "MPEG-2.5" };
        return Some((ver, layer, t[br], MPA_RATES[v as usize][sr], (b[i + 3] >> 6) == 3));
    }
    None
}
/// 【追加 0.9970】mpaHeader (audio-tags.ts)。見つかれば 1 で OUT_F64 = [層, kbps, 周波数, モノラル]、OUT_TEXT に版の名前
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mpa_header(p: *const u8, n: usize, from: f64) -> i32 { unsafe {
    let b = crate::bytes(p, n);
    text_clear();
    let f = if from.is_finite() && from >= 0.0 { from.ceil().min(n as f64) as usize } else { 0 };
    match mpa(b, f) {
        Some((ver, layer, kbps, rate, mono)) => {
            text_push_u16(&s(ver));
            let o = &mut *(&raw mut OUT_F64);
            o.clear(); o.extend_from_slice(&[layer as f64, kbps as f64, rate as f64, mono as u8 as f64]);
            1
        }
        None => 0,
    }
}}
fn read_mp3(r: &mut Rd, size: f64) -> R<Out> {   // MP3 のタグ (ID3) を読む
    let mut tags: Vec<(S, S)> = Vec::new();
    let at = read_id3v2(r, &mut tags)?;
    let head = r.rd(at, 65536.0)?;
    let m = mpa(head, 0);
    if m.is_none() && tags.is_empty() { return Ok(None); }
    let mut tech: Vec<S> = Vec::new();
    let mut codec = s("MP3");
    if let Some((ver, layer, kbps, rate, mono)) = m {
        codec = if layer == 3 { s(&format!("MP3 ({ver} Layer III)")) } else { s(&format!("{} Layer {}", ver, ["", "I", "II", "III"][layer as usize])) };
        tech.push(khz(rate)); tech.push(s(if mono { "モノラル" } else { "ステレオ" })); tech.push(s(&format!("{kbps} kbps (最初の区切り)")));
    }
    if tags.is_empty() && size >= 128.0 {
        let t = r.rd(size - 128.0, 128.0)?;
        if is(&ascii(t, 0, 3), "TAG") {
            tags.push((s("題名"), zstr(sub(t, 3, 33)))); tags.push((s("作者"), zstr(sub(t, 33, 63))));
            tags.push((s("録音・作成の日付"), zstr(sub(t, 93, 97)))); tags.push((s("コメント"), zstr(sub(t, 97, 127))));   // 1.1 の曲番号の前には 0 がある
        }
    }
    Ok(Some(finish(codec, tech, tags)))
}

// ---- FLAC ----
fn vorbis_name(k: &[u16]) -> Option<&'static str> {   // FLAC の Vorbis コメントの項目の名前を画面の言葉に (出さない項目は None)
    // JS の toUpperCase (ı → I、ſ → S なども)
    let u = String::from_utf16_lossy(k).to_uppercase();
    Some(match u.as_str() {
        "TITLE" => "題名", "ARTIST" => "作者", "ALBUM" => "アルバム", "DATE" => "録音・作成の日付", "COMMENT" | "DESCRIPTION" => "コメント", "ENCODER" | "ENCODED_BY" => "作ったソフト", _ => return None,
    })
}
fn read_flac(r: &mut Rd) -> R<Out> {   // FLAC のタグ (Vorbis コメント) を読む
    let mut p = 0.0f64;
    let h = r.rd(0.0, 10.0)?;
    if is(&ascii(h, 0, 3), "ID3") { p = 10.0 + syncsafe(h, 6) as f64; }
    if !is(&ascii(r.rd(p, 4.0)?, 0, 4), "fLaC") { return Ok(None); }
    p += 4.0;
    let mut tech: Vec<S> = Vec::new(); let mut tags: Vec<(S, S)> = Vec::new();
    for _ in 0..64 {
        let bh = r.rd(p, 4.0)?;
        if bh.len() < 4 { break; }
        let ty = bh[0] & 0x7f; let len = ((bh[1] as u32) << 16) | ((bh[2] as u32) << 8) | bh[3] as u32;
        if ty == 0 && len >= 18 {
            let st = r.rd(p + 4.0, 18.0)?;
            let rate = (g(st, 10) << 12) | (g(st, 11) << 4) | (g(st, 12) >> 4);
            let ch = ((g(st, 12) >> 1) & 7) + 1; let bits = (((g(st, 12) & 1) << 4) | (g(st, 13) >> 4)) + 1;
            tech.push(khz(rate)); tech.push(ch_name(ch)); tech.push(s(&format!("{bits} ビット")));
        } else if ty == 4 && len as f64 <= TAG_BYTES {
            let b = r.rd(p + 4.0, len as f64)?;
            let bl = b.len() as u64;
            let mut q: u64 = 4 + u32le(b, 0) as u64;
            let n2 = u32le(b, q); q += 4;
            let mut k = 0;
            while k < n2 && q + 4 <= bl {
                k += 1;
                let l = u32le(b, q) as u64; q += 4;
                let t = td(sub(b, q, q + l), &s("utf-8"), false).unwrap_or_default(); q += l;
                if let Some(e) = t.iter().position(|&c| c == 61)
                    && e > 0 && let Some(nm) = vorbis_name(&t[..e]) { tags.push((s(nm), t[e + 1..].to_vec())); }
            }
        }
        p += 4.0 + len as f64;
        if bh[0] & 0x80 != 0 { break; }
    }
    Ok(Some(finish(s("FLAC"), tech, tags)))
}

fn read_any(r: &mut Rd, size: f64, name: &[u16]) -> R<Out> {   // 先頭の印と拡張子から WAV・FLAC・MP3 の読みに分ける (どれでもなければ None)
    // (/\.([^.]+)$/.exec(name)?.[1] || '').toLowerCase()
    let ext = match name.iter().rposition(|&c| c == 46) { Some(d) if d + 1 < name.len() => lower(&name[d + 1..]), _ => S::new() };
    let h = r.rd(0.0, 12.0)?;
    let id = ascii(h, 0, 4);
    if (is(&id, "RIFF") || is(&id, "RF64")) && is(&ascii(h, 8, 4), "WAVE") { return read_wav(r, size); }
    if is(&id, "fLaC") || is(&ext, "flac") { return read_flac(r); }
    if is(&ext, "mp3") || is(&ascii(h, 0, 3), "ID3") || (g(h, 0) == 0xFF && (g(h, 1) & 0xE0) == 0xE0) { return read_mp3(r, size); }
    Ok(None)
}

/// 頭から読み直す。0 = 読めた (OUT_F64 = [方式, 行の数, (項目, 値)…]、文字は OUT_TEXT の (位置, 長さ))、
/// 1 = 次を読んでほしい (OUT_F64 = [位置, 長さ])、2 = 分からない形 (null)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn audio_run(size: f64, np: *const u16, nn: usize) -> i32 { unsafe {
    let name: &[u16] = if nn == 0 { &[] } else { std::slice::from_raw_parts(np, nn) };
    let cache = &*(&raw const CACHE);
    let mut r = Rd { c: cache, i: 0 };
    let o = &mut *(&raw mut OUT_F64);
    o.clear();
    text_clear();
    match read_any(&mut r, size, name) {
        Err(Need(off, len)) => { o.push(off); o.push(len); 1 }
        Ok(None) => 2,
        Ok(Some((codec, rows))) => {
            let (a, b) = text_push_u16(&codec); o.push(a); o.push(b);
            o.push(rows.len() as f64);
            for (k, v) in rows { let (a, b) = text_push_u16(&k); o.push(a); o.push(b); let (a, b) = text_push_u16(&v); o.push(a); o.push(b); }
            0
        }
    }
}}
