// 【追加 0.9441】IFC の流し読み (rust/kernels の ifc.rs) を前の TypeScript と比べるための乱数の文字 (単体試験 wasm-kernels-9441 と
// Chrome で比べる tests/regress/ifc-wasm-compare.mjs が使う)。注釈・文字列の中の ;、閉じない引用符と注釈、BOM、桁の多い番号・符号・空白の付いた番号、
// 小文字と空白の付いた種類名 (Unicode の空白・大文字にすると長さの変わる字も)、複合の文、番号の無い文、頭の文、関係の行の引数のいろいろ、
// ASCII でない字 (各符号のバイト。正しくない並びも) を混ぜる。
export function ifcFuzz(seed0: number) {
  let seed = seed0;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
  const pick = <T>(a: T[]) => a[rnd(a.length)];
  const SP0 = ['', '', '', ' ', '\n', '\r\n', '\t', '  ', '\u0001', '\u001f', '\u000b', '/* c */', '/* ; \' */'];
  const rare = <T>(a: T[], b: T[]) => () => rnd(8) ? pick(a) : pick(b);
  const sp = rare(SP0, ['\u3000', '\u00a0', '日', '\ufeff', '\u2028', '\u0085', '\u180e', '\u200b']);
  const TYPES = ['IFCWALL', 'ifcwall', 'IfcDoor', 'IFCRELAGGREGATES', 'IFCRELDEFINESBYPROPERTIES', 'ifcrelnests', 'IFCRELX', 'IFCCARTESIANPOINT', 'ifcpolyloop',
    'IFCPRODUCTDEFINITIONSHAPE', 'IFCPROPERTYSINGLEVALUE', 'IFCPROJECT', 'COMPLEX', 'complex', '', 'IFCWALL ', 'IFCWALL\t', 'IFC WALL', 'IFCWALL\u0001', 'A', 'x_1',
    'IFCSITE', 'IFCUNITASSIGNMENT', 'IFCSIUNIT'];
  const type = rare(TYPES, ['壁', 'IFCWALL\u3000', '\u3000IFCWALL', 'ＩＦＣ', 'ifcrelé', 'ifcwallß', 'ǆ', 'ﬀ', 'ς', 'ŉ', 'ΐ', 'ı', 'i̇', '😀', '\ufeffIFCWALL', 'IFCWALL\u00a0', 'ｉｆｃ']);
  const IDS = ['1', '2', '3', '10', '0', '00', '007', ' 5', '5 ', '\t6', '+7', '-8', '-0', '', 'x', '1x', '12345678901234', '123456789012345', '1234567890123456',
    '1234567890123456789', '9007199254740993', '1'.repeat(400), '0x1F', '2147483647', '2147483648', '4294967296', '1e3'];
  const idt = rare(IDS, ['\u30005', '５', '\u00a0+7', '\ufeff9', '\u20283', '\u200b4', '\u0085 2']);
  const ATOMS = ['$', '*', '.T.', '.F.', '.U.', '.NOTDEFINED.', '.', '..', '.X', "'abc'", "''", "'it''s'", "'a;b'", "'a,b'", "'(x)'", "'\\X2\\65E5\\X0\\'", "'\\X\\E9'",
    "'/* x */'", '#12', '#0', '#', '#x', '#99999999999999999', '#00012', '#2147483648', '1.5', '-2.E-3', '0x1F', '1e400', 'Infinity', '-', 'abc', '.5', '5.',
    'IFCLABEL(\'x\')', 'IFCLENGTHMEASURE(2.5)', 'ifcreal(1.)', 'IFCLABEL()', 'IFCX((#1,#2))', 'IFCX(1,2)', '_X(1)', '1X(2)', '(', ')', ',', ' ', '\u0000', '\u0001',
    '/* note */', '/*', '*/', "'", '\u000b', 'a\u0001b', 'IFCLABEL\u0001(1)', '((((((', '))', '(#1,(#2,(#3)))', "'unclosed", 'é', '日本', "'日本'"];
  function args(d = 0): string {
    const n = rnd(6);
    const parts: string[] = [];
    for (let i = 0; i < n; i++) {
      const r = rnd(10);
      if (r < 6 || d > 3) parts.push(pick(SP0) + pick(ATOMS) + (rnd(6) ? '' : pick(ATOMS)) + pick(SP0));
      else if (r < 8) parts.push('(' + args(d + 1) + ')');
      else parts.push(pick(['IFCLABEL', 'IFCTEXT', 'ifcboolean', 'IFCX']) + pick(['', '', ' ']) + '(' + args(d + 1) + ')');
    }
    return parts.join(pick([',', ',', ', ', ' , ']));
  }
  function stmt(): string {
    const r = rnd(30);
    if (r === 0) return pick(["FILE_DESCRIPTION(('a;b'),'2;1');", "file_name('x.ifc','2026',(''),(''),'','','');", "FILE_SCHEMA(('IFC4'));", "FILE_SCHEMA  ((  'IFC2X3' ));",
      'HEADER;', 'ENDSEC;', 'DATA;', 'ISO-10303-21;', 'FILE_X(1);', "FILE_SCHEMA(('日本'));"]);
    if (r === 1) return '#' + idt() + '=(IFCA()IFCB(' + args() + '));';
    if (r === 2) return pick(['/*', '*/', "'", ';', '#', '=', '(', ')', '#1', '#1=', '#1=IFCWALL', '\ufeff', '\u0000', '日本', '/', '*']);
    return pick(['', '', ' ', '/* x */ ']) + '#' + idt() + sp() + '=' + sp() + type() + pick(['', '', ' ']) + '(' + args() + ')' + pick(['', '', ' ', ')', '/* ) */']) + (rnd(20) ? ';' : '');
  }
  function text(): string {
    const n = 1 + rnd(40);
    const out: string[] = [rnd(8) ? '' : '\ufeff'];
    for (let i = 0; i < n; i++) out.push(stmt(), pick(['\n', '', ' ', '\r\n']));
    return out.join('');
  }
  // 符号ごとのバイト。UTF-8 は TextEncoder。ほかは ASCII でない字を、その符号のありそうなバイト (正しくない並びも) に置き換える
  function bytesOf(t: string, enc: string): Uint8Array {
    if (enc === 'utf-8') {
      const b = new TextEncoder().encode(t);
      if (rnd(4)) return b;
      // 正しくない UTF-8 も混ぜる (途中で切れた並び・続きの字だけ・長すぎる形・サロゲート)
      const out = Array.from(b);
      for (let k = rnd(4); k >= 0; k--) out.splice(rnd(out.length + 1), 0, ...pick([[0xE6], [0xE6, 0x97], [0x80], [0xBF], [0xC0, 0xAF], [0xED, 0xA0, 0x80], [0xF4, 0x90, 0x80, 0x80], [0xFF], [0xF0, 0x9F]]));
      return new Uint8Array(out);
    }
    if (enc === 'utf-16le') {
      const out = new Uint8Array(t.length * 2);
      for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); out[i * 2] = c & 0xFF; out[i * 2 + 1] = c >> 8; }
      return out;
    }
    const out: number[] = [];
    for (const ch of t) {
      const c = ch.codePointAt(0)!;
      if (c < 0x80) { out.push(c); continue; }
      if (enc === 'shift_jis') out.push(...pick([[0x93, 0xFA], [0x96, 0x7B], [0x82, 0xA0], [0xB1], [0x81, 0x3B], [0x81, 0x27], [0x81], [0xEF, 0xBB, 0xBF], [0x81, 0x5C]]));
      else if (enc === 'iso-2022-jp') out.push(...pick([[0x1B, 0x24, 0x42, 0x46, 0x7C, 0x1B, 0x28, 0x42], [0x1B, 0x24, 0x42, 0x21, 0x3B, 0x24, 0x28, 0x1B, 0x28, 0x42], [0x1B, 0x24, 0x42, 0x23, 0x27], [0x1B, 0x28, 0x4A, 0x5C], [0x1B]]));
      else if (enc === 'euc-jp') out.push(...pick([[0xC6, 0xFC], [0xCB, 0xDC], [0x8E, 0xB1], [0xA4], [0xA4, 0x3B], [0x8F, 0xA1, 0xA1]]));
      else out.push(...pick([[0xE9], [0x80], [0x9F], [0xFF], [0xEF, 0xBB, 0xBF]]));
    }
    return new Uint8Array(out);
  }
  function pieces(b: Uint8Array): Uint8Array[] {
    const out: Uint8Array[] = [];
    const step = pick([1, 2, 3, 5, 17, 64, 1000, 1 << 20]);
    for (let i = 0; i < b.length;) { const k = 1 + rnd(step); out.push(b.subarray(i, i + k)); i += k; }
    return out;
  }
  return { text, args, bytesOf, pieces, rnd, seed: () => seed };
}
