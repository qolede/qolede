// 【凍結 0.9834】0.9833 の src/office-core/doc-art.ts (試験 wasm-kernels-9834 で rust/kernels/src/doc_art.rs と突き合わせる)
import { shapesOf } from '../../../src/office-core/word/rtf-shape';
import type { DocShape, RtfShapeCtx } from '../../../src/office-core/word/rtf-shape';
import type { DocImg } from '../../../src/office-core/word/model';
// -------------------------------------------------------------------------------------------------
// 【追加 0.3533】.doc の浮動する図・図形 (I5)
//
// 本文の「図形の錨」(0x08) の位置ごとに、PlcSpaMom (FIB の 40 番目の組) の FSPA が図形の番号 (spid) と枠 (twip) と測り方を持つ。
// 図形そのものは表の流れの DggInfo (OfficeArtContent: OfficeArtDggContainer の後ろに、[本文 0・ヘッダー 1 の印 1 バイト +
// OfficeArtDgContainer] が続く) にあり、図は BStore の BSE (中に埋め込みか、WordDocument の foDelay の位置) が持つ
// ([MS-DOC] 2.9.84 FSPA・2.9.172 OfficeArtContent、[MS-ODRAW])。図形の性質 (OPT) は RTF の図形と同じ名前に直し、
// RTF と同じ shapesOf・drawShape で描く。0.3532 までは読まず、図形も浮動する図も消えていた (テキストボックスの文字だけ末尾に出た)。
// テキストボックスの中の文字は、今までどおり末尾の「テキストボックス・図形に入っている文字」に出す。ヘッダーの図形はまだ
// -------------------------------------------------------------------------------------------------

/** 図形の中の図 (DocImg) → BLIP の記録のバイト列。描く前に docArtImages が画像にする */
export const docArtBlips = new WeakMap<DocImg, Uint8Array>();

interface Rec { inst: number; type: number; body: number; end: number; }
// OfficeArt の記録 (見出し 8 バイト: 版と番号・種類・長さ) を s から e まで順に取り出す
function* recs(dv: DataView, s: number, e: number): Generator<Rec> {
  while (s + 8 <= e) {   // 1 回に 8 バイト以上進むので必ず終わる
    const vi = dv.getUint16(s, true), type = dv.getUint16(s + 2, true), len = dv.getUint32(s + 4, true);
    const body = s + 8;
    yield { inst: vi >> 4, type, body, end: Math.min(e, body + len) };
    s = body + len;
  }
}

// OPT の性質の番号 → RTF の図形の性質の名前 (数の性質)
const OPT_NAMES: Record<number, string> = {
  0x004: 'rotation', 0x081: 'dxTextLeft', 0x082: 'dyTextTop', 0x083: 'dxTextRight', 0x084: 'dyTextBottom',
  0x140: 'geoLeft', 0x141: 'geoTop', 0x142: 'geoRight', 0x143: 'geoBottom', 0x147: 'adjustValue',
  0x181: 'fillColor', 0x182: 'fillOpacity', 0x1C0: 'lineColor', 0x1CB: 'lineWidth', 0x1CE: 'lineDashing',
  0x1D0: 'lineStartArrowhead', 0x1D1: 'lineEndArrowhead', 0x390: 'posrelh', 0x392: 'posrelv'
};
// 真偽の性質の組 (番号 → [名前, 値のビット, 使う印のビット])
const OPT_BOOLS: Record<number, [string, number, number][]> = {
  0x1BF: [['fFilled', 0x10, 0x100000]],
  0x1FF: [['fLine', 0x08, 0x80000]],
  0x3BF: [['fHidden', 0x02, 0x20000], ['fBehindDocument', 0x20, 0x200000], ['fLayoutInCell', 0x8000, 0x80000000]]
};

/** FSPA を読み、本文の位置 → その位置に置く図形 */
export function readDocShapes(tbl: Uint8Array, wd: Uint8Array, spa: { fc: number; lcb: number }, dgg: { fc: number; lcb: number }): Map<number, DocShape[]> {
  const out = new Map<number, DocShape[]>();
  if (spa.lcb < 4 + 30 || dgg.lcb < 8 || spa.fc + spa.lcb > tbl.length || dgg.fc + dgg.lcb > tbl.length) return out;
  const dv = new DataView(tbl.buffer, tbl.byteOffset, tbl.byteLength);
  // 図の置き場 (BStore の BSE) と、本文の図形の入れ物 (印 0 の OfficeArtDgContainer)
  const bse: Rec[] = [];
  let dg: Rec | null = null;
  const dEnd = dgg.fc + dgg.lcb;
  let p = dgg.fc;
  for (const r of recs(dv, p, dEnd)) {
    if (r.type === 0xF000) for (const c of recs(dv, r.body, r.end)) { if (c.type === 0xF001) for (const b of recs(dv, c.body, c.end)) bse.push(b); }
    p = r.end;
    break;
  }
  while (p + 9 <= dEnd && !dg) {
    const lbl = tbl[p];
    const r = recs(dv, p + 1, dEnd).next().value as Rec | undefined;
    if (!r || r.type !== 0xF002) break;
    if (lbl === 0) dg = r;
    p = r.end;
  }
  if (!dg) return out;
  // 図形の番号 → 図形の入れ物 (一番上の図形とグループ)
  const top = new Map<number, Rec>();
  const spidOf = (sp: Rec): number => {
    for (const c of recs(dv, sp.body, sp.end)) if (c.type === 0xF00A && c.body + 4 <= c.end) return dv.getUint32(c.body, true);
    return -1;
  };
  for (const r of recs(dv, dg.body, dg.end)) {
    if (r.type !== 0xF003) continue;
    let first = true;
    for (const c of recs(dv, r.body, r.end)) {
      if (first) { first = false; continue; }   // 一番外のグループ (patriarch) 自身
      if (c.type === 0xF004) top.set(spidOf(c), c);
      else if (c.type === 0xF003) { const f = recs(dv, c.body, c.end).next().value as Rec | undefined; if (f) top.set(spidOf(f), c); }
    }
  }
  const blips = new Map<number, Uint8Array | null>();   // 同じ図は同じバイト列 (描くときに 1 回だけ画像にする)
  const blipOf = (pib: number): Uint8Array | null => {
    if (!blips.has(pib)) blips.set(pib, blipAt(pib));
    return blips.get(pib)!;
  };
  const blipAt = (pib: number): Uint8Array | null => {
    const b = bse[pib - 1];
    if (!b || b.type !== 0xF007 || b.body + 36 > b.end) return null;
    const cbName = tbl[b.body + 33];
    if (b.end > b.body + 36 + cbName + 8) return tbl.subarray(b.body + 36 + cbName, b.end);
    const size = dv.getUint32(b.body + 20, true), fo = dv.getUint32(b.body + 28, true);
    if (fo === 0xFFFFFFFF || fo + 8 > wd.length) return null;
    return wd.subarray(fo, Math.min(wd.length, fo + size));
  };
  // 図形の入れ物 1 つ → RTF の図形と同じ形
  const ctxOf = (sp: Rec, depth: number): RtfShapeCtx | null => {
    const props: Record<string, string> = {};
    let pib = 0;
    const read = (r: Rec) => {
      for (const c of recs(dv, r.body, r.end)) {
        if (c.type === 0xF00A) props.shapeType = String(c.inst);
        else if (c.type === 0xF009 && c.body + 16 <= c.end) ['groupLeft', 'groupTop', 'groupRight', 'groupBottom'].forEach((k, i) => { props[k] = String(dv.getInt32(c.body + i * 4, true)); });
        else if (c.type === 0xF00F && c.body + 16 <= c.end) ['relLeft', 'relTop', 'relRight', 'relBottom'].forEach((k, i) => { props[k] = String(dv.getInt32(c.body + i * 4, true)); });
        else if (c.type === 0xF00B || c.type === 0xF122) {
          for (let i = 0, q = c.body; i < c.inst && q + 6 <= c.end; i++, q += 6) {
            const id = dv.getUint16(q, true) & 0x3FFF, v = dv.getUint32(q + 2, true);
            if (id === 0x104) { pib = v; continue; }
            const name = OPT_NAMES[id];
            if (name) props[name] = String(id === 0x004 || id === 0x390 || id === 0x392 || (id >= 0x140 && id <= 0x147) ? v | 0 : v);
            for (const [k, bit, use] of OPT_BOOLS[id] || []) if (v & use) props[k] = v & bit ? '1' : '0';
          }
        }
      }
    };
    if (sp.type === 0xF003) {
      if (depth > 8) return null;
      const kids: RtfShapeCtx[] = [];
      let first = true;
      for (const c of recs(dv, sp.body, sp.end)) {
        if (first) { first = false; read(c); continue; }
        const k = ctxOf(c, depth + 1);
        if (k) kids.push(k);
      }
      return { grp: true, ctl: {}, props, children: kids, text: '', textSz: 0, img: null };
    }
    if (sp.type !== 0xF004) return null;
    read(sp);
    let img: DocImg | null = null;
    const blip = pib > 0 ? blipOf(pib) : null;
    if (blip) { img = { url: null, kind: 'image', w: 0, h: 0 }; docArtBlips.set(img, blip); }
    return { grp: false, ctl: {}, props, children: [], text: '', textSz: 0, img };
  };
  const n = Math.floor((spa.lcb - 4) / 30);
  const ctxs = new Map<number, RtfShapeCtx | null>();
  const relH = ['margin', 'page', 'column'] as const, relV = ['margin', 'page', 'para'] as const;
  for (let i = 0; i < n; i++) {   // n は表の流れの大きさで抑えられている
    const cp = dv.getUint32(spa.fc + i * 4, true);
    const o = spa.fc + (n + 1) * 4 + i * 26;
    const spid = dv.getUint32(o, true);
    const sp = top.get(spid);
    if (!sp) continue;
    // 同じ図形を指す FSPA が並んでも、図形は 1 回だけ読む (枠と測り方は FSPA ごと)
    if (!ctxs.has(spid)) ctxs.set(spid, ctxOf(sp, 0));
    const ctx = ctxs.get(spid);
    if (!ctx) continue;
    const fl = dv.getUint16(o + 20, true);
    ctx.ctl = {
      left: dv.getInt32(o + 4, true), top: dv.getInt32(o + 8, true), right: dv.getInt32(o + 12, true), bottom: dv.getInt32(o + 16, true),
      bx: ctx.props.posrelh !== undefined ? 'ignore' : relH[(fl >> 1) & 3] || 'column',
      by: ctx.props.posrelv !== undefined ? 'ignore' : relV[(fl >> 3) & 3] || 'para',
      below: fl & 0x4000 ? 1 : 0
    };
    const shapes = shapesOf(ctx);
    if (shapes.length) out.set(cp, [...(out.get(cp) || []), ...shapes]);
  }
  return out;
}
