// 【追加 0.12101】Outlook のメール (.msg・.oft) を MIME (.eml) の形に組み直す。表示は .eml と同じ道 (mime.rs → formats/text/mail-view)。
// 器は複合文書 (CFB) で cfb crate (MIT)、本文の圧縮 RTF は compressed-rtf crate (Microsoft、MIT) で読む。中身の決まりは
// [MS-OXMSG] (ストリーム名 __substg1.0_<番号 4 桁><型 4 桁>) と [MS-OXPROPS] (番号)。
//
//  ・文字: 型 001F は UTF-16LE。型 001E はコードページの文字 (PR_MESSAGE_CODEPAGE・PR_INTERNET_CPID。無ければ UTF-8 として
//    正しければ UTF-8、でなければ Shift_JIS)。
//  ・本文: 文字の本文 (1000) と HTML (1013) をある分だけ出す。HTML が無ければ圧縮 RTF (1009) に包まれた元の HTML を取り出す
//    (rtf_html.rs)。本文が 1 つも取れないものは「本文.rtf」を添付にする。
//  ・添付: 中身 (37010102)。添付されたメール (3701000D) は message/rfc822 にする (入れ子は MSG_DEPTH まで)。
//    OLE の埋め込み (ほかの 3701000D) は中身を取り出さない。
//  ・読む量の合計は MSG_OUT の半分まで (base64 で 4/3 倍に増えるため)。超えた添付は名前に「(中身を取り出せません)」を付けて空で出す。壊れた入力で panic (abort) しないよう、長さは確かめてから読む。
use std::io::{Cursor, Read};

use encoding_rs::Encoding;

use super::rtf_html;
use crate::set_result;

const MSG_DEPTH: u32 = 5;
const MSG_ITEMS: u32 = 2000;               // 宛先・添付の数の上限 (それぞれ)
const MSG_OUT: usize = 256 * 1024 * 1024;  // 組み直した .eml の上限

type Cfb<'a> = cfb::CompoundFile<Cursor<&'a [u8]>>;   // メモリーの上の複合文書

struct Cx<'a> { f: Cfb<'a>, left: usize }  // left はあと写せるバイト数 (壊れた鎖が同じ所を何度も指しても膨らまない)

impl Cx<'_> {
    fn bytes(&mut self, path: &str) -> Option<Vec<u8>> {   // ストリームを丸ごと読む (残りの量を超えるものは読まない)
        let mut s = self.f.open_stream(path).ok()?;
        if s.len() > self.left as u64 { return None; }
        let mut v = Vec::new();
        v.try_reserve_exact(s.len() as usize).ok()?;
        s.read_to_end(&mut v).ok()?;
        self.left = self.left.saturating_sub(v.len());
        Some(v)
    }
}

/// __properties_version1.0 の固定長の値 (番号 → 8 バイト)。head は見出しのバイト数
struct Props(Vec<(u16, u64)>);
impl Props {
    fn read(cx: &mut Cx, dir: &str, head: usize) -> Props {   // 入れ物 dir の固定長の値を全部読む (無ければ空)
        let v = cx.bytes(&format!("{dir}__properties_version1.0")).unwrap_or_default();
        Props(v.get(head..).unwrap_or(&[]).as_chunks::<16>().0.iter().take(4096).map(|e| {
            (u16::from_le_bytes([e[2], e[3]]), u64::from_le_bytes([e[8], e[9], e[10], e[11], e[12], e[13], e[14], e[15]]))
        }).collect())
    }
    fn get(&self, id: u16) -> Option<u64> { self.0.iter().find(|p| p.0 == id).map(|p| p.1) }   // 番号 id の値 (8 バイト)
    fn int(&self, id: u16) -> Option<u32> { self.get(id).map(|v| v as u32) }   // 番号 id の値を 32 ビットの整数で
}

fn code_page(cp: u32) -> Option<&'static Encoding> {   // Windows のコードページ番号 → encoding_rs
    let label: &str = match cp {
        932 => "shift_jis", 65001 => "utf-8", 1200 => "utf-16le", 1201 => "utf-16be",
        50220..=50222 => "iso-2022-jp", 20932 | 51932 => "euc-jp", 936 => "gbk", 54936 => "gb18030",
        949 | 51949 => "euc-kr", 950 => "big5", 874 => "windows-874", 866 => "ibm866",
        1250 => "windows-1250", 1251 => "windows-1251", 1252 | 20127 | 28591 => "windows-1252", 1253 => "windows-1253",
        1254 | 28599 => "windows-1254", 1255 => "windows-1255", 1256 => "windows-1256", 1257 => "windows-1257", 1258 => "windows-1258",
        28592 => "iso-8859-2", 28595 => "iso-8859-5", 28597 => "iso-8859-7", 28605 => "iso-8859-15",
        _ => return None,
    };
    Encoding::for_label(label.as_bytes())
}

/// 型 001E の文字のコードページを決める元: メッセージのコードページ (0x3FFD)・インターネットのコードページ (0x3FDE。本文と HTML のもの)・
/// 作った環境の言語 (0x3FF1)。件名・名前などは 0x3FFD、無ければ言語のもの。0x3FDE は、2 バイトの東アジアのものか、言語が分からないときに使う
#[derive(Clone, Copy)]
struct Cp { message: Option<u32>, internet: Option<u32>, locale: Option<u32> }

impl Cp {
    fn general(&self, b: &[u8]) -> Option<u32> {
        if self.message.is_some_and(|c| code_page(c).is_some()) { return self.message; }
        // UTF-8 と書いてあって中身も UTF-8 ならそのまま (そう書き出す道具がある)
        if self.internet == Some(65001) && std::str::from_utf8(b).is_ok() { return self.internet; }
        let a = match self.internet {
            Some(50220..=50222 | 20932 | 51932) => Some(932),
            Some(51949) => Some(949),
            Some(54936) => Some(936),
            Some(65001 | 1200 | 1201) => None,
            c => c.filter(|&c| code_page(c).is_some()),
        };
        if matches!(a, Some(932 | 936 | 949 | 950)) { return a; }
        self.locale.and_then(locale_code_page).or(a)
    }
    /// 本文 (テキスト・HTML): 0x3FDE で誤り無く読めるならそれ、でなければ件名などと同じ
    fn body(&self, b: &[u8]) -> Option<u32> {
        if self.message.is_some_and(|c| code_page(c).is_some()) { return self.message; }
        if let Some(e) = self.internet.and_then(code_page)
            && !(matches!(self.internet, Some(50220..=50222)) && !b.is_ascii())
            && !e.decode_without_bom_handling(b).1 { return self.internet; }
        self.general(b)
    }
}

/// 言語の番号 (LCID) の ANSI のコードページ。Unicode だけの言語は None
fn locale_code_page(lcid: u32) -> Option<u32> {
    Some(match lcid & 0x3FF {
        0x11 => 932, 0x12 => 949,
        0x04 => if matches!(lcid & 0xFFFF, 0x0404 | 0x0C04 | 0x1404) { 950 } else { 936 },
        0x1E => 874, 0x2A => 1258, 0x01 | 0x20 | 0x29 => 1256, 0x0D => 1255, 0x08 => 1253, 0x1F => 1254,
        0x25..=0x27 => 1257,
        0x02 | 0x19 | 0x22 | 0x23 | 0x2F => 1251,
        0x1A => if matches!(lcid & 0xFFFF, 0x0C1A | 0x201A | 0x1C1A | 0x281A) { 1251 } else { 1250 },
        0x05 | 0x0E | 0x15 | 0x18 | 0x1B | 0x1C | 0x24 => 1250,
        0x03 | 0x06 | 0x07 | 0x09 | 0x0A | 0x0B | 0x0C | 0x0F | 0x10 | 0x13 | 0x14 | 0x16 | 0x1D | 0x21 | 0x2D | 0x36 | 0x38 | 0x3E => 1252,
        _ => return None,
    })
}

fn ansi(b: &[u8], cp: Option<u32>) -> String {   // 型 001E の文字
    if let Some(e) = cp.and_then(code_page) { return e.decode_without_bom_handling(b).0.into_owned(); }
    match std::str::from_utf8(b) { Ok(s) => s.to_string(), Err(_) => encoding_rs::SHIFT_JIS.decode_without_bom_handling(b).0.into_owned() }
}
fn text(cx: &mut Cx, dir: &str, id: u16, cp: Cp) -> Option<String> {   // 文字の値 (001F が先、無ければ 001E)
    let s = if let Some(b) = cx.bytes(&format!("{dir}__substg1.0_{id:04X}001F")) {
        let u: Vec<u16> = b.as_chunks::<2>().0.iter().map(|&c| u16::from_le_bytes(c)).collect();
        String::from_utf16_lossy(&u)
    } else {
        let b = cx.bytes(&format!("{dir}__substg1.0_{id:04X}001E"))?;
        let page = if matches!(id, 0x1000 | 0x1013) { cp.body(&b) } else { cp.general(&b) };
        ansi(&b, page)
    };
    let s = s.trim_end_matches('\0');
    if s.is_empty() { None } else { Some(s.to_string()) }
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
fn base64(out: &mut Vec<u8>, data: &[u8], wrap: bool) {   // data を base64 にして足す。wrap なら 76 字ごとに改行する
    let mut col = 0;
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { B64[((n >> (18 - 6 * i)) & 63) as usize] } else { b'=' });
        }
        col += 4;
        if wrap && col >= 76 { out.extend_from_slice(b"\r\n"); col = 0; }
    }
    if wrap && col > 0 { out.extend_from_slice(b"\r\n"); }
}

fn word(out: &mut Vec<u8>, s: &str) {   // 見出しの値を RFC 2047 の符号語にする (改行などは中に入るので見出しを割らない)
    out.extend_from_slice(b"=?UTF-8?B?");
    base64(out, s.as_bytes(), false);
    out.extend_from_slice(b"?=");
}

fn header(out: &mut Vec<u8>, name: &str, value: &str) {   // 見出しを 1 行足す (値はいつも符号語)
    out.extend_from_slice(name.as_bytes());
    out.extend_from_slice(b": ");
    word(out, value);
    out.extend_from_slice(b"\r\n");
}

fn percent(s: &str) -> String {   // RFC 2231 の name*=UTF-8''… の値
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_' { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn token_ok(s: &str) -> bool {   // Content-Type の「種類/種別」として書けるか
    let mut it = s.split('/');
    let ok = |p: &str| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b"+-._".contains(&b));
    matches!((it.next(), it.next(), it.next()), (Some(a), Some(b), None) if ok(a) && ok(b))
}

/// FILETIME (1601 年からの 100 ns) → "Fri, 25 Dec 2026 01:11:00 +0000"
fn date(ft: u64) -> Option<String> {
    let secs = (ft / 10_000_000).checked_sub(11_644_473_600)? as i64;
    if secs > 253_402_300_799 { return None; }
    let (days, t) = (secs / 86400, secs % 86400);
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    const WD: [&str; 7] = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
    const MO: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    Some(format!("{}, {d:02} {} {y} {:02}:{:02}:{:02} +0000", WD[(days % 7) as usize], MO[(m - 1) as usize], t / 3600, t / 60 % 60, t % 60))
}

fn address(name: Option<String>, mail: Option<String>) -> Option<String> {   // 名前と住所を「名前 <住所>」の 1 つの文字にする (片方だけならその片方)
    match (name, mail) {
        (Some(n), Some(m)) if m.contains('@') && n != m => Some(format!("{n} <{m}>")),
        (Some(n), _) => Some(n),
        (None, m) => m,
    }
}

/// dir ("/" で終わる) の下の __recip・__attach の入れ物の名前 (番号順)
fn children(cx: &mut Cx, dir: &str, prefix: &str) -> Vec<String> {
    let Ok(rd) = cx.f.read_storage(dir) else { return Vec::new() };
    let mut v: Vec<String> = rd.filter(|e| e.is_storage() && e.name().starts_with(prefix)).map(|e| format!("{dir}{}/", e.name())).take(MSG_ITEMS as usize).collect();
    v.sort();
    v
}

struct Part { head: Vec<u8>, body: Vec<u8> }   // MIME の部分 (見出しと、符号化した中身)

fn leaf(ctype: &str, extra: &str, data: &[u8]) -> Part {   // データ 1 つを base64 の部分にする。extra は足す見出し (行ごとに CRLF で終わる)
    let head = format!("Content-Type: {ctype}\r\nContent-Transfer-Encoding: base64\r\n{extra}").into_bytes();
    let mut body = Vec::with_capacity(data.len() / 3 * 4 + data.len() / 57 * 2 + 8);
    base64(&mut body, data, true);
    Part { head, body }
}

/// 部分を multipart にまとめる。level で境界の字を変える (本文は base64 なので中身とはぶつからない)
fn multipart(kind: &str, level: &str, parts: Vec<Part>) -> Part {
    let b = format!("=_qd_{level}");
    let head = format!("Content-Type: multipart/{kind}; boundary=\"{b}\"\r\n").into_bytes();
    let mut body = Vec::new();
    for p in parts {
        body.extend_from_slice(format!("--{b}\r\n").as_bytes());
        body.extend_from_slice(&p.head);
        body.extend_from_slice(b"\r\n");
        body.extend_from_slice(&p.body);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{b}--\r\n").as_bytes());
    Part { head, body }
}

/// 見出しから始まる MIME の部分を、見出しと中身に分ける (Content-Type の見出しと空の行が無ければ None)
fn mime_entity(d: &[u8]) -> Option<Part> {
    let at = d.windows(4).take(1 << 16).position(|w| w == b"\r\n\r\n")?;
    let head = &d[..at + 2];
    if !head.get(..13)?.eq_ignore_ascii_case(b"content-type:") && !head.windows(15).any(|w| w.eq_ignore_ascii_case(b"\r\ncontent-type:")) { return None; }
    Some(Part { head: head.to_vec(), body: d[at + 4..].to_vec() })
}

/// 圧縮 RTF (PR_RTF_COMPRESSED) を RTF にする。頭 16 バイト = 後ろの長さ・戻した長さ・種類・CRC
/// 【修正 0.12181】crate は、頭が 16 バイトより短いものと、無圧縮で長さが合わないものに panic する (部品ごと止まり、件名や添付も出せない)。
///   無圧縮はここで切り出し、圧縮したものだけを crate に渡す。後ろに余分なバイトがあるものは、頭に書かれた長さで切ってから渡す
fn rtf_body(c: &[u8]) -> Option<Vec<u8>> {
    let at = |i: usize| c.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
    let (packed, raw, kind) = (at(0)?, at(4)?, at(8)?);
    let body = c.get(16..)?;
    if kind == 0x414C_454D { return Some(body[..raw.min(body.len())].to_vec()); }   // "MELA" = 無圧縮
    if raw > c.len().saturating_mul(16).min(MSG_OUT) { return None; }   // crate は書かれた長さを先に確保する
    let end = packed.saturating_add(4).min(c.len());
    if end < 16 { return None; }
    let rtf = compressed_rtf::decompress_rtf(&c[..end]).ok()?;
    Some(rtf.chars().map(|c| c as u32 as u8).collect())   // crate は 1 バイトを 1 字にして返す
}

fn message(cx: &mut Cx, dir: &str, prop_head: usize, depth: u32) -> Vec<u8> {   // 入れ物 dir のメール 1 通を .eml の形にする。prop_head は固定長の値の見出しの大きさ、depth は添付されたメールの入れ子の深さ
    let props = Props::read(cx, dir, prop_head);
    let cp = Cp { message: props.int(0x3FFD), internet: props.int(0x3FDE), locale: props.int(0x3FF1) };
    let mut out = Vec::new();
    if let Some(s) = text(cx, dir, 0x0037, cp) { header(&mut out, "Subject", &s); }
    // 差出人 (From) は代理で送ったときの本人 (PidTagSentRepresenting*)。無ければ送った人 (PidTagSender*)。名前と住所は同じ側から取る ([MS-OXCMAIL])
    let from = address(text(cx, dir, 0x0042, cp), text(cx, dir, 0x5D02, cp).or_else(|| text(cx, dir, 0x0065, cp)))
        .or_else(|| address(text(cx, dir, 0x0C1A, cp), text(cx, dir, 0x5D01, cp).or_else(|| text(cx, dir, 0x0C1F, cp))));
    if let Some(s) = from { header(&mut out, "From", &s); }
    // 宛先。__recip の入れ物があれば住所まで出し、無ければ表示用の名前の並び (0E04・0E03)
    let (mut to, mut cc) = (Vec::new(), Vec::new());
    for r in children(cx, dir, "__recip_version1.0_") {
        let p = Props::read(cx, &r, 8);
        let who = address(text(cx, &r, 0x3001, cp), text(cx, &r, 0x39FE, cp).or_else(|| text(cx, &r, 0x3003, cp)));
        let Some(who) = who else { continue };
        match p.int(0x0C15) { Some(2) => cc.push(who), Some(3) => {}, _ => to.push(who) }
    }
    for (name, list, id) in [("To", to, 0x0E04u16), ("Cc", cc, 0x0E03)] {
        let v = if list.is_empty() { text(cx, dir, id, cp) } else { Some(list.join("; ")) };
        if let Some(s) = v { header(&mut out, name, &s); }
    }
    if let Some(d) = props.get(0x0039).or_else(|| props.get(0x0E06)).and_then(date) {
        out.extend_from_slice(format!("Date: {d}\r\n").as_bytes());
    }
    out.extend_from_slice(b"MIME-Version: 1.0\r\n");

    let level = |k: &str| format!("{depth}{k}");
    let mut plain = text(cx, dir, 0x1000, cp);
    let mut html = if let Some(h) = cx.bytes(&format!("{dir}__substg1.0_10130102")) {
        let cs = props.int(0x3FDE).and_then(code_page).map_or("utf-8", |e| e.name());
        Some(leaf(&format!("text/html; charset={cs}"), "", &h))
    } else {
        text(cx, dir, 0x1013, cp).map(|s| leaf("text/html; charset=utf-8", "", s.as_bytes()))
    };
    // HTML の本文が無いときは、圧縮 RTF に包まれた元の本文を取り出す ([MS-OXRTFEX])
    let mut rtf = None;
    if html.is_none() && let Some(bytes) = cx.bytes(&format!("{dir}__substg1.0_10090102")).and_then(|c| rtf_body(&c)) {
        match rtf_html::deencapsulate(&bytes, &code_page) {
            Some((true, s)) => html = Some(leaf("text/html; charset=utf-8", "", s.as_bytes())),
            Some((false, s)) => { plain.get_or_insert(s); }
            None => rtf = Some(bytes),
        }
    }
    let mut bodies = Vec::new();
    if let Some(s) = plain { bodies.push(leaf("text/plain; charset=utf-8", "", s.as_bytes())); }
    bodies.extend(html);
    let mut parts = Vec::new();
    let no_body = bodies.is_empty();
    match bodies.len() {
        0 => {}
        1 => parts.append(&mut bodies),
        _ => parts.push(multipart("alternative", &level("a"), bodies)),
    }
    if no_body && let Some(bytes) = rtf {
        parts.push(leaf("application/rtf", &format!("Content-Disposition: attachment; filename*=UTF-8''{}\r\n", percent("本文.rtf")), &bytes));
    }
    for (i, a) in children(cx, dir, "__attach_version1.0_").into_iter().enumerate() {
        let p = Props::read(cx, &a, 8);
        let name = text(cx, &a, 0x3707, cp).or_else(|| text(cx, &a, 0x3704, cp)).or_else(|| text(cx, &a, 0x3001, cp));
        let inner = format!("{a}__substg1.0_3701000D/");
        if p.int(0x3705) == Some(5) && cx.f.is_storage(&inner) {
            if depth < MSG_DEPTH {
                let body = message(cx, &inner, 24, depth + 1);
                let head = "Content-Type: message/rfc822\r\nContent-Disposition: attachment\r\n".to_string().into_bytes();
                parts.push(Part { head, body });
            }
            continue;
        }
        let name = name.unwrap_or_else(|| format!("添付{}", i + 1));
        let data = cx.bytes(&format!("{a}__substg1.0_37010102"));
        let name = if data.is_some() { name } else { format!("{name} (中身を取り出せません)") };
        let mime = text(cx, &a, 0x370E, cp).filter(|m| token_ok(m)).unwrap_or_else(|| "application/octet-stream".into());
        // 【追加 0.12322】署名つきのメール (IPM.Note.SMIME.MultipartSigned) は、本文と添付を丸ごと 1 つの添付 (smime.p7m、中身は
        //   multipart/signed の MIME) にしまう。ほどいて、中の本文と添付がふつうのメールと同じに出るようにする
        if mime.starts_with("multipart/") && let Some(part) = data.as_deref().and_then(mime_entity) { parts.push(part); continue; }
        let cid = text(cx, &a, 0x3712, cp).map(|c| c.chars().filter(|c| !c.is_control() && *c != '<' && *c != '>').collect::<String>());
        // 本文の HTML が cid: で引く画像は inline (一覧に出るのは引かれなかったものだけ)
        let disp = if cid.is_some() && mime.starts_with("image/") { "inline" } else { "attachment" };
        let mut extra = format!("Content-Disposition: {disp}; filename*=UTF-8''{}\r\n", percent(&name));
        if let Some(c) = cid { extra.push_str(&format!("Content-ID: <{c}>\r\n")); }
        parts.push(leaf(&mime, &extra, &data.unwrap_or_default()));
    }
    let whole = multipart("mixed", &level("m"), parts);
    out.extend_from_slice(&whole.head);
    out.extend_from_slice(b"\r\n");
    out.extend_from_slice(&whole.body);
    out
}

/// .msg を .eml に組み直す (結果は RESULT)。0 = 組み直せた、1 = 複合文書として読めない、2 = メールでない (ほかの複合文書)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn msg_to_eml(p: *const u8, n: usize) -> i32 { unsafe {
    let data: &[u8] = if n == 0 { &[] } else { std::slice::from_raw_parts(p, n) };
    let Ok(f) = cfb::CompoundFile::open(Cursor::new(data)) else { return 1 };
    if !f.is_stream("/__properties_version1.0") { return 2; }
    let mut cx = Cx { f, left: MSG_OUT / 2 };
    set_result(message(&mut cx, "/", 32, 0));
    0
}}
