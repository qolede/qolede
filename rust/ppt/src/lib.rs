// 【追加 0.10751】PowerPoint 97-2003 (.ppt) の予備の読み取り (自前、[MS-PPT] ほかの公開仕様から)。
// 段 1 (0.10751): 複合文書・現在の利用者・UserEdit の鎖・持続オブジェクトの表・文書・スライドの一覧・暗号 (RC4 CryptoAPI)。
// JS からの呼び方 (src/app/formats/office/ppt-wasm.ts):
//   alloc(n) → 置き場の位置。そこにファイルのバイト、続けて合言葉 (UTF-8) を置き、ppt_open(ファイルの長さ, 合言葉の長さ (無ければ -1)) を呼ぶ。
//   結果は JSON (out_ptr・out_len)。{"ok":1,"w":…,"h":…,"slides":[…],…} か {"ok":0,"err":"…"}。
mod cfb;
mod crypt;
mod doc;
mod rec;

use std::fmt::Write as _;

static mut BUF: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();
static mut DOC: Option<doc::Doc> = None;

#[allow(static_mut_refs)]
#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    unsafe { BUF = vec![0u8; n]; BUF.as_mut_ptr() }
}
#[allow(static_mut_refs)]
#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 { unsafe { OUT.as_ptr() } }
#[allow(static_mut_refs)]
#[no_mangle]
pub extern "C" fn out_len() -> usize { unsafe { OUT.len() } }

fn esc(o: &mut String, s: &str) {
    o.push('"');
    for c in s.chars() {
        match c { '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), c if (c as u32) < 0x20 => { let _ = write!(o, "\\u{:04x}", c as u32); } c => o.push(c) }
    }
    o.push('"');
}

#[allow(static_mut_refs)]
#[no_mangle]
pub extern "C" fn ppt_open(len: usize, pw_len: i32) -> i32 {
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
            let _ = write!(o, ",\"encrypted\":{},\"notes\":{},\"masters\":{},\"slides\":[", d.encrypted as u8, d.notes, d.masters.len());
            for (i, s) in d.slides.iter().enumerate() {
                if i > 0 { o.push(','); }
                let _ = write!(o, "{{\"id\":{},\"persist\":{},\"master\":{},\"pos\":{},\"len\":{}}}", s.id, s.persist, s.master, s.rec.pos, s.rec.end - s.rec.pos);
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
