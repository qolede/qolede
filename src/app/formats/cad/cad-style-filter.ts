// =================================================================================================
// 【追加 0.3343】図面を色・線種で絞って表示する (CadStyleFilter)。作者の依頼「他に改良すべき項目」の 3。
//   0.3342 まではレイヤでしか表示を絞れず、レイヤを使い分けていない図面 (全部 0 レイヤ・JWW の 1 枚のレイヤなど) や、
//   「赤で描いた直しだけを見たい」「一点鎖線の中心線だけを消したい」ときに手が無かった。
//   ・レイヤの欄 (L) に「レイヤ / 色 / 線種」の切り替えを足し、色・線種ごとにもチェック・単独・全表示・反転で絞る。
//   ・色は図形の描く色 (ByLayer はレイヤの色)。JWW は線色の番号 (線色 1〜9・任意色) でまとめる。線種は図形の線種 (ByLayer はレイヤの線種)。
//   ・絞りはレイヤの表示と重なる (両方で見えている図形だけを描く)。印刷も画面と同じに絞る。図面を替えると全部表示に戻る。
//   ・図形ごとの鍵は 1 度だけ求めて覚える (WeakMap)。描くときは鍵を引いて隠す集合を見るだけ。
// 画面に触らない部分なので、試験 (tests/unit/cad-style-3343.test.ts) から直に呼ぶ。
// =================================================================================================
import { CadColor } from '../../../cad-engine/index';
import type { CadEntity, CadDocument } from '../../../cad-engine/index';

export type StyleKind = 'color' | 'ltype';   // 絞り込みの種類 (色・線種)
export interface StyleInfo { key: string; name: string; count: number; visible: boolean; hex?: string }   // 色か線種 1 つ (使っている図形の数と、見せているか)
type LayerCache = Record<string, CadEntity[]>;   // レイヤ → 図形の並び

const ACI_NAME: Record<number, string> = { 1: '赤', 2: '黄', 3: '緑', 4: '水色', 5: '青', 6: '紫', 7: '白/黒' };
const SOLID = ['', 'continuous', 'byblock', 'bylayer'];
/** 【追加 0.4541】名前の並べ方 (localeCompare に言語と numeric を渡すと呼ぶたびに照合の表を作り直して遅い) */
const BY_NAME = new Intl.Collator('ja', { numeric: true });

/** 図形の色の鍵と、一覧に出す名前・見本の色 (ファイルの色。背景に合わせる前) */
export function colorKeyOf(ent: CadEntity, layerColor: CadColor | null | undefined): { key: string; name: string; hex: string } {
  const pr = ent.properties();
  if (pr.jwwScreenColor && typeof pr.penNumber === 'number') {
    const n = pr.penNumber, hex = (n === 10 ? pr.jwwScreenColor : pr.color).toHex().toLowerCase();
    return n === 10 ? { key: 'jww:' + hex, name: '任意色 ' + hex, hex } : { key: 'pen:' + n, name: n === 9 ? '線色 9 (補助線色)' : '線色 ' + n, hex };
  }
  const ec = CadColor.of(pr.color);
  const c = ec.isByLayer() && layerColor ? CadColor.of(layerColor) : ec;
  const hex = c.toHex().toLowerCase(), n = c.aciIndex;
  if (n >= 1 && n <= 255) return { key: 'aci:' + n, name: (ACI_NAME[n] ? ACI_NAME[n] + ' ' : '') + '(色番号 ' + n + ')', hex };
  return { key: 'rgb:' + hex, name: hex, hex };
}
/** 図形の線種の鍵と名前 (ByLayer はレイヤの線種。実線・ByBlock・名前の無いものは「実線」) */
export function ltypeKeyOf(ent: CadEntity, doc: CadDocument): { key: string; name: string } {
  const pr = ent.properties();
  let lt = pr.lineTypeName || '';
  if (lt === '' || lt.toLowerCase() === 'bylayer') lt = doc.layer(pr.layerName).lineTypeName || '';
  if (SOLID.includes(lt.toLowerCase())) return { key: 'lt:', name: '実線' };
  return { key: 'lt:' + lt.toUpperCase(), name: lt };
}

// 色・線種ごとに図形を隠す (図面の欄の「色・線種」)
export class CadStyleFilter {
  doc: CadDocument;
  hidden: Record<StyleKind, Set<string>> = { color: new Set(), ltype: new Set() };
  keys = new WeakMap<CadEntity, [string, string]>();
  constructor(doc: CadDocument) { this.doc = doc; }
  /** 何か隠しているか (隠していなければ描くときに鍵を引かない) */
  active() { return this.hidden.color.size > 0 || this.hidden.ltype.size > 0; }
  keysOf(ent: CadEntity, layerColor: CadColor | null | undefined): [string, string] {   // 図形の色と線種の鍵 (覚えて使い回す)
    let k = this.keys.get(ent);
    if (!k) { k = [colorKeyOf(ent, layerColor).key, ltypeKeyOf(ent, this.doc).key]; this.keys.set(ent, k); }
    return k;
  }
  /** 描かない図形か (色か線種のどちらかが隠れている) */
  hides(ent: CadEntity, layerColor: CadColor | null | undefined) {
    if (!this.active()) return false;
    const [c, l] = this.keysOf(ent, layerColor);
    return this.hidden.color.has(c) || this.hidden.ltype.has(l);
  }
  /** 一覧。caches はレイヤごとの図形 (描く対象)。色は名前の順ではなく、色番号・線色の番号の順、線種は実線を先に名前の順 */
  infos(kind: StyleKind, caches: LayerCache[]): StyleInfo[] {
    const map = new Map<string, StyleInfo>();
    for (const cache of caches) for (const ln in cache) {
      const lc = this.doc.layer(ln).color;
      for (const ent of cache[ln]) {
        const k = this.keysOf(ent, lc)[kind === 'color' ? 0 : 1];
        let e = map.get(k);
        if (!e) {
          const d = kind === 'color' ? colorKeyOf(ent, lc) : ltypeKeyOf(ent, this.doc);
          e = { key: k, name: d.name, count: 0, visible: !this.hidden[kind].has(k), hex: (d as { hex?: string }).hex };
          map.set(k, e);
        }
        e.count++;
      }
    }
    const rank = (k: string) => { const m = /^(?:aci|pen):(\d+)$/.exec(k); return m ? Number(m[1]) : k === 'lt:' ? -1 : Infinity; };   // 並べる順。色・ペンは番号の順、線種の指定なしは先頭、ほかは後ろ
    return Array.from(map.values()).sort((a, b) => (rank(a.key) === rank(b.key) ? 0 : rank(a.key) - rank(b.key)) || BY_NAME.compare(a.name, b.name));   // 【変更 0.4541】localeCompare をやめた (同じ並び)
  }
  setVisible(kind: StyleKind, key: string, on: boolean) { if (on) this.hidden[kind].delete(key); else this.hidden[kind].add(key); }   // 1 つを出す・隠す
  setAll(kind: StyleKind, infos: StyleInfo[], on: boolean, onlyKey?: string) {   // すべてを出す・隠す (onlyKey があればそれだけを出す)
    this.hidden[kind].clear();
    if (onlyKey !== undefined) { for (const i of infos) if (i.key !== onlyKey) this.hidden[kind].add(i.key); }
    else if (!on) for (const i of infos) this.hidden[kind].add(i.key);
  }
  invert(kind: StyleKind, infos: StyleInfo[]) {   // 出す・隠すを逆にする
    for (const i of infos) this.setVisible(kind, i.key, !i.visible);
  }
}
