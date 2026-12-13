// 【追加 0.4142】試験用: DWG のビットの並び (B・BS・BL・BD・RD・RC・3BD・2RD・TV) を書く。DwgBitReader の逆。
// 見本の無い図形 (折り曲げ半径寸法・円弧に沿う文字・地理位置の印・R14 の OLE) を、LibreDWG の spec の並びで作って読ませる
export class DwgBitWriter {
  bits: number[] = [];
  B(v: boolean | number) { this.bits.push(v ? 1 : 0); return this; }
  n(v: number, k: number) { for (let i = k - 1; i >= 0; i--) this.bits.push((v >> i) & 1); return this; }
  RC(v: number) { return this.n(v & 0xff, 8); }
  RS(v: number) { this.RC(v & 0xff); return this.RC((v >> 8) & 0xff); }
  RL(v: number) { for (let i = 0; i < 4; i++) this.RC((v >>> (8 * i)) & 0xff); return this; }
  RD(v: number) { const b = new Uint8Array(new Float64Array([v]).buffer); for (const x of b) this.RC(x); return this; }
  BS(v: number) { return v === 0 ? this.n(2, 2) : v === 256 ? this.n(3, 2) : v > 0 && v < 256 ? this.n(1, 2).RC(v) : this.n(0, 2).RS(v); }
  BL(v: number) { return v === 0 ? this.n(2, 2) : v > 0 && v < 256 ? this.n(1, 2).RC(v) : this.n(0, 2).RL(v); }
  BD(v: number) { return v === 1 ? this.n(1, 2) : v === 0 ? this.n(2, 2) : this.n(0, 2).RD(v); }
  BD3(a: number[]) { for (const x of a) this.BD(x); return this; }
  RD2(a: number[]) { return this.RD(a[0]).RD(a[1]); }
  TV(s: string) { this.BS(s.length); for (let i = 0; i < s.length; i++) this.RC(s.charCodeAt(i)); return this; }
  bytes() {
    const u = new Uint8Array(Math.ceil(this.bits.length / 8) + 8);
    this.bits.forEach((b, i) => { if (b) u[i >> 3] |= 0x80 >> (i & 7); });
    return u;
  }
}
