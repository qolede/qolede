// 【追加 0.10001】Markdown を HTML にする部品 (formats/text/md-render.ts が使う)。0.9992 までは同梱の markdown-it 15.1.0 (JS) だった。
// 作者の決定 (2026-12-19、「Rust の OSS に換える」の検討の後): comrak 1.4.0 (BSD-2-Clause) で読み、HTML は前と同じ印で書く。
// 接続は C 風の関数とバイト列の受け渡しだけで、wasm-bindgen は使わない。
//   alloc(n) で入力 (UTF-8) の置き場を取り、JS が書き込んで render(n, seq) を呼ぶ。seq は脚注の id に付ける文書ごとの番号 (qdmd<seq>)。
//   HTML (UTF-8) は out_ptr() から out_len() バイト。
// panic は abort (trap) になる。JS はそのとき部品を起こし直し、文字のまま出す。
mod linkify;
mod render;
mod uc_p;
mod url;

static mut IN: Vec<u8> = Vec::new();
static mut OUT: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn alloc(n: usize) -> *mut u8 {   // n バイトの入力の置き場を返す (取れなければ null)
    let v = unsafe { &mut *core::ptr::addr_of_mut!(IN) };
    *v = Vec::new();
    if v.try_reserve_exact(n).is_err() { return core::ptr::null_mut(); }
    v.resize(n, 0);
    v.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn render(n: usize, seq: u32) -> u32 {   // 置いた Markdown を HTML にする
    let input = unsafe { &*core::ptr::addr_of!(IN) };
    let text = String::from_utf8_lossy(&input[..n.min(input.len())]);
    let html = to_html(&text, seq);
    let out = unsafe { &mut *core::ptr::addr_of_mut!(OUT) };
    *out = html.into_bytes();
    unsafe { *core::ptr::addr_of_mut!(IN) = Vec::new(); }
    0
}

#[no_mangle]
pub extern "C" fn out_ptr() -> *const u8 { unsafe { (*core::ptr::addr_of!(OUT)).as_ptr() } }   // 結果の HTML の場所
#[no_mangle]
pub extern "C" fn out_len() -> usize { unsafe { (*core::ptr::addr_of!(OUT)).len() } }   // 結果の HTML のバイト数

fn js_blank_end(s: &str) -> bool { s.chars().all(url::js_space) }   // 残りが空白だけか (JS の \s と同じ字)

/// Markdown を HTML にする (先頭の --- で囲んだ設定は、コードの塊として出す)
pub fn to_html(text: &str, seq: u32) -> String {
    let t = text.strip_prefix('\u{feff}').unwrap_or(text);
    let src = t.replace("\r\n", "\n").replace('\r', "\n");
    let mut body: &str = &src;
    let mut head = String::new();
    let lines: Vec<&str> = src.splitn(83, '\n').take(82).collect();
    if lines.first().map_or(false, |l| l.starts_with("---") && js_blank_end(&l[3..])) {
        let is_end = |l: &str| (l.starts_with("---") && js_blank_end(&l[3..])) || (l.starts_with("...") && js_blank_end(&l[3..]));
        if let Some(k) = (1..lines.len().min(80)).find(|&i| is_end(lines[i])) {
            head.push_str("<pre class=\"md-code md-front\"><code>");
            render::esc(&mut head, &lines[1..k].join("\n"));
            head.push_str("</code></pre>");
            // k + 1 行目の頭から (改行が足りなければ空)
            let mut p = 0usize;
            let mut ok = true;
            for _ in 0..=k { match src[p..].find('\n') { Some(i) => p += i + 1, None => { ok = false; break; } } }
            body = if ok { &src[p..] } else { "" };
        }
    }
    let doc = format!("qdmd{}", seq);
    head + &render::render_body(body, &doc)
}
