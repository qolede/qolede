        // -------------------------------------------------------------------------------------------------
        // DrawingML (Excel の図・Word の図形と画像で共通の描き方)
        //
        // 図 1 つを「位置と大きさを持つ div」にして返す。形は SVG、図形の中の文字は
        // HTML で重ねる。形は Office の既定図形のうち、成果品でよく見るもの
        // (四角・角丸・楕円・三角・矢印・線・かっこ・吹き出し・フローチャート) を
        // 描き、それ以外は四角で代用する。自由曲線 (custGeom) は経路をそのまま描く。
        // -------------------------------------------------------------------------------------------------
        const Dml = (() => {
          let gradSeq = 0;
          const f = (n) => Math.round(n * 100) / 100;

          function adjOf(geom) {
            const av = {};
            for (const gd of kids(kid(geom, 'avLst'), 'gd')) {
              const m = /^val\s+(-?\d+)/.exec(at(gd, 'fmla') || '');
              if (m) av[at(gd, 'name')] = Number(m[1]);
            }
            return av;
          }
          function rr(w, h, r) {
            r = Math.max(0, Math.min(r, w / 2, h / 2));
            return `M${f(r)},0 H${f(w - r)} A${f(r)},${f(r)} 0 0 1 ${f(w)},${f(r)} V${f(h - r)} A${f(r)},${f(r)} 0 0 1 ${f(w - r)},${f(h)} H${f(r)} A${f(r)},${f(r)} 0 0 1 0,${f(h - r)} V${f(r)} A${f(r)},${f(r)} 0 0 1 ${f(r)},0 Z`;
          }
          function ell(cx, cy, rx, ry) {
            return `M${f(cx - rx)},${f(cy)} A${f(rx)},${f(ry)} 0 1 0 ${f(cx + rx)},${f(cy)} A${f(rx)},${f(ry)} 0 1 0 ${f(cx - rx)},${f(cy)} Z`;
          }
          function poly(pts, close = true) {
            return 'M' + pts.map(p => f(p[0]) + ',' + f(p[1])).join(' L') + (close ? ' Z' : '');
          }
          function star(n, w, h, inner) {
            const pts = [];
            for (let i = 0; i < n * 2; i++) {
              const a = -Math.PI / 2 + i * Math.PI / n;
              const r = i % 2 ? inner : 1;
              pts.push([w / 2 + Math.cos(a) * w / 2 * r, h / 2 + Math.sin(a) * h / 2 * r]);
            }
            return poly(pts);
          }
          // 既定図形 → SVG の経路。open = 線だけの形 (塗らない)
          function presetPath(p, w, h, av) {
            const ss = Math.min(w, h);
            const a = (n, d) => (av[n] !== undefined ? av[n] : d) / 100000;
            switch (p) {
              case 'roundRect': case 'flowChartAlternateProcess': return { d: rr(w, h, ss * a('adj', 16667)) };
              case 'flowChartTerminator': return { d: rr(w, h, ss / 2) };
              case 'ellipse': case 'flowChartConnector': case 'cloud': case 'cloudCallout': return { d: ell(w / 2, h / 2, w / 2, h / 2) };
              case 'triangle': case 'flowChartExtract': return { d: poly([[w * a('adj', 50000), 0], [w, h], [0, h]]) };
              case 'flowChartMerge': return { d: poly([[0, 0], [w, 0], [w / 2, h]]) };
              case 'rtTriangle': return { d: poly([[0, 0], [w, h], [0, h]]) };
              case 'diamond': case 'flowChartDecision': return { d: poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]) };
              case 'parallelogram': case 'flowChartInputOutput': {
                const o = p === 'parallelogram' ? ss * a('adj', 25000) : w / 5;
                return { d: poly([[o, 0], [w, 0], [w - o, h], [0, h]]) };
              }
              case 'trapezoid': { const o = ss * a('adj', 25000); return { d: poly([[0, h], [o, 0], [w - o, 0], [w, h]]) }; }
              case 'flowChartManualOperation': return { d: poly([[0, 0], [w, 0], [w * 0.8, h], [w * 0.2, h]]) };
              case 'pentagon': return { d: poly([[w / 2, 0], [w, h * 0.38], [w * 0.81, h], [w * 0.19, h], [0, h * 0.38]]) };
              case 'hexagon': case 'flowChartPreparation': {
                const o = p === 'hexagon' ? ss * a('adj', 25000) : w / 5;
                return { d: poly([[o, 0], [w - o, 0], [w, h / 2], [w - o, h], [o, h], [0, h / 2]]) };
              }
              case 'octagon': { const o = ss * a('adj', 29289); return { d: poly([[o, 0], [w - o, 0], [w, o], [w, h - o], [w - o, h], [o, h], [0, h - o], [0, o]]) }; }
              case 'homePlate': { const o = ss * a('adj', 50000); return { d: poly([[0, 0], [w - o, 0], [w, h / 2], [w - o, h], [0, h]]) }; }
              case 'chevron': { const o = ss * a('adj', 50000); return { d: poly([[0, 0], [w - o, 0], [w, h / 2], [w - o, h], [0, h], [o, h / 2]]) }; }
              case 'rightArrow': case 'leftArrow': {
                const t = h * a('adj1', 50000), hl = ss * a('adj2', 50000), y1 = (h - t) / 2;
                let pts = [[0, y1], [w - hl, y1], [w - hl, 0], [w, h / 2], [w - hl, h], [w - hl, h - y1], [0, h - y1]];
                if (p === 'leftArrow') pts = pts.map(q => [w - q[0], q[1]]);
                return { d: poly(pts) };
              }
              case 'upArrow': case 'downArrow': {
                const t = w * a('adj1', 50000), hl = ss * a('adj2', 50000), x1 = (w - t) / 2;
                let pts = [[x1, h], [x1, hl], [0, hl], [w / 2, 0], [w, hl], [w - x1, hl], [w - x1, h]];
                if (p === 'downArrow') pts = pts.map(q => [q[0], h - q[1]]);
                return { d: poly(pts) };
              }
              case 'leftRightArrow': {
                const t = h * a('adj1', 50000), hl = ss * a('adj2', 50000), y1 = (h - t) / 2;
                return { d: poly([[0, h / 2], [hl, 0], [hl, y1], [w - hl, y1], [w - hl, 0], [w, h / 2], [w - hl, h], [w - hl, h - y1], [hl, h - y1], [hl, h]]) };
              }
              case 'upDownArrow': {
                const t = w * a('adj1', 50000), hl = ss * a('adj2', 50000), x1 = (w - t) / 2;
                return { d: poly([[w / 2, 0], [w, hl], [w - x1, hl], [w - x1, h - hl], [w, h - hl], [w / 2, h], [0, h - hl], [x1, h - hl], [x1, hl], [0, hl]]) };
              }
              case 'star4': return { d: star(4, w, h, 0.25) };
              case 'star5': return { d: star(5, w, h, 0.382) };
              case 'star6': return { d: star(6, w, h, 0.5) };
              case 'star8': return { d: star(8, w, h, 0.62) };
              case 'plus': case 'mathPlus': {
                const o = ss * a('adj', 25000);
                return { d: poly([[o, 0], [w - o, 0], [w - o, o], [w, o], [w, h - o], [w - o, h - o], [w - o, h], [o, h], [o, h - o], [0, h - o], [0, o], [o, o]]) };
              }
              case 'can': case 'flowChartMagneticDisk': {
                const ry = Math.min(h / 2, ss * a('adj', 25000) / 2);
                return { d: `M0,${f(ry)} A${f(w / 2)},${f(ry)} 0 0 1 ${f(w)},${f(ry)} V${f(h - ry)} A${f(w / 2)},${f(ry)} 0 0 1 0,${f(h - ry)} Z M0,${f(ry)} A${f(w / 2)},${f(ry)} 0 0 0 ${f(w)},${f(ry)}` };
              }
              case 'cube': {
                const o = ss * a('adj', 25000);
                return { d: poly([[0, o], [o, 0], [w, 0], [w, h - o], [w - o, h], [0, h]]) + ` M0,${f(o)} H${f(w - o)} V${f(h)} M${f(w - o)},${f(o)} L${f(w)},0` };
              }
              case 'flowChartDocument': return { d: `M0,0 H${f(w)} V${f(h * 0.83)} C${f(w * 0.75)},${f(h * 0.7)} ${f(w * 0.4)},${f(h * 1.1)} 0,${f(h * 0.93)} Z` };
              case 'flowChartPredefinedProcess': return { d: `M0,0 H${f(w)} V${f(h)} H0 Z M${f(w / 8)},0 V${f(h)} M${f(w * 7 / 8)},0 V${f(h)}` };
              case 'flowChartManualInput': return { d: poly([[0, h * 0.2], [w, 0], [w, h], [0, h]]) };
              case 'flowChartOffpageConnector': return { d: poly([[0, 0], [w, 0], [w, h * 0.8], [w / 2, h], [0, h * 0.8]]) };
              case 'plaque': { const o = ss * a('adj', 16667); return { d: `M${f(o)},0 H${f(w - o)} A${f(o)},${f(o)} 0 0 0 ${f(w)},${f(o)} V${f(h - o)} A${f(o)},${f(o)} 0 0 0 ${f(w - o)},${f(h)} H${f(o)} A${f(o)},${f(o)} 0 0 0 0,${f(h - o)} V${f(o)} A${f(o)},${f(o)} 0 0 0 ${f(o)},0 Z` }; }
              case 'donut': { const t = ss * a('adj', 25000); return { d: ell(w / 2, h / 2, w / 2, h / 2) + ' ' + ell(w / 2, h / 2, Math.max(0, w / 2 - t), Math.max(0, h / 2 - t)), evenodd: true }; }
              case 'frame': { const t = ss * a('adj1', 12500); return { d: poly([[0, 0], [w, 0], [w, h], [0, h]]) + ' ' + poly([[t, t], [w - t, t], [w - t, h - t], [t, h - t]]), evenodd: true }; }
              case 'arc': case 'pie': case 'chord': case 'blockArc': {
                const s = (av.adj1 !== undefined ? av.adj1 : 16200000) / 60000, e = (av.adj2 !== undefined ? av.adj2 : 0) / 60000;
                let sw = e - s;
                if (sw <= 0) sw += 360;
                const pt = (deg) => [w / 2 + Math.cos(deg * Math.PI / 180) * w / 2, h / 2 + Math.sin(deg * Math.PI / 180) * h / 2];
                const [x0, y0] = pt(s), [x1, y1] = pt(s + sw);
                const arcd = `M${f(x0)},${f(y0)} A${f(w / 2)},${f(h / 2)} 0 ${sw > 180 ? 1 : 0} 1 ${f(x1)},${f(y1)}`;
                if (p === 'arc' || p === 'blockArc') return { d: arcd, open: true };
                if (p === 'pie') return { d: arcd + ` L${f(w / 2)},${f(h / 2)} Z` };
                return { d: arcd + ' Z' };
              }
              case 'heart': return { d: `M${f(w / 2)},${f(h / 4)} C${f(w * 0.5)},0 0,0 0,${f(h * 0.3)} C0,${f(h * 0.6)} ${f(w * 0.5)},${f(h * 0.8)} ${f(w / 2)},${f(h)} C${f(w * 0.5)},${f(h * 0.8)} ${f(w)},${f(h * 0.6)} ${f(w)},${f(h * 0.3)} C${f(w)},0 ${f(w * 0.5)},0 ${f(w / 2)},${f(h / 4)} Z` };
              case 'line': case 'straightConnector1': return { d: `M0,0 L${f(w)},${f(h)}`, open: true };
              case 'bentConnector2': return { d: `M0,0 H${f(w)} V${f(h)}`, open: true };
              case 'bentConnector3': case 'bentConnector4': case 'bentConnector5': {
                const x = w * a('adj1', 50000);
                return { d: `M0,0 H${f(x)} V${f(h)} H${f(w)}`, open: true };
              }
              case 'curvedConnector2': case 'curvedConnector3': case 'curvedConnector4': case 'curvedConnector5': {
                const x = w * a('adj1', 50000);
                return { d: `M0,0 C${f(x)},0 ${f(x)},${f(h)} ${f(w)},${f(h)}`, open: true };
              }
              case 'leftBracket': case 'rightBracket': {
                const r = Math.min(h / 2, ss * a('adj', 8333));
                let d = `M${f(w)},0 Q0,0 0,${f(r)} V${f(h - r)} Q0,${f(h)} ${f(w)},${f(h)}`;
                if (p === 'rightBracket') d = `M0,0 Q${f(w)},0 ${f(w)},${f(r)} V${f(h - r)} Q${f(w)},${f(h)} 0,${f(h)}`;
                return { d, open: true };
              }
              case 'leftBrace': case 'rightBrace': {
                const r = Math.min(h / 4, ss * a('adj1', 8333)), m = h * a('adj2', 50000);
                const X = (x) => p === 'leftBrace' ? x : w - x;
                return { d: `M${f(X(w))},0 Q${f(X(w / 2))},0 ${f(X(w / 2))},${f(r)} V${f(m - r)} Q${f(X(w / 2))},${f(m)} ${f(X(0))},${f(m)} Q${f(X(w / 2))},${f(m)} ${f(X(w / 2))},${f(m + r)} V${f(h - r)} Q${f(X(w / 2))},${f(h)} ${f(X(w))},${f(h)}`, open: true };
              }
              case 'bracketPair': {
                const r = Math.min(ss / 2, ss * a('adj', 16667));
                return { d: `M${f(r)},${f(h)} Q0,${f(h)} 0,${f(h - r)} V${f(r)} Q0,0 ${f(r)},0 M${f(w - r)},0 Q${f(w)},0 ${f(w)},${f(r)} V${f(h - r)} Q${f(w)},${f(h)} ${f(w - r)},${f(h)}`, open: true };
              }
              case 'bracePair': {
                const r = Math.min(ss / 4, ss * a('adj', 8333)), q = r * 2;
                return { d: `M${f(q)},0 Q${f(r)},0 ${f(r)},${f(r)} V${f(h / 2 - r)} Q${f(r)},${f(h / 2)} 0,${f(h / 2)} Q${f(r)},${f(h / 2)} ${f(r)},${f(h / 2 + r)} V${f(h - r)} Q${f(r)},${f(h)} ${f(q)},${f(h)} ` +
                  `M${f(w - q)},0 Q${f(w - r)},0 ${f(w - r)},${f(r)} V${f(h / 2 - r)} Q${f(w - r)},${f(h / 2)} ${f(w)},${f(h / 2)} Q${f(w - r)},${f(h / 2)} ${f(w - r)},${f(h / 2 + r)} V${f(h - r)} Q${f(w - r)},${f(h)} ${f(w - q)},${f(h)}`, open: true };
              }
              case 'wedgeRectCallout': case 'wedgeRoundRectCallout': case 'wedgeEllipseCallout': {
                const tx = w / 2 + w * a('adj1', -20833), ty = h / 2 + h * a('adj2', 62500);
                const body = p === 'wedgeEllipseCallout' ? ell(w / 2, h / 2, w / 2, h / 2) : (p === 'wedgeRoundRectCallout' ? rr(w, h, ss * 0.1667) : poly([[0, 0], [w, 0], [w, h], [0, h]]));
                // しっぽ: 先端に近い辺の中ほどから先端へ
                let b1, b2;
                if (ty > h || ty < 0) {
                  const y = ty > h ? h * (p === 'wedgeEllipseCallout' ? 0.85 : 1) : (p === 'wedgeEllipseCallout' ? h * 0.15 : 0);
                  const cx = Math.max(w * 0.2, Math.min(w * 0.8, tx));
                  b1 = [cx - w * 0.08, y]; b2 = [cx + w * 0.08, y];
                } else {
                  const x = tx > w ? w : 0;
                  const cy = Math.max(h * 0.2, Math.min(h * 0.8, ty));
                  b1 = [x, cy - h * 0.1]; b2 = [x, cy + h * 0.1];
                }
                return { d: body + ' ' + poly([b1, [tx, ty], b2]) };
              }
              default: return { d: poly([[0, 0], [w, 0], [w, h], [0, h]]) };
            }
          }
          // 自由曲線 (custGeom)。座標は path の w/h を図の大きさに引き伸ばす。
          function customPath(geom, w, h) {
            const out = [];
            let open = false;
            for (const p of kids(kid(geom, 'pathLst'), 'path')) {
              const pw = num(at(p, 'w'), 0) || 1, ph = num(at(p, 'h'), 0) || 1;
              const sx = w / pw, sy = h / ph;
              const val = (v, isX) => {
                const n = Number(v);
                if (isFinite(n)) return n * (isX ? sx : sy);
                const k = { l: 0, t: 0, r: w, b: h, w, h, wd2: w / 2, hd2: h / 2, hc: w / 2, vc: h / 2 }[v];
                return k !== undefined ? k : 0;
              };
              let cx = 0, cy = 0;
              if (at(p, 'fill') === 'none') open = true;
              for (const c of kids(p)) {
                const pts = kids(c, 'pt').map(q => [val(at(q, 'x'), true), val(at(q, 'y'), false)]);
                switch (c.localName) {
                  case 'moveTo': if (pts[0]) { out.push('M' + f(pts[0][0]) + ',' + f(pts[0][1])); [cx, cy] = pts[0]; } break;
                  case 'lnTo': if (pts[0]) { out.push('L' + f(pts[0][0]) + ',' + f(pts[0][1])); [cx, cy] = pts[0]; } break;
                  case 'cubicBezTo': if (pts.length === 3) { out.push('C' + pts.map(q => f(q[0]) + ',' + f(q[1])).join(' ')); [cx, cy] = pts[2]; } break;
                  case 'quadBezTo': if (pts.length === 2) { out.push('Q' + pts.map(q => f(q[0]) + ',' + f(q[1])).join(' ')); [cx, cy] = pts[1]; } break;
                  case 'arcTo': {
                    const wr = val(at(c, 'wR'), true), hr = val(at(c, 'hR'), false);
                    const st = num(at(c, 'stAng'), 0) / 60000 * Math.PI / 180, sw = num(at(c, 'swAng'), 0) / 60000 * Math.PI / 180;
                    const ox = cx - wr * Math.cos(st), oy = cy - hr * Math.sin(st);
                    const ex = ox + wr * Math.cos(st + sw), ey = oy + hr * Math.sin(st + sw);
                    out.push(`A${f(wr)},${f(hr)} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${sw > 0 ? 1 : 0} ${f(ex)},${f(ey)}`);
                    cx = ex; cy = ey;
                    break;
                  }
                  case 'close': out.push('Z'); break;
                }
              }
            }
            return { d: out.join(' ') || poly([[0, 0], [w, 0], [w, h], [0, h]]), open };
          }

          // 塗りと線 (図形の spPr と、図形の既定 style を合わせて決める)
          function fillOf(spPr, style, ctx) {
            const th = ctx.theme;
            for (const c of kids(spPr)) {
              switch (c.localName) {
                case 'noFill': return null;
                case 'solidFill': return dmlColor(c, th);
                case 'pattFill': return dmlColor(kid(c, 'fgClr'), th) || dmlColor(kid(c, 'bgClr'), th);
                case 'gradFill': {
                  const gs = kids(kid(c, 'gsLst'), 'gs').map(g => ({ pos: num(at(g, 'pos'), 0) / 100000, c: dmlColor(g, th) })).filter(g => g.c);
                  if (!gs.length) return null;
                  const lin = kid(c, 'lin');
                  return { grad: gs, ang: lin ? num(at(lin, 'ang'), 0) / 60000 : 90, color: gs[0].c.color, alpha: gs[0].c.alpha };
                }
                case 'grpFill': return ctx.grpFill || null;
                case 'blipFill': return { blip: c };
              }
            }
            const ref = kid(style, 'fillRef');
            if (ref && num(at(ref, 'idx'), 0) > 0) return dmlColor(ref, th);
            return null;
          }
          function lineOf(spPr, style, ctx, isConnector) {
            const th = ctx.theme;
            const ln = kid(spPr, 'ln');
            const ref = kid(style, 'lnRef');
            const refIdx = ref ? num(at(ref, 'idx'), 0) : 0;
            let color = null;
            let wEmu = ln ? num(at(ln, 'w'), null) : null;
            if (ln) {
              if (kid(ln, 'noFill')) return null;
              const sf = kid(ln, 'solidFill') || kid(ln, 'gradFill');
              if (sf) color = sf.localName === 'gradFill' ? dmlColor(kids(kid(sf, 'gsLst'), 'gs')[0], th) : dmlColor(sf, th);
            }
            if (!color) {
              if (refIdx > 0) color = dmlColor(ref, th);
              else if (!ln) return null;
              else color = { color: '#000000', alpha: 1 };
            }
            if (wEmu === null) wEmu = refIdx > 0 ? (th.lineW[refIdx - 1] || 9525) : 9525;
            const dash = ln ? at(kid(ln, 'prstDash'), 'val') : null;
            const end = (n) => {
              const e = ln ? kid(ln, n) : null;
              const t = e ? at(e, 'type') : null;
              return t && t !== 'none' ? { type: t, w: at(e, 'w') || 'med', len: at(e, 'len') || 'med' } : null;
            };
            return { color: color.color, alpha: color.alpha, width: Math.max(0.75, wEmu / EMU_PER_PX), dash, head: end('headEnd'), tail: end('tailEnd') };
          }
          function dashArray(d, w) {
            switch (d) {
              case 'dash': case 'sysDash': return `${f(w * 3)} ${f(w * 3)}`;
              case 'dot': case 'sysDot': return `${f(w)} ${f(w)}`;
              case 'lgDash': return `${f(w * 8)} ${f(w * 3)}`;
              case 'dashDot': case 'sysDashDot': return `${f(w * 4)} ${f(w * 3)} ${f(w)} ${f(w * 3)}`;
              case 'lgDashDot': return `${f(w * 8)} ${f(w * 3)} ${f(w)} ${f(w * 3)}`;
              case 'lgDashDotDot': case 'sysDashDotDot': return `${f(w * 8)} ${f(w * 3)} ${f(w)} ${f(w * 3)} ${f(w)} ${f(w * 3)}`;
            }
            return null;
          }
          function marker(svg, id, end, color, start) {
            const defs = svg.querySelector('defs') || svg.insertBefore(svgEl('defs'), svg.firstChild);
            const sz = { sm: 2, med: 3, lg: 5 };
            const mw = sz[end.w] || 3, ml = sz[end.len] || 3;
            const m = svgEl('marker', { id, viewBox: '0 0 10 10', refX: end.type === 'oval' || end.type === 'diamond' ? 5 : 9, refY: 5,
              markerWidth: ml, markerHeight: mw, orient: start ? 'auto-start-reverse' : 'auto', markerUnits: 'strokeWidth' });
            let shape;
            if (end.type === 'arrow') shape = svgEl('path', { d: 'M0,0 L10,5 L0,10', fill: 'none', stroke: color, 'stroke-width': 1.5 });
            else if (end.type === 'oval') shape = svgEl('circle', { cx: 5, cy: 5, r: 4, fill: color });
            else if (end.type === 'diamond') shape = svgEl('path', { d: 'M5,0 L10,5 L5,10 L0,5 Z', fill: color });
            else if (end.type === 'stealth') shape = svgEl('path', { d: 'M0,0 L10,5 L0,10 L3,5 Z', fill: color });
            else shape = svgEl('path', { d: 'M0,0 L10,5 L0,10 Z', fill: color });
            m.appendChild(shape);
            defs.appendChild(m);
            return 'url(#' + id + ')';
          }

          function xfrmOf(spPr) {
            const x = kid(spPr, 'xfrm');
            if (!x) return null;
            const o = kid(x, 'off'), e = kid(x, 'ext'), co = kid(x, 'chOff'), ce = kid(x, 'chExt');
            return {
              x: num(at(o, 'x'), 0), y: num(at(o, 'y'), 0), cx: num(at(e, 'cx'), 0), cy: num(at(e, 'cy'), 0),
              chx: co ? num(at(co, 'x'), 0) : null, chy: co ? num(at(co, 'y'), 0) : null,
              chcx: ce ? num(at(ce, 'cx'), 0) : null, chcy: ce ? num(at(ce, 'cy'), 0) : null,
              rot: num(at(x, 'rot'), 0) / 60000, flipH: at(x, 'flipH') === '1', flipV: at(x, 'flipV') === '1'
            };
          }
          function place(el, box, xf) {
            el.style.left = f(box.x) + 'px';
            el.style.top = f(box.y) + 'px';
            el.style.width = f(Math.max(0, box.w)) + 'px';
            el.style.height = f(Math.max(0, box.h)) + 'px';
            if (xf && xf.rot) el.style.transform = 'rotate(' + f(xf.rot) + 'deg)';
          }

          // AlternateContent: 分かる方を選ぶ。スライサーなど知らない図は代替 (Fallback) にする。
          function choose(node) {
            if (!node || node.localName !== 'AlternateContent') return node;
            const ch = kid(node, 'Choice');
            const pick = (e) => e ? kids(e).find(k => ['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame', 'wsp', 'wgp', 'drawing', 'pict'].includes(k.localName)) : null;
            const c = pick(ch);
            if (c && c.localName === 'graphicFrame') {
              const uri = at(path(c, 'graphic', 'graphicData'), 'uri') || '';
              if (!/chart|diagram|picture/.test(uri)) return pick(kid(node, 'Fallback')) || c;
            }
            return c || pick(kid(node, 'Fallback'));
          }

          // 図 1 つを描く。box は親の座標系での位置 (px)。
          async function render(node0, box, ctx) {
            const node = choose(node0);
            if (!node) return null;
            switch (node.localName) {
              case 'pic': return await renderPic(node, box, ctx);
              case 'grpSp': case 'wgp': case 'wpc': return await renderGroup(node, box, ctx);
              case 'graphicFrame': return await renderFrame(node, box, ctx);
              case 'sp': case 'cxnSp': case 'wsp': return renderShape(node, box, ctx);
            }
            return null;
          }

          async function renderGroup(node, box, ctx) {
            const g = h('div', 'oc-shape oc-grp');
            const gp = kid(node, 'grpSpPr');
            const xf = xfrmOf(gp);
            place(g, box, xf);
            // 子の座標 (chOff / chExt の空間) → この箱の中の px
            const chx = xf && xf.chx !== null ? xf.chx : (xf ? xf.x : 0);
            const chy = xf && xf.chy !== null ? xf.chy : (xf ? xf.y : 0);
            const chcx = xf && xf.chcx ? xf.chcx : (xf && xf.cx ? xf.cx : box.w * EMU_PER_PX);
            const chcy = xf && xf.chcy ? xf.chcy : (xf && xf.cy ? xf.cy : box.h * EMU_PER_PX);
            const sx = box.w / chcx, sy = box.h / chcy;
            const sub = Object.assign({}, ctx, { grpFill: fillOf(gp, null, ctx) || ctx.grpFill });
            for (const c0 of kids(node)) {
              const c = choose(c0);
              if (!c || !['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame', 'wsp', 'wgp'].includes(c.localName)) continue;
              const sp = kid(c, 'spPr') || kid(c, 'grpSpPr');
              let cx = xfrmOf(sp);
              if (c.localName === 'graphicFrame') {
                const x = kid(c, 'xfrm');
                if (x) cx = { x: num(at(kid(x, 'off'), 'x'), 0), y: num(at(kid(x, 'off'), 'y'), 0), cx: num(at(kid(x, 'ext'), 'cx'), 0), cy: num(at(kid(x, 'ext'), 'cy'), 0) };
              }
              if (!cx) continue;
              const cb = { x: (cx.x - chx) * sx, y: (cx.y - chy) * sy, w: cx.cx * sx, h: cx.cy * sy };
              const el = await render(c, cb, sub);
              if (el) g.appendChild(el);
            }
            return g;
          }

          async function renderPic(node, box, ctx) {
            const wrap = h('div', 'oc-shape oc-pic');
            const spPr = kid(node, 'spPr');
            const xf = xfrmOf(spPr);
            place(wrap, box, xf);
            const bf = kid(node, 'blipFill');
            await fillImage(wrap, bf, box, ctx, xf);
            const ln = lineOf(spPr, kid(node, 'style'), ctx);
            if (ln) wrap.style.outline = f(ln.width) + 'px solid ' + ln.color;
            return wrap;
          }
          // 画像を箱いっぱいに置く (トリミング srcRect も反映)
          async function fillImage(wrap, bf, box, ctx, xf) {
            const blip = kid(bf, 'blip');
            let id = rid(blip, 'embed');
            // SVG 画像があれば、くっきりする方を使う
            for (const e of all(blip, 'svgBlip')) { const s = rid(e, 'embed'); if (s) id = s; }
            const rel = id && ctx.rels ? ctx.rels.get(id) : null;
            const m = rel && !rel.external ? await ctx.media.get(rel.target) : null;
            if (!m || !m.url) {
              const ph = imagePlaceholder(m ? m.kind : 'unknown');
              ph.style.width = '100%';
              ph.style.height = '100%';
              wrap.appendChild(ph);
              return;
            }
            const img = h('img');
            img.alt = '';
            img.decoding = 'async';
            img.draggable = false;
            img.src = m.url;
            const sr = kid(bf, 'srcRect');
            const l = num(at(sr, 'l'), 0) / 100000, t = num(at(sr, 't'), 0) / 100000, r = num(at(sr, 'r'), 0) / 100000, b = num(at(sr, 'b'), 0) / 100000;
            if (l || t || r || b) {
              const fw = 1 - l - r, fh = 1 - t - b;
              if (fw > 0 && fh > 0) {
                img.style.position = 'absolute';
                img.style.left = f(-l / fw * 100) + '%';
                img.style.top = f(-t / fh * 100) + '%';
                img.style.width = f(100 / fw) + '%';
                img.style.height = f(100 / fh) + '%';
                img.style.maxWidth = 'none';
              }
            }
            if (xf && (xf.flipH || xf.flipV)) img.style.transform = 'scale(' + (xf.flipH ? -1 : 1) + ',' + (xf.flipV ? -1 : 1) + ')';
            const filters = [];
            if (all(blip, 'grayscl').length) filters.push('grayscale(1)');
            const amf = all(blip, 'alphaModFix')[0];
            if (amf) img.style.opacity = String(num(at(amf, 'amt'), 100000) / 100000);
            if (filters.length) img.style.filter = filters.join(' ');
            wrap.appendChild(img);
          }

          async function renderFrame(node, box, ctx) {
            const gd = path(node, 'graphic', 'graphicData');
            const uri = at(gd, 'uri') || '';
            const el = h('div', 'oc-shape oc-frame');
            place(el, box, null);
            if (/picture/.test(uri)) {
              const pic = kid(gd, 'pic');
              if (pic) return await renderPic(pic, box, ctx);
            }
            if (/chart/.test(uri)) {
              const c = kid(gd, 'chart');
              el.appendChild(await chartBox(rid(c), ctx));
              return el;
            }
            if (/diagram/.test(uri)) {
              el.appendChild(await diagramBox(kid(gd, 'relIds'), box, ctx));
              return el;
            }
            el.appendChild(h('div', 'oc-ph', '埋め込まれたオブジェクト (表示できません)'));
            return el;
          }
          // グラフ: 描画はせず、種類と表題を示す枠にする
          async function chartBox(id, ctx) {
            const d = h('div', 'oc-ph oc-chart');
            let title = '', kind = '';
            try {
              const rel = id && ctx.rels ? ctx.rels.get(id) : null;
              const doc = rel ? await ctx.z.xml(rel.target) : null;
              if (doc) {
                const t = all(doc, 'title')[0];
                if (t) title = all(t, 't').map(x => x.textContent).join('');
                const pa = all(doc, 'plotArea')[0];
                const ty = kids(pa).find(k => /Chart$/.test(k.localName));
                kind = ty ? ({ barChart: '棒グラフ', bar3DChart: '棒グラフ', lineChart: '折れ線グラフ', line3DChart: '折れ線グラフ',
                  pieChart: '円グラフ', pie3DChart: '円グラフ', doughnutChart: 'ドーナツグラフ', areaChart: '面グラフ', area3DChart: '面グラフ',
                  scatterChart: '散布図', radarChart: 'レーダーチャート', bubbleChart: 'バブルチャート', stockChart: '株価チャート',
                  surfaceChart: '等高線グラフ', surface3DChart: '等高線グラフ' }[ty.localName] || 'グラフ') : 'グラフ';
              }
            } catch (e) {}
            d.textContent = '📊 ' + (kind || 'グラフ') + (title ? '「' + title + '」' : '') + ' (グラフの表示には対応していません)';
            return d;
          }
          // SmartArt: Office が保存しておく「描画済みの図形」(diagramDrawing) があればそれを描く
          async function diagramBox(relIds, box, ctx) {
            // 【修正 0.185】SmartArt の中に自分自身を指す SmartArt があると、終わりなく描き続けた。深さに上限を置く。
            if ((ctx.dgDepth || 0) >= 4) return h('div', 'oc-ph', 'SmartArt (表示できません)');
            try {
              const dm = ctx.rels ? ctx.rels.get(rid(relIds, 'dm')) : null;
              const dmDoc = dm ? await ctx.z.xml(dm.target) : null;
              const ext = dmDoc ? all(dmDoc, 'dataModelExt')[0] : null;
              const drId = ext ? at(ext, 'relId') : null;
              const dr = drId ? ctx.rels.get(drId) : null;
              const doc = dr ? await ctx.z.xml(dr.target) : null;
              const tree = doc ? all(doc, 'spTree')[0] : null;
              if (tree) {
                const rels = await readRels(ctx.z, dr.target);
                const sub = Object.assign({}, ctx, { rels, dgDepth: (ctx.dgDepth || 0) + 1 });
                const g = h('div', 'oc-shape oc-grp');
                g.style.left = '0'; g.style.top = '0'; g.style.width = '100%'; g.style.height = '100%';
                for (const c of kids(tree)) {
                  const sp = kid(c, 'spPr');
                  const xf = xfrmOf(sp);
                  if (!xf) continue;
                  const cb = { x: xf.x / EMU_PER_PX, y: xf.y / EMU_PER_PX, w: xf.cx / EMU_PER_PX, h: xf.cy / EMU_PER_PX };
                  const el = await render(c, cb, sub);
                  if (el) g.appendChild(el);
                }
                return g;
              }
            } catch (e) {}
            return h('div', 'oc-ph', 'SmartArt (表示できません)');
          }

          function renderShape(node, box, ctx) {
            const spPr = kid(node, 'spPr');
            const style = kid(node, 'style');
            const xf = xfrmOf(spPr);
            const el = h('div', 'oc-shape');
            place(el, box, xf);
            const w = Math.max(0, box.w), hh = Math.max(0, box.h);
            const geomP = kid(spPr, 'prstGeom'), geomC = kid(spPr, 'custGeom');
            const isConn = node.localName === 'cxnSp';
            const g = geomC ? customPath(geomC, w, hh) : presetPath(geomP ? at(geomP, 'prst') : 'rect', w, hh, adjOf(geomP));
            const fill = (g.open || isConn) ? null : fillOf(spPr, style, ctx);
            const line = lineOf(spPr, style, ctx, isConn);
            if (fill || line) {
              const svg = svgEl('svg', { class: 'oc-geo', width: f(w), height: f(hh), viewBox: `0 0 ${f(w)} ${f(hh)}`, 'aria-hidden': 'true' });
              if (xf && (xf.flipH || xf.flipV)) svg.style.transform = 'scale(' + (xf.flipH ? -1 : 1) + ',' + (xf.flipV ? -1 : 1) + ')';
              const p = svgEl('path', { d: g.d });
              if (g.evenodd) p.setAttribute('fill-rule', 'evenodd');
              if (fill && fill.grad) {
                const id = 'ocg' + (++gradSeq);
                const lg = svgEl('linearGradient', { id, gradientTransform: 'rotate(' + f(fill.ang) + ' .5 .5)' });
                for (const s of fill.grad) lg.appendChild(svgEl('stop', { offset: s.pos, 'stop-color': s.c.color, 'stop-opacity': s.c.alpha }));
                const defs = svgEl('defs');
                defs.appendChild(lg);
                svg.appendChild(defs);
                p.setAttribute('fill', 'url(#' + id + ')');
              } else if (fill && fill.blip) {
                p.setAttribute('fill', 'none');
                const pic = h('div', 'oc-pic oc-fillpic');
                fillImage(pic, fill.blip, box, ctx, null);
                el.appendChild(pic);
              } else if (fill) {
                p.setAttribute('fill', fill.color);
                if (fill.alpha < 1) p.setAttribute('fill-opacity', f(fill.alpha));
              } else p.setAttribute('fill', 'none');
              if (line) {
                p.setAttribute('stroke', line.color);
                p.setAttribute('stroke-width', f(line.width));
                if (line.alpha < 1) p.setAttribute('stroke-opacity', f(line.alpha));
                const da = dashArray(line.dash, line.width);
                if (da) p.setAttribute('stroke-dasharray', da);
                if (line.tail) p.setAttribute('marker-end', marker(svg, 'ocm' + (++gradSeq), line.tail, line.color, false));
                if (line.head) p.setAttribute('marker-start', marker(svg, 'ocm' + (++gradSeq), line.head, line.color, true));
              }
              svg.appendChild(p);
              el.appendChild(svg);
            }
            // 図形の中の文字
            const tb = kid(node, 'txBody');
            const txbx = kid(node, 'txbx');
            const bodyPr = kid(node, 'bodyPr') || kid(tb, 'bodyPr');
            if ((tb && hasText(tb)) || txbx) {
              const t = h('div', 'oc-tx');
              const ins = (n, d) => num(at(bodyPr, n), d) / EMU_PER_PX;
              t.style.padding = f(ins('tIns', 45720)) + 'px ' + f(ins('rIns', 91440)) + 'px ' + f(ins('bIns', 45720)) + 'px ' + f(ins('lIns', 91440)) + 'px';
              const anc = at(bodyPr, 'anchor') || 't';
              t.style.justifyContent = anc === 'ctr' ? 'center' : (anc === 'b' ? 'flex-end' : 'flex-start');
              const vert = at(bodyPr, 'vert');
              if (vert === 'vert' || vert === 'eaVert' || vert === 'wordArtVertRtl' || vert === 'mongolianVert') t.style.writingMode = 'vertical-rl';
              else if (vert === 'vert270') { t.style.writingMode = 'vertical-rl'; t.style.transform = 'rotate(180deg)'; }
              if (at(bodyPr, 'wrap') === 'none') t.style.whiteSpace = 'nowrap';
              if (txbx && ctx.renderTxbx) ctx.renderTxbx(t, kid(txbx, 'txbxContent'));
              else if (tb) dmlText(t, tb, style, ctx);
              el.appendChild(t);
            }
            return el;
          }
          function hasText(tb) {
            return all(tb, 't').some(t => t.textContent.length > 0);
          }
          // DrawingML の文字 (a:p / a:r)
          function dmlText(host, tb, style, ctx) {
            const th = ctx.theme;
            const fref = kid(style, 'fontRef');
            const defColor = fref ? dmlColor(fref, th) : null;
            const major = fref && at(fref, 'idx') === 'major';
            const lst = kid(tb, 'lstStyle');
            const lvl1 = path(lst, 'lvl1pPr', 'defRPr');
            for (const p of kids(tb, 'p')) {
              const pe = h('div', 'oc-tp');
              const pPr = kid(p, 'pPr');
              const algn = at(pPr, 'algn');
              if (algn) pe.style.textAlign = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[algn] || 'left';
              const marL = num(at(pPr, 'marL'), 0), ind = num(at(pPr, 'indent'), 0);
              if (marL) pe.style.paddingLeft = f(marL / EMU_PER_PX) + 'px';
              if (ind) pe.style.textIndent = f(ind / EMU_PER_PX) + 'px';
              const end = kid(p, 'endParaRPr');
              let any = false;
              for (const r of kids(p)) {
                if (r.localName === 'br') { pe.appendChild(h('br')); continue; }
                if (r.localName !== 'r' && r.localName !== 'fld') continue;
                const s = h('span', null, kid(r, 't') ? kid(r, 't').textContent : '');
                runStyle(s, kid(r, 'rPr') || lvl1, defColor, major, ctx);
                pe.appendChild(s);
                any = true;
              }
              if (!any) {
                const s = h('span', null, '​');
                runStyle(s, end || lvl1, defColor, major, ctx);
                pe.appendChild(s);
              }
              host.appendChild(pe);
            }
          }
          function runStyle(s, rPr, defColor, major, ctx) {
            const th = ctx.theme;
            const sz = num(at(rPr, 'sz'), null);
            s.style.fontSize = (sz ? sz / 100 : (ctx.defaultSz || 11)) + 'pt';
            if (at(rPr, 'b') === '1') s.style.fontWeight = 'bold';
            if (at(rPr, 'i') === '1') s.style.fontStyle = 'italic';
            const u = at(rPr, 'u'), st = at(rPr, 'strike');
            const deco = [];
            if (u && u !== 'none') deco.push('underline');
            if (st && st !== 'noStrike') deco.push('line-through');
            if (deco.length) s.style.textDecoration = deco.join(' ');
            const bl = num(at(rPr, 'baseline'), 0);
            if (bl) { s.style.verticalAlign = bl > 0 ? 'super' : 'sub'; s.style.fontSize = 'smaller'; }
            const c = dmlColor(kid(rPr, 'solidFill'), th) || defColor;
            s.style.color = c ? c.color : '#000000';
            const tf = (e) => {
              const v = at(e, 'typeface');
              if (!v) return null;
              if (v === '+mn-lt') return th.fonts.minorLatin;
              if (v === '+mj-lt') return th.fonts.majorLatin;
              if (v === '+mn-ea') return th.fonts.minorEa;
              if (v === '+mj-ea') return th.fonts.majorEa;
              return v;
            };
            const lat = tf(kid(rPr, 'latin')) || (major ? th.fonts.majorLatin : th.fonts.minorLatin);
            const ea = tf(kid(rPr, 'ea')) || (major ? th.fonts.majorEa : th.fonts.minorEa) || ctx.defaultFont;
            s.style.fontFamily = fontStack([lat, ea, ctx.defaultFont]);
          }

          return { render, choose, xfrmOf, fillImage, chartBox, diagramBox };
        })();
