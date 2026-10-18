        // -------------------------------------------------------------------------------------------------
        // Excel 97-2003 ブック (.xls / BIFF8) を読む
        //
        // OLE 複合文書の中の "Workbook" という流れに、レコード (種類 2 バイト + 長さ
        // 2 バイト + 中身) が並んでいる。8,224 バイトを超える中身は CONTINUE レコードに
        // 分かれて続くので、共有文字列 (SST) などは分かれ目をまたいで読む。
        // 結果は xlsx と同じ形の模型にする。
        // -------------------------------------------------------------------------------------------------
        const BIFF_BORDER = [null, 'thin', 'medium', 'dashed', 'dotted', 'thick', 'double', 'hair', 'mediumDashed',
          'dashDot', 'mediumDashDot', 'dashDotDot', 'mediumDashDotDot', 'slantDashDot'];
        const BIFF_H = [null, 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'];
        const BIFF_V = ['top', 'center', 'bottom', 'justify', 'distributed'];
        const BIFF_ERR = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A', 43: '#GETTING_DATA' };

        function* biffRecords(u8, start) {
          let p = start;
          while (p + 4 <= u8.length) {
            const type = u8[p] | (u8[p + 1] << 8);
            const len = u8[p + 2] | (u8[p + 3] << 8);
            const data = u8.subarray(p + 4, Math.min(u8.length, p + 4 + len));
            let q = p + 4 + len;
            const conts = [];
            while (q + 4 <= u8.length && (u8[q] | (u8[q + 1] << 8)) === 0x003C) {
              const l2 = u8[q + 2] | (u8[q + 3] << 8);
              conts.push(u8.subarray(q + 4, Math.min(u8.length, q + 4 + l2)));
              q += 4 + l2;
            }
            yield { type, data, conts };
            p = q;
          }
        }

        // CONTINUE をまたいで読むための読み手。文字の途中で分かれ目に来ると、
        // 次の塊の先頭に「1 文字 1 バイトか 2 バイトか」の印が改めて入る。
        class SegReader {
          constructor(segs) { this.segs = segs; this.si = 0; this.p = 0; }
          _next() {
            while (this.si < this.segs.length && this.p >= this.segs[this.si].length) { this.si++; this.p = 0; }
            return this.segs[this.si];
          }
          u8() { const s = this._next(); if (!s) throw new Error('eof'); return s[this.p++]; }
          u16() { return this.u8() | (this.u8() << 8); }
          u32() { return (this.u16() | (this.u16() << 16)) >>> 0; }
          skip(n) {
            while (n > 0) {
              const s = this._next();
              if (!s) return;
              const k = Math.min(n, s.length - this.p);
              this.p += k;
              n -= k;
            }
          }
          chars(cch, high) {
            const parts = [];
            while (cch > 0) {
              let s = this.segs[this.si];
              if (s && this.p >= s.length) {
                this.si++;
                this.p = 0;
                s = this.segs[this.si];
                if (!s) break;
                high = s[this.p++] & 1;
              }
              if (!s) break;
              const avail = high ? (s.length - this.p) >> 1 : s.length - this.p;
              const n = Math.min(cch, avail);
              if (n <= 0) { this.p = s.length; continue; }
              parts.push(decodeBiffChars(s, this.p, n, high));
              this.p += high ? n * 2 : n;
              cch -= n;
            }
            return parts.join('');
          }
        }
        const UTF16 = new TextDecoder('utf-16le', { ignoreBOM: true });   // 【修正 0.209】先頭の U+FEFF も 1 文字に数える (位置がずれていた)
        function decodeBiffChars(u8, p, n, high) {
          if (high) return UTF16.decode(u8.subarray(p, p + n * 2));
          let s = '';
          for (let i = 0; i < n; i += 4096) s += String.fromCharCode.apply(null, u8.subarray(p + i, p + Math.min(n, i + 4096)));
          return s;
        }
        // XLUnicodeString (長さ 2 バイト) / ShortXLUnicodeString (長さ 1 バイト)
        function biffString(data, off, shortLen, conts) {
          const r = new SegReader([data.subarray(off)].concat(conts || []));
          const cch = shortLen ? r.u8() : r.u16();
          const flags = r.u8();
          let nRun = 0, ext = 0;
          if (flags & 8) nRun = r.u16();
          if (flags & 4) ext = r.u32();
          const s = r.chars(cch, flags & 1);
          return { s, nRun, ext, r };
        }
        function decodeRk(v) {
          let x;
          if (v & 2) x = (v | 0) >> 2;
          else {
            const dv = new DataView(new ArrayBuffer(8));
            dv.setUint32(4, (v & 0xFFFFFFFC) >>> 0, true);
            x = dv.getFloat64(0, true);
          }
          return (v & 1) ? x / 100 : x;
        }

        function readXls(cfb) {
          const wbBytes = cfb.stream('Workbook');
          if (!wbBytes) {
            if (cfb.has('Book')) throw new OfficeError('Excel 95 以前の形式 (BIFF5) のブックには対応していません。');
            throw new OfficeError('Excel のブックとして読めませんでした (Workbook が見つかりません)。');
          }
          const fonts = [], fmts = new Map(), xfRaw = [], sst = [], bounds = [];
          let palette = XL_INDEXED.slice();
          let date1904 = false, active = 0;
          let first = true;
          for (const rec of biffRecords(wbBytes, 0)) {
            const d = rec.data;
            const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
            if (first) {
              first = false;
              if (rec.type !== 0x0809) throw new OfficeError('Excel のブックとして読めませんでした。');
              if (d.length >= 2 && dv.getUint16(0, true) !== 0x0600) throw new OfficeError('Excel 95 以前の形式 (BIFF5) のブックには対応していません。');
              continue;
            }
            try {
              switch (rec.type) {
                case 0x000A: break;                                         // EOF (ブックの全体部の終わり)
                case 0x002F: throw new OfficeError('パスワードで保護 (暗号化) されているため表示できません。');
                case 0x0022: date1904 = dv.getUint16(0, true) === 1; break;   // DATEMODE
                case 0x003D: active = dv.getUint16(10, true); break;          // WINDOW1
                case 0x0031: {                                               // FONT
                  const name = biffString(d, 14, true).s;
                  const bls = dv.getUint16(6, true), grbit = dv.getUint16(2, true), sss = dv.getUint16(8, true);
                  const uls = d[10];
                  fonts.push({
                    name, sz: dv.getUint16(0, true) / 20, b: bls >= 700, i: !!(grbit & 2), strike: !!(grbit & 8),
                    u: uls ? (uls === 2 || uls === 0x22 ? 'double' : 'single') : null,
                    va: sss === 1 ? 'superscript' : (sss === 2 ? 'subscript' : null), icv: dv.getUint16(4, true)
                  });
                  break;
                }
                case 0x041E: fmts.set(dv.getUint16(0, true), biffString(d, 2, false, rec.conts).s); break;   // FORMAT
                case 0x00E0: { const x = new Uint8Array(20); x.set(d.subarray(0, 20)); xfRaw.push(x); break; }   // XF (【修正 0.185】短いものは 0 で埋める)
                case 0x0092: {                                               // PALETTE
                  const n = dv.getUint16(0, true);
                  for (let i = 0; i < n && 2 + i * 4 + 3 <= d.length; i++) palette[8 + i] = toHex(d[2 + i * 4], d[3 + i * 4], d[4 + i * 4]);
                  break;
                }
                case 0x0085: {                                               // BOUNDSHEET8
                  const st = d[4] & 3, dt = d[5];
                  bounds.push({ pos: dv.getUint32(0, true), name: biffString(d, 6, true).s,
                    state: st === 0 ? 'visible' : (st === 1 ? 'hidden' : 'veryHidden'),
                    kind: dt === 0 ? 'sheet' : (dt === 2 ? 'chart' : 'other') });
                  break;
                }
                case 0x00FC: {                                               // SST
                  const r = new SegReader([d].concat(rec.conts));
                  r.u32();
                  const uniq = r.u32();
                  for (let i = 0; i < uniq; i++) {
                    const cch = r.u16(), flags = r.u8();
                    const nRun = (flags & 8) ? r.u16() : 0;
                    const ext = (flags & 4) ? r.u32() : 0;
                    const s = r.chars(cch, flags & 1);
                    let fr = null;
                    if (nRun) { fr = []; for (let k = 0; k < nRun; k++) fr.push([r.u16(), r.u16()]); }
                    if (ext) r.skip(ext);
                    sst.push({ text: s, fr });
                  }
                  break;
                }
              }
            } catch (e) {
              if (e instanceof OfficeError) throw e;
              // 1 つのレコードが壊れていても、残りは読む
            }
            if (rec.type === 0x000A) break;
          }
          const color = (icv) => (icv >= 64 || icv === 0x7FFF) ? null : (palette[icv] || null);
          const fontAt = (i) => fonts[i >= 4 ? i - 1 : i] || fonts[0] || null;
          const fontObjs = fonts.map(f => ({ name: f.name, sz: f.sz, b: f.b, i: f.i, strike: f.strike, u: f.u, va: f.va, color: color(f.icv) }));
          const fontObjAt = (i) => fontObjs[i >= 4 ? i - 1 : i] || fontObjs[0] || null;
          const xfs = xfRaw.map(d => {
            const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
            const b6 = d[6], b8 = d[8];
            const w10 = dv.getUint32(10, true), w14 = dv.getUint32(14, true), w18 = dv.getUint16(18, true);
            const side = (dg, icv) => (dg && BIFF_BORDER[dg]) ? { style: BIFF_BORDER[dg], color: color(icv) || '#000000' } : null;
            const fls = (w14 >>> 26) & 0x3F;
            const fore = color(w18 & 0x7F), back = color((w18 >> 7) & 0x7F);
            let fill = null;
            if (fls === 1) fill = fore || null;
            else if (fls > 1) fill = mixHex(back || '#FFFFFF', fore || '#000000', 0.5);
            const ifmt = dv.getUint16(2, true);
            return {
              font: fontObjAt(dv.getUint16(0, true)),
              fill,
              border: {
                l: side(w10 & 15, (w10 >>> 16) & 0x7F), r: side((w10 >>> 4) & 15, (w10 >>> 23) & 0x7F),
                t: side((w10 >>> 8) & 15, w14 & 0x7F), b: side((w10 >>> 12) & 15, (w14 >>> 7) & 0x7F)
              },
              align: { h: BIFF_H[b6 & 7], v: BIFF_V[(b6 >> 4) & 7], wrap: !!(b6 & 8), indent: b8 & 15, rot: d[7], shrink: !!(b8 & 16) },
              fmt: NumFmt.codeFor(ifmt, fmts)
            };
          });
          if (!xfs.length) xfs.push(defaultXf());
          const df = fontAt(0);
          const sheets = bounds.map(b => ({
            name: b.name, state: b.state, kind: b.kind,
            load: b.kind === 'sheet' ? async () => readXlsSheet(wbBytes, b.pos, sst, fontObjAt) : null
          }));
          if (!sheets.length) throw new OfficeError('シートが 1 枚もありませんでした。');
          if (!sheets[active] || sheets[active].state !== 'visible') active = Math.max(0, sheets.findIndex(s => s.state === 'visible'));
          return { format: 'xls', date1904, sheets, active, xfs, defaultFont: df ? { name: df.name, sz: df.sz } : { name: 'ＭＳ Ｐゴシック', sz: 11 } };
        }

        function readXlsSheet(u8, pos, sst, fontObjAt) {
          const sh = {
            rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
            showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
          };
          const rowOf = (r) => {
            let x = sh.rows.get(r);
            if (!x) { x = { ht: null, hidden: false, s: null, cells: new Map() }; sh.rows.set(r, x); }
            return x;
          };
          const put = (r, c, v, t, s, rich) => {
            if (c > 16384) return;
            rowOf(r + 1).cells.set(c + 1, { v, t, s, rich: rich || null });
          };
          const richOf = (e) => {
            if (!e || !e.fr || !e.fr.length) return null;
            const runs = [];
            const fr = e.fr;
            if (fr[0][0] > 0) runs.push({ text: e.text.slice(0, fr[0][0]), font: null });
            for (let k = 0; k < fr.length; k++) {
              const a = fr[k][0], b = k + 1 < fr.length ? fr[k + 1][0] : e.text.length;
              if (b > a) runs.push({ text: e.text.slice(a, b), font: fontObjAt(fr[k][1]) });
            }
            return runs;
          };
          let pendingStr = null;   // 文字列を返す数式は、直後の STRING レコードに値がある
          let frozen = false, pane = null;
          let first = true, depth = 0;
          for (const rec of biffRecords(u8, pos)) {
            const d = rec.data;
            const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
            if (first) { first = false; if (rec.type !== 0x0809) break; continue; }
            // 【修正 0.209】シートに貼ったグラフは、シートの中に入れ子の BOF … EOF で入っている。0.208 はその EOF で
            // 読むのをやめていたので、後ろにある結合セル・枠線の有無・固定した行と列・リンクが無くなっていた。
            if (rec.type === 0x0809) { depth++; continue; }
            if (rec.type === 0x000A) { if (depth) { depth--; continue; } break; }
            if (depth) continue;
            try {
              switch (rec.type) {
                case 0x0208: {                                              // ROW
                  const r = dv.getUint16(0, true) + 1;
                  const flags = dv.getUint32(12, true);
                  const x = rowOf(r);
                  x.ht = (dv.getUint16(6, true) & 0x7FFF) / 20;
                  x.hidden = !!(flags & 0x20);
                  if (flags & 0x80) x.s = (flags >>> 16) & 0xFFF;
                  break;
                }
                case 0x007D:                                                // COLINFO
                  sh.cols.push({ min: dv.getUint16(0, true) + 1, max: Math.min(16384, dv.getUint16(2, true) + 1),
                    width: dv.getUint16(4, true) / 256, hidden: !!(dv.getUint16(8, true) & 1), s: dv.getUint16(6, true) });
                  break;
                case 0x0055: sh.baseColW = dv.getUint16(0, true); break;                  // DEFCOLWIDTH
                case 0x0099: sh.defColW = dv.getUint16(0, true) / 256; break;             // STANDARDWIDTH
                case 0x0225: sh.defRowHt = dv.getUint16(2, true) / 20; break;             // DEFAULTROWHEIGHT
                case 0x00E5: {                                              // MERGEDCELLS
                  const n = dv.getUint16(0, true);
                  for (let i = 0; i < n && 2 + i * 8 + 8 <= d.length; i++) {
                    const o = 2 + i * 8;
                    sh.merges.push({ r1: dv.getUint16(o, true) + 1, r2: dv.getUint16(o + 2, true) + 1,
                      c1: dv.getUint16(o + 4, true) + 1, c2: dv.getUint16(o + 6, true) + 1 });
                  }
                  break;
                }
                case 0x023E: {                                              // WINDOW2
                  const g = dv.getUint16(0, true);
                  sh.showGrid = !!(g & 2);
                  sh.showZeros = !!(g & 16);
                  frozen = !!(g & 8);
                  break;
                }
                case 0x0041: pane = { cols: dv.getUint16(0, true), rows: dv.getUint16(2, true) }; break;   // PANE
                case 0x00FD: {                                              // LABELSST
                  const e = sst[dv.getUint32(6, true)];
                  put(dv.getUint16(0, true), dv.getUint16(2, true), e ? e.text : '', 's', dv.getUint16(4, true), richOf(e));
                  break;
                }
                case 0x0204: case 0x00D6:                                   // LABEL / RSTRING
                  put(dv.getUint16(0, true), dv.getUint16(2, true), biffString(d, 6, false, rec.conts).s, 's', dv.getUint16(4, true));
                  break;
                case 0x0203:                                                // NUMBER
                  put(dv.getUint16(0, true), dv.getUint16(2, true), dv.getFloat64(6, true), 'n', dv.getUint16(4, true));
                  break;
                case 0x027E:                                                // RK
                  put(dv.getUint16(0, true), dv.getUint16(2, true), decodeRk(dv.getUint32(6, true)), 'n', dv.getUint16(4, true));
                  break;
                case 0x00BD: {                                              // MULRK
                  const r = dv.getUint16(0, true), c0 = dv.getUint16(2, true);
                  const n = Math.floor((d.length - 6) / 6);
                  for (let i = 0; i < n; i++) put(r, c0 + i, decodeRk(dv.getUint32(4 + i * 6 + 2, true)), 'n', dv.getUint16(4 + i * 6, true));
                  break;
                }
                case 0x0201:                                                // BLANK
                  put(dv.getUint16(0, true), dv.getUint16(2, true), null, 'n', dv.getUint16(4, true));
                  break;
                case 0x00BE: {                                              // MULBLANK
                  const r = dv.getUint16(0, true), c0 = dv.getUint16(2, true);
                  const n = Math.floor((d.length - 6) / 2);
                  for (let i = 0; i < n; i++) put(r, c0 + i, null, 'n', dv.getUint16(4 + i * 2, true));
                  break;
                }
                case 0x0205: {                                              // BOOLERR
                  const v = d[6], isErr = d[7];
                  put(dv.getUint16(0, true), dv.getUint16(2, true), isErr ? (BIFF_ERR[v] || '#N/A') : !!v, isErr ? 'e' : 'b', dv.getUint16(4, true));
                  break;
                }
                case 0x0006: {                                              // FORMULA (計算済みの値だけ使う)
                  const r = dv.getUint16(0, true), c = dv.getUint16(2, true), s = dv.getUint16(4, true);
                  if (dv.getUint16(12, true) === 0xFFFF) {
                    const k = d[6];
                    if (k === 0) { pendingStr = { r, c, s }; put(r, c, '', 's', s); }
                    else if (k === 1) put(r, c, !!d[8], 'b', s);
                    else if (k === 2) put(r, c, BIFF_ERR[d[8]] || '#N/A', 'e', s);
                    else put(r, c, '', 's', s);
                  } else put(r, c, dv.getFloat64(6, true), 'n', s);
                  break;
                }
                case 0x0207:                                                // STRING
                  if (pendingStr) {
                    put(pendingStr.r, pendingStr.c, biffString(d, 0, false, rec.conts).s, 's', pendingStr.s);
                    pendingStr = null;
                  }
                  break;
                case 0x01B8: readBiffLink(d, sh); break;                   // HLINK
              }
            } catch (e) { /* 壊れたレコードは読み飛ばす */ }
          }
          if (frozen && pane) sh.freeze = pane;
          return sh;
        }
        // HLINK: URL の付いたリンクだけを拾う
        function readBiffLink(d, sh) {
          const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
          const r1 = dv.getUint16(0, true) + 1, r2 = dv.getUint16(2, true) + 1, c1 = dv.getUint16(4, true) + 1, c2 = dv.getUint16(6, true) + 1;
          let p = 8 + 16 + 4;
          const flags = dv.getUint32(p, true);
          p += 4;
          const skipStr = () => { const n = dv.getUint32(p, true); p += 4 + n * 2; };
          if (flags & 0x10) skipStr();          // 表示名
          if (flags & 0x80) skipStr();          // フレーム名
          if (!(flags & 1)) return;
          let url = null;
          if (flags & 0x100) {
            const n = dv.getUint32(p, true);
            url = UTF16.decode(d.subarray(p + 4, p + 4 + n * 2));
          } else {
            // URL モニカ (E0C9EA79-F9BA-CE11-8C82-00AA004BA90B)
            if (d[p] === 0xE0 && d[p + 1] === 0xC9 && d[p + 2] === 0xEA && d[p + 3] === 0x79) {
              const n = dv.getUint32(p + 16, true);
              url = UTF16.decode(d.subarray(p + 20, p + 20 + n));
            }
          }
          url = safeUrl(url ? url.replace(/\0+$/, '') : null);
          if (!url || sh.links.size > 200000) return;
          for (let r = r1; r <= Math.min(r2, r1 + 1000); r++) for (let c = c1; c <= Math.min(c2, c1 + 100); c++) sh.links.set(r + ',' + c, url);
        }
