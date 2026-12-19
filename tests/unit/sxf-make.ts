// 【追加 0.11501】乱数の SXF のフィーチャの形 (SFC の注釈の並び。P21 のフィーチャの形としても読める) を作る (tests/unit/wasm-kernels-11501.test.ts など)。
// 0.9692 の試験の作り方 (形の図形・複合曲線・塗り・部分図・直線寸法) に、ほかの寸法・引出線・バルーン・点マーカ・クロソイド・既定義シンボル・
// 既定義ハッチング・ユーザ定義ハッチング・パターン・表題欄・既定義色・参照の並びの部分図・楕円や円弧の複合曲線などを足した。数は時々壊す
let seed = 11501;
export function sxfSeed(s: number) { seed = s >>> 0; }
export const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
export const pick = <T>(a: T[]): T => a[rnd(a.length)];
// ---- 乱数の SFC ----
export const NUMS = ['0', '1', '2', '7', '-0', '12.5', '-3.25', '1.', '.5', '+2', '1e3', '1E+05', '2.5e-3', '1e400', '-1e400', '00012', '12345678901234567890',
  '0.99999999999999999999', '123456789012345.678', '9007199254740993', 'x', '', '0x10', '1e', '.', '-', '5e+', '1 2', '1.5.2', 'NaN', 'Infinity', '1,5', '3x', '-.5E-1'];
const SPS = ['', '', '', ' ', '  ', '\u3000', '\t', '\u00a0'];
export function num(): string {
  const n = rnd(4) ? pick(NUMS.slice(0, 16)) : pick(NUMS);
  const r = rnd(12);
  if (r < 7) return "'" + n + "'";
  if (r < 9) return n;
  if (r < 10) return pick(SPS) + "'" + n + "'" + pick(SPS);
  if (r < 11) return "'" + pick(SPS) + n + pick(SPS) + "'";
  return pick(["'" + n, n + "'", "\\'" + n + "\\'", "''", '$']);
}
function list(k: number): string {
  const items = Array.from({ length: k }, () => (rnd(10) ? pick(NUMS.slice(0, 16)) : pick(NUMS)));
  const sep = rnd(4) ? ',' : pick([', ', ' ,', ' , ', ',\u3000']);
  const r = rnd(14);
  const body = items.join(sep);
  if (r < 9) return "'(" + body + ")'";
  if (r < 10) return '(' + body + ')';
  if (r < 11) return "'" + body + "'";
  if (r < 12) return "'()'";
  if (r < 13) return "'( " + body + " )'";
  return pick(["'((" + body + "))'", "'(" + body + ",)'", "'(" + body + "'", "'(,)'"]);
}
const TXT = ["'abc'", "'日本語の文字'", "\\'a,b\\'", "''", "'\\X2\\65E5672C\\X0\\'", "'it''s'", "\\'33°41'24\"\\'", "'😀'", "' '", "'$$ATRU$$1$$名$$属性$$値'"];
const LN = () => pick(['1', '2', '3', '1', '9', '0', 'x']);
const lay = () => (rnd(10) ? "'" + LN() + "'" : num());
/** n 個の頭 (レイヤ・色・線種・線幅) */
const head4 = () => [lay(), rnd(8) ? "'" + pick(['1', '2', '5', '16', '17', '18', '0', '99']) + "'" : num(), rnd(8) ? "'" + pick(['1', '2', '3', '16', '17', '0']) + "'" : num(),
  rnd(8) ? "'" + pick(['1', '2', '9', '10', '11', '12', '0']) + "'" : num()];
function trimLen(ps: string[]) {
  const r = rnd(14);
  if (r === 0) return ps.slice(0, Math.max(0, ps.length - 1 - rnd(3)));   // 足りない
  if (r === 1) return [...ps, num(), num()];   // 多い
  return ps;
}
function geom(): [string, string[]] {
  const k = rnd(8);
  const xy = () => [num(), num()];
  switch (k) {
    case 0: return ['line_feature', [...head4(), ...xy(), ...xy()]];
    case 1: { const c = rnd(5); return ['polyline_feature', [...head4(), "'" + c + "'", list(c || rnd(3)), list(c || rnd(3))]]; }
    case 2: return ['circle_feature', [...head4(), ...xy(), num()]];
    case 3: return ['arc_feature', [...head4(), ...xy(), num(), pick(["'0'", "'1'", num()]), num(), num()]];
    case 4: { const c = pick([0, 1, 4, 7, 5]); return ['spline_feature', [...head4(), "'" + c + "'", "'0'", list(c), list(c)]]; }
    case 5: return ['ellipse_feature', [...head4(), ...xy(), num(), num(), num()]];
    case 6: return ['ellipse_arc_feature', [...head4(), ...xy(), num(), num(), pick(["'0'", "'1'", num()]), num(), num(), num()]];
    default: return ['text_string_feature', [lay(), "'" + pick(['1', '2', '17']) + "'", "'" + pick(['1', '2', '3', '0']) + "'", pick(TXT), ...xy(), num(), num(), num(), num(), num(),
      "'" + pick(['1', '2', '3', '5', '9', '0', '10']) + "'", "'" + pick(['1', '2', '0']) + "'"]];
  }
}
const q = (v: number | string) => "'" + v + "'";
/** たいていは普通の数、時々壊れた数 */
const fx = (lo: number, hi: number) => (rnd(12) ? q(+(lo + (hi - lo) * rnd(1000) / 1000).toFixed(3)) : num());
const pt = () => [fx(-50, 450), fx(-50, 300)];
const arrow = () => [q(pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 6])), q(pick([0, 1, 2, 1, 2])), ...pt(), rnd(6) ? q(pick([1, 0.5, 2, 0])) : num()];
/** 文字の有無・フォント・文字要素 10 個 */
const textTail = () => [q(rnd(5) ? 1 : 0), q(pick([1, 2, 3])), pick(TXT.concat(["\\'1,234\\'", "\\'R12.5\\'", "\\'100\\'", "'5'"])), ...pt(), fx(0.5, 10), fx(0, 40), fx(0, 2), fx(-90, 360), fx(-30, 30),
  q(pick([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 12])), q(pick([1, 2, 1]))];
const ext = () => [q(rnd(4) ? 1 : 0), ...pt(), ...pt(), ...pt()];
function annot(): [string, string[]] {
  switch (rnd(10)) {
    case 0: return ['linear_dim_feature', [...head4(), ...pt(), ...pt(), ...ext(), ...ext(), ...arrow(), ...arrow(), ...textTail()]];
    case 1: return [pick(['angular_dim_feature', 'curve_dim_feature']), [...head4(), ...pt(), fx(-5, 80), fx(-400, 400), fx(-400, 400), ...ext(), ...ext(), ...arrow(), ...arrow(), ...textTail()]];
    case 2: return ['radius_dim_feature', [...head4(), ...pt(), ...pt(), ...arrow(), ...(rnd(4) ? textTail() : [])]];
    case 3: return ['diameter_dim_feature', [...head4(), ...pt(), ...pt(), ...arrow(), ...arrow(), ...(rnd(4) ? textTail() : [])]];
    case 4: { const c = rnd(5); return ['label_feature', [...head4(), q(c), list(c || 2), list(c || 2), q(pick([0, 1, 6, 9, 11, 3])), fx(0, 3), ...(rnd(4) ? textTail() : [])]]; }
    case 5: { const c = rnd(5); return ['balloon_feature', [...head4(), q(c), list(c || 2), list(c || 2), ...pt(), fx(-1, 20), q(pick([0, 1, 6, 7, 2])), fx(0, 3), ...(rnd(4) ? textTail() : [])]]; }
    case 6: return ['point_marker_feature', [lay(), q(pick([1, 2, 17, 3])), ...pt(), ...[q(pick([0, 1, 2, 3, 4, 5, 6, 7, 8])), fx(-180, 360), fx(-1, 4)].slice(0, rnd(4))]];
    case 7: return ['clothoid_feature', [...head4(), ...pt(), fx(-10, 200), q(pick([0, 1, 2])), fx(-180, 360), fx(-10, 300), fx(-10, 300)]];
    case 8: return ['externally_defined_symbol_feature', [lay(), q(rnd(2)), q(pick([1, 2, 17, 5])), pick(["\\'sym\\'", "''", "'記号'", "\\'Ｘ\\'"]), ...pt(), fx(0, 90), fx(0, 2)]];
    default: return ['text_string_feature', [lay(), q(pick([1, 2, 17])), q(pick([1, 2, 3, 0])), pick(TXT), ...pt(), fx(0.5, 10), fx(0, 40), fx(-1, 2), fx(-90, 360), fx(-100, 100), q(pick([1, 2, 3, 5, 9, 0])), q(pick([1, 2]))]];
  }
}
/** 複合曲線の構成要素 (形はつながった輪か、崩れたもの) */
function curveMembers(F: (n: string, ps: string[]) => void) {
  const k = rnd(4);
  const L = () => lay();
  if (k === 0) {   // 四角 (線か折線、向きを時々逆に)
    const s = rnd(30) + 1, ox = rnd(300), oy = rnd(200);
    const pts = [[ox, oy], [ox + s, oy], [ox + s, oy + s], [ox, oy + s]];
    for (let i = 0; i < 4; i++) {
      let [a, b] = [pts[i], pts[(i + 1) % 4]];
      if (!rnd(4)) [a, b] = [b, a];
      if (rnd(3)) F('line_feature', [L(), "'1'", "'1'", "'1'", q(a[0]), q(a[1]), q(b[0]), q(b[1])]);
      else F('polyline_feature', [L(), "'1'", "'1'", "'1'", "'2'", "'(" + a[0] + ',' + b[0] + ")'", "'(" + a[1] + ',' + b[1] + ")'"]);
    }
  } else if (k === 1) {   // 半円と弦
    const cx = rnd(300), cy = rnd(200), r = 1 + rnd(20);
    F('arc_feature', [L(), "'1'", "'1'", "'1'", q(cx), q(cy), q(r), q(rnd(2)), "'0'", "'180'"]);
    F('line_feature', [L(), "'1'", "'1'", "'1'", q(cx - r), q(cy), q(cx + r), q(cy)]);
  } else if (k === 2) {   // 円・楕円・楕円弧・スプライン
    const g = rnd(4), cx = rnd(300), cy = rnd(200);
    if (g === 0) F('circle_feature', [L(), "'1'", "'1'", "'1'", q(cx), q(cy), q(1 + rnd(9))]);
    else if (g === 1) F('ellipse_feature', [L(), "'1'", "'1'", "'1'", q(cx), q(cy), q(1 + rnd(9)), q(1 + rnd(5)), q(rnd(90))]);
    else if (g === 2) F('ellipse_arc_feature', [L(), "'1'", "'1'", "'1'", q(cx), q(cy), q(1 + rnd(9)), q(1 + rnd(5)), q(rnd(2)), q(rnd(90)), q(rnd(360)), q(rnd(720) - 360)]);
    else F('spline_feature', [L(), "'1'", "'1'", "'1'", "'4'", "'0'", "'(0,1,2,3)'", "'(0,3,1,0)'"]);
  } else {   // 何でも (構成要素でないもので止まる)
    for (let i = 0; i < 1 + rnd(3); i++) { const [nm, ps] = geom(); F(nm, ps); }
  }
}
export function sxfDrawing(): string {
  let id = 10;
  const out: string[] = [];
  const F = (name: string, ps: string[]) => {
    const i = rnd(40) ? id : pick([id - 10, 5, 0, -0]);   // 同じ番号を 2 度・0
    id += 10;
    const sp = rnd(10) ? '' : pick([' ', '  ', '\u3000']);
    const up = rnd(40) ? name : rnd(2) ? name.toUpperCase() : pick(['composite_curve_feature', 'symbol_externally_defined_feature', 'fill_area_style_tiles_hatching_feature', 'unknown_feature', 'pre_defined_font_feature']);
    if (rnd(25)) out.push('/*SXF\n#' + i + sp + ' = ' + up + '(' + ps.join(rnd(12) ? ',' : ', ') + ')\n' + pick(['SXF*/', 'SXF3*/', 'SXF3.1*/']) + '\n');
    else out.push('#' + i + '=' + up + '(' + ps.join(',') + ');\n');   // 素のインスタンス (P21 のフィーチャの形で読む。SFC では読まない)
  };
  if (rnd(2)) F('pre_defined_colour_feature', ["\\'red\\'"]);
  if (rnd(3)) for (let k = 0; k < 1 + rnd(3); k++) F('layer_feature', pick([[pick(["\\'レイヤ" + k + "\\'", "'L" + k + "'", "'" + (k + 1) + "'", "' 2 '"]), "'" + rnd(2) + "'"], ["'" + (k + 1) + "'", "\\'名" + k + "\\'"]]));
  for (let k = rnd(3); k > 0; k--) F('user_defined_colour_feature', [q(rnd(256)), q(rnd(256)), rnd(8) ? q(rnd(256)) : num()]);
  for (let k = rnd(3); k > 0; k--) F('user_defined_font_feature', ["\\'dot" + k + "\\'", "'2'", pick(["'(1.5,1.0)'", "'(1,2,3,4)'", "'(1)'", "'(0,1)'", "'(1,2,3,4,5,6,7,8,9,10)'", list(2)])]);
  for (let k = rnd(3); k > 0; k--) F('width_feature', [pick(["'0.084667'", "'0.35'", "'0.13'", num()])]);
  if (rnd(2)) F('text_font_feature', [pick(["\\'ＭＳ ゴシック\\'", "\\'@ＭＳ 明朝\\'", "''"])]);
  if (rnd(2)) F('pre_defined_colour', [q(pick([17, 18, 3])), q(rnd(256)), q(rnd(256)), q(rnd(256))]);
  if (rnd(2)) F('drawing_sheet_feature', ["\\'s\\'", "'" + pick(['0', '1', '3', '4', '9']) + "'", q(rnd(2)), pick(["'420'", "'0'", num()]), pick(["'297'", "'0'", num()])]);
  if (rnd(3)) F('drawing_attribute_feature', [pick(TXT), "\\'工事\\'", "'1'", "\\'平面図\\'", pick(["'3$$10'", "'5'", "''"]), "'a'", "'1:100'", pick(["'2026'", "'0'", "'x'"]), "'12'", "'19'", "\\'会社\\'", "''"].slice(0, rnd(6) ? 12 : 11));
  let curves = 0;
  const n = 3 + rnd(30);
  for (let k = 0; k < n; k++) {
    const r = rnd(32);
    if (r < 12) { const [nm, ps] = geom(); F(nm, trimLen(ps)); continue; }
    if (r < 18) { const [nm, ps] = annot(); F(nm, trimLen(ps)); continue; }
    if (r < 21) {   // 複合曲線
      curveMembers(F);
      F(pick(['composite_curve_org_feature', 'composite_curve_org_feature', 'composite_curve_feature']), [q(pick([1, 2, 17])), q(pick([1, 2, 16, 17])), q(pick([1, 2, 11])), q(rnd(2))]);
      curves++;
      continue;
    }
    if (r < 25 && curves) {
      const outer = q(pick([1 + rnd(curves), 1 + rnd(curves), 0, curves + 3]));
      const holes = rnd(3) ? ["'0'", "'()'"] : ["'1'", "'(" + (1 + rnd(curves)) + ")'"];
      switch (rnd(5)) {
        case 0: F('fill_area_style_colour_feature', [lay(), q(pick([1, 3, 17])), outer, ...holes]); break;
        case 1: F('externally_defined_hatch_feature', [lay(), pick(["'Area_control'", "\\'sxf_hatch_style_1\\'", "'sxf_hatch_style_3'", "'x'"]), outer, ...holes]); break;
        case 2: { const c = rnd(3); const t = () => "'(" + [pick([1, 2, 17]), pick([1, 2, 3, 17, 18, 16]), pick([1, 2]), rnd(50), rnd(50), pick([1, 2.5, 0, -1]), pick([0, 45, 90, 30])].join(',') + ")'"; F('fill_area_style_hatching_feature', [lay(), q(c), ...Array.from({ length: c }, t), outer, ...holes]); break; }
        case 3: F(pick(['fill_area_style_tiles_feature', 'fill_area_style_tiles_hatching_feature']), [lay(), pick(["'sxf_hatch_style_7_symbol'", "'sxf_hatch_style_8_symbol'", "'other'"]), q(pick([1, 2])), ...pt(), fx(0.5, 20), fx(0, 90), fx(0.5, 20), fx(0, 180), fx(0.001, 0.1), fx(0.001, 0.1), fx(0, 90), outer, ...holes]); break;
        default: F('fill_area_style_colour_feature', [lay(), "'1'", outer, "'2'", "'(1,#2)'"]);
      }
      continue;
    }
    if (r < 28) {
      if (rnd(3)) { F('sfig_org_feature', [pick(["\\'P" + k + "\\'", "\\'G\\'", "\\'$$ATRU$$1$$ファイル名$$a.txt\\'", "\\'$$SXF_FM_$$ATRF$$2$$x\\'"]), "'" + pick(['1', '2', '3', '4']) + "'"]); }
      else F('sfig_org_feature', ["\\'Q" + k + "\\'", "'1'", "'0'", "'0'", "'0'", "'(" + [id - 10, id - 20, id - 30, 7].join(',') + ")'"]);
      F('sfig_locate_feature', [lay(), pick(["\\'P" + k + "\\'", "\\'Q" + k + "\\'", "\\'G\\'", "\\'none\\'"]), num(), num(), num(), "'1'", "'1'"].slice(0, rnd(6) ? 7 : 5));
      continue;
    }
    out.push(pick(['/*SXF\n#xx = line_feature(1)\nSXF*/\n', '/* note */\n', '/*SXF\nbroken\nSXF*/\n', '/*SXF\n#7 = unknown_x(1)\nSXF*/\n']));
  }
  return "ISO-10303-21;\nHEADER;\nFILE_NAME('x.sfc','2026-12-18',(''),(''),'" + pick(['SCADEC_API_Ver3.10$$3.1', 'x$$2.0', 'y']) + "','','');\nENDSEC;\nDATA;\n" + out.join('') + (rnd(20) ? 'ENDSEC;\nEND-ISO-10303-21;\n' : '');
}
