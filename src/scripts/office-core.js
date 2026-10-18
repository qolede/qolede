
      // =================================================================================================
      // 【追加 0.178】OfficeCore: Excel (xlsx / xls)・Word (docx / doc) を読んで、表示用の要素を作る
      //   OfficeCore.open(file) → { kind: 'sheet' | 'word', format, info, ... }
      //   閲覧のみ。数式は再計算せず、ファイルに保存されている計算結果をそのまま出す。
      // =================================================================================================
      const OfficeCore = (() => {
        'use strict';
        // -------------------------------------------------------------------------------------------------
        // 共通の部品 (単位・XML・ZIP・色・OLE 複合文書)
        // -------------------------------------------------------------------------------------------------
        const EMU_PER_PX = 9525;                 // 96dpi で 1px = 9,525 EMU
        const ptToPx = (pt) => pt * 96 / 72;
        // 中身から作る大きさの上限。ZIP の中の 1 部品をこれより大きく展開しない
        // (壊れたファイル・悪意のあるファイルでメモリを使い切らないため)。
        const PART_LIMIT = 256 * 1024 * 1024;

        // 利用者にそのまま見せてよい文言を持つ例外
        class OfficeError extends Error {}

        function decodeXmlBytes(u8) {
          if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8);
          if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(u8);
          return new TextDecoder('utf-8').decode(u8);
        }

        function parseXml(text, name) {
          const doc = new DOMParser().parseFromString(text, 'application/xml');
          const root = doc.documentElement;
          // 途中で壊れていても、読めたところまでは使う (Office も部分的に開ける)。
          // 根から壊れていて何も取れないときだけ失敗にする。
          if (!root || root.localName === 'parsererror' || root.localName === 'html') {
            throw new OfficeError((name || 'XML') + ' を読めませんでした (XML として壊れています)。');
          }
          return doc;
        }

        // 名前空間の接頭辞はファイルによって違う (w: / ns0: など) ので、要素も属性も
        // 局所名 (localName) で探す。
        function kids(el, name) {
          const out = [];
          if (!el) return out;
          for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
            if (!name || c.localName === name) out.push(c);
          }
          return out;
        }
        function kid(el, name) {
          if (!el) return null;
          for (let c = el.firstElementChild; c; c = c.nextElementSibling) if (c.localName === name) return c;
          return null;
        }
        function path(el, ...names) {
          for (const n of names) { el = kid(el, n); if (!el) return null; }
          return el;
        }
        function all(el, name) {
          return el ? Array.from(el.getElementsByTagNameNS('*', name)) : [];
        }
        function at(el, name) {
          if (!el || !el.attributes) return null;
          const a = el.attributes;
          for (let i = 0; i < a.length; i++) if (a[i].localName === name) return a[i].value;
          return null;
        }
        // r:id / r:embed など「関係」名前空間の属性だけを見る (同名の素の属性と区別する)
        function rid(el, name = 'id') {
          if (!el || !el.attributes) return null;
          const a = el.attributes;
          for (let i = 0; i < a.length; i++) {
            if (a[i].localName === name && /relationships/.test(a[i].namespaceURI || '')) return a[i].value;
          }
          return null;
        }
        function num(v, d = null) {
          if (v === null || v === undefined || v === '') return d;
          const n = Number(v);
          return isFinite(n) ? n : d;
        }
        // <w:b/> <w:b w:val="0"/> のような有無の指定
        function onOff(el) {
          if (!el) return undefined;
          const v = at(el, 'val');
          return !(v === '0' || v === 'false' || v === 'off' || v === 'none');
        }
        function text(el) { return el ? el.textContent : ''; }

        // Excel / OOXML の文字列に入る _x000D_ のような逃がし表記を戻す
        function unescapeX(s) {
          return s.indexOf('_x') < 0 ? s : s.replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
        }

        function h(tag, cls, txt) {
          const e = document.createElement(tag);
          if (cls) e.className = cls;
          if (txt !== undefined && txt !== null) e.textContent = txt;
          return e;
        }
        const SVG_NS = 'http://www.w3.org/2000/svg';
        function svgEl(tag, attrs) {
          const e = document.createElementNS(SVG_NS, tag);
          if (attrs) for (const k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
          return e;
        }

        // 書体名は CSS の font-family にそのまま入れるので、引用符や記号を落とす。
        // 日本語名で入っている書体には英語名も添える (環境によって片方しか
        // 名前を引けないことがあるため)。
        const FONT_ALIAS = {
          'ＭＳ 明朝': 'MS Mincho', 'ＭＳ Ｐ明朝': 'MS PMincho', 'ＭＳ ゴシック': 'MS Gothic',
          'ＭＳ Ｐゴシック': 'MS PGothic', 'ＭＳ ＵＩ ゴシック': 'MS UI Gothic', '游明朝': 'Yu Mincho',
          '游ゴシック': 'Yu Gothic', '游ゴシック Light': 'Yu Gothic Light', '游明朝 Light': 'Yu Mincho Light',
          '游ゴシック Medium': 'Yu Gothic Medium', 'メイリオ': 'Meiryo', 'BIZ UDゴシック': 'BIZ UDGothic',
          'BIZ UDPゴシック': 'BIZ UDPGothic', 'BIZ UD明朝 Medium': 'BIZ UDMincho Medium',
          'BIZ UDP明朝 Medium': 'BIZ UDPMincho Medium', 'HG丸ｺﾞｼｯｸM-PRO': 'HGMaruGothicMPRO',
          'HG明朝E': 'HGMinchoE', 'HGｺﾞｼｯｸE': 'HGGothicE', 'HGP創英角ｺﾞｼｯｸUB': 'HGPSoeiKakugothicUB',
          'HG創英角ｺﾞｼｯｸUB': 'HGSoeiKakugothicUB', 'HG正楷書体-PRO': 'HGSeikaishotaiPRO'
        };
        function cleanFont(n) {
          if (!n) return null;
          const s = String(n).replace(/["'\\;{}<>()]/g, '').trim().slice(0, 64);
          return s || null;
        }
        function fontStack(names, serifHint) {
          const out = [];
          let serif = !!serifHint;
          for (const n0 of names) {
            const n = cleanFont(n0);
            if (!n || out.includes('"' + n + '"')) continue;
            out.push('"' + n + '"');
            if (FONT_ALIAS[n]) out.push('"' + FONT_ALIAS[n] + '"');
            if (/明朝|Mincho|Century|Times|Serif|Georgia|Garamond|教科書|楷書/i.test(n) && !/Sans/i.test(n)) serif = true;
          }
          out.push(serif ? 'serif' : 'sans-serif');
          return out.join(', ');
        }

        // ---- ZIP (OOXML の器) ----------------------------------------------------------------------------
        // 展開は CAD 解析部の SxfZipReader をそのまま使う (同じものを 2 つ持たない)。
        async function openZip(buffer) {
          if (typeof SxfZipReader === 'undefined') throw new OfficeError('解析部が読み込まれていません。');
          const entries = SxfZipReader.listEntries(buffer);
          const map = new Map();
          for (const e of entries) map.set(normPart(e.name), e);
          const z = {
            has: (n) => map.has(normPart(n)),
            names: () => Array.from(map.keys()),
            async bytes(n) {
              const e = map.get(normPart(n));
              if (!e) return null;
              if (e.uSize > PART_LIMIT) throw new OfficeError('ファイルの中の部品が大きすぎるため表示できません (' + n + ')。');
              if (e.encrypted) throw new OfficeError('暗号化されているため表示できません。');
              return await SxfZipReader.extract(buffer, e);
            },
            async text(n) {
              const b = await z.bytes(n);
              return b ? decodeXmlBytes(b) : null;
            },
            async xml(n) {
              const t = await z.text(n);
              return t === null ? null : parseXml(t, n);
            }
          };
          return z;
        }
        function normPart(n) {
          return String(n).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
        }
        function relsPathFor(part) {
          const i = part.lastIndexOf('/');
          return part.slice(0, i + 1) + '_rels/' + part.slice(i + 1) + '.rels';
        }
        function resolvePart(base, target) {
          let t = target;
          try { t = decodeURIComponent(t); } catch (e) {}
          t = t.replace(/\\/g, '/');
          if (t.startsWith('/')) return t.slice(1);
          const parts = base.split('/');
          parts.pop();
          for (const seg of t.split('/')) {
            if (seg === '..') parts.pop();
            else if (seg !== '.' && seg !== '') parts.push(seg);
          }
          return parts.join('/');
        }
        // 部品の関係 (rels) を読む。Map: id → { type (末尾の語), target, external }
        async function readRels(z, part) {
          const m = new Map();
          const doc = await z.xml(relsPathFor(part));
          if (!doc) return m;
          for (const r of all(doc, 'Relationship')) {
            const type = r.getAttribute('Type') || '';
            const target = r.getAttribute('Target') || '';
            const ext = (r.getAttribute('TargetMode') || '') === 'External';
            m.set(r.getAttribute('Id'), {
              type: type.slice(type.lastIndexOf('/') + 1),
              target: ext ? target : resolvePart(part, target),
              external: ext
            });
          }
          return m;
        }
        function relOfType(rels, type) {
          for (const r of rels.values()) if (r.type === type) return r;
          return null;
        }
        // 外へのリンクは http / https / mailto だけを生かす (javascript: などは捨てる)
        function safeUrl(u) {
          if (!u) return null;
          const s = String(u).trim();
          return /^(https?:|mailto:)/i.test(s) ? s : null;
        }

        // ---- 画像 ----------------------------------------------------------------------------------------
        // 中身の先頭から画像の種類を見分ける (拡張子と中身が違うことがあるため)
        function sniffImage(u8) {
          if (!u8 || u8.length < 8) return null;
          if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return 'png';
          if (u8[0] === 0xFF && u8[1] === 0xD8) return 'jpeg';
          if (u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46) return 'gif';
          if (u8[0] === 0x42 && u8[1] === 0x4D) return 'bmp';
          if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8.length > 12 &&
            u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) return 'webp';
          if ((u8[0] === 0x49 && u8[1] === 0x49 && u8[2] === 0x2A) || (u8[0] === 0x4D && u8[1] === 0x4D && u8[3] === 0x2A)) return 'tiff';
          if (u8[0] === 0x01 && u8[1] === 0x00 && u8[2] === 0x00 && u8[3] === 0x00 && u8.length > 44 &&
            u8[40] === 0x20 && u8[41] === 0x45 && u8[42] === 0x4D && u8[43] === 0x46) return 'emf';
          if ((u8[0] === 0xD7 && u8[1] === 0xCD && u8[2] === 0xC6 && u8[3] === 0x9A) ||
            ((u8[0] === 0x01 || u8[0] === 0x02) && u8[1] === 0x00 && u8[2] === 0x09 && u8[3] === 0x00)) return 'wmf';
          const head = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(512, u8.length)));
          if (/<svg[\s>]/i.test(head)) return 'svg';
          return null;
        }
        const IMG_MIME = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

        // 文書 1 つ分の画像の控え。同じ部品は 1 回だけ Blob URL にする。
        function makeMedia(z, urls) {
          const cache = new Map();
          // 【追加 0.185】文書 1 つで取り出す画像の合計に上限 (512 MB)。部品 1 つごとの上限だけでは、
          // 大きな画像を何十も詰めた文書でメモリーを使い切った。
          let total = 0;
          return {
            // 返り値: { url, kind } / kind は png・jpeg … または emf・wmf・tiff (表示できない)
            async get(part) {
              const key = normPart(part);
              if (cache.has(key)) return cache.get(key);
              let r = null;
              try {
                const b = await z.bytes(part);
                if (b && total + b.length <= 512 * 1024 * 1024) { total += b.length; r = mediaFromBytes(b, urls, part); }
              } catch (e) { r = null; }
              cache.set(key, r);
              return r;
            }
          };
        }
        function mediaFromBytes(b, urls, nameHint) {
          let kind = sniffImage(b);
          if (!kind && nameHint) {
            const ext = String(nameHint).split('.').pop().toLowerCase();
            if (ext === 'emf' || ext === 'wmf') kind = ext;
          }
          if (!kind) return { url: null, kind: 'unknown' };
          if (!IMG_MIME[kind]) return { url: null, kind };
          if (urls.closed) return { url: null, kind };   // 【追加 0.212】文書はもう閉じている
          const url = URL.createObjectURL(new Blob([b], { type: IMG_MIME[kind] }));
          urls.push(url);
          return { url, kind };
        }
        // 表示できない画像 (EMF・WMF など) の代わりに置く枠
        function imagePlaceholder(kind, wPx, hPx) {
          const d = h('div', 'oc-ph');
          if (wPx) d.style.width = wPx + 'px';
          if (hPx) d.style.height = hPx + 'px';
          const label = { emf: 'EMF', wmf: 'WMF', tiff: 'TIFF', unknown: '不明な形式' }[kind] || String(kind || '').toUpperCase();
          d.textContent = '図 (' + label + ' 形式のため表示できません)';
          d.title = 'この図は ' + label + ' 形式で保存されています。Qolédé はこの形式の図を表示できません。';
          return d;
        }

        // ---- 色 ------------------------------------------------------------------------------------------
        function hex6(s) {
          if (typeof s !== 'string') return null;
          s = s.trim();
          if (/^#?[0-9A-Fa-f]{6}$/.test(s)) return '#' + s.replace('#', '').toUpperCase();
          if (/^[0-9A-Fa-f]{8}$/.test(s)) return '#' + s.slice(2).toUpperCase();   // Excel の ARGB
          return null;
        }
        function rgbOf(hex) {
          const n = parseInt(hex.slice(1), 16);
          return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
        }
        function toHex(r, g, b) {
          const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
          return ('#' + c(r) + c(g) + c(b)).toUpperCase();
        }
        function rgbToHsl(r, g, b) {
          r /= 255; g /= 255; b /= 255;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          let hh = 0, s = 0;
          const l = (mx + mn) / 2;
          if (mx !== mn) {
            const d = mx - mn;
            s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
            if (mx === r) hh = (g - b) / d + (g < b ? 6 : 0);
            else if (mx === g) hh = (b - r) / d + 2;
            else hh = (r - g) / d + 4;
            hh /= 6;
          }
          return [hh, s, l];
        }
        function hslToRgb(hh, s, l) {
          if (s === 0) return [l * 255, l * 255, l * 255];
          const f = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
          };
          const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
          const p = 2 * l - q;
          return [f(p, q, hh + 1 / 3) * 255, f(p, q, hh) * 255, f(p, q, hh - 1 / 3) * 255];
        }
        // Excel の tint (−1〜1)。明るさだけを動かす。
        function applyTint(hex, tint) {
          if (!hex || !tint) return hex;
          const [r, g, b] = rgbOf(hex);
          let [hh, s, l] = rgbToHsl(r, g, b);
          l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
          return toHex(...hslToRgb(hh, s, l));
        }
        // DrawingML の lumMod / lumOff (10 万分率)
        function lumModOff(hex, mod, off) {
          const [r, g, b] = rgbOf(hex);
          let [hh, s, l] = rgbToHsl(r, g, b);
          l = Math.max(0, Math.min(1, l * mod + off));
          return toHex(...hslToRgb(hh, s, l));
        }
        function mixHex(hex, other, ratio) {
          const a = rgbOf(hex), b = rgbOf(other);
          return toHex(a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio);
        }
        // Excel の色番号 (indexed)。64 = 文字の既定色、65 = 背景の既定色。
        const XL_INDEXED = ('000000,FFFFFF,FF0000,00FF00,0000FF,FFFF00,FF00FF,00FFFF,' +
          '000000,FFFFFF,FF0000,00FF00,0000FF,FFFF00,FF00FF,00FFFF,800000,008000,000080,808000,' +
          '800080,008080,C0C0C0,808080,9999FF,993366,FFFFCC,CCFFFF,660066,FF8080,0066CC,CCCCFF,' +
          '000080,FF00FF,FFFF00,00FFFF,800080,800000,008080,0000FF,00CCFF,CCFFFF,CCFFCC,FFFF99,' +
          '99CCFF,FF99CC,CC99FF,FFCC99,3366FF,33CCCC,99CC00,FFCC00,FF9900,FF6600,666699,969696,' +
          '003366,339966,003300,333300,993300,993366,333399,333333').split(',').map(s => '#' + s);

        // テーマ (色・書体・線の太さ)
        function parseTheme(doc) {
          const th = {
            colors: { dk1: '#000000', lt1: '#FFFFFF', dk2: '#44546A', lt2: '#E7E6E6', accent1: '#4472C4', accent2: '#ED7D31',
              accent3: '#A5A5A5', accent4: '#FFC000', accent5: '#5B9BD5', accent6: '#70AD47', hlink: '#0563C1', folHlink: '#954F72' },
            fonts: { majorLatin: null, majorEa: null, minorLatin: null, minorEa: null },
            lineW: [9525, 19050, 28575]
          };
          if (!doc) return th;
          const cs = all(doc, 'clrScheme')[0];
          for (const c of kids(cs)) {
            const v = kid(c, 'srgbClr'), sys = kid(c, 'sysClr');
            const hex = v ? hex6(at(v, 'val')) : (sys ? hex6(at(sys, 'lastClr')) : null);
            if (hex) th.colors[c.localName] = hex;
          }
          const fs = all(doc, 'fontScheme')[0];
          const pick = (f) => {
            if (!f) return [null, null];
            const lat = at(kid(f, 'latin'), 'typeface') || null;
            let ea = at(kid(f, 'ea'), 'typeface') || null;
            if (!ea) for (const x of kids(f, 'font')) if (at(x, 'script') === 'Jpan') ea = at(x, 'typeface');
            return [lat, ea];
          };
          [th.fonts.majorLatin, th.fonts.majorEa] = pick(kid(fs, 'majorFont'));
          [th.fonts.minorLatin, th.fonts.minorEa] = pick(kid(fs, 'minorFont'));
          const ls = all(doc, 'lnStyleLst')[0];
          const ws = kids(ls, 'ln').map(l => num(at(l, 'w'), 9525));
          if (ws.length) th.lineW = ws;
          return th;
        }
        // Excel の色指定 (<color rgb|theme|indexed tint>) → #RRGGBB
        function xlColor(el, theme, indexed) {
          if (!el) return null;
          if (at(el, 'auto') === '1' || at(el, 'auto') === 'true') return null;
          let c = null;
          const rgb = at(el, 'rgb');
          if (rgb) c = hex6(rgb);
          else if (at(el, 'theme') !== null) {
            const i = num(at(el, 'theme'), 0);
            const k = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'][i];
            c = k && theme ? theme.colors[k] : null;
          } else if (at(el, 'indexed') !== null) {
            const i = num(at(el, 'indexed'), 64);
            if (i === 64 || i === 65) return null;
            c = (indexed && indexed[i]) || XL_INDEXED[i] || null;
          }
          const tint = num(at(el, 'tint'), 0);
          return c && tint ? applyTint(c, tint) : c;
        }
        // DrawingML の色 (srgbClr / schemeClr / sysClr / prstClr と、その修飾)
        const PRST_CLR = { black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00',
          gray: '#808080', grey: '#808080', orange: '#FFA500', lightGray: '#D3D3D3', darkGray: '#A9A9A9', navy: '#000080', cyan: '#00FFFF', magenta: '#FF00FF' };
        function dmlColor(el, theme, phClr) {
          // el は solidFill などの親。子の色要素を探す。
          if (!el) return null;
          let c = null, node = null;
          for (const k of kids(el)) {
            const n = k.localName;
            if (n === 'srgbClr') { c = hex6(at(k, 'val')); node = k; break; }
            if (n === 'scrgbClr') { c = toHex(num(at(k, 'r'), 0) / 1000 * 2.55, num(at(k, 'g'), 0) / 1000 * 2.55, num(at(k, 'b'), 0) / 1000 * 2.55); node = k; break; }
            if (n === 'sysClr') { c = hex6(at(k, 'lastClr')) || (at(k, 'val') === 'window' ? '#FFFFFF' : '#000000'); node = k; break; }
            if (n === 'prstClr') { c = PRST_CLR[at(k, 'val')] || '#000000'; node = k; break; }
            if (n === 'schemeClr') {
              let v = at(k, 'val');
              v = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }[v] || v;
              c = v === 'phClr' ? (phClr || null) : ((theme && theme.colors[v]) || null);
              node = k;
              break;
            }
          }
          if (!c || !node) return c ? { color: c, alpha: 1 } : null;
          let alpha = 1;
          let mod = 1, off = 0;
          for (const m of kids(node)) {
            const v = num(at(m, 'val'), 100000) / 100000;
            switch (m.localName) {
              case 'lumMod': mod = v; break;
              case 'lumOff': off = v; break;
              case 'tint': c = mixHex(c, '#FFFFFF', 1 - v); break;
              case 'shade': c = mixHex(c, '#000000', 1 - v); break;
              case 'alpha': alpha = v; break;
            }
          }
          if (mod !== 1 || off !== 0) c = lumModOff(c, mod, off);
          return { color: c, alpha };
        }

        // ---- OLE 複合文書 (Excel 97-2003 の .xls、Word 97-2003 の .doc の器) -------------------------------
        function readCfb(buffer) {
          const u8 = new Uint8Array(buffer);
          const dv = new DataView(buffer);
          const sig = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
          for (let i = 0; i < 8; i++) if (u8[i] !== sig[i]) throw new OfficeError('Office 97-2003 形式のファイルとして読めませんでした。');
          const secSize = 1 << dv.getUint16(30, true);
          const miniSize = 1 << dv.getUint16(32, true);
          const nFat = dv.getUint32(44, true);
          const dirStart = dv.getUint32(48, true);
          // 【修正 0.185】規格で 4096 に決まっている値。ファイルの値をそのまま使うと、とても大きな値のとき
          // 小さな流れの読み取りで何 GB も確保しようとした。
          const miniCutoff = 4096;
          const miniFatStart = dv.getUint32(60, true);
          let difatSec = dv.getUint32(68, true);
          const secOff = (s) => (s + 1) * secSize;
          // FAT の置き場所の一覧 (DIFAT)
          const fatSecs = [];
          // 【修正 0.185】FAT の数はファイルの大きさから決まる上限で抑え、DIFAT の輪 (自分を指す) も止める。
          // 0.184 は 1 KB の細工したファイルで 1 GB を超えるメモリーを使った。
          const nFatMax = Math.min(nFat, Math.ceil(u8.length / secSize) + 1);
          const difatSeen = new Set();
          for (let i = 0; i < 109 && fatSecs.length < nFatMax; i++) {
            const s = dv.getUint32(76 + i * 4, true);
            if (s >= 0xFFFFFFFA) break;
            fatSecs.push(s);
          }
          for (let guard = 0; difatSec < 0xFFFFFFFA && fatSecs.length < nFatMax && guard < 100000; guard++) {
            if (difatSeen.has(difatSec)) break;
            difatSeen.add(difatSec);
            const o = secOff(difatSec);
            if (o + secSize > u8.length) break;
            for (let i = 0; i < secSize / 4 - 1 && fatSecs.length < nFatMax; i++) fatSecs.push(dv.getUint32(o + i * 4, true));
            difatSec = dv.getUint32(o + secSize - 4, true);
          }
          const per = secSize / 4;
          const fat = new Uint32Array(fatSecs.length * per);
          fatSecs.forEach((s, i) => {
            const o = secOff(s);
            if (o + secSize <= u8.length) fat.set(new Uint32Array(buffer.slice(o, o + secSize)), i * per);
          });
          const chain = (start, table) => {
            const out = [];
            const seen = new Set();
            for (let s = start; s < 0xFFFFFFFA && s < table.length && !seen.has(s); s = table[s]) {
              seen.add(s);
              out.push(s);
            }
            return out;
          };
          const readBig = (start, size) => {
            let secs = chain(start, fat);
            // 【修正 0.185】ファイルの外を指す鎖はそこで打ち切る (中身の無い 0 を大量に確保しない)
            const outside = secs.findIndex(s => secOff(s) >= u8.length);
            if (outside >= 0) secs = secs.slice(0, outside);
            const out = new Uint8Array(size !== undefined ? Math.min(size, secs.length * secSize) : secs.length * secSize);
            let p = 0;
            for (const s of secs) {
              if (p >= out.length) break;
              const o = secOff(s);
              const n = Math.min(secSize, out.length - p, Math.max(0, u8.length - o));
              out.set(u8.subarray(o, o + n), p);
              p += secSize;
            }
            return out;
          };
          // ディレクトリ
          const dirBytes = readBig(dirStart);
          const ents = [];
          for (let o = 0; o + 128 <= dirBytes.length; o += 128) {
            const ddv = new DataView(dirBytes.buffer, dirBytes.byteOffset + o, 128);
            const nameLen = ddv.getUint16(64, true);
            let name = '';
            for (let i = 0; i + 2 < nameLen && i < 64; i += 2) name += String.fromCharCode(ddv.getUint16(i, true));
            ents.push({
              name, type: ddv.getUint8(66), left: ddv.getUint32(68, true), right: ddv.getUint32(72, true),
              child: ddv.getUint32(76, true), start: ddv.getUint32(116, true), size: ddv.getUint32(120, true)
            });
          }
          const root = ents[0];
          if (!root) throw new OfficeError('Office 97-2003 形式のファイルとして読めませんでした (目次がありません)。');
          // ミニストリーム (小さな流れはここにまとめて入っている)
          let miniFat = null, miniStream = null;
          const ensureMini = () => {
            if (miniFat) return;
            const mf = readBig(miniFatStart);
            miniFat = new Uint32Array(mf.buffer, mf.byteOffset, Math.floor(mf.length / 4));
            miniStream = readBig(root.start, root.size);
          };
          const readStream = (e) => {
            if (e.size < miniCutoff) {
              ensureMini();
              const secs = chain(e.start, miniFat);
              const out = new Uint8Array(Math.min(e.size, secs.length * miniSize));   // 【修正 0.185】実際にある分だけ
              let p = 0;
              for (const s of secs) {
                if (p >= out.length) break;
                const o = s * miniSize;
                const n = Math.min(miniSize, out.length - p);
                out.set(miniStream.subarray(o, o + n), p);
                p += miniSize;
              }
              return out;
            }
            return readBig(e.start, e.size);
          };
          // 根の直下にある名前だけを集める (埋め込みオブジェクトの中の同名の流れと混ぜない)
          const top = new Map();
          const walk = (i, depth) => {
            if (i >= ents.length || i === 0xFFFFFFFF || depth > 64) return;
            const e = ents[i];
            if (!e || top.has(e.name.toLowerCase())) return;
            top.set(e.name.toLowerCase(), e);
            walk(e.left, depth + 1);
            walk(e.right, depth + 1);
          };
          walk(root.child, 0);
          // 【追加 0.252】ある置き場所の子 (左右の枝をたどる。輪や深すぎる枝は止める)
          const kidsOf = (start) => {
            const out = [], seen = new Set();
            const go = (i, depth) => {
              if (i >= ents.length || i === 0xFFFFFFFF || depth > 64 || seen.has(i)) return;
              seen.add(i);
              const e = ents[i];
              if (!e || !e.type) return;
              out.push(e);
              go(e.left, depth + 1);
              go(e.right, depth + 1);
            };
            go(start, 0);
            return out;
          };
          return {
            has: (n) => top.has(n.toLowerCase()),
            names: () => Array.from(top.values()).map(e => e.name),
            // 【追加 0.252】根の直下より下の流れ (例: sub('EmbedItems') で子の一覧、at('EmbedItems', 'Embedding 1', 'Contents') で中身)。
            // 置き場所 (storage) の子は、根の直下と同じく左右の枝をたどって集める
            sub(...names) {
              let list = kidsOf(root.child);
              for (const n of names) {
                const e = list.find(x => x.name.toLowerCase() === String(n).toLowerCase());
                if (!e || e.type !== 1) return [];
                list = kidsOf(e.child);
              }
              return list.map(e => e.name);
            },
            at(...names) {
              let list = kidsOf(root.child), e = null;
              for (const n of names) {
                e = list.find(x => x.name.toLowerCase() === String(n).toLowerCase());
                if (!e) return null;
                list = e.type === 1 ? kidsOf(e.child) : [];
              }
              return e && e.type === 2 ? readStream(e) : null;
            },
            stream(n) {
              const e = top.get(n.toLowerCase());
              return e && e.type === 2 ? readStream(e) : null;
            }
          };
        }

        // 文書の概要 (\x05SummaryInformation)。表題・作成者・日時など。
        function readSummaryInfo(bytes) {
          const out = {};
          if (!bytes || bytes.length < 48) return out;
          try {
            const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            const off = dv.getUint32(44, true);
            const cnt = dv.getUint32(off + 4, true);
            let cp = 1252;
            const props = [];
            for (let i = 0; i < cnt && i < 64; i++) props.push([dv.getUint32(off + 8 + i * 8, true), dv.getUint32(off + 12 + i * 8, true)]);
            for (const [id, po] of props) if (id === 1) cp = dv.getUint16(off + po + 4, true);
            const dec = new TextDecoder(cp === 932 ? 'shift_jis' : (cp === 65001 ? 'utf-8' : 'windows-1252'));
            for (const [id, po] of props) {
              const p = off + po;
              const type = dv.getUint32(p, true);
              let v = null;
              if (type === 30) {          // 文字列
                const n = dv.getUint32(p + 4, true);
                v = dec.decode(bytes.subarray(p + 8, p + 8 + Math.max(0, n - 1))).replace(/\0+$/, '');
              } else if (type === 31) {   // UTF-16 文字列
                const n = dv.getUint32(p + 4, true);
                let s = '';
                for (let k = 0; k < n - 1; k++) s += String.fromCharCode(dv.getUint16(p + 8 + k * 2, true));
                v = s;
              } else if (type === 64) {   // 日時 (1601 年からの 100ns)
                const lo = dv.getUint32(p + 4, true), hi = dv.getUint32(p + 8, true);
                const ms = (hi * 4294967296 + lo) / 10000 - 11644473600000;
                if (ms > 0) v = new Date(ms);
              } else if (type === 3) v = dv.getInt32(p + 4, true);
              const key = { 2: 'title', 3: 'subject', 4: 'creator', 8: 'lastModifiedBy', 12: 'created', 13: 'modified', 14: 'pages', 18: 'application' }[id];
              if (key && v !== null && v !== '') out[key] = v;
            }
          } catch (e) {}
          return out;
        }
        // docProps/core.xml・app.xml (OOXML の概要)
        async function readOoxmlProps(z) {
          const out = {};
          try {
            const core = await z.xml('docProps/core.xml');
            if (core) {
              const g = (n) => { const e = all(core, n)[0]; return e ? e.textContent.trim() : ''; };
              if (g('title')) out.title = g('title');
              if (g('creator')) out.creator = g('creator');
              if (g('lastModifiedBy')) out.lastModifiedBy = g('lastModifiedBy');
              const c = Date.parse(g('created')), m = Date.parse(g('modified'));
              if (isFinite(c)) out.created = new Date(c);
              if (isFinite(m)) out.modified = new Date(m);
            }
            const app = await z.xml('docProps/app.xml');
            if (app) {
              const g = (n) => { const e = all(app, n)[0]; return e ? e.textContent.trim() : ''; };
              if (g('Application')) out.application = g('Application') + (g('AppVersion') ? ' ' + g('AppVersion') : '');
              if (g('Pages')) out.pages = Number(g('Pages'));
            }
          } catch (e) {}
          return out;
        }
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
        // 【追加 0.185】書式の処理で例外が出ても、そのセルを書式なしで出して表の描画を続ける
        function safeFormat(v, fmt, o) {
          try { return NumFmt.format(v, fmt, o); } catch (e) {
            try { return { text: typeof v === 'number' ? NumFmt.general(v, o && o.width) : String(v), color: null }; } catch (x) { return { text: String(v), color: null }; }
          }
        }
        // -------------------------------------------------------------------------------------------------
        // Excel ブック (xlsx / xlsm / xltx) を読む
        //
        // 読み取った結果は .xls (BIFF8) と同じ形 (ブックの模型) にそろえ、表の
        // 描画 (SheetView) は形式を問わず 1 つで済ませる。
        //   wb.sheets[i] = { name, state, kind, load() → シートの模型 }
        //   wb.xfs[i]    = { font, fill, border, align, fmt }  (セルの s が指す書式)
        // -------------------------------------------------------------------------------------------------
        function decodeRef(ref) {
          let i = 0, c = 0;
          const s = String(ref).toUpperCase();
          while (i < s.length) {
            const ch = s.charCodeAt(i);
            if (ch === 36) { i++; continue; }            // $
            if (ch < 65 || ch > 90) break;
            c = c * 26 + (ch - 64);
            i++;
          }
          const r = parseInt(s.slice(i).replace(/\$/g, ''), 10);
          return { r: isFinite(r) ? r : 0, c };
        }
        function decodeRange(ref) {
          const [a, b] = String(ref).split(':');
          const p = decodeRef(a), q = decodeRef(b || a);
          return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
        }
        function colName(c) {
          let s = '';
          while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
          return s;
        }

        function xlFont(el, theme, indexed) {
          const f = { name: null, sz: null, b: false, i: false, u: null, strike: false, color: null, va: null };
          if (!el) return f;
          for (const c of kids(el)) {
            switch (c.localName) {
              case 'name': case 'rFont': f.name = at(c, 'val'); break;
              case 'sz': f.sz = num(at(c, 'val'), null); break;
              case 'b': f.b = onOff(c); break;
              case 'i': f.i = onOff(c); break;
              case 'strike': f.strike = onOff(c); break;
              case 'u': f.u = at(c, 'val') || 'single'; if (f.u === 'none') f.u = null; break;
              case 'color': f.color = xlColor(c, theme, indexed); break;
              case 'vertAlign': { const v = at(c, 'val'); f.va = (v === 'superscript' || v === 'subscript') ? v : null; break; }
            }
          }
          return f;
        }

        async function readXlsx(z, info) {
          const rootRels = await readRels(z, '');
          const off = relOfType(rootRels, 'officeDocument');
          const wbPart = off ? off.target : 'xl/workbook.xml';
          const wbDoc = await z.xml(wbPart);
          if (!wbDoc) throw new OfficeError('ブックの本体 (workbook.xml) が見つかりませんでした。');
          const wbRels = await readRels(z, wbPart);
          const themeRel = relOfType(wbRels, 'theme');
          const theme = parseTheme(themeRel ? await z.xml(themeRel.target) : null);
          const wbPr = all(wbDoc, 'workbookPr')[0];
          const date1904 = at(wbPr, 'date1904') === '1' || at(wbPr, 'date1904') === 'true';
          // 共有文字列
          const sstRel = relOfType(wbRels, 'sharedStrings');
          const sst = [];
          if (sstRel) {
            const sd = await z.xml(sstRel.target);
            if (sd) for (const si of kids(sd.documentElement, 'si')) sst.push(readRichText(si, theme, null));
          }
          // 書式
          const stRel = relOfType(wbRels, 'styles');
          const styles = await readXlsxStyles(stRel ? await z.xml(stRel.target) : null, theme);
          // 共有文字列の書式付き文字の色は、ブックの色番号表で読み直す
          if (styles.indexed) for (const s of sst) if (s.runs) s.runs.forEach(r => { if (r.fontEl) r.font = xlFont(r.fontEl, theme, styles.indexed); });
          const media = makeMedia(z, info.urls);
          const sheets = [];
          const view = all(wbDoc, 'workbookView')[0];
          for (const sh of all(wbDoc, 'sheet')) {
            const r = wbRels.get(rid(sh));
            const kind = !r ? 'other' : (r.type === 'worksheet' ? 'sheet' : (r.type === 'chartsheet' ? 'chart' : 'other'));
            const part = r ? r.target : null;
            sheets.push({
              name: at(sh, 'name') || '',
              state: at(sh, 'state') || 'visible',
              kind,
              load: kind === 'sheet' ? () => readXlsxSheet(z, part, sst, theme, styles, media, date1904) : null
            });
          }
          if (!sheets.length) throw new OfficeError('シートが 1 枚もありませんでした。');
          let active = num(at(view, 'activeTab'), 0);
          if (!sheets[active] || sheets[active].state !== 'visible') active = Math.max(0, sheets.findIndex(s => s.state === 'visible'));
          return { format: 'xlsx', date1904, sheets, active, xfs: styles.xfs, defaultFont: styles.defaultFont, theme };
        }

        // 文字列 (si / is)。書式付きなら runs に分けて持つ。ふりがな (rPh) は本文に入れない。
        function readRichText(si, theme, indexed) {
          const rs = kids(si, 'r');
          if (!rs.length) {
            const t = kid(si, 't');
            return { text: t ? unescapeX(t.textContent) : '' };
          }
          const runs = [];
          let whole = '';
          const t0 = kid(si, 't');
          if (t0) { const s = unescapeX(t0.textContent); runs.push({ text: s, font: null }); whole += s; }
          for (const r of rs) {
            const t = kid(r, 't');
            const s = t ? unescapeX(t.textContent) : '';
            const fe = kid(r, 'rPr');
            runs.push({ text: s, font: fe ? xlFont(fe, theme, indexed) : null, fontEl: fe });
            whole += s;
          }
          return { text: whole, runs };
        }

        function readXlsxStyles(doc, theme) {
          const st = { xfs: [], defaultFont: { name: 'ＭＳ Ｐゴシック', sz: 11 }, indexed: null };
          if (!doc) { st.xfs.push(defaultXf()); return st; }
          const root = doc.documentElement;
          const ic = path(root, 'colors', 'indexedColors');
          if (ic) st.indexed = kids(ic, 'rgbColor').map(c => hex6(at(c, 'rgb')));
          const fmts = new Map();
          for (const nf of kids(kid(root, 'numFmts'), 'numFmt')) fmts.set(num(at(nf, 'numFmtId'), 0), at(nf, 'formatCode') || 'General');
          const fonts = kids(kid(root, 'fonts'), 'font').map(f => xlFont(f, theme, st.indexed));
          if (fonts[0]) st.defaultFont = { name: fonts[0].name || 'ＭＳ Ｐゴシック', sz: fonts[0].sz || 11 };
          const fills = kids(kid(root, 'fills'), 'fill').map(f => {
            const pf = kid(f, 'patternFill');
            if (pf) {
              const pt = at(pf, 'patternType');
              if (!pt || pt === 'none') return null;
              const fg = xlColor(kid(pf, 'fgColor'), theme, st.indexed);
              const bg = xlColor(kid(pf, 'bgColor'), theme, st.indexed);
              if (pt === 'solid') return fg || bg || null;
              // 網掛けの模様は再現しない。前景と背景の中間の色で塗る。
              const ratio = { gray125: 0.125, gray0625: 0.0625, lightGray: 0.25, mediumGray: 0.5, darkGray: 0.75 }[pt] || 0.5;
              return mixHex(bg || '#FFFFFF', fg || '#000000', ratio);
            }
            const gf = kid(f, 'gradientFill');
            if (gf) {
              const stop = kids(gf, 'stop')[0];
              return stop ? xlColor(kid(stop, 'color'), theme, st.indexed) : null;
            }
            return null;
          });
          const borders = kids(kid(root, 'borders'), 'border').map(b => {
            const side = (n) => {
              const e = kid(b, n);
              const s = at(e, 'style');
              if (!e || !s || s === 'none') return null;
              return { style: s, color: xlColor(kid(e, 'color'), theme, st.indexed) || '#000000' };
            };
            return { l: side('left') || side('start'), r: side('right') || side('end'), t: side('top'), b: side('bottom') };
          });
          for (const xf of kids(kid(root, 'cellXfs'), 'xf')) {
            const al = kid(xf, 'alignment');
            const id = num(at(xf, 'numFmtId'), 0);
            st.xfs.push({
              font: fonts[num(at(xf, 'fontId'), 0)] || fonts[0] || null,
              fill: fills[num(at(xf, 'fillId'), 0)] || null,
              border: borders[num(at(xf, 'borderId'), 0)] || null,
              align: al ? {
                h: at(al, 'horizontal'), v: at(al, 'vertical'), wrap: at(al, 'wrapText') === '1' || at(al, 'wrapText') === 'true',
                indent: num(at(al, 'indent'), 0), rot: num(at(al, 'textRotation'), 0),
                shrink: at(al, 'shrinkToFit') === '1'
              } : null,
              fmt: NumFmt.codeFor(id, fmts)
            });
          }
          if (!st.xfs.length) st.xfs.push(defaultXf());
          return st;
        }
        function defaultXf() {
          return { font: null, fill: null, border: null, align: null, fmt: 'General' };
        }

        async function readXlsxSheet(z, part, sst, theme, styles, media, date1904) {
          const doc = await z.xml(part);
          if (!doc) throw new OfficeError('シートの中身が見つかりませんでした。');
          const ws = doc.documentElement;
          const sh = {
            rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
            showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
          };
          const sv = path(ws, 'sheetViews', 'sheetView');
          if (sv) {
            if (at(sv, 'showGridLines') === '0' || at(sv, 'showGridLines') === 'false') sh.showGrid = false;
            if (at(sv, 'showZeros') === '0' || at(sv, 'showZeros') === 'false') sh.showZeros = false;
            const pane = kid(sv, 'pane');
            if (pane && /frozen/.test(at(pane, 'state') || '')) {
              sh.freeze = { rows: num(at(pane, 'ySplit'), 0), cols: num(at(pane, 'xSplit'), 0) };
            }
          }
          const fp = kid(ws, 'sheetFormatPr');
          if (fp) {
            sh.defRowHt = num(at(fp, 'defaultRowHeight'), null);
            sh.defColW = num(at(fp, 'defaultColWidth'), null);
            sh.baseColW = num(at(fp, 'baseColWidth'), 8);
            sh.zeroHeight = at(fp, 'zeroHeight') === '1';
          }
          for (const c of kids(kid(ws, 'cols'), 'col')) {
            sh.cols.push({
              min: num(at(c, 'min'), 1), max: Math.min(16384, num(at(c, 'max'), 1)),
              width: num(at(c, 'width'), null), hidden: at(c, 'hidden') === '1' || at(c, 'hidden') === 'true',
              s: num(at(c, 's') || at(c, 'style'), 0)
            });
          }
          const data = kid(ws, 'sheetData');
          let rAuto = 0;
          for (const row of kids(data, 'row')) {
            const r = num(at(row, 'r'), rAuto + 1);
            rAuto = r;
            const rec = {
              ht: num(at(row, 'ht'), null),
              hidden: at(row, 'hidden') === '1' || at(row, 'hidden') === 'true',
              s: at(row, 'customFormat') === '1' ? num(at(row, 's'), 0) : null,
              cells: new Map()
            };
            let cAuto = 0;
            for (let ce = row.firstElementChild; ce; ce = ce.nextElementSibling) {
              if (ce.localName !== 'c') continue;
              const ref = ce.getAttribute('r');
              const col = ref ? decodeRef(ref).c : cAuto + 1;
              cAuto = col;
              const t = ce.getAttribute('t') || 'n';
              const s = num(ce.getAttribute('s'), 0);
              let v = null, rich = null, kind = t;
              const ve = kid(ce, 'v');
              if (t === 's') {
                const e = sst[num(ve ? ve.textContent : null, -1)];
                if (e) { v = e.text; rich = e.runs || null; }
                kind = 's';
              } else if (t === 'inlineStr') {
                const is = kid(ce, 'is');
                if (is) { const e = readRichText(is, theme, styles.indexed); v = e.text; rich = e.runs || null; }
                kind = 's';
              } else if (t === 'str') { v = ve ? unescapeX(ve.textContent) : ''; kind = 's'; }
              else if (t === 'b') { v = ve ? ve.textContent.trim() === '1' : null; }
              else if (t === 'e') { v = ve ? ve.textContent : null; }
              else if (t === 'd') {
                // ISO 形式の日付 → 通し番号
                const ms = ve ? Date.parse(ve.textContent.trim() + (/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(ve.textContent.trim()) || !/T/.test(ve.textContent) ? '' : 'Z')) : NaN;
                // 【変更 0.200】ブックの日付の基準 (1900 年 / 1904 年) に合わせる (コードレビュー_0184・0193・0199)。
                // 0.199 までは常に 1900 年基準で数えていたので、1904 年基準のブックでは表示が 1462 日先にずれた。
                // 1900 年基準の 1900-03-01 より前は、表示側 parts() の 1900-02-29 (Excel にだけある日) の扱いに合わせる。
                v = !isFinite(ms) ? null : date1904 ? (ms - Date.UTC(1904, 0, 1)) / 86400000
                  : (ms - (ms < Date.UTC(1900, 2, 1) ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30))) / 86400000;
                kind = 'n';
              } else {
                v = ve ? num(ve.textContent, null) : null;
                kind = 'n';
              }
              if (v === null && !s) continue;
              rec.cells.set(col, { v, t: kind, s, rich });
            }
            sh.rows.set(r, rec);
          }
          for (const m of kids(kid(ws, 'mergeCells'), 'mergeCell')) {
            const g = decodeRange(at(m, 'ref'));
            if (g.r1 > 0 && g.c1 > 0) sh.merges.push(g);
          }
          const rels = await readRels(z, part);
          for (const hl of kids(kid(ws, 'hyperlinks'), 'hyperlink')) {
            const rr = rels.get(rid(hl));
            const url = rr && rr.external ? safeUrl(rr.target) : null;
            if (!url) continue;
            const g = decodeRange(at(hl, 'ref'));
            if (sh.links.size > 200000) break;   // 【追加 0.185】リンクの数の上限 (広い範囲のリンクが何千もあると固まった)
            for (let r = g.r1; r <= Math.min(g.r2, g.r1 + 1000); r++) {
              for (let c = g.c1; c <= Math.min(g.c2, g.c1 + 100); c++) sh.links.set(r + ',' + c, url);
            }
          }
          const dr = kid(ws, 'drawing');
          if (dr) {
            const r = rels.get(rid(dr));
            if (r && !r.external) sh.drawings = await readSheetDrawing(z, r.target, theme, media);
          }
          return sh;
        }

        // シートの図 (画像・図形・グラフ)。位置はセルの番地 + EMU のずれで持つ。
        async function readSheetDrawing(z, part, theme, media) {
          const doc = await z.xml(part);
          if (!doc) return [];
          const rels = await readRels(z, part);
          const out = [];
          const anchorPos = (e) => e ? {
            c: num(text(kid(e, 'col')), 0), cOff: num(text(kid(e, 'colOff')), 0),
            r: num(text(kid(e, 'row')), 0), rOff: num(text(kid(e, 'rowOff')), 0)
          } : null;
          for (const a of kids(doc.documentElement)) {
            const ln = a.localName;
            if (ln !== 'twoCellAnchor' && ln !== 'oneCellAnchor' && ln !== 'absoluteAnchor') continue;
            const ext = kid(a, 'ext'), pos = kid(a, 'pos');
            const node = kids(a).find(k => ['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame', 'AlternateContent'].includes(k.localName));
            if (!node) continue;
            out.push({
              kind: ln, from: anchorPos(kid(a, 'from')), to: anchorPos(kid(a, 'to')),
              ext: ext ? { cx: num(at(ext, 'cx'), 0), cy: num(at(ext, 'cy'), 0) } : null,
              pos: pos ? { x: num(at(pos, 'x'), 0), y: num(at(pos, 'y'), 0) } : null,
              node, ctx: { z, part, rels, theme, media }
            });
          }
          return out;
        }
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
        // -------------------------------------------------------------------------------------------------
        // シートを表 (table) として描く
        //
        // ・列の幅・行の高さは Excel と同じ px にする (列幅は「標準の数字 1 文字の幅」
        //   を単位にした値で入っているので、既定の書体から 1 文字の幅を決めて掛ける)。
        // ・罫線は「セルの右と下」を描く。左隣・上隣のセルに付いた罫線もここで拾う
        //   (Excel ではどちらのセルに付けても同じ線になるため)。
        // ・行が多いシートは、見えている辺りから順に組み立てる (数万行でも止まらない)。
        // ・図 (画像・図形) は、列と行の位置から重ね合わせる。
        // -------------------------------------------------------------------------------------------------
        let sheetSeq = 0;
        function maxDigitWidth(name, sz) {
          const n = name || '';
          const r = /Calibri/i.test(n) ? 0.477 : (/Arial|Helvetica|Tahoma|Verdana|Segoe/i.test(n) ? 0.53 : 0.55);
          return Math.max(5, Math.round(ptToPx(sz || 11) * r));
        }
        function defaultRowPt(name, sz) {
          const n = name || '';
          if (/游|Yu /i.test(n)) return Math.round(sz * 1.7045 * 4) / 4;
          if (/Calibri/i.test(n)) return Math.round(sz * 1.3636 * 4) / 4;
          return Math.round(sz * 1.2273 * 4) / 4;
        }
        const BORDER_CSS = {
          thin: [1, 'solid'], medium: [2, 'solid'], thick: [3, 'solid'], dashed: [1, 'dashed'], dotted: [1, 'dotted'],
          hair: [1, 'dotted'], double: [3, 'double'], mediumDashed: [2, 'dashed'], dashDot: [1, 'dashed'],
          mediumDashDot: [2, 'dashed'], dashDotDot: [1, 'dashed'], mediumDashDotDot: [2, 'dashed'], slantDashDot: [2, 'dashed']
        };
        function borderCss(b) {
          const s = BORDER_CSS[b.style] || BORDER_CSS.thin;
          return s[0] + 'px ' + s[1] + ' ' + (b.color || '#000000');
        }

        class SheetView {
          constructor(wb, sh, scroller) {
            this.wb = wb;
            this.sh = sh;
            this.scroller = scroller;
            this.id = 'ocs' + (++sheetSeq);
            this.rulesDone = new Set();
            this.rules = [];
            this.next = 0;
            this.busy = false;
            this.dead = false;
            this._onScroll = () => this._maybeMore();
          }
          destroy() {
            this.dead = true;
            this.scroller.removeEventListener('scroll', this._onScroll);
          }
          // 組み立てた要素を返す (中身の大部分は後から足していく)
          async build(drawCtx) {
            const wb = this.wb, sh = this.sh;
            const df = wb.defaultFont || { name: 'ＭＳ Ｐゴシック', sz: 11 };
            this.mdw = maxDigitWidth(df.name, df.sz);
            const defRowPx = Math.round(ptToPx(sh.defRowHt || defaultRowPt(df.name, df.sz)));
            const defColPx = sh.defColW ? Math.round(sh.defColW * this.mdw) : Math.round((sh.baseColW + 0.43) * this.mdw + 5);
            // 列の情報 (幅・非表示・列の書式)
            const colInfo = new Map();
            for (const c of sh.cols) {
              // 【修正 0.185】min が 0 以下 (負の数) だと上の打ち切りが効かず、何兆回も回った
              for (let k = Math.max(1, c.min); k <= c.max && k <= 16384; k++) {
                if (k > 2048 && c.max - c.min > 4096) break;   // 「全列」指定は先頭だけ見れば足りる
                colInfo.set(k, c);
              }
            }
            this.colInfo = colInfo;
            this.colPx = (c) => {
              const ci = colInfo.get(c);
              if (ci && (ci.hidden)) return 0;
              if (ci && ci.width !== null && ci.width !== undefined) return Math.round(ci.width * this.mdw);
              return defColPx;
            };
            this.rowPx = (r) => {
              const ri = sh.rows.get(r);
              if (ri && ri.hidden) return 0;
              if (sh.zeroHeight && !(ri && ri.ht)) return 0;
              if (ri && ri.ht !== null && ri.ht !== undefined) return Math.round(ptToPx(ri.ht));
              return defRowPx;
            };
            // 使われている範囲 (値のあるセル・塗りや罫線のあるセル・結合・図)
            let maxR = 0, maxC = 0;
            const visibleStyle = (s) => {
              const x = wb.xfs[s];
              return x && (x.fill || (x.border && (x.border.l || x.border.r || x.border.t || x.border.b)));
            };
            for (const [r, row] of sh.rows) {
              for (const [c, cell] of row.cells) {
                if ((cell.v !== null && cell.v !== '') || visibleStyle(cell.s)) {
                  if (r > maxR) maxR = r;
                  if (c > maxC) maxC = c;
                }
              }
            }
            for (const m of sh.merges) { maxR = Math.max(maxR, m.r2); maxC = Math.max(maxC, m.c2); }
            for (const d of sh.drawings) {
              const e = d.to || d.from;
              if (e) { maxR = Math.max(maxR, e.r + 1); maxC = Math.max(maxC, e.c + 1); }
            }
            this.cut = maxC > 1024;
            maxC = Math.min(maxC, 1024);
            // 【修正 0.185】行も Excel の最大 (1,048,576 行) で抑える。0.184 は行番号や結合の範囲に
            // とても大きな値 (例: r="2000000000") が書かれていると、その数だけ行を並べようとして固まった。
            maxR = Math.min(maxR, 1048576);
            this.maxR = maxR;
            this.maxC = maxC;
            // 見える行・列と、その位置 (px)
            const vc = [], colLeft = [0];
            this.rhW = Math.max(32, 12 + String(maxR || 1).length * 8);
            this.hdrH = 20;
            let x = this.rhW;
            for (let c = 1; c <= maxC; c++) {
              const w = this.colPx(c);
              colLeft[c] = x;
              if (w > 0) vc.push(c);
              x += w;
            }
            colLeft[maxC + 1] = x;
            this.totalW = x;
            const vr = [], rowTop = [0];
            let y = this.hdrH;
            for (let r = 1; r <= maxR; r++) {
              const hh = this.rowPx(r);
              rowTop[r] = y;
              if (hh > 0) vr.push(r);
              y += hh;
            }
            rowTop[maxR + 1] = y;
            this.totalH = y;
            this.vc = vc;
            this.vr = vr;
            this.colLeft = colLeft;
            this.rowTop = rowTop;
            this.vcIdx = new Map(vc.map((c, i) => [c, i]));
            this.nextCol = new Map();
            for (let i = 0; i < vc.length; i++) this.nextCol.set(vc[i], vc[i + 1] || 0);
            this.nextRow = new Map();
            for (let i = 0; i < vr.length; i++) this.nextRow.set(vr[i], vr[i + 1] || 0);
            // 結合
            this.mergeAt = new Map();
            this.covered = new Set();
            const K = (r, c) => r * 16385 + c;
            this.K = K;
            for (const m of sh.merges) {
              if (m.r2 - m.r1 > 100000 || m.c2 - m.c1 > 2000) continue;   // 【変更 0.185】先に見る (無駄な絞り込みをしない)
              const rs = vr.filter(r => r >= m.r1 && r <= m.r2), cs = vc.filter(c => c >= m.c1 && c <= Math.min(m.c2, maxC));
              if (!rs.length || !cs.length) continue;
              this.mergeAt.set(K(rs[0], cs[0]), { rs: rs.length, cs: cs.length, m, r0: rs[0], c0: cs[0], rl: rs[rs.length - 1], cl: cs[cs.length - 1] });
              for (const r of rs) for (const c of cs) if (r !== rs[0] || c !== cs[0]) this.covered.add(K(r, c));
            }
            // 固定 (ウィンドウ枠の固定)
            this.frozenR = sh.freeze ? sh.freeze.rows : 0;
            this.frozenC = sh.freeze ? sh.freeze.cols : 0;

            // 器
            const root = h('div', 'ocs-root ' + this.id);
            this.styleEl = h('style');
            root.appendChild(this.styleEl);
            if (this.cut) root.appendChild(h('div', 'oc-note', '列が多いため、1,024 列目 (' + colName(1024) + ' 列) までを表示しています。'));
            const wrap = h('div', 'ocs-wrap');
            wrap.style.width = this.totalW + 'px';
            wrap.style.minHeight = this.totalH + 'px';
            wrap.style.fontFamily = fontStack([df.name]);
            wrap.style.fontSize = (df.sz || 11) + 'pt';
            if (!sh.showGrid) wrap.classList.add('ocs-nogrid');
            const tbl = h('table', 'ocs-grid');
            tbl.style.width = this.totalW + 'px';
            const cg = h('colgroup');
            const c0 = h('col');
            c0.style.width = this.rhW + 'px';
            cg.appendChild(c0);
            for (const c of vc) { const e = h('col'); e.style.width = this.colPx(c) + 'px'; cg.appendChild(e); }
            tbl.appendChild(cg);
            const thead = h('thead');
            const htr = h('tr');
            htr.style.height = this.hdrH + 'px';
            htr.appendChild(h('th', 'ocs-corner'));
            for (const c of vc) {
              const th = h('th', 'ocs-ch', colName(c));
              if (c <= this.frozenC) th.classList.add('ocs-fz');
              htr.appendChild(th);
            }
            thead.appendChild(htr);
            tbl.appendChild(thead);
            this.tbody = h('tbody');
            tbl.appendChild(this.tbody);
            wrap.appendChild(tbl);
            this.draw = h('div', 'ocs-draw');
            wrap.appendChild(this.draw);
            root.appendChild(wrap);
            this.root = root;
            this.wrap = wrap;
            // 固定する列の左端 (行見出しの右から)
            this.fzLeft = new Map();
            let fl = this.rhW;
            for (const c of vc) { if (c > this.frozenC) break; this.fzLeft.set(c, fl); fl += this.colPx(c); }
            this.fzTop = new Map();
            let ft = this.hdrH;
            for (const r of vr) { if (r > this.frozenR) break; this.fzTop.set(r, ft); ft += this.rowPx(r); }
            if (!maxR || !maxC) {
              const empty = h('div', 'oc-note', 'このシートには何も入っていません。');
              root.insertBefore(empty, wrap);
              wrap.style.display = 'none';
            }
            this.drawCtx = drawCtx;
            return root;
          }
          // 画面に入れた後に呼ぶ。最初の分の行を組み、図を置き、以降はスクロールに合わせて足す。
          async start() {
            if (this.dead) return;   // 【追加 0.212】destroy 済みなら登録しない
            this._renderChunk(true);
            this.scroller.addEventListener('scroll', this._onScroll, { passive: true });
            await this._placeDrawings();
            this._maybeMore();
          }
          _maybeMore() {
            if (this.dead || this.busy || this.next >= this.vr.length) return;
            const last = this.tbody.lastElementChild;
            const sr = this.scroller.getBoundingClientRect();
            const lb = last ? last.getBoundingClientRect().bottom : sr.top;
            if (lb > sr.bottom + Math.max(800, sr.height * 1.5)) return;
            this.busy = true;
            requestAnimationFrame(() => {
              this.busy = false;
              if (this.dead) return;
              this._renderChunk(false);
              this._maybeMore();
            });
          }
          _renderChunk(firstChunk) {
            const vc = this.vc;
            const budget = firstChunk ? 6000 : 12000;
            const perRow = Math.max(1, vc.length);
            let n = Math.max(firstChunk ? 40 : 60, Math.floor(budget / perRow));
            const frag = document.createDocumentFragment();
            const end = Math.min(this.vr.length, this.next + n);
            for (let i = this.next; i < end; i++) frag.appendChild(this._row(this.vr[i]));
            this.next = end;
            this.tbody.appendChild(frag);
            if (this.rules.length) {
              this.styleEl.textContent += this.rules.join('\n') + '\n';
              this.rules = [];
            }
          }
          // 書式番号ごとの CSS (書体・色・塗り) は 1 回だけ作る
          _cls(s) {
            if (!this.rulesDone.has(s)) {
              this.rulesDone.add(s);
              const x = this.wb.xfs[s];
              const d = [];
              if (x && x.font) {
                const fo = x.font;
                if (fo.name) d.push('font-family:' + fontStack([fo.name]));
                if (fo.sz) d.push('font-size:' + fo.sz + 'pt');
                if (fo.b) d.push('font-weight:bold');
                if (fo.i) d.push('font-style:italic');
                const deco = [];
                if (fo.u) deco.push('underline');
                if (fo.strike) deco.push('line-through');
                if (deco.length) d.push('text-decoration:' + deco.join(' ') + (fo.u === 'double' ? ';text-decoration-style:double' : ''));
                if (fo.color) d.push('color:' + fo.color);
              }
              if (x && x.fill) d.push('background-color:' + x.fill);
              if (d.length) this.rules.push('.' + this.id + ' .x' + s + '{' + d.join(';') + '}');
            }
            return 'x' + s;
          }
          _cell(r, c) {
            const row = this.sh.rows.get(r);
            return row ? row.cells.get(c) : undefined;
          }
          _xfIndex(r, c) {
            const cell = this._cell(r, c);
            if (cell) return cell.s;
            const row = this.sh.rows.get(r);
            if (row && row.s !== null && row.s !== undefined) return row.s;
            const ci = this.colInfo.get(c);
            return ci && ci.s ? ci.s : 0;
          }
          _xf(r, c) {
            return this.wb.xfs[this._xfIndex(r, c)] || this.wb.xfs[0];
          }
          _empty(r, c) {
            const cell = this._cell(r, c);
            return !cell || cell.v === null || cell.v === '';
          }
          _row(r) {
            const tr = h('tr');
            const rh = this.rowPx(r);
            tr.style.height = rh + 'px';
            const th = h('th', 'ocs-rh', String(r));
            if (r <= this.frozenR) { th.classList.add('ocs-fz'); th.style.top = this.fzTop.get(r) + 'px'; }
            tr.appendChild(th);
            const K = this.K;
            const sh = this.sh;
            for (const c of this.vc) {
              const key = K(r, c);
              if (this.covered.has(key)) continue;
              const merge = this.mergeAt.get(key);
              const cell = merge ? this._cell(merge.m.r1, merge.m.c1) : this._cell(r, c);
              const s = merge ? this._xfIndex(merge.m.r1, merge.m.c1) : this._xfIndex(r, c);
              const xf = this.wb.xfs[s] || this.wb.xfs[0];
              const td = h('td', this._cls(s));
              let hPx = rh, wPx = this.colPx(c);
              let rightC = c, bottomR = r;
              if (merge) {
                if (merge.rs > 1) td.rowSpan = merge.rs;
                if (merge.cs > 1) td.colSpan = merge.cs;
                hPx = this.rowTop[merge.rl] + this.rowPx(merge.rl) - this.rowTop[merge.r0];
                wPx = this.colLeft[merge.cl] + this.colPx(merge.cl) - this.colLeft[merge.c0];
                rightC = merge.cl;
                bottomR = merge.rl;
              }
              // 罫線 (右と下。左端の列・先頭の行だけは左と上も)
              const b = xf.border;
              const nc = this.nextCol.get(rightC), nr = this.nextRow.get(bottomR);
              const rEdge = (merge ? this._xf(merge.r0, rightC).border : b);
              const re = (rEdge && rEdge.r) || (nc ? (this._xf(r, nc).border || {}).l : null);
              const bEdge = (merge ? this._xf(bottomR, merge.c0).border : b);
              const be = (bEdge && bEdge.b) || (nr ? (this._xf(nr, c).border || {}).t : null);
              if (re) td.style.borderRight = borderCss(re);
              else {
                const fc = xf.fill || (nc ? this._xf(r, nc).fill : null);
                if (fc) td.style.borderRightColor = fc;
              }
              if (be) td.style.borderBottom = borderCss(be);
              else {
                const fc = xf.fill || (nr ? this._xf(nr, c).fill : null);
                if (fc) td.style.borderBottomColor = fc;
              }
              if (b && b.l && c === this.vc[0]) td.style.borderLeft = borderCss(b.l);
              if (b && b.t && r === this.vr[0]) td.style.borderTop = borderCss(b.t);
              // 固定
              const fzr = r <= this.frozenR, fzc = c <= this.frozenC;
              if (fzr || fzc) {
                td.classList.add('ocs-fzc');
                if (fzr) td.style.top = this.fzTop.get(r) + 'px';
                if (fzc) td.style.left = this.fzLeft.get(c) + 'px';
                if (fzr && fzc) td.style.zIndex = '3';
              }
              if (cell && cell.v !== null && cell.v !== '') this._content(td, cell, xf, r, c, hPx, wPx, merge, sh);
              tr.appendChild(td);
            }
            return tr;
          }
          _content(td, cell, xf, r, c, hPx, wPx, merge, sh) {
            const al = xf.align || {};
            let txt = '', color = null;
            const fmt = xf.fmt || 'General';
            if (cell.t === 's') {
              txt = String(cell.v);
              if (fmt !== 'General' && fmt !== '@') { const o = safeFormat(txt, fmt); txt = o.text; color = o.color; }
            } else if (cell.t === 'b') txt = cell.v ? 'TRUE' : 'FALSE';
            else if (cell.t === 'e') txt = String(cell.v);
            else if (typeof cell.v === 'number') {
              if (cell.v === 0 && !sh.showZeros) return;
              const o = safeFormat(cell.v, fmt, { date1904: this.wb.date1904, width: Math.floor(wPx / this.mdw) });
              txt = o.text;
              color = o.color;
            } else txt = String(cell.v);
            let ha = al.h || 'general';
            if (ha === 'general') ha = cell.t === 's' ? 'left' : (cell.t === 'b' || cell.t === 'e' ? 'center' : 'right');
            if (ha === 'centerContinuous') ha = 'center';
            if (ha === 'fill') ha = 'left';
            const va = al.v || 'bottom';
            const wrap = !!al.wrap || ha === 'justify' || ha === 'distributed' || va === 'justify' || va === 'distributed';
            const div = h('div', 'cv');
            div.style.height = Math.max(0, hPx - 1) + 'px';
            div.style.alignItems = va === 'top' ? 'flex-start' : (va === 'center' ? 'center' : (va === 'bottom' ? 'flex-end' : 'stretch'));
            div.style.justifyContent = ha === 'center' ? 'center' : (ha === 'right' ? 'flex-end' : 'flex-start');
            const span = h('span', wrap ? 'w' : null);
            const link = sh.links.get(r + ',' + c);
            const holder = link ? (() => { const a = h('a'); a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; span.appendChild(a); return a; })() : span;
            if (cell.rich && cell.t === 's' && txt === String(cell.v)) {
              for (const run of cell.rich) {
                const rs = h('span', null, run.text);
                const fo = run.font;
                if (fo) {
                  if (fo.name) rs.style.fontFamily = fontStack([fo.name]);
                  if (fo.sz) rs.style.fontSize = fo.sz + 'pt';
                  rs.style.fontWeight = fo.b ? 'bold' : 'normal';
                  rs.style.fontStyle = fo.i ? 'italic' : 'normal';
                  const deco = [];
                  if (fo.u) deco.push('underline');
                  if (fo.strike) deco.push('line-through');
                  rs.style.textDecoration = deco.length ? deco.join(' ') : 'none';
                  if (fo.color) rs.style.color = fo.color;
                  if (fo.va) { rs.style.verticalAlign = fo.va === 'superscript' ? 'super' : 'sub'; rs.style.fontSize = 'smaller'; }
                }
                holder.appendChild(rs);
              }
            } else holder.appendChild(document.createTextNode(txt));
            if (color) span.style.color = color;
            if (wrap) span.style.textAlign = ha === 'justify' || ha === 'distributed' ? 'justify' : ha;
            if (al.indent) {
              const ip = Math.round(al.indent * this.mdw * 1.3);
              if (ha === 'right') span.style.paddingRight = ip + 'px'; else span.style.paddingLeft = ip + 'px';
            }
            // 文字の向き
            const rot = al.rot || 0;
            if (rot === 255) { span.style.writingMode = 'vertical-rl'; span.style.textOrientation = 'upright'; }
            else if (rot > 0 && rot <= 180) {
              const deg = rot <= 90 ? -rot : rot - 90;
              span.style.transform = 'rotate(' + deg + 'deg)';
              span.style.whiteSpace = 'nowrap';
            }
            // 折り返さない文字は、空いている隣のセルへはみ出す (Excel と同じ)
            if (!wrap && !merge && cell.t === 's' && !rot) {
              const avail = (dir) => {
                let w = 0, cc = c;
                for (let k = 0; k < 64; k++) {
                  cc = this.vc[this.vcIdx.get(cc) + dir];
                  if (!cc || !this._empty(r, cc) || this.covered.has(this.K(r, cc)) || this.mergeAt.has(this.K(r, cc))) break;
                  w += this.colPx(cc);
                }
                return w;
              };
              let left = 0, right = 0;
              if (ha === 'left') right = avail(1);
              else if (ha === 'right') left = avail(-1);
              else if (ha === 'center') { const m = Math.min(avail(1), avail(-1)); left = m; right = m; }
              if (left || right) {
                td.classList.add('ov');
                div.style.width = (wPx + left + right) + 'px';
                if (left) div.style.marginLeft = (-left) + 'px';
              }
            }
            div.appendChild(span);
            td.appendChild(div);
          }
          async _placeDrawings() {
            const sh = this.sh;
            if (!sh.drawings.length) return;
            const colX = (c0, off) => {
              const c = c0 + 1;
              const base = c <= this.maxC + 1 ? this.colLeft[c] : this.colLeft[this.maxC + 1] + (c - this.maxC - 1) * 64;
              const w = this.colPx(c);
              return base + Math.min(off / EMU_PER_PX, w || 0);
            };
            const rowY = (r0, off) => {
              const r = r0 + 1;
              const base = r <= this.maxR + 1 ? this.rowTop[r] : this.rowTop[this.maxR + 1] + (r - this.maxR - 1) * 20;
              const hh = this.rowPx(r);
              return base + Math.min(off / EMU_PER_PX, hh || 0);
            };
            const df = this.wb.defaultFont || {};
            for (const d of sh.drawings) {
              if (this.dead) return;
              let box;
              if (d.kind === 'absoluteAnchor' && d.pos && d.ext) {
                box = { x: this.rhW + d.pos.x / EMU_PER_PX, y: this.hdrH + d.pos.y / EMU_PER_PX, w: d.ext.cx / EMU_PER_PX, h: d.ext.cy / EMU_PER_PX };
              } else if (d.from) {
                const x1 = colX(d.from.c, d.from.cOff), y1 = rowY(d.from.r, d.from.rOff);
                if (d.kind === 'twoCellAnchor' && d.to) box = { x: x1, y: y1, w: colX(d.to.c, d.to.cOff) - x1, h: rowY(d.to.r, d.to.rOff) - y1 };
                else if (d.ext) box = { x: x1, y: y1, w: d.ext.cx / EMU_PER_PX, h: d.ext.cy / EMU_PER_PX };
              }
              if (!box || box.w <= 0 || box.h <= 0) continue;
              try {
                const el = await Dml.render(d.node, box, Object.assign({ defaultSz: 11, defaultFont: df.name }, d.ctx));
                if (el && !this.dead) this.draw.appendChild(el);
              } catch (e) { /* 1 つの図が壊れていても他は描く */ }
            }
          }
        }
        // -------------------------------------------------------------------------------------------------
        // Word 文書 (docx / docm / dotx) を読んで描く
        //
        // ページの区切り: Word のような正確な割り付けはしない。次の位置でだけ
        // 用紙を改める。
        //   ・改ページ (w:br type="page")・段落前で改ページ・セクション区切り
        //   ・Word が最後に保存したときの改ページ位置 (w:lastRenderedPageBreak)
        // Word で保存した文書には最後の印が入っているので、だいたい Word と同じ
        // 位置で用紙が分かれる。用紙からあふれる分は、用紙を縦に伸ばして見せる。
        // -------------------------------------------------------------------------------------------------
        const TW = 20;                              // 1pt = 20 twip
        const twPx = (t) => ptToPx(t / TW);
        const HIGHLIGHT = { yellow: '#FFFF00', green: '#00FF00', cyan: '#00FFFF', magenta: '#FF00FF', blue: '#0000FF', red: '#FF0000',
          darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000',
          darkYellow: '#808000', darkGray: '#808080', lightGray: '#C0C0C0', black: '#000000', white: '#FFFFFF' };
        // Symbol / Wingdings の私用領域の文字 → 見た目の近い Unicode
        const SYM_MAP = {
          symbol: { 0xB7: '•', 0xA7: '♣', 0xA8: '♦', 0xA9: '♥', 0xAA: '♠', 0xAE: '→', 0xAC: '←', 0xAD: '↑', 0xAF: '↓', 0xB0: '°', 0xB1: '±',
            0xB4: '×', 0xB8: '÷', 0xD7: '⋅', 0xE0: '◊', 0xA3: '≤', 0xB3: '≥', 0xB9: '≠', 0xBA: '≡', 0xBB: '≈', 0xA5: '∞', 0xD6: '√',
            0xE5: '∑', 0xF2: '∫', 0xB6: '∂', 0xC6: '∅', 0xCE: '∈', 0xDE: '⇒', 0xDB: '⇔', 0xB2: '″', 0xA2: '′', 0x2D: '−', 0x2A: '∗' },
          wingdings: { 0x9F: '•', 0xA7: '▪', 0x6C: '●', 0x6D: '❍', 0x6E: '■', 0x6F: '□', 0x70: '◻', 0x71: '❑', 0x72: '❒', 0x75: '◆', 0x76: '❖',
            0x77: '◆', 0xA1: '○', 0xA4: '◉', 0xA8: '◻', 0xAB: '★', 0xD8: '➢', 0xE0: '➔', 0xE8: '➔', 0xF0: '⇨', 0xFB: '✗', 0xFC: '✓',
            0xFD: '☒', 0xFE: '☑', 0x4A: '☺', 0x4C: '☹', 0x46: '☞', 0x2A: '✉', 0x28: '☎', 0x3F: '✍', 0x41: '✌', 0x43: '👍' }
        };
        const GREEK = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';
        function mapSymbol(font, code) {
          const fn = (font || '').toLowerCase();
          let c = code >= 0xF000 && code <= 0xF0FF ? code - 0xF000 : code;
          if (/wingdings/.test(fn)) return SYM_MAP.wingdings[c] || '•';
          if (/symbol/.test(fn)) {
            if (SYM_MAP.symbol[c]) return SYM_MAP.symbol[c];
            if (c >= 0x41 && c <= 0x5A) return GREEK[c - 0x41];
            if (c >= 0x61 && c <= 0x7A) return GREEK[c - 0x61].toLowerCase();
            return c >= 0x20 && c < 0x7F ? String.fromCharCode(c) : '•';
          }
          return code >= 0xF000 && code <= 0xF0FF ? '•' : String.fromCharCode(code);
        }

        // ---- 番号の書式 ----------------------------------------------------------------------------------
        const AIUEO = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン';
        const AIUEO_H = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝ';
        const IROHA = 'イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス';
        const IROHA_H = 'ｲﾛﾊﾆﾎﾍﾄﾁﾘﾇﾙｦﾜｶﾖﾀﾚｿﾂﾈﾅﾗﾑｳヰﾉｵｸﾔﾏｹﾌｺｴﾃｱｻｷﾕﾒﾐｼヱﾋﾓｾｽ';
        function kanjiNum(n, legal) {
          const D = legal ? ['〇', '壱', '弐', '参', '四', '伍', '六', '七', '八', '九'] : ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
          if (n <= 0) return D[0];
          const units = [[10000, '万'], [1000, '千'], [100, '百'], [10, legal ? '拾' : '十']];
          let s = '';
          for (const [u, ch] of units) {
            const q = Math.floor(n / u);
            if (q) { s += (q === 1 && u !== 10000 ? '' : (u === 10000 ? kanjiNum(q, legal) : D[q])) + ch; n %= u; }
          }
          if (n) s += D[n];
          return s;
        }
        function roman(n) {
          if (n <= 0 || n >= 4000) return String(n);
          const t = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
          let s = '';
          for (const [v, c] of t) while (n >= v) { s += c; n -= v; }
          return s;
        }
        function letters(n) {
          if (n <= 0) return '';
          n = Math.min(n, 780);   // 【修正 0.185】Word と同じく ZZ…(30 文字) まで。大きな開始番号で巨大な文字列を作っていた
          const ch = String.fromCharCode(65 + (n - 1) % 26);
          return ch.repeat(Math.floor((n - 1) / 26) + 1);
        }
        function fmtListNum(n, fmt) {
          switch (fmt) {
            case 'decimalZero': return n < 10 ? '0' + n : String(n);
            case 'upperRoman': return roman(n);
            case 'lowerRoman': return roman(n).toLowerCase();
            case 'upperLetter': return letters(n);
            case 'lowerLetter': return letters(n).toLowerCase();
            case 'ordinal': return n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
            case 'decimalFullWidth': case 'decimalFullWidth2': return String(n).replace(/\d/g, d => String.fromCharCode(0xFF10 + Number(d)));
            case 'decimalEnclosedCircle': case 'decimalEnclosedCircleChinese':
              if (n >= 1 && n <= 20) return String.fromCharCode(0x2460 + n - 1);
              if (n >= 21 && n <= 35) return String.fromCharCode(0x3251 + n - 21);
              if (n >= 36 && n <= 50) return String.fromCharCode(0x32B1 + n - 36);
              return String(n);
            case 'decimalEnclosedFullstop': return n >= 1 && n <= 20 ? String.fromCharCode(0x2488 + n - 1) : n + '.';
            case 'decimalEnclosedParen': return n >= 1 && n <= 20 ? String.fromCharCode(0x2474 + n - 1) : '(' + n + ')';
            case 'aiueo': return AIUEO_H[(n - 1) % 46] || '';
            case 'aiueoFullWidth': return AIUEO[(n - 1) % 46] || '';
            case 'iroha': return IROHA_H[(n - 1) % 47] || '';
            case 'irohaFullWidth': return IROHA[(n - 1) % 47] || '';
            case 'ideographTraditional': return '甲乙丙丁戊己庚辛壬癸'[(n - 1) % 10] || '';
            case 'ideographZodiac': case 'ideographZodiacTraditional': return '子丑寅卯辰巳午未申酉戌亥'[(n - 1) % 12] || '';
            case 'japaneseCounting': case 'chineseCounting': case 'chineseCountingThousand': case 'taiwaneseCounting':
            case 'taiwaneseCountingThousand': case 'ideographEnclosedCircle': case 'japaneseDigitalTenThousand': return kanjiNum(n, false);
            case 'japaneseLegal': case 'chineseLegalSimplified': return kanjiNum(n, true);
            case 'ideographDigital': case 'taiwaneseDigital': return String(n).replace(/\d/g, d => '〇一二三四五六七八九'[Number(d)]);
            case 'none': return '';
            default: return String(n);
          }
        }

        // ---- 書式の読み取り ------------------------------------------------------------------------------
        function readPPr(el, P0) {
          if (!el) return P0;
          const P = Object.assign({}, P0);
          for (const c of kids(el)) {
            switch (c.localName) {
              case 'jc': P.jc = at(c, 'val'); break;
              case 'ind': {
                const l = at(c, 'left') ?? at(c, 'start'); if (l !== null) P.indL = num(l, 0);
                const r = at(c, 'right') ?? at(c, 'end'); if (r !== null) P.indR = num(r, 0);
                const hg = at(c, 'hanging'), fl = at(c, 'firstLine');
                if (hg !== null) P.indF = -num(hg, 0); else if (fl !== null) P.indF = num(fl, 0);
                const lc = at(c, 'leftChars') ?? at(c, 'startChars'); if (lc !== null) P.indLC = num(lc, 0);
                const hc = at(c, 'hangingChars'), fc = at(c, 'firstLineChars');
                if (hc !== null) P.indFC = -num(hc, 0); else if (fc !== null) P.indFC = num(fc, 0);
                const rc = at(c, 'rightChars') ?? at(c, 'endChars'); if (rc !== null) P.indRC = num(rc, 0);
                break;
              }
              case 'spacing': {
                const g = (n) => at(c, n);
                if (g('before') !== null) P.spB = num(g('before'), 0);
                if (g('after') !== null) P.spA = num(g('after'), 0);
                if (g('beforeLines') !== null) P.spBL = num(g('beforeLines'), 0);
                if (g('afterLines') !== null) P.spAL = num(g('afterLines'), 0);
                if (g('line') !== null) { P.line = num(g('line'), 240); P.lineRule = g('lineRule') || 'auto'; }
                if (g('beforeAutospacing') !== null) P.autoB = g('beforeAutospacing') === '1' || g('beforeAutospacing') === 'true';
                if (g('afterAutospacing') !== null) P.autoA = g('afterAutospacing') === '1' || g('afterAutospacing') === 'true';
                break;
              }
              case 'numPr': {
                const il = kid(c, 'ilvl'), ni = kid(c, 'numId');
                if (ni) P.numId = at(ni, 'val');
                if (il) P.ilvl = num(at(il, 'val'), 0);
                break;
              }
              case 'pageBreakBefore': P.pbb = onOff(c); break;
              case 'contextualSpacing': P.ctxSp = onOff(c); break;
              case 'snapToGrid': P.snap = onOff(c); break;
              case 'shd': { const fl = at(c, 'fill'); P.shd = fl && fl !== 'auto' ? hex6(fl) : null; break; }
              case 'pBdr': {
                const b = Object.assign({}, P.bdr || {});
                for (const k of kids(c)) b[k.localName] = readBorder(k);
                P.bdr = b;
                break;
              }
              case 'tabs': {
                const t = new Map(P.tabs || []);
                for (const tb of kids(c, 'tab')) {
                  const pos = num(at(tb, 'pos'), 0), v = at(tb, 'val');
                  if (v === 'clear') t.delete(pos); else t.set(pos, { pos, val: v, leader: at(tb, 'leader') });
                }
                P.tabs = t;
                break;
              }
              case 'outlineLvl': P.outline = num(at(c, 'val'), null); break;
              case 'textDirection': P.textDir = at(c, 'val'); break;
            }
          }
          return P;
        }
        function readBorder(el) {
          if (!el) return null;
          const v = at(el, 'val');
          if (!v || v === 'nil' || v === 'none') return { none: true };
          return { val: v, sz: num(at(el, 'sz'), 4), color: hex6(at(el, 'color')) || '#000000', space: num(at(el, 'space'), 0) };
        }
        function wBorderCss(b) {
          if (!b || b.none) return 'none';
          let w = Math.max(0.5, b.sz / 8);
          let style = 'solid';
          if (/double|triple|thinThick|thickThin/.test(b.val)) { style = 'double'; w = Math.max(w, 2.25); }
          else if (/dotted/.test(b.val) && !/Dash/.test(b.val)) style = 'dotted';
          else if (/dash|Dash/.test(b.val)) style = 'dashed';
          else if (b.val === 'thick') w = Math.max(w, 1.5);
          return w + 'pt ' + style + ' ' + (b.color || '#000000');
        }
        function readRPr(el, R0) {
          if (!el) return R0;
          const R = Object.assign({}, R0);
          for (const c of kids(el)) {
            switch (c.localName) {
              case 'rFonts': {
                const g = (n) => at(c, n);
                if (g('ascii')) { R.fA = g('ascii'); R.fAT = null; }
                if (g('hAnsi')) { R.fH = g('hAnsi'); R.fHT = null; }
                if (g('eastAsia')) { R.fE = g('eastAsia'); R.fET = null; }
                if (g('asciiTheme')) R.fAT = g('asciiTheme');
                if (g('hAnsiTheme')) R.fHT = g('hAnsiTheme');
                if (g('eastAsiaTheme')) R.fET = g('eastAsiaTheme');
                break;
              }
              case 'b': R.b = onOff(c); break;
              case 'i': R.i = onOff(c); break;
              case 'caps': R.caps = onOff(c); break;
              case 'smallCaps': R.smallCaps = onOff(c); break;
              case 'strike': R.strike = onOff(c); break;
              case 'dstrike': R.dstrike = onOff(c); break;
              case 'vanish': R.vanish = onOff(c); break;
              case 'color': { const v = at(c, 'val'); R.color = v && v !== 'auto' ? hex6(v) : null; break; }
              case 'sz': R.sz = num(at(c, 'val'), R.sz); break;
              case 'highlight': R.hl = HIGHLIGHT[at(c, 'val')] || null; break;
              case 'u': { const v = at(c, 'val'); R.u = v && v !== 'none' ? v : null; R.uColor = hex6(at(c, 'color')); break; }
              case 'shd': { const fl = at(c, 'fill'); R.shd = fl && fl !== 'auto' ? hex6(fl) : null; break; }
              case 'vertAlign': { const v = at(c, 'val'); R.va = v === 'superscript' || v === 'subscript' ? v : null; break; }
              case 'em': { const v = at(c, 'val'); R.em = v && v !== 'none' ? v : null; break; }
              case 'spacing': R.spacing = num(at(c, 'val'), 0); break;
              case 'position': R.pos = num(at(c, 'val'), 0); break;
              case 'bdr': R.bdr = readBorder(c); break;
              case 'w': R.w = num(at(c, 'val'), 100); break;
            }
          }
          return R;
        }

        class DocxDoc {
          constructor(z, info) {
            this.z = z;
            this.info = info;
            this.urls = info.urls;
            this.partCache = new Map();
          }
          async load() {
            const z = this.z;
            const rootRels = await readRels(z, '');
            const off = relOfType(rootRels, 'officeDocument');
            this.part = off ? off.target : 'word/document.xml';
            const doc = await z.xml(this.part);
            if (!doc) throw new OfficeError('文書の本体 (document.xml) が見つかりませんでした。');
            this.doc = doc;
            this.rels = await readRels(z, this.part);
            const rel = (t) => relOfType(this.rels, t);
            const thr = rel('theme');
            this.theme = parseTheme(thr ? await z.xml(thr.target) : null);
            const st = rel('styles');
            this.parseStyles(st ? await z.xml(st.target) : null);
            const nu = rel('numbering');
            this.parseNumbering(nu ? await z.xml(nu.target) : null);
            const se = rel('settings');
            const sd = se ? await z.xml(se.target) : null;
            this.defTab = 720;
            this.evenOdd = false;
            if (sd) {
              const dt = all(sd, 'defaultTabStop')[0];
              if (dt) this.defTab = num(at(dt, 'val'), 720) || 720;
              this.evenOdd = !!onOff(all(sd, 'evenAndOddHeaders')[0]);
            }
            this.notes = { fn: new Map(), en: new Map(), fnRels: null, enRels: null };
            for (const [k, type] of [['fn', 'footnotes'], ['en', 'endnotes']]) {
              const r = rel(type);
              if (!r) continue;
              const nd = await z.xml(r.target);
              if (!nd) continue;
              for (const n of kids(nd.documentElement)) this.notes[k].set(at(n, 'id'), n);
              this.notes[k + 'Rels'] = await readRels(z, r.target);
            }
            this.media = makeMedia(z, this.urls);
          }

          // ---- スタイル --------------------------------------------------------------------------------
          parseStyles(doc) {
            this.defP = {};
            this.defR = { sz: 21 };
            this.styles = new Map();
            this.defParaStyle = null;
            this.defTableStyle = null;
            this.cacheP = new Map();
            this.cacheR = new Map();
            this.cacheT = new Map();
            if (!doc) return;
            const dd = all(doc, 'docDefaults')[0];
            if (dd) {
              this.defR = readRPr(path(dd, 'rPrDefault', 'rPr'), { sz: 20 });
              this.defP = readPPr(path(dd, 'pPrDefault', 'pPr'), {});
            } else this.defR = { sz: 20 };
            for (const s of kids(doc.documentElement, 'style')) {
              const id = at(s, 'styleId');
              const type = at(s, 'type');
              const cond = new Map();
              for (const c of kids(s, 'tblStylePr')) cond.set(at(c, 'type'), { pPr: kid(c, 'pPr'), rPr: kid(c, 'rPr'), tblPr: kid(c, 'tblPr'), tcPr: kid(c, 'tcPr'), trPr: kid(c, 'trPr') });
              this.styles.set(id, { type, basedOn: at(kid(s, 'basedOn'), 'val'), pPr: kid(s, 'pPr'), rPr: kid(s, 'rPr'), tblPr: kid(s, 'tblPr'), tcPr: kid(s, 'tcPr'), cond,
                name: at(kid(s, 'name'), 'val') || '' });
              const isDef = at(s, 'default') === '1' || at(s, 'default') === 'true';
              if (isDef && type === 'paragraph') this.defParaStyle = id;
              if (isDef && type === 'table') this.defTableStyle = id;
            }
          }
          chain(id) {
            const out = [];
            const seen = new Set();
            while (id && this.styles.has(id) && !seen.has(id) && out.length < 32) {
              seen.add(id);
              const s = this.styles.get(id);
              out.unshift(s);
              id = s.basedOn;
            }
            return out;
          }
          styleP(id) {
            if (!id) return {};
            let P = this.cacheP.get(id);
            if (!P) {
              P = {};
              for (const s of this.chain(id)) P = readPPr(s.pPr, P);
              this.cacheP.set(id, P);
            }
            return P;
          }
          styleR(id) {
            if (!id) return {};
            let R = this.cacheR.get(id);
            if (!R) {
              R = {};
              for (const s of this.chain(id)) R = readRPr(s.rPr, R);
              this.cacheR.set(id, R);
            }
            return R;
          }
          // 表のスタイル: 表全体の設定と、条件付きの書式 (見出し行・縞模様など)
          styleT(id) {
            if (!id) return null;
            let T = this.cacheT.get(id);
            if (T) return T;
            T = { tblPr: [], tcPr: [], pPr: {}, rPr: {}, cond: new Map() };
            for (const s of this.chain(id)) {
              if (s.tblPr) T.tblPr.push(s.tblPr);
              if (s.tcPr) T.tcPr.push(s.tcPr);
              T.pPr = readPPr(s.pPr, T.pPr);
              T.rPr = readRPr(s.rPr, T.rPr);
              for (const [k, v] of s.cond) {
                const cur = T.cond.get(k) || { pPr: {}, rPr: {}, tblPr: [], tcPr: [] };
                cur.pPr = readPPr(v.pPr, cur.pPr);
                cur.rPr = readRPr(v.rPr, cur.rPr);
                if (v.tblPr) cur.tblPr.push(v.tblPr);
                if (v.tcPr) cur.tcPr.push(v.tcPr);
                T.cond.set(k, cur);
              }
            }
            this.cacheT.set(id, T);
            return T;
          }

          // ---- 箇条書きの番号 -------------------------------------------------------------------------
          parseNumbering(doc) {
            this.abs = new Map();
            this.nums = new Map();
            this.counters = new Map();
            this.numStarted = new Set();
            if (!doc) return;
            const readLvl = (l) => ({
              start: num(at(kid(l, 'start'), 'val'), 1),
              fmt: at(kid(l, 'numFmt'), 'val') || 'decimal',
              text: kid(l, 'lvlText') ? (at(kid(l, 'lvlText'), 'val') || '') : '',
              suff: at(kid(l, 'suff'), 'val') || 'tab',
              restart: kid(l, 'lvlRestart') ? num(at(kid(l, 'lvlRestart'), 'val'), null) : null,
              isLgl: !!onOff(kid(l, 'isLgl')),
              jc: at(kid(l, 'lvlJc'), 'val'),
              pPr: kid(l, 'pPr'),
              rPr: kid(l, 'rPr')
            });
            for (const a of kids(doc.documentElement, 'abstractNum')) {
              const lv = new Map();
              for (const l of kids(a, 'lvl')) lv.set(num(at(l, 'ilvl'), 0), readLvl(l));
              this.abs.set(at(a, 'abstractNumId'), { lvls: lv, link: at(kid(a, 'numStyleLink'), 'val') });
            }
            for (const n of kids(doc.documentElement, 'num')) {
              const ov = new Map();
              for (const o of kids(n, 'lvlOverride')) {
                const so = kid(o, 'startOverride'), l = kid(o, 'lvl');
                ov.set(num(at(o, 'ilvl'), 0), { start: so ? num(at(so, 'val'), null) : null, lvl: l ? readLvl(l) : null });
              }
              this.nums.set(at(n, 'numId'), { abs: at(kid(n, 'abstractNumId'), 'val'), ov });
            }
          }
          lvlOf(numId, ilvl) {
            const n = this.nums.get(numId);
            if (!n) return null;
            let absId = n.abs;
            let a = this.abs.get(absId);
            // numStyleLink: スタイル側の番号定義を使う
            for (let g = 0; a && a.link && g < 4; g++) {
              const P = this.styleP(a.link);
              const n2 = P.numId ? this.nums.get(P.numId) : null;
              if (!n2) break;
              absId = n2.abs;
              a = this.abs.get(absId);
            }
            if (!a) return null;
            const o = n.ov.get(ilvl);
            const lvl = (o && o.lvl) || a.lvls.get(ilvl);
            return lvl ? { lvl, absId, a, ov: o, n } : null;
          }
          // 番号を 1 つ進めて文字を返す
          nextNumber(numId, ilvl) {
            const L = this.lvlOf(numId, ilvl);
            if (!L) return null;
            const { lvl, absId, a } = L;
            let cs = this.counters.get(absId);
            if (!cs) { cs = new Array(9).fill(null); this.counters.set(absId, cs); }
            const key = numId + ':' + ilvl;
            if (L.ov && L.ov.start !== null && !this.numStarted.has(key)) { cs[ilvl] = null; this.numStarted.add(key); }
            const startOf = (k) => {
              const o = L.n.ov.get(k);
              if (o && o.start !== null) return o.start;
              const l = (o && o.lvl) || a.lvls.get(k);
              return l ? l.start : 1;
            };
            cs[ilvl] = cs[ilvl] === null ? startOf(ilvl) : cs[ilvl] + 1;
            for (let k = ilvl + 1; k < 9; k++) {
              const l = a.lvls.get(k);
              if (!l || l.restart === null || l.restart === undefined || l.restart > ilvl) cs[k] = null;
            }
            let text = lvl.text;
            if (lvl.fmt === 'bullet') {
              const R = readRPr(lvl.rPr, {});
              const font = R.fA || R.fH || '';
              text = Array.from(text).map(ch => /symbol|wingdings/i.test(font) || ch.charCodeAt(0) >= 0xF000 ? mapSymbol(font, ch.charCodeAt(0)) : ch).join('');
            } else {
              text = text.replace(/%([1-9])/g, (m, d) => {
                const k = Number(d) - 1;
                const v = cs[k] === null ? startOf(k) : cs[k];
                const l = (L.n.ov.get(k) && L.n.ov.get(k).lvl) || a.lvls.get(k) || lvl;
                return fmtListNum(v, lvl.isLgl && k < ilvl ? 'decimal' : l.fmt);
              });
            }
            return { text, lvl };
          }

          // ---- 書体・文字の大きさ ----------------------------------------------------------------------
          themeFont(t) {
            if (!t) return null;
            const f = this.theme.fonts;
            if (/^major/.test(t)) return /EastAsia/.test(t) ? f.majorEa : f.majorLatin;
            return /EastAsia/.test(t) ? f.minorEa : f.minorLatin;
          }
          fontsOf(R) {
            const a = (R.fAT ? this.themeFont(R.fAT) : null) || R.fA || R.fH || (R.fHT ? this.themeFont(R.fHT) : null);
            const e = (R.fET ? this.themeFont(R.fET) : null) || R.fE;
            return [a, e];
          }
          szOf(R) { return (R.sz || 20) / 2; }
          // 行の高さ (pt)。文書グリッド (行数の指定) があれば、その行送りに合わせる。
          lineHeight(szPt, P, sect, fonts) {
            const rule = P.lineRule || 'auto';
            const line = P.line;
            const nat = szPt * (/游|Yu /.test(fonts.join(' ')) ? 1.73 : (/メイリオ|Meiryo/.test(fonts.join(' ')) ? 1.55 : 1.3));
            if (line && rule === 'exact') return Math.abs(line) / TW;
            if (line && rule === 'atLeast') return Math.max(line / TW, gridLh(1));
            const m = (line || 240) / 240;
            return gridLh(m);
            function gridLh(mult) {
              const g = sect && sect.grid;
              if (g && g.pitch && P.snap !== false && (g.type === 'lines' || g.type === 'linesAndChars' || g.type === 'snapToChars')) {
                const need = Math.max(1, Math.ceil(szPt * 1.25 / g.pitch - 0.01));
                return g.pitch * need * mult;
              }
              return nat * mult;
            }
          }
          // 文字の CSS
          runCss(R, P, ctx) {
            const d = [];
            const fonts = this.fontsOf(R);
            const sz = this.szOf(R);
            const serif = !fonts[1] || /明朝|Mincho/.test(fonts[1] || '');
            d.push('font-family:' + fontStack([fonts[0], fonts[1]], serif && !fonts[0]));
            let fs = sz;
            if (R.va) fs = sz * 0.65;
            d.push('font-size:' + fs + 'pt');
            if (R.b) d.push('font-weight:bold');
            if (R.i) d.push('font-style:italic');
            const deco = [];
            if (R.u) deco.push('underline');
            if (R.strike || R.dstrike) deco.push('line-through');
            if (deco.length) {
              d.push('text-decoration-line:' + deco.join(' '));
              if (R.u === 'double' || R.dstrike) d.push('text-decoration-style:double');
              else if (R.u && /dot/i.test(R.u)) d.push('text-decoration-style:dotted');
              else if (R.u && /dash/i.test(R.u)) d.push('text-decoration-style:dashed');
              else if (R.u && /wav/i.test(R.u)) d.push('text-decoration-style:wavy');
              if (R.u && /thick|heavy/i.test(R.u)) d.push('text-decoration-thickness:2px');
              if (R.uColor) d.push('text-decoration-color:' + R.uColor);
            }
            d.push('color:' + (R.color || 'inherit'));
            if (R.hl) d.push('background-color:' + R.hl);
            else if (R.shd) d.push('background-color:' + R.shd);
            if (R.va) d.push('vertical-align:' + (R.va === 'superscript' ? 'super' : 'sub'));
            else if (R.pos) d.push('vertical-align:' + (R.pos / 2) + 'pt');
            if (R.caps) d.push('text-transform:uppercase');
            if (R.smallCaps) d.push('font-variant:small-caps');
            if (R.spacing) d.push('letter-spacing:' + (R.spacing / TW) + 'pt');
            if (R.em) d.push('text-emphasis:' + (R.em === 'comma' ? 'filled sesame' : (R.em === 'circle' ? 'open circle' : 'filled dot')) +
              ';text-emphasis-position:' + (R.em === 'underDot' ? 'under right' : 'over right'));
            if (R.bdr && !R.bdr.none) d.push('border:' + wBorderCss(R.bdr));
            if (P) d.push('line-height:' + this.lineHeight(sz, P, ctx.sect, fonts).toFixed(2) + 'pt');
            return d.join(';');
          }
        }
        // ---- Word 文書の描画 ------------------------------------------------------------------------------
        function fieldKind(instr) {
          const m = /^\s*([A-Za-z]+)/.exec(instr || '');
          return m ? m[1].toUpperCase() : '';
        }
        function vmlLen(v) {
          const m = /^\s*(-?[\d.]+)\s*(pt|in|cm|mm|px|em|pc)?/i.exec(v || '');
          if (!m) return null;
          const n = Number(m[1]);
          switch ((m[2] || 'px').toLowerCase()) {
            case 'pt': return ptToPx(n);
            case 'in': return n * 96;
            case 'cm': return n * 96 / 2.54;
            case 'mm': return n * 96 / 25.4;
            case 'pc': return ptToPx(n * 12);
            case 'em': return n * 16;
          }
          return n;
        }
        function vmlStyle(s) {
          const o = {};
          for (const part of String(s || '').split(';')) {
            const i = part.indexOf(':');
            if (i > 0) o[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
          }
          return o;
        }
        const VML_COLORS = { black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00',
          gray: '#808080', silver: '#C0C0C0', navy: '#000080', maroon: '#800000', lime: '#00FF00', aqua: '#00FFFF', teal: '#008080',
          fuchsia: '#FF00FF', purple: '#800080', olive: '#808000', window: '#FFFFFF', windowText: '#000000' };
        function vmlColor(v) {
          if (!v) return null;
          const s = String(v).split(/[\s\[]/)[0].trim();
          if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
          if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
          return VML_COLORS[s] || VML_COLORS[s.toLowerCase()] || null;
        }
        function simpleFlow(host) {
          return { cur: null, append(el) { host.appendChild(el); }, breakPage() {} };
        }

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
        // -------------------------------------------------------------------------------------------------
        // 入口: ファイルの中身 (拡張子ではなく先頭のバイト) で形式を見分けて開く
        // -------------------------------------------------------------------------------------------------
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.247】一太郎文書 (.jtd / .jtt) の本文
        //
        // 一太郎 8 以降の文書は Word 97-2003 と同じ OLE 複合文書で、本文は DocumentText という流れに
        // UTF-16 (ビッグエンディアン) で入っている。文字の間に制御コード (0x1C〜0x1F のレコード・
        // インライン区間、0x0C の改ページなど) が挟まる。読み方は一太郎文書ファイル解析フォルダの
        // jtd.js (OpenJTD/rjtd・Tika JTD+ の観察を移した試験的な抽出器。実文書 31 件で本文を確かめた) を
        // そのまま移した。書式・表・図の構造は公開資料でも解明されていないので、本文の文字・ルビ・改ページ
        // だけを A4 縦の用紙に仮に組む。原本の行送り・ページ割りとは一致しない。
        // 移植元の資料: OpenJTD rjtd・形式資料 (https://github.com/OpenJTD/rjtd、Apache-2.0)、tika-jtd
        // (https://github.com/KHiyowa/tika-jtd)。フッターの Attribution にも載せた (0.251、コードレビュー_0250 の R4)。
        // 【変更 0.249】jtd.js の更新に合わせ、表のセルの区切り (セルの印と 0x0E の行区切り) を表として組み、
        // 枠 (LayoutBoxText) の中の文字を本文の後ろにまとめて出す。
        // -------------------------------------------------------------------------------------------------
        const Jtd = (() => {
          const MAGIC = 'SsmgV.01', SEGMENT = 'TextV.01';
          const match = (b, p, s) => p >= 0 && p + s.length <= b.length && [...s].every((c, i) => b[p + i] === c.charCodeAt(0));
          const control = c => (c < 32 && ![9, 10, 13].includes(c)) || (c >= 127 && c <= 159);
          const invalid = c => (c >= 0xd800 && c <= 0xdfff) || c === 0xffff;
          const rule = c => c >= 0xfe00 && c <= 0xfe0f;
          const visible = c => ((c >= 0x3000 && c <= 0x9fff) || (c >= 0xff01 && c <= 0xff5e) || (c >= 32 && c <= 126)) && !rule(c);
          const equal = (u, i, a) => i >= 0 && a.every((v, k) => u[i + k] === v);
          const CELL_CLASS = 0x0030;   // 【追加 0.249】表のセル区切りのレコード。行の区切りは制御コード 0x000E
          const space = c => (c >= 9 && c <= 13) || (c >= 0x1c && c <= 0x20) || c === 0x1680 || (c >= 0x2000 && c <= 0x2006) ||
            (c >= 0x2008 && c <= 0x200a) || [0x2028, 0x2029, 0x205f, 0x3000].includes(c);
          const blank = s => [...s].every(ch => space(ch.codePointAt(0)));
          function charAt(u, i) {
            const c = u[i], n = u[i + 1];
            if (c >= 0xd800 && c <= 0xdbff && n >= 0xdc00 && n <= 0xdfff) return [String.fromCharCode(c, n), 2];
            return [invalid(c) ? '�' : String.fromCharCode(c), 1];
          }
          const circled = n => n >= 1 && n <= 20 ? String.fromCharCode(0x245f + n) : '(' + n + ')';
          // 段落の頭のレコードから、章番号・箇条の番号を補う (一太郎の自動番号の一部)
          function paragraphPrefix(u, i, st) {
            if (i < 3 || u[i - 2] !== 0 || u[i - 1] !== 16) return '';
            const total = u[i - 3], start = i + 1 - total;
            if (total < 4 || start < 0 || !equal(u, start, [28, 16, total])) return '';
            const hd = u.slice(start, i + 1);
            let style = null, level = null;
            for (let w = 0; w < hd.length - 2; w++) {
              if (style === null && hd[w] === 0xa3 && hd[w + 1] === 2) style = hd[w + 2];
              if (level === null && hd[w] === 0x50 && hd[w + 1] === 2) level = hd[w + 2];
            }
            if (style === null) { st.listStyle = null; st.listCounter = 0; return ''; }
            if (style === 1 && level !== null) {
              st.listStyle = null; st.listCounter = 0;
              if (level === 1) { st.chapter++; st.section = st.subsection = 0; return '第' + st.chapter + '章 '; }
              if (level === 2) { st.section++; st.subsection = 0; return st.chapter + '.' + st.section + ' '; }
              if (level === 3) { st.subsection++; return st.chapter + '.' + st.section + '.' + st.subsection + ' '; }
            }
            if (style === 8) {
              if ((level || 1) === 1) { st.c1++; st.c2 = 0; return circled(st.c1) + ' '; }
              return circled(st.c1) + '-' + (++st.c2) + ' ';
            }
            if ([2, 3, 4].includes(style)) {
              const restart = hd.some((_, w) => equal(hd, w, [0xa3, 2, style, 0x7fff]));
              st.listCounter = st.listStyle !== style || restart ? 1 : st.listCounter + 1;
              st.listStyle = style;
              const n = st.listCounter;
              return style === 2 ? '(' + n + ') ' : style === 3 ? '(' + (n <= 26 ? String.fromCharCode(96 + n) : n) + ') ' : n + '. ';
            }
            return '';
          }
          function footer(u, i) {
            if (i < 4 || u[i - 2] !== 0 || ![0, 16, 32, 48].includes(u[i - 1])) return false;
            const n = u[i - 3];
            return n >= 4 && n <= i + 1 && equal(u, i + 1 - n, [28, u[i - 1], n]);
          }
          function runStart(u, i, has) {
            return !has || footer(u, i) || [29, 30].includes(u[i - 1]) || u[i - 4] === 30 ||
              u.slice(Math.max(0, i - 12), i).includes(28) || (i <= 16 && !u.slice(0, i).some(c => c === 28 || c === 31));
          }
          function readInline(u, i) {
            const out = [];
            let j = i + 1;
            while (j < u.length) {
              if (u[j] === 30) return [out.join(''), j + 1, true];
              if (!control(u[j])) { const [s, n] = charAt(u, j); out.push(s); j += n; } else j++;
            }
            return [out.join(''), j, false];
          }
          // 本文の流れ (または本文の断片) を、文字・インライン区間・制御コードの並び (tokens) にする
          function parse(data) {
            const units = new Uint16Array(Math.floor(data.length / 2));
            for (let i = 0; i < units.length; i++) units[i] = data[i * 2] * 256 + data[i * 2 + 1];
            const header = data.length >= 32 && match(data, 0, MAGIC) && match(data, 20, SEGMENT);
            const length = header ? new DataView(data.buffer, data.byteOffset, data.length).getUint32(28, false) : units.length;
            const u = units.subarray(0, header ? Math.min(16 + length, units.length) : units.length);
            const markerless = header && !u.subarray(16).some(c => [28, 29, 31].includes(c));
            const tokens = [], run = [];
            let reading = header, has = false;
            let ruleMiss = 0;   // 【追加 0.251】ここより前には「見える文字が 2 つ続く所」が無いと分かっている (R6)
            const num = { chapter: 0, section: 0, subsection: 0, listStyle: null, listCounter: 0, c1: 0, c2: 0 };
            const flush = () => { if (run.length) { tokens.push({ kind: 'text', text: run.join('') }); run.length = 0; } };
            for (let i = header ? 16 : 0; i < u.length;) {
              const c = u[i];
              // 【追加 0.254】画像の参照 (Codex の観察。クラス 0x0507/0x0012 のレコードと、0x0002 のインラインの置き場所)。
              // 並びがそろっているときだけ印を置き、そのあとは今までどおり読む (本文の文字は変わらない)。frameRef は /Frame の番号
              if (c === 28 && equal(u, i, [28, 0, 14, 0, 48, 65535, 0x507, 0x12]) &&
                equal(u, i + 9, [0, 14, 0, 0, 31, 28, 1, 7, 0, 0, 1, 29, 2, 30, 5, 0, 1, 31])) {
                flush();
                tokens.push({ kind: 'imageAnchor', frameRef: u[i + 8], byteStart: i * 2 });
              }
              if (c === 31) {
                if (runStart(u, i, has)) {
                  flush();
                  // 【追加 0.249】表のセル区切り (クラス 0x0030 のレコード)。手前の本文の末尾の改行を 1 つ外して印を置く
                  if (footer(u, i) && u[i - 1] === CELL_CLASS) {
                    let j = tokens.length - 1;
                    while (j >= 0 && tokens[j].kind === 'ctrl' && tokens[j].code === 28) j--;
                    if (j >= 0 && tokens[j].kind === 'text' && tokens[j].text.endsWith('\n')) tokens[j] = { kind: 'text', text: tokens[j].text.slice(0, -1) };
                    tokens.push({ kind: 'cell' });
                  }
                  const p = paragraphPrefix(u, i, num);
                  if (p) run.push(p);
                  reading = has = true;
                }
                i++;
                continue;
              }
              if (c === 29) {
                flush();
                reading = false;
                const sel = equal(u, i - 6, [28, 1, 7, 0, 0]) && [1, 3, 19].includes(u[i - 1]) ? u[i - 1] : null;
                const skip = u[i - 1] === 28 || equal(u, i - 6, [28, 1, 7, 0, 1]);
                if (sel !== null || skip) {
                  const [s, j, closed] = readInline(u, i);
                  if (sel !== null) { if (s) tokens.push({ kind: 'inline', selector: sel, text: s }); has = true; i = j; continue; }
                  if (closed && j - i <= 257) { tokens.push({ kind: 'skipped', selector: u[i - 1], text: s }); i = j; continue; }
                }
                tokens.push({ kind: 'ctrl', code: c });
                i++;
                continue;
              }
              if (reading) {
                // 印の無いメールの本文などでは、区切りに縦タブが入る (改行として扱う)
                if (markerless && c === 11) { run.push('\n'); i++; continue; }
                if (rule(c)) {
                  // 【変更 0.251】前に探して見つからなかった所の続きから探す (結果は 0.250 と同じ)。0.250 までは罫線の
                  // 文字が続くと 1 文字ごとに 32768 文字先まで探し直し、細工した文書で長く止まった (コードレビュー_0250 の R6)
                  let k = Math.max(i + 1, ruleMiss);
                  const end = Math.min(i + 32768, u.length);
                  while (k + 2 <= end && !(visible(u[k]) && visible(u[k + 1]))) k++;
                  if (k + 2 <= end) { i = k; continue; }
                  ruleMiss = k;
                }
                if (control(c) || c === 0xffff) { flush(); tokens.push({ kind: 'ctrl', code: c }); reading = [14, 12, 16].includes(c); }
                else { const [s, n] = charAt(u, i); run.push(s); has = true; i += n; continue; }
              }
              i++;
            }
            flush();
            return tokens;
          }
          // OLE 複合文書でない一太郎文書: ファイルの中の本文の断片 (SsmgV.01 + TextV.01) を拾い集める
          function fragments(data) {
            const out = [];
            let p = 0;
            while (p + 32 <= data.length) {
              if (data[p] === 0x53 && match(data, p, MAGIC) && match(data, p + 20, SEGMENT)) {
                const len = new DataView(data.buffer, data.byteOffset + p + 28, 4).getUint32(0, false);
                const end = Math.min(data.length, p + 32 + len * 2);
                out.push(data.subarray(p, end));
                p = end;
              } else p++;
            }
            return out;
          }
          // tokens を本文の並び (blocks) にする。
          //   段落 = { items: [{ text } | { base, rt }] }、改ページ = { page: true }、
          //   表 = { rows: [[セル = 段落の配列, …], …] } (【追加 0.249】セルの印で始まり、制御コード 0x0E で行が終わる)
          function paragraphs(tokens) {
            const out = [];
            let cur = [], table = null, row = null, cell = null;
            const target = () => cell || out;
            const end = () => { target().push({ items: cur }); cur = []; };
            const endCell = () => { if (cell) { if (cur.length || !cell.length) end(); cell = null; } };
            const endRow = () => { endCell(); if (row) { table.rows.push(row); row = null; } };
            // 【変更 0.251】文字の無い表 (図や飾りをセルで作った所) は組まない (コードレビュー_0250 の R9)
            const endTable = () => { endRow(); if (table) { if (table.rows.length && !blank(textOf([table]))) out.push(table); table = null; } };
            for (let k = 0; k < tokens.length; k++) {
              const t = tokens[k];
              if (t.kind === 'cell') {
                if (!table) { if (cur.length) end(); table = { rows: [] }; }
                endCell();
                if (!row) row = [];
                cell = [];
                row.push(cell);
              } else if (t.kind === 'ctrl' && t.code === 14) {
                if (table) endRow();
                else if (cur.length && !cur.every(x => x.text !== undefined && blank(x.text))) end();
              } else if (t.kind === 'text') {
                // 表の行が終わった後に文字が来たら、表はそこまで
                if (table && !row) { if (blank(t.text)) continue; endTable(); }
                t.text.replace(/\r\n?/g, '\n').split(/[\n\v]/).forEach((s, i) => { if (i) end(); if (s) cur.push({ text: s }); });
              } else if (t.kind === 'inline') {
                if (table && !row) endTable();
                const n = tokens[k + 1];
                if (t.selector === 3 && n && n.kind === 'skipped' && n.selector === 0x82) { cur.push({ base: t.text, rt: n.text }); k++; }
                else cur.push({ text: t.text });
              } else if (t.kind === 'ctrl' && t.code === 12) {
                endTable();
                if (cur.length) end();
                out.push({ page: true });
              } else if (t.kind === 'imageAnchor') {
                // 【追加 0.254】画像の参照。間に文字の無い参照は 1 つの組 (横に並べる) にまとめる
                const list = target();
                if (cur.length) end();
                const last = list[list.length - 1];
                if (last && last.anchors) last.anchors.push(t);
                else list.push({ anchors: [t] });
              }
            }
            endTable();
            if (cur.length) end();
            // 本文の後ろに付く書式領域のかけら (Ѐ Ґ ︔ など) と空の段落は落とす
            const junk = /^[\sЀҐ︔​]*$/;
            while (out.length) {
              const p = out[out.length - 1];
              if (p.page || (p.items && p.items.every(x => x.text !== undefined && junk.test(x.text)))) out.pop();
              else break;
            }
            return out;
          }
          // 【追加 0.249】枠 (レイアウト枠) の中の文字 (LayoutBoxText)。TextV.01 の区間ごとに 1 つの枠として読む。
          // 区間の境目は OpenJTD の資料 (RFC 0003) と実データで確かめたもの。枠の位置 (用紙の座標) はまだ読めない。
          function layoutBoxes(data) {
            const boxes = [];
            for (let p = 0; p + 12 <= data.length;) {
              if (!match(data, p, SEGMENT)) { p++; continue; }
              const count = new DataView(data.buffer, data.byteOffset + p + 8, 4).getUint32(0, false);
              const start = p + 12, declaredEnd = start + count * 2;
              let end = Math.min(data.length, declaredEnd);
              for (let q = start; q + 8 <= end; q++) if (match(data, q, SEGMENT)) { end = q; break; }
              end = start + Math.floor((end - start) / 2) * 2;
              const wrapped = new Uint8Array(32 + end - start);
              for (let i = 0; i < MAGIC.length; i++) wrapped[i] = MAGIC.charCodeAt(i);
              for (let i = 0; i < SEGMENT.length; i++) wrapped[20 + i] = SEGMENT.charCodeAt(i);
              new DataView(wrapped.buffer).setUint32(28, (end - start) / 2, false);
              wrapped.set(data.subarray(start, end), 32);
              const blocks = paragraphs(parse(wrapped));
              boxes.push({ index: boxes.length, truncated: end < declaredEnd, blocks });
              p = Math.max(end, p + 12);
              if (boxes.length > 100000) break;
            }
            return boxes;
          }
          // 段落・表から見えている文字だけを取り出す (空の枠を除く・文字数を数えるため)
          function textOf(blocks) {
            let s = '';
            for (const b of blocks) {
              if (b.items) for (const x of b.items) s += x.base !== undefined ? x.base : x.text;
              else if (b.rows) for (const r of b.rows) for (const c of r) s += textOf(c);
            }
            return s;
          }
          // 【追加 0.252】埋め込み (/EmbedItems/Embedding N/Contents) の JPEG。解析メモ (analysis_result/images/解析メモ.md) で
          // 観察した形: 先頭 4 バイトが 09 00 01 00、16 バイト目 = 元の画像の場所 (パス) のバイト数 L、JPEG は 42+L から、
          // その直前 4 バイト (リトルエンディアン) が JPEG の長さ。元の場所は読みに行かない。合わなければ null
          function embeddedJpeg(b) {
            if (!b || b.length < 42 || b[0] !== 9 || b[1] !== 0 || b[2] !== 1 || b[3] !== 0) return null;
            const start = 42 + b[16];
            if (start > b.length) return null;
            const length = new DataView(b.buffer, b.byteOffset + start - 4, 4).getUint32(0, true);
            const end = start + length;
            if (length < 4 || end > b.length || b[start] !== 255 || b[start + 1] !== 216 || b[end - 2] !== 255 || b[end - 1] !== 217) return null;
            let width = 0, height = 0, p = start + 2, sawScan = false;
            while (p < end - 2) {
              if (b[p++] !== 255) return null;
              while (p < end && b[p] === 255) p++;
              const marker = b[p++];
              if (marker === 0xda) {
                if (p + 2 > end) return null;
                const size = b[p] * 256 + b[p + 1];
                if (size < 6 || p + size > end - 2) return null;
                sawScan = true;
                break;
              }
              if (marker === 0 || marker === 0xd8 || marker === 0xd9) return null;
              if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
              if (p + 2 > end) return null;
              const size = b[p] * 256 + b[p + 1];
              if (size < 2 || p + size > end) return null;
              if ([0xc0, 0xc1, 0xc2].includes(marker)) {
                if (size < 8) return null;
                height = b[p + 3] * 256 + b[p + 4];
                width = b[p + 5] * 256 + b[p + 6];
              }
              p += size;
            }
            if (!sawScan || !width || !height || width * height > 40000000) return null;
            return { width, height, data: b.slice(start, end) };
          }
          // 【追加 0.262】\x03EmbeddedPress に直接入っているビットマップ (DIB)。一太郎文書ファイル解析フォルダの
          // analysis_result/z_drive/findings.md の「発見5」: 先頭 "DIB\0"、32 バイト目から BITMAPINFOHEADER (40 バイト)、
          // そのあとにパレット (8 ビット以下) か 3 色のマスク (BI_BITFIELDS)、続いて画素。Z ドライブの 13 個の 1・16・24 ビットで
          // 画素の範囲が流れの中に収まることを確かめ、1・16・24 ビットの 1 つずつを画像にして正しく見えることを確かめた。
          // 前に 14 バイトの BITMAPFILEHEADER を付けて BMP にし、ブラウザに描かせる。合わなければ null
          // 【追加 0.268】\x03EmbeddedPress の JSSnapShot32 (GCI) から、画像 (レコード 199) と文字 (レコード 200) を取り出す。
          // 一太郎文書ファイル解析フォルダの analysis_result/z_drive/round2/追加知見.md の 2・5 と round3/解析知見.md:
          //   先頭 12 バイト "JSSnapShot32"、44 バイト目 "GCI\0"、u32(36) = 全長 − 32、u32(60) = 全長 − 128、u32(56) = レコード数、
          //   128 バイト目から「u32 長さ / u32 種類 / 中身」の並び (長さは 8 以上・4 の倍数で、ちょうど末尾で終わる)。
          //   199 (画像): レコードの 28 バイト目から画像の領域。その +16 幅、+20 高さ、+24 1 行のバイト数、+32 ビット数、+44 パレットの位置、
          //     +48 画素の位置 (どちらも画像の領域の先頭から)。画素の位置 + 1 行のバイト数 × 高さ = 領域の長さ (レコードの +24)。
          //     Z ドライブの 8 ビット (600×606) と 24 ビット (800×600) の例を画像にして、行は上から下へ、色は B・G・R の順、
          //     パレットは 4 バイトずつ (B・G・R・0) であることを確かめた (下から上として読むと上下が逆になった)。
          //   200 (文字): +24 文字のバイト数、+28 文字数、+32 字送りの配列の長さ、+44 から UTF-16LE の文字。
          // 線・図形 (76/77・193 など) は座標の意味が確かめきれていないので、まだ描かない。形が合わなければ null
          function snapshot32(b) {
            if (!b || b.length < 136 || String.fromCharCode(...b.subarray(0, 12)) !== 'JSSnapShot32' || !equal(b, 44, [0x47, 0x43, 0x49, 0])) return null;
            const v = new DataView(b.buffer, b.byteOffset, b.length), u = (p) => v.getUint32(p, true);
            if (u(36) !== b.length - 32 || u(60) !== b.length - 128) return null;
            const images = [], texts = [];
            let p = 128, count = 0;
            // 【追加 0.269】書体の名前。round4・round5 の解析知見.md: 種別 155 は +12 から LOGFONTW に似た領域で、+12+28 に書体名
            // (UTF-16LE、最大 32 字、NUL まで)。種別 148 は +28 の値が 0 でないとき、レコード先頭 + 16 + その値 の領域の +28 に書体名。
            // 文字 (200) には、その前に最後に出てきた書体名を付ける (出現順の対応で、選択・保存・復元の意味は未確定)。
            // 大きさ (159 の +8)・倍率・回転は単位や向きが確かめられていないので使わない
            let font = null;
            const nameAt = (at, end) => {
              let s = '';
              for (let i = 0; i < 32 && at + i * 2 + 2 <= end; i++) { const c = v.getUint16(at + i * 2, true); if (!c) break; s += String.fromCharCode(c); }
              return /^[^\x00-\x1f<>"]{1,32}$/.test(s) ? s : null;
            };
            while (p + 8 <= b.length) {
              const size = u(p), type = u(p + 4);
              if (size < 8 || size % 4 || p + size > b.length || ++count > 200000) return null;
              if (type === 155 && size >= 12 + 28 + 2) font = nameAt(p + 40, p + size) || font;
              else if (type === 148 && size >= 32 && u(p + 28)) {
                const at = p + 16 + u(p + 28) + 28;
                if (at + 2 <= p + size) font = nameAt(at, p + size) || font;
              }
              if (type === 199 && size >= 92) {
                const q = p + 28, data = u(p + 24);
                const w = v.getInt32(q + 16, true), h = v.getInt32(q + 20, true), stride = u(q + 24), bits = u(q + 32), po = u(q + 44), px = u(q + 48);
                if (w > 0 && h > 0 && w * h <= 40000000 && (bits === 8 || bits === 24 || bits === 32) && 28 + data === size && px + stride * h === data &&
                    stride >= Math.ceil(w * bits / 8) && (bits !== 8 || (po + 1024 <= px))) {
                  // BMP にする (高さを負にして「上から下」、1 行は 4 バイトの倍数にそろえる)
                  const row = Math.ceil(w * bits / 32) * 4, pal = bits === 8 ? 1024 : 0;
                  const out = new Uint8Array(54 + pal + row * h), dv = new DataView(out.buffer);
                  out[0] = 0x42; out[1] = 0x4d;
                  dv.setUint32(2, out.length, true); dv.setUint32(10, 54 + pal, true);
                  dv.setUint32(14, 40, true); dv.setInt32(18, w, true); dv.setInt32(22, -h, true);
                  dv.setUint16(26, 1, true); dv.setUint16(28, bits, true); dv.setUint32(34, row * h, true);
                  if (pal) { dv.setUint32(46, 256, true); out.set(b.subarray(q + po, q + po + 1024), 54); for (let i = 0; i < 256; i++) out[54 + i * 4 + 3] = 0; }
                  const n = Math.min(row, stride);
                  for (let y = 0; y < h; y++) out.set(b.subarray(q + px + y * stride, q + px + y * stride + n), 54 + pal + y * row);
                  images.push({ width: w, height: h, data: out, mime: 'image/bmp' });
                }
              } else if (type === 200 && size >= 44) {
                const bytes = u(p + 24), n = u(p + 28), adv = u(p + 32);
                if (n > 0 && bytes >= n * 2 && 44 + bytes + adv === size) {
                  let s = '';
                  for (let i = 0; i < n; i++) { const c = v.getUint16(p + 44 + i * 2, true); if (c >= 0x20) s += String.fromCharCode(c); }
                  // +8・+12 は X・Y の候補 (変換は未確定)。同じ Y の文字をつないで 1 行にするためだけに使う
                  if (s) texts.push({ s, x: v.getInt32(p + 8, true), y: v.getInt32(p + 12, true), font });   // 【変更 0.269】font
                }
              }
              p += size;
            }
            if (p !== b.length || count !== u(56)) return null;
            // 1 字ずつのレコードが多い (「ｸ」「ﾞ」「ﾗ」「ﾝ」など) ので、同じ Y のものを X の順につないで 1 行にする。行の順は最初に出てきた順
            const lines = new Map();
            for (const t of texts) { if (!lines.has(t.y)) lines.set(t.y, []); lines.get(t.y).push(t); }
            // 【変更 0.269】行ごとに { s: 文字, font: 書体名 (行の最初の文字のもの。無ければ null) }
            const joined = [...lines.values()].map(l => { l.sort((a, c) => a.x - c.x); return { s: l.map(t => t.s).join(''), font: l[0].font }; }).filter(t => t.s.trim());
            return { images, texts: joined };
          }
          // 【追加 0.270】JSSnapShot32 (GCI) の線・図形・文字を SVG にする。snapshot32 が通った (レコードの区切りが正しい) ものだけに使う。
          // 一太郎文書ファイル解析フォルダの analysis_result/z_drive/round3〜9 の解析知見.md と、文書E.jtd の図 7 (電機子反作用) を
          // 一太郎の PDF と見比べて決めた読み方 (どれも推測。合わないレコードは描かない):
          //   36 原点 (+8 X, +12 Y)。40 倍率 (+8/+12 横、+16/+20 縦。続けて出てきたら掛け合わせる)。座標 = (生の値 − 原点) × 倍率
          //   163 ペン (+16 色、+20 太さ)。165 ブラシ (+16 色)。色は Windows の色 (0x00BBGGRR)。ペンの 0xFFFFFF は黒として描く
          //     (図 7 で一太郎が黒で描いている線・円が、どれも 0xFFFFFF だった)。117 の +12 が 1 なら破線
          //   194 線分 (+8,+12 → +16,+20)。195 点列 (+8 個数、+20 から X,Y)。最初と最後の点が同じなら閉じた形で、ブラシで塗る。
          //     76〜77 の間 (パス) の点列は塗りだけ (矢じり)
          //   197 楕円・弧: +8,+12 が外接枠の角、+16,+20 が縦の角、+24,+28 が横の角。+32〜+44 が全部 0 なら楕円 (ブラシで塗る)、
          //     そうでなければ中心からの始点 (+32,+36) と終点 (+40,+44) の向きの弧で、画面で時計回りに描く (図 7 の磁極の弧と一致)
          //   200 文字 (+8 X, +12 Y は文字の中央付近。round9)。書体は 155、大きさは 159 の +8 × 倍率、回転は 159 の +28 (0.1 度単位)。
          //     同じ埋め込みの FDMText の大きさ (+52・+110 など) は混ぜない (round10: GCI と食い違う例があり、GCI の座標と書式を一組で使う)。
          //     round11 の「GCI の y = FDMText の枠の上 + H − ceil(S / 2)」は、大きさ S の字の上下の中央が y という今の描き方と食い違わない
          //     SVG では rotate(+角度) が一太郎の向き (図 7 の N・S が外向きに並ぶ向き) と合った
          // まだ描かないもの: クリップ (104/105/48)、点 (193)、ほかの未解明のレコード
          function gciSvg(b) {
            const v = new DataView(b.buffer, b.byteOffset, b.length), u = (p) => v.getUint32(p, true), I = (p) => v.getInt32(p, true);
            const W = u(72), H = u(76);
            if (!(W > 0 && H > 0 && W <= 20000 && H <= 20000)) return null;
            const esc = (t) => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            const hex = (c) => '#' + [c & 255, (c >>> 8) & 255, (c >>> 16) & 255].map(n => n.toString(16).padStart(2, '0')).join('');
            const penHex = (c) => ((c & 0xffffff) === 0xffffff ? '#000000' : hex(c));
            let ox = 0, oy = 0, sx = 1, sy = 1, penC = '#000000', penW = 1, dash = false, brush = '#ffffff', textC = '#000000';
            let font = null, size = null, angle = 0, inPath = false, markR = 18;
            const X = (x) => +((x - ox) * sx).toFixed(2), Y = (y) => +((y - oy) * sy).toFixed(2);
            const ok = (n) => Number.isFinite(n) && Math.abs(n) < 1e6;
            const st = () => ` stroke="${penC}" stroke-width="${penW.toFixed(2)}"${dash ? ' stroke-dasharray="3 2"' : ''}`;
            const parts = [], texts = [];
            for (let p = 128; p + 8 <= b.length;) {
              const n = u(p), t = u(p + 4);
              if (t === 36 && n >= 16) { ox = I(p + 8); oy = I(p + 12); }
              else if (t === 40 && n >= 24 && I(p + 12) && I(p + 20)) { sx *= I(p + 8) / I(p + 12); sy *= I(p + 16) / I(p + 20); }
              else if (t === 163 && n >= 24) { penC = penHex(u(p + 16)); penW = Math.max(0.6, I(p + 20) * sx); }
              else if (t === 165 && n >= 20) brush = hex(u(p + 16));
              else if (t === 113 && n >= 12) textC = penHex(u(p + 8));
              else if (t === 117 && n >= 16) dash = I(p + 12) === 1;
              else if (t === 76) inPath = true;
              else if (t === 77) inPath = false;
              else if (t === 79 && n >= 16) markR = I(p + 12);
              else if (t === 193 && n >= 24) {
                // 点 (接続部の ● など)。+8 個数、+16 から x,y。直前の 79 の +12 を半径として、ペンの色で塗る
                const cnt = u(p + 8), r = Math.max(0.8, markR * sx);
                for (let i = 0; i < cnt && 24 + i * 8 <= n; i++) {
                  const x = X(I(p + 16 + i * 8)), y = Y(I(p + 20 + i * 8));
                  if (ok(x) && ok(y)) parts.push(`<circle cx="${x}" cy="${y}" r="${r.toFixed(2)}" fill="${penC}"/>`);
                }
              }
              else if (t === 155 && n >= 44) {
                let s = '';
                for (let i = 0; i < 32 && p + 40 + i * 2 + 2 <= p + n; i++) { const c = v.getUint16(p + 40 + i * 2, true); if (!c) break; s += String.fromCharCode(c); }
                if (s && !/[\x00-\x1f]/.test(s)) font = s;
              }
              else if (t === 159 && n >= 44) { size = I(p + 20); angle = I(p + 40) / 10; }
              else if (t === 194 && n >= 24) {
                const c = [X(I(p + 8)), Y(I(p + 12)), X(I(p + 16)), Y(I(p + 20))];
                if (c.every(ok)) parts.push(`<line x1="${c[0]}" y1="${c[1]}" x2="${c[2]}" y2="${c[3]}"${st()}/>`);
              } else if (t === 195 && n >= 20) {
                const cnt = u(p + 8), pts = [];
                if (cnt >= 2 && 20 + cnt * 8 <= n) {
                  for (let i = 0; i < cnt; i++) pts.push([X(I(p + 20 + i * 8)), Y(I(p + 24 + i * 8))]);
                  if (pts.flat().every(ok)) {
                    const closed = cnt > 2 && pts[0][0] === pts[cnt - 1][0] && pts[0][1] === pts[cnt - 1][1];
                    parts.push(`<polyline points="${pts.map(q => q.join(',')).join(' ')}" fill="${inPath || closed ? brush : 'none'}"${inPath ? ' stroke="none"' : st()}/>`);
                  }
                }
              } else if (t === 197 && n >= 48) {
                const x0 = X(I(p + 8)), y0 = Y(I(p + 12)), y1 = Y(I(p + 20)), x1 = X(I(p + 24));
                const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2;
                const a1 = I(p + 32), b1 = I(p + 36), a2 = I(p + 40), b2 = I(p + 44);
                if ([cx, cy, rx, ry].every(ok) && rx > 0 && ry > 0) {
                  if (!a1 && !b1 && !a2 && !b2) parts.push(`<ellipse cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" fill="${brush}"${st()}/>`);
                  else {
                    const s0 = Math.atan2(b1, a1), e0 = Math.atan2(b2, a2);
                    let d = e0 - s0; while (d <= 0) d += 2 * Math.PI;
                    const P = (a) => `${(cx + rx * Math.cos(a)).toFixed(2)},${(cy + ry * Math.sin(a)).toFixed(2)}`;
                    parts.push(`<path d="M${P(s0)} A${rx.toFixed(2)},${ry.toFixed(2)} 0 ${d > Math.PI ? 1 : 0} 1 ${P(e0)}" fill="none"${st()}/>`);
                  }
                }
              } else if (t === 200 && n >= 44) {
                const cnt = u(p + 28);
                if (cnt > 0 && 44 + cnt * 2 <= n) {
                  let s = '';
                  for (let i = 0; i < cnt; i++) { const c = v.getUint16(p + 44 + i * 2, true); if (c >= 0x20) s += String.fromCharCode(c); }
                  const x = X(I(p + 8)), y = Y(I(p + 12)), fs = size > 0 ? size * sx : 10;
                  if (s.trim() && ok(x) && ok(y) && ok(fs)) {
                    texts.push(s);
                    // 【変更 0.274】x は 1 文字目の横の中央 (round13: 字の枠の左 + 大きさの 1/2 が 29/36 例、残り 7 例は 1/4 = 半角の字の中央と
                    // 考えられる)。2 文字以上のレコードは、0.273 までは文字列全体の中央を x にしていたので、1 文字目の左端 (x − 1 文字目の幅の半分)
                    // から書き始める。1 文字のレコードはこれまでどおり中央揃え
                    const one = [...s].length === 1;
                    const tx = one ? x : x - (/^[ -~｡-ﾟ]/.test(s) ? fs / 4 : fs / 2);
                    parts.push(`<text x="${one ? x : tx.toFixed(2)}" y="${y}" font-size="${fs.toFixed(2)}"${font ? ` font-family="${esc(font)}"` : ''} fill="${textC}" text-anchor="${one ? 'middle' : 'start'}" dominant-baseline="central"${angle ? ` transform="rotate(${angle} ${x} ${y})"` : ''}>${esc(s)}</text>`);
                  }
                }
              }
              p += n;
            }
            if (!parts.length) return null;
            return { format: 'gci', width: W, height: H, texts, unsupportedRecords: [], approximate: true,
              svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${parts.join('')}</svg>` };
          }
          function embeddedDib(b) {
            if (!b || b.length < 72 || !equal(b, 0, [0x44, 0x49, 0x42, 0])) return null;
            const v = new DataView(b.buffer, b.byteOffset, b.length);
            const hs = v.getUint32(32, true), w = v.getInt32(36, true), hh = v.getInt32(40, true);
            const planes = v.getUint16(44, true), bits = v.getUint16(46, true), comp = v.getUint32(48, true), used = v.getUint32(64, true);
            const h = Math.abs(hh);
            if (hs !== 40 || planes !== 1 || w <= 0 || !h || w * h > 40000000) return null;
            if (![1, 4, 8, 16, 24, 32].includes(bits) || !(comp === 0 || (comp === 3 && (bits === 16 || bits === 32)))) return null;
            const colors = bits <= 8 ? (used && used <= 1 << bits ? used : 1 << bits) : 0;
            const start = 72 + (comp === 3 ? 12 : 0) + colors * 4;
            const end = start + Math.ceil(w * bits / 32) * 4 * h;
            if (end > b.length) return null;
            const data = new Uint8Array(14 + end - 32);
            const dv = new DataView(data.buffer);
            data[0] = 0x42; data[1] = 0x4d;   // "BM"
            dv.setUint32(2, data.length, true);
            dv.setUint32(10, 14 + start - 32, true);   // 画素の位置
            data.set(b.subarray(32, end), 14);
            return { width: w, height: h, data, mime: 'image/bmp' };
          }
          // 【追加 0.254】JPEG・PNG・GIF (jtd.js の parseEmbeddedImage を移した)。返り値に mime を足す。合わなければ null
          function embeddedImage(b) {
            const jpeg = embeddedJpeg(b);
            if (jpeg) return Object.assign(jpeg, { mime: 'image/jpeg' });
            if (!b || b.length < 42 || !equal(b, 0, [9, 0, 1, 0])) return null;
            let start = 42 + b[16];
            if (start > b.length) return null;
            const v = new DataView(b.buffer, b.byteOffset, b.length);
            let length = v.getUint32(start - 4, true);
            if (length === 0) { if (start + 4 > b.length) return null; length = v.getUint32(start, true); start += 4; }
            const end = start + length;
            if (length < 13 || end > b.length) return null;
            let width, height, mime;
            if (equal(b, start, [137, 80, 78, 71, 13, 10, 26, 10])) {
              let p = start + 8, head = false, pixels = false, ended = false;
              while (p + 12 <= end) {
                const n = v.getUint32(p, false), next = p + 12 + n;
                if (next > end) return null;
                let crc = 0xffffffff;   // チャンクの種類と中身の CRC
                for (let q = p + 4; q < p + 8 + n; q++) { crc ^= b[q]; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
                if (((crc ^ 0xffffffff) >>> 0) !== v.getUint32(p + 8 + n, false)) return null;
                if (!head) {
                  if (!match(b, p + 4, 'IHDR') || n !== 13) return null;
                  width = v.getUint32(p + 8, false);
                  height = v.getUint32(p + 12, false);
                  head = true;
                } else if (match(b, p + 4, 'IHDR')) return null;
                if (match(b, p + 4, 'IDAT')) pixels = true;
                if (match(b, p + 4, 'IEND')) { if (n !== 0 || next !== end) return null; ended = true; break; }
                p = next;
              }
              if (!ended || !pixels) return null;
              mime = 'image/png';
            } else if (match(b, start, 'GIF87a') || match(b, start, 'GIF89a')) {
              width = v.getUint16(start + 6, true);
              height = v.getUint16(start + 8, true);
              let p = start + 13, frames = 0, total = 0, ended = false;
              if (b[start + 10] & 128) p += 3 * (2 ** ((b[start + 10] & 7) + 1));
              const skipBlocks = () => { while (p < end) { const n = b[p++]; if (n === 0) return true; if (p + n > end) return false; p += n; } return false; };
              while (p < end) {
                const tag = b[p++];
                if (tag === 0x3b) { ended = p === end; break; }
                if (tag === 0x21) { if (p >= end) return null; p++; if (!skipBlocks()) return null; }
                else if (tag === 0x2c) {
                  if (p + 9 > end) return null;
                  const w = v.getUint16(p + 4, true), hh = v.getUint16(p + 6, true);
                  if (!w || !hh || v.getUint16(p, true) + w > width || v.getUint16(p + 2, true) + hh > height) return null;
                  total += w * hh;
                  if (total > 40000000) return null;
                  const packed = b[p + 8];
                  p += 9;
                  if (packed & 128) p += 3 * (2 ** ((packed & 7) + 1));
                  if (p >= end || b[p] < 2 || b[p] > 8) return null;
                  p++;
                  if (!skipBlocks()) return null;
                  frames++;
                } else return null;
              }
              if (!ended || !frames) return null;
              mime = 'image/gif';
            } else return null;
            if (!width || !height || width * height > 40000000) return null;
            return { width, height, mime, data: b.slice(start, end) };
          }
          // 【追加 0.254】画像と本文の参照を結び付ける (jtd.js の linkImageAnchors を移した。OpenJTD の rjtd-model の
          // EmbeddingInfo・Frame の観察の控えめな部分)。寸法が一致し、画像・枠・参照が 1 対 1 のものだけ placement を付ける
          // 【変更 0.255】図形の項目 (クラス名の長さ 0) も読み進める。/Frame の番号は欠番があるので、レコードの中の番号で探す。
          // vectors (文字枠・図形) には placement ではなく geometry (寸法の控え) を付ける
          function linkAnchors(info, frame, images, tokens, vectors) {
            if (!info || !frame || info.length < 16 || frame.length < 16) return;
            const iv = new DataView(info.buffer, info.byteOffset, info.length), fv = new DataView(frame.buffer, frame.byteOffset, frame.length);
            const count = iv.getUint32(0, true), frames = fv.getUint16(14, false);
            if (count > 10000 || frame.length !== 16 + frames * 60) return;
            const frameRecords = [];
            for (let i = 0; i < frames; i++) {
              const r = 16 + i * 60;
              if (fv.getUint16(r, false) !== 0x102 || fv.getUint16(r + 2, false) !== 56) return;
              frameRecords.push({ r, ref: fv.getUint16(r + 6, false) });
            }
            const links = [];
            let p = 16;
            for (let i = 0; i < count; i++) {
              if (p + 46 > info.length) return;
              const n = iv.getUint32(p + 42, true), tail = p + 46 + n, end = tail + 80;
              if (n % 2 || end > info.length) return;
              const name = new TextDecoder('utf-16le').decode(info.subarray(p + 46, tail)).replace(/\0+$/, '');
              const index = iv.getUint32(p + 8, true), ref = iv.getUint32(tail, true);
              const cands = frameRecords.filter(f => f.ref === ref);
              // 【変更 0.270】花子の図 (HANAKO.Document.N) も図形として結ぶ (中身は JSSnapShot32。文書E.jtd の図 1・図 7)
              const hanako = /^HANAKO\.Document/.test(name);
              if ((name === 'JS.PictureCtrl.1' || n === 0 || hanako) && cands.length === 1) {   // 枠番号 0 も有効 (除くと最初の写真が消える)
                const r = cands[0].r;
                // 【変更 0.260】Frame の座標: +26 i32 x、+30 i32 y、+34 u32 幅、+38 u32 高さ (0.01mm。jtd.js の更新に合わせた)。
                // x が負の枠がある (文書C) ので符号付きで読む。幅・高さは Frame と EmbeddingInfo で 0.01〜0.04mm ずれる文書が
                // ある (文書C、文書B) ので、0.1mm までは同じとみなす。0.259 は 16 ビットで読み、ぴったり同じものだけを結んでいた
                const width = fv.getUint32(r + 34, false), height = fv.getUint32(r + 38, false);
                if (fv.getUint16(r, false) === 0x102 && fv.getUint16(r + 2, false) === 56 && fv.getUint16(r + 6, false) === ref &&
                  width > 0 && height > 0 && Math.abs(width - iv.getUint32(tail + 4, true)) <= 10 && Math.abs(height - iv.getUint32(tail + 8, true)) <= 10)
                  links.push({ index, frameRef: ref, x: fv.getInt32(r + 26, false), y: fv.getInt32(r + 30, false), width, height, vector: n === 0 || hanako });
              }
              p = end;
            }
            if (p !== info.length) return;
            const objs = images.map(im => [im, false]).concat((vectors || []).map(v => [v, true]));
            for (const [im, vec] of objs) {
              const m = links.filter(l => l.index === im.n && l.vector === vec);
              if (m.length !== 1) continue;
              const link = m[0], anchors = tokens.filter(t => t.kind === 'imageAnchor' && t.frameRef === link.frameRef);
              if (anchors.length !== 1 || links.filter(l => l.frameRef === link.frameRef).length !== 1) continue;
              const g = Object.assign({}, link, { anchorByte: anchors[0].byteStart });   // 寸法の単位は 0.01mm
              if (vec) im.geometry = g;   // 図形は寸法の控えだけ (重ね合わせの位置はまだ分からない)
              else im.placement = g;
            }
          }
          // 【追加 0.255】文字枠・図形 (/EmbedItems/Embedding N/\x03EmbeddedPress の METAFILE > WMF > WMFC > EMF) を SVG にする。
          // 一太郎文書ファイル解析フォルダの jtd.js の parseEmbeddedPress を、書き方も変えずに写した (jtd.js と比べやすいように)。
          // 文書の文字列は esc で文字としてだけ SVG に入れる。合わないものは null
          const esc = (t) => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
          const bytes = (x) => x instanceof Uint8Array ? x : new Uint8Array(x);
          function parseEmbeddedPress(input){
            const b=bytes(input);if(b.length<218 || b.length>4*1024*1024 || !match(b,0,'METAFILE'))return null;
            const v=new DataView(b.buffer,b.byteOffset,b.length),u=p=>v.getUint32(p,true);
            if(v.getUint16(48,true)!==1 || v.getUint16(50,true)!==9 || v.getUint16(70,true)!==0x626 ||
               v.getUint16(72,true)!==15 || !match(b,76,'WMFC') || u(80)!==1 || u(84)!==0x10000 ||
               u(94)!==1 || u(102)!==0)return null;
            const start=110,length=u(106),end=start+length;
            if(length<108 || end>b.length || u(98)!==length || 66+u(66)*2!==end ||
               u(start)!==1 || !match(b,start+40,' EMF') || u(start+48)!==length)return null;
            const headerSize=u(start+4),recordCount=u(start+52);
            if(headerSize<88 || headerSize>length || recordCount<2 || recordCount>10000)return null;
            const ev=new DataView(b.buffer,b.byteOffset+start,length),I=p=>ev.getInt32(p,true),U=p=>ev.getUint32(p,true);
            const bounds=[I(8),I(12),I(16),I(20)],width=bounds[2]-bounds[0]+1,height=bounds[3]-bounds[1]+1;
            if(width<=0 || height<=0 || width*height>40000000)return null;
            const frame=[I(24),I(28),I(32),I(36)],objects=new Map(),stack=[],parts=[],texts=[],unsupported=new Set();
            const identity=()=>[1,0,0,1,0,0];
            const mul=(a,c)=>[a[0]*c[0]+a[2]*c[1],a[1]*c[0]+a[3]*c[1],a[0]*c[2]+a[2]*c[3],a[1]*c[2]+a[3]*c[3],a[0]*c[4]+a[2]*c[5]+a[4],a[1]*c[4]+a[3]*c[5]+a[5]];
            const color=n=>'#'+[n&255,(n>>>8)&255,(n>>>16)&255].map(n=>n.toString(16).padStart(2,'0')).join('');
            let state={matrix:identity(),brush:'#ffffff',pen:'#000000',penWidth:1,font:null,textColor:'#000000',align:0,fillRule:'evenodd'},p=0,count=0,eof=false;
            const transform=()=>`transform="matrix(${state.matrix.join(' ')})"`;
            const stock=id=>{
              if(id===0)state.brush='#ffffff';else if(id===4)state.brush='#000000';else if(id===5)state.brush='none';
              else if(id===6){state.pen='#ffffff';state.penWidth=1;}else if(id===7){state.pen='#000000';state.penWidth=1;}else if(id===8)state.pen='none';
              else if(id===14)state.font=null;else unsupported.add(37);
            };
            while(p+8<=length){
              const type=U(p),size=U(p+4);if(size<8 || size%4 || p+size>length || ++count>recordCount)return null;
              const need=n=>size>=n;
              if(type===1){if(p!==0 || size!==headerSize)return null;}
              else if(type===14){if(size<20 || p+size!==length)return null;eof=true;}
              else if(type===33){if(stack.length>=64)return null;stack.push({...state,matrix:state.matrix.slice()});}
              else if(type===34){if(!need(12)||I(p+8)!==-1||!stack.length)return null;state=stack.pop();}
              else if(type===35 || type===36){
                if(!need(type===35?32:36))return null;
                const m=Array.from({length:6},(_,i)=>ev.getFloat32(p+8+i*4,true));if(m.some(n=>!Number.isFinite(n)||Math.abs(n)>1e7))return null;
                const mode=type===35?4:U(p+32);
                if(mode===1)state.matrix=identity();else if(mode===2)state.matrix=mul(state.matrix,m);else if(mode===3)state.matrix=mul(m,state.matrix);else if(mode===4)state.matrix=m;else return null;
                if(state.matrix.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8))return null;
              }else if(type===39){
                if(!need(24))return null;if(U(p+12)!==0 && U(p+12)!==1)unsupported.add(type);
                objects.set(U(p+8),{kind:'brush',color:U(p+12)===1?'none':color(U(p+16))});
              }else if(type===95){
                if(!need(52))return null;
                if((U(p+28)&15)!==0 || U(p+36)!==0)unsupported.add(type);
                objects.set(U(p+8),{kind:'pen',color:color(U(p+40)),width:U(p+32)});
              }else if(type===82){
                if(!need(104))return null;
                const name=new TextDecoder('utf-16le').decode(b.subarray(start+p+40,start+p+104)).split('\0')[0];
                if(I(p+20)!==0||I(p+24)!==0)unsupported.add(type);
                objects.set(U(p+8),{kind:'font',name,height:Math.abs(I(p+12)),weight:I(p+28),italic:b[start+p+32]!==0});
              }else if(type===37){
                if(!need(12))return null;const id=U(p+8);
                if(id>=0x80000000)stock(id-0x80000000);
                else {const o=objects.get(id);if(!o)return null;if(o.kind==='brush')state.brush=o.color;else if(o.kind==='pen'){state.pen=o.color;state.penWidth=o.width;}else state.font=o;}
              }else if(type===40){if(!need(12))return null;objects.delete(U(p+8));}
              else if(type===19){if(!need(12))return null;state.fillRule=U(p+8)===1?'evenodd':'nonzero';}
              else if(type===22){if(!need(12))return null;state.align=U(p+8);}
              else if(type===24){if(!need(12))return null;state.textColor=color(U(p+8));}
              else if(type===86){
                if(!need(28))return null;const n=U(p+24);if(n<2||n>10000||28+n*4>size)return null;
                const points=Array.from({length:n},(_,i)=>`${ev.getInt16(p+28+i*4,true)},${ev.getInt16(p+30+i*4,true)}`).join(' ');
                parts.push(`<polygon points="${points}" ${transform()} fill="${state.brush}" fill-rule="${state.fillRule}" stroke="${state.pen}" stroke-width="${state.penWidth}" stroke-linejoin="round"/>`);
              }else if(type===84){
                if(!need(76))return null;const n=U(p+44),offset=U(p+48),flags=U(p+52),dx=U(p+72);
                if(n>10000||offset<76||offset+n*2>size || (dx && (dx<76||dx+n*4>size)))return null;
                // Glyph indices are not Unicode. Do not manufacture readable text from them.
                if(flags&16){unsupported.add(type);p+=size;continue;}
                const text=new TextDecoder('utf-16le').decode(b.subarray(start+p+offset,start+p+offset+n*2));texts.push(text);
                if(flags!==0 || state.align!==24 || !state.font || U(p+24)!==2){unsupported.add(type);p+=size;continue;}
                let x=I(p+36);const xs=[];for(let i=0;i<n;i++){xs.push(x);if(dx)x+=I(p+dx+i*4);}
                const font=state.font;if(font.height<=0||font.height>100000)return null;
                parts.push(`<text ${transform()} x="${dx?xs.join(' '):I(p+36)}" y="${I(p+40)}" font-family="${esc(font.name)}, sans-serif" font-size="${font.height}" font-weight="${Math.max(100,Math.min(900,font.weight))}" font-style="${font.italic?'italic':'normal'}" fill="${state.textColor}" xml:space="preserve">${esc(text)}</text>`);
              }else if(type===76){
                // DSTCOPY touches no pixels; EMF+ fallback uses it for its bounds.
                if(!need(100))return null;if(U(p+40)!==0x00aa0029)unsupported.add(type);
              }else if(type===10 || type===12){if(!need(16))return null;if(I(p+8)!==0||I(p+12)!==0)unsupported.add(type);}
              else if(type===18){if(!need(12))return null;if(U(p+8)!==1)unsupported.add(type);}
              else if(![28,58,70,98].includes(type))unsupported.add(type);
              p+=size;
            }
            if(!eof||p!==length||count!==recordCount||stack.length)return null;
            const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds[0]} ${bounds[1]} ${width} ${height}" width="${width}" height="${height}">${parts.join('')}</svg>`;
            return {format:'emf',byteStart:start,byteEnd:end,width,height,frame,texts,svg,unsupportedRecords:[...unsupported],approximate:true};
          }
          // 【追加 0.275】\x03EmbeddedPress の "METAFILE" の包装 (48 バイト) の後ろに、WMF の描画命令がそのまま入っている図
          // (一太郎文書ファイル解析フォルダの analysis_result/z_drive/findings.md の発見 1)。包装の +32 は写像モード、+36・+40 は図の幅・高さ
          // (1/100 mm。METAFILEPICT と同じ並び)。WMF の命令は Microsoft の WMF 仕様 (MS-WMF) のとおりに読む。
          // 描くもの: 線・折れ線・多角形・複数の多角形・四角・角の丸い四角・楕円・弧・扇形・点 (SetPixel)・文字 (TextOut・ExtTextOut。
          // 文字は Shift_JIS)・ビットマップ (DibStretchBlt・StretchDIB・DibBitBlt)。ペン・ブラシ・書体の作成と選択・削除、SaveDC/RestoreDC、
          // 窓の原点と大きさ、文字の揃え・色、塗りの規則を追う。クリップ・ラスター演算・模様のブラシは近似 (模様は薄い灰色)。
          // 読めない命令は描かずに数える。WMFC (EMF を包んだもの) は parseEmbeddedPress が読むので、ここでは null
          function wmfSvg(input) {
            const b = bytes(input);
            if (b.length < 72 || b.length > 64 * 1024 * 1024 || !match(b, 0, 'METAFILE')) return null;
            const v = new DataView(b.buffer, b.byteOffset, b.length);
            const u16 = (p) => v.getUint16(p, true), i16 = (p) => v.getInt16(p, true), u32 = (p) => v.getUint32(p, true);
            if (u16(48) !== 1 || u16(50) !== 9) return null;
            if (u16(70) === 0x626 && match(b, 76, 'WMFC')) return null;
            const extW = u32(36), extH = u32(40);
            if (!(extW > 0 && extH > 0 && extW <= 300000 && extH <= 300000)) return null;
            const end = Math.min(b.length, 48 + u32(54) * 2);
            const parts = [], texts = [], unsupported = new Set();
            const objs = [];   // WMF の物の表 (作ると空いているいちばん小さい番号に入る)
            // 【変更 0.276】空き番号は消したときに覚えておき (いちばん小さい番号を取り出せる山)、表は 65535 個まで (番号は u16)。
            // 0.275 は作るたびに表を先頭から探していたので、消さずに作り続ける WMF で時間が件数の 2 乗で増えた (コードレビュー_0275 の 1)。
            // 頭の +58 の物の数は、手元の WMF で 0 のものが多いので使わない
            const free = [];
            const freePush = (k) => { let i = free.push(k) - 1; while (i) { const j = (i - 1) >> 1; if (free[j] <= free[i]) break; [free[i], free[j]] = [free[j], free[i]]; i = j; } };
            const freePop = () => {
              const top = free[0], last = free.pop();
              if (free.length) { free[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < free.length && free[l] < free[m]) m = l; if (r < free.length && free[r] < free[m]) m = r; if (m === i) break; [free[i], free[m]] = [free[m], free[i]]; i = m; } }
              return top;
            };
            let full = false;
            const put = (o) => {
              const k = free.length ? freePop() : objs.length;
              if (k >= 65535) { full = true; return; }
              objs[k] = o;
            };
            const color = (p) => '#' + [b[p], b[p + 1], b[p + 2]].map(n => n.toString(16).padStart(2, '0')).join('');
            let st = { org: [0, 0], ext: null, vorg: [0, 0], vext: null, pen: { c: '#000000', w: 0, s: 0 }, brush: { c: '#ffffff', s: 0 }, font: null, align: 0, text: '#000000', fill: 'evenodd', pos: [0, 0] };
            const stack = [];
            // 論理座標 → 図の座標 (1/100 mm)。窓の大きさが分かる前の描画は描かない
            // 【変更 0.277】ビューポート (SetViewportOrg・SetViewportExt) も入れる。窓 → ビューポートは GDI の式 (論理 − 窓の原点) × ビューポートの大きさ
            // ÷ 窓の大きさ + ビューポートの原点。最初に指定されたビューポートの大きさを図の全体とみなす (推測。手元の WMF はビューポートを使わない)。
            // ビューポートの大きさが無いときは 0.276 までと同じ (窓が図の全体。ビューポートの原点は論理の単位でずらす)
            let vref = null;
            const kx = () => st.vext ? st.vext[0] / st.ext[0] * extW / vref[0] : extW / st.ext[0], ky = () => st.vext ? st.vext[1] / st.ext[1] * extH / vref[1] : extH / st.ext[1];
            const X = (x) => st.vext ? ((x - st.org[0]) * st.vext[0] / st.ext[0] + st.vorg[0]) * extW / vref[0] : (x - st.org[0] + st.vorg[0]) * extW / st.ext[0];
            const Y = (y) => st.vext ? ((y - st.org[1]) * st.vext[1] / st.ext[1] + st.vorg[1]) * extH / vref[1] : (y - st.org[1] + st.vorg[1]) * extH / st.ext[1];
            const sx = () => Math.abs(kx()), sy = () => Math.abs(ky());
            const f2 = (n) => (Math.round(n * 100) / 100).toString();
            const strokeAttr = () => {
              const pn = st.pen;
              if (pn.s === 5) return ' stroke="none"';
              const w = Math.max(pn.w * sx(), 15);   // 太さ 0 は 1 画素 (0.15 mm にする)
              const dash = { 1: [6, 3], 2: [1.5, 3], 3: [6, 3, 1.5, 3], 4: [6, 3, 1.5, 3, 1.5, 3] }[pn.s];
              return ` stroke="${pn.c}" stroke-width="${f2(w)}"${dash ? ` stroke-dasharray="${dash.map(d => f2(d * w)).join(' ')}"` : ''} stroke-linejoin="round" stroke-linecap="round"`;
            };
            const fillAttr = () => {
              const br = st.brush;
              if (br.s === 1) return ' fill="none"';
              if (br.s === 2) return ` fill="${br.c}" fill-opacity="0.35"`;   // 斜線などの模様は薄い塗りで近似
              if (br.s === 3) return ' fill="#999999" fill-opacity="0.3"';   // 模様のブラシ (ビットマップ) は近似
              return ` fill="${br.c}"`;
            };
            // DIB (BITMAPINFOHEADER から) → BMP の data: URL
            const dibUrl = (o, lim) => {
              if (o + 40 > lim) return null;
              const hs = u32(o), w = v.getInt32(o + 4, true), hh = v.getInt32(o + 8, true), bits = u16(o + 14), comp = u32(o + 16), sizeImage = u32(o + 20), used = u32(o + 32);
              const h = Math.abs(hh);
              if (hs < 40 || hs > 124 || w <= 0 || !h || w * h > 40000000 || ![1, 4, 8, 16, 24, 32].includes(bits) || comp > 3) return null;
              const colors = bits <= 8 ? (used && used <= 1 << bits ? used : 1 << bits) : 0;
              const head = hs + (comp === 3 && hs === 40 ? 12 : 0) + colors * 4;
              const len = comp === 1 || comp === 2 ? sizeImage : Math.ceil(w * bits / 32) * 4 * h;
              if (!len || o + head + len > lim || head + len > 24 * 1024 * 1024) return null;
              const data = new Uint8Array(14 + head + len), dv = new DataView(data.buffer);
              data[0] = 0x42; data[1] = 0x4d;
              dv.setUint32(2, data.length, true);
              dv.setUint32(10, 14 + head, true);
              data.set(b.subarray(o, o + head + len), 14);
              let s = '';
              for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000));
              return { url: 'data:image/bmp;base64,' + btoa(s), w, h, up: hh > 0 };   // 【変更 0.277】画像の大きさと下から上の並びか (切り出しに使う)
            };
            // 【変更 0.277】src: 画像の中の元の四角 { x, y, w, h, bottom } (画素)。画像の一部なら、その四角だけを描く (0.276 までは画像の全体)。
            // StretchDIB は下から上の並びの DIB の原点が左下 (bottom)、DibStretchBlt・DibBitBlt は左上 (GDI の StretchDIBits・StretchBlt と同じ)。
            // 裏返し (幅・高さが負) や画像からはみ出す四角は切り出さない
            const blit = (im, x, y, w, h, src) => {
              if (!im || !st.ext) return;
              const x0 = X(x), y0 = Y(y), x1 = X(x + w), y1 = Y(y + h);
              const box = `x="${f2(Math.min(x0, x1))}" y="${f2(Math.min(y0, y1))}" width="${f2(Math.abs(x1 - x0))}" height="${f2(Math.abs(y1 - y0))}" preserveAspectRatio="none"`;
              let cut = null;
              if (src && src.w > 0 && src.h > 0 && src.x >= 0 && src.y >= 0 && src.x + src.w <= im.w && src.y + src.h <= im.h && (src.x || src.y || src.w !== im.w || src.h !== im.h)) {
                cut = [src.x, src.bottom && im.up ? im.h - src.y - src.h : src.y, src.w, src.h];
              }
              if (!cut) parts.push(`<image ${box} href="${im.url}"/>`);
              else parts.push(`<svg ${box} viewBox="${cut.join(' ')}" overflow="hidden"><image width="${im.w}" height="${im.h}" preserveAspectRatio="none" href="${im.url}"/></svg>`);
            };
            const sjis = new TextDecoder('shift_jis'), latin = new TextDecoder('windows-1252');
            const decode = (a) => ((st.font && st.font.cs === 128) ? sjis : latin).decode(a);
            const lead = (c) => st.font && st.font.cs === 128 && ((c >= 0x81 && c <= 0x9f) || (c >= 0xe0 && c <= 0xfc));
            // 【追加 0.276】XML で使えない制御文字 (タブ・改行以外の U+0000〜U+001F と U+007F)。図の SVG は <img> が XML として読むので、
            // 1 字でも入ると図全体が出なかった (コードレビュー_0275 の 2)
            const CTRL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
            const drawText = (x, y, raw, dx) => {
              if (!st.ext || !raw.length) return;
              let s = decode(raw).replace(CTRL, '');
              if (!s.trim()) return;
              const fnt = st.font || { h: 12, w: 400, it: false, esc: 0, name: '' };
              const fs = Math.max(1, Math.abs(fnt.h) * sy() * (fnt.h > 0 ? 0.85 : 1));   // 正の高さは行の高さ (字の大きさはその 8〜9 割ほど)
              const ha = st.align & 6, va = st.align & 24;
              const anchor = ha === 6 ? 'middle' : ha === 2 ? 'end' : 'start';
              const base = va === 24 ? '' : va === 8 ? ' dominant-baseline="text-after-edge"' : ' dominant-baseline="text-before-edge"';
              let xs = f2(X(x));
              if (dx && anchor === 'start') {
                // 1 字ずつの送り (Shift_JIS の 2 バイトの字は 2 つの送りの和)。【変更 0.276】制御文字は位置ごと除く
                const pos = [], chs = []; let cx = x;
                for (let i = 0; i < raw.length; i++) {
                  const two = lead(raw[i]) && i + 1 < raw.length;
                  const ch = decode(raw.subarray(i, i + (two ? 2 : 1)));
                  if (ch.replace(CTRL, '')) { pos.push(f2(X(cx))); chs.push(ch); }
                  cx += dx[i] + (two ? dx[i + 1] : 0); if (two) i++;
                }
                if (pos.length === [...chs.join('')].length) { xs = pos.join(' '); s = chs.join(''); }
              }
              texts.push(s);
              // 文字の傾き (escapement) は、GDI の互換モードでは画面の上で左回り (写像の向きによらない)。0.275 のレビューの 7 で「上下が反転した
              // 写像では向きが逆」としたのは誤りで、このままでよい (0.277 で確かめた)
              const rot = fnt.esc ? ` transform="rotate(${f2(-fnt.esc / 10)} ${f2(X(x))} ${f2(Y(y))})"` : '';
              parts.push(`<text x="${xs}" y="${f2(Y(y))}" font-size="${f2(fs)}"${fnt.name ? ` font-family="${esc(fnt.name)}, serif"` : ''} font-weight="${fnt.w >= 600 ? 'bold' : 'normal'}"${fnt.it ? ' font-style="italic"' : ''} fill="${st.text}" text-anchor="${anchor}"${base}${rot} xml:space="preserve">${esc(s)}</text>`);
            };
            const pts = (p, n) => { const a = []; for (let i = 0; i < n; i++) a.push(f2(X(i16(p + i * 4))) + ',' + f2(Y(i16(p + i * 4 + 2)))); return a.join(' '); };
            const ellipseArc = (p, kind) => {   // Arc (0x817)・Pie (0x81A)・Chord (0x830): yEnd xEnd yStart xStart bottom right top left
              const ye = i16(p + 6), xe = i16(p + 8), ys = i16(p + 10), xs = i16(p + 12), bo = i16(p + 14), ri = i16(p + 16), to = i16(p + 18), le = i16(p + 20);
              const cx = (X(le) + X(ri)) / 2, cy = (Y(to) + Y(bo)) / 2, rx = Math.abs(X(ri) - X(le)) / 2, ry = Math.abs(Y(bo) - Y(to)) / 2;
              if (!(rx > 0 && ry > 0)) return;
              const a0 = Math.atan2((Y(ys) - cy) / ry, (X(xs) - cx) / rx), a1 = Math.atan2((Y(ye) - cy) / ry, (X(xe) - cx) / rx);
              const flip = kx() * ky() < 0;   // 【変更 0.277】ビューポートも入れる   // 左回り (WMF の既定) は、上下が反転していなければ画面でも左回り
              let d = flip ? a1 - a0 : a0 - a1; while (d <= 0) d += 2 * Math.PI;
              const P = (a) => f2(cx + rx * Math.cos(a)) + ',' + f2(cy + ry * Math.sin(a));
              let path = `M${P(a0)} A${f2(rx)},${f2(ry)} 0 ${d > Math.PI ? 1 : 0} ${flip ? 1 : 0} ${P(a1)}`;
              if (kind === 'pie') path += ` L${f2(cx)},${f2(cy)} Z`; else if (kind === 'chord') path += ' Z';
              parts.push(`<path d="${path}"${kind === 'arc' ? ' fill="none"' : fillAttr()}${strokeAttr()}/>`);
            };
            let p = 66, count = 0, eof = false, truncated = false;
            while (p + 6 <= end) {
              const size = u32(p) * 2, fn = u16(p + 4);
              if (size < 6 || p + size > end || ++count > 2000000) return null;
              // 【追加 0.276】描く物は 20 万個まで。超えたらそこまでを出す (手元の WMF は多くて 1 万 7 千命令。コードレビュー_0275 の 3)
              if (parts.length >= 200000) { truncated = true; break; }
              const q = p + 6;   // 引数の先頭 (WMF の引数は多くが後ろから並ぶ)
              const need = (n) => size >= 6 + n;
              if (fn === 0) { eof = true; break; }
              const drawable = !!st.ext;
              switch (fn) {
                case 0x020b: if (need(4)) st.org = [i16(q + 2), i16(q)]; break;   // SetWindowOrg (y, x)
                case 0x020c: if (need(4) && i16(q) && i16(q + 2)) st.ext = [i16(q + 2), i16(q)]; break;   // SetWindowExt
                case 0x020d: if (need(4)) st.vorg = [i16(q + 2), i16(q)]; break;   // 【追加 0.277】SetViewportOrg (y, x)
                case 0x020e: if (need(4) && i16(q) && i16(q + 2)) { st.vext = [i16(q + 2), i16(q)]; if (!vref) vref = st.vext.map(Math.abs); } break;   // 【追加 0.277】SetViewportExt
                case 0x0103: case 0x0104: case 0x0107: case 0x0201: case 0x0102: case 0x0234: case 0x0035: case 0x00f7: case 0x0626: break;   // 写像モード・ROP2・伸縮の仕方・背景色・背景の塗り・パレット・Escape
                case 0x0106: if (need(2)) st.fill = u16(q) === 2 ? 'nonzero' : 'evenodd'; break;
                case 0x012e: if (need(2)) st.align = u16(q); break;
                case 0x0209: if (need(4)) st.text = color(q); break;
                case 0x001e: if (stack.length < 1000) stack.push(JSON.parse(JSON.stringify(st))); break;   // SaveDC (【変更 0.276】1000 段まで。手元の WMF は 2 段まで)
                case 0x0127: if (need(2)) { let k = i16(q); if (k < 0) { while (k++ < 0 && stack.length) st = stack.pop(); } else if (k > 0 && k <= stack.length) { st = stack[k - 1]; stack.length = k - 1; } } break;   // RestoreDC (負は相対、【追加 0.277】正は何段目か)
                case 0x02fa: if (need(10)) put({ t: 'pen', s: u16(q) & 15, w: Math.abs(i16(q + 2)), c: color(q + 6) }); break;
                case 0x02fc: if (need(8)) put({ t: 'brush', s: u16(q), c: color(q + 2) }); break;
                case 0x0142: case 0x01f9: put({ t: 'brush', s: 3, c: '#999999' }); unsupported.add(fn); break;   // 模様のブラシ
                case 0x02fb: if (need(18)) {   // CreateFontIndirect
                  let n = 0; while (n < 32 && q + 18 + n < p + size && b[q + 18 + n]) n++;
                  const raw = b.subarray(q + 18, q + 18 + n);
                  put({ t: 'font', h: i16(q), esc: i16(q + 4), w: i16(q + 8), it: !!b[q + 10], cs: b[q + 13], name: (b[q + 13] === 128 ? sjis : latin).decode(raw).replace(CTRL, '') });   // 【変更 0.276】制御文字を除く
                } break;
                case 0x06ff: case 0x00f8: put({ t: 'other' }); break;   // 領域など (表の番号を埋めるだけ)
                case 0x012d: if (need(2)) { const o = objs[u16(q)]; if (o) { if (o.t === 'pen') st.pen = o; else if (o.t === 'brush') st.brush = o; else if (o.t === 'font') st.font = o; } } break;
                case 0x01f0: if (need(2) && objs[u16(q)]) { objs[u16(q)] = null; freePush(u16(q)); } break;   // DeleteObject (【変更 0.276】空き番号を覚える)
                case 0x0214: if (need(4)) st.pos = [i16(q + 2), i16(q)]; break;   // MoveTo
                case 0x0213: if (need(4) && drawable) { const x = i16(q + 2), y = i16(q); parts.push(`<line x1="${f2(X(st.pos[0]))}" y1="${f2(Y(st.pos[1]))}" x2="${f2(X(x))}" y2="${f2(Y(y))}"${strokeAttr()}/>`); st.pos = [x, y]; } break;
                case 0x0324: case 0x0325: if (need(2) && drawable) {   // Polygon・Polyline
                  const n = i16(q); if (n >= 2 && need(2 + n * 4)) parts.push(fn === 0x0324 ? `<polygon points="${pts(q + 2, n)}"${fillAttr()} fill-rule="${st.fill}"${strokeAttr()}/>` : `<polyline points="${pts(q + 2, n)}" fill="none"${strokeAttr()}/>`);
                } break;
                case 0x0538: if (need(2) && drawable) {   // PolyPolygon
                  const k = u16(q); if (!need(2 + k * 2)) break;
                  let o = q + 2 + k * 2, d = '';
                  for (let i = 0; i < k; i++) { const n = i16(q + 2 + i * 2); if (n < 2 || !need(o - q + n * 4)) { d = ''; break; } d += 'M' + pts(o, n).replace(/ /g, ' L') + 'Z'; o += n * 4; }
                  if (d) parts.push(`<path d="${d}"${fillAttr()} fill-rule="${st.fill}"${strokeAttr()}/>`);
                } break;
                case 0x041b: case 0x0418: case 0x061c: if (need(fn === 0x061c ? 12 : 8) && drawable) {   // Rectangle・Ellipse・RoundRect (bottom right top left)。【変更 0.276】RoundRect は角の高さ・幅の分も確かめる
                  const o = fn === 0x061c ? 4 : 0, bo = Y(i16(q + o)), ri = X(i16(q + o + 2)), to = Y(i16(q + o + 4)), le = X(i16(q + o + 6));
                  const x = Math.min(le, ri), y = Math.min(to, bo), w = Math.abs(ri - le), h = Math.abs(bo - to);
                  if (fn === 0x0418) parts.push(`<ellipse cx="${f2(x + w / 2)}" cy="${f2(y + h / 2)}" rx="${f2(w / 2)}" ry="${f2(h / 2)}"${fillAttr()}${strokeAttr()}/>`);
                  else parts.push(`<rect x="${f2(x)}" y="${f2(y)}" width="${f2(w)}" height="${f2(h)}"${fn === 0x061c ? ` rx="${f2(Math.abs(i16(q + 2) * sx()) / 2)}" ry="${f2(Math.abs(i16(q) * sy()) / 2)}"` : ''}${fillAttr()}${strokeAttr()}/>`);
                } break;
                case 0x0817: if (need(16) && drawable) ellipseArc(q - 6, 'arc'); break;
                case 0x081a: if (need(16) && drawable) ellipseArc(q - 6, 'pie'); break;
                case 0x0830: if (need(16) && drawable) ellipseArc(q - 6, 'chord'); break;
                case 0x041f: if (need(8) && drawable) {   // SetPixel: 色、y、x。1 論理単位の四角
                  const y = i16(q + 4), x = i16(q + 6);
                  parts.push(`<rect x="${f2(Math.min(X(x), X(x + 1)))}" y="${f2(Math.min(Y(y), Y(y + 1)))}" width="${f2(sx())}" height="${f2(sy())}" fill="${color(q)}"/>`);
                } break;
                case 0x0521: if (need(2) && drawable) {   // TextOut: 字数、文字列 (偶数に詰める)、y、x
                  const n = i16(q), o = q + 2 + ((n + 1) & ~1);
                  if (n > 0 && need(2 + ((n + 1) & ~1) + 4)) drawText(i16(o + 2), i16(o), b.subarray(q + 2, q + 2 + n), null);
                } break;
                case 0x0a32: if (need(8) && drawable) {   // ExtTextOut: y、x、字数、選択肢、(四角)、文字列、(送り)
                  const y = i16(q), x = i16(q + 2), n = i16(q + 4), opt = u16(q + 6);
                  let o = q + 8 + (opt & 6 ? 8 : 0);
                  if (n <= 0 || o + n > p + size) break;
                  const raw = b.subarray(o, o + n);
                  o += (n + 1) & ~1;
                  let dx = null;
                  if (o + n * 2 <= p + size) { dx = []; for (let i = 0; i < n; i++) dx.push(i16(o + i * 2)); }
                  drawText(x, y, raw, dx);
                } break;
                case 0x0b41: if (drawable && size > 26 + 40) {   // DibStretchBlt (ビットマップ付き)
                  blit(dibUrl(q + 20, p + size), i16(q + 18), i16(q + 16), i16(q + 14), i16(q + 12), { x: i16(q + 10), y: i16(q + 8), w: i16(q + 6), h: i16(q + 4) });
                } break;
                case 0x0f43: if (drawable && size > 28 + 40) {   // StretchDIB
                  blit(dibUrl(q + 22, p + size), i16(q + 20), i16(q + 18), i16(q + 16), i16(q + 14), { x: i16(q + 12), y: i16(q + 10), w: i16(q + 8), h: i16(q + 6), bottom: true });
                } break;
                case 0x0940: if (drawable && size > 22 + 40) {   // DibBitBlt (ビットマップ付き)
                  blit(dibUrl(q + 16, p + size), i16(q + 14), i16(q + 12), i16(q + 10), i16(q + 8), { x: i16(q + 6), y: i16(q + 4), w: i16(q + 10), h: i16(q + 8) });
                } break;
                case 0x0416: case 0x0415: case 0x0220: case 0x012c: unsupported.add(fn); break;   // クリップは描き方に入れない (近似)
                default: unsupported.add(fn);
              }
              p += size;
            }
            if ((!eof && !truncated) || !parts.length) return null;
            const wPx = extW / 100 * 96 / 25.4, hPx = extH / 100 * 96 / 25.4;
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${extW} ${extH}" width="${f2(wPx)}" height="${f2(hPx)}" preserveAspectRatio="none" overflow="hidden">${parts.join('')}</svg>`;
            return { format: 'wmf', width: wPx, height: hPx, texts, svg, unsupportedRecords: [...unsupported].map(n => '0x' + n.toString(16)), approximate: true, truncated: truncated || full };   // 【変更 0.276】truncated
          }
          return { parse, fragments, paragraphs, layoutBoxes, textOf, blank, embeddedJpeg, embeddedImage, embeddedDib, snapshot32, gciSvg, linkAnchors, parseEmbeddedPress, wmfSvg };   // 【変更 0.262】embeddedDib (0.268 snapshot32、0.270 gciSvg、0.275 wmfSvg)
        })();
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.260】一太郎文書の書式 (一太郎文書ファイル解析フォルダの jtd_ezpz.js を移した)
        //
        // 移植元: ezpzfile/ezpzfile-jtd (https://github.com/ezpzfile/ezpzfile-jtd) の
        //   engine/crates/ezpzjtd-core/src/{ssmg,text,style,doc,page}.rs と形式資料 docs/spec/JTD-FORMAT.md。
        //   Copyright (c) 2026 EZPZ File (https://ezpzfile.com) — MIT License (許諾の全文はファイルの末尾の注釈)。
        // 読むもの:
        //   1. /DocumentText のブロック格納庫 (SsmgV.01) を、末尾のディレクトリにしたがって正しい順に組み立て直す
        //      (大きい文書の QLSTV.01 のピース分割も)。normalize は Jtd.parse にそのまま渡せる一続きの形を返す
        //   2. 文字の書式 (本文の後ろの書式イベント列): 太字・斜体・大きさ・下線・色・傍点
        //   3. 段落の書式 (行ヘッダ 0x0010 の TLV): 揃え・字下げ、罫線の行 (0x8F) とセル (0x0030) から表の列の位置
        //   4. 用紙・余白・字数・行数 (/DocumentViewStyles)
        // 書き方は jtd_ezpz.js と比べやすいように、なるべくそのまま写した (フォント表と HTML の出力は使わないので外した)。
        // -------------------------------------------------------------------------------------------------
        const JtdX = (() => {
          const be32 = (b, o) => (o + 4 <= b.length ? ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0 : null);
          const be16 = (b, o) => (o + 2 <= b.length ? (b[o] << 8) | b[o + 1] : null);
          const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
          function toUnits(b) {
            const n = b.length >> 1, u = new Uint16Array(n);
            for (let i = 0; i < n; i++) u[i] = (b[2 * i] << 8) | b[2 * i + 1];
            return u;
          }
          function concat(parts) {
            let n = 0;
            for (const p of parts) n += p.length;
            const out = new Uint8Array(n);
            let o = 0;
            for (const p of parts) { out.set(p, o); o += p.length; }
            return out;
          }
          // ---- 1. SsmgV.01 (整数はビッグエンディアン)
          //   "SsmgV.01" | u32 サブ数 | u32 ブロックサイズ(256) | u32 ブロック数 | ブロック…
          //   ディレクトリ: サブごとに u32 番号 | u32 0 | u32 バイト長 | u32 n | u32 n | u32 ブロック番号×n。形が合わなければ null
          function substreams(b) {
            if (b.length < 20 || ascii(b, 0, 8) !== 'SsmgV.01') return null;
            const subCount = be32(b, 8), blockSize = be32(b, 12), blockCount = be32(b, 16);
            if (!blockSize || !subCount || subCount > 4096) return null;
            const dir = 20 + blockSize * blockCount;
            if (dir > b.length) return null;
            // 【変更 0.280】宣言の長さだけを先に確保して、要る分だけ写す (コードレビュー_0279 の Codex R1)。
            // 0.279 までは、指されたブロックを全部つないでから切っていたので、同じブロックを何度も指す細工した文書で、
            // 入力の何千倍もの大きさを確保しにいった。宣言の長さがブロックの合計を超える・範囲外のブロックを指す・
            // 足りない・全体で入力の 8 倍 (少なくとも 1 MB) を超えるものは、ブロック格納庫として読まない (null。
            // normalize は元のバイト列を返し、0.259 までと同じ読み方になる)
            const out = [];
            const limit = Math.max(b.length * 8, 1 << 20);
            let total = 0;
            let o = dir;
            for (let s = 0; s < subCount; s++) {
              const len = be32(b, o + 8), n = be32(b, o + 12);
              if (len === null || n === null || o + 20 + n * 4 > b.length) return null;
              if (len > n * blockSize) return null;
              total += len;
              if (total > limit) return null;
              const buf = new Uint8Array(len);
              let w = 0;
              for (let k = 0; k < n && w < len; k++) {
                const id = be32(b, o + 20 + k * 4);
                if (id >= blockCount) return null;
                const st = 20 + id * blockSize;
                const part = b.subarray(st, Math.min(st + blockSize, st + (len - w), b.length));
                buf.set(part, w);
                w += part.length;
              }
              if (w < len) return null;
              out.push(buf);
              o += 20 + n * 4;
            }
            return out;
          }
          // 本文のピース [{ units, style }]。サブストリーム 0 が TextV.01 なら 1 ピース、QLSTV.01 ならピースの一覧
          function pieces(b) {
            const subs = substreams(b);
            if (!subs || !subs.length) return null;
            const head = subs[0];
            const piece = (d, n) => {
              const end = Math.min(n * 2, d.length & ~1);
              return { units: toUnits(d.subarray(0, end)), style: d.subarray(end) };
            };
            if (head.length >= 12 && ascii(head, 0, 8) === 'TextV.01') return [piece(head.subarray(12), be32(head, 8))];
            if (head.length >= 12 && ascii(head, 0, 8) === 'QLSTV.01') {
              const count = be32(head, 8), out = [];
              // 【追加 0.280】同じサブストリームを何度も指しても、本文の合計は入力の 8 倍 (少なくとも 1 MB) まで (Codex R1)
              const limit = Math.max(b.length * 8, 1 << 20);
              let total = 0;
              for (let k = 0; k < count; k++) {
                const n = be32(head, 12 + k * 8), si = be32(head, 16 + k * 8);
                if (n === null || si === null || !subs[si]) break;
                total += Math.min(n * 2, subs[si].length);
                if (total > limit) return null;
                out.push(piece(subs[si], n));
              }
              return out;
            }
            return null;
          }
          function documentUnits(b) {
            const ps = pieces(b);
            if (!ps) return null;
            let total = 0;
            for (const p of ps) total += p.units.length;
            const units = new Uint16Array(total);
            let o = 0;
            for (const p of ps) { units.set(p.units, o); o += p.units.length; }
            return { units, pieces: ps };
          }
          // Jtd.parse にそのまま渡せる一続きの DocumentText (ヘッダ 20 バイト + "TextV.01" + u32 字数 + 本文 + 書式列)。
          // ブロック格納庫として読めないときは元のバイト列を返す (0.259 までと同じ読み方になる)
          function normalize(b) {
            const d = documentUnits(b);
            if (!d) return b;
            const n = d.units.length;
            const style = d.pieces.length === 1 ? d.pieces[0].style : new Uint8Array(0);
            const out = new Uint8Array(32 + n * 2);
            const blocks = Math.ceil((12 + n * 2 + style.length) / 256);
            out.set([0x53, 0x73, 0x6d, 0x67, 0x56, 0x2e, 0x30, 0x31, 0, 0, 0, 1, 0, 0, 1, 0], 0);
            out[16] = (blocks >>> 24) & 255; out[17] = (blocks >>> 16) & 255; out[18] = (blocks >>> 8) & 255; out[19] = blocks & 255;
            out.set([0x54, 0x65, 0x78, 0x74, 0x56, 0x2e, 0x30, 0x31], 20);
            out[28] = (n >>> 24) & 255; out[29] = (n >>> 16) & 255; out[30] = (n >>> 8) & 255; out[31] = n & 255;
            for (let i = 0; i < n; i++) { out[32 + 2 * i] = d.units[i] >> 8; out[33 + 2 * i] = d.units[i] & 255; }
            return style.length ? concat([out, style]) : out;
          }
          // ---- 2. 文字の書式。書式イベント列 (00 n = n 字そのまま、FE (id len 値)* FF 00 = 1 字分の変更) → [{ start, len, raw }]
          const ATTR_ON = 0x80000000, ATTR_UNDERLINE = 0x10, ATTR_BASELINE = 0x1000;
          function styleSpans(b, unitCount, offset) {
            const spans = [];
            let state = new Map(), pos = 0;
            const push = (n) => {
              if (n <= 0) return;
              const last = spans[spans.length - 1];
              if (last && last.raw === state && last.start + last.len === offset + pos) last.len += n;
              else spans.push({ start: offset + pos, len: n, raw: state });
              pos += n;
            };
            let i = 0;
            outer: while (i < b.length) {
              const c = b[i];
              if (c === 0x00) {
                const n = be32(b, i + 1);
                if (n === null) break;
                push(n);
                i += 5;
              } else if (c === 0xfe) {
                i++;
                const next = new Map(state);
                while (i + 1 < b.length && b[i] !== 0xff) {
                  const id = b[i], len = b[i + 1];
                  if (i + 2 + len > b.length) break outer;
                  let v = 0;
                  for (let k = 0; k < len; k++) v = ((v << 8) | b[i + 2 + k]) >>> 0;
                  next.set(id, v);
                  i += 2 + len;
                }
                if (b[i] !== 0xff || b[i + 1] !== 0x00) break;
                i += 2;
                state = next;
                push(1);
              } else break;
            }
            if (pos < unitCount) push(unitCount - pos);
            return spans;
          }
          function styleMap(spans) {
            return function at(unit) {
              let lo = 0, hi = spans.length;
              while (lo < hi) {
                const m = (lo + hi) >> 1;
                if (spans[m].start + spans[m].len <= unit) lo = m + 1;
                else hi = m;
              }
              const s = spans[lo];
              return s && s.start <= unit ? s.raw : null;
            };
          }
          const flagOn = (flags, shift) => (flags & ATTR_ON) !== 0 && ((flags >>> shift) & 3) % 3 !== 0;
          // 生の書式 → 見た目。id 20 の最上位ビットが立っていないと 2〜19 は無効。id 2 = 大きさ (1/100 mm)、13 = 下線、15 = 色 (BBGGRR)
          function charStyle(raw) {
            const s = {};
            if (!raw) return s;
            const flags = raw.get(20) || 0;
            const on = (flags & ATTR_ON) !== 0;
            const g = (k) => (on && raw.has(k) ? raw.get(k) : null);
            if (flagOn(flags, 26)) s.bold = true;
            if (flagOn(flags, 28)) s.italic = true;
            const size = g(2);
            if (size > 0) s.sizePt = Math.round((size / 35.2778) * 2) / 2;
            const font = g(3);   // 【追加 0.261】書体の番号 (/Font の項目の番号)
            if (font !== null && font !== 0xffff) s.font = font;
            const ul = g(13);
            if (ul > 0 && ul !== 0xffff && flags & ATTR_UNDERLINE) s.underline = ul;
            const col = g(15);
            if (col !== null && col !== 0xffffffff && col !== 0) {
              const hex = (v) => v.toString(16).padStart(2, '0');
              s.color = '#' + hex(col & 255) + hex((col >>> 8) & 255) + hex((col >>> 16) & 255);
            }
            const bl = g(19);
            if (bl !== null && flags & ATTR_BASELINE) {
              const v = bl & 0x8000 ? (bl & 0xffff) - 0x10000 : bl & 0xffff;
              if (v) s.baseline = v;
            }
            if (flags & ATTR_ON && ((flags >>> 24) & 3) >= 2) s.emphasis = ((flags >>> 24) & 3) === 2 ? 'over' : 'under';
            return s;
          }
          const sameLook = (a, b) => a.bold === b.bold && a.italic === b.italic && a.sizePt === b.sizePt && a.underline === b.underline &&
            a.color === b.color && a.baseline === b.baseline && a.emphasis === b.emphasis && a.font === b.font;   // 【変更 0.261】書体も
          // ---- 3. 本文の分解。制御コード 001F 開始 / 000A 段落 / 000E 罫線の行の終わり / 000C 改ページ
          //   レコード: 001C class len … len 0000 class 001F (長さとクラスが末尾にもう一度ある)
          const REC = 0x1c, TEXT_START = 0x1f, INLINE_TEXT = 0x1d, INLINE_END = 0x1e;
          const PARA_END = 0x0a, PAGE_BREAK = 0x0c, ROW_END = 0x0e;
          const isControl = (u) => u < 0x20 || (u >= 0x7f && u <= 0x9f);
          const isTextControl = (u) => u === 0x09;
          function utf16(u, a, b) {
            let s = '';
            for (let i = a; i < b; i += 4096) s += String.fromCharCode.apply(null, u.subarray(i, Math.min(b, i + 4096)));
            return s;
          }
          function tokenize(u) {
            const out = [];
            let i = 0;
            while (i < u.length) {
              const w = u[i];
              if (w === REC && i + 2 < u.length) {
                const cls = u[i + 1], len = u[i + 2];
                if (cls === 0x0001 && len >= 3 && i + len <= u.length && u[i + len - 1] === INLINE_TEXT) {
                  const ts = i + len;
                  let k = ts;
                  while (k < u.length && u[k] !== INLINE_END && u[k] !== REC) k++;
                  const tok = { kind: 'inline', start: i, textStart: ts, a: u[i + 4] || 0, b: u[i + 5] || 0, text: utf16(u, ts, k) };
                  if (k < u.length && u[k] === INLINE_END) {
                    const flen = u[k + 1] || 0;
                    i = flen >= 2 && k + flen <= u.length && u[k + flen - 1] === TEXT_START ? k + flen : k + 1;
                  } else i = k;
                  tok.end = i;
                  out.push(tok);
                  continue;
                }
                if (len >= 7 && i + len <= u.length && u[i + len - 1] === TEXT_START && u[i + len - 2] === cls && u[i + len - 4] === len) {
                  out.push({ kind: 'record', start: i, end: i + len, cls, payload: u.subarray(i + 3, i + len - 4) });
                  i += len;
                  continue;
                }
              }
              if (isControl(w) && !isTextControl(w)) {
                if (w !== TEXT_START) out.push({ kind: 'ctrl', start: i, code: w });
                i++;
                continue;
              }
              const s = i;
              while (i < u.length && (!isControl(u[i]) || isTextControl(u[i]))) i++;
              out.push({ kind: 'text', start: s, text: utf16(u, s, i) });
            }
            return out;
          }
          // 行ヘッダ (class 0x0010) の TLV。0x24 揃え (0 左 / 1 中央 / 2 右)、0x26 字下げ、0x20 改行幅、0x8F 罫線
          function paraTlv(p) {
            const out = [];
            let j = 1;
            while (j + 1 < p.length) {
              const tag = p[j];
              if (tag === 0xffff) break;
              const n = p[j + 1];
              out.push({ tag, at: j + 2, values: Array.from(p.subarray(j + 2, Math.min(j + 2 + n, p.length))) });   // 【変更 0.261】at: 値の位置 (行ヘッダの中身の中)
              j += 2 + n;
            }
            return out;
          }
          // インラインの種類: 001C 0001 0007 0000 a b 001D
          const inlineKind = (a, b) => b === 0x82 ? 'ruby' : (a === 1 && b === 0) ? 'hidden' : 'visible';
          const s16 = (v) => (v & 0x8000 ? v - 0x10000 : v);
          function indentFromTlv(v) {
            if (v.length < 5) return null;
            const i = { mm: v[0] === 1, left: s16(v[1]), right: s16(v[2]), firstLeft: s16(v[3]), firstRight: s16(v[4]) };
            return i.left || i.right || i.firstLeft || i.firstRight ? i : null;
          }
          // 罫線 TLV 0x8F: [幅, 0, x0] のあと 4 語 (style, a, b, dist)、最後だけ 2 語 (style, dist) のことがある
          function parseRules(v) {
            const x0 = v[2] || 0, rules = [];
            let i = 3;
            while (i + 1 < v.length) {
              if (i + 3 < v.length) { rules.push({ style: v[i], a: v[i + 1], b: v[i + 2], dist: v[i + 3] }); i += 4; }
              else { rules.push({ style: v[i], a: 0, b: 0, dist: v[i + 1] }); i += 2; }
            }
            return { x0, rules };
          }
          const ruled = (row) => row.rules.some((r) => r.style >= 0x10 && r.style & 3);
          // 【追加 0.261】改行幅 (行ヘッダの TLV 0x20): (種類, 値, …)。行から次の行までの距離。
          //   1: 0、2: 1/2、3: 1/3、4: 1/4、5: 2/3、6: 3/4、7: ルビ (標準のまま)、8: 値 × 1/100 mm、9: 標準 × 値 / 1000
          const feedFromTlv = (v) => (v[0] >= 1 && v[0] <= 9 ? { kind: v[0], value: v[1] || 0 } : null);
          // 【追加 0.261】罫線の線種 (仕様 §4.3)。罫線の項目の 1 語目 (style) と 3 語目 (b) の文字の書式に入っている:
          //   id 1 縦罫の上半分、2 下半分、3 行の中央の横罫、8 行の下の横罫。2〜16 のほかは種類 1 (細線)。
          //   v0 は TLV の値の先頭の本文の位置 (ezpzfile-jtd の doc.rs の rule_kinds)
          function ruleKinds(at, v0, n) {
            const get = (u, id) => { const m = at(u), k = m && m.get(id); return k >= 2 && k <= 16 ? k : 0; };
            const out = [];
            for (let i = 3; i + 1 < n;) {
              const full = i + 3 < n, u = v0 + i;
              out.push({
                up: get(u, 1), down: get(u, 2), mid: get(u, 3), below: get(u, 8),
                nextMid: full ? get(u + 2, 3) : 0, nextBelow: full ? get(u + 2, 8) : 0, bUp: full ? get(u + 2, 1) : 0, bDown: full ? get(u + 2, 2) : 0
              });
              i += full ? 4 : 2;
            }
            return out;
          }
          // 【追加 0.261】罫線の行が引く線 (格子の単位。罫線の中心)。ezpzfile-jtd の doc.rs の Row::lines を移した。
          //   項目の中心は x0 + 1 から始まり、次の項目は a + dist + 2 先。style の 0x10/0x20 は縦罫 (0x01 上半分、0x02 下半分)、
          //   0x04 行の中央の横罫、0x08 行の下の横罫。a はこの項目から右へ a + 1 だけ引く横罫、b は次の項目までの横罫
          //   (b に 0x10/0x20 があるときは、この項目の横罫の右端 (中心 + a + 1) の縦罫)。
          //   返り値: { verticals: [[x, 上半分, 下半分, 上の線種, 下の線種]], below: [[x1, x2, 線種]], middle: [[x1, x2, 線種]] } か null
          function rowLines(x0, rules, kinds) {
            const out = { verticals: [], below: [], middle: [] };
            const none = { up: 0, down: 0, mid: 0, below: 0, nextMid: 0, nextBelow: 0, bUp: 0, bDown: 0 };
            let c = x0 + 1;
            rules.forEach((r, i) => {
              const k = (kinds && kinds[i]) || none;
              const next = c + r.a + r.dist + 2;
              const v = r.style >= 0x10 ? r.style & 3 : 0;
              if (v) out.verticals.push([c, !!(v & 1), !!(v & 2), k.up, k.down]);
              if (r.b >= 0x10 && r.b & 3) out.verticals.push([c + r.a + 1, !!(r.b & 1), !!(r.b & 2), k.bUp, k.bDown]);
              const own = r.style & 12, toNext = r.b & 12;
              const push = (bits, x1, x2, km, kb) => {
                if (x2 <= x1) return;
                if (bits & 8) out.below.push([x1, x2, kb]);
                if (bits & 4) out.middle.push([x1, x2, km]);
              };
              if (own && r.a > 0) push(own, c, c + r.a + 1, k.mid, k.below);
              if (toNext) push(toNext, c, next, k.nextMid, k.nextBelow);
              else if (own && r.a === 0) push(own, c, next, k.mid, k.below);
              c = next;
            });
            return out.verticals.length || out.below.length || out.middle.length ? out : null;
          }
          // ブロック: { type: 'paragraph', align, indent, pageBreakBefore, runs: [{ text, style, ruby, inline, anchor? }] }
          //           { type: 'table', width, rows: [{ x0, rules, ruled, cells: [{ left, right, paragraphs }] }] }
          // run の anchor は本文の U+0002 (図・枠の目印) の通し番号
          function buildBlocks(units, at) {
            const tokens = tokenize(units);
            const blocks = [];
            const newPara = () => ({ type: 'paragraph', align: 'left', indent: null, feed: null, pageBreakBefore: false, runs: [] });   // 【変更 0.261】feed: 改行幅
            let para = newPara();
            let align = 'left', indent = null, feed = null, paraAlign = null, paraFmt = null;
            let table = null, row = null, pageBreak = false, anchors = 0;
            // 【追加 0.262】タブの間隔 (mm)。行ヘッダの TLV 0x2A = [単位 (1 = 1/100 mm), 個数, (種類, 位置) × 個数]。
            // 位置は本文の左端から。文書F で一太郎の PDF と突き合わせ、0x2A の無い行も最初のタブ位置の倍数にそろっていたので、
            // 文書の中で最初に見つかった一覧の 1 つ目の位置を間隔として使う (一太郎文書ファイル解析フォルダの 解析_タブ位置.md)
            let tabMm = null;
            const styleAt = (i) => charStyle(at(i));
            function pushText(start, s) {
              let k = 0;
              for (const ch of s) {
                const st = styleAt(start + k);
                const last = para.runs[para.runs.length - 1];
                if (last && !last.inline && !last.ruby && sameLook(last.style, st)) last.text += ch;
                else para.runs.push({ text: ch, style: st, ruby: null, inline: false });
                k += ch.length;
              }
            }
            const resetLineState = () => { align = 'left'; indent = null; feed = null; };
            // 【追加 0.280】表を作るときに、その前の明示改ページを表に持たせる (コードレビュー_0279 の Codex R3)。
            // 0.279 までは改ページを表の外の段落に付けるときにしか使わなかったので、表の直前の改ページが表の後の段落へ移っていた
            const newTable = () => {
              const t = { type: 'table', width: 0, rows: [], pageBreakBefore: pageBreak };
              pageBreak = false;
              return t;
            };
            function pushTable(t) {
              if (!t.rows.length) { if (t.pageBreakBefore) pageBreak = true; return; }   // 【追加 0.280】空の表なら改ページを次へ
              // 1 列だけの「表」は罫線の枠の中の普通の行。段落に戻す
              if (t.rows.every((r) => r.cells.length <= 1)) {
                const from = blocks.length;
                for (const r of t.rows)
                  for (const c of r.cells) {
                    // 【変更 0.261】行の改行幅と罫線 (rule) を段落に移す。罫線は行の最初の段落に引く
                    if (!c.paragraphs.length) blocks.push(Object.assign(newPara(), { boxed: r.ruled, feed: r.feed, rule: r }));
                    c.paragraphs.forEach((p, k) => blocks.push(Object.assign(p, { boxed: r.ruled, feed: p.feed || r.feed, rule: k ? null : r })));
                  }
                // 【追加 0.280】表の改ページは、戻した最初の段落に付ける
                if (t.pageBreakBefore) { if (blocks.length > from) blocks[from].pageBreakBefore = true; else pageBreak = true; }
                return;
              }
              blocks.push(t);
            }
            function closeTable() {
              if (row) {
                if (row.cells.length) (table = table || newTable()).rows.push(row);
                row = null;
              }
              if (table) pushTable(table);
              table = null;
            }
            function flushPara(force) {
              if (!force && !para.runs.length) return;
              const p = para;
              para = newPara();
              p.align = paraAlign !== null ? paraAlign : align;
              paraAlign = null;
              [p.indent, p.feed] = paraFmt || [indent, feed];   // 【変更 0.261】改行幅も
              paraFmt = null;
              if (row) {
                p.indent = p.feed = null;   // 行ヘッダはその行 (表の行) のもの
                const cell = row.cells[row.cells.length - 1];
                if (cell) { cell.paragraphs.push(p); return; }
              }
              if (table) closeTable();
              p.pageBreakBefore = pageBreak;
              pageBreak = false;
              blocks.push(p);
            }
            function closeRow() {
              flushPara(false);
              if (row) {
                if (row.cells.length) (table = table || newTable()).rows.push(row);
                row = null;
              }
            }
            for (const t of tokens) {
              if (t.kind === 'record' && t.cls === 0x0010) {
                let a = 'left', ind = null, fd = null, rowSpec = null, rr = null, kinds = null;
                for (const { tag, at: va, values } of paraTlv(t.payload)) {
                  if (tag === 0x20) fd = feedFromTlv(values);   // 【追加 0.261】改行幅
                  else if (tag === 0x26) ind = indentFromTlv(values);
                  else if (tag === 0x24) a = ['left', 'center', 'right'][values[0] || 0] || 'other';
                  else if (tag === 0x8f) { rowSpec = values[0]; rr = parseRules(values); kinds = ruleKinds(at, t.start + 3 + va, values.length); }   // 【変更 0.261】線種も
                  else if (tag === 0x2a && tabMm === null && values[0] === 1 && values[1] > 0 && values[3] > 0) tabMm = values[3] / 100;   // 【追加 0.262】タブ位置
                }
                if (rowSpec === null && !row && para.runs.length) {
                  // 行の途中の行ヘッダ: 段落は続き、新しい状態は次の行から
                  if (paraAlign === null) paraAlign = align;
                  if (paraFmt === null) paraFmt = [indent, feed];
                  align = a;
                  indent = ind;
                  feed = fd;
                  continue;
                }
                flushPara(false);
                if (rowSpec !== null) {
                  closeRow();
                  table = table || newTable();
                  table.width = Math.max(table.width, rowSpec);
                  row = { cells: [], x0: rr.x0, rules: rr.rules, width: rowSpec, feed: fd };   // 【変更 0.261】width・feed・lines
                  row.ruled = ruled(row);
                  row.lines = rowLines(rr.x0, rr.rules, kinds);
                } else if (!row && table) closeTable();
                align = a;
                indent = ind;
                feed = fd;
              } else if (t.kind === 'record' && t.cls === 0x0030) {
                flushPara(false);
                row = row || { cells: [], x0: 0, rules: [], ruled: false, feed: null, lines: null };
                row.cells.push({ left: t.payload[1] || 0, right: t.payload[2] || 0, paragraphs: [] });
              } else if (t.kind === 'record' && t.cls === 0x0020) {
                closeRow();
                closeTable();
              } else if (t.kind === 'text') {
                pushText(t.start, t.text);
              } else if (t.kind === 'inline') {
                const kind = inlineKind(t.a, t.b);
                if (kind === 'visible') {
                  t.text.split('\x02').forEach((part, j) => {
                    if (j > 0) para.runs.push({ text: '', style: {}, ruby: null, inline: true, anchor: anchors++ });
                    const text = part.replace(/[\x00-\x08\x0a-\x1f]/g, '');
                    if (text) para.runs.push({ text, style: styleAt(t.textStart), ruby: null, inline: true });
                  });
                } else if (kind === 'ruby') {
                  const last = para.runs[para.runs.length - 1];
                  if (last && last.anchor === undefined) last.ruby = t.text;
                }
              } else if (t.kind === 'ctrl') {
                if (t.code === PARA_END) {
                  const hasCell = row ? row.cells.length > 0 : true;
                  const nextHasHeader = paraAlign !== null || paraFmt !== null;
                  flushPara(hasCell);
                  if (!row && !nextHasHeader) resetLineState();   // 行ヘッダはその段落だけに効く
                } else if (t.code === ROW_END) {
                  closeRow();
                  resetLineState();
                } else if (t.code === PAGE_BREAK) {
                  flushPara(false);
                  if (!row) { closeTable(); pageBreak = true; }
                } else if (t.code === 0x0000) {
                  closeRow();
                  closeTable();
                }
              }
            }
            flushPara(false);
            closeRow();
            closeTable();
            const isEmpty = (p) => p.runs.every((r) => !r.text && r.anchor === undefined);
            while (blocks.length > 1 && blocks[blocks.length - 1].type === 'paragraph' && isEmpty(blocks[blocks.length - 1])) blocks.pop();
            if (!blocks.length) blocks.push(newPara());
            blocks.tabMm = tabMm;   // 【追加 0.262】
            return blocks;
          }
          // /DocumentText → ブロック列。ブロック格納庫として読めなければ null
          function parseBlocks(dt) {
            const d = documentUnits(dt);
            if (!d) return null;
            const spans = [];
            let off = 0;
            for (const p of d.pieces) {
              for (const s of styleSpans(p.style, p.units.length, off)) spans.push(s);
              off += p.units.length;
            }
            return buildBlocks(d.units, styleMap(spans));
          }
          // ---- 4. 用紙。/DocumentViewStyles → { paperMm: [幅, 高さ], marginsMm: [上, 下, 左, 右], charsPerLine, linesPerPage, fontPt, vertical }
          //   レコード 1001 用紙・1002 余白・100B 字数・100D 行数・1006 文字の大きさ。既定値と違う項目だけがマスク付きで入っている
          function pageSetup(b) {
            if (!b || b.length < 10 || b[0] !== 0 || b[1] !== 1 || b[2] !== 0 || b[3] !== 2 || b[4] !== 0x10 || b[5] !== 0) return null;
            const end = Math.min(10 + be32(b, 6), b.length);
            const recs = [];
            for (let i = 10; i + 4 <= end;) {
              const tag = be16(b, i), len = be16(b, i + 2);
              recs.push([tag, b.subarray(i + 4, Math.min(i + 4 + len, end))]);
              i += 4 + len;
            }
            if (!recs.length) return null;
            // マスク 1 バイト + 立っているビットの値 (ビット順)。大きさの分からないビットがあれば読むのをやめる
            const group = (p, at, sizes) => {
              if (at >= p.length) return null;
              const mask = p[at];
              let i = at + 1;
              const f = [];
              for (let bit = 0; bit < 8; bit++) {
                if (!(mask & (1 << bit))) continue;
                const sz = sizes[bit];
                if (sz === 1) f[bit] = p[i];
                else if (sz === 2) f[bit] = be16(p, i);
                else if (sz === 4) f[bit] = be32(p, i);
                else return null;
                if (f[bit] === undefined || f[bit] === null) return null;
                i += sz;
              }
              return { f, next: i };
            };
            const s = { paper: [21000, 29700], margins: [3000, 3000, 3000, 3000], halfChars: 80, lines: 40, font: 370, vertical: false };
            for (const [tag, p] of recs) {
              if (tag === 0x1001) {
                const g = group(p, 0, [0, 4, 4, 1, 0, 1, 1, 0]);
                // 【変更 0.273】幅 (ビット 1)・高さ (ビット 2) は、既定 (A4 縦 210 × 297 mm) と違う方だけが入っている。
                // A3 横 (420 × 297 mm) は幅だけ。0.272 までは両方そろっていないと A4 縦にしていた
                if (g) { if (g.f[1] != null) s.paper[0] = g.f[1]; if (g.f[2] != null) s.paper[1] = g.f[2]; }
              } else if (tag === 0x1002) {
                const g1 = group(p, 0, [0, 0, 0, 0, 2, 0, 0, 2]);
                const g2 = g1 && group(p, g1.next, [1, 0, 0, 2, 2, 2, 2, 2]);
                if (g2) {
                  for (let k = 0; k < 4; k++) if (g2.f[3 + k] != null) s.margins[k] = g2.f[3 + k];
                  if (g2.f[7] != null) s.colGap = g2.f[7];   // 【追加 0.273】段の間 (1/100 mm)
                  // 【変更 0.273】3 つ目のマスク: ビット 0 = 開始ページ番号 (符号付き 32 ビット)、ビット 1 = 段数 − 1、ビット 2 = 不明 (1 バイト)、
                  // ビット 4 = 縦書き。一太郎文書ファイル解析フォルダの 解析_用紙と段組とページ番号の開始.md
                  const m = p[g2.next];
                  if (m !== undefined && !(m & 0x08)) {
                    let i = g2.next + 1;
                    if (m & 1) { const v = be32(p, i); if (v !== null) s.pageStart = v | 0; i += 4; }
                    if (m & 2) { if (p[i] >= 1 && p[i] <= 3) s.columns = p[i] + 1; i += 1; }
                    if (m & 4) i += 1;
                    if (m & 0x10) s.vertical = p[i] === 1;
                  }
                }
              } else if (tag === 0x100b) {
                const g = group(p, 0, [1, 2, 1, 0, 1, 0, 1, 2]);
                if (g && g.f[7] > 0) s.halfChars = g.f[7];
              } else if (tag === 0x100d) {
                // 【変更 0.261】行数はビット 1 の u16。ビット 5 の後ろに可変長の一覧が続く文書がある (復命書 2 件: 22 00 38 08 …) ので、
                // ビット 0・1 だけを読む (jtd_ezpz.js の 0.260 の後の修正)。0.260 は読めずに既定の 40 行にしていた
                if (p.length && p[0] & 2) {
                  const v = be16(p, p[0] & 1 ? 2 : 1);
                  if (v > 0) s.lines = v;
                }
              } else if (tag === 0x1006 && p.length && p[0] & 1) {
                const v = be32(p, 1);
                if (v > 0) s.font = v;
              } else if (tag === 0x3106 && p.length >= 3) {
                // 【追加 0.267】ページ番号。03 00 の後にマスク: bit0 u8 = 出す (1)、bit1 u8 = 揃え (推測)、bit3 u16 = 用紙の下端からの距離 1/100 mm。
                // 一太郎文書ファイル解析フォルダの 解析_ページ番号.md (sample のページ番号の出る 3 文書だけが 03 00 09 01 07 08)
                const g = group(p, 2, [1, 1, 0, 2, 0, 0, 0, 0]);
                if (g && g.f[0] === 1) s.pageNumber = { bottomMm: g.f[3] > 0 ? g.f[3] / 100 : 18, format: '- ? -', start: 1 };
              }
            }
            const mm = (v) => v / 100;
            let [w, h] = s.paper.map(mm);
            if (!(w >= 50 && w <= 1500 && h >= 50 && h <= 1500)) [w, h] = [210, 297];
            let [t, bo, l, r] = s.margins.map(mm);
            const ok = (a, z, total) => a >= 0 && z >= 0 && a + z < total * 0.9;
            if (!ok(t, bo, h)) [t, bo] = [30, 30];
            if (!ok(l, r, w)) [l, r] = [30, 30];
            const pt = Math.round((s.font / 35.2778) * 2) / 2;
            // 【追加 0.273】段組。段の幅 = (本文の幅 − 段の間 × (段数 − 1)) ÷ 段数。段の間の記録が無いときは 2 字分 (推測)。
            // 段の幅が 20 mm に満たないときは段組にしない
            const fontPt = pt >= 4 && pt <= 100 ? pt : 10.5;
            let columns = s.columns || 1, colGapMm = s.colGap != null ? s.colGap / 100 : fontPt * 25.4 / 72 * 2;
            if (columns > 1 && (w - l - r - colGapMm * (columns - 1)) / columns < 20) columns = 1;
            if (columns === 1) colGapMm = 0;
            if (s.pageNumber && s.pageStart !== undefined && Math.abs(s.pageStart) < 100000) s.pageNumber.start = s.pageStart;   // 【追加 0.273】
            return {
              paperMm: [w, h], marginsMm: [t, bo, l, r],
              charsPerLine: Math.min(400, Math.max(4, s.halfChars >> 1)),   // 段組のときは 1 段の字数
              linesPerPage: Math.min(400, Math.max(2, s.lines)),
              fontPt,
              columns, colGapMm,   // 【追加 0.273】
              vertical: s.vertical,
              pageNumber: s.pageNumber || null   // 【追加 0.267】(0.273 start: 開始ページ番号)
            };
          }
          // 【追加 0.267】/Header → ページ番号の書式 ("?" が番号の位置)。本文と同じブロック格納庫。sample の 10 文書はすべて "- ? -"
          function pageNumberFormat(b) {
            const d = b && documentUnits(b);
            if (!d) return null;
            let s = '';
            for (const w of d.units) { if (w === 0) break; if (w >= 0x20) s += String.fromCharCode(w); }
            return s.includes('?') && s.length <= 40 ? s : null;
          }
          // 【追加 0.261】/Font: "FontV.01" | u16 数 | 項目ごとに u16 番号、28 バイト、書体名 (UTF-16BE、0 で終わる)、12 バイト、
          //   スタイル名 (同じ形)。文字の書式の書体 (id 3) はこの番号を指す (並び順ではない。番号が飛ぶ文書がある)。
          //   sample の文書で一太郎の PDF の書体の分かれ方と見比べて確かめた。返り値: Map (番号 → 書体名)
          function fonts(b) {
            const out = new Map();
            if (!b || b.length < 10 || ascii(b, 0, 8) !== 'FontV.01') return out;
            const count = be16(b, 8);
            let o = 10;
            const readZ = () => {
              let s = '';
              while (o + 1 < b.length) { const w = be16(b, o); o += 2; if (!w) break; s += String.fromCharCode(w); }
              return s;
            };
            for (let k = 0; k < Math.min(count, 256) && o + 30 <= b.length; k++) {
              const idx = be16(b, o);
              o += 30;
              const name = readZ();
              o += 12;
              readZ();
              if (name && !out.has(idx)) out.set(idx, name.slice(0, 64));
            }
            return out;
          }
          return { normalize, parseBlocks, pageSetup, fonts, pageNumberFormat };   // 【変更 0.267】pageNumberFormat
        })();
        function readJtd(bytes, isFragments, boxBytes, embeds, link, presses, viewStyles, fontBytes, headerBytes) {   // 【変更 0.260】viewStyles: 用紙 (/DocumentViewStyles) (0.261 fontBytes: /Font、0.267 headerBytes: /Header)
            // 【変更 0.254】link: { info, frame } (0.255 presses: 図形 [{ n, bytes }])   // 【変更 0.252】embeds: [{ n, bytes }] (埋め込みの番号と中身)
          const warnings = [];
          // 【追加 0.251】本文の流れが無い・空の壊れた文書 (コードレビュー_0250 の R11)
          if (!bytes || !bytes.length) throw new OfficeError('一太郎文書として読めませんでした (本文が見つかりません)。');
          let tokens, formatted = null;   // 【追加 0.260】formatted: 書式付きの本文 { blocks, page } (読めないときは null)
          if (isFragments) {
            const fr = Jtd.fragments(bytes);
            if (!fr.length) throw new OfficeError('一太郎文書として読めませんでした (本文が見つかりません。一太郎 8 より前の形式・圧縮形式などには対応していません)。');
            tokens = fr.flatMap(Jtd.parse);
            warnings.push('本文の断片から拾い集めたため、文字の欠け・重なり・順序の違いがあるかもしれません。');
          } else {
            // 【変更 0.260】本文のブロック格納庫 (SsmgV.01) を、末尾のディレクトリの順に組み立て直してから読む (jtd_ezpz.js)。
            // 0.259 までは格納庫を先頭から一続きに読んでいたので、ブロックが順番どおりに並んでいない文書では文字が入れ替わるおそれがあった
            let whole = bytes;
            try { whole = JtdX.normalize(bytes); } catch (e) { console.warn('一太郎の本文のブロック:', e); }
            tokens = Jtd.parse(whole);
            try {
              const fb = JtdX.parseBlocks(bytes);
              if (fb) {
                let fonts = new Map();   // 【追加 0.261】書体の番号 → 書体名
                try { fonts = JtdX.fonts(fontBytes); } catch (e) { console.warn('一太郎の書体の表:', e); }
                formatted = { blocks: fb, page: (viewStyles && JtdX.pageSetup(viewStyles)) || null, fonts };
                // 【追加 0.267】ページ番号の書式
                if (formatted.page && formatted.page.pageNumber && headerBytes) {
                  try { formatted.page.pageNumber.format = JtdX.pageNumberFormat(headerBytes) || formatted.page.pageNumber.format; } catch (e) { console.warn('一太郎のページ番号:', e); }
                }
              }
            } catch (e) { console.warn('一太郎の書式:', e); formatted = null; }
          }
          const blocks = Jtd.paragraphs(tokens);
          let boxes = [];
          if (boxBytes && boxBytes.length) {
            try { boxes = Jtd.layoutBoxes(boxBytes).filter(b => !Jtd.blank(Jtd.textOf(b.blocks))); } catch (e) { console.warn('一太郎の枠の文字:', e); }
          }
          // 【追加 0.252】埋め込みの画像 (番号順。0.254 で PNG・GIF も)。合わないものは数だけ数えて注意書きに出す
          const images = [];
          let unsupported = 0;
          for (const em of (embeds || []).slice().sort((a, b) => a.n - b.n)) {
            let im = null;
            try { im = Jtd.embeddedImage(em.bytes); } catch (e) { im = null; }
            if (im) { im.n = em.n; im.placement = null; images.push(im); } else unsupported++;
          }
          if (unsupported) warnings.push('埋め込みのうち ' + unsupported + ' 個は対応していない形式 (JPEG・PNG・GIF 以外の画像・図・OLE オブジェクトなど) のため表示していません。');
          // 【追加 0.255】文字枠・図形 (番号順)。読めないものは数だけ数える
          const vectors = [];
          const snapTexts = [];   // 【追加 0.268】図 (JSSnapShot32) の中の文字 [{ n, texts }]
          let badVectors = 0;
          for (const pr of (presses || []).slice().sort((a, b) => a.n - b.n)) {
            let v = null;
            try { v = Jtd.parseEmbeddedPress(pr.bytes); } catch (e) { v = null; }
            if (v) { v.n = pr.n; v.geometry = null; vectors.push(v); continue; }
            // 【追加 0.275】WMF の描画命令がそのまま入っている図
            try { v = Jtd.wmfSvg(pr.bytes); } catch (e) { console.warn('一太郎の図 (WMF):', e); v = null; }
            if (v) { v.n = pr.n; v.geometry = null; vectors.push(v); continue; }
            // 【追加 0.262】図形ではなくビットマップ (DIB) が入っているもの。本文の位置は未確認なので、画像の一覧 (本文の後ろ) に出す
            let dib = null;
            try { dib = Jtd.embeddedDib(pr.bytes); } catch (e) { dib = null; }
            if (dib) { dib.n = pr.n; dib.placement = null; images.push(dib); continue; }
            // 【追加 0.268】JSSnapShot32 (GCI) の画像と文字。線・図形はまだ描かないので、文字は本文の後ろに一覧で出す
            let snap = null;
            try { snap = Jtd.snapshot32(pr.bytes); } catch (e) { snap = null; }
            if (snap) {
              // 同じ埋め込みの Contents から画像を取り出せたときは、スナップショットの画像は同じ絵の描き直しなので出さない (二重になる)
              if (!images.some(im => im.n === pr.n)) for (const im of snap.images) { im.n = pr.n; im.placement = null; images.push(im); }
              // 【追加 0.270】線・図形・文字を SVG にできたら、ほかの図形 (EMF) と同じ扱いで出す (本文の位置に結べればそこへ、
              // 結べなければ本文の後ろの「文字枠・図形」の一覧)。そのときは「図の中の文字」の一覧には出さない (二重になる)
              let g = null;
              try { g = Jtd.gciSvg(pr.bytes); } catch (e) { g = null; }
              if (g) { g.n = pr.n; g.geometry = null; vectors.push(g); continue; }
              if (snap.texts.length) snapTexts.push({ n: pr.n, texts: snap.texts });
              if (!snap.images.length && !snap.texts.length) badVectors++;
              continue;
            }
            badVectors++;
          }
          if (badVectors) warnings.push('文字枠・図形のうち ' + badVectors + ' 個は対応していない形か壊れているため表示していません。');
          // 【追加 0.254】本文の参照位置と結び付ける (確かなものだけ)
          if (link && (images.length || vectors.length)) { try { Jtd.linkAnchors(link.info, link.frame, images, tokens, vectors); } catch (e) { console.warn('一太郎の画像の位置:', e); } }
          const text = Jtd.textOf(blocks);
          if (!text.trim() && !boxes.length && !images.length) warnings.push('本文の文字を取り出せませんでした (原本が空とは限りません)。');
          const stats = {
            chars: text.replace(/[\s​]/g, '').length,
            ruby: tokens.filter(t => t.kind === 'skipped' && t.selector === 0x82).length,
            tables: blocks.filter(b => b.rows).length,
            pageBreaks: blocks.filter(b => b.page).length,
            boxes: boxes.length,
            images: images.length,   // 【追加 0.252】
            placed: images.filter(im => im.placement).length,   // 【追加 0.254】本文の位置に入れた画像
            vectors: vectors.length,   // 【追加 0.255】文字枠・図形
            unsupported
          };
          return { blocks, boxes, images, vectors, snapTexts, warnings, stats, formatted, anchors: tokens.filter(t => t.kind === 'imageAnchor') };   // 【変更 0.260】formatted・anchors (画像の参照の並び) (0.268 snapTexts)
        }
        // 【追加 0.253】一太郎の「シート」(一太郎文書ファイル解析フォルダの jtd.js の readSheets を移した)。
        // 1 枚目は根の /DocumentText、2 枚目からは /ObjectSheets/DocSheet/DOCS_nnnn/DocumentText。
        //   /ObjectSheets/SheetInfo: +0 u32 シート数、+36 u32 開いたときに表示するシート (0 始まり)、
        //     +58 u32 1 枚目の名前の文字数、+62 名前 (UTF-16LE)。
        //   /ObjectSheets/DocSheet/DocItemInfo: +0 u32 項目数、各項目 = u32 番号、u32 文字数、名前、30 バイト。
        // どれもサンプル 2 文書で確かめた推測。形が合わなければ名前なし・1 枚目を表示に戻す。返り値: null (シートなし) か
        // { sheets: [{ name, bytes }] (bytes は 2 枚目から), active }
        function readJtdSheets(cfb) {
          const docs = cfb.sub('ObjectSheets', 'DocSheet').filter(n => /^DOCS_\d{4}$/.test(n)).sort()
            .filter(n => cfb.at('ObjectSheets', 'DocSheet', n, 'DocumentText'));
          if (!docs.length) return null;
          const utf16 = (b, p, n) => p + n * 2 <= b.length ? new TextDecoder('utf-16le').decode(b.subarray(p, p + n * 2)) : null;
          const names = [];
          let active = 0, rootName = '';
          const info = cfb.at('ObjectSheets', 'SheetInfo');
          if (info && info.length >= 62) {
            const v = new DataView(info.buffer, info.byteOffset, info.length);
            const count = v.getUint32(0, true), cur = v.getUint32(36, true), n = v.getUint32(58, true);
            if (count === docs.length + 1 && cur < count) active = cur;
            if (n <= 64) rootName = utf16(info, 62, n) || '';
          }
          const items = cfb.at('ObjectSheets', 'DocSheet', 'DocItemInfo');
          if (items && items.length >= 4) {
            const v = new DataView(items.buffer, items.byteOffset, items.length);
            let p = 4;
            for (let i = 0; i < v.getUint32(0, true) && i < docs.length && p + 8 <= items.length; i++) {
              const n = v.getUint32(p + 4, true);
              if (n > 64) break;
              const name = utf16(items, p + 8, n);
              if (name === null) break;
              names.push(name);
              p += 8 + n * 2 + 30;
            }
          }
          const sheets = [{ name: rootName || 'Sheet1', bytes: null }];
          docs.forEach((d, i) => sheets.push({ name: names[i] || 'Sheet' + (i + 2), dir: d, bytes: cfb.at('ObjectSheets', 'DocSheet', d, 'DocumentText') }));   // 【変更 0.260】dir: 格納庫の名前
          return { sheets, active };
        }
        // A4 縦 (96dpi で 794 × 1123 px、上下 25mm・左右 20mm の余白) の用紙に段落と表を流し込む。
        // 用紙からはみ出した段落・表の行は次の用紙へ送る (1 段落が 1 枚より長いときは、その用紙が縦に伸びる)。
        // 【追加 0.257】画像・図形の高さの上限。用紙の中の高さ 935px (1123 − 94 × 2) から、一緒に次の用紙へ送られる見出し
        // (「文書の中の画像」・説明・「画像 1 (…)」の 3 行、計 110px ほど) と余白を引いた値。
        // 0.256 は幅だけで縮めたので、縦長の画像で用紙が伸びた (Claude のコードレビュー_0256 の C1)
        const JTD_MAX_H = 760;
        // 【追加 0.260】書式付きで読めたのに /DocumentViewStyles が無い・読めないときの用紙 (一太郎の既定値。jtd_ezpz.js と同じ)
        const JTD_PAGE = { paperMm: [210, 297], marginsMm: [30, 30, 30, 30], charsPerLine: 40, linesPerPage: 40, fontPt: 10.5 };
        async function renderJtd(model, host, stale, urls, sheetNote) {   // 【変更 0.252】urls: 画像の URL (0.253 sheetNote: シートの説明)
          const pages = [];
          // 【追加 0.260】書式付きで読めた文書 (model.formatted) は、用紙・余白・文字の大きさ・行数を文書の設定に合わせ、
          // 文字の書式・段落の揃えと字下げ・表の列を付けて組み、画像・図形を Frame の座標の位置に重ねる。読めないときは 0.259 までと同じ
          const fm = model.formatted;
          const ps = fm ? (fm.page || JTD_PAGE) : null;
          const MM = 96 / 25.4;
          const paperW = ps ? Math.round(ps.paperMm[0] * MM) : 794, paperH = ps ? Math.round(ps.paperMm[1] * MM) : 1123;
          const [padT, padB, padL, padR] = ps ? ps.marginsMm.map(v => Math.round(v * MM)) : [94, 94, 76, 76];
          const innerW = paperW - padL - padR;   // 0.259 までの 642px (A4 から左右の余白を引いた幅)
          // 【追加 0.273】段組。本文は段の幅 (colW) で組み、段が埋まったら次の段、最後の段が埋まったら次の用紙へ送る。
          // 1 行の字数・字送り・タブ・表の格子は 1 段の幅で数える (段組の文書の 1 行の字数は 1 段の字数)
          // 【追加 0.275】縦書き (/DocumentViewStyles の 1002 のマスク 3 のビット 4)。本文を右から左へ縦に組む (CSS の vertical-rl)。
          // 1 行の字数は縦の字数 (本文の高さ ÷ 字数が字送り)、行数は横に並ぶ行の数 (本文の幅 ÷ 行数が行送り)。
          // 縦書きでは段組・表の罫線・画像の重ね合わせは使わない (画像・図形は本文の後ろにまとめる)。
          // 表のある縦書きの文書は、表を縦に組めないので、これまでどおり横書きで組む (ある文書 の 15 行の原稿の枠などが
          // 1 行ずつ別の用紙に分かれてしまった)
          const vert = !!(ps && ps.vertical && fm && !fm.blocks.some(b => b.type === 'table'));
          const innerH = paperH - padT - padB;
          const nCols = ps && ps.columns > 1 && !vert ? ps.columns : 1;
          const colGapPx = nCols > 1 ? ps.colGapMm * MM : 0;
          const colW = (innerW - colGapPx * (nCols - 1)) / nCols;
          const textWMm = !ps ? 0 : vert ? ps.paperMm[1] - ps.marginsMm[0] - ps.marginsMm[1]
            : (ps.paperMm[0] - ps.marginsMm[2] - ps.marginsMm[3] - (nCols > 1 ? ps.colGapMm * (nCols - 1) : 0)) / nCols;   // 1 行の長さ (mm)
          // 【追加 0.261】段落ごとの行送り (改行幅) と、表・罫線の字の格子。標準の行送り = (用紙の高さ − 上下の余白) ÷ 行数 (mm)、
          // 1 字 = 本文の幅 ÷ 1 行の字数、格子の 1 単位 = 1 字の 1/4。格子で表が本文の幅より 2 字を超えて広いときは縮める (ezpz の layout.rs)
          const pitchMm = !ps ? 0 : (vert ? ps.paperMm[0] - ps.marginsMm[2] - ps.marginsMm[3] : ps.paperMm[1] - ps.marginsMm[0] - ps.marginsMm[1]) / ps.linesPerPage;   // 【変更 0.275】縦書きは横に並ぶ
          const cellPx = ps ? colW / ps.charsPerLine : 0;   // 【変更 0.273】段の幅
          const gridUnit = (units) => (units * cellPx / 4 > colW + cellPx * 2 ? (colW + cellPx * 2) / units : cellPx / 4);
          const feedMm = (f) => {
            if (!f || !ps) return null;
            const n = pitchMm;
            switch (f.kind) {
              case 1: return 0;
              case 2: return n / 2;
              case 3: return n / 3;
              case 4: return n / 4;
              case 5: return n * 2 / 3;
              case 6: return n * 3 / 4;
              case 8: return f.value > 0 ? f.value / 100 : null;
              case 9: return f.value > 0 ? n * f.value / 1000 : null;
              default: return null;
            }
          };
          const fontNames = (fm && fm.fonts) || new Map();   // 【追加 0.261】書体の番号 → 書体名
          const maxH = ps ? Math.max(200, paperH - padT - padB - 175) : JTD_MAX_H;
          const note = h('div', 'oc-note jtd-note', fm ?
            '一太郎文書は、用紙・余白・行数・段組・縦書き、文字の書体・大きさ・太字・斜体・下線・色、段落の揃え・字下げ・行送り、表の列の位置と罫線 (線の種類も)、ルビ・改ページ、' +   // 【追加 0.260】(0.261 書体・行送り・罫線、0.273 段組)
            '埋め込まれた画像 (JPEG・PNG・GIF) と文字枠・図形の位置を、読み取れた範囲で再現しています。端末に無い書体は近い書体で表示します。' +
            '表のセルの結合、文字の回り込み (画像・図形は本文の上に重ねています)、表のある文書の縦書き、ヘッダー・フッター・脚注、' +
            '原本の改行位置とページ割りは再現していません。画像・図形の位置は本文の目印の行からの位置で、少しずれることがあります。' +
            '位置の分からない画像と枠の中の文字、文字枠・図形は本文の後ろにまとめています (文字枠・図形の字体と描き方は近似です)。' +
            '文書によっては、ふりがながルビではなく普通の文字として本文に入っていることがあり、その場合は本文の中に混ざって見えます。' +
            (sheetNote ? ' ' + sheetNote : '') +
            (model.warnings.length ? ' ' + model.warnings.join(' ') : '') :
            '一太郎文書は、本文の文字・ルビ・改ページ・表のセルの区切りと、枠の中の文字、埋め込まれた画像 (JPEG・PNG・GIF)、文字枠・図形だけを表示しています。' +   // 【変更 0.255】
            '文字の大きさ・書体などの書式、表の罫線の位置・セルの幅・セルの結合、枠と文字枠・図形の位置 (画像への重ね合わせ)、画像の回り込みと' +
            'ページの中の位置、ヘッダー・フッター・脚注、原本の行送りとページ割りは再現していません (用紙は A4 縦で仮に組み、表のセルは細い線で' +
            '区切って示しています。本文との対応が確かな画像は本文の参照位置に原本の幅で入れ、それ以外の画像と枠の中の文字、文字枠・図形は' +
            '本文の後ろにまとめています。文字枠・図形の字体と描き方は近似です)。' +
            '文書によっては、ふりがながルビではなく普通の文字として本文に入っていることがあり、その場合は本文の中に混ざって見えます。' +
            (sheetNote ? ' ' + sheetNote : '') +   // 【追加 0.253】
            (model.warnings.length ? ' ' + model.warnings.join(' ') : ''));
          host.appendChild(note);
          let page = null;
          let pageCols = nCols;   // 【追加 0.273】これから作る用紙の段数
          let pageVert = vert;   // 【追加 0.275】これから作る用紙を縦書きにするか
          const newPage = () => {
            const pg = h('section', ps ? 'ofd-page jtd-page jtd-fmt' : 'ofd-page jtd-page');
            pg.style.width = paperW + 'px';   // 【変更 0.260】書式付きのときは文書の用紙と余白
            pg.style.minHeight = paperH + 'px';
            pg.style.padding = padT + 'px ' + padR + 'px ' + padB + 'px ' + padL + 'px';
            if (ps) {
              pg.style.fontSize = ps.fontPt + 'pt';
              // 1 行の高さ = (用紙の高さ − 上下の余白) ÷ 行数。枠の y はこの行送りに乗っている (jtdviewer.html と同じ)
              pg.style.setProperty('--jtd-lh', pitchMm.toFixed(2) + 'mm');   // 【変更 0.275】縦書きは (用紙の幅 − 左右の余白) ÷ 行数
              // 字送り = (用紙の幅 − 左右の余白) ÷ 1 行の字数。文字の大きさとの差を字間にして、1 行に入る字数を一太郎に近づける。
              // ぴったりにすると、端数の丸めで 1 行の字数ちょうどの行 (右寄せの日付など) が折り返すので、字送りを 1% 詰める
              const ls = textWMm / ps.charsPerLine * 0.99 - ps.fontPt * 25.4 / 72;   // 【変更 0.273】段組のときは 1 段の幅
              if (Math.abs(ls) < 3) pg.style.setProperty('--jtd-ls', (ls / (ps.fontPt * 25.4 / 72)).toFixed(4) + 'em');   // 【変更 0.282】文字の大きさに比例 (em)   // 半角の文字はこの半分 (CSS の .jtd-h)
              // 【追加 0.262】タブの間隔。文書にタブ位置の一覧があればその間隔、無ければ標準の文字の大きさの 4 字分
              const tab = fm.blocks && fm.blocks.tabMm > 0 ? fm.blocks.tabMm : ps.fontPt * 25.4 / 72 * 4;
              pg.style.setProperty('--jtd-tab', tab.toFixed(2) + 'mm');
            }
            const body = h('div', 'ofd-body');
            pg.appendChild(body);
            if (pageVert) { body.classList.add('jtd-vbody'); body.style.height = innerH + 'px'; }   // 【追加 0.275】縦書き
            // 【追加 0.273】段組の用紙は、本文の中に段の幅の箱 (.jtd-col) を段の間をあけて並べ、page.body を今の段にする
            let cols = null;
            if (pageCols > 1) {
              body.classList.add('jtd-cols');
              body.style.columnGap = colGapPx.toFixed(1) + 'px';
              cols = [];
              for (let k = 0; k < pageCols; k++) { const c = h('div', 'jtd-col'); c.style.width = colW.toFixed(1) + 'px'; body.appendChild(c); cols.push(c); }
            }
            host.appendChild(pg);
            page = { el: pg, body: cols ? cols[0] : body, cols, ci: 0, h0: pg.offsetHeight, n: 0 };
            pages.push(page);
          };
          // 【追加 0.273】次の段へ。最後の段なら次の用紙
          const nextColumn = () => {
            if (page.cols && page.ci + 1 < page.cols.length) { page.ci++; page.body = page.cols[page.ci]; page.n = 0; }
            else newPage();
          };
          // 段の中の要素の、用紙の左端からの位置 (段組でないときは左の余白)
          const leftOf = (el, pe) => { const c = el.closest('.jtd-col'); if (!c) return padL; let x = 0; for (let e = c; e && e !== pe; e = e.offsetParent) x += e.offsetLeft; return x; };
          // 後ろにまとめる枠・図・画像は、段組の文書でも 1 段の用紙に置く
          // 【変更 0.275】縦書きの文書も、後ろにまとめるものは横書きの用紙に置く
          const toSingle = () => { if (pageCols > 1 || pageVert) { const was = page.cols || pageVert; pageCols = 1; pageVert = false; if (was) newPage(); } };
          // 【変更 0.275】縦書きの用紙は、本文が左の余白へはみ出したら次の用紙へ送る
          const over = () => (pageVert && page.body.classList.contains('jtd-vbody') ? page.body.offsetWidth > innerW + 1 : false) || page.el.offsetHeight > page.h0 + 1;
          // 【追加 0.251】次の要素と離さない見出し (枠の見出しなど)。次の要素がはみ出して次の用紙へ送られるとき、
          // 見出しも一緒に送る。0.250 までは見出しだけが用紙の下端に残った (コードレビュー_0250 の R8)
          let keep = [];
          const carryPage = () => {
            const carry = keep.filter(x => x.parentNode === page.body);
            // 用紙に見出ししか無いなら送らない (送っても同じ)
            const moved = carry.length && carry.length < page.body.children.length ? carry : [];
            moved.forEach(x => x.remove());
            nextColumn();   // 【変更 0.273】段組なら次の段
            moved.forEach(x => { page.body.appendChild(x); page.n++; });
            keep = [];
          };
          const paraEl = (para, cls) => {
            const el = h('p', cls ? 'ofd-p ' + cls : 'ofd-p');
            for (const it of para.items) {
              if (it.rt !== undefined) {
                const r = h('ruby');
                r.appendChild(document.createTextNode(it.base));
                r.appendChild(h('rt', null, it.rt));
                el.appendChild(r);
              } else el.appendChild(document.createTextNode(it.text));
            }
            if (!el.firstChild || !el.textContent) el.textContent = '​';
            return el;
          };
          // はみ出したら次の用紙へ送る (用紙の最初の要素なら送らない)
          // 【追加 0.276】縦書きの用紙に入りきらない段落を、入る所までの前半と残りに分ける ([前半, 残り]。1 字も入らなければ null)。
          // 分ける位置は字の間 (ルビの付いた字は分けない)。前半を今の用紙に入れて試し、入る字数を半分ずつ探す。
          // 0.275 は用紙の最初の段落を送らないので、用紙の幅より長い段落が左の余白の外へはみ出した (コードレビュー_0275 の 4)
          const splitFit = (el) => {
            const pts = [];   // 分けられる位置: [文字の節, 位置] か [ルビ, null] (ルビの後ろ)
            const walk = (n) => {
              for (const c of n.childNodes) {
                if (c.nodeType === 3) { for (let i = 1; i <= c.length; i++) if (i === c.length || !/[\udc00-\udfff]/.test(c.data[i])) pts.push([c, i]); }
                else if (c.nodeName === 'RUBY') pts.push([c, null]);
                else walk(c);
              }
            };
            walk(el);
            if (pts.length < 2) return null;
            const half = (k, head) => {
              const r = document.createRange();
              const [node, i] = pts[k];
              if (head) { r.setStart(el, 0); if (i === null) r.setEndAfter(node); else r.setEnd(node, i); }
              else { if (i === null) r.setStartAfter(node); else r.setStart(node, i); r.setEnd(el, el.childNodes.length); }
              const x = el.cloneNode(false);
              x.appendChild(r.cloneContents());
              return x;
            };
            const fits = (k) => { const x = half(k, true); el.replaceWith(x); const ok = !over(); x.replaceWith(el); return ok; };
            let lo = -1, hi = pts.length - 1;   // pts[lo] までなら入る、pts[hi] までは入らない
            while (hi - lo > 1) { const m = (lo + hi) >> 1; if (fits(m)) lo = m; else hi = m; }
            if (lo < 0) return null;
            const tail = half(lo, false);
            tail.style.textIndent = '0';   // 続きの行は字下げの 1 行目ではない
            return [half(lo, true), tail];
          };
          const place = (el, isHeading) => {
            page.body.appendChild(el);
            if (page.n && over()) { el.remove(); carryPage(); page.body.appendChild(el); }
            // 【追加 0.276】縦書きで入りきらない段落は、入る所で分けて残りを次の用紙へ
            while (pageVert && over()) {
              const two = splitFit(el);
              if (!two) break;
              el.replaceWith(two[0]);
              page.n++;
              nextColumn();
              el = two[1];
              page.body.appendChild(el);
            }
            page.n++;
            keep = isHeading ? keep.concat(el) : [];
          };
          const tableEl = () => h('table', 'jtd-tbl');
          const rowEl = (r) => {
            const tr = h('tr');
            for (const c of r) {
              const td = h('td');
              for (const p of c) td.appendChild(paraEl(p));
              tr.appendChild(td);
            }
            return tr;
          };
          // 表は行ごとに置き、はみ出した行から先は次の用紙の新しい表へ送る
          const placeTable = (tb) => {
            let table = tableEl();
            page.body.appendChild(table);
            let rows = 0;
            for (const r of tb.rows) {
              const tr = rowEl(r);
              table.appendChild(tr);
              if (over() && (rows || page.n)) {
                tr.remove();
                if (!rows) table.remove();
                if (rows) keep = [];
                carryPage();   // 【変更 0.251】1 行目なら、手前の見出しも一緒に送る (R8)
                table = tableEl();
                page.body.appendChild(table);
                table.appendChild(tr);
                rows = 0;
              }
              rows++;
            }
            page.n++;
            keep = [];
          };
          // 【追加 0.254】画像の URL (画像ごとに 1 つ。文書を閉じるときに片付ける)
          // 【変更 0.257】覚え場所を文書の urls に置き、シートを描き直しても同じ URL を使う (Codex のコードレビュー_0256 の R2)。
          // 図形 (svg) も同じ口で作る
          const urlOf = urls ? (urls.of || (urls.of = new Map())) : new Map();
          const imageUrl = (im) => {
            if (!urlOf.has(im)) {
              const u = URL.createObjectURL(im.svg !== undefined ? new Blob([im.svg], { type: 'image/svg+xml' }) : new Blob([im.data], { type: im.mime || 'image/jpeg' }));
              if (urls) urls.push(u);
              urlOf.set(im, u);
            }
            return urlOf.get(im);
          };
          // 【追加 0.254】本文の参照位置の画像。幅は読み取った寸法 (0.01mm)、縦横比は画像どおり。組の中は枠の x の順に横に並べ、
          // 合計の幅が用紙の幅 (余白の内側 642px) を超えるときは同じ割合で縮める。結び付いていない参照は出さない
          const byAnchor = new Map(model.images.filter(im => im.placement).map(im => [im.placement.anchorByte, im]));
          const anchorRow = (b) => {
            const ims = b.anchors.map(t => byAnchor.get(t.byteStart)).filter(Boolean).sort((a, c) => a.placement.x - c.placement.x);
            if (!ims.length) return null;
            if (urls && urls.closed) return null;
            const gap = 12;
            const ws = ims.map(im => Math.max(8, im.placement.width / 100 * 96 / 25.4));
            // 【変更 0.257】いちばん高い画像が JTD_MAX_H を超えるときは、組ごと同じ割合で縮める (Claude のコードレビュー_0256 の C1)
            const kz = Math.min(1, (innerW - gap * (ims.length - 1)) / ws.reduce((a, w) => a + w, 0),
              maxH / Math.max(...ims.map((im, i) => ws[i] * im.height / im.width)));
            const row = h('div', 'jtd-imgrow');
            ims.forEach((im, i) => {
              const img = h('img', 'jtd-img');
              img.alt = '文書の中の画像';
              img.decoding = 'async';
              const w = Math.round(ws[i] * kz);
              img.style.width = w + 'px';
              img.style.height = Math.round(w * im.height / im.width) + 'px';
              img.src = imageUrl(im);
              row.appendChild(img);
            });
            return row;
          };
          // 【追加 0.260】書式付きの段落 (jtd_ezpz.js の paraHtml・runHtml・indentCss を DOM にした)。
          // 字下げの単位は半角の桁 (0.5em) か 1/100 mm。1 行目の位置は余白から測る
          // 【追加 0.263】タブの桁。tabPitch = 1 字の字送り (mm。--jtd-ls と同じく 1% 詰め)、tabCols = タブ位置の間隔 (半角の桁)。
          // 文書にタブ位置の一覧 (0x2A) があればその間隔を桁に直し、無ければ 4 字 (8 桁)
          const tabPitch = ps ? textWMm / ps.charsPerLine * 0.99 : null;   // 【変更 0.273】段組のときは 1 段の幅
          const tabCols = tabPitch && fm.blocks && fm.blocks.tabMm > 0 ? Math.max(1, Math.round(fm.blocks.tabMm / (tabPitch / 2))) : 8;
          const fParaEl = (p) => {
            const el = h('p', 'ofd-p jtd-fp');
            if (p.align === 'center' || p.align === 'right') el.style.textAlign = p.align;
            const ind = p.indent;
            if (ind) {
              const u = v => ind.mm ? v / 100 + 'mm' : v / 2 + 'em';
              if (ind.left) el.style.paddingInlineStart = u(ind.left);   // 【変更 0.275】行の始まりの側 (横書きは左、縦書きは上)
              if (ind.right) el.style.paddingInlineEnd = u(ind.right);
              if (ind.firstLeft !== ind.left) el.style.textIndent = u(ind.firstLeft - ind.left);
            }
            const fd = feedMm(p.feed);   // 【追加 0.261】段落の改行幅
            if (fd !== null) el.style.lineHeight = fd.toFixed(2) + 'mm';
            // 【追加 0.261】罫線の枠の中の 1 列の行 (段落に戻した行) の罫線
            if (p.rule && p.rule.lines) {
              el.classList.add('jtd-ruled');
              el._jtdRow = p.rule;
              el._jtdUnit = gridUnit(Math.max(p.rule.width || 0, ...p.rule.cells.map(c => c.right), 1));
            }
            // 【追加 0.263】タブ。一太郎はタブの位置を字の桁で数える (全角 = 2 桁、半角 = 1 桁)。タブは次のタブ位置の桁まで進み、
            // 文字がちょうどタブ位置で終わっていても次の位置へ進む。文書F の担当幹事の一覧 8 行の一太郎の PDF の位置が、すべて
            // 「4 字 (8 桁) ごと」のこの数え方で合った (CSS の tab-size は実際の文字の幅で測るので、タブ位置の手前ぎりぎりで終わる
            // 行で 1 つ手前の位置に止まってしまい、0.262 では列がそろわなかった)。タブは幅を決めた空白 (.jtd-tab) に置き換える
            let col = 0;
            if (ind && ind.firstLeft) col = ind.mm ? (tabPitch ? Math.round(ind.firstLeft / 100 / (tabPitch / 2)) : 0) : ind.firstLeft;
            // 【追加 0.266】今の横の位置 (mm、本文の左端から)。文字は Qolédé の字送り (半角の桁 = tabPitch / 2) で進み、
            // タブは一太郎のタブ位置の mm (タブ位置の一覧の間隔 ÷ 桁数 × 桁) まで進む。一太郎の 1 字 (文書F は 3.72 mm) と
            // Qolédé の 1 字 (3.57 mm) の違いで、右の列ほどずれていたのを、タブのところで一太郎の位置に戻す
            let xMm = tabPitch ? col * tabPitch / 2 : 0;
            const stopMm = tabPitch && fm.blocks && fm.blocks.tabMm > 0 ? fm.blocks.tabMm / tabCols : (tabPitch || 0) / 2;
            const cols = (s) => { let n = 0; for (const c of s) n += /[ -~｡-ﾟ]/.test(c) ? 1 : 2; return n; };
            const plain = (s, into) => {
              // 半角の文字 (英数字・記号・半角カナ) は字送りが半分なので、字間も半分にする
              // 【変更 0.282】半角の空白は、一太郎の半角の字送り (文字の大きさの半分 + 字間の半分) の幅にする。書体 (游明朝など) の半角の空白は
              // それより細く、空白でそろえた列 (ある工事の「（ア）工事工程表␣␣…３部」) が行ごとに 98.5〜113.4 mm に散らばっていた。
              // 空白の文字は箱の中に残す (写し取り・検索で消えないように)
              s.split(/([ -~｡-ﾟ]+)/).forEach((x, i) => {
                if (!x) return;
                if (!(i % 2)) { into.appendChild(document.createTextNode(x)); return; }
                x.split(/( +)/).forEach((y, j) => {
                  if (!y) return;
                  // 1 個ずつの箱にする (並び全体を 1 つの箱にすると行末で途中から折り返せず、並びごと次の行へ送られて行が増えた)。
                  // 幅は CSS の .jtd-sp (その文字の大きさの半分 + 字間の半分。文字の大きさを変えた段落でも一太郎の半角 1 字と同じ)
                  if (j % 2 && tabPitch) { for (const c of y) into.appendChild(h('span', 'jtd-sp', c)); }
                  else into.appendChild(h('span', 'jtd-h', y));
                });
              });
              const n = cols(s);
              col += n;
              if (tabPitch) xMm += n * tabPitch / 2;
            };
            const withTabs = (s) => {
              const f = document.createDocumentFragment();
              s.split('\t').forEach((x, i) => {
                if (i && tabPitch) {
                  const next = (Math.floor(col / tabCols) + 1) * tabCols;
                  const t = h('span', 'jtd-tab');
                  const to = next * stopMm;   // 【変更 0.266】一太郎のタブ位置 (mm)
                  t.style.inlineSize = Math.max(0, to - xMm).toFixed(2) + 'mm';   // 【変更 0.275】縦書きでは高さ
                  f.appendChild(t);
                  col = next;
                  xMm = Math.max(to, xMm);
                } else if (i) f.appendChild(document.createTextNode('\t'));
                if (x) plain(x, f);
              });
              return f;
            };
            // 【追加 0.282】段落の末尾の空白 (半角・全角) は描かない。行末の空白を次の行へ送る (break-spaces) と、末尾の空白だけの行が
            // 足されてしまう (ある工事は 696 段落のうち 109 段落が空白で終わり、1 枚増えた)。一太郎は末尾の空白で行を足さない
            const runs = p.runs.slice();
            for (let k = runs.length - 1; k >= 0; k--) {
              const r = runs[k];
              if (r.anchor !== undefined) continue;
              if (r.ruby || typeof r.text !== 'string') break;
              const t = r.text.replace(/[ 　]+$/, '');
              if (t === r.text) break;
              runs[k] = Object.assign({}, r, { text: t });
              if (t) break;
            }
            for (const r of runs) {
              if (r.anchor !== undefined) { const a = h('span', 'jtd-anchor'); a.dataset.anchor = r.anchor; el.appendChild(a); continue; }
              let node;
              if (r.ruby) { node = h('ruby'); node.appendChild(document.createTextNode(r.text)); node.appendChild(h('rt', null, r.ruby)); const n = cols(r.text); col += n; if (tabPitch) xMm += n * tabPitch / 2; }
              else node = withTabs(r.text);   // 【変更 0.263】タブと半角の文字
              const st = r.style || {};
              const face = st.font !== undefined ? fontNames.get(st.font) : undefined;   // 【追加 0.261】書体
              if (st.bold || st.italic || st.sizePt || st.color || st.underline || st.emphasis || face) {
                const sp = h('span');
                if (face) sp.style.fontFamily = fontStack([face]);
                if (st.bold) sp.style.fontWeight = 'bold';
                if (st.italic) sp.style.fontStyle = 'italic';
                if (st.sizePt) sp.style.fontSize = st.sizePt + 'pt';
                if (st.color) sp.style.color = st.color;
                if (st.underline) { sp.style.textDecoration = 'underline'; if (st.underline === 2) sp.style.textDecorationThickness = '2px'; }
                if (st.emphasis) { sp.style.textEmphasis = 'filled dot'; sp.style.textEmphasisPosition = st.emphasis + ' right'; }
                sp.appendChild(node);
                node = sp;
              }
              el.appendChild(node);
            }
            if (!el.textContent) el.appendChild(document.createTextNode('\u200b'));
            return el;
          };
          // 【追加 0.260】書式付きの表 (jtd_ezpz.js の tableHtml を DOM にした)。セルの左端の位置 (字の格子) を全部の行で集めて列にし、
          // セルは次のセルの左端まで広げる。【変更 0.261】表の幅と左の位置は字の格子のとおり。罫線は drawRules が SVG で引く
          const fTable = (t) => {
            const spans = t.rows.map((r) => r.cells.map((c, i) => {
              const l = c.left, rr = i + 1 < r.cells.length ? r.cells[i + 1].left : Math.max(c.right, l + 1);
              return [l, Math.max(rr, l + 1)];
            }));
            const edges = [...new Set(spans.flat(2))].sort((a, b) => a - b);
            const col = (x) => { let lo = 0, hi = edges.length; while (lo < hi) { const m = (lo + hi) >> 1; if (edges[m] < x) lo = m + 1; else hi = m; } return lo; };
            const first = edges[0] || 0, total = Math.max(1, (edges[edges.length - 1] || 1) - first), ncols = Math.max(0, edges.length - 1);
            const unit = gridUnit(Math.max(t.width || 0, ...t.rows.flatMap(r => r.cells.map(c => c.right)), 1));   // 【追加 0.261】
            const make = () => {
              const tb = h('table', 'jtd-ftbl'), cg = h('colgroup');
              tb.style.width = (total * unit).toFixed(1) + 'px';   // 【追加 0.261】格子のとおりの幅と左の位置
              tb.style.marginLeft = (first * unit).toFixed(1) + 'px';
              for (let i = 0; i + 1 < edges.length; i++) { const c = h('col'); c.style.width = ((edges[i + 1] - edges[i]) / total * 100).toFixed(2) + '%'; cg.appendChild(c); }
              tb.appendChild(cg);
              return tb;
            };
            const gap = (k) => { const td = h('td', 'gap'); td.colSpan = k; return td; };
            const rows = t.rows.map((r, ri) => {
              const tr = h('tr', r.ruled ? 'ruled' : null);
              // 【追加 0.261】行の高さはその行の改行幅 (無ければ標準の行送り) より低くしない。罫線は drawRules で引く
              const rh = feedMm(r.feed);
              tr.style.height = (rh !== null ? rh : pitchMm).toFixed(2) + 'mm';
              if (r.lines) { tr.classList.add('jtd-ruled'); tr._jtdRow = r; tr._jtdUnit = unit; }
              let at = 0;
              r.cells.forEach((c, ci) => {
                const a = col(spans[ri][ci][0]), b = col(spans[ri][ci][1]);
                if (a > at) tr.appendChild(gap(a - at));
                const span = Math.max(1, b - a), td = h('td');
                td.colSpan = span;
                for (const p of c.paragraphs) td.appendChild(fParaEl(p.feed ? p : Object.assign({}, p, { feed: r.feed })));   // 【変更 0.261】行の改行幅
                tr.appendChild(td);
                at = a + span;
              });
              if (at < ncols) tr.appendChild(gap(ncols - at));
              return tr;
            });
            return { make, rows };
          };
          // 【追加 0.260】画像・図形を、本文の目印 (U+0002) のある行を基準に、Frame の座標の位置へ重ねる。
          //   x は本文の領域 (余白の内側) の左端から、y は目印のある行の上端から (0.01mm)。sample の PDF と見比べた推測 (jtdviewer.html と同じ)。
          //   目印と画像の参照 (model.anchors) はどちらも本文の中の順に並ぶので、数が同じときだけ順番で対応させる。
          //   用紙の下にはみ出す枠は、用紙の中に収まるところまで上げる
          const countMarks = (bs) => {
            let k = 0;
            for (const b of bs) {
              if (b.type === 'table') { for (const r of b.rows) for (const c of r.cells) k += countMarks(c.paragraphs); }
              else for (const r of b.runs) if (r.anchor !== undefined) k++;
            }
            return k;
          };
          const marks = fm ? countMarks(fm.blocks) : 0;
          const useFrames = !!fm && !vert && marks > 0 && marks === (model.anchors || []).length;   // 【変更 0.275】縦書きでは重ねない
          const framed = new Set();
          const frameUp = (el) => {
            if (!useFrames || (urls && urls.closed)) return;
            for (const a of el.querySelectorAll('.jtd-anchor')) {
              const t = model.anchors[+a.dataset.anchor];
              if (!t) continue;
              const objs = model.images.filter(im => im.placement && im.placement.anchorByte === t.byteStart).map(im => [im, im.placement, false])
                .concat((model.vectors || []).filter(v => v.geometry && v.geometry.anchorByte === t.byteStart).map(v => [v, v.geometry, true]));
              if (!objs.length) continue;
              let top = 0;
              for (let e = a; e && e !== page.el; e = e.offsetParent) top += e.offsetTop;
              const left = leftOf(a, page.el);   // 【追加 0.273】段組なら目印のある段の左端から
              // 【変更 0.280】用紙より大きい枠は縦横比を保って用紙に収め、左右も用紙の中に寄せる (コードレビュー_0279 の Codex R4)。
              // 大きさや位置が数として読めない枠は置かず、framed に入れないので、末尾の一覧に残る。
              // 0.279 までは大きさをそのまま使い、置く前に framed に入れていたので、用紙の外へ出た分がどこにも出なかった
              const PW = page.el.offsetWidth, PH = page.el.offsetHeight;
              for (const [o, g, vec] of objs) {
                let w = Math.max(1, g.width / 100 * MM), hh = Math.max(1, g.height / 100 * MM);
                const x0 = left + g.x / 100 * MM, y0 = top + g.y / 100 * MM;
                if (![w, hh, x0, y0].every(Number.isFinite)) continue;
                const k = PW > 0 && PH > 0 ? Math.min(1, PW / w, PH / hh) : 1;   // 用紙の大きさが分からない (画面の外) ときは 0.279 と同じ
                w *= k; hh *= k;
                framed.add(o);
                const img = h('img', vec ? 'jtd-frame jtd-fvec' : 'jtd-frame');
                img.alt = vec ? (o.texts.join(' ').trim() || '図形') : '文書の中の画像';
                img.decoding = 'async';
                img.style.width = w + 'px';
                img.style.height = hh + 'px';
                img.style.left = (PW > 0 ? Math.max(0, Math.min(x0, PW - w)) : x0) + 'px';
                img.style.top = Math.max(0, Math.min(y0, PH - hh)) + 'px';
                img.src = imageUrl(o);
                page.el.appendChild(img);
              }
            }
          };
          // 表は行ごとに置き、はみ出した行から先は次の用紙の新しい表へ送る (placeTable と同じ)
          const fPlaceTable = (ft) => {
            let table = ft.make();
            page.body.appendChild(table);
            let rows = 0;
            for (const tr of ft.rows) {
              table.appendChild(tr);
              if (over() && (rows || page.n)) {
                tr.remove();
                if (!rows) table.remove();
                if (rows) keep = [];
                carryPage();
                table = ft.make();
                page.body.appendChild(table);
                table.appendChild(tr);
                rows = 0;
              }
              frameUp(tr);
              rows++;
            }
            page.n++;
            keep = [];
          };
          // 【追加 0.261】罫線を用紙ごとに 1 枚の SVG で引く (ezpzfile-jtd の layout.rs の layout_table と web/editor/app.js の drawLine を移した)。
          //   x = 本文の左端 + 格子の位置 × 単位、y = 行の上端・中央・下端。線の太さ (pt) と破線の形は一太郎の線種 (1〜16) に合わせる:
          //   2・5・9・11・13 は中太、3・6・15 は太線、16 は極細 (灰色)、4〜6 破線、7 二重線、8 点線、9 長い破線、10・11 一点鎖線、
          //   12・13 波線、14 二重の波線、15 斜線 (細かい破線で近似)
          const LINE_DASH = { 4: [3, 2], 5: [3, 2], 6: [3, 2], 8: [0.8, 1.6], 9: [6, 2.5], 10: [5, 1.5, 1, 1.5], 11: [5, 1.5, 1, 1.5], 15: [1, 1] };
          const lineWidth = (k) => (k === 2 || k === 5 || k === 9 || k === 11 || k === 13 ? 1.3 : k === 3 || k === 6 || k === 15 ? 2 : k === 16 ? 0.4 : 0.7);
          const PX = 96 / 72, SVGNS = 'http://www.w3.org/2000/svg';
          const drawRules = () => {
            for (const pg of pages) {
              const els = pg.el.querySelectorAll('.jtd-ruled');
              if (!els.length) continue;
              const W = pg.el.offsetWidth, H = pg.el.offsetHeight;
              const svg = document.createElementNS(SVGNS, 'svg');
              svg.setAttribute('class', 'jtd-rules');
              svg.setAttribute('width', W);
              svg.setAttribute('height', H);
              svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
              svg.setAttribute('aria-hidden', 'true');
              const f2 = (v) => v.toFixed(2);
              const add = (x1, y1, x2, y2, k) => {
                const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
                const path = (d, w) => {
                  const p = document.createElementNS(SVGNS, 'path');
                  p.setAttribute('d', d);
                  p.setAttribute('stroke-width', f2(w * PX));
                  if (k === 16) p.setAttribute('stroke', '#888');
                  if (LINE_DASH[k]) p.setAttribute('stroke-dasharray', LINE_DASH[k].map(v => f2(v * PX)).join(' '));
                  svg.appendChild(p);
                };
                const seg = (o) => 'M' + f2(x1 + nx * o) + ' ' + f2(y1 + ny * o) + 'L' + f2(x2 + nx * o) + ' ' + f2(y2 + ny * o);
                const wave = (o) => {
                  const step = 2 * PX, amp = 1.1 * PX, n = Math.max(1, Math.round(len / step));
                  let d = '';
                  for (let i = 0; i <= n; i++) {
                    const q = i / n, a = (i % 2 ? amp : -amp) + o;
                    d += (i ? 'L' : 'M') + f2(x1 + dx * q + nx * a) + ' ' + f2(y1 + dy * q + ny * a);
                  }
                  return d;
                };
                if (k === 7) path(seg(-0.9 * PX) + seg(0.9 * PX), 0.5);
                else if (k === 12 || k === 13) path(wave(0), lineWidth(k));
                else if (k === 14) path(wave(-PX) + wave(PX), 0.5);
                else path(seg(0), lineWidth(k));
              };
              for (const el of els) {
                const L = el._jtdRow && el._jtdRow.lines, u = el._jtdUnit;
                if (!L || !u) continue;
                let top = 0;
                for (let e = el; e && e !== pg.el; e = e.offsetParent) top += e.offsetTop;
                const bottom = top + el.offsetHeight, mid = (top + bottom) / 2;
                const ox = leftOf(el, pg.el);   // 【変更 0.273】段組なら段の左端から
                const x = (g) => ox + g * u;
                for (const [g, up, down, ku, kd] of L.verticals) {
                  if (up && down && ku !== kd) { add(x(g), top, x(g), mid, ku); add(x(g), mid, x(g), bottom, kd); }
                  else add(x(g), up ? top : mid, x(g), down ? bottom : mid, up ? ku : kd);
                }
                for (const [a, b, k] of L.below) add(x(a), bottom, x(b), bottom, k);
                for (const [a, b, k] of L.middle) add(x(a), mid, x(b), mid, k);
              }
              if (svg.firstChild) pg.el.appendChild(svg);
            }
          };
          let n = 0;
          const fFlow = async (blocks) => {
            for (const b of blocks) {
              if (stale && stale()) return false;
              if (b.type === 'table') {
                // 【追加 0.280】表の直前の明示改ページ (コードレビュー_0279 の Codex R3。段落と同じ条件)
                if (b.pageBreakBefore && (page.n || page.ci)) { newPage(); keep = []; }
                fPlaceTable(fTable(b));
              }
              else {
                if (b.pageBreakBefore && (page.n || page.ci)) { newPage(); keep = []; }   // 【変更 0.273】2 段目以降にいるときも
                const el = fParaEl(b);
                place(el);
                frameUp(el);
              }
              if (++n % 40 === 0) await new Promise(r => setTimeout(r, 0));
            }
            return true;
          };
          const flow = async (blocks) => {
            for (const b of blocks) {
              if (stale && stale()) return false;
              if (b.page) { if (page.n) newPage(); keep = []; continue; }
              if (b.anchors) { const row = anchorRow(b); if (row) place(row); continue; }   // 【追加 0.254】
              if (b.rows) placeTable(b);
              else place(paraEl(b));
              if (++n % 40 === 0) await new Promise(r => setTimeout(r, 0));
            }
            return true;
          };
          newPage();
          if (!await (fm ? fFlow(fm.blocks) : flow(model.blocks))) return pages;   // 【変更 0.260】書式付きで読めたときはその組み方
          if (fm && !vert) drawRules();   // 【変更 0.275】縦書きの罫線はまだ引かない   // 【追加 0.261】罫線 (本文を組み終えてから。後ろにまとめる枠・画像は前の用紙を動かさない)
          // 【追加 0.267】ページ番号。文書にページ番号の指定 (/DocumentViewStyles の 3106) があるときだけ、本文の用紙に 1 から振る。
          // 位置は横の中央、用紙の下端から指定の距離 (sample は 18mm)。後ろにまとめる枠・画像の用紙には振らない (一太郎には無い用紙)
          // 【変更 0.273】1 枚目の番号は文書の開始ページ番号 (/DocumentViewStyles の 1002)。1 に満たない番号は出さない
          // (開始番号 −1 の文書Lは、表紙と目次に番号が無く、3 枚目が「- 1 -」だった)
          if (fm && ps && ps.pageNumber) {
            const start = Number.isFinite(ps.pageNumber.start) ? ps.pageNumber.start : 1;
            pages.forEach((pg, i) => {
              if (start + i < 1) return;
              const d = h('div', 'jtd-pageno', ps.pageNumber.format.replace('?', String(start + i)));
              d.style.bottom = ps.pageNumber.bottomMm + 'mm';
              pg.el.appendChild(d);
            });
          }
          if (model.boxes.length) {
            toSingle();   // 【追加 0.273】
            place(paraEl({ items: [{ text: '枠の中の文字 (配置は再現していません)' }] }, 'jtd-sec'), true);
            place(paraEl({ items: [{ text: '本文と同じ文字が入っていることがあります。枠を文書の中に入っている順に並べています。' }] }, 'jtd-sec-note'), true);
            // 【変更 0.251】番号は文字のある枠だけで 1 から付ける。0.250 までは空の枠も数えた通し番号で、
            // 「枠 5」の次が「枠 32」のように飛んでいた (コードレビュー_0250 の R7)
            for (const [k, bx] of model.boxes.entries()) {
              place(paraEl({ items: [{ text: '枠 ' + (k + 1) + (bx.truncated ? ' (データが途中で終わっています)' : '') }] }, 'jtd-box'), true);
              if (!await flow(bx.blocks)) return pages;
            }
          }
          // 【追加 0.268】図 (JSSnapShot32) の中の文字。図の線・形はまだ描けないので、文字だけを図ごとに並べる
          if (model.snapTexts && model.snapTexts.length) {
            if (stale && stale()) return pages;
            toSingle();   // 【追加 0.273】
            place(paraEl({ items: [{ text: '図の中の文字 (図そのものと文字の位置は再現していません)' }] }, 'jtd-sec'), true);
            for (const [k, st] of model.snapTexts.entries()) {
              place(paraEl({ items: [{ text: '図 ' + (k + 1) }] }, 'jtd-box'), true);
              for (const t of st.texts) {   // 【変更 0.269】行ごとの書体 (端末に無い書体は名前から明朝系・ゴシック系の近い書体)
                const el = paraEl({ items: [{ text: t.s }] });
                if (t.font) el.style.fontFamily = fontStack([t.font]);
                place(el);
              }
            }
          }
          // 【追加 0.252】埋め込みの JPEG。本文の中の位置は分からないので、番号順に本文の後ろへ並べる。
          // 用紙の幅 (余白の内側 642px) を超えるときだけ縮める。大きさを先に決めておくので、読み込みを待たずに用紙へ割り付けられる
          // 【追加 0.255】文字枠・図形。重ね合わせの位置はまだ分からないので、番号順に本文の後ろへ並べる。
          // 幅は枠の寸法 (0.01mm) が読めたときはその寸法、読めないときは図形の大きさ (最大 500px)。縦横比は図形どおり
          const vecs = (model.vectors || []).filter(v => !framed.has(v));   // 【変更 0.260】用紙の上に重ねた図形は除く
          if (vecs.length) {
            if (stale && stale()) return pages;
            toSingle();   // 【追加 0.273】
            place(paraEl({ items: [{ text: '文書の中の文字枠・図形 (位置は再現していません)' }] }, 'jtd-sec'), true);
            place(paraEl({ items: [{ text: '地図などの画像への重ね合わせの位置はまだ分からないため、図形を 1 つずつ並べています。字体と描き方は近似です。' }] }, 'jtd-sec-note'), true);
            for (const [k, v] of vecs.entries()) {
              if (stale && stale()) return pages;
              if (urls && urls.closed) return pages;
              const label0 = v.texts.join(' ').trim(), label = label0.length > 60 ? label0.slice(0, 60) + '…' : label0;   // 【変更 0.270】図の文字が多いときは見出しを短く
              place(paraEl({ items: [{ text: '図形 ' + (k + 1) + (label ? ': ' + label : '') + (v.unsupportedRecords.length ? ' (未対応の描画命令があります)' : '') + (v.truncated ? ' (大きな図のため一部だけ描いています)' : '') }] }, 'jtd-box'), true);   // 【変更 0.276】truncated
              const url = imageUrl(v);   // 【変更 0.257】文書ごとに 1 つ (R2)
              const img = h('img', 'jtd-img jtd-vec');
              img.alt = label || '図形 ' + (k + 1);
              img.decoding = 'async';
              const w0 = v.geometry ? v.geometry.width / 100 * 96 / 25.4 : Math.min(500, v.width);
              const w = Math.max(8, Math.round(Math.min(innerW, w0, maxH * v.width / v.height)));   // 【変更 0.257】高さも (C1)
              img.style.width = w + 'px';
              img.style.height = Math.max(1, Math.round(w * v.height / v.width)) + 'px';
              img.src = url;
              const p = h('p', 'ofd-p jtd-fig');
              p.appendChild(img);
              place(p);
            }
          }
          const rest = model.images.filter(im => fm ? !framed.has(im) : !im.placement);   // 【変更 0.254】本文の位置に入れた画像は除く (0.260 書式付きでは用紙の上に重ねた画像)
          if (rest.length) {
            if (stale && stale()) return pages;
            toSingle();   // 【追加 0.273】
            place(paraEl({ items: [{ text: '文書の中の画像 (本文の中の位置は再現していません)' }] }, 'jtd-sec'), true);
            place(paraEl({ items: [{ text: '本文との対応が分からない画像を、文書に埋め込まれている順に並べています。大きさは原本と違うことがあります。' }] }, 'jtd-sec-note'), true);
            for (const [k, im] of rest.entries()) {
              if (stale && stale()) return pages;
              if (urls && urls.closed) return pages;
              place(paraEl({ items: [{ text: '画像 ' + (k + 1) + ' (' + im.width + ' × ' + im.height + ' 画素、' + (im.mime || 'image/jpeg').replace('image/', '').toUpperCase() + ')' }] }, 'jtd-box'), true);
              const url = imageUrl(im);
              const img = h('img', 'jtd-img');
              img.alt = '文書の中の画像 ' + (k + 1);
              img.decoding = 'async';
              const kz = Math.min(1, innerW / im.width, maxH / im.height);   // 【変更 0.257】高さも見る (C1)
              img.style.width = Math.round(im.width * kz) + 'px';
              img.style.height = Math.round(im.height * kz) + 'px';
              img.src = url;
              const p = h('p', 'ofd-p jtd-fig');
              p.appendChild(img);
              place(p);
            }
          }
          return pages;
        }
        // 【変更 0.253】sheets: [{ name, model }] (2 枚以上のとき)、active: 一太郎で開いたときに表示するシート。
        // render は current のシートを描く (切り替えは OfficeView.goJtdSheet)。stats も current のシートの数
        function jtdDoc(model, props, destroy, urls, sheets, active) {   // 【変更 0.252】urls (画像)
          const list = sheets && sheets.length > 1 ? sheets : null;
          return {
            kind: 'word', format: 'jtd', info: props, pages: 0, destroy,
            sheets: list ? list.map(x => ({ name: x.name })) : null,
            active: list ? active : 0,
            current: list ? active : 0,
            get stats() { return list ? list[this.current].model.stats : model.stats; },
            async render(host, o) {
              const k = this.current;
              const m = list ? list[k].model : model;
              let note = '';
              if (list) {
                note = 'この文書にはシートが ' + list.length + ' 枚あり、いまは ' + (k + 1) + ' 枚目「' + list[k].name + '」を表示しています' +
                  (k === active ? ' (一太郎で開いたときに表示されるシート)' : '') + '。ほかのシートは下の帯で切り替えられます。';
              }
              const pages = await renderJtd(m, host, o && o.stale, urls, note);
              if (!(o && o.stale && o.stale())) this.pages = pages.length;   // 【変更 0.257】止めた描き込みは書かない (R1)
              return pages;
            }
          };
        }
        const FILE_LIMIT = 300 * 1024 * 1024;
        // 中身の種類だけを見る (新しい形式 = ZIP なら、中の本体の場所から Excel / Word /
        // PowerPoint を見分け、文書のプロパティも読む)。外部ライブラリに渡す前に使う。
        //   返り値: { zip: true, kind: 'xlsx' | 'docx' | 'pptx' | null, info, sheets } / { zip: false }
        async function sniff(buf) {
          const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
          if (!(head[0] === 0x50 && head[1] === 0x4B)) return { zip: false };
          const out = { zip: true, kind: null, info: {}, sheets: null };
          try {
            const z = await openZip(buf);
            out.info = await readOoxmlProps(z);
            const off = relOfType(await readRels(z, ''), 'officeDocument');
            const main = (off ? off.target : '').toLowerCase();
            if (/^xl\/.*\.xml$/.test(main) || (!main && z.has('xl/workbook.xml'))) {
              out.kind = 'xlsx';
              const wb = await z.xml(main || 'xl/workbook.xml');
              if (wb) out.sheets = all(wb, 'sheet').map(s => ({ name: at(s, 'name') || '', state: at(s, 'state') || 'visible', kind: 'sheet' }));
            } else if (/^word\//.test(main) || (!main && z.has('word/document.xml'))) out.kind = 'docx';
            else if (/^ppt\//.test(main) || (!main && z.has('ppt/presentation.xml'))) out.kind = 'pptx';
          } catch (e) { /* 種類が分からなければ内蔵の読み取りに任せる */ }
          return out;
        }
        async function open(file, buf0) {
          if (file.size > FILE_LIMIT) throw new OfficeError('ファイルが大きすぎるため表示できません (300 MB まで)。');
          if (file.size === 0) throw new OfficeError('ファイルの中身が空です。');
          const buf = buf0 || await file.arrayBuffer();
          const head = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
          const urls = [];
          // 【変更 0.212】閉じた印 (urls.closed) を立て、閉じた後に読み終わった画像では URL を作らない
          // (外部のコードレビュー_0209 の R2)。0.211 までは、画像の読み出しを待っている間に文書を閉じると、
          // 読み終わった画像の URL を片付け済みの配列に足し、revoke されずに残った。
          const destroy = () => { urls.closed = true; for (const u of urls.splice(0)) URL.revokeObjectURL(u); if (urls.of) urls.of.clear(); };   // 【変更 0.257】urls.of: 一太郎の画像の URL の覚え
          try {
            if (head[0] === 0x50 && head[1] === 0x4B) {
              const z = await openZip(buf);
              const props = await readOoxmlProps(z);
              const rr = await readRels(z, '');
              const off = relOfType(rr, 'officeDocument');
              const main = (off ? off.target : '').toLowerCase();
              if (/^xl\//.test(main) || (!main && z.has('xl/workbook.xml'))) {
                if (/\.bin$/.test(main)) throw new OfficeError('Excel バイナリ ブック (.xlsb) には対応していません。');
                const wb = await readXlsx(z, { urls });
                return sheetDoc('xlsx', wb, props, urls, destroy);
              }
              if (/^word\//.test(main) || (!main && z.has('word/document.xml'))) {
                const d = new DocxDoc(z, { urls });
                await d.load();
                return wordDoc('docx', d, props, destroy);
              }
              if (/^ppt\//.test(main)) throw new OfficeError('PowerPoint の表示用ライブラリを読み込めなかったため、表示できません。');
              throw new OfficeError('Excel / Word のファイルとして読めませんでした (中身が ZIP ですが、ブックや文書が入っていません)。');
            }
            // 【追加 0.265】古い一太郎の形式。先頭が "DOC\0" で、128 バイト目に "JXW.JEX" がある (OLE の複合文書ではない)。
            // 一太郎文書ファイル解析フォルダの analysis_result/z_drive/round2/追加知見.md の 4。本文の読み方は未解明
            if (head[0] === 0x44 && head[1] === 0x4F && head[2] === 0x43 && head[3] === 0) {
              const tag = buf.byteLength >= 135 ? String.fromCharCode(...new Uint8Array(buf, 128, 7)) : '';
              throw new OfficeError(tag === 'JXW.JEX'
                ? '古い一太郎の形式 (JXW) の文書です。この形式には対応していません。一太郎・一太郎ビューアで開いてください。'
                : '古い形式の文書 (先頭が DOC) のようです。この形式には対応していません。');
            }
            if (head[0] === 0xD0 && head[1] === 0xCF && head[2] === 0x11 && head[3] === 0xE0) {
              const cfb = readCfb(buf);
              if (cfb.has('EncryptedPackage')) throw new OfficeError('パスワードで保護 (暗号化) されているため表示できません。');
              const props = readSummaryInfo(cfb.stream('\u0005SummaryInformation'));
              if (cfb.has('Workbook') || cfb.has('Book')) return sheetDoc('xls', readXls(cfb), props, urls, destroy);
              if (cfb.has('PowerPoint Document')) throw new OfficeError('PowerPoint 97-2003 形式 (.ppt) のファイルには対応していません。');
              // 【追加 0.247】一太郎文書 (本文は DocumentText)
              if (cfb.has('DocumentText')) {   // 【変更 0.249】枠の文字も (0.252 埋め込みの画像も)
                // 【変更 0.260】格納庫 (根、またはシートの /ObjectSheets/DocSheet/DOCS_nnnn) ごとに、埋め込みの画像・図形、
                // 画像の位置 (EmbeddingInfo・Frame)、枠の文字、用紙を読む (jtd.js の readEmbeds と同じ分け方)。
                // 0.259 は根のものだけを読んで 1 枚目のシートに出していた
                const partsOf = (...base) => {
                  const embeds = [], presses = [];
                  for (const nm of cfb.sub(...base, 'EmbedItems')) {
                    const m = /^Embedding (\d+)$/.exec(nm);
                    if (!m) continue;
                    const bytes = cfb.at(...base, 'EmbedItems', nm, 'Contents');
                    if (bytes) embeds.push({ n: +m[1], bytes });
                    const press = cfb.at(...base, 'EmbedItems', nm, '\u0003EmbeddedPress');   // 【追加 0.255】文字枠・図形
                    if (press) presses.push({ n: +m[1], bytes: press });
                  }
                  return {
                    embeds, presses, boxes: cfb.at(...base, 'LayoutBoxText'), view: cfb.at(...base, 'DocumentViewStyles'), font: cfb.at(...base, 'Font'),   // 【変更 0.261】font: 書体の表
                    header: cfb.at(...base, 'Header'),   // 【追加 0.267】ページ番号の書式
                    link: { info: cfb.at(...base, 'EmbedItems', 'EmbeddingInfo'), frame: cfb.at(...base, 'Frame') }
                  };
                };
                const rp = partsOf();
                const root = readJtd(cfb.stream('DocumentText'), false, rp.boxes, rp.embeds, rp.link, rp.presses, rp.view, rp.font, rp.header);   // 【変更 0.254】画像の本文の位置 (0.255 図形、0.260 用紙、0.267 ページ番号の書式)
                // 【追加 0.253】シート。読めないシートは空のシートとして並べる (ほかのシートは見られるように)
                let found = null;
                try { found = readJtdSheets(cfb); } catch (e) { console.warn('一太郎のシート:', e); found = null; }
                if (!found) return jtdDoc(root, props, destroy, urls);
                const sheets = found.sheets.map((x, i) => {
                  if (!i) return { name: x.name, model: root };
                  let m;
                  try { const q = partsOf('ObjectSheets', 'DocSheet', x.dir); m = readJtd(x.bytes, false, q.boxes, q.embeds, q.link, q.presses, q.view, q.font || rp.font, q.header || rp.header); }   // 【変更 0.260】シートの格納庫から
                  catch (e) { m = { blocks: [], boxes: [], images: [], vectors: [], formatted: null, anchors: [], warnings: ['このシートの本文を読めませんでした (' + (e && e.message || e) + ')。'], stats: { chars: 0, ruby: 0, tables: 0, pageBreaks: 0, boxes: 0, images: 0, unsupported: 0 } }; }
                  return { name: x.name, model: m };
                });
                return jtdDoc(root, props, destroy, urls, sheets, found.active);
              }
              if (cfb.has('JSCompDocument') || cfb.has('JustCompressedDocument')) throw new OfficeError('一太郎の圧縮形式 (.jttc など) には対応していません。');
              if (cfb.has('WordDocument')) {
                const model = readDoc(cfb);
                return {
                  kind: 'word', format: 'doc', info: props, pages: 0, destroy,
                  async render(host, o) {
                    const pages = await renderDoc(model, host, urls, o && o.stale);
                    this.pages = pages.length;
                    return pages;
                  }
                };
              }
              throw new OfficeError('Excel / Word のファイルとして読めませんでした (OLE 複合文書の中にブックや文書がありません)。');
            }
            // 【追加 0.247】OLE 複合文書でない一太郎文書は、本文の断片を拾い集める
            // 【変更 0.251】.jttc も (断片が無ければ一太郎の文言で断る。コードレビュー_0250 の R11)
            if (/\.(jtd|jtt|jttc)$/i.test(file.name || '')) return jtdDoc(readJtd(new Uint8Array(buf), true), {}, destroy);
            const t = new TextDecoder('latin1').decode(new Uint8Array(buf, 0, Math.min(1024, buf.byteLength)));
            if (/^\{\\rtf/.test(t)) throw new OfficeError('このファイルの中身は RTF 形式です。RTF の表示には対応していません。');
            if (/^\s*</.test(t)) throw new OfficeError('このファイルの中身は HTML / XML 形式です (Office 2003 XML などで保存されたもの)。この形式の表示には対応していません。');
            throw new OfficeError('Excel / Word のファイルとして読めませんでした。');
          } catch (e) {
            destroy();
            throw e;
          }
        }
        function sheetDoc(format, wb, props, urls, destroy) {
          let cur = null, req = 0;   // req: 頼まれた順の番号 (0.212)
          return {
            kind: 'sheet', format, info: props, sheets: wb.sheets, active: wb.active,
            destroy() { if (cur) cur.destroy(); cur = null; destroy(); },
            // シート 1 枚を描く。返り値の root を画面に入れてから start() を呼ぶ。
            async sheet(i, scroller) {
              const my = ++req;
              if (cur) { cur.destroy(); cur = null; }
              const s = wb.sheets[i];
              if (!s) return null;
              if (s.kind !== 'sheet' || !s.load) {
                const root = h('div', 'ocs-root');
                root.appendChild(h('div', 'oc-note', s.kind === 'chart' ? 'このシートはグラフシートです。グラフの表示には対応していません。' :
                  'このシートは表示に対応していない種類 (ダイアログ・マクロなど) です。'));
                return { root, start: async () => {}, destroy() {} };
              }
              const sh = await s.load();
              const v = new SheetView(wb, sh, scroller);
              const root = await v.build();
              // 【追加 0.212】組み立てている間に別のシートが頼まれていたら、この分は捨てる
              // (cur が後の分だけを指し、先の分は文書を閉じても destroy されなかった。コードレビュー_0209 の M2)
              if (my !== req) { v.destroy(); return null; }
              cur = v;
              return { root, start: () => v.start(), destroy: () => v.destroy(), view: v };
            }
          };
        }
        function wordDoc(format, d, props, destroy) {
          return {
            kind: 'word', format, info: props, pages: 0, destroy,
            async render(host, o) {
              await d.render(host, o || {});
              this.pages = d.pages ? d.pages.length : 0;
              return d.pages;
            }
          };
        }
        // -------------------------------------------------------------------------------------------------
        // 【追加 0.179】CSV / TSV を表にする (テキスト表示の「表」の形)
        //
        // 区切り文字で分けた文字列を、Excel のシートと同じ模型にして SheetView で描く。
        // 値は文字のまま扱う (先頭の 0 や長い番号を数値に直さない)。数値に見える欄だけ
        // 右に寄せる。列の幅は先頭 2,000 行の文字数から決める。
        // -------------------------------------------------------------------------------------------------
        // RFC 4180 の CSV: 「"」で囲んだ欄の中の区切り文字・改行・「""」(引用符そのもの) を扱う
        function parseDelimited(text, delim, maxCells) {
          const rows = [];
          const n = text.length;
          let row = [], i = 0, cells = 0;
          while (i < n) {
            let v;
            if (text.charCodeAt(i) === 34) {                 // " で始まる欄
              let j = i + 1, s = '';
              for (;;) {
                const k = text.indexOf('"', j);
                if (k < 0) { s += text.slice(j); j = n; break; }
                s += text.slice(j, k);
                if (text.charCodeAt(k + 1) === 34) { s += '"'; j = k + 2; continue; }
                j = k + 1;
                break;
              }
              // 閉じた引用符の後ろに残った文字 (崩れた CSV) は、そのまま足す
              let e = j;
              while (e < n && text[e] !== delim && text[e] !== '\n' && text[e] !== '\r') e++;
              v = s + text.slice(j, e);
              i = e;
            } else {
              let e = i;
              while (e < n && text[e] !== delim && text[e] !== '\n' && text[e] !== '\r') e++;
              v = text.slice(i, e);
              i = e;
            }
            row.push(v);
            if (i >= n) break;
            if (text[i] === delim) { i++; if (i >= n) row.push(''); continue; }
            // 行の終わり (\r\n・\n・\r)
            if (text[i] === '\r' && text[i + 1] === '\n') i++;
            i++;
            rows.push(row);
            cells += row.length;
            row = [];
            if (cells > maxCells) return { rows, cut: true };
          }
          if (row.length) rows.push(row);
          return { rows, cut: false };
        }
        function guessDelimiter(text) {
          const head = text.slice(0, 20000).split(/\r\n|\n|\r/).slice(0, 30).join('\n');
          const count = (ch) => head.split(ch).length - 1;
          const t = count('\t'), c = count(','), s = count(';');
          if (t > c && t >= s) return '\t';
          if (s > c * 2) return ';';
          return ',';
        }
        function textTable(text, opts) {
          const o = opts || {};
          const delim = o.delimiter || guessDelimiter(text);
          const { rows, cut } = parseDelimited(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text, delim, 3000000);
          const sh = {
            rows: new Map(), cols: [], merges: [], links: new Map(), drawings: [], freeze: null,
            showGrid: true, showZeros: true, defRowHt: null, defColW: null, baseColW: 8, zeroHeight: false
          };
          const NUM = /^\s*[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[eE][-+]?\d+)?%?\s*$/;
          const widths = [];
          rows.forEach((r, ri) => {
            const cells = new Map();
            let lines = 1;
            for (let ci = 0; ci < r.length; ci++) {
              let v = r[ci];
              if (v === '') continue;
              // 欄の中の改行は、折り返し・上揃えにして、行をその行数分の高さにする
              let s = NUM.test(v) ? 1 : 0;
              if (/[\r\n]/.test(v)) {
                v = v.replace(/\r\n?/g, '\n');
                lines = Math.max(lines, Math.min(10, v.split('\n').length));
                s = 2;
              }
              cells.set(ci + 1, { v, t: 's', s, rich: null });
              if (ri < 2000) {
                let w = 0;
                for (let k = 0; k < v.length && w < 80; k++) w += v.charCodeAt(k) > 0xFF ? 2 : 1;
                if (!(widths[ci] >= w)) widths[ci] = w;
              }
            }
            sh.rows.set(ri + 1, { ht: lines > 1 ? lines * 13.5 : null, hidden: false, s: null, cells });
          });
          widths.forEach((w, ci) => {
            if (w) sh.cols.push({ min: ci + 1, max: ci + 1, width: Math.min(60, Math.max(8.43, w * 0.95 + 1.2)), hidden: false, s: 0 });
          });
          const xf = (h, wrap) => ({ font: null, fill: null, border: null, align: h || wrap ? { h, wrap, v: wrap ? 'top' : undefined } : null, fmt: '@' });
          const wb = {
            format: 'csv', date1904: false, active: 0, defaultFont: { name: 'ＭＳ Ｐゴシック', sz: 11 },
            xfs: [xf(null), xf('right'), xf(null, true)],
            sheets: [{ name: o.name || 'CSV', state: 'visible', kind: 'sheet', load: async () => sh }]
          };
          const doc = sheetDoc('csv', wb, {}, [], () => {});
          doc.rowCount = rows.length;
          doc.cut = cut;
          doc.delimiter = delim;
          return doc;
        }
        return { open, sniff, textTable, parseDelimited, OfficeError, NumFmt };   // 【変更 0.183】parseDelimited (文字の縮小画像の表)
      })();
    