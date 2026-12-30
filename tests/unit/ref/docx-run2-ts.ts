// 【追加 0.11032】0.11031 までの page-flow.ts の renderRun・ruby・noteRef・runBase (ランの書式と図・脚注・ルビの要素を読んでいた所) を凍結したもの。
// self に描く側 (text・tab・fieldStart・inHiddenField・drawing・vml・runCss・szOf・styleR など) を渡す。renderRun は self.ruby・self.noteRef・
// self.runBase を呼ぶので、比べるときはここの refRuby・refNoteRef・refRunBase を self に入れる。0.11032 からは rust/kernels/src/office/ooxml/docx.rs の run_items が読む
import { ooxmlAll, ooxmlAttr, ooxmlChild, ooxmlChildren } from '../../../src/office-core/common/prelude';
import { htmlEl } from '../../../src/common/text/html';
import { readRPr, roman } from '../../../src/office-core/ooxml/docx';
import { refRunItems } from './docx-run-ts';
/* eslint-disable @typescript-eslint/no-explicit-any */
const fldHidden = (fld: any, d: number) => { fld.hidden = (fld.hidden || 0) + d; };
export async function refRenderRun(self: any, r: Element, pb: any, ctx: any, R0: any) {
  const rPr = ooxmlChild(r, 'rPr');
  const R = readRPr(rPr, self.runBase(R0, rPr));
  const fld = ctx.fld;
  // 【変更 0.10831】子の読み (文字・フィールドの印・記号の字など) は rust/kernels/src/docx.rs の run_items。要素が要るもの (図・脚注の参照・ルビ) だけ子を引く
  let kids: Element[] | null = null;
  const kid = (k: number) => (kids ??= ooxmlChildren(r))[k];
  for (const it of refRunItems(r) as any[]) {
    const n = it[0];
    if (n === 'f') {
      const t = it[1];
      if (t === 'begin') { fld.push({ instr: '', phase: 'instr', R }); fldHidden(fld, 1); }
      else if (t === 'separate') {
        const top = fld[fld.length - 1];
        if (top && top.phase === 'instr') { top.phase = 'result'; fldHidden(fld, -1); self.fieldStart(top, pb, ctx); }
      } else if (t === 'end') {
        const top = fld.pop();
        if (top && top.phase === 'instr') { top.phase = 'result'; fldHidden(fld, -1); self.fieldStart(top, pb, ctx); }
        if (top?.skip) fldHidden(fld, -1);   // 山から出た skip の分
        if (top && top.pushed === pb) pb.pop();
      }
      continue;
    }
    if (n === 'i') {
      const top = fld[fld.length - 1];
      if (top && top.phase === 'instr') top.instr += it[1];
      continue;
    }
    if (fld.length && self.inHiddenField(ctx)) continue;
    if (R.vanish && n !== 'lrpb') continue;
    switch (n) {
      case 't': case 'x': self.text(pb, it[1], R, ctx); break;
      case 'tab': self.tab(pb, R, ctx); break;
      case 'br': if (it[1] && pb.splitPage) await pb.splitPage(it[1] === 'column'); else pb.add(htmlEl('br')); break;
      case 'cr': pb.add(htmlEl('br')); break;
      case 'lrpb': if (ctx.lrpb && pb.splitPage) await pb.splitPage(); break;
      case 'e': {
        const c = kid(it[1]);
        switch (c.localName) {
          case 'drawing': await self.drawing(c, pb, ctx); break;
          case 'pict': case 'object': await self.vml(c, pb, ctx); break;
          case 'AlternateContent': {
            const ch = ooxmlChild(c, 'Choice');
            const d = ch ? ooxmlChildren(ch).find(k => k.localName === 'drawing') : null;
            if (d) await self.drawing(d, pb, ctx);
            else {
              const fb = ooxmlChild(c, 'Fallback');
              for (const k of ooxmlChildren(fb)) if (k.localName === 'pict' || k.localName === 'object') await self.vml(k, pb, ctx); else if (k.localName === 't') self.text(pb, k.textContent || '', R, ctx);   // 【追加 0.13911】代わりの中身の文字
            }
            break;
          }
          case 'footnoteReference': case 'endnoteReference': self.noteRef(c, pb, ctx, R, c.localName === 'footnoteReference' ? 'fn' : 'en'); break;
          case 'ruby': self.ruby(c, pb, ctx, R0); break;
        }
        break;
      }
      case 'nr':
        if (ctx.noteNum) self.text(pb, String(ctx.noteNum), { ...R, va: 'superscript' }, ctx);
        break;
      case 'pg': if (ctx.pageNum !== undefined) self.text(pb, String(ctx.pageNum), R, ctx); break;
      case 'sep': pb.add(htmlEl('span', 'ofd-fnsep'), false); break;
    }
  }
}

export function refRunBase(self: any, R0: any, rPr: Element | null) {
  const rs = ooxmlAttr(ooxmlChild(rPr, 'rStyle'), 'val');
  return rs ? { ...R0, ...self.styleR(rs) } : R0;
}

export function refRuby(self: any, c: Element, pb: any, ctx: any, R0: any) {
  const base = ooxmlChild(c, 'rubyBase'), rt = ooxmlChild(c, 'rt');
  const r1 = ooxmlAll(base, 'r')[0];
  const rPr = ooxmlChild(r1, 'rPr');
  const R = readRPr(rPr, self.runBase(R0, rPr));
  const rb = htmlEl('ruby');
  rb.style.cssText = self.runCss(R, pb.P, ctx);
  rb.appendChild(document.createTextNode(ooxmlAll(base, 't').map((x: any) => x.textContent).join('')));
  const rtE = htmlEl('rt', null, ooxmlAll(rt, 't').map((x: any) => x.textContent).join(''));
  rb.appendChild(rtE);
  pb.add(rb);
}
// 脚注・文末脚注の印 (上付きの番号) を足し、後で本文を出す一覧に入れる
export function refNoteRef(self: any, c: Element, pb: any, ctx: any, R: any, kind: 'fn' | 'en') {
  const id = ooxmlAttr(c, 'id');
  const num = ++self.noteCount[kind];
  const n = kind === 'en' ? roman(num).toLowerCase() : String(num);   // 【変更 0.13901】一覧に入れるのは番号の字
  const s = htmlEl('sup', 'ofd-noteref', n);
  s.style.fontSize = (self.szOf(R) * 0.65) + 'pt';
  pb.add(s);
  if (kind === 'en') self.endList.push({ kind, id, n });
  else if (ctx.flow?.cur) ctx.flow.cur.notes.push({ kind, id, n });
}
