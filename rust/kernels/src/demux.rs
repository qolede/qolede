// 【追加 0.9381】MPEG のプログラムストリーム (.mpg・.vob、DVD の映像) と MPEG-TS (.m2ts・.ts) を映像と音の中身に分ける所。
// 0.9380 までの TypeScript (src/app/formats/media/mpeg-ps.ts の PsDemuxer の parse・parseTs・packet と、mpeg-kind.ts の tsPayload・
// tsPmtPid・tsPmtStreams。tests/unit/ref/mpeg-ps-ts.ts に凍結) をそのまま写した。区切りの途中で切れた所を次まで残すこと・
// 形 (生の映像・TS・プログラムストリーム) の見分けは JS (PsDemuxer.push・end) に残し、ここは渡されたバイト列を読めるところまで読む。
// 状態 (選んだ映像・音の番号、PMT・映像・音の PID) は呼ぶたびに JS から渡して書き戻す (部品の作り直しに耐えるように、部品の中に残さない)。
// 出したもの (映像・音の中身) は f64 の置き場に 1 つ 5 個ずつ: 種類 (0 映像・1 MPEG Audio・2 AC-3・3 LPCM・4 AAC)、渡されたバイト列の中の位置、
// 長さ、時刻 (90 kHz の数。無ければ NaN)、LPCM の見出しの 1 バイト (ほかは 0)。JS は位置から subarray で切って渡す (写さない)。
// AC-3・ADTS の区切り分け (Ac3Framer・AdtsFramer) と DVD の LPCM を f32 にすることも、ここに写した。
use crate::{bytes, OUT_F64};

const MAX_KEEP: usize = 1 << 17;

// 状態の並び (i32 × 8) の位置
const S_VIDEO_ID: usize = 0;
const S_AUDIO_ID: usize = 1;
const S_AUDIO_KIND: usize = 2;   // 0 = まだ無い、1 = mpa、2 = ac3、3 = lpcm、4 = aac
const S_PMT_PID: usize = 3;
const S_TS_VIDEO: usize = 4;
const S_TS_AUDIO: usize = 5;
const S_TS_AUDIO_STARTED: usize = 6;
const S_SKIPPED: usize = 7;   // この呼び出しで読み飛ばしたバイト数 (JS が足す)

const K_VIDEO: f64 = 0.0;
const K_MPA: i32 = 1;
const K_AC3: i32 = 2;
const K_LPCM: i32 = 3;
const K_AAC: i32 = 4;

struct Demux<'a> {   // MPEG の束を分ける作業 (JS と共有する状態と、見つけた中身の並び)
    st: &'a mut [i32],
    out: Vec<f64>,
}
impl Demux<'_> {
    fn emit(&mut self, kind: f64, off: usize, len: usize, pts: Option<u64>, lpcm: u8) {   // 見つけた中身 1 つ (種類・位置・長さ・表示の時刻・LPCM の形) を出力に足す
        self.out.extend_from_slice(&[kind, off as f64, len as f64, pts.map_or(f64::NAN, |v| v as f64), lpcm as f64]);
    }
    fn skip(&mut self, n: usize) { self.st[S_SKIPPED] = self.st[S_SKIPPED].wrapping_add(n as i32); }   // 読み飛ばしたバイト数 n を数える
}

/// PES の時刻 (5 バイト、90 kHz の数)
fn pes_time(b: &[u8], i: usize) -> u64 {
    (((b[i] >> 1) & 7) as u64) * (1u64 << 30)
        + ((((b[i + 1] as u64) << 7) | (b[i + 2] as u64 >> 1)) << 15)
        + (((b[i + 3] as u64) << 7) | (b[i + 4] as u64 >> 1))
}

/// PES の見出し (00 00 01 id 長さ …) を読み、中身の始まり (p の中の位置) と時刻。MPEG-2 の見出しが切れていれば None
fn pes_header(p: &[u8]) -> Option<(usize, Option<u64>)> {
    let mut k = 6usize;
    let mut pts = None;
    let n = p.len();
    if k < n && (p[k] & 0xC0) == 0x80 {   // MPEG-2 の PES
        if k + 3 > n { return None; }
        let flags = p[k + 1];
        let hl = p[k + 2] as usize;
        if (flags & 0x80) != 0 && k + 8 <= n { pts = Some(pes_time(p, k + 3)); }
        k += 3 + hl;
    } else {   // MPEG-1 の PES
        while k < n && p[k] == 0xFF && k < 6 + 16 { k += 1; }
        if k < n && (p[k] & 0xC0) == 0x40 { k += 2; }
        if k < n && (p[k] & 0xF0) == 0x20 { if k + 5 <= n { pts = Some(pes_time(p, k)); } k += 5; }
        else if k < n && (p[k] & 0xF0) == 0x30 { if k + 5 <= n { pts = Some(pes_time(p, k)); } k += 10; }
        else { k += 1; }
    }
    Some((k, pts))
}

/// MPEG-TS の区切りの中身 (payload) の始まり。中身が無ければ None
fn ts_payload(b: &[u8], i: usize) -> Option<usize> {
    let afc = (b[i + 3] >> 4) & 3;
    if afc & 1 == 0 { return None; }
    let k = if afc == 3 { i + 5 + b[i + 4] as usize } else { i + 4 };
    if k < i + 188 { Some(k) } else { None }
}
/// PAT の中身から最初の番組の PMT の PID。読めなければ -1 (読むのは end の手前まで)
fn ts_pmt_pid(b: &[u8], k: usize, end: usize) -> i32 {
    let s = k + 1 + b[k] as usize;
    if s + 8 > end || b[s] != 0x00 { return -1; }
    let sec_end = end.min(s + 3 + ((((b[s + 1] & 0x0F) as usize) << 8) | b[s + 2] as usize) - 4);   // s は 1 以上なので負にならない
    let mut j = s + 8;
    while j + 4 <= sec_end {
        let prog = ((b[j] as i32) << 8) | b[j + 1] as i32;
        if prog != 0 { return (((b[j + 2] & 0x1F) as i32) << 8) | b[j + 3] as i32; }
        j += 4;
    }
    -1
}
/// PMT の中身から映像と音の PID と音の種類 (映像の PID, 音の PID, 音の種類)。読めなければ None
fn ts_pmt_streams(b: &[u8], k: usize, end: usize) -> Option<(i32, i32, i32, i32)> {
    let s = k + 1 + b[k] as usize;
    if s + 12 > end || b[s] != 0x02 { return None; }
    let sec_end = end.min(s + 3 + ((((b[s + 1] & 0x0F) as usize) << 8) | b[s + 2] as usize) - 4);
    let (mut vpid, mut vtype, mut apid, mut akind) = (-1i32, 0i32, -1i32, 0i32);
    let mut j = s + 12 + ((((b[s + 10] & 0x0F) as usize) << 8) | b[s + 11] as usize);
    while j + 5 <= sec_end {
        let ty = b[j];
        let pid = (((b[j + 1] & 0x1F) as i32) << 8) | b[j + 2] as i32;
        let es_len = (((b[j + 3] & 0x0F) as usize) << 8) | b[j + 4] as usize;
        let mut has_ac3 = false;
        let lim = sec_end.min(j + 5 + es_len);
        let mut d = j + 5;
        while d + 2 <= lim {
            if b[d] == 0x6A { has_ac3 = true; }
            d += 2 + b[d + 1] as usize;
        }
        let is_video = matches!(ty, 0x01 | 0x02 | 0x1B | 0x24 | 0x10 | 0xEA);
        if is_video && vpid < 0 { vpid = pid; vtype = ty as i32; }
        let ak = if ty == 0x03 || ty == 0x04 { K_MPA } else if ty == 0x81 || (ty == 0x06 && has_ac3) { K_AC3 } else if ty == 0x0F { K_AAC } else { 0 };
        if ak != 0 && apid < 0 { apid = pid; akind = ak; }
        j += 5 + es_len;
    }
    Some((vpid, apid, akind, vtype))
}

impl Demux<'_> {
    /// MPEG-TS を区切りごとに読み、使ったバイト数を返す
    fn parse_ts(&mut self, b: &[u8], size: usize) -> usize {
        let off = size - 188;
        let n = b.len();
        let mut i = 0usize;
        while i + size <= n {
            let p = i + off;
            if b[p] != 0x47 {
                // 同期が外れた。次に 0x47 が区切りの長さごとに 2 つ並ぶ所を探す
                let mut j = i + 1;
                while j + size * 2 <= n && !(b[j + off] == 0x47 && b[j + off + size] == 0x47) { j += 1; }
                if j + size * 2 > n { self.skip(j - i); return j; }
                self.skip(j - i);
                i = j;
                continue;
            }
            i += size;
            if b[p + 1] & 0x80 != 0 { continue; }   // 誤りの印
            let pid = (((b[p + 1] & 0x1F) as i32) << 8) | b[p + 2] as i32;
            let start = b[p + 1] & 0x40 != 0;
            let end = p + 188;
            let k = match ts_payload(b, p) { Some(k) => k, None => continue };
            if pid == 0 {
                if start && self.st[S_PMT_PID] < 0 { self.st[S_PMT_PID] = ts_pmt_pid(b, k, end); }
                continue;
            }
            if pid == self.st[S_PMT_PID] {
                if start && self.st[S_TS_VIDEO] < 0 && self.st[S_TS_AUDIO] < 0
                    && let Some((v, a, ak, _)) = ts_pmt_streams(b, k, end) {
                        self.st[S_TS_VIDEO] = v;
                        self.st[S_TS_AUDIO] = a;
                        self.st[S_AUDIO_KIND] = ak;
                        if a >= 0 { self.st[S_AUDIO_ID] = 0x200 + a; }
                    }
                continue;
            }
            let is_v = pid == self.st[S_TS_VIDEO] && pid >= 0;
            let is_a = pid == self.st[S_TS_AUDIO] && pid >= 0;
            if !is_v && !is_a { continue; }
            let mut q = k;
            let mut pts = None;
            if start {
                if !(q + 9 <= end && b[q] == 0 && b[q + 1] == 0 && b[q + 2] == 1) { self.skip(end - q); continue; }
                match pes_header(&b[q..end]) {
                    Some((hk, hp)) => { q += hk; pts = hp; }
                    None => { self.skip(end - q); continue; }
                }
                if is_v && self.st[S_VIDEO_ID] < 0 { self.st[S_VIDEO_ID] = b[k + 3] as i32; }
                if is_a { self.st[S_TS_AUDIO_STARTED] = 1; }
            } else if if is_v { self.st[S_VIDEO_ID] < 0 } else { self.st[S_TS_AUDIO_STARTED] == 0 } { continue; }
            if q >= end { continue; }
            if is_v { self.emit(K_VIDEO, q, end - q, pts, 0); }
            else { let ak = self.st[S_AUDIO_KIND]; self.emit(ak as f64, q, end - q, pts, 0); }
        }
        i
    }

    /// プログラムストリームを読めるところまで読み、使ったバイト数を返す
    fn parse(&mut self, b: &[u8], last: bool) -> usize {
        let n = b.len();
        let mut i = 0usize;
        while i + 4 <= n {
            if b[i] != 0 || b[i + 1] != 0 || b[i + 2] != 1 {
                let mut j = i + 1;
                while j + 3 <= n && !(b[j] == 0 && b[j + 1] == 0 && b[j + 2] == 1) { j += 1; }
                if j + 3 > n {
                    let keep = 2.min(n - i);
                    self.skip(n - i - keep);
                    return if last { n } else { n - keep };
                }
                self.skip(j - i);
                i = j;
                continue;
            }
            let id = b[i + 3];
            if id == 0xB9 { i += 4; continue; }
            if id == 0xBA {
                if i + 14 > n { return if last { n } else { i }; }
                if (b[i + 4] >> 6) == 1 { i += 14 + (b[i + 13] & 7) as usize; }
                else if (b[i + 4] >> 4) == 2 { i += 12; }
                else { i += 4; self.skip(4); }
                continue;
            }
            if id < 0xBB { i += 3; self.skip(3); continue; }
            if i + 6 > n { return if last { n } else { i }; }
            let len = ((b[i + 4] as usize) << 8) | b[i + 5] as usize;
            let end = i + 6 + len;
            if end > n {
                if !last {
                    if n - i > MAX_KEEP { self.skip(4); i += 4; continue; }
                    return i;
                }
                self.packet(id, b, i, n);
                return n;
            }
            self.packet(id, b, i, end);
            i = end;
        }
        if last { n } else { i }
    }

    /// PES 1 つ (b の s〜e。00 00 01 id 長さ … を含む)
    fn packet(&mut self, id: u8, b: &[u8], s: usize, e: usize) {
        let is_video = (0xE0..=0xEF).contains(&id);
        let is_mpa = (0xC0..=0xDF).contains(&id);
        if !is_video && !is_mpa && id != 0xBD { return; }
        let p = &b[s..e];
        let (k, pts) = match pes_header(p) { Some(h) => h, None => return };
        if k >= p.len() { return; }
        if is_video {
            if self.st[S_VIDEO_ID] < 0 { self.st[S_VIDEO_ID] = id as i32; }
            if id as i32 == self.st[S_VIDEO_ID] { self.emit(K_VIDEO, s + k, p.len() - k, pts, 0); }
            return;
        }
        if is_mpa {
            if self.st[S_AUDIO_ID] < 0 { self.st[S_AUDIO_ID] = id as i32; self.st[S_AUDIO_KIND] = K_MPA; }
            if id as i32 == self.st[S_AUDIO_ID] { self.emit(K_MPA as f64, s + k, p.len() - k, pts, 0); }
            return;
        }
        // 私用ストリーム 1 (DVD の形): 頭の 1 バイトが副番号
        let sub = p[k];
        let (kind, skip, lpcm) = if (0x80..=0x87).contains(&sub) { (K_AC3, 4usize, 0u8) }
            else if (0xA0..=0xA7).contains(&sub) {
                if k + 7 > p.len() { return; }
                (K_LPCM, 7, p[k + 5])
            } else { return };
        let aid = 0x100 + sub as i32;
        if self.st[S_AUDIO_ID] < 0 { self.st[S_AUDIO_ID] = aid; self.st[S_AUDIO_KIND] = kind; }
        if aid == self.st[S_AUDIO_ID] && k + skip < p.len() { self.emit(kind as f64, s + k + skip, p.len() - k - skip, pts, lpcm); }
    }
}

/// プログラムストリーム (ts = 0) か MPEG-TS (ts = 188・192) の data を読み、使ったバイト数を返す。state は i32 × 8 (読んで書き戻す)。
/// 出したものは f64 の置き場に 5 個ずつ
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ps_parse(data: *const u8, len: usize, ts: usize, last: u32, state: *mut i32) -> usize { unsafe {
    let b = bytes(data, len);
    let st = std::slice::from_raw_parts_mut(state, 8);
    st[S_SKIPPED] = 0;
    let mut d = Demux { st, out: std::mem::take(&mut *(&raw mut OUT_F64)) };
    d.out.clear();
    let used = if ts == 188 || ts == 192 { d.parse_ts(b, ts) } else { d.parse(b, last != 0) };
    OUT_F64 = d.out;
    used
}}

// ---- AC-3・ADTS の区切り ----
const AC3_RATES: [u32; 3] = [48000, 44100, 32000];
const AC3_KBPS: [u32; 19] = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 576, 640];
const AC3_CH: [u32; 8] = [2, 1, 2, 3, 3, 4, 4, 5];
/// AC-3 の区切りの見出しから (大きさ, 標本の速さ, 音の数)
fn ac3_header(b: &[u8], i: usize) -> Option<(usize, u32, u32)> {
    if i + 7 > b.len() || b[i] != 0x0B || b[i + 1] != 0x77 { return None; }
    let fscod = (b[i + 4] >> 6) as usize;
    let frm = (b[i + 4] & 0x3F) as usize;
    if fscod == 3 || frm >= 38 { return None; }
    if (b[i + 5] >> 3) > 10 { return None; }
    let kbps = AC3_KBPS[frm >> 1];
    // 44.1 kHz の語数は JS の Math.floor(kbps * 1000 * 1536 / 44100 / 16) と同じ値 (割る順に f64 で)
    let words = if fscod == 0 { 2 * kbps } else if fscod == 2 { 3 * kbps } else { ((kbps as f64) * 1000.0 * 1536.0 / 44100.0 / 16.0).floor() as u32 + (frm as u32 & 1) };
    let acmod = (b[i + 6] >> 5) as u32;
    let mut bit = 3u32;
    if (acmod & 1) != 0 && acmod != 1 { bit += 2; }
    if (acmod & 4) != 0 { bit += 2; }
    if acmod == 2 { bit += 2; }
    let lfe = ((b[i + 6] as u32) >> (7 - bit)) & 1;
    Some((words as usize * 2, AC3_RATES[fscod], AC3_CH[acmod as usize] + lfe))
}
const AAC_RATES: [u32; 13] = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
/// ADTS の見出しから (大きさ, 見出しの長さ, 標本の速さ, 音の数, AudioSpecificConfig の 2 バイト)
fn adts_header(b: &[u8], i: usize) -> Option<(usize, usize, u32, u32, u16)> {
    if i + 7 > b.len() || b[i] != 0xFF || (b[i + 1] & 0xF6) != 0xF0 { return None; }
    let profile = (b[i + 2] >> 6) as u32;
    let sfi = ((b[i + 2] >> 2) & 0x0F) as u32;
    let chc = (((b[i + 2] & 1) as u32) << 2) | (b[i + 3] >> 6) as u32;
    let size = (((b[i + 3] & 3) as usize) << 11) | ((b[i + 4] as usize) << 3) | (b[i + 5] >> 5) as usize;
    let head = if b[i + 1] & 1 != 0 { 7 } else { 9 };
    if sfi as usize >= AAC_RATES.len() || chc == 0 || size <= head || (b[i + 6] & 3) != 0 { return None; }
    let aot = profile + 1;
    let c0 = ((aot << 3) | (sfi >> 1)) & 0xFF;
    let c1 = (((sfi & 1) << 7) | (chc << 3)) & 0xFF;
    Some((size, head, AAC_RATES[sfi as usize], if chc == 7 { 8 } else { chc }, ((c0 << 8) | c1) as u16))
}
/// AC-3 (kind 0) か ADTS の AAC (kind 1) の流れ data を区切りに分ける。f64 の置き場に 1 つ 5 個ずつ
/// (中身の位置・長さ・標本の速さ・音の数・AudioSpecificConfig の 2 バイト (AC-3 は 0))。使ったバイト数 (次まで残すのはその後ろ) を返す
#[unsafe(no_mangle)]
pub unsafe extern "C" fn audio_frames(data: *const u8, len: usize, kind: u32) -> usize { unsafe {
    let b = bytes(data, len);
    let mut out = std::mem::take(&mut *(&raw mut OUT_F64));
    out.clear();
    let mut i = 0usize;
    while i + 7 <= b.len() {
        if kind == 0 {
            match ac3_header(b, i) {
                None => { i += 1; continue; }
                Some((size, rate, ch)) => {
                    if i + size > b.len() { break; }
                    out.extend_from_slice(&[i as f64, size as f64, rate as f64, ch as f64, 0.0]);
                    i += size;
                }
            }
        } else {
            match adts_header(b, i) {
                None => { i += 1; continue; }
                Some((size, head, rate, ch, cfg)) => {
                    if i + size > b.len() { break; }
                    out.extend_from_slice(&[(i + head) as f64, (size - head) as f64, rate as f64, ch as f64, cfg as f64]);
                    i += size;
                }
            }
        }
    }
    OUT_F64 = out;
    i.min(b.len())
}}

/// DVD の LPCM (16・20・24 ビット) を左右 2 つの f32 に (mpeg-ps.ts の lpcmToF32 と同じ)。結果は RESULT に f32 の並び (リトルエンディアン)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lpcm_f32(data: *const u8, len: usize, bits: u32, channels: u32) { unsafe {
    let b = bytes(data, len);
    let ch = channels as usize;
    let s16 = |o: usize| -> f32 { (((b[o] as i8 as i32) << 8) | b[o + 1] as i32) as f32 / 32768.0 };
    // 出す数を先に決めて、受け皿に直に書く (左右の 2 つで 8 バイト)
    let frames = if bits == 16 { if ch == 0 { 0 } else { b.len() / (2 * ch) } } else { 0 };
    let group = (ch * 2) as f64 * if bits == 24 { 3.0 } else { 2.5 };   // 20・24 ビットの 2 標本 × ch の大きさ (20 ビットで ch が奇数なら小数。JS と同じ)
    let groups = if (bits == 20 || bits == 24) && group > 0.0 { (b.len() as f64 / group).floor() as usize } else { 0 };
    let mut out = vec![0u8; frames * 8 + groups * 16];
    let mut put = |w: &mut usize, l: f32, r: f32| { out[*w..*w + 4].copy_from_slice(&l.to_le_bytes()); out[*w + 4..*w + 8].copy_from_slice(&r.to_le_bytes()); *w += 8; };
    let mut w = 0usize;
    for t in 0..frames {
        let o = t * ch * 2;
        let l = s16(o);
        put(&mut w, l, if ch > 1 { s16(o + 2) } else { l });
    }
    // 20・24 ビット: 2 標本 × ch の上位 16 ビットが先に並び、残りが後ろに来る。上位 16 ビットだけ使う
    for g in 0..groups {
        let o = (g as f64 * group).floor() as usize;
        for s in 0..2 {
            let p = o + s * ch * 2;
            let l = s16(p);
            put(&mut w, l, if ch > 1 { s16(p + 2) } else { l });
        }
    }
    crate::set_result(out);
}}

// ---- 【追加 0.9751】形の見分け (0.9741 までの src/app/formats/media/mpeg-kind.ts を写した。前の版は tests/unit/ref/mpeg-kind-ts.ts) ----

/// 頭の部分から映像の種類を見分ける。系列の見出し (00 00 01 B3) の後ろ、次の開始符号が系列の拡張 (00 00 01 B5 で、続く 4 ビットが 1) なら
/// MPEG-2 (2)、そうでなければ MPEG-1 (1)。見出しが見つからない・読んだ頭が見出しの途中で切れていて次の開始符号まで見えないときは 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mpeg_video_kind(data: *const u8, len: usize) -> u32 { unsafe {
    let h = bytes(data, len);
    let n = h.len();
    let mut i = 0usize;
    while i + 12 < n {
        if !(h[i] == 0 && h[i + 1] == 0 && h[i + 2] == 1 && h[i + 3] == 0xB3) { i += 1; continue; }
        let lim = n.min(i + 12 + 160);
        let mut j = i + 12;
        while j + 4 < lim {
            if h[j] == 0 && h[j + 1] == 0 && h[j + 2] == 1 { return if h[j + 3] == 0xB5 && (h[j + 4] >> 4) == 1 { 2 } else { 1 }; }
            j += 1;
        }
        return if i + 12 + 160 <= n { 1 } else { 0 };
    }
    0
}}

/// MPEG-TS の区切りの長さ (188 か 192)。頭から 3 つ続けて同期のバイト 0x47 が並ばなければ 0
fn packet_size(h: &[u8]) -> usize {
    for (size, off) in [(188usize, 0usize), (192, 4)] {
        if h.len() > off + size * 2 && h[off] == 0x47 && h[off + size] == 0x47 && h[off + size * 2] == 0x47 { return size; }
    }
    0
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ts_packet_size(data: *const u8, len: usize) -> u32 { unsafe { packet_size(bytes(data, len)) as u32 }}   // TS のパケットの大きさ (188、または 4 バイトの頭つきの 192) を見分ける (合わなければ 0)

/// 頭の部分から MPEG-TS の映像と音を読む (PAT と PMT が頭の部分にあるときだけ)。読めたら 1 で、f64 の置き場に
/// [映像の PID, 映像の種類, 音の PID, 音の種類 (0 なし、1 mpa、2 ac3、4 aac)]。TS でない・読めなければ 0
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ts_probe(data: *const u8, len: usize) -> u32 { unsafe {
    let h = bytes(data, len);
    let size = packet_size(h);
    if size == 0 { return 0; }
    let mut pmt = -1i32;
    let mut i = size - 188;
    while i + 188 <= h.len() {
        let p = i;
        i += size;
        if h[p] != 0x47 || h[p + 1] & 0x40 == 0 { continue; }
        let pid = (((h[p + 1] & 0x1F) as i32) << 8) | h[p + 2] as i32;
        let Some(k) = ts_payload(h, p) else { continue };
        if pid == 0 && pmt < 0 { pmt = ts_pmt_pid(h, k, p + 188); }
        else if pid == pmt && pmt > 0
            && let Some((v, a, ak, vt)) = ts_pmt_streams(h, k, p + 188) {
                let out = &mut *(&raw mut OUT_F64);
                out.clear();
                out.extend_from_slice(&[v as f64, vt as f64, a as f64, ak as f64]);
                return 1;
            }
    }
    0
}}

/// 頭が切れたプログラムストリームの最初の包みの位置。頭から limit バイトの中に MPEG-2 の包みの見出し (00 00 01 BA、続くバイトの上 2 ビットが 01)
/// があり、その包みの後ろにもう 1 つ包みか PES が続くときだけ。無ければ -1
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mpeg_ps_start(data: *const u8, len: usize, limit: f64) -> i32 { unsafe {
    let h = bytes(data, len);
    let n = if (h.len() as f64) < limit { h.len() } else { limit.max(0.0).ceil() as usize };
    let mut i = 0usize;
    while i + 24 < n {
        if h[i] == 0 && h[i + 1] == 0 && h[i + 2] == 1 && h[i + 3] == 0xBA && (h[i + 4] >> 6) == 1 {
            let j = i + 14 + (h[i + 13] & 7) as usize;
            if j + 4 <= h.len() && h[j] == 0 && h[j + 1] == 0 && h[j + 2] == 1 && h[j + 3] >= 0xBA { return i as i32; }
        }
        i += 1;
    }
    -1
}}
