(() => {
	const t = /* @__PURE__ */ new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ c >>> 1 : c >>> 1;
		t[i] = c >>> 0;
	}
	return t;
})();
const SBOX = /* @__PURE__ */ new Uint8Array(256);
const T0 = /* @__PURE__ */ new Uint32Array(256);
const T1 = /* @__PURE__ */ new Uint32Array(256);
const T2 = /* @__PURE__ */ new Uint32Array(256);
const T3 = /* @__PURE__ */ new Uint32Array(256);
(() => {
	const pow = /* @__PURE__ */ new Uint8Array(256), log = /* @__PURE__ */ new Uint8Array(256);
	for (let i = 0, x = 1; i < 255; i++) {
		pow[i] = x;
		log[x] = i;
		x ^= x << 1 ^ (x & 128 ? 283 : 0);
		x &= 255;
	}
	for (let i = 0; i < 256; i++) {
		let s = i ? pow[(255 - log[i]) % 255] : 0;
		s = s ^ (s << 1 | s >> 7) ^ (s << 2 | s >> 6) ^ (s << 3 | s >> 5) ^ (s << 4 | s >> 4) ^ 99;
		SBOX[i] = s & 255;
	}
	const x2 = (v) => (v << 1 ^ (v & 128 ? 283 : 0)) & 255;
	for (let i = 0; i < 256; i++) {
		const s = SBOX[i], s2 = x2(s), s3 = s2 ^ s;
		const t = (s2 << 24 | s << 16 | s << 8 | s3) >>> 0;
		T0[i] = t;
		T1[i] = (t >>> 8 | t << 24) >>> 0;
		T2[i] = (t >>> 16 | t << 16) >>> 0;
		T3[i] = (t >>> 24 | t << 8) >>> 0;
	}
})();
// src/office-core/prelude.ts
const XL_INDEXED = "000000,FFFFFF,FF0000,00FF00,0000FF,FFFF00,FF00FF,00FFFF,000000,FFFFFF,FF0000,00FF00,0000FF,FFFF00,FF00FF,00FFFF,800000,008000,000080,808000,800080,008080,C0C0C0,808080,9999FF,993366,FFFFCC,CCFFFF,660066,FF8080,0066CC,CCCCFF,000080,FF00FF,FFFF00,00FFFF,800080,800000,008080,0000FF,00CCFF,CCFFFF,CCFFCC,FFFF99,99CCFF,FF99CC,CC99FF,FFCC99,3366FF,33CCCC,99CC00,FFCC00,FF9900,FF6600,666699,969696,003366,339966,003300,333300,993300,993366,333399,333333".split(",").map((s) => "#" + s);
// src/office-core/numfmt.ts
const NumFmt = (() => {
	const BUILTIN = {
		0: "General",
		1: "0",
		2: "0.00",
		3: "#,##0",
		4: "#,##0.00",
		5: "\"¥\"#,##0;\"¥\"\\-#,##0",
		6: "\"¥\"#,##0;[Red]\"¥\"\\-#,##0",
		7: "\"¥\"#,##0.00;\"¥\"\\-#,##0.00",
		8: "\"¥\"#,##0.00;[Red]\"¥\"\\-#,##0.00",
		9: "0%",
		10: "0.00%",
		11: "0.00E+00",
		12: "# ?/?",
		13: "# ??/??",
		14: "yyyy/m/d",
		15: "d-mmm-yy",
		16: "d-mmm",
		17: "mmm-yy",
		18: "h:mm AM/PM",
		19: "h:mm:ss AM/PM",
		20: "h:mm",
		21: "h:mm:ss",
		22: "yyyy/m/d h:mm",
		27: "[$-411]ge.m.d",
		28: "[$-411]ggge\"年\"m\"月\"d\"日\"",
		29: "[$-411]ggge\"年\"m\"月\"d\"日\"",
		30: "m/d/yy",
		31: "yyyy\"年\"m\"月\"d\"日\"",
		32: "h\"時\"mm\"分\"",
		33: "h\"時\"mm\"分\"ss\"秒\"",
		34: "yyyy\"年\"m\"月\"",
		35: "m\"月\"d\"日\"",
		36: "[$-411]ge.m.d",
		37: "#,##0;\\-#,##0",
		38: "#,##0;[Red]\\-#,##0",
		39: "#,##0.00;\\-#,##0.00",
		40: "#,##0.00;[Red]\\-#,##0.00",
		41: "_ * #,##0_ ;_ * \\-#,##0_ ;_ * \"-\"_ ;_ @_ ",
		42: "_ \"¥\"* #,##0_ ;_ \"¥\"* \\-#,##0_ ;_ \"¥\"* \"-\"_ ;_ @_ ",
		43: "_ * #,##0.00_ ;_ * \\-#,##0.00_ ;_ * \"-\"??_ ;_ @_ ",
		44: "_ \"¥\"* #,##0.00_ ;_ \"¥\"* \\-#,##0.00_ ;_ \"¥\"* \"-\"??_ ;_ @_ ",
		45: "mm:ss",
		46: "[h]:mm:ss",
		47: "mm:ss.0",
		48: "##0.0E+0",
		49: "@",
		50: "[$-411]ge.m.d",
		51: "[$-411]ggge\"年\"m\"月\"d\"日\"",
		52: "yyyy\"年\"m\"月\"",
		53: "m\"月\"d\"日\"",
		54: "[$-411]ggge\"年\"m\"月\"d\"日\"",
		55: "yyyy\"年\"m\"月\"",
		56: "m\"月\"d\"日\"",
		57: "[$-411]ge.m.d",
		58: "[$-411]ggge\"年\"m\"月\"d\"日\""
	};
	const COLORS = {
		black: "#000000",
		blue: "#0000FF",
		cyan: "#00FFFF",
		green: "#00FF00",
		magenta: "#FF00FF",
		red: "#FF0000",
		white: "#FFFFFF",
		yellow: "#FFFF00",
		"黒": "#000000",
		"青": "#0000FF",
		"水": "#00FFFF",
		"緑": "#00FF00",
		"紫": "#FF00FF",
		"赤": "#FF0000",
		"白": "#FFFFFF",
		"黄": "#FFFF00"
	};
	const ERAS = [
		{
			t: Date.UTC(2019, 4, 1),
			y: 2019,
			n: [
				"R",
				"令",
				"令和"
			]
		},
		{
			t: Date.UTC(1989, 0, 8),
			y: 1989,
			n: [
				"H",
				"平",
				"平成"
			]
		},
		{
			t: Date.UTC(1926, 11, 25),
			y: 1926,
			n: [
				"S",
				"昭",
				"昭和"
			]
		},
		{
			t: Date.UTC(1912, 6, 30),
			y: 1912,
			n: [
				"T",
				"大",
				"大正"
			]
		},
		{
			t: Date.UTC(1868, 8, 8),
			y: 1868,
			n: [
				"M",
				"明",
				"明治"
			]
		}
	];
	const MON = [
		"January",
		"February",
		"March",
		"April",
		"May",
		"June",
		"July",
		"August",
		"September",
		"October",
		"November",
		"December"
	];
	const DAY = [
		"Sunday",
		"Monday",
		"Tuesday",
		"Wednesday",
		"Thursday",
		"Friday",
		"Saturday"
	];
	const JDAY = [
		"日",
		"月",
		"火",
		"水",
		"木",
		"金",
		"土"
	];
	const cache = /* @__PURE__ */ new Map();
	const DB_DIGITS = [
		"〇一二三四五六七八九",
		"〇壱弐参四伍六七八九",
		"０１２３４５６７８９"
	];
	const DB_SMALL = [
		[
			"",
			"十",
			"百",
			"千"
		],
		[
			"",
			"拾",
			"百",
			"阡"
		],
		[
			"",
			"十",
			"百",
			"千"
		]
	];
	const DB_BIG = [
		[
			"",
			"万",
			"億",
			"兆",
			"京"
		],
		[
			"",
			"萬",
			"億",
			"兆",
			"京"
		],
		[
			"",
			"万",
			"億",
			"兆",
			"京"
		]
	];
	/** 数字を 1 字ずつ置き換える (数字でない字はそのまま) */
	function dbDigits(s, k) {
		const D = DB_DIGITS[k - 1];
		return s.replace(/[0-9]/g, (c) => D[c.charCodeAt(0) - 48]);
	}
	/** 0 以上の整数の文字列 (数字だけ) を位取りで書く */
	function dbPlace(int, k) {
		const D = DB_DIGITS[k - 1], sm = DB_SMALL[k - 1], bg = DB_BIG[k - 1];
		const ds = int.replace(/^0+(?=\d)/, "");
		if (/^0*$/.test(ds)) return D[0];
		if (ds.length > 20) return dbDigits(ds, k);
		let out = "";
		for (let g = Math.ceil(ds.length / 4) - 1; g >= 0; g--) {
			const end = ds.length - g * 4, grp = ds.slice(Math.max(0, end - 4), end);
			let part = "";
			for (let i = 0; i < grp.length; i++) {
				const d = grp.charCodeAt(i) - 48, pos = grp.length - 1 - i;
				if (!d) continue;
				part += (d === 1 && pos > 0 && k !== 2 ? "" : D[d]) + sm[pos];
			}
			if (part) out += part + bg[g];
		}
		return out;
	}
	/** G/標準 の結果 (-1234.5・1.2E+20 など) を位取りにする。小数・指数は 1 字ずつ */
	function dbGeneral(s, k) {
		const m = /^(-?)(\d+)(.*)$/.exec(s);
		if (!m || /E/i.test(m[3])) return dbDigits(s, k);
		return m[1] + dbPlace(m[2], k) + dbDigits(m[3], k);
	}
	/** 書式の文字 (lit) を守って、数字を置き換える */
	function dbNumberText(sec, make) {
		const lits = [];
		const toks = sec.toks.map((t) => t.t === "lit" ? {
			...t,
			s: String.fromCharCode(57344 + lits.push(t.s || "") - 1)
		} : t);
		const raw = make({
			...sec,
			toks
		});
		return (sec.place ? dbDigits(raw.replace(/\d[\d,]*/, (x) => dbPlace(x.replace(/,/g, ""), sec.dbnum)), sec.dbnum) : dbDigits(raw, sec.dbnum)).replace(/[\uE000-\uF8FF]/g, (c) => lits[c.charCodeAt(0) - 57344] ?? c);
	}
	function splitSections(code) {
		const out = [];
		let cur = "", q = false, br = false;
		for (let i = 0; i < code.length; i++) {
			const c = code[i];
			if (q) {
				cur += c;
				if (c === "\"") q = false;
				continue;
			}
			if (c === "\"") {
				q = true;
				cur += c;
				continue;
			}
			if (c === "\\" && i + 1 < code.length) {
				cur += c + code[++i];
				continue;
			}
			if (br) {
				cur += c;
				if (c === "]") br = false;
				continue;
			}
			if (c === "[") {
				br = true;
				cur += c;
				continue;
			}
			if (c === ";") {
				out.push(cur);
				cur = "";
				continue;
			}
			cur += c;
		}
		out.push(cur);
		return out;
	}
	function parseSection(s) {
		const sys = /\[\$-(F800|x-sysdate)\]/i.test(s) ? "[$-411]yyyy\"年\"m\"月\"d\"日\"dddd" : /\[\$-(F400|x-systime)\]/i.test(s) ? "h:mm:ss" : "";
		if (sys) s = (s.match(/\[[^\]$]*\]/g) || []).filter((b) => !/^\[(h+|m+|s+)\]$/i.test(b)).join("") + sys;
		const sec = {
			toks: [],
			color: null,
			cond: null,
			isDate: false,
			isText: false,
			isGeneral: false,
			jp: false,
			gannen: false,
			hasDigits: false
		};
		const T = sec.toks;
		const lit = (x) => {
			const last = T[T.length - 1];
			if (last && last.t === "lit") last.s += x;
			else T.push({
				t: "lit",
				s: x
			});
		};
		for (let i = 0; i < s.length;) {
			const c = s[i];
			if (c === "\"") {
				const j = s.indexOf("\"", i + 1);
				lit(j < 0 ? s.slice(i + 1) : s.slice(i + 1, j));
				i = j < 0 ? s.length : j + 1;
				continue;
			}
			if (c === "\\") {
				lit(s[i + 1] || "");
				i += 2;
				continue;
			}
			if (c === "_") {
				lit(" ");
				i += 2;
				continue;
			}
			if (c === "*") {
				i += 2;
				continue;
			}
			if (c === "[") {
				const j = s.indexOf("]", i);
				const body = j < 0 ? s.slice(i + 1) : s.slice(i + 1, j);
				i = j < 0 ? s.length : j + 1;
				let m;
				if (COLORS[body.toLowerCase()] || COLORS[body]) sec.color = COLORS[body.toLowerCase()] || COLORS[body];
				else if (m = /^color\s*(\d+)$/i.exec(body)) sec.color = XL_INDEXED[Math.min(63, Number(m[1]) + 7)] || null;
				else if (m = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+(?:E[+-]?\d+)?)$/i.exec(body)) sec.cond = {
					op: m[1],
					v: Number(m[2])
				};
				else if (m = /^DBNum([123])$/i.exec(body)) sec.dbnum = Number(m[1]);
				else if (body === "QdPlace") sec.place = true;
				else if (/^(h+|m+|s+)$/i.test(body)) {
					T.push({
						t: "el",
						u: body[0].toLowerCase(),
						n: body.length
					});
					sec.isDate = true;
				} else if (body[0] === "$") {
					const dash = body.indexOf("-");
					const sym = dash < 0 ? body.slice(1) : body.slice(1, dash);
					if (sym) lit(sym);
					const loc = dash < 0 ? "" : body.slice(dash + 1);
					if (/411|ja-JP/i.test(loc)) sec.jp = true;
					if (/gannen/i.test(loc)) {
						sec.jp = true;
						sec.gannen = true;
					}
				}
				continue;
			}
			if (/^general/i.test(s.slice(i, i + 7))) {
				T.push({ t: "gen" });
				sec.isGeneral = true;
				i += 7;
				continue;
			}
			if (s.slice(i, i + 4) === "G/標準") {
				T.push({ t: "gen" });
				sec.isGeneral = true;
				i += 4;
				continue;
			}
			if (/^am\/pm/i.test(s.slice(i, i + 5))) {
				T.push({
					t: "ampm",
					f: 2
				});
				sec.isDate = true;
				i += 5;
				continue;
			}
			if (/^a\/p/i.test(s.slice(i, i + 3))) {
				T.push({
					t: "ampm",
					f: 1
				});
				sec.isDate = true;
				i += 3;
				continue;
			}
			if (c === "0" || c === "#" || c === "?") {
				T.push({
					t: "d",
					c
				});
				sec.hasDigits = true;
				i++;
				continue;
			}
			if (c === ".") {
				T.push({ t: "dot" });
				i++;
				continue;
			}
			if (c === ",") {
				T.push({ t: "comma" });
				i++;
				continue;
			}
			if (c === "%") {
				T.push({ t: "pct" });
				i++;
				continue;
			}
			if (c === "@") {
				T.push({ t: "at" });
				sec.isText = true;
				i++;
				continue;
			}
			if ((c === "E" || c === "e") && (s[i + 1] === "+" || s[i + 1] === "-") && sec.hasDigits) {
				T.push({
					t: "exp",
					plus: s[i + 1] === "+"
				});
				i += 2;
				continue;
			}
			if (c === "/") {
				T.push({ t: "slash" });
				i++;
				continue;
			}
			const lc = c.toLowerCase();
			if ("ymdhsgeab".includes(lc) && !(lc === "b" && !/^b{2,4}/i.test(s.slice(i)))) {
				let j = i;
				while (j < s.length && s[j].toLowerCase() === lc) j++;
				T.push({
					t: "dt",
					c: lc === "b" ? "y" : lc,
					n: j - i
				});
				sec.isDate = true;
				i = j;
				continue;
			}
			lit(c);
			i++;
		}
		if (sec.isDate) {
			const dts = T.filter((t) => t.t === "dt" || t.t === "el");
			dts.forEach((t, k) => {
				if (t.t !== "dt" || t.c !== "m" || (t.n || 0) > 2) return;
				const prev = dts[k - 1], next = dts[k + 1];
				if (prev && (prev.c === "h" || prev.t === "el" && prev.u === "h") || next && (next.c === "s" || next.t === "el" && next.u === "s")) t.min = true;
			});
			sec.hasAmpm = T.some((t) => t.t === "ampm");
			for (let k = 0; k < T.length - 1; k++) if (T[k].t === "dot" && k > 0 && (T[k - 1].c === "s" || T[k - 1].u === "s")) {
				let n = 0;
				while (T[k + 1 + n] && T[k + 1 + n].t === "d" && T[k + 1 + n].c === "0") n++;
				if (n) T.splice(k, n + 1, {
					t: "fs",
					n
				});
			}
		} else analyzeNumber(sec);
		return sec;
	}
	function analyzeNumber(sec) {
		const T = sec.toks;
		sec.pct = T.filter((t) => t.t === "pct").length;
		const di = T.findIndex((t) => t.t === "dot");
		const ei = T.findIndex((t) => t.t === "exp");
		const si = T.findIndex((t) => t.t === "slash");
		const digitIdx = T.map((t, i) => t.t === "d" ? i : -1).filter((i) => i >= 0);
		sec.frac = si >= 0 && digitIdx.some((i) => i < si) && (digitIdx.some((i) => i > si) || !!(T[si + 1] && T[si + 1].t === "lit" && /^\d/.test(T[si + 1].s || "")));
		const intEnd = di >= 0 ? di : ei >= 0 ? ei : T.length;
		const intDigits = digitIdx.filter((i) => i < intEnd);
		const firstD = intDigits.length ? intDigits[0] : -1, lastD = intDigits.length ? intDigits[intDigits.length - 1] : -1;
		sec.thousands = T.some((t, i) => t.t === "comma" && i > firstD && i < lastD);
		if (digitIdx.length) {
			for (let i = 0; i < digitIdx[0]; i++) if (T[i].t === "comma") T[i] = {
				t: "lit",
				s: ","
			};
		}
		let scale = 0;
		const lastDigit = digitIdx.length ? digitIdx[digitIdx.length - 1] : -1;
		const scaleFrom = sec.frac || ei >= 0 ? -1 : di >= 0 ? Math.max(lastDigit, di) : lastD;
		if (scaleFrom >= 0) for (let i = scaleFrom + 1; i < T.length && T[i].t === "comma"; i++) scale++;
		if (!sec.frac && ei < 0 && di > 0) for (let i = di - 1; i > lastD && T[i].t === "comma"; i--) scale++;
		sec.scale = scale;
		sec.dec = di >= 0 ? digitIdx.filter((i) => i > di && (ei < 0 || i < ei)).length : 0;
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
		const own = custom ? custom.get(id) : void 0;
		if (own !== void 0) return own;
		return BUILTIN[id] !== void 0 ? BUILTIN[id] : "General";
	}
	function isDateCode(code) {
		return compile(code || "General")[0]?.isDate;
	}
	function general(v, width) {
		if (!isFinite(v)) return String(v);
		if (v === 0) return "0";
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
		let [m, e] = v.toExponential(d).split("e");
		if (m.indexOf(".") >= 0) m = m.replace(/0+$/, "").replace(/\.$/, "");
		const en = Number(e);
		return m + "E" + (en < 0 ? "-" : "+") + String(Math.abs(en)).padStart(2, "0");
	}
	function pickSection(all, v) {
		const nums = all.filter((s) => !(s.isText && !s.hasDigits && !s.isDate));
		const secs = nums.length ? nums : all;
		const n = secs.length;
		if (secs.some((s) => s.cond)) {
			for (let i = 0; i < Math.min(2, n); i++) {
				const c = secs[i].cond;
				if (c && test(c, v)) return {
					sec: secs[i],
					abs: c.op.startsWith("<") && c.v <= 0
				};
				if (!c && i === 0) return {
					sec: secs[0],
					abs: false
				};
			}
			return {
				sec: secs[Math.min(2, n - 1)],
				abs: false
			};
		}
		if (n === 1 || v > 0) return {
			sec: secs[0],
			abs: false
		};
		if (v < 0) return {
			sec: secs[1] || secs[0],
			abs: n >= 2
		};
		return {
			sec: n >= 3 ? secs[2] : secs[0],
			abs: false
		};
	}
	function test(c, v) {
		switch (c.op) {
			case "<": return v < c.v;
			case "<=": return v <= c.v;
			case ">": return v > c.v;
			case ">=": return v >= c.v;
			case "=": return v === c.v;
			case "<>": return v !== c.v;
		}
		return false;
	}
	function fmtNumber(v, sec, abs, width) {
		const T = sec.toks;
		if (!sec.hasDigits) {
			let out = "";
			for (const t of T) if (t.t === "lit") out += t.s;
			else if (t.t === "gen") out += general(abs ? Math.abs(v) : v, width);
			return (v < 0 && !abs ? "-" : "") + out;
		}
		let x = v * Math.pow(100, sec.pct) / Math.pow(1e3, sec.scale);
		const neg = x < 0 && !abs;
		x = Math.abs(x);
		if (sec.frac) {
			const fr = fmtFraction(x, sec);
			return (neg && !fr.zero ? "-" : "") + fr.text;
		}
		let expPart = null;
		if (sec.expAt >= 0) {
			const intPh = T.slice(0, sec.dotAt >= 0 ? sec.dotAt : sec.expAt).filter((t) => t.t === "d").length || 1;
			let e = x === 0 ? 0 : Math.floor(Math.log10(x));
			if (intPh > 1) e = Math.floor(e / intPh) * intPh;
			else e = e - (intPh - 1);
			let m = x === 0 ? 0 : x / Math.pow(10, e);
			const rd = (n, k) => {
				const [a1, b1 = "0"] = String(Number(n.toPrecision(15))).split("e");
				const sh = Math.round(Number(a1 + "e" + (Number(b1) + k)));
				return Number(sh + "e" + -k);
			};
			if (rd(m, Math.min(20, sec.dec)) >= Math.pow(10, intPh)) {
				if (intPh > 1) {
					m /= Math.pow(10, intPh);
					e += intPh;
				} else {
					m /= 10;
					e += 1;
				}
			}
			x = m;
			expPart = e;
		}
		const dd = Math.min(20, sec.dec);
		const shift = (n, k) => {
			const [mm, ee = "0"] = String(n).split("e");
			return Number(mm + "e" + (Number(ee) + k));
		};
		let s;
		const rr = x < 1e15 ? shift(Math.round(shift(Number(x.toPrecision(15)), dd)), -dd) : x;
		s = fixed15(isFinite(rr) ? rr : x, dd);
		let [ip, fp] = s.split(".");
		fp = fp || "";
		if (ip === "0") ip = "";
		const intToks = [];
		for (let i = 0; i < sec.intEnd; i++) intToks.push(T[i]);
		const intOut = fillInt(intToks, ip, sec.thousands);
		let decOut = "";
		if (sec.dotAt >= 0) {
			const end = sec.expAt >= 0 ? sec.expAt : T.length;
			const decToks = T.slice(sec.dotAt + 1, end);
			const ph = decToks.filter((t) => t.t === "d");
			let keep = fp.length;
			for (let k = ph.length - 1; k >= 0 && keep > 0; k--) {
				if (ph[k].c === "0") break;
				if (fp[k] === "0") keep = k;
				else break;
			}
			let di = 0;
			decOut = ".";
			for (const t of decToks) if (t.t === "d") {
				if (di < keep) decOut += fp[di];
				else if (t.c === "0") decOut += "0";
				else if (t.c === "?") decOut += " ";
				di++;
			} else if (t.t === "lit") decOut += t.s;
			else if (t.t === "pct") decOut += "%";
		}
		let out = intOut + decOut;
		if (expPart !== null) {
			const et = T[sec.expAt];
			const after = T.slice(sec.expAt + 1);
			const nz = after.filter((t) => t.t === "d" && t.c === "0").length || 1;
			out += "E" + (expPart < 0 ? "-" : et.plus ? "+" : "") + String(Math.abs(expPart)).padStart(nz, "0");
			for (const t of after) if (t.t === "lit") out += t.s;
			else if (t.t === "pct") out += "%";
		} else if (sec.dotAt < 0) for (let i = sec.intEnd; i < T.length; i++) {
			const t = T[i];
			if (t.t === "lit") out += t.s;
			else if (t.t === "pct") out += "%";
		}
		return (neg && /[1-9]/.test(s) ? "-" : "") + out;
	}
	function fixed15(n, dd) {
		if (!(n > 0) || !isFinite(n)) return 0 .toFixed(dd);
		const [mm, ee] = n.toExponential(14).split("e");
		const digs = mm.replace(".", "");
		const il = Number(ee) + 1;
		let ip, fp;
		if (il <= 0) {
			ip = "0";
			fp = "0".repeat(-il) + digs;
		} else if (il >= digs.length) {
			ip = digs + "0".repeat(il - digs.length);
			fp = "";
		} else {
			ip = digs.slice(0, il);
			fp = digs.slice(il);
		}
		fp = fp.padEnd(dd, "0").slice(0, dd);
		return dd > 0 ? ip + "." + fp : ip;
	}
	function fillInt(toks, digits, thousands) {
		const ph = toks.filter((t) => t.t === "d");
		if (thousands) {
			const minDigits = (() => {
				let n = 0;
				for (const t of ph.slice().reverse()) {
					if (t.c === "#") break;
					n++;
				}
				return n;
			})();
			let d = digits.padStart(minDigits, "0");
			d = d.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
			let out = "", placed = false;
			for (const t of toks) if (t.t === "d" || t.t === "comma") {
				if (!placed) {
					out += d;
					placed = true;
				}
			} else if (t.t === "lit") out += t.s;
			else if (t.t === "pct") out += "%";
			else if (t.t === "gen") out += d;
			return out;
		}
		if (!ph.length) {
			let out = "";
			for (const t of toks) if (t.t === "lit") out += t.s;
			else if (t.t === "pct") out += "%";
			return out + digits;
		}
		let di = digits.length - 1;
		const parts = [];
		let seen = 0;
		for (let k = toks.length - 1; k >= 0; k--) {
			const t = toks[k];
			if (t.t === "d") {
				seen++;
				let ch;
				if (di >= 0) ch = digits[di--];
				else ch = t.c === "0" ? "0" : t.c === "?" ? " " : "";
				if (seen === ph.length && di >= 0) {
					ch = digits.slice(0, di + 1) + ch;
					di = -1;
				}
				parts.push(ch);
			} else if (t.t === "lit") parts.push(t.s || "");
			else if (t.t === "pct") parts.push("%");
		}
		return parts.reverse().join("");
	}
	function fmtFraction(x, sec) {
		const T = sec.toks;
		const si = T.findIndex((t) => t.t === "slash");
		const denToks = [];
		let denEnd = si + 1;
		for (; denEnd < T.length && T[denEnd].t === "d"; denEnd++) denToks.push(T[denEnd]);
		let fixedDen = null;
		let suffix = "";
		if (!denToks.length) {
			let ds = "";
			for (; denEnd < T.length; denEnd++) {
				const t = T[denEnd];
				if (t.t === "lit") {
					const mm = /^(\s*)(\d*)([\s\S]*)$/.exec(t.s || "");
					if (!ds && !mm[2] && !mm[3]) continue;
					ds += mm[2];
					if (mm[3]) {
						suffix += mm[3];
						denEnd++;
						break;
					}
				} else if (t.t === "d" && t.c === "0" && ds) ds += "0";
				else break;
			}
			if (ds) fixedDen = Number(ds);
		}
		let prefix = "";
		for (let i = 0; i < T.length && T[i].t !== "d"; i++) if (T[i].t === "lit") prefix += T[i].s || "";
		for (let i = denEnd; i < T.length; i++) {
			const t = T[i];
			if (t.t === "lit") suffix += t.s || "";
			else if (t.t === "pct") suffix += "%";
		}
		let numStart = si - 1;
		while (numStart >= 0 && T[numStart].t === "d") numStart--;
		const hasInt = T.slice(0, numStart + 1).some((t) => t.t === "d");
		let ip = hasInt ? Math.floor(x) : 0;
		let f = x - ip;
		let nmr, den;
		if (fixedDen) {
			den = fixedDen;
			nmr = Math.round(Number((Number(f.toPrecision(15)) * den).toPrecision(15)));
		} else {
			const maxDen = Math.pow(10, Math.min(4, Math.max(1, denToks.length))) - 1;
			[nmr, den] = bestFrac(f, maxDen);
		}
		if (hasInt && nmr === den && den > 0) {
			ip += 1;
			nmr = 0;
		}
		const numToks = T.slice(numStart + 1, si).filter((t) => t.t === "d");
		const denW = fixedDen ? String(fixedDen).length : denToks.length;
		const fill = (str, toks, left) => {
			const pad = toks.slice(0, Math.max(0, toks.length - str.length)).map((t) => t.c === "?" ? " " : t.c === "0" ? "0" : "").join("");
			return left ? pad + str : str + pad;
		};
		let sep = "";
		if (hasInt) {
			let k = numStart;
			while (k >= 0 && T[k].t !== "d") {
				if (T[k].t === "lit") sep = (T[k].s || "") + sep;
				k--;
			}
		}
		if (hasInt && !sep) sep = " ";
		const zeroInt = hasInt && T.slice(0, numStart + 1).some((t) => t.t === "d" && t.c === "0");
		if (hasInt && nmr === 0) return {
			text: prefix + String(ip) + " ".repeat(sep.length + numToks.length + 1 + denW) + suffix,
			zero: false
		};
		const intTxt = hasInt ? (ip || zeroInt ? String(ip) : "") + sep : "";
		const denTxt = fixedDen ? String(den) : fill(String(den), denToks, false);
		return {
			text: prefix + intTxt + fill(String(nmr), numToks, true) + "/" + denTxt + suffix,
			zero: !hasInt && nmr === 0
		};
	}
	function bestFrac(x, maxDen) {
		let p2 = 0, p1 = 1, q2 = 1, q1 = 0, b = x, p = 0, q = 1;
		for (let k = 0; k < 64 && q1 <= maxDen; k++) {
			const a = Math.floor(b);
			p = a * p1 + p2;
			q = a * q1 + q2;
			if (q > maxDen) break;
			p2 = p1;
			p1 = p;
			q2 = q1;
			q1 = q;
			if (b - a < 5e-8) break;
			b = 1 / (b - a);
		}
		return q1 > 0 ? [p1, q1] : [Math.round(x), 1];
	}
	function parts(v, date1904) {
		let days = Math.floor(v);
		let ms = Math.round((v - days) * 864e5);
		if (ms >= 864e5) {
			ms -= 864e5;
			days += 1;
		}
		let t;
		if (date1904) t = Date.UTC(1904, 0, 1) + days * 864e5;
		else if (days === 60) return mk(1900, 2, 29, 3, ms, NaN);
		else if (days < 60) {
			t = Date.UTC(1899, 11, 31) + days * 864e5;
			if (days === 0) return mk(1900, 1, 0, 6, ms, t);
			const d0 = new Date(t);
			return mk(d0.getUTCFullYear(), d0.getUTCMonth() + 1, d0.getUTCDate(), (days + 6) % 7, ms, t);
		} else t = Date.UTC(1899, 11, 30) + days * 864e5;
		const d = new Date(t);
		return mk(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCDay(), ms, t);
	}
	function mk(y, m, d, wd, ms, t) {
		return {
			y,
			m,
			d,
			wd,
			H: Math.floor(ms / 36e5),
			M: Math.floor(ms / 6e4) % 60,
			S: Math.floor(ms / 1e3) % 60,
			ms: ms % 1e3,
			t
		};
	}
	function era(p) {
		const t = isFinite(p.t) ? p.t : Date.UTC(p.y, p.m - 1, p.d);
		for (const e of ERAS) if (t >= e.t) return {
			e,
			y: p.y - e.y + 1
		};
		return null;
	}
	function fmtDate(v, sec, date1904, width) {
		const T = sec.toks;
		const onlyEl = T.every((t) => t.t === "el" || t.t === "lit") && T.filter((t) => t.t === "el").length === 1;
		if (onlyEl && v < 0) return "-" + fmtDate(-v, sec, date1904, width);
		if (!onlyEl && (v < 0 || Math.floor(v) > 2958465)) return "#".repeat(Math.max(1, Math.min(60, Math.floor(width || 8))));
		const fsT = T.find((t) => t.t === "fs");
		const rk = Math.pow(10, fsT ? Math.min(3, fsT.n || 1) : 0);
		const vr = Math.round(v * 86400 * rk) / rk / 86400;
		const p = parts(vr, date1904);
		const ampm = sec.hasAmpm;
		let out = "";
		const pad = (n, k) => String(n).padStart(k, "0");
		const fsTok = T.find((t) => t.t === "fs");
		let S = p.S, M = p.M, H = p.H;
		if (!fsTok && p.ms >= 500) {
			S += 1;
			if (S === 60) {
				S = 0;
				M += 1;
				if (M === 60) {
					M = 0;
					H += 1;
				}
			}
		}
		const total = vr * 86400;
		const db = (x, place = true) => !sec.dbnum ? x : place && sec.dbnum !== 3 ? dbPlace(x, sec.dbnum) : dbDigits(x, sec.dbnum);
		for (const t of T) switch (t.t) {
			case "lit":
				out += t.s;
				break;
			case "dt": {
				const n = t.n || 1;
				switch (t.c) {
					case "y":
						out += db(n <= 2 ? pad(p.y % 100, 2) : pad(p.y, 4), false);
						break;
					case "m":
						if (t.min) out += db(n >= 2 ? pad(M, 2) : String(M));
						else if (n === 1) out += db(String(p.m));
						else if (n === 2) out += db(pad(p.m, 2));
						else if (n === 3) out += MON[p.m - 1].slice(0, 3);
						else if (n === 5) out += MON[p.m - 1][0];
						else out += MON[p.m - 1];
						break;
					case "d":
						if (n === 1) out += db(String(p.d));
						else if (n === 2) out += db(pad(p.d, 2));
						else if (n === 3) out += sec.jp ? JDAY[p.wd] : DAY[p.wd].slice(0, 3);
						else out += sec.jp ? JDAY[p.wd] + "曜日" : DAY[p.wd];
						break;
					case "h": {
						let hh = H;
						if (ampm) {
							hh = hh % 12;
							if (hh === 0) hh = 12;
						}
						out += db(n >= 2 ? pad(hh, 2) : String(hh));
						break;
					}
					case "s":
						out += db(n >= 2 ? pad(S, 2) : String(S));
						break;
					case "a":
						out += n >= 4 ? JDAY[p.wd] + "曜日" : JDAY[p.wd];
						break;
					case "g": {
						const e = era(p);
						out += e ? e.e.n[Math.min(2, n - 1)] : "";
						break;
					}
					case "e": {
						const e = era(p);
						if (!e) {
							out += db(String(p.y), false);
							break;
						}
						out += sec.gannen && e.y === 1 ? "元" : db(n >= 2 ? pad(e.y, 2) : String(e.y));
						break;
					}
				}
				break;
			}
			case "el": {
				const k = {
					h: 3600,
					m: 60,
					s: 1
				}[t.u];
				out += db(String(Math.floor((total + 1e-6) / k)).padStart(t.n || 1, "0"));
				break;
			}
			case "fs": {
				const fn = t.n || 1;
				out += "." + db(String(Math.floor(p.ms / Math.pow(10, 3 - fn))).padStart(fn, "0"), false);
				break;
			}
			case "ampm":
				out += t.f === 2 ? H < 12 ? "AM" : "PM" : H < 12 ? "A" : "P";
				break;
			case "d":
				out += t.c === "0" ? "0" : "";
				break;
			case "dot":
				out += ".";
				break;
			case "slash":
				out += "/";
				break;
			case "comma":
				out += ",";
				break;
			case "pct": out += "%";
		}
		return out;
	}
	function format(v, code, opts) {
		const o = opts || {};
		const secs = compile(code || "General");
		if (typeof v === "string") {
			const ts = secs.length >= 4 ? secs[3] : secs[0]?.isText ? secs[0] : null;
			if (!ts) return {
				text: v,
				color: null
			};
			let out = "";
			for (const t of ts.toks) if (t.t === "at") out += v;
			else if (t.t === "lit") out += t.s;
			return {
				text: out,
				color: ts.color
			};
		}
		if (typeof v === "boolean") return {
			text: v ? "TRUE" : "FALSE",
			color: null
		};
		if (typeof v !== "number" || !isFinite(v)) return {
			text: String(v),
			color: null
		};
		const { sec, abs } = pickSection(secs, v);
		if (!sec) return {
			text: general(v, o.width),
			color: null
		};
		if (sec.isGeneral && !sec.hasDigits && !sec.isDate) {
			let out = "";
			for (const t of sec.toks) if (t.t === "gen") {
				const g = general(abs ? Math.abs(v) : v, o.width);
				out += sec.dbnum ? dbGeneral(g, sec.dbnum) : g;
			} else if (t.t === "lit") out += t.s;
			return {
				text: out,
				color: sec.color
			};
		}
		if (sec.isDate) return {
			text: fmtDate(v, sec, o.date1904, o.width),
			color: sec.color
		};
		if (sec.isText && !sec.hasDigits) return {
			text: general(v, o.width),
			color: null
		};
		if (sec.dbnum) return {
			text: dbNumberText(sec, (x) => fmtNumber(v, x, abs, o.width)),
			color: sec.color
		};
		return {
			text: fmtNumber(v, sec, abs, o.width),
			color: sec.color
		};
	}
	return {
		format,
		codeFor,
		isDateCode,
		general,
		BUILTIN
	};
})();
export { NumFmt };
