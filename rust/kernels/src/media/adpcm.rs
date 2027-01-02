// 【追加 0.6343】ADPCM の音 (IMA ADPCM・Microsoft ADPCM) を 16 ビットにする。src/app/formats/media/wav-adpcm.ts の imaBlock・msAdpcmBlock
// (0.3111〜0.6342。tests/unit/ref/adpcm-ts.ts に凍結) をそのまま写した。塊 (align バイト) の並びを 1 度に受け、展開した標本をつないで返す。
use crate::{bytes, set_result};

const IMA_STEP: [i32; 89] = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
    157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878,
    2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
    18500, 20350, 22385, 24623, 27086, 29794, 32767];
const IMA_IDX: [i32; 8] = [-1, -1, -1, -1, 2, 4, 6, 8];
const MS_ADAPT: [i32; 16] = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230];

#[inline]
fn s16(b: &[u8], o: usize) -> i32 { i16::from_le_bytes([b[o], b[o + 1]]) as i32 }   // 位置 o の符号つき 16 ビット整数 (リトルエンディアン)

// spb は小数のこともある (AVI の塊の大きさから出した数)。TS の Int16Array(spb * ch) と同じく、長さは小数を切り捨てる
fn ima_block(b: &[u8], ch: usize, spb: f64, out: &mut Vec<i16>) {
    if b.len() < 4 * ch { return; }
    let base = out.len();
    let cap = ((spb * ch as f64) as usize).min((1 + 8 * ((b.len() - 4 * ch) / (4 * ch))).saturating_mul(ch));   // 【変更】塊の長さから出る数より多くは取らない (結果は同じ)
    out.resize(base + cap, 0);
    let mut pred = vec![0i32; ch];
    let mut idx = vec![0i32; ch];
    for c in 0..ch {
        pred[c] = s16(b, 4 * c);
        idx[c] = (b[4 * c + 2] as i32).min(88);
        if c < cap { out[base + c] = pred[c] as i16; }
    }
    let (mut p, mut n) = (4 * ch, 1usize);
    while (n as f64) < spb && p + 4 * ch <= b.len() {
        for c in 0..ch {
            for k in 0..8 {
                let byte = b[p + c * 4 + (k >> 1)];
                let nib = (if k & 1 == 1 { byte >> 4 } else { byte & 15 }) as i32;
                let step = IMA_STEP[idx[c] as usize];
                let mut diff = step >> 3;
                if nib & 4 != 0 { diff += step; }
                if nib & 2 != 0 { diff += step >> 1; }
                if nib & 1 != 0 { diff += step >> 2; }
                pred[c] = (pred[c] + if nib & 8 != 0 { -diff } else { diff }).clamp(-32768, 32767);
                idx[c] = (idx[c] + IMA_IDX[(nib & 7) as usize]).clamp(0, 88);
                if (((n + k) as f64) < spb) && (n + k) * ch + c < cap { out[base + (n + k) * ch + c] = pred[c] as i16; }
            }
        }
        p += 4 * ch;
        n += 8;
    }
    out.truncate(base + ((spb.min(n as f64) * ch as f64) as usize).min(cap));
}

// spb が小数でも TS と同じになるように、配列の長さ (cap) は切り捨て、終わり (end) は小数のまま比べる
fn ms_block(b: &[u8], ch: usize, spb: f64, coefs: &[(i32, i32)], out: &mut Vec<i16>) {
    if b.len() < 7 * ch || !(spb >= 2.0) { return; }
    let base = out.len();
    let cap = ((spb * ch as f64) as usize).min(2 * ch + 2 * (b.len() - 7 * ch));   // 【変更】同上
    out.resize(base + cap, 0);
    let (mut c1, mut c2, mut delta, mut s1, mut s2) = (vec![0i32; ch], vec![0i32; ch], vec![0i32; ch], vec![0i32; ch], vec![0i32; ch]);
    for c in 0..ch {
        let k = coefs[(b[c] as usize).min(coefs.len() - 1)];
        c1[c] = k.0; c2[c] = k.1;
        delta[c] = s16(b, ch + 2 * c);
        s1[c] = s16(b, 3 * ch + 2 * c);
        s2[c] = s16(b, 5 * ch + 2 * c);
        out[base + c] = s2[c] as i16;
        out[base + ch + c] = s1[c] as i16;
    }
    let mut o = 2 * ch;
    let end = spb * ch as f64;
    let mut p = 7 * ch;
    while p < b.len() && (o as f64) < end {
        for nib in [(b[p] >> 4) as i32, (b[p] & 15) as i32] {
            if (o as f64) >= end { break; }
            let c = o % ch;
            // JS と同じく、積と和は正しい値で求め、>> 8 の前に 32 ビットに折り返す (ToInt32)。足して切り詰めるのは折り返さない
            let pr = ((s1[c] as i64 * c1[c] as i64 + s2[c] as i64 * c2[c] as i64) as i32) >> 8;
            let v = (pr as i64 + (if nib >= 8 { nib - 16 } else { nib }) as i64 * delta[c] as i64).clamp(-32768, 32767) as i32;
            s2[c] = s1[c]; s1[c] = v;
            delta[c] = (((MS_ADAPT[nib as usize] as i64 * delta[c] as i64) as i32) >> 8).max(16);
            if o < cap { out[base + o] = v as i16; }
            o += 1;
        }
        p += 1;
    }
    out.truncate(base + (o - (o % ch)).min(cap));
}

/// kind: 0x11 = IMA ADPCM、0x02 = Microsoft ADPCM。coefs は MS ADPCM の係数の組 (i32 の 2 つずつ、ncoef 組)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn adpcm(data: *const u8, len: usize, align: usize, kind: u32, ch: usize, spb: f64, coefs: *const i32, ncoef: usize) -> u32 { unsafe {
    if align == 0 || ch == 0 { set_result(Vec::new()); return 0; }
    let s = bytes(data, len);
    let co: Vec<(i32, i32)> = if ncoef == 0 { vec![(0, 0)] } else { (0..ncoef).map(|i| (*coefs.add(2 * i), *coefs.add(2 * i + 1))).collect() };
    // 標本は 1 バイトに 2 つまで (見出しの分を足しても 2 倍 + 少し) なので、それを上限に先に取っておく
    let mut out: Vec<i16> = Vec::with_capacity((((len / align + 1) as f64 * spb.max(0.0).min(65536.0) * ch as f64) as usize).min(2 * len + 16));
    let mut q = 0;
    while q < len {
        let blk = &s[q..(q + align).min(len)];
        if kind == 0x11 { ima_block(blk, ch, spb, &mut out); } else { ms_block(blk, ch, spb, &co, &mut out); }
        q += align;
    }
    let mut v: Vec<u8> = Vec::with_capacity(out.len() * 2);
    for x in out { v.extend_from_slice(&x.to_le_bytes()); }
    set_result(v);
    0
}}
