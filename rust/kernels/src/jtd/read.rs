// 【追加 0.10731】一太郎の文書 1 枚 (根かシート) の読みの段取り (作者の方針 2026-12-18「WebAssembly で処理できない処理を除き、
// なるべく Rust/WebAssembly で。直すときに両方を触らずに済むように」)。0.10652 までの src/office-core/jtd/read.ts の readJtd (0.247〜) の
// 読む順・見分けの順・結び付け・数え・注意書きをそのまま写した。前の TypeScript は tests/unit/ref/jtd-read-ts.ts に凍結し、
// tests/unit/wasm-kernels-10731.test.ts が同じ結果かを比べる。JS (office-core/jtd/read.ts) は流れを渡し、返った値で物を作るだけ。
//
// 読みは 1 枚ごとに起こした部品 (openKernels) の中で、次の順に呼ぶ (状態は部品の中の SESS に置く):
//   jtd_read_begin: 本文の字句 (断片の文書は断片ごとに)・段落・書式付きの本文 (用紙・柱・書体・文字枠・背景・脚注・枠の番号)・枠の文字。
//                   埋め込みと図 (\x03EmbeddedPress) を渡す順 (番号の順) も返す
//   jtd_read_embed: 埋め込みの Contents 1 つ (JPEG・PNG・GIF・EMF の絵)。読めないものは「読めなかった番号」に数える
//   jtd_read_press: 図 1 つ。EMF (METAFILE・ENHMETA の包み) → WMF → DIB → JSSnapShot32 (GCI の SVG か、画像と文字) の順に試す
//   jtd_read_figs:  /FigureData の図形を /Frame の種類 4 の枠に結び、本文の目印 1 つの枠は本文の位置に、文字枠の中の枠は文字枠に置く
//   jtd_read_end:   画像・図と本文の目印の結び付け (0.254 linkAnchors)・対応していない埋め込みの数・注意書き・数え
// 例外を投げる所 (前の TypeScript の try で受けていた所) はどれも「読めない」と同じに扱う (前と同じ結果)。

use crate::jtd::scan::{fragments, normalize, parse_tokens};
use crate::jtd::blocks::{layout_boxes, paragraphs, put_blocks, text_of, toks_of, Block};
use crate::jtd::fig::{frame_figures, lim_of, lims, ByIndex, Fr};
use crate::jtd::pic::{embedded_dib, embedded_image, turn_of, gci_json, links, snap_bytes, snapshot32, Link};
use crate::jtd::jtdx::{background, box_anchors, fonts, footnotes, frames_of, page_setup, parse_blocks, text_boxes, Frame, J};
use crate::image::metafile::{cut_snapshot, emf, emf_records_jtd, press, vector_bytes, wmf};
use crate::{bytes, reserve_heap, set_result};

struct Sess {   // 開いている一太郎の文書 1 つ (上限・字句・本文・枠・画像と図の番号)
    pix: f64, recs: f64, side: f64,
    toks: Vec<[u32; 4]>, text: Vec<u16>, blocks: Vec<Block>,
    warnings: Vec<String>, boxes: usize,
    frames: Option<Vec<Frame>>,          // /Frame があるとき
    links: Option<Vec<Link>>,            // /EmbeddingInfo と /Frame の組 (読めたとき)
    box_anchors: Vec<(u32, Vec<u16>)>,   // 文字枠ごとの目印の枠の番号 (/LayoutBoxText があるとき)
    images: Vec<f64>,                    // 画像の埋め込みの番号 (並びの順)
    vectors: Vec<Option<f64>>,           // 図の埋め込みの番号 (図形 (/FigureData) は None)
    snaps: Vec<f64>,                     // 図の中の文字を出した埋め込みの番号
    unread: Vec<f64>,                    // Contents を読めなかった埋め込みの番号
    cuts: Vec<f64>,                      // 【追加 0.12191】枠の高さで切った古い控えの番号
    bad: u32,                            // 対応していない形か壊れた図の数
}
static mut SESS: Option<Sess> = None;
fn sess() -> &'static mut Sess { unsafe { (*(&raw mut SESS)).as_mut().expect("jtd_read_begin") } }   // 静的な SESS を返す

fn le(o: &mut Vec<u8>, v: u32) { o.extend_from_slice(&v.to_le_bytes()); }   // 32 ビットの数を下位が先で足す
/// JS の \s (と trim の空白)。単位ごと (サロゲートは空白でない)
fn js_space(c: u16) -> bool { matches!(c, 9..=13 | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff) }
/// JS の Math.round
fn js_round(x: f64) -> f64 { if !x.is_finite() { return x; } let f = x.floor(); if x - f >= 0.5 { f + 1.0 } else { f } }
/// toSorted((a, b) => a.n - b.n) の並び (安定)
fn order(ns: &[f64]) -> Vec<u32> {
    let mut idx: Vec<u32> = (0..ns.len() as u32).collect();
    idx.sort_by(|&a, &b| { let d = ns[a as usize] - ns[b as usize]; if d < 0.0 { std::cmp::Ordering::Less } else if d > 0.0 { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal } });
    idx
}

/// 【jtd_read_begin】cfg (f64 の並び): 断片か・PARA_HEAD_SCAN・JTD_LAYOUT_BOXES・JTD_IMAGE_PIXELS・JTD_SNAPSHOT_RECORDS・JTD_DRAW_SIDE・JTD_FRAMES、
/// 流れ 12 本の長さ (無ければ −1。本文・LayoutBoxText・EmbeddingInfo・Frame・LayoutBox・HtmlAdditionalData・Footnote・DocumentViewStyles・Font・Header・LineMark・PageMark の順)、
/// 埋め込みの数と番号、図の数と番号。data: 流れを順に続けたもの。
/// 返り値 0 = 読めた (結果: [埋め込みの数, 渡す順…][図の数, 渡す順…][字句の長さ, 字句 (jtd_parse と同じ形)][段落の長さ, 段落 (jtd_paragraphs と同じ形)]
/// [JSON {"formatted", "boxes"}])、1 = 本文が無い (結果は文 UTF-8。JS が OfficeError にする)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_read_begin(cfg: *const u8, cl: usize, data: *const u8, dl: usize) -> u32 { unsafe {
    let cb = bytes(cfg, cl);
    let d = bytes(data, dl);
    let mut at = 0usize;
    let mut num = || -> f64 { let v = if at + 8 <= cb.len() { f64::from_le_bytes(cb[at..at + 8].try_into().unwrap()) } else { 0.0 }; at += 8; v };
    let frag = num() != 0.0;
    let (scan, box_limit, pix, recs, side, max_frames) = (num() as u32, num() as u32, num(), num(), num(), num());
    let mut p = 0usize;
    let mut st: Vec<Option<&[u8]>> = Vec::with_capacity(12);
    for _ in 0..12 {
        let l = num();
        if l < 0.0 { st.push(None); } else { let l = l as usize; st.push(Some(&d[p.min(d.len())..(p + l).min(d.len())])); p += l; }
    }
    let ne = num() as usize;
    let en: Vec<f64> = (0..ne).map(|_| num()).collect();
    let np = num() as usize;
    let pn: Vec<f64> = (0..np).map(|_| num()).collect();
    let [body, box_text, info, frame, box_style, bg, note, view, font, header, line_mark, page_mark]: [Option<&[u8]>; 12] = st.try_into().unwrap();
    let e: &[u8] = &[];
    let fail = |m: &str| -> u32 { set_result(m.as_bytes().to_vec()); 1 };
    let Some(body) = body.filter(|b| !b.is_empty()) else { return fail("一太郎文書として読めませんでした (本文が見つかりません)。"); };
    reserve_heap((body.len() + box_text.map_or(0, |b| b.len())).saturating_mul(12) + (1 << 16));
    let mut warnings: Vec<String> = Vec::new();
    let (mut toks, mut text): (Vec<[u32; 4]>, Vec<u16>) = (Vec::new(), Vec::new());
    let mut formatted: Option<J> = None;
    if frag {
        let fr = fragments(body);
        if fr.is_empty() { return fail("一太郎文書として読めませんでした (本文が見つかりません。一太郎 8 より前の形式・圧縮形式などには対応していません)。"); }
        for (a, z) in fr {
            let (t, s) = parse_tokens(&body[a..z], scan);
            let base = text.len() as u32;
            for mut x in t {
                match x[0] { 0 => x[1] += base, 1 | 2 => x[2] += base, _ => {} }
                toks.push(x);
            }
            text.extend_from_slice(&s);
        }
        warnings.push("本文の断片から拾い集めたため、文字の欠け・重なり・順序の違いがあるかもしれません。".into());
    } else {
        // 本文のブロック格納庫を、末尾のディレクトリの順に組み立て直してから字句に (読めなければそのまま)
        let whole = normalize(body);
        let (t, s) = parse_tokens(whole.as_deref().unwrap_or(body), scan);
        toks = t; text = s;
        let mut j = J(Vec::new());
        j.s("{\"blocks\":");
        if parse_blocks(body, line_mark.unwrap_or(e), page_mark.unwrap_or(e), &mut j) {
            j.s(",\"page\":");
            let at = j.0.len();
            // 用紙 (無ければ null)。柱は /Header に中身のあるものだけ
            if !view.is_some_and(|v| page_setup(v, &mut j, Some(header.unwrap_or(e)))) { j.0.truncate(at); j.s("null"); }
            j.s(",\"fonts\":"); fonts(font.unwrap_or(e), &mut j);
            if let (Some(bt), Some(fr)) = (box_text, frame) { j.s(",\"textBoxes\":"); text_boxes(bt, box_style.unwrap_or(e), fr, &mut j, true); }
            if let Some(b) = bg { j.s(",\"background\":"); background(b, &mut j); }
            if let Some(b) = note { j.s(",\"footnotes\":"); footnotes(b, &mut j); }
            if let Some(fr) = frame {
                // 用紙に固定した枠・本文の領域から測る枠・回り込みの枠 (語 25 に 0x80・0x100・0x200 のどれかがあり 4 が無い)・右寄せの枠の番号
                let fs = frames_of(fr);
                let list = |j: &mut J, key: &str, keep: &dyn Fn(&Frame) -> bool| {
                    j.s(",\""); j.s(key); j.s("\":[");
                    let mut first = true;
                    for f in fs.iter().filter(|f| keep(f)) { if !first { j.s(","); } first = false; j.int(f.id as i64); }
                    j.s("]");
                };
                list(&mut j, "fixedFrames", &|f| f.fixed);
                list(&mut j, "textFrames", &|f| f.on_text && !f.fixed);
                list(&mut j, "wrapFrames", &|f| f.wrap & 0x380 != 0 && !f.lap);   // 【変更 0.12551】語 21 = 4 の枠は文字がよけない 【変更 0.12571】語 25 に 4 のある枠も回り込む (0.12561 までは外していた)
                list(&mut j, "rightFrames", &|f| f.h_align == 2);
                // 【追加 0.12421】回り込みの枠のうち文字がよけないもの・中央そろえ・本文の左上から測る・本文の幅に収める絵・字のように並ぶ枠
                list(&mut j, "overFrames", &|f| f.over);
                list(&mut j, "bandFrames", &|f| f.wrap & 0x380 != 0 && f.wrap & 4 != 0 && !f.lap);   // 【追加 0.12571】語 25 に 4 のある回り込みの枠 (横が広く空いていなければ、文字は横に並ばない)
                list(&mut j, "centerFrames", &|f| f.h_align == 1);
                list(&mut j, "bodyFrames", &|f| f.from_body);
                list(&mut j, "fitFrames", &|f| f.kind == 1 && !f.fixed && !f.inline);
                // 【追加 0.12471】重なりの順: [枠の番号, 語 4 (符号つき), 語 5 が 1 なら 1]。語 5 が 1 の枠は本文の字の後ろに置く。その中と外で、
                // 語 4 の大きい枠が上 (一太郎の PDF で上下の分かる 57 組すべてで合う)
                j.s(",\"frameOrder\":[");
                for (i, f) in fs.iter().enumerate() { if i > 0 { j.s(","); } j.s("["); j.int(f.id as i64); j.s(","); j.int(f.item as u16 as i16 as i64); j.s(","); j.int(f.behind as i64); j.s("]"); }
                j.s("]");
                j.s(",\"inlineFrames\":[");
                for (i, f) in fs.iter().filter(|f| f.inline).enumerate() { if i > 0 { j.s(","); } j.s("["); j.int(f.id as i64); j.s(","); j.int(f.w as i64); j.s(","); j.int(f.h as i64); j.s("]"); }
                j.s("]");
            }
            j.s("}");
            formatted = Some(j);
        }
    }
    let blocks = paragraphs(&toks_of(&toks, &text));
    // 枠の文字 (見えている文字がすべて空白の枠を除く)
    let (boxes, nboxes) = match box_text { Some(b) if !b.is_empty() => layout_boxes(b, scan, box_limit, true), _ => (b"[]".to_vec(), 0) };
    let mut out: Vec<u8> = Vec::new();
    le(&mut out, ne as u32); for i in order(&en) { le(&mut out, i); }
    le(&mut out, np as u32); for i in order(&pn) { le(&mut out, i); }
    let tl = 8 + toks.len() * 16 + text.len() * 2;
    le(&mut out, tl as u32);
    le(&mut out, toks.len() as u32); le(&mut out, text.len() as u32);
    for t in &toks { for v in t { le(&mut out, *v); } }
    for x in &text { out.extend_from_slice(&x.to_le_bytes()); }
    let mut bw: Vec<u32> = Vec::new();
    put_blocks(&mut bw, &blocks);
    le(&mut out, (bw.len() * 4) as u32);
    for v in &bw { le(&mut out, *v); }
    out.extend_from_slice(b"{\"formatted\":");
    match &formatted { Some(j) => out.extend_from_slice(&j.0), None => out.extend_from_slice(b"null") }
    out.extend_from_slice(b",\"boxes\":");
    out.extend_from_slice(&boxes);
    out.push(b'}');
    let lk = match (info, frame) { (Some(i), Some(f)) => links(i, f, max_frames), _ => None };
    SESS = Some(Sess {
        pix, recs, side, toks, text, blocks, warnings, boxes: nboxes,
        frames: frame.map(frames_of), links: lk, box_anchors: box_text.map_or_default(box_anchors),
        images: Vec::new(), vectors: Vec::new(), snaps: Vec::new(), unread: Vec::new(), cuts: Vec::new(), bad: 0,
    });
    set_result(out);
    0
}}

/// 【jtd_read_embed】埋め込みの Contents (番号 n)。結果: [0] 読めない、[1, 種類 (1 JPEG・2 PNG・3 GIF), 幅, 高さ, 始まり, 終わり] (u32)、
/// [2][幅 f64][高さ f64][SVG (UTF-8)] (EMF の絵)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_read_embed(n: f64, data: *const u8, len: usize) -> u32 { unsafe {
    let s = sess();
    let b = bytes(data, len);
    let mut out: Vec<u8> = Vec::new();
    match embedded_image(b, s.pix) {
        Some((4, _, _, start, length)) => match emf(b, start as i64, length as i64, emf_records_jtd(), true) {
            Ok(Some(v)) if v.w > 0.0 && v.h > 0.0 => {
                le(&mut out, 2);
                out.extend_from_slice(&js_round(v.w).to_le_bytes()); out.extend_from_slice(&js_round(v.h).to_le_bytes());
                out.extend_from_slice(v.svg.as_bytes());
                s.images.push(n);
            }
            _ => { le(&mut out, 0); s.unread.push(n); }
        },
        Some((k, w, h, start, end)) => { for v in [1, k, w, h, start as u32, end as u32, turn_of(b, k, end)] { le(&mut out, v); } s.images.push(n); }   // 【変更 0.12381】向きを足した
        None => { le(&mut out, 0); s.unread.push(n); }
    }
    set_result(out);
    1
}}

/// 【jtd_read_press】図 (\x03EmbeddedPress、番号 n)。結果: [0] 描けない、[1][図 (metafile.rs の put_result と同じ形)]、[2, 幅, 高さ][BMP] (DIB)、
/// [3, 画像を足すか, 0 なし・1 GCI の SVG・2 文字を出す, JSSnapShot32 の長さ][JSSnapShot32 (jtd_pic の kind 4 と同じ形)][GCI の SVG の JSON]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_read_press(n: f64, data: *const u8, len: usize) -> u32 { unsafe {
    let s = sess();
    let b = bytes(data, len);
    let mut out: Vec<u8> = Vec::new();
    // 読めない・範囲の外を読む図は次の読み方へ (前の TypeScript の try と同じ)
    let mut v = match press(b) { Ok(Some(v)) => Some(v), _ => wmf(b).ok().flatten() };
    // 【追加 0.12191】枠が絵より低い古い控えは、枠の高さで切って置く。結び付けは jtd_read_end
    if let Some(v) = v.as_mut() && let Some(cut) = s.links.iter().flatten().find(|l| l.index as f64 == n).and_then(|l| l.cut) && cut_snapshot(b, v, cut) { s.cuts.push(n); }
    if let Some(v) = v {
        le(&mut out, 1); out.extend_from_slice(&vector_bytes(v)); s.vectors.push(Some(n));
    } else if let Some((w, h, bmp)) = embedded_dib(b, s.pix) {
        le(&mut out, 2); le(&mut out, w); le(&mut out, h); out.extend_from_slice(&bmp); s.images.push(n);
    } else if let Some(sn) = snapshot32(b, s.pix, s.recs) {
        // 同じ埋め込みの Contents から画像を取り出せたときは、スナップショットの画像は出さない (二重になる)
        let add = !s.images.contains(&n);
        if add { for _ in &sn.images { s.images.push(n); } }
        let sb = snap_bytes(&sn);
        let frame = s.links.iter().flatten().find(|l| l.index as f64 == n && l.cut.is_none()).map(|l| (l.width, l.height));   // 【追加 0.12381】
        match gci_json(b, s.side, frame) {
            Ok(Some(g)) => { le(&mut out, 3); le(&mut out, add as u32); le(&mut out, 1); le(&mut out, sb.len() as u32); out.extend_from_slice(&sb); out.extend_from_slice(&g); s.vectors.push(Some(n)); }
            _ => {
                let texts = !sn.texts.is_empty();
                if texts { s.snaps.push(n); }
                if sn.images.is_empty() && !texts { s.bad += 1; }
                le(&mut out, 3); le(&mut out, add as u32); le(&mut out, if texts { 2 } else { 0 }); le(&mut out, sb.len() as u32); out.extend_from_slice(&sb);
            }
        }
    } else { le(&mut out, 0); s.bad += 1; }
    set_result(out);
    1
}}

/// 【jtd_read_drawn】【追加 0.12002】埋め込み n を、貼ったソフトの元データ (花子) から描けた。図に数え、was が 1 (jtd_read_press が「描けない」と数えた) なら取り消す
#[unsafe(no_mangle)]
pub extern "C" fn jtd_read_drawn(n: f64, was: u32) {
    let s = sess();
    s.vectors.push(Some(n));
    if was == 1 { s.bad = s.bad.saturating_sub(1); }
}

/// 【jtd_read_figs】図形 (/Frame の種類 4 の枠と /FigureData の FDMVector)。nums・data は jtd_frame_figures と同じ (枠と文字枠は部品が持つので、
/// FDMVector の数から)。lim は図形の上限 (u32 × 6)。/Frame が無ければ null、あれば [[svg, 枠の番号, x, y, w, h, fixed, 幅, 高さ, 置き方, 目印の位置], …] の JSON。
/// 置き方 1 = 本文の位置 (本文に目印が 1 つだけある枠)、2 = 文字枠の中 (文字枠の文字に目印のある枠)、0 = どちらでもない (末尾の一覧)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_read_figs(nums: *const u8, nl: usize, data: *const u8, dl: usize, lim: *const u8) -> u32 { unsafe {
    let s = sess();
    let Some(frames) = s.frames.as_ref() else { set_result(b"null".to_vec()); return 1; };
    let nb = bytes(nums, nl);
    let d = bytes(data, dl);
    let mut at = 0usize;
    let mut num = || -> f64 { let v = if at + 8 <= nb.len() { f64::from_le_bytes(nb[at..at + 8].try_into().unwrap()) } else { 0.0 }; at += 8; v };
    let ns = num() as usize;
    let mut stores: Vec<(Option<f64>, usize, usize, usize)> = Vec::with_capacity(ns);
    let mut p = 0usize;
    let mut index: &[u8] = &[];   // 【追加 0.12581】main_data の FDMIndex (FDMBitmap の後ろに続く。長さは格納庫ごとの 5 つ目の数)
    for _ in 0..ns {
        let (has, layout, vl, bl, il) = (num(), num(), num() as usize, num() as usize, num() as usize);
        stores.push((if has != 0.0 { Some(layout) } else { None }, p, vl, bl));
        if has == 0.0 && il > 0 && p + vl + bl + il <= d.len() { index = &d[p + vl + bl..p + vl + bl + il]; }
        p += vl + bl + il;
    }
    let fr: Vec<Fr> = frames.iter().enumerate().map(|(k, f)| Fr { k, kind: f.kind as f64, item: f.item as f64, id: f.id as f64, w: f.w as f64, h: f.h as f64 }).collect();
    let ba: Vec<(f64, Vec<f64>)> = s.box_anchors.iter().map(|(l, ids)| (*l as f64, ids.iter().map(|&i| i as f64).collect())).collect();
    // 【追加 0.12581】本文の目印の順の枠 (同じ枠の 2 つ目からの目印は数えない)。FDMIndex があるときだけ、図形をその位置で結ぶ
    let by = if index.is_empty() { None } else {
        let mut order: Vec<(usize, f64, f64)> = Vec::new();
        for t in s.toks.iter().filter(|t| t[0] == 5) {
            let Some(k) = frames.iter().position(|f| f.id == t[1] && f.kind == 4) else { continue };
            if !order.iter().any(|o| o.0 == k) { order.push((k, frames[k].x as f64, frames[k].y as f64)); }
        }
        Some(ByIndex { index, order })
    };
    let figs = frame_figures(&fr, stores, p, d, &ba, lim_of(&lims(lim)), by);
    let mut j = J(Vec::new());
    j.s("[");
    for (k, (fi, svg, _)) in figs.iter().enumerate() {
        let f = &frames[*fi];
        if k > 0 { j.s(","); }
        j.s("["); j.str(svg);
        let side = |v: u32| if v >= 0x8000_0000 { 0i64 } else { v as i64 };   // 【追加 0.12581】幅・高さの FFFFFFFF は 0 (水平・垂直の線)
        let (fw, fh) = (side(f.w), side(f.h));
        for v in [f.id as i64, f.x as i64, f.y as i64, fw, fh] { j.s(","); j.int(v); }
        j.s(","); j.b(f.fixed);
        j.s(","); j.num((fw as f64 / 100.0 * 96.0 / 25.4).max(1.0));
        j.s(","); j.num((fh as f64 / 100.0 * 96.0 / 25.4).max(1.0));
        let in_box = s.box_anchors.iter().any(|(_, ids)| ids.iter().any(|&i| i as u32 == f.id));
        let (mode, byte) = if in_box { (2, 0) } else {
            let mut at = s.toks.iter().filter(|t| t[0] == 5 && t[1] == f.id);
            match (at.next(), at.next()) { (Some(t), None) => (1, t[2]), _ => (0, 0) }
        };
        j.s(","); j.int(mode); j.s(","); j.int(byte as i64); j.s("]");
    }
    j.s("]");
    s.vectors.extend(std::iter::repeat_n(None, figs.len()));
    set_result(j.0);
    1
}}

/// 画像・図と本文の目印を結び付ける (0.254 linkAnchors。jtd.js の linkImageAnchors を移したもの。OpenJTD の rjtd-model の EmbeddingInfo・Frame の観察の控えめな部分)。
/// objs: 画像 (0)・図 (1) と埋め込みの番号 (無ければ None) の並び (画像が先)。anchors: 本文の目印 (frameRef, byteStart) の並び。
/// 寸法が一致し、画像・枠・参照が 1 対 1 のものだけ。【0.6903】同じ埋め込みから画像と図形の両方が読めたときは先の 1 つだけ (二重に描かない)。
/// 結果は (0 画像・1 図, 種類ごとの何番目, 組, 目印の位置)
pub(crate) fn link_match<'a>(ls: &'a [Link], objs: &[(u32, Option<f64>)], anchors: &[(u32, u32)]) -> Vec<(u32, usize, &'a Link, u32)> {
    let mut out = Vec::new();
    let mut used = vec![false; ls.len()];
    let mut counts = [0usize; 2];
    for &(vec, n) in objs {
        let k = counts[vec as usize];
        counts[vec as usize] += 1;
        let Some(n) = n else { continue };
        let m: Vec<usize> = (0..ls.len()).filter(|&i| ls[i].index as f64 == n && (ls[i].vector == Some(vec == 1) || ls[i].vector.is_none())).collect();
        if m.len() != 1 || used[m[0]] { continue; }
        let l = &ls[m[0]];
        let mut at = anchors.iter().filter(|a| a.0 == l.frame_ref);
        let Some(a) = at.next() else { continue };
        if at.next().is_some() || ls.iter().filter(|x| x.frame_ref == l.frame_ref).count() != 1 { continue; }
        used[m[0]] = true;
        out.push((vec, k, l, a.1));
    }
    out
}
fn w_place(j: &mut J, place: &[(u32, usize, &Link, u32)]) {   // 図の置き場所の並びを JSON で足す
    for (k, (vec, i, l, byte)) in place.iter().enumerate() {
        if k > 0 { j.s(","); }
        j.s("[");
        for (m, v) in [*vec as i64, *i as i64, l.index as i64, l.frame_ref as i64, l.x, l.y, l.width as i64, l.height as i64, *byte as i64].iter().enumerate() { if m > 0 { j.s(","); } j.int(*v); }
        if let Some(c) = l.crop { for v in c { j.s(","); j.int(v as i64); } }   // 【追加 0.12381】切り抜いた写真だけ、後ろに全体の幅・高さ・左・上
        j.s("]");
    }
}
/// 【jtd_link_match】link_match だけを呼ぶ口 (jtd.ts の Jtd.linkAnchors)。nums (f64): 画像の数と番号 (無ければ NaN)、図の数と番号、目印の数と (frameRef, byteStart)。
/// /EmbeddingInfo と /Frame が読めなければ 0、読めれば [[0 画像・1 図, 何番目, index, frameRef, x, y, width, height, anchorByte], …] の JSON
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_link_match(info: *const u8, il: usize, frame: *const u8, fl: usize, max_frames: f64, nums: *const u8, nl: usize) -> u32 { unsafe {
    let Some(mut ls) = links(bytes(info, il), bytes(frame, fl), max_frames) else { return 0; };
    ls.retain(|l| l.cut.is_none() && l.crop.is_none());   // 【追加 0.12191】(0.12381 切り抜いた写真は readJtd だけ)
    let nb = bytes(nums, nl);
    let mut at = 0usize;
    let mut num = || -> f64 { let v = if at + 8 <= nb.len() { f64::from_le_bytes(nb[at..at + 8].try_into().unwrap()) } else { 0.0 }; at += 8; v };
    let mut objs: Vec<(u32, Option<f64>)> = Vec::new();
    for vec in 0..2u32 { for _ in 0..num() as usize { let n = num(); objs.push((vec, if n.is_nan() { None } else { Some(n) })); } }
    let anchors: Vec<(u32, u32)> = (0..num() as usize).map(|_| (num() as u32, num() as u32)).collect();
    let mut j = J(Vec::new());
    j.s("[");
    w_place(&mut j, &link_match(&ls, &objs, &anchors));
    j.s("]");
    set_result(j.0);
    1
}}

/// 【jtd_read_end】JSON {"place": [[0 画像・1 図, 何番目, index, frameRef, x, y, width, height, anchorByte], …], "warnings", "stats", "anchors": [字句の番号…]}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn jtd_read_end() -> u32 { unsafe {
    let s = sess();
    // Contents が画像でなくても、同じ埋め込みの図を描けたものは数えない (0.6521)
    let drawn = |n: f64| s.vectors.contains(&Some(n)) || s.images.contains(&n) || s.snaps.contains(&n);
    let unsupported = s.unread.iter().filter(|&&n| !drawn(n)).count();
    let mut warnings = std::mem::take(&mut s.warnings);
    if unsupported > 0 { warnings.push(format!("埋め込みのうち {unsupported} 個は対応していない形式 (JPEG・PNG・GIF・EMF 以外の画像・図・OLE オブジェクトなど) のため表示していません。")); }
    if s.bad > 0 { warnings.push(format!("文字枠・図形のうち {} 個は対応していない形か壊れているため表示していません。", s.bad)); }
    // 本文の参照位置と結び付ける
    let anchors: Vec<(u32, u32)> = s.toks.iter().filter(|t| t[0] == 5).map(|t| (t[1], t[2])).collect();
    let objs: Vec<(u32, Option<f64>)> = s.images.iter().map(|&n| (0u32, Some(n))).chain(s.vectors.iter().map(|&n| (1u32, n))).collect();
    if let Some(ls) = s.links.as_mut() { ls.retain(|l| l.cut.is_none() || s.cuts.contains(&(l.index as f64))); }   // 【追加 0.12191】枠が絵より低いものは、切った図だけを結ぶ
    let place = match s.links.as_ref() { Some(ls) if !objs.is_empty() => link_match(ls, &objs, &anchors), _ => Vec::new() };
    let toks = toks_of(&s.toks, &s.text);
    let text = text_of(&s.blocks, &toks);
    if text.iter().all(|&c| js_space(c)) && s.boxes == 0 && s.images.is_empty() { warnings.push("本文の文字を取り出せませんでした (原本が空とは限りません)。".into()); }
    let mut j = J(Vec::new());
    // 【追加 0.12381】文字枠の中の絵: 目印が文字枠の文字にあり、本文の目印とは結び付かなかった絵。[何番目の画像, 枠の番号, x, y, 幅, 高さ]
    // (絵の x・y は文字枠の外側の左上の角から。見本の 34 個を PDF と照合)
    let mut boxed: Vec<[i64; 6]> = Vec::new();
    for l in s.links.iter().flatten() {
        if l.vector == Some(true) || l.crop.is_some() || !s.box_anchors.iter().any(|(_, ids)| ids.iter().any(|&i| i as u32 == l.frame_ref)) { continue; }
        let mut at = s.images.iter().enumerate().filter(|(_, n)| **n == l.index as f64);
        let (Some((k, _)), None) = (at.next(), at.next()) else { continue };
        if place.iter().any(|p| p.0 == 0 && p.1 == k) || boxed.iter().any(|b| b[0] == k as i64 || b[1] == l.frame_ref as i64) { continue; }
        boxed.push([k as i64, l.frame_ref as i64, l.x, l.y, l.width as i64, l.height as i64]);
    }
    j.s("{\"boxed\":[");
    for (k, b) in boxed.iter().enumerate() { if k > 0 { j.s(","); } j.s("["); for (m, v) in b.iter().enumerate() { if m > 0 { j.s(","); } j.int(*v); } j.s("]"); }
    j.s("],\"place\":[");
    w_place(&mut j, &place);
    j.s("],\"warnings\":[");
    for (k, w) in warnings.iter().enumerate() { if k > 0 { j.s(","); } j.str(w); }
    j.s("],\"stats\":{\"chars\":"); j.int(text.iter().filter(|&&c| !js_space(c) && c != 0x200b).count() as i64);
    j.s(",\"ruby\":"); j.int(s.toks.iter().filter(|t| t[0] == 2 && t[1] == 0x82).count() as i64);
    j.s(",\"tables\":"); j.int(s.blocks.iter().filter(|b| matches!(b, Block::Table(_))).count() as i64);
    j.s(",\"pageBreaks\":"); j.int(s.blocks.iter().filter(|b| matches!(b, Block::Page)).count() as i64);
    j.s(",\"boxes\":"); j.int(s.boxes as i64);
    j.s(",\"images\":"); j.int(s.images.len() as i64);
    j.s(",\"placed\":"); j.int(place.iter().filter(|p| p.0 == 0).count() as i64);
    j.s(",\"vectors\":"); j.int(s.vectors.len() as i64);
    j.s(",\"unsupported\":"); j.int(unsupported as i64);
    j.s("},\"anchors\":[");
    let mut first = true;
    for (k, t) in s.toks.iter().enumerate() { if t[0] == 5 { if !first { j.s(","); } first = false; j.int(k as i64); } }
    j.s("]}");
    SESS = None;
    set_result(j.0);
    1
}}
