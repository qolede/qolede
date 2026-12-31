// 【追加 0.14351】Jw_cad の図面で、GPU の絵の上に canvas で描く図形 (文字・点・ハッチングなど) のうち、描く順を守るものを選ぶ。
//   Jw_cad の図面は並びの順に描くので (JWW の仕様書 4B)、ブロックのソリッドが後ろの方に残る。0.14301 までの「最後の塗りより前は全部守る」では
//   GPU の絵を重ねる回数が上限を超え、canvas の描き方に落ちて遅くなった。後で描くと見た目が変わるのは、次の図形だけ:
//   ・文字・点など: 後の塗り (SOLID・WIPEOUT・ハッチング) が違う色で重なるもの
//   ・ハッチング (点マーク 7 の丸・円のソリッド): 後の何か (文字を除く) が違う色で重なるもの
//   色が同じ塗りは、上下が入れ替わっても見た目が同じなので数えない。重なりは外接矩形で見る (広めに取る)
import { CadHatch, CadMtext, CadSolid, CadText, CadWipeout } from '../../../cad-engine/index';
import type { Bounds2D, CadDocument, CadEntity } from '../../../cad-engine/index';
import { CadGrid } from './cad-grid';
import type { Box4 } from './cad-grid';

type BoundsOf = (e: CadEntity) => Bounds2D | null;

/* 画面と印刷の色が同じになる図形どうしは同じ字。表示のみレイヤは灰色になることがあるので分ける */
function colorOf(e: CadEntity, gray: Set<string>): string {
  if (e instanceof CadWipeout) return 'bg';
  const p = e.properties();
  return (p.color?.toHex?.() || '') + '/' + (p.jwwScreenColor?.toHex?.() || '') + (gray.has(p.layerName) ? '/g' : '');
}

/* 文字の範囲。横書きで左下から置く文字は、向きに沿った枠 (ほかは間引きと同じ広い範囲) */
function textBox(e: CadText, boundsOf: BoundsOf): Box4 | null {
  if (e.isVert || e.ha || e.va || !(Math.abs(e.h) > 0)) return boundsOf(e);
  const h = Math.abs(e.h);
  let n = 0;
  for (const c of String(e.txt)) n += /[\x20-\x7e\uff61-\uff9f]/.test(c) ? 0.6 : 1.1;
  let len = n * h * Math.max(Math.abs(e.wf) || 1, 0.1);
  if (Number.isFinite(e.fitW) && e.fitW > 0) len = Math.max(len, e.fitW);
  const a = (e.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const xs: number[] = [], ys: number[] = [];
  for (const [u, v] of [[-0.5 * h, -0.5 * h], [len + 0.5 * h, -0.5 * h], [len + 0.5 * h, 1.5 * h], [-0.5 * h, 1.5 * h]]) { xs.push(e.pos.x + u! * c - v! * s); ys.push(e.pos.y + u! * s + v! * c); }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/* ents (描く順の並び) のうち、js の番号の図形で描く順を守るもの */
export function jwwKeepOrder(doc: CadDocument, ents: readonly CadEntity[], js: Iterable<number>, boundsOf: BoundsOf): Set<number> {
  const gray = new Set<string>(doc._jww?.dispOnly?.layers || []);
  const out = new Set<number>();
  // 索引は要るときに 1 度だけ作る。fills は後の塗り、all は文字を除く全部
  const make = (pick: (e: CadEntity) => boolean) => {
    const ix: number[] = [], boxes: (Box4 | null)[] = [];
    ents.forEach((e, i) => { if (pick(e)) { ix.push(i); boxes.push(boundsOf(e)); } });
    return { ix, grid: new CadGrid(boxes) };
  };
  let fills: ReturnType<typeof make> | null = null, all: ReturnType<typeof make> | null = null;
  // 【追加】文字の背景の指定があり、文字を最後に描かない図面は、後の図形が文字の背景の上に重なる (仕様書 8.5)。色が同じでも数える
  const tbg = doc._jww?.textBg && !doc._jww.order?.textLast ? doc._jww.textBg : null;
  for (const i of js) {
    const e = ents[i]!;
    const erases = !!tbg && e instanceof CadText && !e.jwwKeepSize;
    let set: ReturnType<typeof make>;
    if (e instanceof CadHatch || erases) set = all ||= make(x => !(x instanceof CadText || x instanceof CadMtext));
    else set = fills ||= make(x => x instanceof CadSolid || x instanceof CadWipeout || x instanceof CadHatch);
    if (!set.ix.length || set.ix[set.ix.length - 1]! <= i) continue;
    let b = e instanceof CadText ? textBox(e, boundsOf) : boundsOf(e);
    const pad = erases ? Math.max(tbg.pad, 0) : 0;
    if (b && pad) b = { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
    if (!b) { out.add(i); continue; }
    const col = colorOf(e, gray);
    for (const k of set.grid.query(b)) {
      const j = set.ix[k]!;
      if (j > i && (erases || colorOf(ents[j]!, gray) !== col)) { out.add(i); break; }
    }
  }
  return out;
}
