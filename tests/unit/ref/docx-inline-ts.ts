// 【追加 0.11031】0.10962 までの page-flow.ts の inlineKids・renderInline (段落の中の子を読んで描く所) を凍結したもの。
// self に描く側 (renderRun・text・fieldValue・runBase) を渡す。0.11031 からは rust/kernels/src/office/ooxml/docx.rs の para_items が読む (wasm-kernels-11031 が比べる)
import { ooxmlAttr, ooxmlChild, ooxmlChildren, ooxmlRelId, safeUrl } from '../../../src/office-core/common/prelude';
import { htmlEl } from '../../../src/common/text/html';
import { ommlParaMaths, ommlToMath } from '../../../src/office-core/dml/omml';
import { mathDom } from '../../../src/office-core/odf/math';
import { fieldKind, readRPr } from '../../../src/office-core/ooxml/docx';
import { WORD_NEST_DEPTH } from '../../../src/common/limits';

export interface RefInlineSelf {
  renderRun(r: Element, pb: any, ctx: any, R0: any): Promise<void> | void;
  text(pb: any, s: string, R: any, ctx: any): void;
  fieldValue(kind: string, ctx: any): string;
  runBase(R0: any, rPr: Element | null): any;
  mathLim?: unknown;
}

export function refInlineKids(parent: Element | null): Element[] {
  const out: Element[] = [];
  const st: { ks: Element[]; i: number }[] = [{ ks: ooxmlChildren(parent), i: 0 }];
  while (st.length) {
    const f = st[st.length - 1];
    if (f.i >= f.ks.length) { st.pop(); continue; }
    const c = f.ks[f.i++];
    switch (c.localName) {
      case 'ins': case 'moveTo': case 'smartTag': case 'customXml': case 'dir': case 'bdo': st.push({ ks: ooxmlChildren(c), i: 0 }); break;
      case 'sdt': st.push({ ks: ooxmlChildren(ooxmlChild(c, 'sdtContent')), i: 0 }); break;
      case 'AlternateContent': st.push({ ks: ooxmlChildren(ooxmlChild(c, 'Choice') || ooxmlChild(c, 'Fallback')), i: 0 }); break;
      default: out.push(c);
    }
  }
  return out;
}

export async function refRenderInline(self: RefInlineSelf, parent: Element | null, pb: any, ctx: any, R0: any, depth = 0): Promise<void> {
  if (depth > WORD_NEST_DEPTH) return;
  for (const c of refInlineKids(parent)) {
    switch (c.localName) {
      case 'r': await self.renderRun(c, pb, ctx, R0); break;
      case 'hyperlink': {
        const r = ooxmlRelId(c);
        const rel = r ? ctx.rels.get(r) : null;
        const url = rel?.external ? safeUrl(rel.target) : null;
        const anchor = ooxmlAttr(c, 'anchor');
        if (!url && !anchor) { await refRenderInline(self, c, pb, ctx, R0, depth + 1); break; }
        const a = htmlEl('a', 'ofd-a') as HTMLAnchorElement;
        if (url) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; } else { a.href = '#'; a.dataset.anchor = anchor || ''; }
        pb.push(a);
        await refRenderInline(self, c, pb, ctx, R0, depth + 1);
        pb.pop();
        break;
      }
      case 'fldSimple': {
        const instr = ooxmlAttr(c, 'instr') || '';
        const kind = fieldKind(instr);
        if ((kind === 'PAGE' || kind === 'NUMPAGES' || kind === 'SECTIONPAGES') && ctx.pageNum !== undefined) {
          const r1 = ooxmlChildren(c, 'r')[0];
          const rPr = ooxmlChild(r1, 'rPr');
          self.text(pb, self.fieldValue(kind, ctx), readRPr(rPr, self.runBase(R0, rPr)), ctx);
          break;
        }
        await refRenderInline(self, c, pb, ctx, R0, depth + 1);
        break;
      }
      case 'bookmarkStart': {
        const nm = ooxmlAttr(c, 'name');
        if (nm && nm !== '_GoBack') { const s = htmlEl('span', 'ofd-bm'); s.dataset.bm = nm; pb.add(s, false); }
        break;
      }
      case 'oMath': case 'oMathPara': {
        const ms = c.localName === 'oMathPara' ? ommlParaMaths(c, self.mathLim as any) : [ommlToMath(c, false, self.mathLim as any)];
        for (const m of ms) {
          const el = mathDom(m);
          el.classList.add('ofd-math');
          pb.add(el, false);
        }
        break;
      }
    }
  }
}

/** 0.10962 までの src/office-core/common/prelude.ts の elTree (要素ごとに自分を呼ぶ書き方) */
export function refElTree(el: Element | null | undefined, out: string[] = []): string[] {
  if (!el) { out.push('\u0002\u0003'); return out; }
  out.push('\u0002' + el.localName);
  const a = el.attributes;
  if (a && el.hasAttributes?.() !== false) for (let i = 0, n = a.length; i < n; i++) { const x = a[i]; out.push('\u0001' + (x.namespaceURI ? x.namespaceURI + '\u0005' : '') + x.localName + '\u0001' + x.value); }
  for (let c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 1) refElTree(c as Element, out);
    else if (c.nodeType === 3 || c.nodeType === 4) out.push('\u0004' + (c as CharacterData).data);
  }
  out.push('\u0003');
  return out;
}
