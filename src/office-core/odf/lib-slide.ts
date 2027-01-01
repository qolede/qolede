// =================================================================================================
// ODP の、表示用ライブラリの変換の部品が落とす 2 つの指定を、渡す前に直す (ODF 1.4 Part 3)
//
//   ・段落の書式 (style:paragraph-properties) の縦書き (style:writing-mode="tb-…")。部品は図形の書式の側しか読まないので写す
//   ・番号の形 (style:num-format) の ①・１・ア・イ・一・甲・子・壹。部品は 1, 2, 3 にするので、番号の前に印を付けて渡し、
//     描く所 (common/lib-patches の PPTX_NUM_MARK) が印を見て番号の字に直す
// =================================================================================================
import { parseXml } from '../common/prelude';
import { odfAttr, odfChild, odfDescendants } from './xml';

const STYLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0';

/* 印 (U+E000) に続く 1 字で番号の形を表す。lib-patches の qdNumMark と同じ並び */
export const NUM_MARKS: Record<string, string> = { '①': 'c', '１': 'f', 'ア': 'a', 'ｱ': 'h', 'イ': 'i', 'ｲ': 'j', '一': 'k', '甲': 's', '子': 'e', '壹': 'd' };

/* content.xml・styles.xml → 直した XML。直すものが無ければ null */
export function odpSlideXml(xml: string, part: string): string | null {
  if (!/writing-mode\s*=\s*["']tb|num-format\s*=\s*["'][①１アｱイｲ一甲子壹]/.test(xml)) return null;
  const doc = parseXml(xml, part);
  const root = doc.documentElement;
  let changed = false;
  for (const s of [...odfDescendants(root, 'style'), ...odfDescendants(root, 'default-style')]) {
    const mode = odfAttr(odfChild(s, 'paragraph-properties'), 'writing-mode');
    if (!mode?.startsWith('tb') || !/^(graphic|presentation)$/.test(odfAttr(s, 'family') || '')) continue;
    let g = odfChild(s, 'graphic-properties');
    if (odfAttr(g, 'writing-mode') !== null) continue;
    if (!g) { g = doc.createElementNS(STYLE_NS, 'style:graphic-properties'); s.insertBefore(g, s.firstChild); }
    g.setAttributeNS(STYLE_NS, 'style:writing-mode', mode);
    changed = true;
  }
  for (const l of odfDescendants(root, 'list-level-style-number')) {
    const format = odfAttr(l, 'num-format') || '', mark = NUM_MARKS[format.charAt(0)];
    if (!mark) continue;
    l.setAttributeNS(STYLE_NS, 'style:num-prefix', '\uE000' + mark + (odfAttr(l, 'num-prefix') || ''));
    changed = true;
  }
  return changed ? new XMLSerializer().serializeToString(doc) : null;
}
