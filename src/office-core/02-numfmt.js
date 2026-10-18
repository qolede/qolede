        // -------------------------------------------------------------------------------------------------
        // Excel の表示形式 (数値・日付の書式記号)
        //
        // セルに入っているのは数値そのもの (日付も 1900 年からの通し番号) なので、
        // 見た目は表示形式を解釈して作る。日本の成果品で使われる和暦 (ggge)・
        // 桁区切り・[赤] の負数・「"¥"#,##0」などの通貨表記を扱う。
        // -------------------------------------------------------------------------------------------------
        const NumFmt = (() => {
          const BUILTIN = {
            0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00',
            5: '"¥"#,##0;"¥"\\-#,##0', 6: '"¥"#,##0;[Red]"¥"\\-#,##0', 7: '"¥"#,##0.00;"¥"\\-#,##0.00', 8: '"¥"#,##0.00;[Red]"¥"\\-#,##0.00',
            9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'yyyy/m/d', 15: 'd-mmm-yy', 16: 'd-mmm',
            17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy/m/d h:mm',
            27: '[$-411]ge.m.d', 28: '[$-411]ggge"年"m"月"d"日"', 29: '[$-411]ggge"年"m"月"d"日"', 30: 'm/d/yy',
            31: 'yyyy"年"m"月"d"日"', 32: 'h"時"mm"分"', 33: 'h"時"mm"分"ss"秒"', 34: 'yyyy"年"m"月"', 35: 'm"月"d"日"',
            36: '[$-411]ge.m.d', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)',
            40: '#,##0.00;[Red](#,##0.00)', 41: '_ * #,##0_ ;_ * \\-#,##0_ ;_ * "-"_ ;_ @_ ',
            42: '_ "¥"* #,##0_ ;_ "¥"* \\-#,##0_ ;_ "¥"* "-"_ ;_ @_ ', 43: '_ * #,##0.00_ ;_ * \\-#,##0.00_ ;_ * "-"??_ ;_ @_ ',
            44: '_ "¥"* #,##0.00_ ;_ "¥"* \\-#,##0.00_ ;_ "¥"* "-"??_ ;_ @_ ', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0',
            48: '##0.0E+0', 49: '@', 50: '[$-411]ge.m.d', 51: '[$-411]ggge"年"m"月"d"日"', 52: 'yyyy"年"m"月"',
            53: 'm"月"d"日"', 54: '[$-411]ggge"年"m"月"d"日"', 55: 'yyyy"年"m"月"', 56: 'm"月"d"日"', 57: '[$-411]ge.m.d',
            58: '[$-411]ggge"年"m"月"d"日"'
          };
          const COLORS = {
            black: '#000000', blue: '#0000FF', cyan: '#00FFFF', green: '#00FF00', magenta: '#FF00FF', red: '#FF0000',
            white: '#FFFFFF', yellow: '#FFFF00', '黒': '#000000', '青': '#0000FF', '水': '#00FFFF', '緑': '#00FF00',
            '紫': '#FF00FF', '赤': '#FF0000', '白': '#FFFFFF', '黄': '#FFFF00'
          };
          // 元号 (始まりの日・年、略号)
          const ERAS = [
            { t: Date.UTC(2019, 4, 1), y: 2019, n: ['R', '令', '令和'] },
            { t: Date.UTC(1989, 0, 8), y: 1989, n: ['H', '平', '平成'] },
            { t: Date.UTC(1926, 11, 25), y: 1926, n: ['S', '昭', '昭和'] },
            { t: Date.UTC(1912, 6, 30), y: 1912, n: ['T', '大', '大正'] },
            { t: Date.UTC(1868, 8, 8), y: 1868, n: ['M', '明', '明治'] }
          ];
          const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
          const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
          const JDAY = ['日', '月', '火', '水', '木', '金', '土'];
          const cache = new Map();

          function splitSections(code) {
            const out = [];
            let cur = '', q = false, br = false;
            for (let i = 0; i < code.length; i++) {
              const c = code[i];
              if (q) { cur += c; if (c === '"') q = false; continue; }
              if (c === '"') { q = true; cur += c; continue; }
              if (c === '\\' && i + 1 < code.length) { cur += c + code[++i]; continue; }
              if (br) { cur += c; if (c === ']') br = false; continue; }
              if (c === '[') { br = true; cur += c; continue; }
              if (c === ';') { out.push(cur); cur = ''; continue; }
              cur += c;
            }
            out.push(cur);
            return out;
          }

          function parseSection(s) {
            const sec = { toks: [], color: null, cond: null, isDate: false, isText: false, isGeneral: false,
              jp: false, gannen: false, hasDigits: false };
            const T = sec.toks;
            const lit = (x) => {
              const last = T[T.length - 1];
              if (last && last.t === 'lit') last.s += x; else T.push({ t: 'lit', s: x });
            };
            for (let i = 0; i < s.length;) {
              const c = s[i];
              if (c === '"') {
                const j = s.indexOf('"', i + 1);
                lit(j < 0 ? s.slice(i + 1) : s.slice(i + 1, j));
                i = j < 0 ? s.length : j + 1;
                continue;
              }
              if (c === '\\') { lit(s[i + 1] || ''); i += 2; continue; }
              if (c === '_') { lit(' '); i += 2; continue; }      // 次の文字の幅の空き
              if (c === '*') { i += 2; continue; }                // 繰り返しで埋める (省く)
              if (c === '[') {
                const j = s.indexOf(']', i);
                const body = j < 0 ? s.slice(i + 1) : s.slice(i + 1, j);
                i = j < 0 ? s.length : j + 1;
                let m;
                if (COLORS[body.toLowerCase()] || COLORS[body]) sec.color = COLORS[body.toLowerCase()] || COLORS[body];
                else if ((m = /^color\s*(\d+)$/i.exec(body))) sec.color = XL_INDEXED[Math.min(63, Number(m[1]) + 7)] || null;
                else if ((m = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+(?:E[+-]?\d+)?)$/i.exec(body))) sec.cond = { op: m[1], v: Number(m[2]) };
                else if (/^(h+|m+|s+)$/i.test(body)) { T.push({ t: 'el', u: body[0].toLowerCase(), n: body.length }); sec.isDate = true; }
                else if (body[0] === '$') {
                  const dash = body.indexOf('-');
                  const sym = dash < 0 ? body.slice(1) : body.slice(1, dash);
                  if (sym) lit(sym);
                  const loc = dash < 0 ? '' : body.slice(dash + 1);
                  if (/411|ja-JP/i.test(loc)) sec.jp = true;
                  if (/gannen/i.test(loc)) { sec.jp = true; sec.gannen = true; }
                }
                continue;
              }
              if (/^general/i.test(s.slice(i, i + 7))) { T.push({ t: 'gen' }); sec.isGeneral = true; i += 7; continue; }
              if (s.slice(i, i + 4) === 'G/標準') { T.push({ t: 'gen' }); sec.isGeneral = true; i += 4; continue; }
              if (/^am\/pm/i.test(s.slice(i, i + 5))) { T.push({ t: 'ampm', f: 2 }); sec.isDate = true; i += 5; continue; }
              if (/^a\/p/i.test(s.slice(i, i + 3))) { T.push({ t: 'ampm', f: 1 }); sec.isDate = true; i += 3; continue; }
              if (c === '0' || c === '#' || c === '?') { T.push({ t: 'd', c }); sec.hasDigits = true; i++; continue; }
              if (c === '.') { T.push({ t: 'dot' }); i++; continue; }
              if (c === ',') { T.push({ t: 'comma' }); i++; continue; }
              if (c === '%') { T.push({ t: 'pct' }); i++; continue; }
              if (c === '@') { T.push({ t: 'at' }); sec.isText = true; i++; continue; }
              if ((c === 'E' || c === 'e') && (s[i + 1] === '+' || s[i + 1] === '-') && sec.hasDigits) {
                T.push({ t: 'exp', plus: s[i + 1] === '+' });
                i += 2;
                continue;
              }
              if (c === '/' ) { T.push({ t: 'slash' }); i++; continue; }
              const lc = c.toLowerCase();
              if ('ymdhsgeab'.includes(lc) && !(lc === 'b' && !/^b{2,4}/i.test(s.slice(i)))) {
                let j = i;
                while (j < s.length && s[j].toLowerCase() === lc) j++;
                T.push({ t: 'dt', c: lc === 'b' ? 'y' : lc, n: j - i });
                sec.isDate = true;
                i = j;
                continue;
              }
              lit(c);
              i++;
            }
            if (sec.isDate) {
              // m は前が時、後ろが秒なら「分」
              const dts = T.filter(t => t.t === 'dt' || t.t === 'el');
              dts.forEach((t, k) => {
                if (t.t !== 'dt' || t.c !== 'm' || t.n > 2) return;
                const prev = dts[k - 1], next = dts[k + 1];
                if ((prev && (prev.c === 'h' || (prev.t === 'el' && prev.u === 'h'))) || (next && (next.c === 's' || (next.t === 'el' && next.u === 's')))) t.min = true;
              });
              sec.hasAmpm = T.some(t => t.t === 'ampm');
              // 秒の小数 (ss.0)
              for (let k = 0; k < T.length - 1; k++) {
                if (T[k].t === 'dot' && k > 0 && (T[k - 1].c === 's' || T[k - 1].u === 's')) {
                  let n = 0;
                  while (T[k + 1 + n] && T[k + 1 + n].t === 'd' && T[k + 1 + n].c === '0') n++;
                  if (n) { T.splice(k, n + 1, { t: 'fs', n }); }
                }
              }
            } else {
              analyzeNumber(sec);
            }
            return sec;
          }

          // 数値の書式: 整数部・小数部・指数部・分数を見分けておく
          function analyzeNumber(sec) {
            const T = sec.toks;
            sec.pct = T.filter(t => t.t === 'pct').length;
            const di = T.findIndex(t => t.t === 'dot');
            const ei = T.findIndex(t => t.t === 'exp');
            const si = T.findIndex(t => t.t === 'slash');
            const digitIdx = T.map((t, i) => t.t === 'd' ? i : -1).filter(i => i >= 0);
            // 【修正 0.209】分母を数字で決めた分数 (# ?/8、?/16 など) も分数として扱う
            sec.frac = si >= 0 && digitIdx.some(i => i < si) &&
              (digitIdx.some(i => i > si) || !!(T[si + 1] && T[si + 1].t === 'lit' && /^\d/.test(T[si + 1].s)));
            const intEnd = di >= 0 ? di : (ei >= 0 ? ei : T.length);
            // 桁区切り: 整数部の数字の間にあるカンマ
            const intDigits = digitIdx.filter(i => i < intEnd);
            const firstD = intDigits.length ? intDigits[0] : -1, lastD = intDigits.length ? intDigits[intDigits.length - 1] : -1;
            sec.thousands = T.some((t, i) => t.t === 'comma' && i > firstD && i < lastD);
            // 末尾のカンマは千で割る
            let scale = 0;
            const lastDigit = digitIdx.length ? digitIdx[digitIdx.length - 1] : -1;
            const scaleFrom = sec.frac || ei >= 0 ? -1 : (di >= 0 ? Math.max(lastDigit, di) : lastD);
            if (scaleFrom >= 0) for (let i = scaleFrom + 1; i < T.length && T[i].t === 'comma'; i++) scale++;
            sec.scale = scale;
            sec.dec = di >= 0 ? digitIdx.filter(i => i > di && (ei < 0 || i < ei)).length : 0;
            sec.dotAt = di;
            sec.expAt = ei;
            sec.intEnd = intEnd;
          }

          function compile(code) {
            let c = cache.get(code);
            if (!c) {
              c = splitSections(code).slice(0, 4).map(parseSection);
              cache.set(code, c);
            }
            return c;
          }

          function codeFor(id, custom) {
            if (custom && custom.has(id)) return custom.get(id);
            return BUILTIN[id] !== undefined ? BUILTIN[id] : 'General';
          }
          function isDateCode(code) {
            const secs = compile(code || 'General');
            return secs[0] && secs[0].isDate;
          }

          // General: 列の幅に収まる範囲で、有効桁 15 桁まで
          function general(v, width) {
            if (!isFinite(v)) return String(v);
            if (v === 0) return '0';
            const a = Math.abs(v);
            const maxLen = Math.max(11, Math.min(17, width || 11));
            if (a >= 1e11 || a < 1e-9) return expo(v, 5);
            if (Number.isInteger(v) && String(v).length <= maxLen) return String(v);
            for (let p = 15; p >= 1; p--) {
              let s = String(Number(v.toPrecision(p)));
              if (/e/i.test(s)) return expo(v, 5);
              if (s.length <= maxLen) return s;
            }
            return expo(v, 5);
          }
          function expo(v, d) {
            let s = v.toExponential(d);   // 1.23457e+11
            let [m, e] = s.split('e');
            if (m.indexOf('.') >= 0) m = m.replace(/0+$/, '').replace(/\.$/, '');
            const en = Number(e);
            return m + 'E' + (en < 0 ? '-' : '+') + String(Math.abs(en)).padStart(2, '0');
          }

          function pickSection(secs, v) {
            const n = secs.length;
            if (secs.some(s => s.cond)) {
              for (let i = 0; i < Math.min(2, n); i++) {
                const c = secs[i].cond;
                if (c && test(c, v)) return { sec: secs[i], abs: c.op.startsWith('<') && c.v <= 0 };
                if (!c && i === 0) return { sec: secs[0], abs: false };
              }
              const s = secs[Math.min(2, n - 1)];
              return { sec: s, abs: v < 0 && n >= 2 };
            }
            if (n === 1 || v > 0) return { sec: secs[0], abs: false };
            if (v < 0) return { sec: secs[1] || secs[0], abs: n >= 2 };
            return { sec: n >= 3 ? secs[2] : secs[0], abs: false };
          }
          function test(c, v) {
            switch (c.op) {
              case '<': return v < c.v; case '<=': return v <= c.v; case '>': return v > c.v;
              case '>=': return v >= c.v; case '=': return v === c.v; case '<>': return v !== c.v;
            }
            return false;
          }

          // ---- 数値 ----------------------------------------------------------------------------------
          function fmtNumber(v, sec, abs, width) {
            const T = sec.toks;
            if (!sec.hasDigits) {
              // 数字の置き場の無い書式 ("-" だけ等)
              let out = '';
              for (const t of T) if (t.t === 'lit') out += t.s; else if (t.t === 'gen') out += general(abs ? Math.abs(v) : v, width);
              return (v < 0 && !abs ? '-' : '') + out;
            }
            let x = v * Math.pow(100, sec.pct) / Math.pow(1000, sec.scale);
            const neg = x < 0 && !abs;
            x = Math.abs(x);
            if (sec.frac) return (neg ? '-' : '') + fmtFraction(x, sec);
            let expPart = null;
            if (sec.expAt >= 0) {
              const intPh = T.slice(0, sec.dotAt >= 0 ? sec.dotAt : sec.expAt).filter(t => t.t === 'd').length || 1;
              let e = x === 0 ? 0 : Math.floor(Math.log10(x));
              if (intPh > 1) e = Math.floor(e / intPh) * intPh; else e = e - (intPh - 1);
              let m = x === 0 ? 0 : x / Math.pow(10, e);
              // 丸めで 10 になったら繰り上げる
              if (Number(m.toFixed(Math.min(20, sec.dec))) >= Math.pow(10, intPh)) { m /= 10; e += 1; }
              x = m;
              expPart = e;
            }
            // 【修正 0.209】丸めは 15 桁の十進の値で行う (Excel と同じ)。toFixed は 2 進の値で丸めるので、
            // 1.005 が 1.00、2.675 が 2.67 になっていた (Excel は 1.01・2.68)。
            const dd = Math.min(20, sec.dec);
            const shift = (n, k) => { const [mm, ee = '0'] = String(n).split('e'); return Number(mm + 'e' + (Number(ee) + k)); };
            let s;
            if (x < 1e15) {
              const rr = shift(Math.round(shift(Number(x.toPrecision(15)), dd)), -dd);
              s = isFinite(rr) ? rr.toFixed(dd) : x.toFixed(dd);
            } else s = x.toFixed(dd);
            if (/e/.test(s)) s = BigInt(Math.round(x)).toString();
            let [ip, fp] = s.split('.');
            fp = fp || '';
            if (ip === '0') ip = '';
            // 整数部
            const intToks = [];
            for (let i = 0; i < sec.intEnd; i++) intToks.push(T[i]);
            const intOut = fillInt(intToks, ip, sec.thousands);
            // 小数部
            let decOut = '';
            if (sec.dotAt >= 0) {
              const end = sec.expAt >= 0 ? sec.expAt : T.length;
              const decToks = T.slice(sec.dotAt + 1, end);
              // 末尾の # に当たる 0 は出さない
              const ph = decToks.filter(t => t.t === 'd');
              let keep = fp.length;
              for (let k = ph.length - 1; k >= 0 && keep > 0; k--) {
                if (ph[k].c === '0') break;
                if (fp[k] === '0') keep = k; else break;
              }
              let di = 0;
              decOut = '.';
              for (const t of decToks) {
                if (t.t === 'd') {
                  if (di < keep) decOut += fp[di];
                  else if (t.c === '0') decOut += '0';
                  else if (t.c === '?') decOut += ' ';
                  di++;
                } else if (t.t === 'lit') decOut += t.s;
                else if (t.t === 'pct') decOut += '%';
              }
            }
            let out = intOut + decOut;
            if (expPart !== null) {
              const et = T[sec.expAt];
              const after = T.slice(sec.expAt + 1);
              const nz = after.filter(t => t.t === 'd' && t.c === '0').length || 1;
              out += 'E' + (expPart < 0 ? '-' : (et.plus ? '+' : '')) + String(Math.abs(expPart)).padStart(nz, '0');
              for (const t of after) if (t.t === 'lit') out += t.s; else if (t.t === 'pct') out += '%';
            } else if (sec.dotAt < 0) {
              // 小数点の無い書式で、整数部の後ろにある記号 (% や文字)
              for (let i = sec.intEnd; i < T.length; i++) {
                const t = T[i];
                if (t.t === 'lit') out += t.s; else if (t.t === 'pct') out += '%';
              }
            }
            const isZero = !/[1-9]/.test(out);
            return (neg && !isZero ? '-' : '') + out;
          }
          // 整数部の置き場 (0 # ?) に右から数字を詰める。間の文字 (〒の 000-0000 など) も残す。
          function fillInt(toks, digits, thousands) {
            const ph = toks.filter(t => t.t === 'd');
            if (thousands) {
              // 桁区切りがある書式は、数字を区切ってから先頭の置き場へまとめて置く
              const minDigits = (() => {
                let n = 0;
                for (const t of ph.slice().reverse()) { if (t.c === '#') break; n++; }
                return n;
              })();
              let d = digits.padStart(minDigits, '0');
              d = d.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
              let out = '', placed = false;
              for (const t of toks) {
                if (t.t === 'd' || t.t === 'comma') { if (!placed) { out += d; placed = true; } }
                else if (t.t === 'lit') out += t.s;
                else if (t.t === 'pct') out += '%';
                else if (t.t === 'gen') out += d;
              }
              return out;
            }
            let di = digits.length - 1;
            const parts = [];
            let seen = 0;
            for (let k = toks.length - 1; k >= 0; k--) {
              const t = toks[k];
              if (t.t === 'd') {
                seen++;
                let ch;
                if (di >= 0) ch = digits[di--];
                else ch = t.c === '0' ? '0' : (t.c === '?' ? ' ' : '');
                if (seen === ph.length && di >= 0) { ch = digits.slice(0, di + 1) + ch; di = -1; }
                parts.push(ch);
              } else if (t.t === 'lit') parts.push(t.s);
              else if (t.t === 'pct') parts.push('%');
            }
            return parts.reverse().join('');
          }
          function fmtFraction(x, sec) {
            const T = sec.toks;
            const si = T.findIndex(t => t.t === 'slash');
            // 分母の桁数 (?/?? なら 99 まで) か、固定の分母 (?/8)
            let denToks = [];
            for (let i = si + 1; i < T.length && T[i].t === 'd'; i++) denToks.push(T[i]);
            let fixedDen = null;
            const m = /^\s*(\d+)/.exec(T.slice(si + 1).filter(t => t.t === 'lit').map(t => t.s).join(''));
            if (!denToks.length && m) fixedDen = Number(m[1]);
            // 整数部の置き場があるか (# ?/? の # の部分)
            let numStart = si - 1;
            while (numStart >= 0 && T[numStart].t === 'd') numStart--;
            const hasInt = T.slice(0, numStart + 1).some(t => t.t === 'd');
            let ip = hasInt ? Math.floor(x) : 0;
            let f = x - ip;
            let nmr, den;
            if (fixedDen) { den = fixedDen; nmr = Math.round(f * den); }
            else {
              // 【修正 0.185】分母の桁は 4 桁までにする (それより多いと 1 つのセルに何秒もかかった)
              const maxDen = Math.pow(10, Math.min(4, Math.max(1, denToks.length))) - 1;
              [nmr, den] = bestFrac(f, maxDen);
            }
            if (nmr === den && den > 0) { ip += 1; nmr = 0; }
            let out = '';
            if (hasInt) out += (ip || nmr === 0 ? String(ip) : '') + ' ';
            if (nmr === 0) return hasInt ? String(ip) : '0';
            out += nmr + '/' + den;
            return out.trim();
          }
          function bestFrac(x, maxDen) {
            let best = [Math.round(x), 1], err = Math.abs(x - best[0]);
            if (err < 1e-10) return best;
            for (let d = 1; d <= maxDen; d++) {
              const n = Math.round(x * d);
              const e = Math.abs(x - n / d);
              if (e < err - 1e-12) { err = e; best = [n, d]; if (e < 1e-10) break; }
            }
            return best;
          }

          // ---- 日付・時刻 -----------------------------------------------------------------------------
          function parts(v, date1904) {
            let days = Math.floor(v);
            let ms = Math.round((v - days) * 86400000);
            if (ms >= 86400000) { ms -= 86400000; days += 1; }
            let t;
            if (date1904) t = Date.UTC(1904, 0, 1) + days * 86400000;
            else if (days === 60) return mk(1900, 2, 29, 3, ms, NaN);     // Excel が持っている存在しない日
            else if (days < 60) t = Date.UTC(1899, 11, 31) + days * 86400000;
            else t = Date.UTC(1899, 11, 30) + days * 86400000;
            const d = new Date(t);
            return mk(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCDay(), ms, t);
          }
          function mk(y, m, d, wd, ms, t) {
            return { y, m, d, wd, H: Math.floor(ms / 3600000), M: Math.floor(ms / 60000) % 60, S: Math.floor(ms / 1000) % 60, ms: ms % 1000, t };
          }
          function era(p) {
            const t = isFinite(p.t) ? p.t : Date.UTC(p.y, p.m - 1, p.d);
            for (const e of ERAS) if (t >= e.t) return { e, y: p.y - e.y + 1 };
            return null;
          }
          function fmtDate(v, sec, date1904) {
            // 【修正 0.185】9999/12/31 (2958465) より先は日付にしない。とても大きな数に日付の書式が
            // 付いていると、月・曜日の名前が引けずに例外になり、その先の行が出なくなっていた。
            if (v < 0 || v > 2958465) return null;
            const T = sec.toks;
            // 【修正 0.209】秒の小数を出さないときは、先に秒へ丸めてから日付に分ける。0.208 は日付を決めたあとで
            // 秒を丸めていたので、0 時の直前が「同じ日の 24:00:00」になっていた。
            const p = parts(T.some(t => t.t === 'fs') ? v : Math.round(v * 86400) / 86400, date1904);
            const ampm = sec.hasAmpm;
            let out = '';
            const pad = (n, k) => String(n).padStart(k, '0');
            // 秒の小数を出すかどうかで、秒の丸め方が変わる
            const fsTok = T.find(t => t.t === 'fs');
            let S = p.S, M = p.M, H = p.H;
            if (!fsTok && p.ms >= 500) {
              S += 1;
              if (S === 60) { S = 0; M += 1; if (M === 60) { M = 0; H += 1; } }
            }
            const total = v * 86400;
            for (const t of T) {
              switch (t.t) {
                case 'lit': out += t.s; break;
                case 'dt': {
                  const n = t.n;
                  switch (t.c) {
                    case 'y': out += n <= 2 ? pad(p.y % 100, 2) : pad(p.y, 4); break;
                    case 'm':
                      if (t.min) out += n >= 2 ? pad(M, 2) : String(M);
                      else if (n === 1) out += String(p.m);
                      else if (n === 2) out += pad(p.m, 2);
                      else if (n === 3) out += MON[p.m - 1].slice(0, 3);
                      else if (n === 5) out += MON[p.m - 1][0];
                      else out += MON[p.m - 1];
                      break;
                    case 'd':
                      if (n === 1) out += String(p.d);
                      else if (n === 2) out += pad(p.d, 2);
                      else if (n === 3) out += sec.jp ? JDAY[p.wd] : DAY[p.wd].slice(0, 3);
                      else out += sec.jp ? JDAY[p.wd] + '曜日' : DAY[p.wd];
                      break;
                    case 'h': {
                      let hh = H;
                      if (ampm) { hh = hh % 12; if (hh === 0) hh = 12; }
                      out += n >= 2 ? pad(hh, 2) : String(hh);
                      break;
                    }
                    case 's': out += n >= 2 ? pad(S, 2) : String(S); break;
                    case 'a': out += n >= 4 ? JDAY[p.wd] + '曜日' : JDAY[p.wd]; break;
                    case 'g': { const e = era(p); out += e ? e.e.n[Math.min(2, n - 1)] : ''; break; }
                    case 'e': {
                      const e = era(p);
                      if (!e) { out += String(p.y); break; }
                      out += (sec.gannen && e.y === 1) ? '元' : (n >= 2 ? pad(e.y, 2) : String(e.y));
                      break;
                    }
                  }
                  break;
                }
                case 'el': {
                  const k = { h: 3600, m: 60, s: 1 }[t.u];
                  out += String(Math.floor((total + 1e-6) / k)).padStart(t.n, '0');
                  break;
                }
                case 'fs': out += '.' + String(Math.floor(p.ms / Math.pow(10, 3 - t.n))).padStart(t.n, '0'); break;
                case 'ampm':
                  out += t.f === 2 ? (H < 12 ? 'AM' : 'PM') : (H < 12 ? 'A' : 'P');
                  break;
                case 'd': out += t.c === '0' ? '0' : ''; break;
                case 'dot': out += '.'; break;
                case 'slash': out += '/'; break;
                case 'comma': out += ','; break;
                case 'pct': out += '%'; break;
              }
            }
            return out;
          }

          // 返り値: { text, color } / color は書式の [赤] などの色 (無ければ null)
          function format(v, code, opts) {
            const o = opts || {};
            const secs = compile(code || 'General');
            if (typeof v === 'string') {
              const ts = secs.length >= 4 ? secs[3] : (secs[0] && secs[0].isText ? secs[0] : null);
              if (!ts) return { text: v, color: null };
              let out = '';
              for (const t of ts.toks) if (t.t === 'at') out += v; else if (t.t === 'lit') out += t.s;
              return { text: out, color: ts.color };
            }
            if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', color: null };
            if (typeof v !== 'number' || !isFinite(v)) return { text: String(v), color: null };
            const { sec, abs } = pickSection(secs, v);
            if (!sec) return { text: general(v, o.width), color: null };
            if (sec.isGeneral && !sec.hasDigits && !sec.isDate) {
              let out = '';
              for (const t of sec.toks) {
                if (t.t === 'gen') out += general(abs ? Math.abs(v) : v, o.width);
                else if (t.t === 'lit') out += t.s;
              }
              return { text: out, color: sec.color };
            }
            if (sec.isDate) {
              const s = fmtDate(v, sec, o.date1904);
              return { text: s === null ? general(v, o.width) : s, color: sec.color };
            }
            if (sec.isText && !sec.hasDigits) {
              let out = '';
              for (const t of sec.toks) if (t.t === 'at') out += general(v, o.width); else if (t.t === 'lit') out += t.s;
              return { text: out, color: sec.color };
            }
            return { text: fmtNumber(v, sec, abs, o.width), color: sec.color };
          }
          return { format, codeFor, isDateCode, general, BUILTIN };
        })();
