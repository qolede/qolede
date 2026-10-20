// CAD の図形のモデル (src/cad-engine/00-model.ts) の、any にしている値の宣言に、名前から見当を付けた型を付ける (0.305 で使った)。
//   node tools/ts-model-types.mjs
// 付けたあとに型検査で合わないと言われた値は、any に戻す (回して、指摘が無くなるまで)。動きは変わらない (宣言だけ)。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root } from './assemble.mjs';

const file = path.join(root, 'src/cad-engine/00-model.ts');
const RULES = [
  [/^(p[1-4]|pos|point|basePt|alignPt|defPt|txtPos|fp[12]|majorEnd|insPt|paperCenterPt|modelCenterPt|centerPt|startPt|endPt)$/, 'Point2D'],
  [/^(frameBds|drawingAreaBds)$/, 'Bounds2D | null'],
  [/^(r|sa|ea|h|rot|wf|refW|ratioVal|sx|sy|deg|flagsVal|txtH|txtRot|fitW|fitSp|measurement|angle|scale|paperW|paperH|modelH|startParam|endParam|lineWeightMm|ap|ha|va|hType|dimType|bulge|penNumber|penAttr|sxfColorCode)$/, 'number'],
  [/^(name|_name|layerName|lineTypeName|style|txt|blockName|_blockName|layoutName|patternName|blkName|handle)$/, 'string'],
  [/^(entitiesArr)$/, 'CadEntity[]'],
  [/^(_props)$/, 'EntityProperties'],
  [/^(cpts|fitPts)$/, 'Point2D[]'],
  [/^(knotsArr)$/, 'number[]'],
];
let text = fs.readFileSync(file, 'utf8');
let changed = 0;
text = text.replace(/^(\s*declare )([A-Za-z_$][\w$]*): any;/gm, (s, head, name) => {
  for (const [re, ty] of RULES) if (re.test(name)) { changed++; return `${head}${name}: ${ty};`; }
  return s;
});
fs.writeFileSync(file, text);
console.log('型を付けた宣言 ' + changed);
const tsc = () => { try { execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.json'), '--pretty', 'false'], { encoding: 'utf8' }); return ''; } catch (e) { return (e.stdout || '') + (e.stderr || ''); } };
for (let round = 1; round <= 10; round++) {
  const out = tsc();
  const errs = out.split('\n').filter(l => / error TS/.test(l));
  console.log('回 ' + round + ': 指摘 ' + errs.length);
  if (!errs.length) break;
  // 指摘の行に出てくる「.名前」で、今回型を付けた宣言の名前を any に戻す
  const lines = new Map();
  for (const l of errs) {
    const m = /^(.+?)\((\d+),\d+\)/.exec(l);
    if (!m) continue;
    const f = path.resolve(root, m[1]);
    if (!lines.has(f)) lines.set(f, fs.readFileSync(f, 'utf8').split('\n'));
    const src = lines.get(f)[+m[2] - 1] + ' ' + l;
    for (const [, n] of src.matchAll(/(?:this|\b[a-z]\w*)\.([A-Za-z_$][\w$]*)/g)) {
      const re = new RegExp(`^(\\s*declare ${n.replace(/\$/g, '\\$')}): (?!any;)[^;]+;`, 'm');
      text = text.replace(new RegExp(re.source, 'gm'), `$1: any;`);
    }
    for (const [, n] of l.matchAll(/'([A-Za-z_$][\w$]*)'/g)) text = text.replace(new RegExp(`^(\\s*declare ${n.replace(/\$/g, '\\$')}): (?!any;)[^;]+;`, 'gm'), `$1: any;`);
  }
  fs.writeFileSync(file, text);
}
const left = (text.match(/declare [\w$]+: any;/g) || []).length;
console.log('any のまま残った宣言 ' + left);
