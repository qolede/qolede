// 【追加 0.4402】DWG・DXF に入っている縮小画像 (保存したアプリが描いた絵) と、Qolede が読んだ図形を見比べる (開発用の確かめ)。
//   縮小画像は保存したときの画面なので、範囲はモデル全体・各レイアウトの用紙などから、いちばん重なるものを選ぶ。
//   図形を線分にして縮小画像の大きさに描き (押して調べる所と同じ形。文字は枠、塗りは境界)、縮小画像の線の画素と重ねる。
//   recall = 縮小画像の線 (塗りの内側を除く) のうち Qolede の線の近くにある割合 (低いと Qolede が描いていない図形がある見込み)、
//   precision = Qolede の線のうち縮小画像の線の近くにある割合 (低いと余計な線か、範囲の違い)
import { ownEntry } from './model';
import { Bounds2D, CadDocument, CadEntity, CadInsert, CadPoint, CadXline, PaperLayout, type CadActiveView, type CadBlock } from './model';
import { type ThumbSeg, dilate, rasterize, thumbMask } from '../dcz/paper';
import { DocumentPostProcessor } from './post-process';
import { PIECE_ARC, PIECE_STRIDE, PieceSet, addEntityPieces } from './pick';

/* 範囲 win (縦横とも 2 倍に広げた枠) で線分を切る。rasterize は画素で 10 万を超える線分を捨てるので、構築線や、範囲の外まで長い線が
 *  拡大した画面で消えないように (Liang–Barsky) */
function clipSegs(S: ThumbSeg[], win: Bounds2D): ThumbSeg[] {
  const cx = (win.minX + win.maxX) / 2, cy = (win.minY + win.maxY) / 2, hw = win.width() || 1, hh = win.height() || 1;
  const x0 = cx - hw, x1 = cx + hw, y0 = cy - hh, y1 = cy + hh, out: ThumbSeg[] = [];
  for (const g of S) {
    const [ax, ay, bx, by] = g;
    if (ax >= x0 && ax <= x1 && bx >= x0 && bx <= x1 && ay >= y0 && ay <= y1 && by >= y0 && by <= y1) { out.push(g); continue; }
    const dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) { ok = false; break; } if (t > t0) t0 = t; }
      else { if (t < t0) { ok = false; break; } if (t < t1) t1 = t; }
    }
    if (ok) out.push([ax + dx * t0, ay + dy * t0, ax + dx * t1, ay + dy * t1]);
  }
  return out;
}

/* 図形を線分に。ブロックの挿入は展開し、線・折れ線 (ふくらみ)・円・円弧・楕円・スプライン・塗りの境界・文字の枠・寸法のブロックを
 *  押して調べる所 (cad-pick の addEntityPieces) と同じ形にする。円弧は 10° ずつ。文字の枠の対角線 (押すためだけの形) は入れない */
function qolSegments(doc: CadDocument, ents: CadEntity[], max = 400000, reach = 1e6): ThumbSeg[] {
  const extra: ThumbSeg[] = [];
  const blocks = doc.blocks() as Record<string, CadBlock>, ps = new PieceSet(max);
  const expand = DocumentPostProcessor.expandBudget();
  const blockEnts = (name: string) => ownEntry(blocks, name)?.entities() || null;   // ブロックの中の図形 (無ければ null)
  for (const e of ents) {
    let list: CadEntity[] = [e];
    if (e instanceof CadInsert && ownEntry(blocks, e.blockName())) { try { list = expand(e, blocks[e.blockName()], blocks); } catch { list = []; } }
    for (const x of list) {
      // 構築線・放射線は範囲の対角の 2 倍 reach まで、点は 1 画素 (押して調べる所の形には無い)
      if (x instanceof CadXline) { const L = Math.hypot(x.dir.x, x.dir.y) || 1, ux = x.dir.x / L * reach, uy = x.dir.y / L * reach; extra.push([x.ray ? x.base.x : x.base.x - ux, x.ray ? x.base.y : x.base.y - uy, x.base.x + ux, x.base.y + uy]); continue; }
      if (x instanceof CadPoint) { extra.push([x.pos.x, x.pos.y, x.pos.x, x.pos.y]); continue; }   // 点は 1 画素
      addEntityPieces(ps, x, 1, blockEnts);
    }
    if (ps.truncated) break;
  }
  const out: ThumbSeg[] = extra, d = ps.d;
  for (let i = 0; i < ps.n; i++) {
    const o = i * PIECE_STRIDE;
    if (d[o + 7] === 2) continue;
    if (d[o] !== PIECE_ARC) { out.push([d[o + 1], d[o + 2], d[o + 3], d[o + 4]]); continue; }
    const cx = d[o + 1], cy = d[o + 2], r = d[o + 3], a0 = d[o + 4], sw = d[o + 5], n = Math.max(2, Math.ceil(Math.abs(sw) / (Math.PI / 18)));
    let px = cx + r * Math.cos(a0), py = cy + r * Math.sin(a0);
    for (let k = 1; k <= n; k++) { const a = a0 + sw * k / n, x = cx + r * Math.cos(a), y = cy + r * Math.sin(a); out.push([px, py, x, y]); px = x; py = y; }
  }
  return out;
}

export interface ThumbCompare {   // 縮小画像と描いた図面を比べた結果
  /* 選んだ範囲の名前 ('model'・'model+5%'・'layout:名前' など) */
  view: string;
  f: number; recall: number; precision: number;
  /* 縮小画像の大きさの画素。mask = 縮小画像の線、raster = Qolede の線 */
  mask: Uint8Array; raster: Uint8Array;
  /* 候補ごとの F 値 */
  tried: Record<string, number>;
  /* 保存したときの画面が真上からでない (3D の視点)。平面で描いた Qolede の線とは合わないので、比べた値は目安にならない */
  view3d: boolean;
}

/* 線の画素のうち、上下左右のどれかが地のもの (塗りの内側を除く。縮小画像の塗り・画像は Qolede が線で描かないので) */
function thinMask(m: Uint8Array, W: number, H: number): Uint8Array {
  const o = new Uint8Array(m.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!m[i]) continue;
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1 || !m[i - 1] || !m[i + 1] || !m[i - W] || !m[i + W]) o[i] = 1;
  }
  return o;
}

function finite(b: Bounds2D | null | undefined): b is Bounds2D {   // 範囲が有限の数で、幅と高さがあるか
  return !!b && [b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite) && b.maxX > b.minX && b.maxY > b.minY;
}
function pad(b: Bounds2D, k: number) {   // 範囲を幅・高さの k 倍だけ (両側に半分ずつ) 広げる
  const dx = b.width() * k / 2, dy = b.height() * k / 2;
  return new Bounds2D(b.minX - dx, b.minY - dy, b.maxX + dx, b.maxY + dy);
}

/* ビューポートの中に見えるモデルの線分を用紙の座標に (傾きは無視。ビューポートの四角の外は捨てる) */
function viewportSegs(layout: PaperLayout, model: ThumbSeg[]): ThumbSeg[] {
  const out: ThumbSeg[] = [];
  for (const vp of layout.viewportsArr || []) {
    if (!(vp.modelH > 0 && vp.paperH > 0 && vp.paperW > 0)) continue;
    const k = vp.paperH / vp.modelH, pc = vp.paperCenterPt, mc = vp.modelCenterPt;
    const x0 = pc.x - vp.paperW / 2, x1 = pc.x + vp.paperW / 2, y0 = pc.y - vp.paperH / 2, y1 = pc.y + vp.paperH / 2;
    const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;   // 点が窓の中か
    for (const [ax, ay, bx, by] of model) {
      const X0 = pc.x + (ax - mc.x) * k, Y0 = pc.y + (ay - mc.y) * k, X1 = pc.x + (bx - mc.x) * k, Y1 = pc.y + (by - mc.y) * k;
      if (inside(X0, Y0) || inside(X1, Y1)) out.push([X0, Y0, X1, Y1]);
    }
  }
  return out;
}

// 線分の並び全体の範囲 (数でない線分は除く)。幅か高さが 0 なら null
function boundsOf(S: ThumbSeg[]): Bounds2D | null {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x0, y0, x1, y1] of S) {
    if (![x0, y0, x1, y1].every(Number.isFinite)) continue;
    a = Math.min(a, x0, x1); b = Math.min(b, y0, y1); c = Math.max(c, x0, x1); d = Math.max(d, y0, y1);
  }
  return a < c && b < d ? new Bounds2D(a, b, c, d) : null;
}

/* 縮小画像 thumb と図面 doc を見比べる。範囲の候補ごとに描いて F 値のいちばん高いものを返す */
export function compareWithThumb(thumb: { width: number; height: number; rgba: ArrayLike<number> }, doc: CadDocument, view?: CadActiveView | null): ThumbCompare {
  const W = thumb.width, H = thumb.height, mask = thumbMask(thumb), md = dilate(mask, W, H), thin = thinMask(mask, W, H);
  let mb: Bounds2D | null = null;
  try { mb = doc.effectiveBounds(); } catch { mb = null; }
  const reach = finite(mb) ? 2 * Math.hypot(mb.width(), mb.height()) : 1000;
  const model = qolSegments(doc, doc.entities() as CadEntity[], 400000, reach);
  if (!finite(mb)) mb = boundsOf(model);
  const cands: { name: string; S: ThumbSeg[]; win: Bounds2D }[] = [];
  const v = view || doc._activeView;   // 保存したときの画面 (DWG は読み取りで、DXF は dxfActiveView で)
  const view3d = !!v?.dir && (Math.abs(v.dir[0]) > 1e-6 || Math.abs(v.dir[1]) > 1e-6 || !(v.dir[2] > 0));
  if (v && v.width > 0 && v.height > 0) cands.push({ name: 'view', S: model, win: new Bounds2D(v.cx - v.width / 2, v.cy - v.height / 2, v.cx + v.width / 2, v.cy + v.height / 2) });
  if (finite(mb)) for (const k of [0, 0.05, 0.1]) cands.push({ name: k ? `model+${k * 100}%` : 'model', S: model, win: k ? pad(mb, k) : mb });
  const layouts = (doc.paperLayouts() || []) as PaperLayout[];
  layouts.forEach((L, i) => {
    const S = qolSegments(doc, L.entitiesArr || [], 400000, reach).concat(viewportSegs(L, model));
    const name = 'layout:' + (L.layoutName || String(i + 1));
    for (const [tag, b] of [['', L.frameBds], ['(図形)', boundsOf(S)]] as const) {
      if (finite(b)) for (const k of [0, 0.05]) cands.push({ name: name + tag + (k ? '+5%' : ''), S, win: k ? pad(b, k) : b });
    }
  });
  const tried: Record<string, number> = {};
  let best: ThumbCompare = { view: '', f: 0, recall: 0, precision: 0, mask, raster: new Uint8Array(W * H), tried, view3d };
  let mn = 0;
  for (let i = 0; i < thin.length; i++) mn += thin[i];
  const score = (S: ThumbSeg[], win: Bounds2D) => {   // 線を窓で描いて、保存された縮小画像との重なり具合を測る
    const r = rasterize(clipSegs(S, win), W, H, win), rd = dilate(r, W, H);
    let rn = 0, rIn = 0, mIn = 0;
    for (let i = 0; i < mask.length; i++) {
      if (r[i]) { rn++; if (md[i]) rIn++; }
      if (thin[i] && rd[i]) mIn++;
    }
    const precision = rIn / Math.max(1, rn), recall = mIn / Math.max(1, mn), f = precision + recall > 0 ? 2 * precision * recall / (precision + recall) : 0;
    return { f, recall, precision, r };
  };
  let bestC: (typeof cands)[number] | null = null;
  for (const c of cands) {
    const g = score(c.S, c.win);
    tried[c.name] = Math.round(g.f * 1000) / 1000;
    if (g.f > best.f) { best = { view: c.name, f: g.f, recall: g.recall, precision: g.precision, mask, raster: g.r, tried, view3d }; bestC = c; }
  }
  // 選んだ範囲の近くを探す (縮小画像の画面の縦横比・余白がアプリで少し違う)。大きさ 0.94〜1.06 倍・ずらし ±4 画素
  if (bestC && best.f > 0) {
    const w0 = bestC.win, px = Math.max(w0.width() / W, w0.height() / H);
    for (const k of [0.94, 0.97, 1, 1.03, 1.06]) for (const dx of [-4, -2, 0, 2, 4]) for (const dy of [-4, -2, 0, 2, 4]) {
      if (k === 1 && !dx && !dy) continue;
      const cx = (w0.minX + w0.maxX) / 2 + dx * px, cy = (w0.minY + w0.maxY) / 2 + dy * px, hw = w0.width() * k / 2, hh = w0.height() * k / 2;
      const g = score(bestC.S, new Bounds2D(cx - hw, cy - hh, cx + hw, cy + hh));
      if (g.f > best.f + 1e-9) best = { view: bestC.name + `(×${k} ${dx},${dy})`, f: g.f, recall: g.recall, precision: g.precision, mask, raster: g.r, tried, view3d };
    }
  }
  return best;
}

/* 2 進の DXF の値の形 (群コードから)。s = 文字 (0 で終わる)、d = double、2 = int16、4 = int32、8 = int64、1 = 1 バイト、b = バイトの塊 */
function binKind(c: number): 's' | 'd' | 2 | 4 | 8 | 1 | 'b' {
  if (c <= 9 || (c >= 100 && c <= 109) || (c >= 300 && c <= 309) || (c >= 320 && c <= 369) || (c >= 390 && c <= 399) || (c >= 410 && c <= 419) || (c >= 430 && c <= 439) || (c >= 470 && c <= 481) || c === 999 || (c >= 1000 && c <= 1003) || (c >= 1005 && c <= 1009)) return 's';
  if ((c >= 10 && c <= 59) || (c >= 110 && c <= 149) || (c >= 210 && c <= 239) || (c >= 460 && c <= 469) || (c >= 1010 && c <= 1059)) return 'd';
  if ((c >= 60 && c <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 289) || (c >= 370 && c <= 389) || (c >= 400 && c <= 409) || (c >= 1060 && c <= 1070)) return 2;
  if ((c >= 90 && c <= 99) || (c >= 420 && c <= 459) || c === 1071) return 4;
  if (c >= 160 && c <= 169) return 8;
  if (c >= 290 && c <= 299) return 1;
  return 'b';   // 310〜319・1004
}

/* 【追加 0.4402】DXF の表 VPORT の *ACTIVE (12・22 = 中心、40 = 高さ、41 = 幅 / 高さ)。文字と 2 進 (R13 以降) の DXF。無ければ null */
export function dxfActiveView(u8: Uint8Array): CadActiveView | null {
  const pairs: Array<[number, string | number]> = [];
  const BIN = 'AutoCAD Binary DXF\r\n\x1a\0';
  if (String.fromCharCode(...u8.subarray(0, 22)) === BIN) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), dec = new TextDecoder('latin1');
    let p = 22, inV = false;
    while (p + 2 <= u8.length) {
      const c = dv.getUint16(p, true); p += 2;
      const k = binKind(c);
      let v: string | number = 0;
      if (k === 's') { let e = p; while (e < u8.length && u8[e]) e++; v = dec.decode(u8.subarray(p, e)); p = e + 1; }
      else if (k === 'd') { if (p + 8 > u8.length) break; v = dv.getFloat64(p, true); p += 8; }
      else if (k === 2) { p += 2; } else if (k === 4) { p += 4; } else if (k === 8) { p += 8; } else if (k === 1) { p += 1; }
      else { p += 1 + (u8[p] || 0); }
      if (c === 0 && v === 'VPORT') inV = true;
      if (inV) pairs.push([c, v]);
      if (c === 0 && v === 'ENDTAB' && inV) break;
    }
  } else {
    const t = new TextDecoder('latin1').decode(u8), i = t.search(/\r?\n\s*2\r?\nVPORT\r?\n/);
    if (i < 0) return null;
    const end = t.indexOf('ENDTAB', i), lines = t.slice(i, end < 0 ? undefined : end + 6).split(/\r?\n/);
    for (let k = 1; k + 1 < lines.length; k += 2) {
      const c = Number(lines[k].trim()), v = lines[k + 1].trim();
      pairs.push([c, c >= 10 && c <= 59 ? Number(v) : v]);
    }
  }
  let rec: Record<number, string | number> | null = null;
  const done = (r: Record<number, string | number> | null): CadActiveView | null => {   // *ACTIVE の表示の記録なら、窓の値にする
    if (!r || !/^\*active$/i.test(String(r[2] || ''))) return null;
    const cx = Number(r[12]), cy = Number(r[22]), h = Number(r[40]), a = Number(r[41]);
    const dir: [number, number, number] = [Number(r[16] ?? 0), Number(r[26] ?? 0), Number(r[36] ?? 1)];
    return [cx, cy, h, a].every(Number.isFinite) && h > 0 && a > 0 ? { cx, cy, width: h * a, height: h, dir } : null;
  };
  for (const [c, v] of pairs) {
    if (c === 0) { const got = done(rec); if (got) return got; rec = v === 'VPORT' ? {} : null; continue; }
    if (rec && !(c in rec)) rec[c] = v;
  }
  return done(rec);
}
