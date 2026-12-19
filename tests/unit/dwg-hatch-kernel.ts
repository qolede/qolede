// 【追加 0.10664】HATCH の読みは rust/kernels の dwg_ent.rs (dwg-hatch.ts の readDwgHatch は消した)。前の試験は、書いたビット列 (本体と
// R2007 からの文字の流れ) を 1 つのバイト列につないで部品に置き、図形の読み手 _entHatch を通して確かめる
import { Dwg2000Parser } from '../../src/cad-engine/dwg-2000';
import { Dwg2004Parser } from '../../src/cad-engine/dwg-2004';
import { Dwg2007Parser } from '../../src/cad-engine/dwg-2007';
import { Dwg2010Parser } from '../../src/cad-engine/dwg-2010';
import { DwgBitReader } from '../../src/cad-engine/dwg-bits';
import type { CadHatch } from '../../src/cad-engine/model';

export function readHatchViaKernel(r: DwgBitReader, sr: DwgBitReader | null, ver: number): CadHatch {
  const a = r.data, b = sr ? sr.data : new Uint8Array(0), at = a.length + 8;
  const u = new Uint8Array(at + b.length + 8);
  u.set(a); u.set(b, at);
  const P: any = ver <= 15 ? Dwg2000Parser : ver === 18 ? Dwg2004Parser : ver === 21 ? Dwg2007Parser : Dwg2010Parser;
  const p = Object.create(P.prototype);
  Object.assign(p, { ver, objectsData: u, data: u, objectMap: new Map(), textDecoder: null, _prev: 0n, _next: 0n });
  if (typeof p._kern === 'function') p._kern();
  const r2 = new DwgBitReader(u, 0, r.endBit);
  r2.positionSet(r.position());
  let s2: DwgBitReader | null = null;
  if (sr) { s2 = new DwgBitReader(u, 0, at * 8 + sr.endBit); s2.positionSet(at * 8 + sr.position()); }
  return p._entHatch({ r: r2, type: 78, sr: s2, info: {} });
}
