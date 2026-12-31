// 【追加 0.10980】試験の FBX を作る道具 (2 進の 7.x・6.x と文字の FBX)。節の木を値の種類つきで書き、2 進か文字にする。
// 試験 wasm-kernels-10980 (乱数の場面) と review-1281 (圧縮した配列の上限) が使う
import { deflateSync } from 'node:zlib';

export type FV =
  | { t: 'Y' | 'I' | 'F' | 'D'; v: number } | { t: 'C'; v: boolean } | { t: 'L'; v: bigint } | { t: 'S'; v: string } | { t: 'R'; v: Uint8Array }
  | { t: 'f' | 'd' | 'l' | 'i' | 'b'; v: number[]; enc?: number; count?: number; raw?: Uint8Array }
  | { t: 'tok'; v: string };   // 文字の FBX だけ: そのまま書く字句
export interface FN { name: string; props?: FV[]; kids?: FN[] }

export const I = (v: number): FV => ({ t: 'I', v }), D = (v: number): FV => ({ t: 'D', v }), S = (v: string): FV => ({ t: 'S', v });
export const L = (v: bigint | number): FV => ({ t: 'L', v: BigInt(v) });
export const arr = (t: 'f' | 'd' | 'l' | 'i' | 'b', v: number[], enc = 0): FV => ({ t, v, enc });
/** Properties70 の P (名前, 種類, 表示名, 旗, 値…) */
export const P70 = (name: string, ...vals: FV[]): FN => ({ name: 'P', props: [S(name), S('t'), S(''), S('A'), ...vals] });

const SIZE = { f: 4, d: 8, l: 8, i: 4, b: 1 } as const;
function arrBytes(x: Extract<FV, { t: 'f' | 'd' | 'l' | 'i' | 'b' }>, le = true): Uint8Array {
  const n = x.v.length, b = new Uint8Array(n * SIZE[x.t]), dv = new DataView(b.buffer);
  x.v.forEach((v, k) => {
    if (x.t === 'f') dv.setFloat32(k * 4, v, le); else if (x.t === 'd') dv.setFloat64(k * 8, v, le);
    else if (x.t === 'l') dv.setBigInt64(k * 8, BigInt(Math.trunc(Number.isFinite(v) ? v : 0)), le); else if (x.t === 'i') dv.setInt32(k * 4, v, le); else b[k] = v;
  });
  return b;
}
function cat(a: Uint8Array[]): Uint8Array { const out = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of a) { out.set(x, o); o += x.length; } return out; }
function propBytes(p: FV, le = true): Uint8Array {
  const head = (c: string, body: Uint8Array) => cat([new Uint8Array([c.charCodeAt(0)]), body]);
  const num = (n: number, f: (dv: DataView) => void) => { const b = new Uint8Array(n); f(new DataView(b.buffer)); return b; };
  switch (p.t) {
    case 'Y': return head('Y', num(2, (d) => d.setInt16(0, p.v, le)));
    case 'C': return head('C', new Uint8Array([p.v ? 1 : 0]));
    case 'I': return head('I', num(4, (d) => d.setInt32(0, p.v, le)));
    case 'F': return head('F', num(4, (d) => d.setFloat32(0, p.v, le)));
    case 'D': return head('D', num(8, (d) => d.setFloat64(0, p.v, le)));
    case 'L': return head('L', num(8, (d) => d.setBigInt64(0, p.v, le)));
    case 'S': case 'R': {
      const body = p.t === 'S' ? new TextEncoder().encode(p.v) : p.v;
      return head(p.t, cat([num(4, (d) => d.setUint32(0, body.length, le)), body]));
    }
    case 'tok': return head('S', cat([num(4, (d) => d.setUint32(0, p.v.length, le)), new TextEncoder().encode(p.v)]));
    default: {
      let data = p.raw ?? arrBytes(p, le);
      if (!p.raw && p.enc === 1) data = deflateSync(data);
      return head(p.t, cat([num(12, (d) => { d.setUint32(0, p.count ?? p.v.length, le); d.setUint32(4, p.enc ?? 0, le); d.setUint32(8, data.length, le); }), data]));
    }
  }
}
/** 2 進の FBX (version 7500 からは 64 ビットの位置)。be なら数を全部ビッグエンディアンで書く */
export function fbxBinary(nodes: FN[], version = 7400, be = false): Uint8Array {
  const le = !be;
  const big = version >= 7500, hdr = big ? 25 : 13;
  const field = (b: DataView, o: number, v: number) => { if (big) b.setBigUint64(o, BigInt(v), le); else b.setUint32(o, v, le); };
  const enc = (n: FN, start: number): Uint8Array => {
    const name = new TextEncoder().encode(n.name).subarray(0, 255);
    const props = cat((n.props ?? []).map((p) => propBytes(p, le)));
    let o = start + hdr + name.length + props.length;
    const kids: Uint8Array[] = [];
    for (const k of n.kids ?? []) { const b = enc(k, o); kids.push(b); o += b.length; }
    if (n.kids?.length) { kids.push(new Uint8Array(hdr)); o += hdr; }
    const h = new Uint8Array(hdr), dv = new DataView(h.buffer);
    field(dv, 0, o); field(dv, big ? 8 : 4, (n.props ?? []).length); field(dv, big ? 16 : 8, props.length); h[hdr - 1] = name.length;
    return cat([h, name, props, ...kids]);
  };
  const head = new Uint8Array(27);
  head.set(new TextEncoder().encode('Kaydara FBX Binary  \0\x1a\0')); head[22] = be ? 1 : 0; new DataView(head.buffer).setUint32(23, version, le);
  const parts: Uint8Array[] = [head];
  let o = 27;
  for (const n of nodes) { const b = enc(n, o); parts.push(b); o += b.length; }
  parts.push(new Uint8Array(hdr));
  return cat(parts);
}
/** 文字の FBX */
export function fbxAscii(nodes: FN[], head = '; FBX 7.4.0 project file\n'): string {
  const val = (p: FV): string => {
    switch (p.t) {
      case 'S': return `"${p.v}"`;
      case 'tok': return p.v;
      case 'C': return p.v ? 'T' : 'F';
      case 'L': return p.v.toString();
      case 'R': return `"${Buffer.from(p.v).toString('base64')}"`;
      case 'Y': case 'I': case 'F': case 'D': return Object.is(p.v, -0) ? '-0' : String(p.v);
      default: return '';
    }
  };
  const out: string[] = [head];
  const w = (n: FN, ind: string) => {
    const ps = n.props ?? [];
    const a = ps.find((p) => 'enc' in p || p.t === 'f' || p.t === 'd' || p.t === 'i' || p.t === 'l' || p.t === 'b') as Extract<FV, { v: number[] }> | undefined;
    const plain = ps.filter((p) => p !== a).map(val).join(', ');
    if (a) {
      out.push(`${ind}${n.name}: *${a.v.length} {\n${ind}\ta: ${a.v.map((x) => String(x)).join(',')}\n`);
      for (const k of n.kids ?? []) w(k, ind + '\t');
      out.push(`${ind}}\n`);
      return;
    }
    if (n.kids?.length) { out.push(`${ind}${n.name}: ${plain} {\n`); for (const k of n.kids) w(k, ind + '\t'); out.push(`${ind}}\n`); }
    else out.push(`${ind}${n.name}: ${plain}\n`);
  };
  for (const n of nodes) w(n, '');
  return out.join('');
}
