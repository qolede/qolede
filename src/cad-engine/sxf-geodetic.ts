// =================================================================================================
// 【新設 0.1098】SXF の測地座標系の部分図 (SFC の sfig_org_feature の種別 2、AP202 の P21 の '$$SXF_FG_')。
// フィーチャ仕様編 2-5: 測地座標系は、0 度方向の軸を Y 軸、90 度方向の軸を X 軸とする座標系 (X が北、Y が東)。
// 中の図形の点は (X, Y) = (北, 東) の順に書かれているので、描くときは X と Y を入れ替えて (東, 北) にする。
// 0.1097 までは数学座標系と同じに読み、測地座標系の部分図が対角線で折り返した形に出た。
// 入れ替えるのは点 (端点・中心・頂点・文字の位置・配置の位置) だけで、角度 (弧の始め・終わり、文字・配置の回転角) と
// 向きの量 (楕円の長軸、無限線の向き) はそのまま。仕様書は角度の向きを決めていないので、MIT の SXF 読み取り (zumen) と同じにした (推定)。
// 作図グループ (種別 3)・作図部品 (種別 4) は、置いた所の座標系に従う。同じグループを数学と測地の両方に置いたときは、
// 測地の側に入れ替えた写しのブロックを作る
// =================================================================================================
import { CadBlock, CadInsert, Point2D } from './model';
import type { CadEntity } from './model';

// 向きの量 (点ではない) の欄。入れ替えない
const VECTOR_KEYS = new Set(['majorEnd', 'dir']);
const swapPt = (p: Point2D) => new Point2D(p.y, p.x);
const swapAny = (v: any): any => {
  if (v instanceof Point2D) return swapPt(v);
  if (Array.isArray(v)) return v.map(swapAny);
  if (v && typeof v === 'object' && v.point instanceof Point2D) {   // 折線の頂点 (CadPolyline.Vertex)
    const c = Object.assign(Object.create(Object.getPrototypeOf(v)), v);
    c.point = swapPt(v.point);
    return c;
  }
  return v;
};

export const SxfGeodetic = {
  /** 点の X と Y を入れ替えた写し (元の図形は変えない。属性は同じものを使う) */
  swap(e: CadEntity): CadEntity {
    const c = Object.assign(Object.create(Object.getPrototypeOf(e)), e);
    for (const k of Object.keys(e)) {
      if (k === '_props' || VECTOR_KEYS.has(k)) continue;
      c[k] = swapAny((e as any)[k]);
    }
    return c;
  },
  /**
   * blocks の中で、測地座標系で描く中身を入れ替える。kinds はブロックの名前 → 種別 (1 部分図 (数学)・2 部分図 (測地)・3 作図グループ・4 作図部品)。
   * 種別 2 のブロックの中身と、そこから (種別 1・2 を通らずに) 置いたグループ・部品の中身を入れ替える。返り値は入れ替えたブロックの数
   */
  apply(blocks: Record<string, CadBlock>, kinds: Map<string, number>): number {
    const own = (n: string) => Object.prototype.hasOwnProperty.call(blocks, n) ? blocks[n] : undefined;
    const done = new Map<string, string>();   // 元のブロック名 → 測地で描くブロック名
    let count = 0;
    // 測地で描くブロック名を返す (中身を入れ替え、その中の配置もたどる)。数学の側からも使うグループ・部品は写しを作る
    const geo = (name: string, depth: number): string => {
      const hit = done.get(name);
      if (hit) return hit;
      const b = own(name);
      if (!b || depth > 16) return name;
      const kind = kinds.get(name) || 0;
      if (kind === 1) return name;   // 数学座標系の部分図は、測地の中に置いても数学のまま
      const target = kind === 2 ? name : name + '\u0000測地';
      done.set(name, target);
      const ents = b.entities().map(e => {
        if (e instanceof CadInsert) {
          const sub = geo(e.blockName(), depth + 1);
          const s = SxfGeodetic.swap(e) as CadInsert;
          if (sub !== e.blockName()) (s as any)._blockName = sub;
          return s;
        }
        return SxfGeodetic.swap(e);
      });
      blocks[target] = new CadBlock(target, swapPt(b.basePoint()), ents);   // 基準点も中の座標 (SFC は (0,0)、P21 は写像元の原点)
      count++;
      return target;
    };
    for (const [name, kind] of kinds) if (kind === 2) geo(name, 0);
    return count;
  }
};
