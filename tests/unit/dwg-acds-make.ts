// 【追加 0.11401】DWG の立体の保管庫 (AcDb:AcDsPrototype_1b) の乱数の区画を作る (dwg-acds-11401.test.ts・dwg-acds-11401-limit.test.ts)
export function acdsMaker(seed0: number, opt: { bigOnly?: boolean; mix?: boolean } = {}) {
  let seed = seed0 >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed >>> 8; };
  const pick = <T,>(a: readonly T[]): T => a[rnd() % a.length];
  const SAB = (tag: string, asm = false) => Uint8Array.from([...(asm ? 'ASM BinaryFile4' : 'ACIS BinaryFile')].map(c => c.charCodeAt(0)).concat([...tag].map(c => c.charCodeAt(0))));

  return function make() {
    const nSeg = 3 + rnd() % 6;
    const u = new Uint8Array(256 + nSeg * 384 + rnd() % 64), dv = new DataView(u.buffer);
    const p32 = (p: number, v: number) => { if (p >= 0 && p + 4 <= u.length) dv.setUint32(p, v >>> 0, true); };
    const p64 = (p: number, v: bigint) => { if (p >= 0 && p + 8 <= u.length) dv.setBigUint64(p, BigInt.asUintN(64, v), true); };
    const segAt = (i: number) => 64 + i * 384;
    p32(24, rnd() % 12 === 0 ? rnd() : segAt(0)); p32(32, rnd() % 12 === 0 ? pick([0, 1, 1000, 0xffffffff]) : nSeg); p32(40, rnd() % 12 === 0 ? 99 : 1);
    for (let i = 0; i < nSeg; i++) {
      p64(segAt(0) + 48 + i * 12, rnd() % 20 === 0 ? pick([0n, 1n << 60n, 1n << 53n, (1n << 53n) - 1n, BigInt(u.length)]) : BigInt(segAt(i)));
      p32(segAt(i) + 16, rnd() % 10 === 0 ? 0 : 384); p32(segAt(i) + 36, rnd() % 3);
    }
    // データの表 (段 1): (段, 段の中の位置, 型)
    const nRec = rnd() % 10;
    p32(segAt(1) + 48, rnd() % 15 === 0 ? 5000 : nRec);
    const locals: [number, number][] = [];
    for (let i = 0; i < nRec; i++) {
      // 段 0・1 (段の表・データの表のある段) を指す記録は、表と重ならない後ろの方 (192 から) に置くこともある
      const s = rnd() % 8 === 0 ? pick([0, 1, 99]) : 2 + rnd() % (nSeg - 2), l = s < 2 && rnd() % 2 ? 192 + (rnd() % 3) * 24 : (rnd() % 6) * 24;
      p32(segAt(1) + 56 + i * 12, s); p32(segAt(1) + 60 + i * 12, l);
      locals.push([s, l]);
    }
    // 記録の頭と中身
    for (const [s, l] of locals) {
      if (s >= nSeg) continue;
      const st = segAt(s), align = dv.getUint32(st + 36, true), data = st + align * 16;
      p64(st + 48 + l + 8, rnd() % 6 === 0 ? (1n << 63n) + BigInt(rnd()) : BigInt(0xd00 + rnd() % 8));
      const off = rnd() % 5 === 0 ? pick([0, 64, 1000, 0xfffffff0]) : (rnd() % 4) * 48 + 64;
      p32(st + 48 + l + 16, off);
      const p = data + off, kind = opt.bigOnly ? 2 + rnd() % 2 : opt.mix ? (rnd() % 3 === 0 ? 0 : 2) : rnd() % 4;
      if (kind === 0) { const b = SAB('x' + rnd() % 9, rnd() % 2 === 0); p32(p, rnd() % 10 === 0 ? 9999 : b.length); if (p + 4 + b.length <= u.length) u.set(b, p + 4); }
      else if (kind === 1) { p32(p, 3); if (p + 7 <= u.length) u.set([1, 2, 3], p + 4); }
      else {   // 大きな塊: ページは別の段
        const b = SAB('BIG' + rnd() % 9), pages = rnd() % 4 === 0 ? pick([0, 3, 1000]) : 1 + rnd() % 2;
        const half = Math.ceil(b.length / 2);
        p32(p, 0xbb106bb1); p64(p + 4, BigInt(rnd() % 8 === 0 ? pick([0, 1, 1e9, b.length + 2]) : b.length)); p32(p + 12, pages);
        for (let k = 0; k < Math.min(pages, 2); k++) {
          const ps = rnd() % 6 === 0 ? 99 : 2 + rnd() % (nSeg - 2);
          p32(p + 36 + k * 8, ps);
          const part = pages === 1 ? b : k === 0 ? b.subarray(0, half) : b.subarray(half);
          const q = segAt(ps) + 48;
          if (ps < nSeg && rnd() % 3) { p64(q + 24, BigInt(rnd() % 10 === 0 ? 0 : part.length)); if (q + 32 + part.length <= u.length) u.set(part, q + 32); }
        }
      }
    }
    if (rnd() % 5 === 0) for (let k = 0; k < 3; k++) u[rnd() % u.length] = rnd() & 255;
    // 段の表を区画の終わりに写し、終わりが表の最後の項目の 1〜4 バイト手前・ちょうど・後ろになるように切ることもある
    if (rnd() % 10 === 0) {
      const d = rnd() % 6 - 4, at = u.length - 48 - nSeg * 12 - d;
      if (at > 0) { u.copyWithin(at + 48, segAt(0) + 48, segAt(0) + 48 + nSeg * 12 - Math.max(0, d)); p32(24, at); }
    }
    const cut = rnd() % 10 === 0 ? pick([rnd() % u.length, 54, 55, 56, 57]) : u.length;
    return u.subarray(0, cut);
  };
}
