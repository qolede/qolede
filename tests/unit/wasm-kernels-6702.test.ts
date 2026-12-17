// 【追加 0.6702】SXF の P21 (AP202 の形) の番号の解決と表を作る所を rust/kernels (sxf_ap202.rs) に移した道 (処理全般の WASM 化 5 の第 2 段) が、
// 0.6701 までの道 (切り分けの後に JS で referencedFirst・_ap202Basics・_ap202StylesAndCurves・_ap202Placed) と同じ図面を作るかを比べる。
// 図面全体 (P21Ap202Parser.parse) の図形・レイヤ・ブロック・線種 (ユーザ定義線種を含む)・表題・図面確認・知らせを全部比べる。
// 乱数の図面は、AP202 サブセットの種類 (点・置き方・色・線種・様式・線・円・楕円・折れ線・ベジェ・クロソイド・切った曲線・複合曲線・記号・
// 文字・塗り・ハッチング・タイル・写像・レイヤ・表題・複合インスタンス) を互いに指させて作り、番号を後ろへ指す・同じ番号を 2 度書く・引数を壊す・
// 16 進や長い番号 (部品が読みきれず前の道に戻る) を混ぜる。回数は KERNELS_FUZZ (既定 600)、種は KERNELS_SEED。
// 実物は KERNELS_SXF (; で区切ったファイルかフォルダー。AP202 の .p21) で比べる (見本はリポジトリに入れない)。
import crypto from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { P21Ap202Parser, P21Reader, sxfAp202Tuning } from '../../src/cad-engine/sxf-p21';
import { ParseWarn } from '../../src/cad-engine/model';

const N = Number(process.env.KERNELS_FUZZ || 600);
let seed = Number(process.env.KERNELS_SEED || 6702) >>> 0;
const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
const pick = <T>(a: T[]): T => a[rnd(a.length)];

// ---- 図面の指紋 (数は -0・NaN・Infinity も区別して文字にする) ----
function fingerprint(doc: object): string {
  const h = crypto.createHash('sha256');
  const seen = new WeakSet<object>();
  const rep = (_k: string, v: unknown) => {
    if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[seen]';
      seen.add(v);
      if (v instanceof Map) return { map: [...v] };
      if (v instanceof Set) return { set: [...v] };
      if (!Array.isArray(v)) return { cls: v.constructor?.name, ...v };
    }
    return v;
  };
  const d = doc as Record<string, unknown>;
  for (const e of (d._entities as object[]) || []) h.update(JSON.stringify({ cls: e.constructor.name, ...e }, rep) + '\n');
  const rest: Record<string, unknown> = {};
  for (const k of Object.keys(d)) if (k !== '_entities') rest[k] = d[k];
  h.update(JSON.stringify(rest, rep));
  return h.digest('hex');
}
function run(text: string, kernel: boolean): { out: string; last: string } {
  sxfAp202Tuning.kernel = kernel;
  sxfAp202Tuning.strict = true;
  ParseWarn.reset();
  let out: string;
  try { out = 'ok ' + fingerprint(P21Ap202Parser.parse(text, {})); } catch (e) { out = 'err ' + (e as Error).constructor.name + ': ' + (e as Error).message; }
  return { out: out + ' | ' + JSON.stringify({ samples: ParseWarn.samples.map(String), count: ParseWarn.count, kinds: ParseWarn.kinds }), last: sxfAp202Tuning.last };
}
afterEach(() => { sxfAp202Tuning.kernel = true; sxfAp202Tuning.strict = false; });
const stats = { kernel: 0, fallback: 0 };
function same(text: string, tag: string) {
  const a = run(text, true), b = run(text, false);
  expect(a.out, tag).toBe(b.out);
  stats[a.last as 'kernel' | 'fallback']++;
  return a;
}

// ---- 乱数の AP202 の図面 ----
const NUM = () => pick(['0', '1.', '-2.5', '12.75', '100.', '0.35', '1.E-3', '-0.', '3.14159265358979', '2.5E2', '420.', '297.', '1e400', 'x', '.5', '7']);
const ANG = () => pick(['0.', '1.5707963267949', '0.785398163397448', '-0.5', '3.14159265358979', '2.', 'NaN']);
const STR = () => pick(["' '", "'red'", "'$$SXF_a'", "''", "'it''s'", "'\\X2\\65E5672C\\X0\\'", "'0'", "'1'", "'10.,20.'", "' 1 '", "'$$SXF_middleline centre'",
  "'$$SXF_topline right'", "'open arrow'", "'filled arrow'", "'dot'", "'Area_control'", "'sxf_hatch_style_1'", "'continuous'", "'dashed'", "'ＭＳ ゴシック'", "'\\S\\a'"]);
type Kind = string;
interface G { lines: string[]; ids: Map<Kind, number[]>; next: number; hex: boolean }
function ref(g: G, ...kinds: Kind[]): string {
  if (rnd(25) === 0) return pick(['$', '*', '#999999', '#0', '( #3 )', '#12345678901234567', '#0x10', "'#5'", '', g.hex ? '#0x123456789ABCDEF0' : '#7']);
  const pool = kinds.flatMap(k => g.ids.get(k) || []);
  if (!pool.length || rnd(30) === 0) return '#' + (1 + rnd(g.next + 5));
  return '#' + pick(pool);
}
const refs = (g: G, n: number, ...kinds: Kind[]) => '(' + Array.from({ length: n }, () => ref(g, ...kinds)).join(',') + ')';
function add(g: G, kind: Kind, body: string, complex = false) {
  let id = g.next++;
  if (rnd(40) === 0) id = 1 + rnd(g.next);   // 同じ番号を 2 度
  if (rnd(60) === 0) { const a = body.split(','); a.splice(rnd(a.length), 1); body = a.join(','); }   // 引数を 1 つ落とす
  const sp = rnd(8) ? '' : pick([' ', '\n', '  ', '\u3000']);
  g.lines.push('#' + id + sp + '=' + sp + (complex ? body : kind + '(' + body + ')') + ';');
  if (!g.ids.has(kind)) g.ids.set(kind, []);
  g.ids.get(kind)!.push(id);
}
function doc(size: number): string {
  const g: G = { lines: [], ids: new Map(), next: 1 + rnd(5), hex: rnd(6) === 0 };
  const forward: string[] = [];
  // 指される側から順に作る (段ごとに種類を選ぶ。2 割はどの段からでも)
  const PHASES = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [13, 14, 15, 16, 34, 35, 36, 40, 37], [17, 18, 19, 20, 21, 22, 33, 37, 42], [23, 24, 25, 26, 27, 41, 23, 24],
    [28, 29, 30, 28, 29, 30, 28, 29, 30, 31, 32, 38, 39, 42, 43]];
  for (let i = 0; i < size; i++) {
    const r = rnd(5) ? pick(PHASES[Math.min(4, Math.floor(i * 7 / size))]) : rnd(44);
    switch (r) {
      case 0: case 1: case 2: add(g, 'CARTESIAN_POINT', "' ',(" + NUM() + ',' + NUM() + (rnd(4) ? '' : ',' + NUM()) + ')' + (rnd(30) ? '' : ',(x)')); break;
      case 3: add(g, 'DIRECTION', "' ',(" + pick(['1.', '0.', '-1.', '0.6', ' 1 ', '', '0x1', '1e3']) + ',' + pick(['0.', '1.', '0.8', '-1.', '']) + ')'); break;
      case 4: add(g, 'VECTOR', "' '," + ref(g, 'DIRECTION') + ',' + NUM()); break;
      case 5: case 6: add(g, 'AXIS2_PLACEMENT_2D', "' '," + ref(g, 'CARTESIAN_POINT') + (rnd(5) ? ',' + ref(g, 'DIRECTION') : '')); break;
      case 7: add(g, 'DRAUGHTING_PRE_DEFINED_COLOUR', pick(["'red'", "'Blue'", "'pink'", "'green'", "''"])); break;
      case 8: add(g, 'COLOUR_RGB', STR() + ',' + NUM() + ',' + NUM() + ',' + NUM()); break;
      case 9: add(g, 'DRAUGHTING_PRE_DEFINED_CURVE_FONT', STR()); break;
      case 10: add(g, 'CURVE_STYLE_FONT_PATTERN', NUM() + ',' + NUM()); break;
      case 11: add(g, 'CURVE_STYLE_FONT', STR() + ',' + refs(g, 1 + rnd(4), 'CURVE_STYLE_FONT_PATTERN')); break;
      case 12: add(g, 'LENGTH_MEASURE_WITH_UNIT', 'POSITIVE_LENGTH_MEASURE(' + NUM() + '),#1'); break;
      case 13: case 14: add(g, 'CURVE_STYLE', "' '," + ref(g, 'DRAUGHTING_PRE_DEFINED_CURVE_FONT', 'CURVE_STYLE_FONT') + ',' + ref(g, 'LENGTH_MEASURE_WITH_UNIT') + ',' + ref(g, 'DRAUGHTING_PRE_DEFINED_COLOUR', 'COLOUR_RGB')); break;
      case 15: case 16: add(g, 'PRESENTATION_STYLE_ASSIGNMENT', refs(g, 1 + rnd(2), 'CURVE_STYLE', 'FILL_AREA_STYLE', 'SYMBOL_STYLE', 'TEXT_STYLE', 'FILL_AREA_STYLE_COLOUR')); break;
      case 17: add(g, 'LINE', "' '," + ref(g, 'CARTESIAN_POINT') + ',' + ref(g, 'VECTOR')); break;
      case 18: add(g, 'CIRCLE', "' '," + ref(g, 'AXIS2_PLACEMENT_2D') + ',' + NUM()); break;
      case 19: add(g, 'ELLIPSE', "' '," + ref(g, 'AXIS2_PLACEMENT_2D') + ',' + NUM() + ',' + NUM()); break;
      case 20: add(g, 'POLYLINE', "' '," + refs(g, rnd(5), 'CARTESIAN_POINT')); break;
      case 21: add(g, pick(['BEZIER_CURVE', 'B_SPLINE_CURVE']), "' ',3," + refs(g, rnd(5), 'CARTESIAN_POINT') + ',.UNSPECIFIED.,.F.,.F.'); break;
      case 22: add(g, 'CLOTHOID', STR() + ',' + ref(g, 'AXIS2_PLACEMENT_2D', 'CARTESIAN_POINT') + ',' + NUM()); break;
      case 23: case 24: case 25: {
        const trim = () => pick(['(PARAMETER_VALUE(' + ANG() + '))', '(' + ref(g, 'CARTESIAN_POINT') + ')', '(PARAMETER_VALUE ( ' + NUM() + ' ))', '()', '(parameter_value(1.))']);
        add(g, 'TRIMMED_CURVE', STR() + ',' + ref(g, 'LINE', 'CIRCLE', 'ELLIPSE', 'CLOTHOID') + ',' + trim() + ',' + trim() + ',' + pick(['.T.', '.F.', ' .F. ']) + ',' + pick(['.PARAMETER.', '.CARTESIAN.', '.UNSPECIFIED.']));
        break;
      }
      case 26: add(g, 'COMPOSITE_CURVE_SEGMENT', '.CONTINUOUS.,' + pick(['.T.', '.F.', '.f.']) + ',' + ref(g, 'TRIMMED_CURVE', 'POLYLINE')); break;
      case 27: add(g, 'COMPOSITE_CURVE', "' '," + refs(g, 1 + rnd(3), 'COMPOSITE_CURVE_SEGMENT') + ',.F.'); break;
      case 28: case 29: case 30: {
        const geo = ref(g, 'LINE', 'CIRCLE', 'POLYLINE', 'TRIMMED_CURVE', 'COMPOSITE_CURVE', 'DEFINED_SYMBOL', 'TEXT_LITERAL_WITH_EXTENT', 'ANNOTATION_FILL_AREA', 'ELLIPSE', 'BEZIER_CURVE');
        if (rnd(3)) add(g, pick(['STYLED_ITEM', 'ANNOTATION_CURVE_OCCURRENCE', 'ANNOTATION_SYMBOL_OCCURRENCE', 'ANNOTATION_TEXT_OCCURRENCE', 'ANNOTATION_FILL_AREA_OCCURRENCE']), "' '," + refs(g, 1 + rnd(2), 'PRESENTATION_STYLE_ASSIGNMENT') + ',' + geo);
        else {
          const types = ['ANNOTATION_OCCURRENCE()', 'GEOMETRIC_REPRESENTATION_ITEM()', 'REPRESENTATION_ITEM(\' \')', pick(['DIMENSION_CURVE()', 'LEADER_TERMINATOR()', 'TERMINATOR_SYMBOL(' + ref(g, 'STYLED_ITEM', 'ANNOTATION_CURVE_OCCURRENCE') + ')', 'PROJECTION_CURVE()', 'DRAUGHTING_CALLOUT(' + refs(g, 2, 'STYLED_ITEM') + ')'])];
          add(g, 'STYLED_ITEM', '(' + types.join('') + 'STYLED_ITEM(' + refs(g, 1, 'PRESENTATION_STYLE_ASSIGNMENT') + ',' + geo + '))', true);
        }
        break;
      }
      case 31: add(g, 'PRESENTATION_LAYER_ASSIGNMENT', pick(["'layer1'", "'$$SXF_dummy'", "'\\X2\\56F3\\X0\\'"]) + ",' '," + refs(g, 1 + rnd(4), 'STYLED_ITEM', 'ANNOTATION_CURVE_OCCURRENCE', 'ANNOTATION_TEXT_OCCURRENCE')); break;
      case 32: add(g, 'INVISIBILITY', refs(g, 1 + rnd(3), 'STYLED_ITEM', 'PRESENTATION_LAYER_ASSIGNMENT', 'ANNOTATION_CURVE_OCCURRENCE')); break;
      case 33: add(g, 'PLANAR_BOX', "' '," + NUM() + ',' + NUM() + ',' + ref(g, 'AXIS2_PLACEMENT_2D')); break;
      case 34: if (rnd(2)) add(g, 'SYMBOL_COLOUR', ref(g, 'COLOUR_RGB', 'DRAUGHTING_PRE_DEFINED_COLOUR')); else add(g, 'SYMBOL_STYLE', "' '," + ref(g, 'SYMBOL_COLOUR', 'COLOUR_RGB')); break;
      case 35: {
        const r2 = rnd(5);
        if (r2 === 0) add(g, 'FILL_AREA_STYLE_COLOUR', "' '," + ref(g, 'COLOUR_RGB', 'DRAUGHTING_PRE_DEFINED_COLOUR'));
        else if (r2 === 1) add(g, 'FILL_AREA_STYLE', "' '," + refs(g, 1 + rnd(3), 'FILL_AREA_STYLE_COLOUR', 'FILL_AREA_STYLE_HATCHING', 'EXTERNALLY_DEFINED_HATCH_STYLE', 'FILL_AREA_STYLE_TILES'));
        else if (r2 === 2) add(g, 'FILL_AREA_STYLE_HATCHING', "' '," + ref(g, 'CURVE_STYLE') + ',' + ref(g, 'ONE_DIRECTION_REPEAT_FACTOR') + ',' + ref(g, 'CARTESIAN_POINT') + ',' + ref(g, 'CARTESIAN_POINT') + ',' + ANG());
        else if (r2 === 3) add(g, 'ONE_DIRECTION_REPEAT_FACTOR', "' '," + ref(g, 'VECTOR'));
        else add(g, 'EXTERNALLY_DEFINED_HATCH_STYLE', 'IDENTIFIER(' + STR() + '),' + ref(g, 'EXTERNAL_SOURCE'));
        break;
      }
      case 36: {
        const r2 = rnd(4);
        if (r2 === 0) add(g, 'FILL_AREA_STYLE_TILES', "' '," + ref(g, 'TWO_DIRECTION_REPEAT_FACTOR') + ',' + refs(g, 1, 'FILL_AREA_STYLE_TILE_SYMBOL_WITH_STYLE') + ',1.');
        else if (r2 === 1) add(g, 'TWO_DIRECTION_REPEAT_FACTOR', "' '," + ref(g, 'VECTOR') + ',' + ref(g, 'VECTOR'));
        else if (r2 === 2) add(g, 'FILL_AREA_STYLE_TILE_SYMBOL_WITH_STYLE', "' '," + ref(g, 'STYLED_ITEM', 'ANNOTATION_SYMBOL_OCCURRENCE'));
        else add(g, 'TWO_DIRECTION_REPEAT_FACTOR', '(GEOMETRIC_REPRESENTATION_ITEM()ONE_DIRECTION_REPEAT_FACTOR(' + ref(g, 'VECTOR') + ')REPRESENTATION_ITEM(\' \')TWO_DIRECTION_REPEAT_FACTOR(' + ref(g, 'VECTOR') + '))', true);
        break;
      }
      case 37: {
        const r2 = rnd(5);
        if (r2 === 0) add(g, 'DEFINED_SYMBOL', "' '," + ref(g, 'PRE_DEFINED_TERMINATOR_SYMBOL', 'EXTERNALLY_DEFINED_SYMBOL', 'PRE_DEFINED_POINT_MARKER_SYMBOL') + ',' + ref(g, 'SYMBOL_TARGET'));
        else if (r2 === 1) add(g, 'SYMBOL_TARGET', "' '," + ref(g, 'AXIS2_PLACEMENT_2D', 'CARTESIAN_POINT') + ',' + NUM() + ',' + NUM());
        else if (r2 === 2) add(g, 'PRE_DEFINED_TERMINATOR_SYMBOL', STR());
        else if (r2 === 3) add(g, 'EXTERNALLY_DEFINED_SYMBOL', pick(["IDENTIFIER('arrow')", "IDENTIFIER('it''s')", 'x', "IDENTIFIER('\\X2\\65E5\\X0\\')"]) + ',' + ref(g, 'EXTERNAL_SOURCE'));
        else add(g, 'PRE_DEFINED_POINT_MARKER_SYMBOL', STR());
        break;
      }
      case 38: case 39: add(g, 'TEXT_LITERAL_WITH_EXTENT', STR() + ',' + STR() + ',' + ref(g, 'AXIS2_PLACEMENT_2D', 'CARTESIAN_POINT') + ",'baseline left'," + pick(['.RIGHT.', '.DOWN.', ' .up. ']) + ',' + ref(g, 'EXTERNALLY_DEFINED_TEXT_FONT', 'PRE_DEFINED_TEXT_FONT') + ',' + ref(g, 'PLANAR_EXTENT')); break;
      case 40: {
        const r2 = rnd(5);
        if (r2 === 0) add(g, 'PLANAR_EXTENT', "' '," + NUM() + ',' + NUM());
        else if (r2 === 1) add(g, pick(['EXTERNALLY_DEFINED_TEXT_FONT', 'PRE_DEFINED_TEXT_FONT']), "IDENTIFIER('ＭＳ ゴシック')," + ref(g, 'EXTERNAL_SOURCE'));
        else if (r2 === 2) add(g, 'TEXT_STYLE_FOR_DEFINED_FONT', ref(g, 'COLOUR_RGB', 'DRAUGHTING_PRE_DEFINED_COLOUR'));
        else if (r2 === 3) add(g, 'TEXT_STYLE', "' '," + ref(g, 'TEXT_STYLE_FOR_DEFINED_FONT'));
        else add(g, 'TEXT_STYLE', "(TEXT_STYLE(' '," + ref(g, 'TEXT_STYLE_FOR_DEFINED_FONT') + ")TEXT_STYLE_WITH_BOX_CHARACTERISTICS(' ',(BOX_SLANT_ANGLE(" + ANG() + ")))TEXT_STYLE_WITH_SPACING(LENGTH_MEASURE(" + NUM() + ")))", true);
        break;
      }
      case 41: add(g, 'ANNOTATION_FILL_AREA', "' '," + refs(g, 1 + rnd(3), 'POLYLINE', 'CIRCLE', 'ELLIPSE', 'COMPOSITE_CURVE')); break;
      case 42: {
        const r2 = rnd(3);
        if (r2 === 0) add(g, 'SYMBOL_REPRESENTATION_MAP', ref(g, 'AXIS2_PLACEMENT_2D') + ',' + ref(g, 'DRAUGHTING_SUBFIGURE_REPRESENTATION'));
        else if (r2 === 1) add(g, 'DRAUGHTING_SUBFIGURE_REPRESENTATION', pick(["'$$SXF_PART_a'", "' '"]) + ',' + refs(g, 1 + rnd(3), 'STYLED_ITEM', 'ANNOTATION_CURVE_OCCURRENCE') + ',#1');
        else add(g, 'MAPPED_ITEM', "(MAPPED_ITEM(' '," + ref(g, 'SYMBOL_REPRESENTATION_MAP') + ',' + ref(g, 'SYMBOL_TARGET') + ")REPRESENTATION_ITEM(' ')GEOMETRIC_REPRESENTATION_ITEM()ANNOTATION_OCCURRENCE()STYLED_ITEM((),#1))", true);
        break;
      }
      default: {
        const r2 = rnd(6);
        if (r2 === 0) add(g, 'DRAUGHTING_TITLE', refs(g, 1, 'DRAWING_REVISION') + ",' '," + STR());
        else if (r2 === 1) add(g, 'CONTRACT', STR() + ',' + STR() + ',#1');
        else if (r2 === 2) add(g, 'CALENDAR_DATE', pick(['2026,17,12', '0,1,1', 'x,1,2']));
        else if (r2 === 3) add(g, 'ORGANIZATION', "' '," + STR() + ",' '");
        else if (r2 === 4) add(g, 'ORGANIZATION_ROLE', pick(["'creator'", "'owner'", "'x'"]));
        else add(g, 'DRAUGHTING_ORGANIZATION_ASSIGNMENT', ref(g, 'ORGANIZATION') + ',' + ref(g, 'ORGANIZATION_ROLE') + ',(#1)');
      }
    }
    // 後ろの番号を先に指す (並べ直しが働く)
    if (rnd(80) === 0 && g.lines.length > 2) forward.push(g.lines.splice(rnd(g.lines.length - 1), 1)[0]);
  }
  const lines = rnd(6) ? [...forward, ...g.lines] : g.lines.concat(forward);
  if (rnd(10) === 0) lines.reverse();
  return "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('SCADEC level2 feature_mode'),'2;1');\nENDSEC;\nDATA;\n" + lines.join(rnd(5) ? '\n' : '') + '\nENDSEC;\nEND-ISO-10303-21;\n';
}

describe('SXF の P21 (AP202) の表を部品で作る (0.6702)', () => {
  test('乱数の図面', () => {
    for (let i = 0; i < N; i++) {
      const t = doc(20 + rnd(i % 10 === 0 ? 600 : 200));
      same(t, 'seed ' + seed + ' #' + i + '\n' + t.slice(0, 4000));
    }
    // 部品の道で読めたものが十分にある (前の道に戻ったものばかりでは比べたことにならない)
    expect(stats.kernel).toBeGreaterThan(N * 0.6);
    expect(stats.fallback).toBeGreaterThan(0);
  }, 600000);
  test('部品の道で読む・前の道に戻る', () => {
    const t = "DATA;\n#1=CARTESIAN_POINT(' ',(1.,2.));\n#2=DIRECTION(' ',(1.,0.));\n#3=AXIS2_PLACEMENT_2D(' ',#1,#2);\n#4=CIRCLE(' ',#3,5.);\n#5=COLOUR_RGB('c',1.,0.,0.);\n" +
      "#6=DRAUGHTING_PRE_DEFINED_CURVE_FONT('dashed');\n#7=LENGTH_MEASURE_WITH_UNIT(POSITIVE_LENGTH_MEASURE(0.5),#1);\n#8=CURVE_STYLE(' ',#6,#7,#5);\n" +
      "#9=PRESENTATION_STYLE_ASSIGNMENT((#8));\n#10=STYLED_ITEM(' ',(#9),#4);\nENDSEC;\n";
    const a = same(t, 'circle');
    expect(a.last).toBe('kernel');
    const doc0 = P21Ap202Parser.parse(t, {});
    const c = doc0.entities()[0] as any;
    expect(c.constructor.name).toBe('CadCircle');
    expect(c.properties().color.r).toBe(255);
    // 16 進の長い番号は部品が読みきれない (前の道で読む)
    expect(same(t.replace('#10=', '#0x1234567890ABCDEF='), 'hex').last).toBe('fallback');
  });
  const dirs = (process.env.KERNELS_SXF || '').split(';').filter(Boolean);
  test.skipIf(!dirs.length)('実物 (KERNELS_SXF)', () => {
    const files: string[] = [];
    for (const d of dirs) {
      if (statSync(d).isDirectory()) for (const f of readdirSync(d)) { if (/\.p21$/i.test(f)) files.push(join(d, f)); }
      else files.push(d);
    }
    for (const f of files) {
      const b = readFileSync(f);
      const t = P21Reader.decodeText(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
      if (!t.includes('AP202_mode') && !/STYLED_ITEM/.test(t)) continue;
      const a = same(t, f);
      process.stderr.write('一致 ' + a.last + ' ' + f + ' ' + b.length + '\n');
    }
  }, 1800000);
});
