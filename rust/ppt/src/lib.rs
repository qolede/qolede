// 【追加 0.10751】PowerPoint 97-2003 (.ppt) の予備の読み取り (自前、[MS-PPT] ほかの公開仕様から)。
// 段 1 (0.10751): 複合文書・現在の利用者・UserEdit の鎖・持続オブジェクトの表・文書・スライドの一覧・暗号 (RC4 CryptoAPI)。
// JS からの呼び方 (src/app/formats/office/ppt-wasm.ts):
//   alloc(n) → 置き場の位置。そこにファイルのバイト、続けて合言葉 (UTF-8) を置き、ppt_open(ファイルの長さ, 合言葉の長さ (無ければ -1)) を呼ぶ。
//   結果は JSON (out_ptr・out_len)。{"ok":1,"w":…,"h":…,"slides":[…],…} か {"ok":0,"err":"…"}。
mod art;
mod cfb;
mod crypt;
mod doc;
mod geom;
mod pict;
mod rec;
mod render;
mod repair;
mod slide;
mod text;

use std::fmt::Write as _;

static mut BUF: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();
static mut DOC: Option<doc::Doc> = None;
static mut TODAY: Vec<String> = Vec::new();

#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {   // n バイトの入力の置き場を返す
    unsafe { BUF = vec![0u8; n]; BUF.as_mut_ptr() }
}
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 { unsafe { OUT.as_ptr() } }   // 結果の場所
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> usize { unsafe { OUT.len() } }   // 結果のバイト数

fn esc(o: &mut String, s: &str) {   // JSON の文字として足す
    o.push('"');
    for c in s.chars() {
        match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), c if (c as u32) < 0x20 => { let _ = write!(o, "\\u{:04x}", c as u32); } c => o.push(c) }
    }
    o.push('"');
}

#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn ppt_open(len: usize, pw_len: i32) -> i32 {   // 置いたファイルを開く (pw_len が負ならパスワード無し)
    let (file, pw) = unsafe {
        let n = len.min(BUF.len());
        let pw = if pw_len >= 0 { let e = (n + pw_len as usize).min(BUF.len()); Some(String::from_utf8_lossy(&BUF[n..e]).into_owned()) } else { None };
        (&BUF[..n], pw)
    };
    let mut o = String::new();
    let r = doc::open(file, pw.as_deref());
    let ok = match r {
        Err(e) => { o.push_str("{\"ok\":0,\"err\":"); esc(&mut o, e.code()); o.push('}'); unsafe { DOC = None; } 0 }
        Ok(d) => {
            let _ = write!(o, "{{\"ok\":1,\"w\":{},\"h\":{},\"mode\":", d.w, d.h);
            esc(&mut o, d.mode);
            let _ = write!(o, ",\"encrypted\":{},\"notes\":{},\"masters\":[", d.encrypted as u8, d.notes);
            for (i, s) in d.masters.iter().enumerate() {
                if i > 0 { o.push(','); }
                let (pos, len) = s.rec.map_or((0, 0), |r| (r.pos, r.end - r.pos));
                let _ = write!(o, "{{\"id\":{},\"persist\":{},\"master\":{},\"pos\":{},\"len\":{}}}", s.id, s.persist, s.master, pos, len);
            }
            o.push_str("],\"slides\":[");
            for (i, s) in d.slides.iter().enumerate() {
                if i > 0 { o.push(','); }
                let (pos, len) = s.rec.map_or((0, 0), |r| (r.pos, r.end - r.pos));
                let _ = write!(o, "{{\"id\":{},\"persist\":{},\"master\":{},\"pos\":{},\"len\":{}}}", s.id, s.persist, s.master, pos, len);
            }
            o.push_str("],\"diag\":[");
            for (i, g) in d.diag.iter().take(50).enumerate() { if i > 0 { o.push(','); } esc(&mut o, g); }
            o.push_str("]}");
            unsafe { DOC = Some(d); }
            1
        }
    };
    unsafe { OUT = o.into_bytes(); }
    ok
}

/// 【追加 0.13011】表示用ライブラリに渡す前に、置いたファイル (BUF の先頭 len バイト) の図形の記録を直す。直したら 1 (結果は out_ptr・out_len)。
/// 【変更 0.13061】rescue が 0 でないときは、ライブラリが断った文書のための直しも加える。大きさの変わることがある
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn ppt_repair(len: usize, rescue: i32) -> usize {
    unsafe {
        let n = len.min(BUF.len());
        match repair::repair(&BUF[..n], rescue != 0) { Some(v) => { OUT = v; 1 } None => 0 }
    }
}
/// 【追加 0.10752】開いた文書のスライド (kind 0) かマスター (kind 1) の i 番目の図形と本文 (JSON)。無ければ 0
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn ppt_slide(kind: i32, i: usize) -> i32 {
    let o = unsafe {
        let Some(d) = DOC.as_ref() else { OUT.clear(); return 0 };
        let list = if kind == 1 { &d.masters } else { &d.slides };
        let Some(sr) = list.get(i) else { OUT.clear(); return 0 };
        slide::slide_json(d, sr)
    };
    unsafe { OUT = o.into_bytes(); }
    1
}
/// 【追加 0.10752】開いた文書の書体の一覧と文字の書式 (JSON)
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn ppt_info() -> i32 {
    let o = unsafe { let Some(d) = DOC.as_ref() else { OUT.clear(); return 0 }; slide::info_json(d) };
    unsafe { OUT = o.into_bytes(); }
    1
}
/// 【追加 0.10753】図の番号 (1 から、図形の性質 pib) の中身を OUT に置き、種類 (1 PNG・2 JPEG・3 BMP・4 TIFF・5 EMF・6 WMF・7 PICT) を返す。無ければ 0
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn ppt_blip(pib: usize) -> i32 {
    let (k, v) = unsafe {
        let Some(d) = DOC.as_ref() else { OUT.clear(); return 0 };
        let store = art::blip_store(&d.s, d.doc);
        match pib.checked_sub(1).and_then(|i| store.get(i)) {
            Some(b) if b.off != usize::MAX => if b.embedded { art::blip_bytes(&d.s, b.off, 256 << 20) } else { art::blip_bytes(&d.pics, b.off, 256 << 20) },
            _ => (0, vec![]),
        }
    };
    unsafe { OUT = v; }
    k as i32
}
/// 【追加 0.10754】今日の日付の文字 (日付の形 0〜12 の順に改行で区切ったもの。BUF の先頭 len バイト) を置く。日付の欄に使う
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn ppt_today(len: usize) {
    unsafe { let n = len.min(BUF.len()); TODAY = String::from_utf8_lossy(&BUF[..n]).split('\n').map(|x| x.to_string()).collect(); }
}
/// 【追加 0.10754】開いた文書のスライド (kind 0) かマスター (kind 1) の i 番目を SVG にする。無ければ 0
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn ppt_svg(kind: i32, i: usize) -> i32 {
    let o = unsafe {
        let Some(d) = DOC.as_ref() else { OUT.clear(); return 0 };
        let list = if kind == 1 { &d.masters } else { &d.slides };
        let Some(sr) = list.get(i) else { OUT.clear(); return 0 };
        render::svg(d, sr, kind as u8, i + 1, &TODAY)
    };
    unsafe { OUT = o.into_bytes(); }
    1
}
/// 【追加 0.10754】最後に ppt_blip で読んだ EMF・WMF・PICT の幅・高さ (EMU。無ければ 0)
#[unsafe(no_mangle)]
pub extern "C" fn ppt_blip_w() -> u32 { unsafe { art::LAST_EXT.0 } }
#[unsafe(no_mangle)]
pub extern "C" fn ppt_blip_h() -> u32 { unsafe { art::LAST_EXT.1 } }   // 高さ
/// 【追加 0.10755】最後に ppt_blip で読んだ PICT (種類 7) を SVG にして OUT に置く。描けなければ 0 (OUT は空)
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn ppt_pict() -> i32 {
    unsafe {
        match pict::to_svg(&OUT) { Some(s) => { OUT = s.into_bytes(); 1 } None => { OUT.clear(); 0 } }
    }
}
/// 【追加 0.10755】試験用: BUF の先頭 len バイトの PICT を SVG にして OUT に置く。描けなければ 0
#[allow(static_mut_refs)]
#[unsafe(no_mangle)]
pub extern "C" fn ppt_pict_buf(len: usize) -> i32 {
    unsafe {
        let n = len.min(BUF.len());
        match pict::to_svg(&BUF[..n]) { Some(s) => { OUT = s.into_bytes(); 1 } None => { OUT.clear(); 0 } }
    }
}
