// =================================================================================================
// SXF の朱書きファイル (実装規約 3 章): 名前が「関連図面の名前 + (red) + 管理名」の図面。朱書きを先に開いたら関連図面も一緒に表示する。
// 表示の上で重ねるだけで、どちらのファイルにも取り込まない。
// =================================================================================================
import { CadBlock, CadDimension, CadDocument, CadInsert, type CadEntity, type EntityProperties } from '../common/model';

/** 関連図面の側のレイヤ・部分図・ユーザ定義の線種の名前に付ける頭 */
export const REDLINE_BASE = '元図:';

export const SxfRedline = {
  /** 朱書きファイルなら関連図面の名前 (拡張子なし)、違えば null */
  baseStem(name: string): string | null {
    const m = /^(.+?)\(red\).*\.(?:p21|sfc|p2z|sfz)$/i.exec(name);
    return m ? m[1] : null;
  },
  /** 関連図面の候補の名前 (小文字)。拡張子は朱書きと同じものを先に探す (違っていてもよい) */
  baseNames(name: string): string[] {
    const stem = SxfRedline.baseStem(name);
    if (stem === null) return [];
    const own = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    return [...new Set([own, 'p21', 'sfc', 'p2z', 'sfz'])].map(e => stem.toLowerCase() + '.' + e);
  },
  /**
   * 関連図面 (下) に朱書き (上) を重ねた、表示用の図面を作る。図面の情報 (表題・属性ファイル・図面確認) は朱書きのもの。
   * base の図形は名前を付け替えるので、base はこの後使わない。
   */
  overlay(base: CadDocument, red: CadDocument): CadDocument {
    const redTypes: Record<string, unknown> = red.lineTypes() || {}, baseTypes: Record<string, unknown> = base.lineTypes() || {};
    const lineTypes: Record<string, unknown> = { ...redTypes };
    const renamedTypes = new Map<string, string>();
    for (const [name, pattern] of Object.entries(baseTypes)) {
      // 同じ番号のユーザ定義の線種でも中身が違えば、関連図面の側を別の名前にする
      const to = name in redTypes && String(redTypes[name]) !== String(pattern) ? REDLINE_BASE + name : name;
      if (to !== name) renamedTypes.set(name, to);
      lineTypes[to] = pattern;
    }
    const rasters = [...(red._sxfRasters || []), ...(base._sxfRasters || [])], shift = (red._sxfRasters || []).length;
    const done = new Set<object>(), doneProps = new Set<EntityProperties>();
    const rename = (e: CadEntity) => {
      if (done.has(e)) return;
      done.add(e);
      if (e instanceof CadInsert) e._blockName = REDLINE_BASE + e._blockName;
      if (e instanceof CadDimension && e.blkName) e.blkName = REDLINE_BASE + e.blkName;
      const p = e.properties();
      if (doneProps.has(p)) return;
      doneProps.add(p);
      if (p.layerName !== '0') p.layerName = REDLINE_BASE + p.layerName;
      p.lineTypeName = renamedTypes.get(p.lineTypeName) ?? p.lineTypeName;
      if (p.rasterIdx !== undefined) p.rasterIdx += shift;
    };
    const blocks: Record<string, CadBlock> = {};
    for (const [name, b] of Object.entries(base.blocks())) {
      b.entities().forEach(rename);
      blocks[REDLINE_BASE + name] = new CadBlock(REDLINE_BASE + name, b.basePoint(), b.entities());
    }
    Object.assign(blocks, red.blocks());
    base.entities().forEach(rename);
    const layers: CadDocument['_layers'] = {};
    for (const [name, layer] of Object.entries(base.layers())) layers[name === '0' ? name : REDLINE_BASE + name] = layer;
    Object.assign(layers, red.layers());
    const layouts = base.paperLayouts().length ? base.paperLayouts() : red.paperLayouts();
    const doc = new CadDocument(red.header(), layers, blocks, [...base.entities(), ...red.entities()], layouts, lineTypes);
    doc._sxfOrder = !!(red._sxfOrder || base._sxfOrder);
    doc._fillsUnder = !!(red._fillsUnder || base._fillsUnder);
    doc._sxfTitle = red._sxfTitle;
    doc._sxfSafName = red._sxfSafName;
    doc._sxfFiles = red._sxfFiles;
    doc._sxfAtrf = red._sxfAtrf;
    doc._sxfGroupNames = red._sxfGroupNames;
    doc._sxfCheck = red._sxfCheck;
    doc._sxfDup = red._sxfDup;
    doc._sxfBg = base._sxfBg || red._sxfBg;
    if (rasters.length) doc._sxfRasters = rasters;
    const geo = [...(red._sxfGeo?.blocks || []), ...(base._sxfGeo?.blocks || []).map(n => REDLINE_BASE + n)];
    if (geo.length) doc._sxfGeo = { blocks: geo };
    Object.assign(doc, { parseWarn: (red as { parseWarn?: unknown }).parseWarn });
    return doc;
  }
};
