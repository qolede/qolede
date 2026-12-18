// 【追加 0.9791】凍結: 2 進の STL の読みを rust/kernels (mesh.rs) に移す前の src/mesh/stl.ts (0.8521 のまま)。
// 試験 wasm-kernels-9791 が今の readStl と結果を比べる。直さない (import の位置だけ変えた)。
// =================================================================================================
// 【追加 0.1168】ezpzfile-cad 0.1.0 (MIT、Copyright (c) 2026 EZPZ File、https://github.com/ezpzfile/ezpzfile-cad) の src/cad/mesh/stl.ts を写した。
// Qolede で変えた所: 知らせ・誤りの文を日本語に、import の .ts を外した。コメントを日本語に (0.6171)。【変更 0.1168】の印の所 (OBJ の材質のファイル・glTF の別のファイル)。
// STL の読み取り (ASCII とバイナリ)。ほかのコードを見ずに、公開されている形式の説明
// (3D Systems の「StereoLithography Interface Specification」1989/1995、広く出回っている) と見本の調べから書いた。
// STL には単位も上の向きも無い: Z が上とみなし (3D 印刷の慣習)、単位は推し量る (guessUnits を見る)。

import { GeomBuilder, MeshError, decodeText, guessUnits, latin1, DEFAULT_GREY, type MeshResult, type Progress } from './mesh-common-ts';

function isBinaryShape(b: Uint8Array): boolean {
  if (b.length < 84) return false;
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(80, true);
  return n > 0 && 84 + n * 50 === b.length;
}
function looksAscii(b: Uint8Array): boolean {
  const head = latin1(b, 0, Math.min(b.length, 2048));
  if (!/^\s*solid/i.test(head)) return false;
  // 「solid」の頭の落とし穴: バイナリでも「solid」で始まる書き出しがある。
  // ASCII なら facet (または空の solid の endsolid) の語があり、初めの 2 KB に制御文字が無い。
  for (let i = 0; i < Math.min(b.length, 2048); i++) { const c = b[i]; if (c < 9 || (c > 13 && c < 32)) return false; }
  return /facet|endsolid/i.test(head);
}

export function sniffStl(bytes: Uint8Array): boolean {
  if (looksAscii(bytes)) return true;
  if (isBinaryShape(bytes)) return true;
  return false;
}

// STL を読む (文字か 2 進かを見分ける)
export async function readStl(bytes: Uint8Array, onProgress?: Progress): Promise<MeshResult> {
  const t0 = Date.now();
  const gb = new GeomBuilder();
  let info: Record<string, string | number> = { format: 'STL' };
  if (bytes.length === 0) throw new MeshError('not-format', '空のファイルです');
  const ascii = looksAscii(bytes);
  const binary = !ascii && isBinaryShape(bytes);
  let unitHint: 'mm' | 'm' | 'cm' | 'in' | null = null;
  if (ascii || (!binary && /^\s*solid/i.test(latin1(bytes, 0, Math.min(bytes.length, 256))) && !/[\x00-\x08]/.test(latin1(bytes, 0, Math.min(bytes.length, 256))))) {
    info.variant = 'ascii';
    readAscii(bytes, gb, onProgress, info);
  } else {
    if (bytes.length < 84) throw new MeshError('not-format', 'バイナリの STL としては小さすぎます');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let n = dv.getUint32(80, true);
    const fit = Math.floor((bytes.length - 84) / 50);
    if (!binary) {
      if (n === 0 || n > fit) {
        if (fit === 0 || n === 0) throw new MeshError('not-format', 'STL のファイルではありません (文字の solid が無く、バイナリの三角形の数もファイルの大きさと合いません)');
        gb.warn(`バイナリの STL の見出しは三角形 ${n} 個ですが、ファイルには ${fit} 個分しか無いので ${fit} 個を読みました`);
        n = fit;
      } else gb.warn(`バイナリの STL の三角形の後ろに余りの ${bytes.length - 84 - n * 50} バイトがあります (見ていません)`);
    }
    info.variant = 'binary';
    const header = latin1(bytes, 0, 80).replace(/\0.*$/s, '').trim();
    if (header) info.header = header.replace(/[^\x20-\x7e]/g, '');
    if (/^solid/i.test(header)) info.headerTrap = 'binary file whose header starts with "solid"';
    const um = /UNITS\s*=\s*(mm|cm|m|in|inch)\b/i.exec(header);
    if (um) unitHint = um[1].toLowerCase().startsWith('in') ? 'in' : (um[1].toLowerCase() as 'mm' | 'cm' | 'm');
    readBinary(bytes, dv, n, header, gb, onProgress);
  }
  const ext = gb.extents();
  const u = guessUnits(ext, unitHint, 20);
  info.units = u.unit;
  info.unitAssumption = u.why;
  info.upAxis = 'Z (assumed; STL has no axis information)';
  if (!unitHint && u.why) gb.warn(`STL は単位を持たないので、${u.why}`);   // 【変更 0.5541】形が無ければ出さない
  const geometry = gb.finish({ postScale: u.scale });
  geometry.stats.ms = Date.now() - t0;
  info.triangles = geometry.stats.triangles;
  // 【削除 0.5541】三角形が無いときの英語の知らせ 'No triangles found'。表示の側が「面にできる形がありませんでした」と出していて、英語の文が並んで出た
  return { kind: '3d', geometry, info };
}

// 2 進の STL を読む (色は SolidView と Materialise の 2 つの書き方)
function readBinary(bytes: Uint8Array, dv: DataView, n: number, header: string, gb: GeomBuilder, onProgress?: Progress) {
  // 色: SolidView の形 (bit 15 が立てば色あり、5:5:5 の BGR) または Materialise の形 (頭に COLOR=、bit 15 が 0 なら色あり、RGB)
  // 【追加 0.1424】Materialise の見出しの「COLOR=」に続く 4 バイト (赤・緑・青・不透明度) は、自分の色を持たない面の色 (three.js の STLLoader (MIT) と同じ)。
  // 0.1423 までは使わず灰色にした。見出しの文字は \0 で切ってあり、COLOR= が \0 の後ろにあると見落とすので、80 バイトの並びから探す
  let defColor: [number, number, number] | null = null;
  for (let i = 0; i + 10 <= 80; i++) {
    if (bytes[i] === 0x43 && bytes[i + 1] === 0x4f && bytes[i + 2] === 0x4c && bytes[i + 3] === 0x4f && bytes[i + 4] === 0x52 && bytes[i + 5] === 0x3d) { defColor = [bytes[i + 6] / 255, bytes[i + 7] / 255, bytes[i + 8] / 255]; break; }
  }
  const materialise = !!defColor || /COLOR=/.test(header);
  const colors = new Map<number, number>();
  let anyColor = false;
  for (let t = 0; t < n; t++) {
    const a = dv.getUint16(84 + t * 50 + 48, true);
    if (materialise ? (a & 0x8000) === 0 : (a & 0x8000) !== 0) { anyColor = true; colors.set(a & 0x7fff, (colors.get(a & 0x7fff) ?? 0) + 1); if (colors.size > 64) break; }
  }
  // 【変更 0.1424】Materialise (見出しに COLOR=) なら、全部の面が同じ 1 色でもその色で描き、自分の色の無い面は見出しの色にする。
  // 0.1423 までは 2 色以上のときだけ色を使い、1 色に塗った STL を灰色で描いた。印の無い SolidView の形は、ゴミの値と見分けるため 2 色以上のときだけ
  const useColors = (anyColor && colors.size <= 64 && (colors.size > 1 || materialise)) || (materialise && !!defColor && !anyColor);
  const el = gb.element({ name: header && /^[\x20-\x7e]+$/.test(header) ? header.slice(0, 80) : 'STL solid', className: 'StlSolid', categoryName: 'STL' });
  if (!useColors) {
    const pos = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) {
      const o = 84 + t * 50 + 12;
      for (let k = 0; k < 9; k++) pos[t * 9 + k] = dv.getFloat32(o + k * 4, true);
      if (onProgress && (t & 0x3ffff) === 0) onProgress('triangles', t / n);
    }
    const bi = gb.bucket('default', { name: 'STL', color: DEFAULT_GREY, schema: 'STL' });
    gb.addMesh(el, bi, pos, null, null, null);
    return;
  }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < n; t++) {
    const a = dv.getUint16(84 + t * 50 + 48, true);
    const valid = materialise ? (a & 0x8000) === 0 : (a & 0x8000) !== 0;
    const key = valid ? a & 0x7fff : -1;
    let g = groups.get(key); if (!g) groups.set(key, (g = [])); g.push(t);
  }
  for (const [key, tris] of groups) {
    let color = materialise && defColor ? defColor : DEFAULT_GREY;
    if (key >= 0) {
      const c0 = (key & 31) / 31, c1 = ((key >> 5) & 31) / 31, c2 = ((key >> 10) & 31) / 31;
      color = materialise ? [c0, c1, c2] : [c2, c1, c0];
    }
    const bi = gb.bucket('c' + key, { name: key >= 0 ? `STL colour ${key}` : 'STL', color, schema: 'STL face colour' });
    const pos = new Float32Array(tris.length * 9);
    tris.forEach((t, j) => { const o = 84 + t * 50 + 12; for (let k = 0; k < 9; k++) pos[j * 9 + k] = dv.getFloat32(o + k * 4, true); });
    gb.addMesh(el, bi, pos, null, null, null);
  }
}

// 文字の STL を読む (solid・facet・vertex の行)
function readAscii(bytes: Uint8Array, gb: GeomBuilder, onProgress: Progress | undefined, info: Record<string, string | number>) {
  const text = decodeText(bytes);
  const bi = gb.bucket('default', { name: 'STL', color: DEFAULT_GREY, schema: 'STL' });
  const re = /\b(solid|vertex|endsolid|endloop|facet|outer)\b([^\n\r]*)/g;
  let el = -1;
  let pos: number[] = [];
  let loop: number[] = [];
  let solids = 0;
  let bad = 0;
  const flush = () => { if (el > 0 && pos.length) gb.addMesh(el, bi, pos, null, null, null); pos = []; };
  let lastTick = 0;
  for (const m of text.matchAll(re)) {
    const kw = m[1];
    if (kw === 'vertex') {
      const p = m[2].trim().split(/\s+/).map(Number);
      if (p.length < 3 || !p.slice(0, 3).every(isFinite)) { bad++; continue; }
      loop.push(p[0], p[1], p[2]);
    } else if (kw === 'endloop') {
      // 1 つの loop は 3 頂点のはず。それより多ければ扇形に三角形に分ける
      const nv = loop.length / 3;
      if (nv >= 3) for (let i = 1; i + 1 < nv; i++) pos.push(loop[0], loop[1], loop[2], loop[i * 3], loop[i * 3 + 1], loop[i * 3 + 2], loop[i * 3 + 3], loop[i * 3 + 4], loop[i * 3 + 5]);
      else if (nv > 0) bad++;
      loop = [];
    } else if (kw === 'solid') {
      flush();
      solids++;
      el = gb.element({ name: m[2].trim() || `solid ${solids}`, className: 'StlSolid', categoryName: 'STL' });
    } else if (kw === 'endsolid') {
      flush();
    }
    if (onProgress && m.index - lastTick > 1 << 20) { lastTick = m.index; onProgress('facets', m.index / text.length); }
  }
  if (el < 0) el = gb.element({ name: 'STL solid', className: 'StlSolid', categoryName: 'STL' });
  flush();
  info.solids = solids;
  if (bad) gb.warn(`壊れた頂点・面の行 ${bad} 行を読み飛ばしました`);
}
