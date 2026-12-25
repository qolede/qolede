// 【追加 0.10711】ZIP を書く所 (src/common/zip-write.ts の zipParts と dosDateTime の計算)。0.10601 までの TypeScript は
// tests/unit/ref/zip-write-ts.ts。圧縮しない「格納」だけで、名前は UTF-8 (汎用フラグのビット 11)、ZIP64 は書かない (JS の zipFits が絞る)。
//   zip_heads: 名前 (UTF-8 をつないだもの) と項目ごとの数 (名前のバイト数・中身の大きさ・CRC-32・DOS の時刻・DOS の日付) を受け取り、
//     ローカルの見出しを順に並べ、その後ろに中央の一覧と終わりの記録を置いたバイト列を結果に置く。OUT_I32 に見出しの始まりの位置
//     (項目の数 + 1 個。最後は中央の一覧の始まり) を返す。JS は見出しの間に中身 (Uint8Array か Blob) を挟むだけ。
//   数は JS の DataView.setUint16・setUint32 と同じく 2^16・2^32 で割った余り (ToUint16・ToUint32)。
//   zip_dos: 地方時の年・月・日・時・分・秒から DOS の時刻と日付 (時刻 | 日付 << 16)。1980〜2107 年の外は 0。
//     地方時にするのは JS の Date (時間帯は部品からは分からない)。
use std::vec::Vec;
use crate::{set_result, OUT_I32};

/// JS の ToUint32 (NaN・無限は 0、小数は 0 の向きに切り、2^32 で割った余り)
pub(crate) fn to_u32(v: f64) -> u32 {
    if !v.is_finite() { return 0; }
    let t = v.trunc();
    (t.rem_euclid(4294967296.0)) as u32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn zip_dos(y: f64, mo: f64, d: f64, h: f64, mi: f64, s: f64) -> u32 {   // 日時を DOS の形 (下 16 ビットが時刻、上 16 ビットが日付) にする (1980〜2107 年の外は 0)
    if !(1980.0..=2107.0).contains(&y) { return 0; }
    let (y, mo, d, h, mi, s) = (y as i32, mo as i32, d as i32, h as i32, mi as i32, s as i32);
    let tm = ((h << 11) | (mi << 5) | (s >> 1)) as u32 & 0xFFFF;
    let dt = (((y - 1980) << 9) | (mo << 5) | d) as u32 & 0xFFFF;
    tm | (dt << 16)
}

/// names: 名前の UTF-8 をつないだもの。meta: 項目ごとに 5 つの f64 (名前のバイト数・大きさ・CRC-32・DOS の時刻・DOS の日付)
#[unsafe(no_mangle)]
pub unsafe extern "C" fn zip_heads(names: *const u8, names_len: usize, meta: *const f64, n: usize) -> i32 { unsafe {
    let names = crate::bytes(names, names_len);
    let meta = if n == 0 { &[][..] } else { std::slice::from_raw_parts(meta, n * 5) };
    let mut local: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();
    let mut starts: Vec<i32> = Vec::with_capacity(n + 1);
    let mut off: u32 = 0;   // ローカルの見出しの位置 (JS の数のつもりで足し、書くときは ToUint32)
    let mut off_f: f64 = 0.0;
    let mut at = 0usize;
    let p16 = |v: &mut Vec<u8>, x: u32| v.extend_from_slice(&(x as u16).to_le_bytes());
    let p32 = |v: &mut Vec<u8>, x: u32| v.extend_from_slice(&x.to_le_bytes());
    for e in 0..n {
        let m = &meta[e * 5..e * 5 + 5];
        let nl = m[0] as usize;
        let nm = &names[at.min(names.len())..(at + nl).min(names.len())];
        at += nl;
        let size = to_u32(m[1]);
        let crc = to_u32(m[2]);
        let (tm, dt) = (to_u32(m[3]), to_u32(m[4]));
        let nlen = nm.len() as u32;
        starts.push(local.len() as i32);
        // ローカルの見出し
        p32(&mut local, 0x04034b50); p16(&mut local, 20); p16(&mut local, 0x0800); p16(&mut local, 0);
        p16(&mut local, tm); p16(&mut local, dt);
        p32(&mut local, crc); p32(&mut local, size); p32(&mut local, size); p16(&mut local, nlen); p16(&mut local, 0);
        local.extend_from_slice(nm);
        // 中央の一覧
        p32(&mut central, 0x02014b50); p16(&mut central, 20); p16(&mut central, 20); p16(&mut central, 0x0800); p16(&mut central, 0);
        p16(&mut central, tm); p16(&mut central, dt);
        p32(&mut central, crc); p32(&mut central, size); p32(&mut central, size); p16(&mut central, nlen);
        p16(&mut central, 0); p16(&mut central, 0); p16(&mut central, 0); p16(&mut central, 0); p32(&mut central, 0);
        p32(&mut central, off);
        central.extend_from_slice(nm);
        off_f += (30 + nm.len()) as f64 + m[1];
        off = to_u32(off_f);
    }
    starts.push(local.len() as i32);
    let cd = central.len() as u32;
    local.extend_from_slice(&central);
    // 終わりの記録
    p32(&mut local, 0x06054b50); p16(&mut local, 0); p16(&mut local, 0);
    p16(&mut local, n as u32); p16(&mut local, n as u32); p32(&mut local, cd); p32(&mut local, off);
    p16(&mut local, 0);
    set_result(local);
    OUT_I32 = starts;
    0
}}
