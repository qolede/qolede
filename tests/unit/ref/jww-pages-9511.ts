// 0.9511 の用紙の割り付け (JwwReader.createPageLayouts とその下) をそのまま写したもの。0.9521 の範囲の使い回しと比べる試験用
import { addOrigin, dropThin, originSheet } from './jww-pages-12481';   // 【追加 0.12481】
import { Bounds2D, CadEntity, CadLine, PaperLayout } from '../../../src/cad-engine/common/model';
export class JwwReader {
  static createPageLayouts(entities: CadEntity[], paperW: number, paperH: number) {
    // 【変更 0.12481】用紙の割り付けの新しい決まり (jww-pages-12481.ts)。隠したレイヤの図形は分け方を決めるのに使わない
    const lays = JwwReader.splitPages(entities, paperW, paperH);
    if (originSheet(entities, paperW, paperH, () => lays)) {
      const f = new Bounds2D(-paperW / 2, -paperH / 2, paperW / 2, paperH / 2);
      return [new PaperLayout(entities, f, f, [], paperW, paperH, 0)];
    }
    return lays;
  }
  static splitPages(entities: CadEntity[], paperW: number, paperH: number) {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const e of entities) {
      const b = e.bounds();
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    // 中身が 1 枚の用紙に収まれば、中央に置いた 1 枚のレイアウトを返す
    if (maxX - minX <= paperW * 1.1 && maxY - minY <= paperH * 1.1) {
      const cx = (minX + maxX) / 2,
        cy = (minY + maxY) / 2;
      const fb = new Bounds2D(cx - paperW / 2, cy - paperH / 2, cx + paperW / 2, cy + paperH / 2);
      return [new PaperLayout(entities, fb, fb, [], paperW, paperH, 0)];
    }
    const sep = JwwReader.detectPageSeparators(entities, paperW);
    const lays = sep ? JwwReader.createPagesFromSeparators(entities, paperW, paperH, sep)
      : dropThin(JwwReader.createPagesWithFixedGrid(entities, paperW, paperH, minX, maxX, minY, maxY), () => true, entities, paperW, paperH);
    return JwwReader.assignLeftovers(entities, addOrigin(lays, () => true, entities, paperW, paperH));
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.7431】どの用紙にも入らなかった図形を、いちばん近い用紙に足す (図形を消さない)。
   * 0.7430 までは用紙を作ると残りの図形を捨てていた (仕切りの外・升目の 1 割に届かない所の図形が描かれなかった。
   * OSS の見本で 9 万 4 千個のうち 8 万個、Jw_cad 付属の見本でも 2 個)。用紙ごとの並びは元の順 (描く順) のまま
   */
  static assignLeftovers(entities: CadEntity[], lays: PaperLayout[]) {
    if (!lays.length) return lays;
    const used = new Set<CadEntity>();
    for (const l of lays) for (const e of l.entitiesArr) used.add(e);
    if (used.size === entities.length) return lays;
    const extra: CadEntity[][] = lays.map(() => []);
    for (const e of entities) {
      if (used.has(e)) continue;
      const b = e.bounds(),
        cx = (b.minX + b.maxX) / 2,
        cy = (b.minY + b.maxY) / 2;
      let best = 0,
        bestD = Infinity;
      for (let i = 0; i < lays.length; i++) {
        const f = lays[i].frameBds!;
        const dx = Math.max(f.minX - cx, 0, cx - f.maxX),
          dy = Math.max(f.minY - cy, 0, cy - f.maxY),
          dd = dx * dx + dy * dy;
        if (dd < bestD) { bestD = dd; best = i; }   // NaN の座標は最初の用紙へ
      }
      extra[best].push(e);
    }
    const order = new Map<CadEntity, number>();
    entities.forEach((e, i) => order.set(e, i));
    lays.forEach((l, i) => {
      if (!extra[i].length) return;
      const all = l.entitiesArr.concat(extra[i]);
      all.sort((a, b) => order.get(a)! - order.get(b)!);
      l.entitiesArr = all;
    });
    return lays;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 用紙の境目を決める縦の仕切り線を探す。
   * 分ける位置 (外の端と、内側の仕切り線の中点) と、枠線の Y の範囲を返す。
   * 仕切り線が足りなければ null
   */
  static detectPageSeparators(entities: CadEntity[], paperW: number) {
    let maxVSpan = 0;
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dx < 1.0 && dy > maxVSpan) maxVSpan = dy;
      }
    }
    if (maxVSpan < 100) return null;
    const minYSpan = maxVSpan * 0.9;
    let xPos = [],
      fMinY = Infinity,
      fMaxY = -Infinity;
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dx < 1.0 && dy >= minYSpan) {
          xPos.push((e.startPt.x + e.endPt.x) / 2);
          const yMin = Math.min(e.startPt.y, e.endPt.y),
            yMax = Math.max(e.startPt.y, e.endPt.y);
          if (yMin < fMinY) fMinY = yMin;
          if (yMax > fMaxY) fMaxY = yMax;
        }
      }
    }
    if (xPos.length < 3) return null;
    xPos.sort((a, b) => a - b);
    let clusters = [
      [xPos[0]]
    ];
    for (let i = 1; i < xPos.length; i++) {
      const x = xPos[i],
        cur = clusters[clusters.length - 1];
      if (x - cur[cur.length - 1] <= 15.0) cur.push(x);
      else clusters.push([x]);
    }
    const merged = [
      [...clusters[0]]
    ];
    for (let i = 1; i < clusters.length; i++) {
      const cur = clusters[i],
        prev = merged[merged.length - 1];
      if (cur[0] - prev[prev.length - 1] < paperW * 0.25) { for (const x of cur) prev.push(x); }   // 【修正 0.5361】push(...cur) は縦線が 12 万本を超えるまとまりで RangeError (図面ごと開けなかった)
      else merged.push([...cur]);
    }
    if (merged.length < 3) return null;
    const splits = merged.map(c => c.reduce((a, b) => a + b, 0) / c.length);
    return {
      splits,
      fMinY,
      fMaxY
    };
  }
  // -------------------------------------------------------------------------------------------------
  static createPagesFromSeparators(entities: CadEntity[], paperW: number, paperH: number, sep: NonNullable<ReturnType<typeof JwwReader.detectPageSeparators>>) {
    // 【追加 0.7431】用紙が縦にも並ぶ (横の枠線が用紙の高さおきにある) ときは、行ごとに分ける。
    // 0.7430 までは真ん中の 1 行だけを用紙にし、ほかの行の図形を捨てていた
    const rows = JwwReader.detectRowSeparators(entities, paperW, paperH);
    if (rows) return JwwReader.createPagesFromGrid(entities, paperW, paperH, sep.splits, rows);
    const cy = (sep.fMinY + sep.fMaxY) / 2,
      yMin = cy - paperH / 2,
      yMax = cy + paperH / 2;
    const lays = [];
    for (let i = 0; i < sep.splits.length - 1; i++) {
      const sC = (sep.splits[i] + sep.splits[i + 1]) / 2;
      const xMin = sC - paperW / 2,
        xMax = sC + paperW / 2;
      const pEnts = entities.filter(e => {
        const b = e.bounds(),
          ecx = (b.minX + b.maxX) / 2;
        return ecx >= sep.splits[i] && ecx <= sep.splits[i + 1] && b.maxY >= yMin && b.minY <= yMax;
      });
      if (pEnts.length) lays.push(new PaperLayout(pEnts, new Bounds2D(xMin, yMin, xMax, yMax), new Bounds2D(xMin, yMin, xMax, yMax), [], paperW, paperH, 0));
    }
    return lays;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.7431】用紙の行の境目を決める横の枠線を探す (縦の仕切りと同じ決まり)。
   * 長い横線の Y を寄せ、間が用紙の高さの 0.6〜1.4 倍で 2 行以上あれば、分ける Y (下から) を返す。無ければ null
   */
  static detectRowSeparators(entities: CadEntity[], paperW: number, paperH: number) {
    let maxHSpan = 0;
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dy < 1.0 && dx > maxHSpan) maxHSpan = dx;
      }
    }
    if (maxHSpan < paperW * 0.5) return null;
    const minXSpan = maxHSpan * 0.9;
    const yPos: number[] = [];
    for (const e of entities) {
      if (e instanceof CadLine) {
        const dx = Math.abs(e.endPt.x - e.startPt.x),
          dy = Math.abs(e.endPt.y - e.startPt.y);
        if (dy < 1.0 && dx >= minXSpan) yPos.push((e.startPt.y + e.endPt.y) / 2);
      }
    }
    if (yPos.length < 3) return null;
    yPos.sort((a, b) => a - b);
    const merged: number[][] = [[yPos[0]]];
    for (let i = 1; i < yPos.length; i++) {
      const y = yPos[i],
        cur = merged[merged.length - 1];
      if (y - cur[cur.length - 1] < paperH * 0.25) cur.push(y);
      else merged.push([y]);
    }
    if (merged.length < 3) return null;
    const splits = merged.map(c => c.reduce((a, b) => a + b, 0) / c.length);
    for (let j = 0; j < splits.length - 1; j++) {
      const h = splits[j + 1] - splits[j];
      if (!(h >= paperH * 0.6 && h <= paperH * 1.4)) return null;
    }
    return splits;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 【追加 0.7431】縦と横の仕切りで分けた升目ごとに用紙を作る (上の行から、左から)。図形は中心の入る升目へ
   */
  static createPagesFromGrid(entities: CadEntity[], paperW: number, paperH: number, xs: number[], ys: number[]) {
    const nx = xs.length - 1,
      ny = ys.length - 1;
    const cells: CadEntity[][] = Array.from({ length: nx * ny }, () => []);
    const find = (v: number, s: number[]) => {
      if (!(v >= s[0] && v <= s[s.length - 1])) return -1;
      let k = 0;
      while (k < s.length - 2 && v > s[k + 1]) k++;
      return k;
    };
    for (const e of entities) {
      const b = e.bounds(),
        i = find((b.minX + b.maxX) / 2, xs),
        j = find((b.minY + b.maxY) / 2, ys);
      if (i >= 0 && j >= 0) cells[j * nx + i].push(e);
    }
    // 用紙は升目の中の図形の範囲 (升目で切った所) の中央に置く。範囲が用紙の 1 割に届かない升目は用紙にしない
    // (はみ出した線の端だけの升目。その図形は後で近い用紙に足す)
    const lays = [];
    for (let j = ny - 1; j >= 0; j--) {
      for (let i = 0; i < nx; i++) {
        const pEnts = cells[j * nx + i];
        if (!pEnts.length) continue;
        let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
        for (const e of pEnts) {
          const b = e.bounds();
          x1 = Math.min(x1, Math.max(b.minX, xs[i])); x2 = Math.max(x2, Math.min(b.maxX, xs[i + 1]));
          y1 = Math.min(y1, Math.max(b.minY, ys[j])); y2 = Math.max(y2, Math.min(b.maxY, ys[j + 1]));
        }
        if (!((x2 - x1) * (y2 - y1) >= paperW * paperH * 0.10)) continue;
        const cx = (x1 + x2) / 2,
          cy = (y1 + y2) / 2;
        const fb = new Bounds2D(cx - paperW / 2, cy - paperH / 2, cx + paperW / 2, cy + paperH / 2);
        lays.push(new PaperLayout(pEnts, fb, fb, [], paperW, paperH, 0));
      }
    }
    return lays;
  }
  // -------------------------------------------------------------------------------------------------
  /**
   * 予備: 決まった升目に用紙を並べ、中身が十分に入った升目だけ使う
   */
  static createPagesWithFixedGrid(entities: CadEntity[], paperW: number, paperH: number, minX: number, maxX: number, minY: number, maxY: number) {
    const iMin = Math.floor((minX + paperW / 2) / paperW),
      iMax = Math.floor((maxX + paperW / 2 - 0.001) / paperW);
    const jMin = Math.floor((minY + paperH / 2) / paperH),
      jMax = Math.floor((maxY + paperH / 2 - 0.001) / paperH);
    const lays = [];
    // 【追加 0.475】升目が多すぎるとき (遠く離れた図形が 1 つあるなど) は割り付けない (呼び出し側がモデル空間に残す)。
    // 0.474 までは升目の数 (離れた距離の 2 乗) × 図形の数だけ調べ、(1e6, 1e6) の線 1 本で 1 分を超えた
    if (!((iMax - iMin + 1) * (jMax - jMin + 1) <= 400)) return [];
    // 【追加 0.6961】升目の番号が 2^53 を超える遠い図形 (座標が 1e18 mm を超える壊れた値) では i++ で番号が変わらず止まっていた。番号は安全な整数 (2^53 未満) だけ
    if (![iMin, iMax, jMin, jMax].every(Number.isSafeInteger)) return [];
    for (let j = jMax; j >= jMin; j--) {
      for (let i = iMin; i <= iMax; i++) {
        const pMinX = i * paperW - paperW / 2,
          pMinY = j * paperH - paperH / 2,
          pMaxX = pMinX + paperW,
          pMaxY = pMinY + paperH;
        const pEnts = entities.filter(e => {
          const b = e.bounds();
          return b.maxX >= pMinX && b.minX <= pMaxX && b.maxY >= pMinY && b.minY <= pMaxY;
        });
        if (pEnts.length) {
          let emx = Infinity,
            eMx = -Infinity,
            emy = Infinity,
            eMy = -Infinity;
          for (const e of pEnts) {
            const b = e.bounds(),
              cx1 = Math.max(b.minX, pMinX),
              cy1 = Math.max(b.minY, pMinY),
              cx2 = Math.min(b.maxX, pMaxX),
              cy2 = Math.min(b.maxY, pMaxY);
            if (cx1 <= cx2 && cy1 <= cy2) {
              if (cx1 < emx) emx = cx1;
              if (cx2 > eMx) eMx = cx2;
              if (cy1 < emy) emy = cy1;
              if (cy2 > eMy) eMy = cy2;
            }
          }
          if (((eMx - emx) * (eMy - emy)) / (paperW * paperH) >= 0.10) {
            lays.push(new PaperLayout(pEnts, new Bounds2D(pMinX, pMinY, pMaxX, pMaxY), new Bounds2D(pMinX, pMinY, pMaxX, pMaxY), [], paperW, paperH, 0));
          }
        }
      }
    }
    return lays;
  }
}
