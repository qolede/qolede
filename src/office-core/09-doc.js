        // -------------------------------------------------------------------------------------------------
        // Word 97-2003 文書 (.doc / .dot) を読む
        //
        // 本文の文字は「ピース表」(どの文字がファイルのどこにあるか) から取り出し、
        // 文字の書式 (CHPX)・段落の書式 (PAPX)・スタイル (STSH) を重ねて描く。
        // 表は「セルの終わり」(0x07) と「行の終わり」の印から組み直す。
        // 行内の画像は Data の流れの中の PNG / JPEG / BMP を取り出す。
        // ヘッダー・フッター、浮動する図 (図形・テキストボックスの位置)、
        // 箇条書きの自動番号は再現しない (テキストボックスの文字は末尾にまとめて出す)。
        // -------------------------------------------------------------------------------------------------
        const DOC_ICO = [null, '#000000', '#0000FF', '#00FFFF', '#00FF00', '#FF00FF', '#FF0000', '#FFFF00', '#FFFFFF',
          '#000080', '#008080', '#008000', '#800080', '#800000', '#808000', '#808080', '#C0C0C0'];

        function* docSprms(u8, p, end) {
          while (p + 2 <= end) {
            const sprm = u8[p] | (u8[p + 1] << 8);
            p += 2;
            let len;
            switch (sprm >> 13) {
              case 0: case 1: len = 1; break;
              case 2: case 4: case 5: len = 2; break;
              case 3: len = 4; break;
              case 7: len = 3; break;
              default:
                if (sprm === 0xD608 || sprm === 0xD606) { len = ((u8[p] | (u8[p + 1] << 8)) - 1); p += 2; }
                else { len = u8[p]; p += 1; }
            }
            if (len < 0 || p + len > end) return;
            yield { sprm, p, len };
            p += len;
          }
        }

        function readDoc(cfb) {
          const wd = cfb.stream('WordDocument');
          if (!wd) throw new OfficeError('Word 文書として読めませんでした (WordDocument が見つかりません)。');
          const dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
          if (dv.getUint16(0, true) !== 0xA5EC) throw new OfficeError('Word 97-2003 形式の文書として読めませんでした。');
          const nFib = dv.getUint16(2, true);
          if (nFib < 0xC1) throw new OfficeError('Word 6.0 / 95 以前の形式の文書には対応していません。');
          const flags = dv.getUint16(10, true);
          if (flags & 0x0100) throw new OfficeError('パスワードで保護 (暗号化) されているため表示できません。');
          const tbl = cfb.stream(flags & 0x0200 ? '1Table' : '0Table');
          if (!tbl) throw new OfficeError('Word 文書として読めませんでした (表の流れが見つかりません)。');
          const tdv = new DataView(tbl.buffer, tbl.byteOffset, tbl.byteLength);
          const data = cfb.stream('Data');
          const csw = dv.getUint16(32, true);
          const lw = 34 + csw * 2 + 2;
          const cslw = dv.getUint16(lw - 2, true);
          const ccp = (i) => dv.getInt32(lw + 12 + i * 4, true);   // 0:本文 1:脚注 2:ヘッダー 3:マクロ 4:コメント 5:文末脚注 6:テキストボックス 7:ヘッダー内テキストボックス
          const fl = lw + cslw * 4 + 2;
          const pair = (i) => ({ fc: dv.getUint32(fl + i * 8, true), lcb: dv.getUint32(fl + i * 8 + 4, true) });

          // ---- ピース表 ----
          const clx = pair(33);
          const pieces = [];
          let p = clx.fc;
          const clxEnd = clx.fc + clx.lcb;
          while (p < clxEnd) {
            const t = tbl[p];
            if (t === 1) { p += 3 + tdv.getUint16(p + 1, true); continue; }
            if (t !== 2) break;
            const lcb = tdv.getUint32(p + 1, true);
            p += 5;
            const n = Math.floor((lcb - 4) / 12);
            for (let i = 0; i < n; i++) {
              const cs = tdv.getUint32(p + i * 4, true), ce = tdv.getUint32(p + (i + 1) * 4, true);
              const raw = tdv.getUint32(p + (n + 1) * 4 + i * 8 + 2, true);
              const comp = !!(raw & 0x40000000);
              pieces.push({ cs, ce, fc: comp ? (raw & 0x3FFFFFFF) / 2 : raw, comp });
            }
            break;
          }
          if (!pieces.length) throw new OfficeError('Word 文書の本文の位置を読めませんでした。');
          const dec1252 = new TextDecoder('windows-1252');
          const textParts = [];
          // 【修正 0.185】文字数の合計を本文の大きさで抑える。0.184 はピースの数と長さを
          // そのまま信じたので、細工した文書では何百 GB 分の文字列を作ろうとして落ちた。
          let textTotal = 0;
          for (const pc of pieces) {
            const n = Math.max(0, Math.min(pc.ce - pc.cs, wd.length - textTotal));
            textTotal += n;
            textParts.push(pc.comp ? dec1252.decode(wd.subarray(pc.fc, pc.fc + n)) : UTF16.decode(wd.subarray(pc.fc, pc.fc + n * 2)));
          }
          const allText = textParts.join('');
          const pieceAt = (cp) => {
            let lo = 0, hi = pieces.length - 1;
            while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pieces[m].cs <= cp) lo = m; else hi = m - 1; }
            return pieces[lo];
          };
          const fcOf = (cp) => { const pc = pieceAt(cp); return pc.fc + (cp - pc.cs) * (pc.comp ? 1 : 2); };

          // ---- FKP (書式の表) ----
          const readBte = (pr, isPap) => {
            const runs = [];
            if (!pr.lcb) return runs;
            const n = Math.floor((pr.lcb - 4) / 8);
            for (let i = 0; i < n; i++) {
              const pn = tdv.getUint32(pr.fc + (n + 1) * 4 + i * 4, true) & 0x3FFFFF;
              const base = pn * 512;
              if (base + 512 > wd.length) continue;
              const crun = wd[base + 511];
              for (let k = 0; k < crun; k++) {
                const f0 = dv.getUint32(base + k * 4, true), f1 = dv.getUint32(base + (k + 1) * 4, true);
                let b, s = 0, e = 0, istd = 0;
                if (isPap) {
                  b = wd[base + (crun + 1) * 4 + k * 13] * 2;
                  if (b) {
                    let cb = wd[base + b];
                    let q = base + b + 1;
                    if (cb === 0) { cb = wd[q] * 2; q += 1; } else cb = cb * 2 - 1;
                    istd = dv.getUint16(q, true);
                    s = q + 2; e = q + cb;
                  }
                } else {
                  b = wd[base + (crun + 1) * 4 + k] * 2;
                  if (b) { const cb = wd[base + b]; s = base + b + 1; e = s + cb; }
                }
                runs.push({ f0, f1, s, e, istd });
              }
            }
            runs.sort((a, b) => a.f0 - b.f0);
            return runs;
          };
          const chpx = readBte(pair(12), false), papx = readBte(pair(13), true);
          const runAt = (runs, fc) => {
            let lo = 0, hi = runs.length - 1;
            while (lo <= hi) {
              const m = (lo + hi) >> 1;
              if (runs[m].f1 <= fc) lo = m + 1; else if (runs[m].f0 > fc) hi = m - 1; else return runs[m];
            }
            return null;
          };

          // ---- 書体名 ----
          const fonts = [];
          const ff = pair(15);
          if (ff.lcb > 4) {
            let q = ff.fc;
            const cnt = tdv.getUint16(q, true);
            q += 4;
            for (let i = 0; i < cnt && q < ff.fc + ff.lcb; i++) {
              const len = tbl[q] + 1;
              let s = '';
              for (let k = q + 40; k + 1 < q + len; k += 2) { const c = tdv.getUint16(k, true); if (!c) break; s += String.fromCharCode(c); }
              fonts.push(s);
              q += len;
            }
          }

          // ---- スタイル ----
          const styles = [];
          let defFonts = [0, 0, 0];
          const st = pair(1);
          if (st.lcb > 4) {
            const cbStshi = tdv.getUint16(st.fc, true);
            const cstd = tdv.getUint16(st.fc + 2, true), cbBase = tdv.getUint16(st.fc + 4, true);
            if (cbStshi >= 18) defFonts = [tdv.getUint16(st.fc + 2 + 12, true), tdv.getUint16(st.fc + 2 + 14, true), tdv.getUint16(st.fc + 2 + 16, true)];
            let q = st.fc + 2 + cbStshi;
            for (let i = 0; i < cstd && q + 2 <= st.fc + st.lcb; i++) {
              const cb = tdv.getUint16(q, true);
              const s0 = q + 2;
              q = s0 + cb;
              if (!cb) { styles.push(null); continue; }
              try {
                const w0 = tdv.getUint16(s0, true), w1 = tdv.getUint16(s0 + 2, true), w2 = tdv.getUint16(s0 + 4, true);
                const sti = w0 & 0x0FFF, stk = w1 & 0x000F, base = w1 >> 4, cupx = w2 & 0x000F;
                let r = s0 + cbBase;
                const cch = tdv.getUint16(r, true);
                let name = '';
                for (let k = 0; k < cch; k++) name += String.fromCharCode(tdv.getUint16(r + 2 + k * 2, true));
                r += 2 + cch * 2 + 2;
                const upx = [];
                for (let k = 0; k < cupx && r + 2 <= q; k++) {
                  const cbu = tdv.getUint16(r, true);
                  upx.push([r + 2, r + 2 + cbu]);
                  r += 2 + cbu + (cbu & 1);
                }
                const sty = { sti, stk, base, name, pap: null, chp: null };
                if (stk === 1) { if (upx[0]) sty.pap = [upx[0][0] + 2, upx[0][1]]; if (upx[1]) sty.chp = upx[1]; }
                else if (stk === 2) { if (upx[0]) sty.chp = upx[0]; }
                styles.push(sty);
              } catch (e) { styles.push(null); }
            }
          }
          const chain = (istd) => {
            const out = [];
            for (let g = 0; g < 16 && istd !== 0x0FFF && styles[istd]; g++) { out.unshift(styles[istd]); istd = styles[istd].base; }
            return out;
          };

          // ---- 書式を当てる ----
          const baseR = { b: false, i: false, u: 0, strike: false, sz: 20, color: null, hl: null, va: 0, vanish: false,
            fA: fonts[defFonts[0]] || null, fE: fonts[defFonts[1]] || null, spec: false, pic: null, istdC: 0 };
          const toggle = (v, cur) => v === 0 ? false : (v === 1 ? true : (v === 0x80 ? cur : !cur));
          const applyChp = (R, s, e, buf, bdv) => {
            for (const x of docSprms(buf, s, e)) {
              const o = x.p;
              switch (x.sprm) {
                case 0x0835: R.b = toggle(buf[o], R.b); break;
                case 0x0836: R.i = toggle(buf[o], R.i); break;
                case 0x0837: R.strike = toggle(buf[o], R.strike); break;
                case 0x083C: R.vanish = toggle(buf[o], R.vanish); break;
                case 0x2A3E: R.u = buf[o]; break;
                case 0x4A43: R.sz = bdv.getUint16(o, true); break;
                case 0x2A42: R.color = DOC_ICO[buf[o]] || null; break;
                case 0x6870: R.color = buf[o + 3] === 0xFF ? null : toHex(buf[o], buf[o + 1], buf[o + 2]); break;
                case 0x2A48: R.va = buf[o]; break;
                case 0x2A0C: R.hl = DOC_ICO[buf[o]] || null; break;
                case 0x0855: R.spec = !!buf[o]; break;
                case 0x6A03: R.pic = bdv.getUint32(o, true); break;
                case 0x4A4F: R.fA = fonts[bdv.getUint16(o, true)] || R.fA; break;
                case 0x4A50: R.fE = fonts[bdv.getUint16(o, true)] || R.fE; break;
                case 0x4A30: R.istdC = bdv.getUint16(o, true); break;
              }
            }
          };
          const styleR = new Map();
          const rOfStyle = (istd) => {
            if (styleR.has(istd)) return styleR.get(istd);
            const R = Object.assign({}, baseR);
            for (const s of chain(istd)) if (s.chp) applyChp(R, s.chp[0], s.chp[1], tbl, tdv);
            styleR.set(istd, R);
            return R;
          };
          const applyPap = (P, s, e, buf, bdv) => {
            for (const x of docSprms(buf, s, e)) {
              const o = x.p;
              switch (x.sprm) {
                case 0x2403: case 0x2461: P.jc = buf[o]; break;
                case 0x840F: case 0x845E: P.indL = bdv.getInt16(o, true); break;
                case 0x840E: case 0x845D: P.indR = bdv.getInt16(o, true); break;
                case 0x8411: case 0x8460: P.indF = bdv.getInt16(o, true); break;
                case 0xA413: P.spB = bdv.getUint16(o, true); break;
                case 0xA414: P.spA = bdv.getUint16(o, true); break;
                case 0x6412: P.line = bdv.getInt16(o, true); P.mult = bdv.getUint16(o + 2, true) === 1; break;
                case 0x2416: P.inTable = !!buf[o]; break;
                case 0x2417: P.ttp = !!buf[o]; break;
                case 0x6649: P.itap = bdv.getInt32(o, true); break;
                case 0x244B: P.innerCell = !!buf[o]; break;
                case 0x244C: P.innerTtp = !!buf[o]; break;
                case 0x2407: P.pbb = !!buf[o]; break;
                case 0xD608: P.tdef = [o, o + x.len]; break;
                case 0x9407: P.rowH = bdv.getInt16(o, true); break;
                case 0xD609: P.shd80 = [o, o + x.len]; break;
                case 0xD612: P.shd = [o, o + x.len]; break;
              }
            }
          };
          const styleP = new Map();
          const pOfStyle = (istd) => {
            if (styleP.has(istd)) return styleP.get(istd);
            const P = { istd };
            for (const s of chain(istd)) if (s.pap) applyPap(P, s.pap[0], s.pap[1], tbl, tdv);
            styleP.set(istd, P);
            return P;
          };

          // ---- セクション (用紙) ----
          const sects = [];
          const sed = pair(6);
          if (sed.lcb >= 16) {
            const n = Math.floor((sed.lcb - 4) / 16);
            for (let i = 0; i < n; i++) {
              const cpEnd = tdv.getUint32(sed.fc + (i + 1) * 4, true);
              const fcSepx = tdv.getUint32(sed.fc + (n + 1) * 4 + i * 12 + 2, true);
              const s = { cpEnd, pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, cols: 1, pitch: null, vertical: false };
              if (fcSepx !== 0xFFFFFFFF && fcSepx + 2 < wd.length) {
                const cb = dv.getUint16(fcSepx, true);
                for (const x of docSprms(wd, fcSepx + 2, fcSepx + 2 + cb)) {
                  const o = x.p;
                  switch (x.sprm) {
                    case 0xB01F: s.pgW = dv.getUint16(o, true); break;
                    case 0xB020: s.pgH = dv.getUint16(o, true); break;
                    case 0xB021: s.mL = dv.getUint16(o, true); break;
                    case 0xB022: s.mR = dv.getUint16(o, true); break;
                    case 0x9023: s.mT = Math.abs(dv.getInt16(o, true)); break;
                    case 0x9024: s.mB = Math.abs(dv.getInt16(o, true)); break;
                    case 0x500B: s.cols = dv.getUint16(o, true) + 1; break;
                    case 0x9031: s.pitchRaw = dv.getInt16(o, true); break;
                    case 0x5032: s.clm = dv.getUint16(o, true); break;
                    case 0x5033: s.vertical = dv.getUint16(o, true) === 1 || dv.getUint16(o, true) === 3; break;
                  }
                }
                if (s.pitchRaw && s.clm && s.clm !== 0) s.pitch = s.pitchRaw / 20;
              }
              sects.push(s);
            }
          }
          if (!sects.length) sects.push({ cpEnd: Infinity, pgW: 11906, pgH: 16838, mT: 1985, mB: 1701, mL: 1701, mR: 1701, cols: 1, pitch: null });

          // ---- 段落と文字の組み立て ----
          const mainLen = ccp(0);
          const props = (cp) => {
            const fc = fcOf(cp);
            const pr = runAt(papx, fc);
            return pr;
          };
          // 段落 → 書式付きの文字の並び
          const fldStack = [];
          let fnNo = 0;
          const buildPara = (cs, ce) => {
            const mark = props(ce);
            const P = Object.assign({}, pOfStyle(mark ? mark.istd : 0));
            if (mark && mark.e > mark.s) applyPap(P, mark.s, mark.e, wd, dv);
            const R0 = rOfStyle(P.istd || 0);
            const items = [];
            let lastKey = null;
            const rCache = new Map();
            for (let cp = cs; cp < ce; cp++) {
              const ch = allText.charCodeAt(cp);
              const fc = fcOf(cp);
              const cr = runAt(chpx, fc);
              const key = cr ? cr.s : 0;
              let R = rCache.get(key);
              if (!R) {
                R = Object.assign({}, R0);
                if (cr && cr.e > cr.s) {
                  // 文字スタイル (sprmCIstd) があれば、その書式を先に当ててから直接の書式を重ねる
                  const tmp = Object.assign({}, R0);
                  applyChp(tmp, cr.s, cr.e, wd, dv);
                  if (tmp.istdC && styles[tmp.istdC]) for (const s of chain(tmp.istdC)) if (s.chp) applyChp(R, s.chp[0], s.chp[1], tbl, tdv);
                  applyChp(R, cr.s, cr.e, wd, dv);
                }
                rCache.set(key, R);
              }
              if (ch === 0x13) { fldStack.push('instr'); continue; }
              if (ch === 0x14) { if (fldStack.length) fldStack[fldStack.length - 1] = 'result'; continue; }
              if (ch === 0x15) { fldStack.pop(); continue; }
              if (fldStack.includes('instr')) continue;
              if (R.vanish) continue;
              if (ch === 0x01 && R.pic !== null && R.spec) { items.push({ pic: R.pic }); lastKey = null; continue; }
              if (ch === 0x02 && R.spec) { items.push({ note: ++fnNo, R }); lastKey = null; continue; }
              if (ch === 0x0C) { items.push({ page: true }); lastKey = null; continue; }
              if (ch === 0x0B || ch === 0x0E) { items.push({ br: true }); lastKey = null; continue; }
              let s;
              if (ch === 0x09) s = '\t';
              else if (ch === 0x1E) s = '‑';
              else if (ch === 0x1F) s = '­';
              else if (ch === 0xA0) s = ' ';
              else if (ch < 0x20) continue;
              else s = allText[cp];
              if (lastKey === R) items[items.length - 1].text += s;
              else { items.push({ text: s, R }); lastKey = R; }
            }
            return { P, items };
          };
          // 本文を段落に分け、表の部分を組み直す
          // 【修正 0.209】セクションの区切り (0x0C) は段落の終わりも兼ねる。0.208 は段落記号 (0x0D) だけを見ていたので、
          // セクションの最後の段落が次のセクションの頭とつながり、余計なページが 1 枚できていた。
          const sedEnds = new Set(sects.map(s => s.cpEnd));
          const blocks = [];
          let rowCells = [], cellParas = [];
          let pos = 0;
          for (let cp = 0; cp < mainLen; cp++) {
            const ch = allText.charCodeAt(cp);
            if (ch !== 0x0D && ch !== 0x07 && !(ch === 0x0C && sedEnds.has(cp + 1))) continue;
            const para = buildPara(pos, cp);
            pos = cp + 1;
            const P = para.P;
            if (P.inTable || ch === 0x07) {
              if (P.ttp && !P.innerTtp) {
                // 行の終わり: 行の書式 (列の幅・結合・罫線) を読む
                blocks.push({ row: true, cells: rowCells, tap: readTap(P, wd, dv) });
                rowCells = [];
                cellParas = [];
                continue;
              }
              if (P.innerTtp) continue;
              cellParas.push(para);
              if (ch === 0x07 && (!P.itap || P.itap <= 1) && !P.innerCell) { rowCells.push(cellParas); cellParas = []; }
              continue;
            }
            if (cellParas.length || rowCells.length) {
              // 行の終わりの印が無いまま表が終わった
              if (cellParas.length) rowCells.push(cellParas);
              blocks.push({ row: true, cells: rowCells, tap: null });
              rowCells = []; cellParas = [];
            }
            blocks.push({ para, cpEnd: cp });
          }
          if (cellParas.length) rowCells.push(cellParas);
          if (rowCells.length) blocks.push({ row: true, cells: rowCells, tap: null });

          // 脚注・テキストボックスの文字 (書式なし)
          const plain = (s) => s.replace(/[\x13][^\x14\x15]*[\x14]?/g, '').replace(/[\x00-\x08\x0E-\x1F\x15]/g, '').split(/[\r\x07]/);
          const notes = [];
          const ftnTxt = pair(3);
          if (ccp(1) > 0 && ftnTxt.lcb >= 8) {
            const n = Math.floor(ftnTxt.lcb / 4) - 1;
            const base = mainLen;
            for (let i = 0; i < n; i++) {
              const a = tdv.getUint32(ftnTxt.fc + i * 4, true), b = tdv.getUint32(ftnTxt.fc + (i + 1) * 4, true);
              const t = allText.slice(base + a, base + b).replace(/^\x02/, '');
              notes.push(plain(t).filter(x => x.trim()).join('\n'));
            }
          }
          let txbx = [];
          const tbStart = mainLen + ccp(1) + ccp(2) + ccp(3) + ccp(4) + ccp(5);
          if (ccp(6) > 0) txbx = plain(allText.slice(tbStart, tbStart + ccp(6))).map(s => s.trim()).filter(Boolean);
          return { blocks, sects, notes, txbx, data, mainLen };
        }

        // 表の行の書式 (sprmTDefTable): 列の境目・結合・罫線・塗り
        function readTap(P, wd, dv) {
          if (!P.tdef) return { rowH: P.rowH || 0 };
          const [s] = P.tdef;
          const n = wd[s];
          const x = [];
          for (let i = 0; i <= n; i++) x.push(dv.getInt16(s + 1 + i * 2, true));
          const cells = [];
          const tcBase = s + 1 + (n + 1) * 2;
          const brc80 = (o) => ({ w: wd[o], type: wd[o + 1], ico: wd[o + 2] });
          for (let i = 0; i < n; i++) {
            const o = tcBase + i * 20;
            const ok = o + 20 <= P.tdef[1];
            const f = ok ? dv.getUint16(o, true) : 0;
            cells.push({
              w: x[i + 1] - x[i], merged: !!(f & 2), first: !!(f & 1), vmerge: !!(f & 0x20), vrestart: !!(f & 0x40),
              valign: (f >> 7) & 3, vertical: !!(f & 4),
              brc: ok ? { t: brc80(o + 4), l: brc80(o + 8), b: brc80(o + 12), r: brc80(o + 16) } : null
            });
          }
          // 塗り (Shd: 前景 4 + 背景 4 + 模様 2 バイト)
          if (P.shd) {
            const [a, b] = P.shd;
            for (let i = 0, o = a; o + 10 <= b && i < cells.length; i++, o += 10) {
              if (wd[o + 7] !== 0xFF && !(wd[o + 4] === 0 && wd[o + 5] === 0 && wd[o + 6] === 0 && wd[o + 7] === 0 && dv.getUint16(o + 8, true) === 0)) {
                cells[i].shd = toHex(wd[o + 4], wd[o + 5], wd[o + 6]);
              }
            }
          } else if (P.shd80) {
            const [a, b] = P.shd80;
            for (let i = 0, o = a; o + 2 <= b && i < cells.length; i++, o += 2) {
              const v = dv.getUint16(o, true);
              const back = DOC_ICO[(v >> 5) & 0x1F];
              if (back && ((v >> 10) & 0x3F)) cells[i].shd = back;
            }
          }
          return { left: x[0], cells, rowH: P.rowH || 0 };
        }

        // Data の流れにある図 (PICF + OfficeArt) から画像を取り出す
        function docPicture(data, off, urls) {
          if (!data || off + 68 > data.length) return null;
          const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
          const lcb = dv.getUint32(off, true), cbHeader = dv.getUint16(off + 4, true), mm = dv.getUint16(off + 6, true);
          const w = dv.getInt16(off + 28, true) * dv.getUint16(off + 32, true) / 1000;
          const hh = dv.getInt16(off + 30, true) * dv.getUint16(off + 34, true) / 1000;
          const out = { w: twPx(w), h: twPx(hh), media: null };
          let p = off + cbHeader;
          if (mm === 0x66) p += 1 + data[p];
          const end = Math.min(data.length, off + lcb);
          const walk = (s, e, depth) => {
            while (s + 8 <= e && depth < 8) {
              const vi = dv.getUint16(s, true), type = dv.getUint16(s + 2, true), len = dv.getUint32(s + 4, true);
              const body = s + 8, bend = Math.min(e, body + len);
              if ((vi & 0xF) === 0xF) { const r = walk(body, bend, depth + 1); if (r) return r; }
              else if (type === 0xF007) { const r = walk(body + 36 + data[body + 33], bend, depth + 1); if (r) return r; }
              else if (type >= 0xF018 && type <= 0xF117) {
                const inst = vi >> 4;
                if (type === 0xF01A) return { kind: 'emf' };
                if (type === 0xF01B || type === 0xF01C) return { kind: 'wmf' };
                const two = { 0xF01D: [0x46B, 0x6E3], 0xF02A: [0x46B, 0x6E3], 0xF01E: [0x6E1], 0xF01F: [0x7A9], 0xF029: [0x6E5] }[type] || [];
                let q = body + 16 + (two.includes(inst) ? 16 : 0) + 1;
                let bytes = data.slice(q, bend);
                if (type === 0xF01F) bytes = dibToBmp(bytes);
                return mediaFromBytes(bytes, urls, null);
              }
              s = bend;
            }
            return null;
          };
          try { out.media = walk(p, end, 0); } catch (e) { out.media = null; }
          return out;
        }
        function dibToBmp(dib) {
          if (dib.length < 40) return dib;
          const dv = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
          const hs = dv.getUint32(0, true), bits = dv.getUint16(14, true), comp = dv.getUint32(16, true);
          let pal = dv.getUint32(32, true);
          if (!pal && bits <= 8) pal = 1 << bits;
          const off = 14 + hs + pal * 4 + (comp === 3 && hs === 40 ? 12 : 0);
          const out = new Uint8Array(14 + dib.length);
          const o = new DataView(out.buffer);
          out[0] = 0x42; out[1] = 0x4D;
          o.setUint32(2, out.length, true);
          o.setUint32(10, off, true);
          out.set(dib, 14);
          return out;
        }

        // .doc の模型を用紙に描く (Word 文書の描き方の簡易版)
        async function renderDoc(model, host, urls, stale) {
          const sect0 = model.sects[0];
          let si = 0;
          let sect = sect0;
          const pages = [];
          let page = null;
          const newPage = () => {
            const pg = h('section', 'ofd-page');
            pg.style.padding = twPx(sect.mT) + 'px ' + twPx(sect.mR) + 'px ' + twPx(sect.mB) + 'px ' + twPx(sect.mL) + 'px';
            pg.style.width = twPx(sect.pgW) + 'px';
            pg.style.minHeight = twPx(sect.pgH) + 'px';
            const body = h('div', 'ofd-body');
            if (sect.cols > 1) { body.style.columnCount = String(Math.min(6, sect.cols)); body.style.columnGap = '24px'; }
            pg.appendChild(body);
            host.appendChild(pg);
            page = { el: pg, body, fresh: true };
            pages.push(page);
          };
          newPage();
          const runCss = (R, P) => {
            const d = [];
            d.push('font-family:' + fontStack([R.fA, R.fE], /明朝|Mincho|Century/.test((R.fE || '') + (R.fA || ''))));
            const sz = R.sz / 2;
            d.push('font-size:' + (R.va ? sz * 0.65 : sz) + 'pt');
            if (R.b) d.push('font-weight:bold');
            if (R.i) d.push('font-style:italic');
            const deco = [];
            if (R.u) deco.push('underline');
            if (R.strike) deco.push('line-through');
            if (deco.length) d.push('text-decoration-line:' + deco.join(' ') + (R.u === 3 ? ';text-decoration-style:double' : ''));
            if (R.color) d.push('color:' + R.color);
            if (R.hl) d.push('background-color:' + R.hl);
            if (R.va) d.push('vertical-align:' + (R.va === 1 ? 'super' : 'sub'));
            d.push('line-height:' + lineH(sz, P).toFixed(2) + 'pt');
            return d.join(';');
          };
          const lineH = (sz, P) => {
            const nat = sz * 1.3;
            if (P.line && !P.mult) return P.line < 0 ? -P.line / TW : Math.max(P.line / TW, nat);
            const m = P.line && P.mult ? P.line / 240 : 1;
            if (sect.pitch) return sect.pitch * Math.max(1, Math.ceil(sz * 1.25 / sect.pitch - 0.01)) * m;
            return nat * m;
          };
          const renderPara = (para, target, allowPage) => {
            const { P, items } = para;
            let el = h('p', 'ofd-p');
            const st = (e) => {
              const s = e.style;
              const jc = ['left', 'center', 'right', 'justify', 'justify'][P.jc || 0] || 'left';
              s.textAlign = jc;
              if (P.jc === 4) s.textAlignLast = 'justify';
              if (P.indL) s.marginLeft = (P.indL / TW) + 'pt';
              if (P.indR) s.marginRight = (P.indR / TW) + 'pt';
              if (P.spA) s.paddingBottom = (P.spA / TW) + 'pt';
              s.tabSize = '42pt';
            };
            st(el);
            if (P.indF) el.style.textIndent = (P.indF / TW) + 'pt';
            if (P.spB) el.style.paddingTop = (P.spB / TW) + 'pt';
            let any = false;
            const firstR = items.find(x => x.R);
            for (const it of items) {
              if (it.page) {
                if (!allowPage) { el.appendChild(h('br')); continue; }
                if (any) { target().appendChild(el); page.fresh = false; }
                if (!page.fresh) newPage();
                el = h('p', 'ofd-p');
                st(el);
                any = false;
                continue;
              }
              if (it.br) { el.appendChild(h('br')); continue; }
              if (it.note) {
                const s = h('sup', 'ofd-noteref', String(it.note));
                el.appendChild(s);
                any = true;
                continue;
              }
              if (it.pic !== undefined) {
                const pic = docPicture(model.data, it.pic, urls);
                if (pic && pic.media && pic.media.url) {
                  const img = h('img', 'ofd-docimg');
                  img.alt = '';
                  img.src = pic.media.url;
                  if (pic.w > 0) img.style.width = pic.w + 'px';
                  if (pic.h > 0) img.style.height = pic.h + 'px';
                  el.appendChild(img);
                } else if (pic && pic.media) el.appendChild(imagePlaceholder(pic.media.kind, pic.w || 160, pic.h || 80));
                any = true;
                continue;
              }
              const s = h('span', null, it.text);
              s.style.cssText = runCss(it.R, P);
              el.appendChild(s);
              any = true;
            }
            const R = firstR ? firstR.R : { sz: 21 };
            el.style.fontSize = (R.sz / 2) + 'pt';
            el.style.lineHeight = lineH(R.sz / 2, P).toFixed(2) + 'pt';
            if (!any) el.appendChild(document.createTextNode('​'));
            target().appendChild(el);
            return any;
          };
          const bodyOf = () => page.body;
          let n = 0;
          const blocks = model.blocks;
          for (let bi = 0; bi < blocks.length; bi++) {
            if (stale && stale()) return pages;
            const b = blocks[bi];
            if (b.para) {
              while (si < model.sects.length - 1 && b.cpEnd >= model.sects[si].cpEnd) {
                si++;
                sect = model.sects[si];
                if (!page.fresh) newPage();
              }
              if (b.para.P.pbb && !page.fresh) newPage();
              if (renderPara(b.para, bodyOf, true)) page.fresh = false;
            } else {
              // 連続する行を 1 つの表にまとめる
              const rows = [];
              while (bi < blocks.length && blocks[bi].row) rows.push(blocks[bi++]);
              bi--;
              page.body.appendChild(renderDocTable(rows, renderPara));
              page.fresh = false;
            }
            if (++n % 40 === 0) await new Promise(r => setTimeout(r, 0));
          }
          const tail = (title, list, numbered) => {
            if (!list.length) return;
            const box = h('div', 'ofd-notes');
            box.appendChild(h('div', 'ofd-notes-sep'));
            if (title) box.appendChild(h('p', 'ofd-p ofd-doc-extra', title));
            list.forEach((t, i) => {
              const p = h('p', 'ofd-p');
              p.textContent = (numbered ? (i + 1) + ' ' : '') + t;
              box.appendChild(p);
            });
            page.el.appendChild(box);
          };
          tail(null, model.notes, true);
          tail('文書の中のテキストボックス・図形に入っている文字', model.txbx, false);
          return pages;
        }
        function renderDocTable(rows, renderPara) {
          const table = h('table', 'ofd-tbl');
          const first = rows.find(r => r.tap && r.tap.cells);
          if (first && first.tap.cells.length) {
            const sum = first.tap.cells.reduce((s, c) => s + Math.max(0, c.w), 0);
            if (sum > 0) table.style.width = twPx(sum) + 'px';
            if (first.tap.left) table.style.marginLeft = twPx(first.tap.left) + 'px';
          }
          const tbody = h('tbody');
          const bcss = (b) => {
            if (!b) return '1px solid #000';
            if (b.type === 0 || b.type === 0xFF) return 'none';
            const w = Math.max(0.5, b.w / 8);
            return (b.type === 3 ? Math.max(w, 2.25) + 'pt double ' : w + 'pt solid ') + (DOC_ICO[b.ico] || '#000000');
          };
          // 縦の結合: 同じ列位置で「続き」の印が付いたセルを数える
          const spans = rows.map(r => (r.tap && r.tap.cells) ? r.tap.cells.map(() => 1) : []);
          rows.forEach((r, ri) => {
            if (!r.tap || !r.tap.cells) return;
            r.tap.cells.forEach((c, ci) => {
              if (!c.vrestart) return;
              for (let k = ri + 1; k < rows.length; k++) {
                const d = rows[k].tap && rows[k].tap.cells && rows[k].tap.cells[ci];
                if (d && d.vmerge && !d.vrestart) { spans[ri][ci]++; spans[k][ci] = 0; } else break;
              }
            });
          });
          rows.forEach((r, ri) => {
            const tr = h('tr');
            if (r.tap && r.tap.rowH) tr.style.height = twPx(Math.abs(r.tap.rowH)) + 'px';
            r.cells.forEach((paras, ci) => {
              const c = r.tap && r.tap.cells ? r.tap.cells[ci] : null;
              if (c && c.merged) return;
              if (c && spans[ri][ci] === 0) return;
              const td = h('td');
              if (c) {
                if (spans[ri][ci] > 1) td.rowSpan = spans[ri][ci];
                let w = Math.max(0, c.w), k = ci + 1;
                if (c.first) { while (r.tap.cells[k] && r.tap.cells[k].merged) { w += r.tap.cells[k].w; k++; } td.colSpan = k - ci; }
                td.style.width = twPx(w) + 'px';
                if (c.brc) {
                  td.style.borderTop = bcss(c.brc.t); td.style.borderBottom = bcss(c.brc.b);
                  td.style.borderLeft = bcss(c.brc.l); td.style.borderRight = bcss(c.brc.r);
                } else td.style.border = '1px solid #000';
                if (c.shd) td.style.backgroundColor = c.shd;
                td.style.verticalAlign = ['top', 'middle', 'bottom'][c.valign] || 'top';
                if (c.vertical) td.style.writingMode = 'vertical-rl';
              } else td.style.border = '1px solid #000';
              for (const p of paras) renderPara(p, () => td, false);
              tr.appendChild(td);
            });
            tbody.appendChild(tr);
          });
          table.appendChild(tbody);
          return table;
        }
