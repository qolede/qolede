        // 用紙の並び。改ページ・セクション区切りで次の用紙を作る。
        class PageFlow {
          constructor(host) { this.host = host; this.pages = []; this.cur = null; }
          newPage(sect, firstOfSect) {
            const pg = h('section', 'ofd-page');
            const body = h('div', 'ofd-body');
            pg.appendChild(body);
            this.host.appendChild(pg);
            const page = { el: pg, body, flow: body, sect, fresh: true, notes: [], firstOfSect: !!firstOfSect };
            this.style(page, sect);
            this.pages.push(page);
            this.cur = page;
            return page;
          }
          style(page, sect) {
            const pg = page.el;
            const W = twPx(sect.pgW), H = twPx(sect.pgH);
            pg.style.padding = twPx(sect.mT) + 'px ' + twPx(sect.mR) + 'px ' + twPx(sect.mB) + 'px ' + twPx(sect.mL) + 'px';
            if (sect.vertical) {
              pg.classList.add('ofd-vert');
              pg.style.height = H + 'px';
              pg.style.minWidth = W + 'px';
            } else {
              pg.style.width = W + 'px';
              pg.style.minHeight = H + 'px';
            }
            page.sect = sect;
            this.columns(page, sect);
          }
          columns(page, sect) {
            if (sect.cols > 1) {
              const c = h('div', 'ofd-cols');
              c.style.columnCount = String(sect.cols);
              c.style.columnGap = twPx(sect.colSp) + 'px';
              page.body.appendChild(c);
              page.flow = c;
            } else page.flow = page.body;
          }
          append(el, content) {
            this.cur.flow.appendChild(el);
            if (content) this.cur.fresh = false;
          }
          breakPage() {
            if (!this.cur.fresh) this.newPage(this.cur.sect, false);
          }
          section(sect) {
            if (sect.type === 'continuous' || sect.type === 'nextColumn') { this.columns(this.cur, sect); return; }
            if (this.cur.fresh) { this.style(this.cur, sect); this.cur.firstOfSect = true; }
            else this.newPage(sect, true);
          }
        }

        Object.assign(DocxDoc.prototype, {
          parseSect(sp) {
            const s = { pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, hdr: 851, ftr: 992, cols: 1, colSp: 425,
              type: 'nextPage', titlePg: false, vertical: false, grid: null, headers: {}, footers: {}, pgStart: null };
            if (!sp) return s;
            const pz = kid(sp, 'pgSz');
            if (pz) { s.pgW = num(at(pz, 'w'), s.pgW); s.pgH = num(at(pz, 'h'), s.pgH); }
            const pm = kid(sp, 'pgMar');
            if (pm) {
              s.mT = Math.abs(num(at(pm, 'top'), s.mT)); s.mB = Math.abs(num(at(pm, 'bottom'), s.mB));
              s.mL = num(at(pm, 'left') ?? at(pm, 'start'), s.mL); s.mR = num(at(pm, 'right') ?? at(pm, 'end'), s.mR);
              s.hdr = num(at(pm, 'header'), s.hdr); s.ftr = num(at(pm, 'footer'), s.ftr);
            }
            const cl = kid(sp, 'cols');
            if (cl) { s.cols = Math.max(1, Math.min(6, num(at(cl, 'num'), 1))); s.colSp = num(at(cl, 'space'), 425); }
            const ty = kid(sp, 'type');
            if (ty) s.type = at(ty, 'val') || 'nextPage';
            s.titlePg = !!onOff(kid(sp, 'titlePg'));
            const td = kid(sp, 'textDirection');
            if (td && /tbRl|tbV/.test(at(td, 'val') || '')) s.vertical = true;
            const dg = kid(sp, 'docGrid');
            if (dg) s.grid = { type: at(dg, 'type') || 'default', pitch: num(at(dg, 'linePitch'), 360) / TW };
            for (const r of kids(sp, 'headerReference')) s.headers[at(r, 'type') || 'default'] = rid(r);
            for (const r of kids(sp, 'footerReference')) s.footers[at(r, 'type') || 'default'] = rid(r);
            const pn = kid(sp, 'pgNumType');
            if (pn && at(pn, 'start') !== null) s.pgStart = num(at(pn, 'start'), 1);
            return s;
          },
          // 内容コントロール (sdt) などの入れ物をほどいて、段落と表の並びにする
          flatten(el, out) {
            for (const c of kids(el)) {
              switch (c.localName) {
                case 'p': case 'tbl': out.push(c); break;
                case 'sdt': this.flatten(kid(c, 'sdtContent'), out); break;
                case 'customXml': case 'ins': case 'moveTo': this.flatten(c, out); break;
                case 'AlternateContent': this.flatten(kid(c, 'Choice') || kid(c, 'Fallback'), out); break;
              }
            }
            return out;
          },

          async render(host, opts) {
            this.tabItems = [];
            this.noteCount = { fn: 0, en: 0 };
            this.endList = [];
            const body = all(this.doc, 'body')[0];
            if (!body) throw new OfficeError('文書の本文が見つかりませんでした。');
            const blocks = this.flatten(body, []);
            const sects = [];
            for (const b of blocks) if (b.localName === 'p') { const sp = path(b, 'pPr', 'sectPr'); if (sp) sects.push(this.parseSect(sp)); }
            sects.push(this.parseSect(kid(body, 'sectPr')));
            // ヘッダー・フッターの指定が無いセクションは、前のセクションのものを使う
            for (let i = 1; i < sects.length; i++) {
              for (const t of ['default', 'first', 'even']) {
                if (!sects[i].headers[t] && sects[i - 1].headers[t]) sects[i].headers[t] = sects[i - 1].headers[t];
                if (!sects[i].footers[t] && sects[i - 1].footers[t]) sects[i].footers[t] = sects[i - 1].footers[t];
              }
            }
            this.sects = sects;
            const flow = new PageFlow(host);
            flow.newPage(sects[0], true);
            const ctx = { rels: this.rels, sect: sects[0], allowBreaks: true, lrpb: opts.lrpb !== false, fld: [], flow,
              pageEl: () => flow.cur.el, stale: opts.stale, prev: null };
            let si = 0, n = 0;
            for (const b of blocks) {
              if (opts.stale && opts.stale()) return;
              if (b.localName === 'p') await this.renderPara(b, ctx, flow);
              else { flow.append(await this.renderTable(b, ctx), true); ctx.prev = null; }
              if (b.localName === 'p' && path(b, 'pPr', 'sectPr')) {
                si++;
                const ns = sects[Math.min(si, sects.length - 1)];
                ctx.sect = ns;
                flow.section(ns);
              }
              if (++n % 30 === 0) await new Promise(r => setTimeout(r, 0));
            }
            // 用紙の終わりが空 (最後の改ページの後ろに何も無い) なら、その用紙は出さない
            if (flow.pages.length > 1 && flow.cur.fresh && !flow.cur.body.textContent.trim() && !flow.cur.body.querySelector('img,svg')) {
              flow.cur.el.remove();
              flow.pages.pop();
              flow.cur = flow.pages[flow.pages.length - 1];
            }
            if (opts.stale && opts.stale()) return;
            for (const pg of flow.pages) await this.renderNotes(pg.notes, pg.el, 'fn');
            if (this.endList.length) await this.renderNotes(this.endList, flow.cur.el, 'en');
            await this.renderHeaders(flow.pages);
            this.pages = flow.pages;
            this.layoutTabs();
          },

          async renderBlocks(nodes, ctx) {
            const blocks = [];
            for (const n of nodes) {
              if (n.localName === 'p' || n.localName === 'tbl') blocks.push(n);
              else if (['sdt', 'customXml', 'AlternateContent', 'ins'].includes(n.localName)) {
                const tmp = [];
                this.flatten(n.localName === 'sdt' ? kid(n, 'sdtContent') : (n.localName === 'AlternateContent' ? (kid(n, 'Choice') || kid(n, 'Fallback')) : n), tmp);
                blocks.push(...tmp);
              }
            }
            for (const b of blocks) {
              if (b.localName === 'p') await this.renderPara(b, ctx, ctx.flow);
              else ctx.flow.append(await this.renderTable(b, ctx), true);
            }
          },

          // ---- 段落 ---------------------------------------------------------------------------------
          paraProps(pPr, ctx) {
            const sid = at(kid(pPr, 'pStyle'), 'val') || this.defParaStyle;
            const isDef = sid === this.defParaStyle;
            // 表のスタイルは「標準」段落スタイルより強く、他の段落スタイルより弱い (Word と同じ)
            let P = isDef ? Object.assign({}, this.defP, this.styleP(sid), ctx.tblP || {}) : Object.assign({}, this.defP, ctx.tblP || {}, this.styleP(sid));
            const dir = readPPr(pPr, {});
            const numId = dir.numId !== undefined ? dir.numId : P.numId;
            const ilvl = dir.ilvl !== undefined ? dir.ilvl : (P.ilvl || 0);
            let numInfo = null;
            if (numId && numId !== '0') {
              const L = this.lvlOf(numId, ilvl);
              if (L) {
                if (L.lvl.pPr) P = readPPr(L.lvl.pPr, P);
                numInfo = { numId, ilvl, lvl: L.lvl };
              }
            }
            P = readPPr(pPr, P);
            const baseR = isDef ? Object.assign({}, this.defR, this.styleR(sid), ctx.tblR || {}) : Object.assign({}, this.defR, ctx.tblR || {}, this.styleR(sid));
            return { sid, P, baseR, numInfo };
          },
          charPt() {
            if (this._charPt === undefined) this._charPt = this.szOf(Object.assign({}, this.defR, this.styleR(this.defParaStyle)));
            return this._charPt;
          },
          applyP(el, P, markR, ctx) {
            const st = el.style;
            const sz = this.szOf(markR);
            const fonts = this.fontsOf(markR);
            st.fontSize = sz + 'pt';
            st.fontFamily = fontStack([fonts[0], fonts[1]]);
            st.lineHeight = this.lineHeight(sz, P, ctx.sect, fonts).toFixed(2) + 'pt';
            const jc = P.jc;
            if (jc) {
              const a = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify',
                thaiDistribute: 'justify', lowKashida: 'justify', mediumKashida: 'justify', highKashida: 'justify' }[jc];
              if (a) st.textAlign = a;
              if (jc === 'distribute') st.textAlignLast = 'justify';
            }
            const cp = this.charPt();
            const indL = P.indLC ? P.indLC / 100 * cp : (P.indL || 0) / TW;
            const indR = P.indRC ? P.indRC / 100 * cp : (P.indR || 0) / TW;
            const indF = P.indFC ? P.indFC / 100 * cp : (P.indF || 0) / TW;
            if (indL) st.marginLeft = indL + 'pt';
            if (indR) st.marginRight = indR + 'pt';
            if (indF) st.textIndent = indF + 'pt';
            const g = ctx.sect && ctx.sect.grid && ctx.sect.grid.type !== 'default' ? ctx.sect.grid.pitch : 12;
            let b = P.autoB ? 14 : (P.spBL ? P.spBL / 100 * g : (P.spB || 0) / TW);
            let a = P.autoA ? 14 : (P.spAL ? P.spAL / 100 * g : (P.spA || 0) / TW);
            if (b) st.paddingTop = b + 'pt';
            if (a) st.paddingBottom = a + 'pt';
            if (P.shd) st.backgroundColor = P.shd;
            if (P.bdr) {
              for (const [k, side] of [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']]) {
                const bd = P.bdr[k];
                if (bd && !bd.none) {
                  st['border' + side] = wBorderCss(bd);
                  st['padding' + side] = ((side === 'Top' ? b : side === 'Bottom' ? a : 0) + (bd.space || 0)) + 'pt';
                }
              }
            }
            st.tabSize = (this.defTab / TW) + 'pt';
            return { indL };
          },
          async renderPara(p, ctx, flow) {
            const pPr = kid(p, 'pPr');
            const { sid, P, baseR, numInfo } = this.paraProps(pPr, ctx);
            const markR = readRPr(kid(pPr, 'rPr'), baseR);
            if (P.pbb && ctx.allowBreaks && flow.breakPage) flow.breakPage();
            const el = h('p', 'ofd-p');
            const geo = this.applyP(el, P, markR, ctx);
            // 前の段落と同じスタイルなら間隔を詰める (contextualSpacing)
            if (P.ctxSp && ctx.prev && ctx.prev.sid === sid) {
              el.style.paddingTop = '0';
              if (ctx.prev.ctxSp) ctx.prev.el.style.paddingBottom = '0';
            }
            const pb = {
              p: el, stack: [el], P, geo, hasContent: false, lastSpan: null, lastCss: null, split: false,
              get cur() { return this.stack[this.stack.length - 1]; },
              push(e) { this.cur.appendChild(e); this.stack.push(e); this.lastSpan = null; },
              pop() { if (this.stack.length > 1) this.stack.pop(); this.lastSpan = null; },
              add(node, content = true) { this.cur.appendChild(node); if (content) this.hasContent = true; this.lastSpan = null; }
            };
            pb.splitPage = async () => {
              if (!ctx.allowBreaks || !flow.breakPage) { pb.add(h('br')); return; }
              if (!pb.hasContent) { flow.breakPage(); return; }
              flow.append(pb.p, true);
              flow.breakPage();
              const np = pb.p.cloneNode(false);
              np.style.textIndent = '0';
              np.style.paddingTop = '0';
              const ns = [np];
              for (let i = 1; i < pb.stack.length; i++) { const c = pb.stack[i].cloneNode(false); ns[ns.length - 1].appendChild(c); ns.push(c); }
              pb.p = np;
              pb.stack = ns;
              pb.hasContent = false;
              pb.lastSpan = null;
              pb.split = true;
            };
            // 番号・記号
            if (numInfo) {
              const nt = this.nextNumber(numInfo.numId, numInfo.ilvl);
              if (nt && nt.text) {
                const nr = readRPr(nt.lvl.rPr, Object.assign({}, markR, { u: null, hl: null, shd: null }));
                const s = h('span', 'ofd-num', nt.text);
                s.style.cssText = this.runCss(nr, P, ctx);
                const indF = P.indFC ? P.indFC / 100 * this.charPt() : (P.indF || 0) / TW;
                if (nt.lvl.suff === 'tab') {
                  if (indF < 0) { s.style.display = 'inline-block'; s.style.minWidth = (-indF) + 'pt'; s.style.textIndent = '0'; }
                  else s.textContent = nt.text + '\t';
                } else if (nt.lvl.suff === 'space') s.textContent = nt.text + ' ';
                el.appendChild(s);
              }
            }
            ctx.pb = pb;
            await this.renderInline(p, pb, ctx, baseR);
            if (pb.hasContent || !pb.split) {
              if (!pb.hasContent) {
                const z = h('span', null, '​');
                z.style.cssText = this.runCss(markR, P, ctx);
                pb.p.appendChild(z);
              }
              flow.append(pb.p, pb.hasContent || !pb.split);
            }
            ctx.prev = { el: pb.p, sid, ctxSp: !!P.ctxSp };
          },
          runBase(R0, rPr) {
            const rs = at(kid(rPr, 'rStyle'), 'val');
            return rs ? Object.assign({}, R0, this.styleR(rs)) : R0;
          },
          async renderInline(parent, pb, ctx, R0) {
            for (const c of kids(parent)) {
              switch (c.localName) {
                case 'r': await this.renderRun(c, pb, ctx, R0); break;
                case 'hyperlink': {
                  const r = rid(c);
                  const rel = r ? ctx.rels.get(r) : null;
                  const url = rel && rel.external ? safeUrl(rel.target) : null;
                  const anchor = at(c, 'anchor');
                  if (!url && !anchor) { await this.renderInline(c, pb, ctx, R0); break; }
                  const a = h('a', 'ofd-a');
                  if (url) { a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; } else { a.href = '#'; a.dataset.anchor = anchor; }
                  pb.push(a);
                  await this.renderInline(c, pb, ctx, R0);
                  pb.pop();
                  break;
                }
                case 'fldSimple': {
                  const instr = at(c, 'instr') || '';
                  const kind = fieldKind(instr);
                  if ((kind === 'PAGE' || kind === 'NUMPAGES' || kind === 'SECTIONPAGES') && ctx.pageNum !== undefined) {
                    const r1 = kids(c, 'r')[0];
                    const rPr = kid(r1, 'rPr');
                    this.text(pb, this.fieldValue(kind, ctx), readRPr(rPr, this.runBase(R0, rPr)), ctx);
                    break;
                  }
                  await this.renderInline(c, pb, ctx, R0);
                  break;
                }
                case 'ins': case 'moveTo': case 'smartTag': case 'customXml': case 'dir': case 'bdo':
                  await this.renderInline(c, pb, ctx, R0); break;
                case 'sdt': await this.renderInline(kid(c, 'sdtContent'), pb, ctx, R0); break;
                case 'AlternateContent': await this.renderInline(kid(c, 'Choice') || kid(c, 'Fallback'), pb, ctx, R0); break;
                case 'bookmarkStart': {
                  const nm = at(c, 'name');
                  if (nm && nm !== '_GoBack') { const s = h('span', 'ofd-bm'); s.dataset.bm = nm; pb.add(s, false); }
                  break;
                }
                case 'oMath': case 'oMathPara': {
                  const t = all(c, 't').map(x => x.textContent).join('');
                  if (t) this.text(pb, t, Object.assign({}, R0, { i: true, fA: 'Cambria Math' }), ctx);
                  break;
                }
              }
            }
          },
          fieldValue(kind, ctx) {
            if (kind === 'PAGE') return String(ctx.pageNum !== undefined ? ctx.pageNum : '');
            return String(ctx.numPages !== undefined ? ctx.numPages : '');
          },
          inHiddenField(ctx) {
            return ctx.fld.some(f => f.phase === 'instr' || f.skip);
          },
          fieldStart(top, pb, ctx) {
            if (ctx.fld.some(f => f !== top && (f.phase === 'instr' || f.skip))) return;
            const kind = fieldKind(top.instr);
            if ((kind === 'PAGE' || kind === 'NUMPAGES' || kind === 'SECTIONPAGES') && ctx.pageNum !== undefined) {
              this.text(pb, this.fieldValue(kind, ctx), top.R, ctx);
              top.skip = true;
            } else if (kind === 'HYPERLINK') {
              const m = /HYPERLINK\s+(?:\\[a-z]\s+)*"([^"]+)"/i.exec(top.instr);
              const url = safeUrl(m && m[1]);
              if (url) {
                const a = h('a', 'ofd-a');
                a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
                pb.push(a);
                top.pushed = pb;
              }
            }
          },
          async renderRun(r, pb, ctx, R0) {
            const rPr = kid(r, 'rPr');
            const R = readRPr(rPr, this.runBase(R0, rPr));
            const fld = ctx.fld;
            for (const c of kids(r)) {
              const n = c.localName;
              if (n === 'rPr') continue;
              if (n === 'fldChar') {
                const t = at(c, 'fldCharType');
                if (t === 'begin') fld.push({ instr: '', phase: 'instr', R });
                else if (t === 'separate') {
                  const top = fld[fld.length - 1];
                  if (top && top.phase === 'instr') { top.phase = 'result'; this.fieldStart(top, pb, ctx); }
                } else if (t === 'end') {
                  const top = fld.pop();
                  if (top && top.phase === 'instr') { top.phase = 'result'; this.fieldStart(top, pb, ctx); }
                  if (top && top.pushed === pb) pb.pop();
                }
                continue;
              }
              if (n === 'instrText') {
                const top = fld[fld.length - 1];
                if (top && top.phase === 'instr') top.instr += c.textContent;
                continue;
              }
              if (fld.length && this.inHiddenField(ctx)) continue;
              if (R.vanish && n !== 'lastRenderedPageBreak') continue;
              switch (n) {
                case 't': this.text(pb, c.textContent, R, ctx); break;
                case 'tab': case 'ptab': this.tab(pb, R, ctx); break;
                case 'br': if (at(c, 'type') === 'page') await pb.splitPage(); else pb.add(h('br')); break;
                case 'cr': pb.add(h('br')); break;
                case 'lastRenderedPageBreak': if (ctx.lrpb) await pb.splitPage(); break;
                case 'noBreakHyphen': this.text(pb, '‑', R, ctx); break;
                case 'softHyphen': this.text(pb, '­', R, ctx); break;
                case 'sym': this.text(pb, mapSymbol(at(c, 'font'), parseInt(at(c, 'char') || '0', 16)), R, ctx); break;
                case 'drawing': await this.drawing(c, pb, ctx); break;
                case 'pict': case 'object': await this.vml(c, pb, ctx); break;
                case 'AlternateContent': {
                  const ch = kid(c, 'Choice');
                  const d = ch ? kids(ch).find(k => k.localName === 'drawing') : null;
                  if (d) await this.drawing(d, pb, ctx);
                  else {
                    const fb = kid(c, 'Fallback');
                    for (const k of kids(fb)) if (k.localName === 'pict' || k.localName === 'object') await this.vml(k, pb, ctx);
                  }
                  break;
                }
                case 'footnoteReference': case 'endnoteReference': this.noteRef(c, pb, ctx, R, n === 'footnoteReference' ? 'fn' : 'en'); break;
                case 'footnoteRef': case 'endnoteRef':
                  if (ctx.noteNum) this.text(pb, String(ctx.noteNum), Object.assign({}, R, { va: 'superscript' }), ctx);
                  break;
                case 'ruby': this.ruby(c, pb, ctx, R0); break;
                case 'pgNum': if (ctx.pageNum !== undefined) this.text(pb, String(ctx.pageNum), R, ctx); break;
                case 'separator': case 'continuationSeparator': pb.add(h('span', 'ofd-fnsep'), false); break;
              }
            }
          },
          text(pb, s, R, ctx) {
            if (!s) return;
            if (R._css === undefined) R._css = this.runCss(R, pb.P, ctx);
            const css = R._css;
            if (pb.lastSpan && pb.lastSpan.parentNode === pb.cur && pb.lastCss === css) {
              pb.lastSpan.appendChild(document.createTextNode(s));
            } else {
              const sp = h('span', null, s);
              sp.style.cssText = css;
              pb.cur.appendChild(sp);
              pb.lastSpan = sp;
              pb.lastCss = css;
            }
            pb.hasContent = true;
          },
          // タブ: 位置の指定 (タブ位置) がある段落だけ、後で幅を測って合わせる
          tab(pb, R, ctx) {
            if (pb.P.tabs && pb.P.tabs.size) {
              const t = h('span', 'ofd-tab');
              t.style.cssText = R._css !== undefined ? R._css : (R._css = this.runCss(R, pb.P, ctx));
              pb.add(t);
              this.tabItems.push({ span: t, P: pb.P });
            } else this.text(pb, '\t', R, ctx);
          },
          ruby(c, pb, ctx, R0) {
            const base = kid(c, 'rubyBase'), rt = kid(c, 'rt');
            const r1 = all(base, 'r')[0];
            const rPr = kid(r1, 'rPr');
            const R = readRPr(rPr, this.runBase(R0, rPr));
            const rb = h('ruby');
            rb.style.cssText = this.runCss(R, pb.P, ctx);
            rb.appendChild(document.createTextNode(all(base, 't').map(x => x.textContent).join('')));
            const rtE = h('rt', null, all(rt, 't').map(x => x.textContent).join(''));
            rb.appendChild(rtE);
            pb.add(rb);
          },
          noteRef(c, pb, ctx, R, kind) {
            const id = at(c, 'id');
            const n = ++this.noteCount[kind];
            const s = h('sup', 'ofd-noteref', kind === 'en' ? roman(n).toLowerCase() : String(n));
            s.style.fontSize = (this.szOf(R) * 0.65) + 'pt';
            pb.add(s);
            if (kind === 'en') this.endList.push({ kind, id, n });
            else if (ctx.flow && ctx.flow.cur) ctx.flow.cur.notes.push({ kind, id, n });
          },
          async renderNotes(list, pageEl, kind) {
            if (!list.length) return;
            const box = h('div', 'ofd-notes');
            box.appendChild(h('div', 'ofd-notes-sep'));
            // 【修正 0.185】写しを回す。脚注の中に脚注の参照があると、回しているうちに
            // 一覧 (endList) が伸び続け、自分を参照する文末脚注では止まらなかった。
            for (const it of list.slice()) {
              const el = this.notes[it.kind].get(it.id);
              if (!el) continue;
              const ctx = { rels: this.notes[it.kind + 'Rels'] || this.rels, sect: this.sects[0], allowBreaks: false, fld: [], flow: simpleFlow(box),
                pageEl: () => pageEl, noteNum: it.kind === 'en' ? roman(it.n).toLowerCase() : it.n, prev: null };
              await this.renderBlocks(kids(el), ctx);
            }
            pageEl.appendChild(box);
          },

          // ---- ヘッダー・フッター ------------------------------------------------------------------------
          async partDoc(rId) {
            const rel = rId ? this.rels.get(rId) : null;
            if (!rel || rel.external) return null;
            if (this.partCache.has(rel.target)) return this.partCache.get(rel.target);
            const doc = await this.z.xml(rel.target);
            const r = doc ? { doc, rels: await readRels(this.z, rel.target) } : null;
            this.partCache.set(rel.target, r);
            return r;
          },
          async renderHeaders(pages) {
            let num = 0;
            for (const pg of pages) {
              if (pg.firstOfSect && pg.sect.pgStart !== null) num = pg.sect.pgStart - 1;
              pg.num = ++num;
            }
            for (const pg of pages) {
              const s = pg.sect;
              const kind = (s.titlePg && pg.firstOfSect) ? 'first' : (this.evenOdd && pg.num % 2 === 0 ? 'even' : 'default');
              for (const [which, refs] of [['hdr', s.headers], ['ftr', s.footers]]) {
                const part = await this.partDoc(refs[kind]);
                if (!part) continue;
                const box = h('div', 'ofd-' + which);
                box.style.left = twPx(s.mL) + 'px';
                box.style.right = twPx(s.mR) + 'px';
                if (which === 'hdr') box.style.top = twPx(s.hdr) + 'px'; else box.style.bottom = twPx(s.ftr) + 'px';
                const ctx = { rels: part.rels, sect: s, allowBreaks: false, fld: [], flow: simpleFlow(box), pageEl: () => pg.el,
                  pageNum: pg.num, numPages: pages.length, prev: null };
                await this.renderBlocks(kids(part.doc.documentElement), ctx);
                pg.el.appendChild(box);
              }
            }
          },

          // ---- 表 -----------------------------------------------------------------------------------
          async renderTable(tbl, ctx) {
            const tblPr = kid(tbl, 'tblPr');
            const sid = at(kid(tblPr, 'tblStyle'), 'val') || this.defTableStyle;
            const T = this.styleT(sid) || { tblPr: [], tcPr: [], pPr: {}, rPr: {}, cond: new Map() };
            const tp = { borders: {}, mar: { top: 0, bottom: 0, left: 108, right: 108 }, jc: null, ind: 0, w: null, layout: null };
            const side = (n) => ({ start: 'left', end: 'right' }[n] || n);
            const readTblPr = (el) => {
              if (!el) return;
              for (const k of kids(kid(el, 'tblBorders'))) tp.borders[side(k.localName)] = readBorder(k);
              for (const k of kids(kid(el, 'tblCellMar'))) tp.mar[side(k.localName)] = num(at(k, 'w'), 0);
              const j = kid(el, 'jc'); if (j) tp.jc = at(j, 'val');
              const ind = kid(el, 'tblInd'); if (ind) tp.ind = num(at(ind, 'w'), 0);
              const tw = kid(el, 'tblW'); if (tw) tp.w = { w: num(at(tw, 'w'), 0), type: at(tw, 'type') };
              const lay = kid(el, 'tblLayout'); if (lay) tp.layout = at(lay, 'type');
            };
            T.tblPr.forEach(readTblPr);
            readTblPr(tblPr);
            const lk = kid(tblPr, 'tblLook');
            const lv = lk ? parseInt(at(lk, 'val') || '0', 16) || 0 : 0x04A0;
            const flag = (name, bit) => lk && at(lk, name) !== null ? at(lk, name) === '1' : !!(lv & bit);
            const look = { firstRow: flag('firstRow', 0x20), lastRow: flag('lastRow', 0x40), firstCol: flag('firstColumn', 0x80),
              lastCol: flag('lastColumn', 0x100), noH: flag('noHBand', 0x200), noV: flag('noVBand', 0x400) };
            const grid = kids(kid(tbl, 'tblGrid'), 'gridCol').map(g => num(at(g, 'w'), 0));
            const nGrid = grid.length;
            // 行と、各セルの開始列 (グリッド上)
            const rows = [];
            const rowEls = [];
            const flatRows = (el) => { for (const c of kids(el)) { if (c.localName === 'tr') rowEls.push(c); else if (c.localName === 'sdt') flatRows(kid(c, 'sdtContent')); else if (c.localName === 'customXml') flatRows(c); } };
            flatRows(tbl);
            for (const tr of rowEls) {
              const trPr = kid(tr, 'trPr');
              const before = num(at(kid(trPr, 'gridBefore'), 'val'), 0), after = num(at(kid(trPr, 'gridAfter'), 'val'), 0);
              const cells = [];
              let g = before;
              const tcs = [];
              const flatCells = (el) => { for (const c of kids(el)) { if (c.localName === 'tc') tcs.push(c); else if (c.localName === 'sdt') flatCells(kid(c, 'sdtContent')); else if (c.localName === 'customXml') flatCells(c); } };
              flatCells(tr);
              for (const tc of tcs) {
                const tcPr = kid(tc, 'tcPr');
                const span = Math.max(1, num(at(kid(tcPr, 'gridSpan'), 'val'), 1));
                const vm = kid(tcPr, 'vMerge');
                cells.push({ tc, tcPr, g, span, vm: vm ? (at(vm, 'val') === 'restart' ? 'restart' : 'cont') : null, rs: 1 });
                g += span;
              }
              rows.push({ tr, trPr, before, after, cells, end: g });
            }
            // 縦の結合
            for (let r = 0; r < rows.length; r++) {
              for (const c of rows[r].cells) {
                if (c.vm !== 'restart') continue;
                for (let k = r + 1; k < rows.length; k++) {
                  const d = rows[k].cells.find(x => x.g === c.g);
                  if (d && d.vm === 'cont') { c.rs++; d.hidden = true; } else break;
                }
              }
            }
            const table = h('table', 'ofd-tbl');
            const sumTw = grid.reduce((s, v) => s + v, 0);
            if (sumTw > 0) {
              table.style.width = twPx(sumTw) + 'px';
              const cg = h('colgroup');
              for (const w of grid) { const col = h('col'); col.style.width = twPx(w) + 'px'; cg.appendChild(col); }
              table.appendChild(cg);
            } else if (tp.w && tp.w.type === 'pct') table.style.width = (tp.w.w / 50) + '%';
            if (tp.jc === 'center') { table.style.marginLeft = 'auto'; table.style.marginRight = 'auto'; }
            else if (tp.jc === 'right' || tp.jc === 'end') table.style.marginLeft = 'auto';
            else if (tp.ind) table.style.marginLeft = twPx(tp.ind - tp.mar.left) + 'px';
            const tbody = h('tbody');
            const nRows = rows.length;
            let gEnd = nGrid;   // 【修正 0.185】引数に広げると、行がとても多い表で呼び出しの上限を超えた
            for (const r of rows) if (r.end > gEnd) gEnd = r.end;
            for (let ri = 0; ri < nRows; ri++) {
              const row = rows[ri];
              const tr = h('tr');
              const th = kid(row.trPr, 'trHeight');
              if (th) {
                const v = num(at(th, 'val'), 0);
                if (v) tr.style.height = twPx(v) + 'px';
                if (at(th, 'hRule') === 'exact') tr.classList.add('ofd-exact');
              }
              if (row.before) { const td = h('td', 'ofd-gap'); td.colSpan = row.before; tr.appendChild(td); }
              for (const cell of row.cells) {
                if (cell.hidden) continue;
                const td = h('td');
                if (cell.span > 1) td.colSpan = cell.span;
                if (cell.rs > 1) td.rowSpan = cell.rs;
                // 条件付きの書式 (見出し行・縞模様・先頭列…)
                const conds = ['wholeTable'];
                const lastRi = ri + cell.rs - 1;
                const bodyRi = ri - (look.firstRow ? 1 : 0);
                if (!look.noV) conds.push(cell.g % 2 === (look.firstCol ? 1 : 0) ? 'band1Vert' : 'band2Vert');
                if (!look.noH && bodyRi >= 0) conds.push(bodyRi % 2 === 0 ? 'band1Horz' : 'band2Horz');
                if (look.firstCol && cell.g === 0) conds.push('firstCol');
                if (look.lastCol && cell.g + cell.span >= gEnd) conds.push('lastCol');
                if (look.firstRow && ri === 0) conds.push('firstRow');
                if (look.lastRow && lastRi === nRows - 1) conds.push('lastRow');
                let cP = Object.assign({}, T.pPr), cR = Object.assign({}, T.rPr);
                const tcPrs = T.tcPr.slice();
                const cb = Object.assign({}, tp.borders);
                for (const k of conds) {
                  const cd = T.cond.get(k);
                  if (!cd) continue;
                  cP = Object.assign(cP, cd.pPr);
                  cR = Object.assign(cR, cd.rPr);
                  tcPrs.push(...cd.tcPr);
                  for (const tpr of cd.tblPr) for (const b of kids(kid(tpr, 'tblBorders'))) cb[side(b.localName)] = readBorder(b);
                }
                if (cell.tcPr) tcPrs.push(cell.tcPr);
                // セルの設定 (塗り・罫線・余白・縦位置・文字の向き)
                const tb = {};
                let shd = null, va = null, dirV = null, mar = Object.assign({}, tp.mar);
                for (const e of tcPrs) {
                  for (const b of kids(kid(e, 'tcBorders'))) tb[side(b.localName)] = readBorder(b);
                  const s = kid(e, 'shd');
                  if (s) { const f = at(s, 'fill'); shd = f && f !== 'auto' ? hex6(f) : null; }
                  const v = kid(e, 'vAlign'); if (v) va = at(v, 'val');
                  const d = kid(e, 'textDirection'); if (d) dirV = at(d, 'val');
                  for (const m of kids(kid(e, 'tcMar'))) mar[side(m.localName)] = num(at(m, 'w'), 0);
                }
                const edge = (name, outer, inner, isOuter) => {
                  const b = tb[name] || (isOuter ? cb[outer] : cb[inner]);
                  return b ? wBorderCss(b) : 'none';
                };
                td.style.borderTop = edge('top', 'top', 'insideH', ri === 0);
                td.style.borderBottom = edge('bottom', 'bottom', 'insideH', lastRi === nRows - 1);
                td.style.borderLeft = edge('left', 'left', 'insideV', cell.g === 0);
                td.style.borderRight = edge('right', 'right', 'insideV', cell.g + cell.span >= gEnd);
                if (shd) td.style.backgroundColor = shd;
                if (va) td.style.verticalAlign = va === 'center' ? 'middle' : (va === 'bottom' ? 'bottom' : 'top');
                td.style.padding = twPx(mar.top) + 'px ' + twPx(mar.right) + 'px ' + twPx(mar.bottom) + 'px ' + twPx(mar.left) + 'px';
                let host = td;
                if (dirV && /tbRl|tbV|tb/.test(dirV)) td.style.writingMode = 'vertical-rl';
                else if (dirV && /btLr/.test(dirV)) {
                  td.style.writingMode = 'vertical-rl';
                  host = h('div', 'ofd-btlr');
                  td.appendChild(host);
                }
                const sub = Object.assign({}, ctx, { tblP: cP, tblR: cR, allowBreaks: false, inTable: true, flow: simpleFlow(host), prev: null });
                await this.renderBlocks(kids(cell.tc), sub);
                tr.appendChild(td);
              }
              if (row.after) { const td = h('td', 'ofd-gap'); td.colSpan = row.after; tr.appendChild(td); }
              tbody.appendChild(tr);
            }
            table.appendChild(tbody);
            return table;
          },

          // ---- 図 (DrawingML) ------------------------------------------------------------------------
          dctx(ctx) {
            return { theme: this.theme, rels: ctx.rels, media: this.media, z: this.z, defaultSz: 10.5,
              defaultFont: this.theme.fonts.minorEa, renderTxbx: (host, content) => this.renderTxbx(host, content, ctx) };
          },
          renderTxbx(host, content, ctx) {
            if (!content) return;
            const sub = Object.assign({}, ctx, { allowBreaks: false, inShape: true, flow: simpleFlow(host), prev: null, tblP: null, tblR: null });
            return this.renderBlocks(kids(content), sub);
          },
          async drawing(dr, pb, ctx) {
            const inl = kid(dr, 'inline'), anc = kid(dr, 'anchor');
            const el = inl || anc;
            if (!el) return;
            const ext = kid(el, 'extent');
            const w = num(at(ext, 'cx'), 0) / EMU_PER_PX, hh = num(at(ext, 'cy'), 0) / EMU_PER_PX;
            const gd = path(el, 'graphic', 'graphicData');
            const node = kids(gd)[0];
            if (!node) return;
            const dctx = this.dctx(ctx);
            let shape;
            if (node.localName === 'chart') {
              shape = h('div', 'oc-shape oc-frame');
              shape.appendChild(await Dml.chartBox(rid(node), dctx));
            } else if (node.localName === 'relIds') {
              shape = h('div', 'oc-shape oc-frame');
              shape.appendChild(await Dml.diagramBox(node, { x: 0, y: 0, w, h: hh }, dctx));
            } else shape = await Dml.render(node, { x: 0, y: 0, w, h: hh }, dctx);
            if (!shape) return;
            shape.style.left = '0';
            shape.style.top = '0';
            shape.style.width = w + 'px';
            shape.style.height = hh + 'px';
            if (inl) {
              const box = h('span', 'ofd-inl');
              box.style.width = w + 'px';
              box.style.height = hh + 'px';
              box.appendChild(shape);
              pb.add(box);
              return;
            }
            const posH = kid(anc, 'positionH'), posV = kid(anc, 'positionV');
            const off = (p) => kid(p, 'posOffset') ? num(text(kid(p, 'posOffset')), 0) / EMU_PER_PX : null;
            const wrapEl = kids(anc).find(k => /^wrap/.test(k.localName));
            const wrapName = wrapEl ? wrapEl.localName : 'wrapNone';
            const sp = at(anc, 'simplePos') === '1' ? kid(anc, 'simplePos') : null;
            const spec = {
              rH: sp ? 'page' : (at(posH, 'relativeFrom') || 'column'), offH: sp ? num(at(sp, 'x'), 0) / EMU_PER_PX : off(posH), alH: text(kid(posH, 'align')).trim() || null,
              rV: sp ? 'page' : (at(posV, 'relativeFrom') || 'paragraph'), offV: sp ? num(at(sp, 'y'), 0) / EMU_PER_PX : off(posV), alV: text(kid(posV, 'align')).trim() || null,
              wrap: wrapName === 'wrapTopAndBottom' ? 'topBottom' : (wrapName === 'wrapNone' ? 'none' : 'square'),
              behind: at(anc, 'behindDoc') === '1' || at(anc, 'behindDoc') === 'true',
              dist: { l: num(at(anc, 'distL'), 0) / EMU_PER_PX, r: num(at(anc, 'distR'), 0) / EMU_PER_PX, t: num(at(anc, 'distT'), 0) / EMU_PER_PX, b: num(at(anc, 'distB'), 0) / EMU_PER_PX }
            };
            this.placeFloat(spec, shape, w, hh, pb, ctx);
          },
          // 浮動する図 (アンカー) を置く。
          //   文字列の折り返し「上下」→ 段落の先頭にブロックとして
          //   「四角・外周・内部」→ float で左右に寄せる
          //   「前面・背面」→ 用紙または段落を基準に絶対位置で重ねる
          placeFloat(spec, shape, w, hh, pb, ctx) {
            const s = ctx.sect;
            const pgW = twPx(s.pgW), pgH = twPx(s.pgH), mL = twPx(s.mL), mR = twPx(s.mR), mT = twPx(s.mT), mB = twPx(s.mB);
            const colW = pgW - mL - mR;
            let refL, refW;
            switch (spec.rH) {
              case 'page': refL = 0; refW = pgW; break;
              case 'leftMargin': case 'insideMargin': refL = 0; refW = mL; break;
              case 'rightMargin': case 'outsideMargin': refL = pgW - mR; refW = mR; break;
              default: refL = mL; refW = colW;
            }
            let x = spec.offH !== null ? refL + spec.offH :
              (spec.alH === 'center' ? refL + (refW - w) / 2 : (spec.alH === 'right' || spec.alH === 'outside' ? refL + refW - w : refL));
            const pLeft = mL + ptToPx(pb.geo ? pb.geo.indL : 0);
            const holder = h('span', 'ofd-anc');
            holder.style.width = w + 'px';
            holder.style.height = hh + 'px';
            holder.appendChild(shape);
            const inBox = ctx.inTable || ctx.inShape;
            if (inBox) x = (spec.offH || 0) + pLeft;
            const vPara = !['page', 'margin', 'topMargin', 'bottomMargin', 'insideMargin', 'outsideMargin'].includes(spec.rV) || inBox;
            if (spec.wrap === 'topBottom') {
              holder.classList.add('ofd-anc-block');
              holder.style.marginLeft = Math.max(0, x - pLeft) + 'px';
              holder.style.marginTop = (spec.dist.t + (vPara && spec.offV > 0 ? spec.offV : 0)) + 'px';
              holder.style.marginBottom = spec.dist.b + 'px';
              pb.p.insertBefore(holder, pb.p.firstChild);
              pb.hasContent = true;
              return;
            }
            if (spec.wrap === 'square') {
              const right = spec.alH === 'right' || spec.alH === 'outside' || (spec.alH !== 'left' && x + w / 2 > mL + colW / 2);
              holder.classList.add('ofd-anc-float');
              holder.style.float = right ? 'right' : 'left';
              if (right) holder.style.marginRight = Math.max(0, pgW - mR - (x + w)) + 'px';
              else holder.style.marginLeft = Math.max(0, x - pLeft) + 'px';
              holder.style[right ? 'marginLeft' : 'marginRight'] = Math.max(6, spec.dist[right ? 'l' : 'r']) + 'px';
              holder.style.marginTop = (vPara && spec.offV > 0 ? spec.offV : 0) + 'px';
              holder.style.marginBottom = spec.dist.b + 'px';
              pb.p.insertBefore(holder, pb.p.firstChild);
              pb.hasContent = true;
              return;
            }
            holder.classList.add('ofd-anc-abs');
            holder.style.zIndex = spec.behind ? '-1' : '3';
            const page = ctx.pageEl ? ctx.pageEl() : null;
            if (!vPara && page) {
              let refT, refH;
              switch (spec.rV) {
                case 'page': refT = 0; refH = pgH; break;
                case 'topMargin': refT = 0; refH = mT; break;
                case 'bottomMargin': refT = pgH - mB; refH = mB; break;
                default: refT = mT; refH = pgH - mT - mB;
              }
              const y = spec.offV !== null ? refT + spec.offV :
                (spec.alV === 'center' ? refT + (refH - hh) / 2 : (spec.alV === 'bottom' || spec.alV === 'outside' ? refT + refH - hh : refT));
              holder.style.left = x + 'px';
              holder.style.top = y + 'px';
              page.appendChild(holder);
            } else {
              pb.p.style.position = 'relative';
              holder.style.left = (x - pLeft) + 'px';
              holder.style.top = (spec.offV || 0) + 'px';
              pb.p.appendChild(holder);
            }
          },

          // ---- 図 (VML: Word 2003 までの形式から変換された文書に多い) ----------------------------------
          async vml(c, pb, ctx) {
            for (const s of kids(c)) {
              if (!['shape', 'rect', 'roundrect', 'oval', 'line', 'image', 'group', 'polyline', 'arc'].includes(s.localName)) continue;
              const st = vmlStyle(at(s, 'style'));
              const el = await this.vmlShape(s, ctx, st);
              if (!el) continue;
              const w = parseFloat(el.style.width) || 0, hh = parseFloat(el.style.height) || 0;
              if (st.position === 'absolute' && !(st['mso-position-horizontal-relative'] === 'char' && !st['mso-position-vertical-relative'])) {
                const wrap = all(s, 'wrap')[0];
                const wt = wrap ? at(wrap, 'type') : null;
                const rel = (v, d) => ({ page: 'page', margin: 'margin', text: d, char: 'character', line: 'line',
                  'left-margin-area': 'leftMargin', 'right-margin-area': 'rightMargin', 'top-margin-area': 'topMargin', 'bottom-margin-area': 'bottomMargin' }[v] || d);
                const spec = {
                  rH: rel(st['mso-position-horizontal-relative'], 'column'), offH: vmlLen(st['margin-left'] || st.left || '0'),
                  alH: st['mso-position-horizontal'] && st['mso-position-horizontal'] !== 'absolute' ? st['mso-position-horizontal'] : null,
                  rV: rel(st['mso-position-vertical-relative'], 'paragraph'), offV: vmlLen(st['margin-top'] || st.top || '0'),
                  alV: st['mso-position-vertical'] && st['mso-position-vertical'] !== 'absolute' ? st['mso-position-vertical'] : null,
                  wrap: wt === 'topAndBottom' ? 'topBottom' : (wt === 'square' || wt === 'tight' || wt === 'through' ? 'square' : 'none'),
                  behind: Number(st['z-index']) < 0, dist: { l: 0, r: 0, t: 0, b: 0 }
                };
                if (spec.alH) spec.offH = null;
                if (spec.alV) spec.offV = null;
                el.style.left = '0';
                el.style.top = '0';
                this.placeFloat(spec, el, w, hh, pb, ctx);
              } else {
                const box = h('span', 'ofd-inl');
                box.style.width = w + 'px';
                box.style.height = hh + 'px';
                el.style.left = '0';
                el.style.top = '0';
                box.appendChild(el);
                pb.add(box);
              }
            }
          },
          async vmlShape(s, ctx, st, scale) {
            const ln = s.localName;
            let w = vmlLen(st.width) || 0, hh = vmlLen(st.height) || 0;
            if (scale) { w *= scale.x; hh *= scale.y; }
            const el = h('div', 'oc-shape ofd-vml');
            if (ln === 'line') {
              const fr = (at(s, 'from') || '0,0').split(','), to = (at(s, 'to') || '0,0').split(',');
              const x1 = vmlLen(fr[0]) || 0, y1 = vmlLen(fr[1]) || 0, x2 = vmlLen(to[0]) || 0, y2 = vmlLen(to[1]) || 0;
              w = Math.max(1, Math.abs(x2 - x1)); hh = Math.max(1, Math.abs(y2 - y1));
              st['margin-left'] = (Math.min(x1, x2) * 0.75) + 'pt';
              st['margin-top'] = (Math.min(y1, y2) * 0.75) + 'pt';
              const svg = svgEl('svg', { class: 'oc-geo', width: w, height: hh, viewBox: `0 0 ${w} ${hh}` });
              svg.appendChild(svgEl('line', { x1: x1 - Math.min(x1, x2), y1: y1 - Math.min(y1, y2), x2: x2 - Math.min(x1, x2), y2: y2 - Math.min(y1, y2),
                stroke: vmlColor(at(s, 'strokecolor')) || '#000000', 'stroke-width': vmlLen(at(s, 'strokeweight') || '0.75pt') || 1 }));
              el.appendChild(svg);
            }
            el.style.width = w + 'px';
            el.style.height = hh + 'px';
            if (st.rotation) el.style.transform = 'rotate(' + parseFloat(st.rotation) + 'deg)';
            if (ln === 'group') {
              const cs = (at(s, 'coordsize') || '1000,1000').split(',').map(Number);
              const co = (at(s, 'coordorigin') || '0,0').split(',').map(Number);
              const sx = w / (cs[0] || 1), sy = hh / (cs[1] || 1);
              for (const c of kids(s)) {
                if (!['shape', 'rect', 'roundrect', 'oval', 'line', 'image', 'group', 'polyline'].includes(c.localName)) continue;
                const cst = vmlStyle(at(c, 'style'));
                const cw = (Number(parseFloat(cst.width)) || 0) * sx, ch = (Number(parseFloat(cst.height)) || 0) * sy;
                const sub = Object.assign({}, cst, { width: cw + 'px', height: ch + 'px' });
                const ce = await this.vmlShape(c, ctx, sub);
                if (!ce) continue;
                ce.style.left = ((Number(parseFloat(cst.left)) || 0) - (co[0] || 0)) * sx + 'px';
                ce.style.top = ((Number(parseFloat(cst.top)) || 0) - (co[1] || 0)) * sy + 'px';
                el.appendChild(ce);
              }
              return el;
            }
            const imd = kid(s, 'imagedata');
            if (imd) {
              const id = rid(imd) || at(imd, 'relid');
              const rel = id ? ctx.rels.get(id) : null;
              const m = rel && !rel.external ? await this.media.get(rel.target) : null;
              if (m && m.url) {
                const img = h('img');
                img.alt = '';
                img.src = m.url;
                img.draggable = false;
                img.style.width = '100%';
                img.style.height = '100%';
                el.appendChild(img);
              } else {
                const ph = imagePlaceholder(m ? m.kind : 'unknown');
                ph.style.width = '100%';
                ph.style.height = '100%';
                el.appendChild(ph);
              }
              return el;
            }
            if (ln !== 'line') {
              const filled = !/^(f|false)$/i.test(at(s, 'filled') || '');
              const stroked = !/^(f|false)$/i.test(at(s, 'stroked') || '');
              const fillEl = kid(s, 'fill');
              const fc = filled ? (vmlColor(at(fillEl, 'color')) || vmlColor(at(s, 'fillcolor')) || '#FFFFFF') : null;
              const sc = stroked ? (vmlColor(at(kid(s, 'stroke'), 'color')) || vmlColor(at(s, 'strokecolor')) || '#000000') : null;
              const sw = vmlLen(at(s, 'strokeweight') || '0.75pt') || 1;
              const isText = /t202/.test(at(s, 'type') || '') || !!kid(s, 'textbox');
              const custom = ln === 'shape' && at(s, 'path') && !isText;
              if ((fc || sc) && !custom && w > 0 && hh > 0) {
                const svg = svgEl('svg', { class: 'oc-geo', width: w, height: hh, viewBox: `0 0 ${w} ${hh}` });
                let g;
                if (ln === 'oval') g = svgEl('ellipse', { cx: w / 2, cy: hh / 2, rx: Math.max(0, w / 2 - sw / 2), ry: Math.max(0, hh / 2 - sw / 2) });
                else {
                  const arc = ln === 'roundrect' ? (parseFloat(at(s, 'arcsize') || '0.2') / (/f$/.test(at(s, 'arcsize') || '') ? 65536 : 1)) : 0;
                  g = svgEl('rect', { x: sw / 2, y: sw / 2, width: Math.max(0, w - sw), height: Math.max(0, hh - sw), rx: Math.min(w, hh) * arc });
                }
                g.setAttribute('fill', fc || 'none');
                const op = at(fillEl, 'opacity');
                if (op) g.setAttribute('fill-opacity', String(parseFloat(op) / (/f$/.test(op) ? 65536 : 1)));
                g.setAttribute('stroke', sc || 'none');
                g.setAttribute('stroke-width', sw);
                svg.appendChild(g);
                el.appendChild(svg);
              }
              const tbx = kid(s, 'textbox');
              const content = tbx ? all(tbx, 'txbxContent')[0] : null;
              if (content) {
                const t = h('div', 'oc-tx');
                const ins = (at(tbx, 'inset') || '7.2pt,3.6pt,7.2pt,3.6pt').split(',');
                const iv = (i, d) => vmlLen(ins[i] || d) ?? vmlLen(d);
                t.style.padding = iv(1, '3.6pt') + 'px ' + iv(2, '7.2pt') + 'px ' + iv(3, '3.6pt') + 'px ' + iv(0, '7.2pt') + 'px';
                if (/layout-flow:\s*vertical/.test(at(tbx, 'style') || '')) t.style.writingMode = 'vertical-rl';
                this.renderTxbx(t, content, ctx);
                el.appendChild(t);
              }
            }
            return el;
          },

          // ---- タブ位置 -----------------------------------------------------------------------------
          // 段落に「タブ位置」の指定 (目次の右寄せ + 点線など) があるときは、
          // 描いた後に文字の位置を測って、タブの幅を決める。
          // 段落ごとに 1 個目のタブ → 2 個目 … の順に、全段落まとめて測ってから
          // まとめて書く (1 個ずつ測ると、そのたびにレイアウトをやり直すため)。
          layoutTabs() {
            const byP = new Map();
            for (const it of this.tabItems) {
              const p = it.span.closest('.ofd-p');
              if (!p || !p.isConnected) continue;
              let a = byP.get(p);
              if (!a) { a = { P: it.P, tabs: [] }; byP.set(p, a); }
              a.tabs.push(it.span);
            }
            const defPx = twPx(this.defTab) || 48;
            for (let round = 0; round < 16; round++) {
              const work = [];
              for (const [p, a] of byP) if (a.tabs.length > round) work.push([p, a, a.tabs[round]]);
              if (!work.length) break;
              const reads = work.map(([p, a, t]) => {
                const pr = p.getBoundingClientRect();
                const tr = t.getBoundingClientRect();
                const rg = document.createRange();
                rg.setStartAfter(t);
                const next = a.tabs[round + 1];
                if (next && p.contains(next)) rg.setEndBefore(next); else rg.setEnd(p, p.childNodes.length);
                const rects = Array.from(rg.getClientRects()).filter(r => Math.abs(r.top - tr.top) < Math.max(4, tr.height));
                const segW = rects.reduce((s, r) => s + r.width, 0);
                return { x: tr.left - pr.left, segW };
              });
              work.forEach(([p, a, t], i) => {
                const { x, segW } = reads[i];
                const indL = ptToPx((a.P.indL || 0) / TW);
                if (!a.stops) a.stops = [...a.P.tabs.values()].filter(s => s.val !== 'clear' && s.val !== 'bar').map(s => ({ pos: twPx(s.pos) - indL, val: s.val, leader: s.leader })).sort((u, v) => u.pos - v.pos);
                const st = a.stops.find(s => s.pos > x + 1);
                let target, kind = 'left', leader = null;
                if (st) { target = st.pos; kind = st.val; leader = st.leader; }
                else { const base = -indL; target = base + (Math.floor((x - base) / defPx) + 1) * defPx; }
                let w = target - x;
                if (kind === 'right' || kind === 'end' || kind === 'decimal') w -= segW;
                else if (kind === 'center') w -= segW / 2;
                if (w < 2) w = 4;
                t.style.width = w.toFixed(1) + 'px';
                if (leader && leader !== 'none') t.classList.add(leader === 'hyphen' ? 'ofd-ld-dash' : (leader === 'underscore' || leader === 'heavy' ? 'ofd-ld-line' : 'ofd-ld-dot'));
              });
            }
          }
        });
