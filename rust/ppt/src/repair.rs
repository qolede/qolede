// 【追加 0.12991】表示用ライブラリに渡す前の手直し。ファイルの大きさと記録の並びは変えず、値だけをその場で書き換える。
//   ・自由な形の頂点の配列 (pVertices、0x0145) が 1 点 4 バイト (cbElem = 0xFFF0) で、属性の長さが配列の見出し 6 バイトを
//     含まないとき、長さに 6 を足す ([MS-ODRAW] 2.3.6)。そのままだと後ろの属性がずれ、ライブラリは文書全体を断る。
//   ・輪郭の命令の配列 (pSegmentInfo、0x0146) の、塗りや線の扱いだけを指定する命令 (0xAA00・0xAB00・0xAC00) を
//     「頂点 0 個の直線」(0x0000) にする。そのままだと、ライブラリは自由な形を外側の四角で描く。
//   暗号化された文書は触らない。
use crate::cfb::Cfb;
use crate::rec::{kids, rec_at, u16le, u32le, Rec};

const RT_FOPT: [u16; 3] = [0xF00B, 0xF121, 0xF122];
const DEPTH: u32 = 32;

pub fn repair(file: &mut [u8]) -> usize {
    let (patches, ssz, map) = {
        let Ok(c) = Cfb::open(file) else { return 0 };
        // CurrentUserAtom の headerToken が暗号化の印なら何もしない
        if c.stream("Current User").is_some_and(|u| u32le(&u, 12) == 0xF3D1_C4DF) { return 0; }
        let Some(s) = c.stream("PowerPoint Document") else { return 0 };
        let Some((ssz, map)) = c.sector_map("PowerPoint Document") else { return 0 };
        let mut patches = Vec::new();
        let mut p = 0;
        while let Some(r) = rec_at(&s, p) {
            walk(&s, &r, 0, &mut patches);
            p = r.end.max(p + 8);
        }
        (patches, ssz, map)
    };
    let mut n = 0;
    for (at, v) in patches {
        let mut done = true;
        for (i, b) in v.iter().enumerate() {
            let q = at + i;
            match map.get(q / ssz).and_then(|&s| file.get_mut(s + q % ssz)) { Some(x) => *x = *b, None => done = false }
        }
        if done { n += 1; }
    }
    n
}

fn walk(s: &[u8], r: &Rec, depth: u32, out: &mut Vec<(usize, Vec<u8>)>) {
    if RT_FOPT.contains(&r.typ) && r.ver == 3 { props(s, r, out); return; }
    if r.ver == 0xF && depth < DEPTH {
        for k in kids(s, r) { walk(s, &k, depth + 1, out); }
    }
}

fn props(s: &[u8], r: &Rec, out: &mut Vec<(usize, Vec<u8>)>) {
    let n = r.inst as usize;
    let mut data = r.start + n * 6;   // 複合の値は表の後ろに、表の順に並ぶ
    for i in 0..n {
        let at = r.start + i * 6;
        if at + 6 > r.end { return; }
        let op = u16le(s, at) as u16;
        if op & 0x8000 == 0 { continue; }
        let mut len = u32le(s, at + 2) as usize;
        let id = op & 0x3FFF;
        if (id == 0x0145 || id == 0x0146) && data + 6 <= r.end {
            let (elems, size) = (u16le(s, data) as usize, u16le(s, data + 4));
            if id == 0x0145 && size == 0xFFF0 && elems > 0 && len == elems * 4 && data + 6 + len <= r.end {
                len += 6;
                out.push((at + 2, (len as u32).to_le_bytes().to_vec()));
            }
            if id == 0x0146 && size == 2 {
                for k in 0..elems {
                    let q = data + 6 + k * 2;
                    if q + 2 > r.end || q + 2 > data + len { break; }
                    if matches!(u16le(s, q), 0xAA00 | 0xAB00 | 0xAC00) { out.push((q, vec![0, 0])); }
                }
            }
        }
        data = data.saturating_add(len);
        if data > r.end { return; }
    }
}
