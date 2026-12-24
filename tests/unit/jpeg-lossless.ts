// 【変更 0.11971】jpeg-decode-1503.test.ts から分けた (wasm-kernels-11971 の試験も使う)
// ---- 可逆 JPEG の小さな書き手 (ハフマン、成分は間引きあり、MCU の行ごとのリスタート) ----
export function encodeLossless(o: { w: number; h: number; comps: { h: number; v: number; px: Uint16Array }[]; prec: number; psv: number; pt: number; restartRows?: number }): Uint8Array {
  const out: number[] = [0xFF, 0xD8];
  const seg = (m: number, b: number[]) => out.push(0xFF, m, (b.length + 2) >> 8, (b.length + 2) & 255, ...b);
  const maxH = Math.max(...o.comps.map(c => c.h)), maxV = Math.max(...o.comps.map(c => c.v));
  const sof = [o.prec, o.h >> 8, o.h & 255, o.w >> 8, o.w & 255, o.comps.length];
  o.comps.forEach((c, i) => sof.push(i + 1, (c.h << 4) | c.v, 0));
  seg(0xC3, sof);
  // 区分 0〜16 に 5 ビットの符号 (0〜16) を当てる
  const counts = new Array(16).fill(0); counts[4] = 17;
  seg(0xC4, [0x00, ...counts, ...Array.from({ length: 17 }, (_, i) => i)]);
  const mcusX = Math.ceil(o.w / maxH), mcusY = Math.ceil(o.h / maxV);
  const single = o.comps.length === 1;
  const ri = o.restartRows ? o.restartRows * (single ? Math.ceil(o.w * o.comps[0].h / maxH) : mcusX) : 0;
  if (ri) seg(0xDD, [ri >> 8, ri & 255]);
  const sos = [o.comps.length];
  o.comps.forEach((_, i) => sos.push(i + 1, 0));
  sos.push(o.psv, 0, o.pt);
  seg(0xDA, sos);
  let acc = 0, n = 0;
  const put = (v: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) { acc = (acc << 1) | ((v >> i) & 1); if (++n === 8) { out.push(acc); if (acc === 0xFF) out.push(0); acc = 0; n = 0; } }
  };
  const flush = () => { if (n) put(0x7F, 8 - n); };
  const dims = o.comps.map(c => ({ dw: Math.ceil(o.w * c.h / maxH), dh: Math.ceil(o.h * c.v / maxV) }));
  // 予測 (jdlossls と同じ)。MCU の行の頭のリスタートで「最初の行」に戻る
  const shifted = o.comps.map(c => Uint16Array.from(c.px, v => v >> o.pt));
  const firstRowOf = o.comps.map(() => 0);   // その成分の「最初の行」の行番号
  const pred = (ci: number, x: number, y: number) => {
    const { dw } = dims[ci], s = shifted[ci];
    if (y === firstRowOf[ci]) return x === 0 ? 1 << (o.prec - o.pt - 1) : s[y * dw + x - 1];
    if (x === 0) return s[(y - 1) * dw];
    const Ra = s[y * dw + x - 1], Rb = s[(y - 1) * dw + x], Rc = s[(y - 1) * dw + x - 1];
    switch (o.psv) { case 1: return Ra; case 2: return Rb; case 3: return Rc; case 4: return Ra + Rb - Rc; case 5: return Ra + ((Rb - Rc) >> 1); case 6: return Rb + ((Ra - Rc) >> 1); default: return (Ra + Rb) >> 1; }
  };
  const code = (ci: number, x: number, y: number) => {
    const { dw, dh } = dims[ci];
    if (x >= dw || y >= dh) { put(0, 5); return; }   // MCU の端の外は差 0 (読み手は使わない)
    let d = (shifted[ci][y * dw + x] - pred(ci, x, y)) & 0xFFFF;
    if (d >= 32768) d -= 65536;
    if (d === -32768) { put(16, 5); return; }
    const a = Math.abs(d), s = a ? 32 - Math.clz32(a) : 0;
    put(s, 5);
    if (s) put(d < 0 ? d + (1 << s) - 1 : d, s);
  };
  let rst = 0;
  const rows = single ? dims[0].dh : mcusY, cols = single ? dims[0].dw : mcusX;
  for (let my = 0; my < rows; my++) {
    if (ri && my && my % o.restartRows! === 0) {
      flush(); out.push(0xFF, 0xD0 + (rst++ & 7));
      o.comps.forEach((c, ci) => { firstRowOf[ci] = single ? my : my * c.v; });
    }
    for (let mx = 0; mx < cols; mx++) {
      if (single) code(0, mx, my);
      else o.comps.forEach((c, ci) => { for (let y = 0; y < c.v; y++) for (let x = 0; x < c.h; x++) code(ci, mx * c.h + x, my * c.v + y); });
    }
  }
  flush();
  out.push(0xFF, 0xD9);
  return new Uint8Array(out);
}
