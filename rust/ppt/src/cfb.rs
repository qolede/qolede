// 【追加 0.10751】複合文書 (CFB、[MS-CFB]) から流れを取り出す。壊れたファイルでも止まらないよう、
// 鎖の輪・範囲の外・長すぎる鎖は打ち切り、読めた所までを返す (2 つの JS の部品と同じく読み飛ばす方へ倒す)。
pub struct Cfb<'a> {
    d: &'a [u8],
    ssz: usize,
    fat: Vec<u32>,
    mini_fat: Vec<u32>,
    mini_stream: Vec<u8>,
    mini_cutoff: u32,
    pub entries: Vec<Entry>,
}
#[derive(Clone)]
pub struct Entry { pub name: String, pub kind: u8, pub start: u32, pub size: u64 }   // 複合文書の目次の 1 件 (名前・種類・始まりの区画・大きさ)

const END: u32 = 0xFFFF_FFFE;
fn u16le(d: &[u8], p: usize) -> u32 { if p + 2 <= d.len() { d[p] as u32 | (d[p + 1] as u32) << 8 } else { 0 } }   // p の 2 バイトの数 (外なら 0)
fn u32le(d: &[u8], p: usize) -> u32 { u16le(d, p) | u16le(d, p + 2) << 16 }   // p の 4 バイトの数 (外なら 0)

impl<'a> Cfb<'a> {
    pub fn open(d: &'a [u8]) -> Result<Cfb<'a>, &'static str> {   // 複合ファイルの見出しと表を読んで開く
        if d.len() < 512 || d[..8] != [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1] { return Err("not_cfb"); }
        let shift = u16le(d, 30);
        let ssz = match shift { 9 => 512, 12 => 4096, _ => 512 };
        let n_sectors = d.len().saturating_sub(ssz).div_ceil(ssz);
        let sector = |s: u32| -> Option<&[u8]> {
            let p = (s as usize).checked_add(1)?.checked_mul(ssz)?;
            if s as usize >= n_sectors || p >= d.len() { return None; }
            Some(&d[p..(p + ssz).min(d.len())])
        };
        // DIFAT: 頭の 109 個と、続きの鎖
        let mut difat: Vec<u32> = (0..109).map(|i| u32le(d, 76 + i * 4)).filter(|&s| (s as usize) < n_sectors).collect();
        let mut next = u32le(d, 68);
        let mut guard = 0;
        while (next as usize) < n_sectors && guard < n_sectors && difat.len() <= n_sectors {   // 自分を指す続きの鎖で表が膨らまないように
            guard += 1;
            let Some(sec) = sector(next) else { break };
            let k = ssz / 4 - 1;
            for i in 0..k { let s = u32le(sec, i * 4); if (s as usize) < n_sectors { difat.push(s); } }
            next = u32le(sec, k * 4);
        }
        let mut fat = Vec::with_capacity(difat.len() * ssz / 4);
        for &s in &difat { if let Some(sec) = sector(s) { for i in 0..sec.len() / 4 { fat.push(u32le(sec, i * 4)); } } }
        let mut c = Cfb { d, ssz, fat, mini_fat: vec![], mini_stream: vec![], mini_cutoff: u32le(d, 56).max(1), entries: vec![] };
        if c.mini_cutoff > 0x10000 { c.mini_cutoff = 4096; }
        let dir = c.chain_bytes(u32le(d, 48), u64::MAX);
        for i in 0..dir.len() / 128 {
            let e = &dir[i * 128..i * 128 + 128];
            let nl = (u16le(e, 64) as usize).min(64);
            let units: Vec<u16> = (0..nl / 2).map(|k| u16le(e, k * 2) as u16).take_while(|&u| u != 0).collect();
            let size = if ssz == 512 { u32le(e, 120) as u64 } else { u32le(e, 120) as u64 | (u32le(e, 124) as u64) << 32 };
            c.entries.push(Entry { name: String::from_utf16_lossy(&units), kind: e[66], start: u32le(e, 116), size });
        }
        if let Some(root) = c.entries.first().cloned()
            && root.kind == 5 {
                c.mini_stream = c.chain_bytes(root.start, root.size);
                c.mini_fat = { let b = c.chain_bytes(u32le(d, 60), u64::MAX); (0..b.len() / 4).map(|i| u32le(&b, i * 4)).collect() };
            }
        Ok(c)
    }
    fn chain_bytes(&self, start: u32, limit: u64) -> Vec<u8> {   // 鎖をたどって流れを読む
        let mut out = Vec::new();
        let mut s = start;
        let mut seen = 0usize;
        while s < END && (s as usize) < self.fat.len() + 1 && seen <= self.fat.len() {
            let p = (s as usize + 1) * self.ssz;
            if p >= self.d.len() { break; }
            out.extend_from_slice(&self.d[p..(p + self.ssz).min(self.d.len())]);
            if out.len() as u64 >= limit || out.len() >= self.d.len() { break; }   // 【追加】流れはファイルより長くならない (FAT を重ねた細工)
            seen += 1;
            s = match self.fat.get(s as usize) { Some(&n) => n, None => break };
        }
        if (out.len() as u64) > limit { out.truncate(limit as usize); }
        out
    }
    fn mini_bytes(&self, start: u32, limit: u64) -> Vec<u8> {   // 小さな流れの鎖をたどって読む
        let mut out = Vec::new();
        let mut s = start;
        let mut seen = 0usize;
        while s < END && seen <= self.mini_fat.len() {
            let p = s as usize * 64;
            if p >= self.mini_stream.len() { break; }
            out.extend_from_slice(&self.mini_stream[p..(p + 64).min(self.mini_stream.len())]);
            if out.len() as u64 >= limit { break; }
            seen += 1;
            s = match self.mini_fat.get(s as usize) { Some(&n) => n, None => break };
        }
        if (out.len() as u64) > limit { out.truncate(limit as usize); }
        out
    }
    /// 【追加 0.13011】流れの中の位置 → ファイルの中の位置の表 (区画ごとの始まり)。小さな流れ・無い流れは None
    pub fn sector_map(&self, name: &str) -> Option<(usize, Vec<usize>)> {
        let e = self.entries.iter().filter(|e| e.kind == 2 && e.name.eq_ignore_ascii_case(name)).max_by_key(|e| e.size)?;
        if e.size < self.mini_cutoff as u64 { return None; }
        let (mut at, mut s) = (Vec::new(), e.start);
        while s < END && (s as usize) < self.fat.len() && at.len() <= self.fat.len() && (at.len() as u64) * (self.ssz as u64) < e.size {
            let p = (s as usize + 1) * self.ssz;
            if p >= self.d.len() { break; }
            at.push(p);
            s = self.fat[s as usize];
        }
        Some((self.ssz, at))
    }
    /// 名前 (大小文字を問わない) の流れ。複数あれば大きい方
    pub fn stream(&self, name: &str) -> Option<Vec<u8>> {
        let e = self.entries.iter().filter(|e| e.kind == 2 && e.name.eq_ignore_ascii_case(name)).max_by_key(|e| e.size)?;
        Some(if e.size < self.mini_cutoff as u64 { self.mini_bytes(e.start, e.size) } else { self.chain_bytes(e.start, e.size) })
    }
}
