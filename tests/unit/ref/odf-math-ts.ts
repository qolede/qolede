// 【追加 0.11212】0.11133 までの src/office-core/odf-math.ts の cleanMath (MathML を許した要素・属性だけで作り直す所) を凍結したもの。
// rust/kernels/src/office/odf/math.rs の odf_math_clean と同じ木になるかを wasm-kernels-11212 が比べる
import { MFENCED_CHARS, ODT_DEPTH } from '../../../src/common/limits';
import { odfLocalName } from '../../../src/office-core/odf/xml';
import type { MNode } from '../../../src/office-core/odf/math';

const TAGS = new Set(['math', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mspace', 'msub', 'msup', 'msubsup', 'mfrac', 'msqrt', 'mroot', 'munder', 'mover', 'munderover',
  'mtable', 'mtr', 'mtd', 'mstyle', 'mpadded', 'mphantom', 'merror', 'mmultiscripts', 'mprescripts', 'none', 'semantics', 'menclose', 'mfenced', 'mlabeledtr']);
const ATTRS = new Set(['mathvariant', 'display', 'stretchy', 'fence', 'separator', 'lspace', 'rspace', 'linethickness', 'accent', 'accentunder', 'displaystyle', 'scriptlevel',
  'columnalign', 'rowalign', 'columnspan', 'rowspan', 'mathsize', 'mathcolor', 'mathbackground', 'width', 'height', 'depth', 'symmetric', 'largeop', 'movablelimits',
  'minsize', 'maxsize', 'form', 'notation', 'columnlines', 'rowlines', 'frame', 'columnspacing', 'rowspacing', 'voffset', 'numalign', 'denomalign', 'bevelled']);
const SAFE_VALUE = /^[#\w.%+\- ]{0,64}$/;
// MathML を、許した要素と属性だけで作り直す (DOM に依らない木にする)。semantics は式そのものだけを残す
export function refCleanMath(root: Element): MNode | null {
  // MathML の要素を、決まった要素・属性だけの木にする (知らない要素・深すぎる所は null。semantics は式の部分だけ)
  const walk = (e: Element, depth: number): MNode | null => {
    if (depth > ODT_DEPTH) return null;
    let tag = odfLocalName(e);
    if (!TAGS.has(tag)) return null;
    // semantics は最初の子 (式そのもの) だけ。annotation (StarMath の元の式) は描かない
    if (tag === 'semantics') { const first = Array.from(e.children).find(c => odfLocalName(c) !== 'annotation' && odfLocalName(c) !== 'annotation-xml'); return first ? walk(first, depth + 1) : null; }
    const attrs: [string, string][] = [];
    for (let i = 0; i < e.attributes.length; i++) {
      let n = e.attributes[i].localName || e.attributes[i].name;
      const k = n.indexOf(':'); if (k >= 0) n = n.slice(k + 1);
      const v = e.attributes[i].value;
      if (ATTRS.has(n) && SAFE_VALUE.test(v)) attrs.push([n, v]);
    }
    const kids: (MNode | string)[] = [];
    for (let c = e.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) { const t = c.nodeValue || ''; if (t.trim() || /^(mi|mn|mo|ms|mtext)$/.test(tag)) kids.push(t); }
      else if (c.nodeType === 1) { const m = walk(c as Element, depth + 1); if (m) kids.push(m); }
    }
    if (tag === 'mfenced') {
      // <mfenced open="(" close=")" separators=","> a b </mfenced> → <mrow><mo>(</mo> a <mo>,</mo> b <mo>)</mo></mrow>
      // 【修正 0.900】open・close・separators は要素から直に読む。0.887 までは許した属性 (attrs) から引いたが、この 3 つは許した名前に無く、
      // [ { | も許した値の形に合わないので、いつも既定の ( ) , になり、角括弧・波括弧・絶対値の縦線が全部丸括弧で出た (0.877 のレビュー R8)。
      // 値は <mo> の中の文字として入れるだけ (書き出すときに escText で逃がす) なので、長さだけ切る。「書かれていて空」は括弧なし・区切りなし
      const get = (n: string, d: string) => {
        for (let i = 0; i < e.attributes.length; i++) {
          let an = e.attributes[i].localName || e.attributes[i].name;
          const k = an.indexOf(':'); if (k >= 0) an = an.slice(k + 1);
          if (an === n) return Array.from(e.attributes[i].value).slice(0, MFENCED_CHARS).join('');
        }
        return d;
      };
      const open = get('open', '(').trim(), close = get('close', ')').trim(), seps = Array.from(get('separators', ',').replace(/\s+/g, ''));
      const out: (MNode | string)[] = [];
      if (open) out.push({ tag: 'mo', attrs: [['fence', 'true']], kids: [open] });
      kids.filter(k => typeof k !== 'string').forEach((k, i, arr) => { out.push(k); if (i < arr.length - 1 && seps.length) out.push({ tag: 'mo', attrs: [['separator', 'true']], kids: [seps[Math.min(i, seps.length - 1)]] }); });
      if (close) out.push({ tag: 'mo', attrs: [['fence', 'true']], kids: [close] });
      return { tag: 'mrow', attrs: [], kids: out };
    }
    return { tag, attrs, kids };
  };
  return walk(root, 0);
}
