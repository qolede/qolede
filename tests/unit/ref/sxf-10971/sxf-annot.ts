// 【追加 0.10971】0.10815 の src/cad-engine/sxf-annot.ts を凍結した写し (SXF のフィーチャの形の図面の組み立てを rust/kernels/src/sxf_feat.rs に移す前)。
// tests/unit/wasm-kernels-10971.test.ts が、部品で組み立てた図面と同じになることを確かめる。中身は変えない (import の置き場だけ直した)
// 【追加 0.974】SXF の表記要素 (寸法・引出線・バルーン・点マーカ・矢印・既定義シンボル・クロソイド) を、描ける図形に組み立てる。
// 仕様: SXF Ver.3.1 フィーチャ仕様編 (各フィーチャの並び)・共通既定義要素編 (図 6 マーカコード・図 19 矢印の種類)・実装規約 1-4・1-6・1-10。
//  ・矢印と点マーカは用紙の上の大きさで決まっていて、部分図の縮尺・作図部品の倍率を受けない。回転は受ける (実装規約 1-4・1-6)。
//    そのため図形の属性に置き場所 (fixAt) を持たせ、部分図を展開するとき (post-process) は回転と移動だけを掛ける
//  ・矢印は寸法線などの線種によらず実線 (実装規約 1-6 (2))
//  ・矢印の大きさは図 19 の大きさ (矢じりは長さ 7.5・幅 2.5、四角と丸は 2.5) に、フィーチャの矢印寸法値 (倍率) を掛けたもの
import { CadArc, CadCircle, CadHatch, CadLine, CadPoint, CadPolyline, CadSolid, CadText, CadWipeout, EntityProperties, Point2D } from '../../../../src/cad-engine/common/model';
import type { CadEntity } from '../../../../src/cad-engine/common/model';

/** 用紙に固定する記号の属性 (実線・置き場所つき) */
export function sxfFixedProps(p: EntityProperties, x: number, y: number): EntityProperties {
  const np = EntityProperties.of(p.handle || '', p.layerName, p.color, 'CONTINUOUS', p.lineWeightMm);
  np.sxfColorCode = p.sxfColorCode;
  np.fixAt = new Point2D(x, y);
  return np;
}
/** 実線にした属性 (置き場所なし) */
function solidProps(p: EntityProperties): EntityProperties {
  const np = EntityProperties.of(p.handle || '', p.layerName, p.color, 'CONTINUOUS', p.lineWeightMm);
  np.sxfColorCode = p.sxfColorCode;
  return np;
}
const pl = (pts: Point2D[], closed: boolean, p: EntityProperties) => new CadPolyline(pts.map(q => new CadPolyline.Vertex(q)), closed, p);
const disc = (cx: number, cy: number, r: number, p: EntityProperties) => {
  const pts: Point2D[] = [];
  for (let i = 0; i < 24; i++) { const a = 2 * Math.PI * i / 24; pts.push(new Point2D(cx + r * Math.cos(a), cy + r * Math.sin(a))); }
  return Object.assign(new CadHatch([pts], CadHatch.HatchType.SOLID, '', 0, 1, p), { opaque: true });   // 【追加 0.14281】塗りは濃く塗る
};

export const SxfAnnot = {
  ARROW_LEN: 7.5,
  ARROW_W: 2.5,
  /**
   * 矢印 (図 19 の 1〜11)。(x, y) が矢印の位置 (矢じりの先)、(ux, uy) が先の向き。r は矢印寸法値 (倍率)。知らない種類・0 は描かない
   *  1 blanked arrow・11 unfilled arrow = 中の白い三角 / 6 filled arrow = 塗った三角 / 9 open arrow = 開いた矢じり
   *  2 blanked box・5 filled box = 一辺 2.5 の四角 / 3 blanked dot・4 dimension origin・7 filled dot = 直径 2.5 の丸
   *  8 integral symbol = 45° の S 字 / 10 slash = 45° の斜線 (長さ 2.5)
   */
  arrow(code: number, x: number, y: number, ux: number, uy: number, r: number, props: EntityProperties): CadEntity[] {
    const k = r > 0 && Number.isFinite(r) ? r : 1;
    const len = Math.hypot(ux, uy);
    if (!(len > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return [];
    ux /= len; uy /= len;
    const nx = -uy, ny = ux;
    // 矢じりの座標 (先の向きに a、横に b) → 図面の点
    const P = (a: number, b: number) => new Point2D(x + (a * ux + b * nx) * k, y + (a * uy + b * ny) * k);
    const fp = sxfFixedProps(props, x, y);
    const L = SxfAnnot.ARROW_LEN, H = SxfAnnot.ARROW_W / 2;
    switch (code) {
      // 【変更 0.2544】blanked (白抜き) の 1・2・3 (0.13941 から 4 は除く) は中を背景の色で塗り、下の寸法線などを隠して枠を引く (WIPEOUT と同じ。bdf と同じ見た目)。
      //   0.2543 までは枠だけで、矢じり・四角・丸の中を寸法線が通って見えた。11 unfilled arrow は枠だけ (下を隠さない)
      case 1: return [new CadWipeout([P(0, 0), P(-L, H), P(-L, -H)], true, fp)];
      case 11: return [pl([P(0, 0), P(-L, H), P(-L, -H)], true, fp)];
      case 6: return [new CadSolid(P(0, 0), P(-L, H), P(-L, -H), P(-L, -H), fp)];
      case 9: return [pl([P(-L, H), P(0, 0), P(-L, -H)], false, fp)];
      case 2: return [new CadWipeout([P(-H, -H), P(H, -H), P(H, H), P(-H, H)], true, fp)];
      case 5: return [new CadSolid(P(-H, -H), P(H, -H), P(-H, H), P(H, H), fp)];
      case 3: case 4: {
        const pts: Point2D[] = [];
        for (let i = 0; i < 32; i++) { const a = 2 * Math.PI * i / 32; pts.push(new Point2D(x + H * k * Math.cos(a), y + H * k * Math.sin(a))); }
        return [code === 4 ? pl(pts, true, fp) : new CadWipeout(pts, true, fp)];   // 【変更 0.13941】4 dimension origin は下を隠さない
      }
      case 7: return [disc(x, y, H * k, fp)];
      case 10: { const c = H * Math.SQRT1_2; return [new CadLine(P(-c, -c), P(c, c), fp)]; }
      case 8: {
        // 【変更 0.13941】SFC 編 図 19: 半径 2.5 の 4 分の 1 の円弧 2 つの S 字
        const pts: Point2D[] = [];
        const R = 2.5;
        for (let i = 0; i <= 16; i++) {
          const [cx, t] = i <= 8 ? [-R, -Math.PI / 2 + Math.PI / 2 * i / 8] : [R, Math.PI - Math.PI / 2 * (i - 8) / 8];
          pts.push(P(cx + R * Math.cos(t), R * Math.sin(t)));
        }
        return [pl(pts, false, fp)];
      }
      default: return [];
    }
  },
  /** 線分の端 (ex, ey) に付ける矢印の先の向き。外向き (1) は線分の外へ、内向き (2) は線分の内へ */
  dirAtEnd(ex: number, ey: number, ox: number, oy: number, inout: number): [number, number] {
    const s = inout === 2 ? -1 : 1;
    return [(ex - ox) * s, (ey - oy) * s];
  },
  /** 点 (x, y) に近いほうの端を (a, b) から選び、[その端, 反対の端] を返す */
  nearEnd(x: number, y: number, a: Point2D, b: Point2D): [Point2D, Point2D] {
    return Math.hypot(x - a.x, y - a.y) <= Math.hypot(x - b.x, y - b.y) ? [a, b] : [b, a];
  },
  /**
   * 点マーカ (図 6 の 1〜7)。大きさ 2.5 × 倍率 (用紙の上の mm。部分図の縮尺を受けない)、回転角は度。
   * 3 dot は画面の拡大率によらず一定の大きさ (実装規約 1-4 (1)) なので、点として描く
   */
  marker(code: number, x: number, y: number, rotDeg: number, scale: number, props: EntityProperties): CadEntity[] {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
    if (code === 3 || !(code >= 1 && code <= 7)) return [new CadPoint(new Point2D(x, y), props)];
    const k = scale > 0 && Number.isFinite(scale) ? scale : 1;
    const a = (Number.isFinite(rotDeg) ? rotDeg : 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const P = (u: number, v: number) => new Point2D(x + (u * ca - v * sa) * k, y + (u * sa + v * ca) * k);
    const fp = sxfFixedProps(props, x, y);
    const H = 1.25;
    const seg = (u0: number, v0: number, u1: number, v1: number) => new CadLine(P(u0, v0), P(u1, v1), fp);
    switch (code) {
      case 1: {   // 60° ずつの 3 本 (高さ 2.5)
        const out: CadEntity[] = [];
        for (const d of [90, 30, -30]) { const r = d * Math.PI / 180; out.push(seg(-H * Math.cos(r), -H * Math.sin(r), H * Math.cos(r), H * Math.sin(r))); }
        return out;
      }
      case 2: return [new CadCircle(new Point2D(x, y), H * k, fp)];
      case 4: return [seg(-H, 0, H, 0), seg(0, -H, 0, H)];
      case 5: return [pl([P(-H, -H), P(H, -H), P(H, H), P(-H, H)], true, fp)];
      case 6: { const s = 2.5 / Math.sqrt(3); return [pl([P(-s, -2.5 / 3), P(s, -2.5 / 3), P(0, 2.5 * 2 / 3)], true, fp)]; }   // 正三角形 (高さ 2.5、重心が配置点)
      case 7: { const c = H * Math.SQRT1_2; return [seg(-c, -c, c, c), seg(-c, c, c, -c)]; }
    }
    return [];
  },
  /**
   * クロソイド (フィーチャ仕様編 クロソイド)。配置基点 (曲率 0 の点) で回転角の向きに接し、反時計廻り (0) は左へ・時計廻り (1) は右へ曲がる。
   * 開始曲線長から終了曲線長までを描く (終了が短ければ逆向き)。A² = R・L
   */
  clothoid(bx: number, by: number, A: number, dir: number, angDeg: number, l0: number, l1: number, props: EntityProperties): CadPolyline | null {
    // 【修正 0.4361】A² が 0 に潰れる・無限になる A (1e-308 など。壊れた・おかしな値) は描かない。0.4341 までは A² が 0 になって刻みが 0、
    //   足し合わせの回数が無限になり、読み取りが終わらなかった。1 区間の足し合わせも 65536 回までにする
    if (!(A > 0) || !(A * A > 0) || !Number.isFinite(A * A) || !Number.isFinite(l0) || !Number.isFinite(l1) || l0 === l1) return null;
    const lo = Math.min(l0, l1), hi = Math.max(l0, l1);
    const n = Math.max(8, Math.min(512, Math.ceil((hi - lo) / A * 64)));
    const t = (Number.isFinite(angDeg) ? angDeg : 0) * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t), sg = dir === 1 ? -1 : 1;
    // 【変更 0.977】積分は前の点から次の点まで足していく (シンプソン則。刻みは A と曲がり方に合わせる)。0.976 は点ごとに原点から積分し直し、
    // A に比べて長いクロソイド (A=1・L=10000) で数十秒かかった。曲線長は ±20A までにする (その先は渦の中心にほぼ止まり、見分けられない)
    const LIM = 20 * A, clampL = (l: number) => Math.max(-LIM, Math.min(LIM, l));
    const seg = (a: number, b: number): [number, number] => {
      const rate = Math.max(Math.abs(a), Math.abs(b)) / (A * A);   // 向きの変わる速さ (1/長さ)
      const step = Math.min(A / 64, rate > 0 ? 0.1 / rate : Infinity);
      const m = Math.min(65536, Math.max(2, Math.ceil(Math.abs(b - a) / step / 2) * 2)), h = (b - a) / m;
      let sx = 0, sy = 0;
      for (let i = 0; i <= m; i++) {
        const q = a + i * h, ph = q * q / (2 * A * A), w = i === 0 || i === m ? 1 : (i % 2 ? 4 : 2);
        sx += w * Math.cos(ph); sy += w * Math.sin(ph);
      }
      return [sx * h / 3, sy * h / 3];
    };
    const pts: Point2D[] = [];
    let prevL = 0, u = 0, v0 = 0;
    for (let i = 0; i <= n; i++) {
      const l = clampL(lo + (hi - lo) * i / n);
      const d = seg(prevL, l);
      u += d[0]; v0 += d[1]; prevL = l;
      const v = v0 * sg;
      pts.push(new Point2D(bx + u * ct - v * st, by + u * st + v * ct));
    }
    if (l1 < l0) pts.reverse();
    return pl(pts, false, props);
  },
  /** 円弧の端に付ける矢印の先の向き (外向き = 円弧の外へ向かう接線) */
  arcEndDir(cx: number, cy: number, angDeg: number, isStart: boolean, inout: number): [number, number] {
    const a = angDeg * Math.PI / 180;
    // 反時計回りの円弧: 始まりの外は角度の小さいほう (時計回りの接線)、終わりの外は角度の大きいほう
    let ux = isStart ? Math.sin(a) : -Math.sin(a), uy = isStart ? -Math.cos(a) : Math.cos(a);
    if (inout === 2) { ux = -ux; uy = -uy; }
    void cx; void cy;
    return [ux, uy];
  },
  solidProps,
  /** 文字 (CadText) をそのまま返す小道具 (型のため) */
  isText(e: CadEntity): e is CadText { return e instanceof CadText; },
  arc(cx: number, cy: number, r: number, a0: number, a1: number, props: EntityProperties) { return new CadArc(new Point2D(cx, cy), r, a0, a1, props, false); }
};
