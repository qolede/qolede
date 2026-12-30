// 【追加 0.13451】簡易整合確認の続き: 地質データの項目の確かめに要るボーリング交換用データを読み、common/geo-data-check に渡す
import { geoFindingSteps, type GeoFile } from '../../common/delivery/geo-data-check';
import { ignored } from '../../common/ignore';
import { SPEC_XML_BYTES } from '../../common/limits';
import type { SpecFinding } from '../../common/delivery/spec-check';
import { yieldToMain } from '../../common/yield-main';
import { detectEncodingAndReadText } from './file-kinds';

const BED_FILES = 2000;   // 読む交換用データの数の上限

// 地質データの指摘を返す。xmls の管理ファイルに、BORING フォルダの DATA の交換用データを足して渡す (alive が false になったらやめる)
export async function geoCheck(recs: { file: File; path: string }[], xmls: GeoFile[], alive: () => boolean): Promise<SpecFinding[]> {
  const roots = xmls.filter(x => /(^|\/)BORING\.XML$/i.test(x.path)).map(x => x.path.slice(0, x.path.lastIndexOf('/') + 1).toUpperCase());
  if (!roots.length) return [];
  const list: GeoFile[] = xmls.filter(x => /(^|\/)(BORING|COREPIC|GRNDTST)\.XML$/i.test(x.path));
  let n = 0, skipped = 0;
  for (const r of recs) {
    const up = r.path.toUpperCase();
    if (!/(^|\/)DATA\/BED\d{4}\.XML$/.test(up) || !roots.some(d => up.startsWith(d + 'DATA/'))) continue;
    if (r.file.size > SPEC_XML_BYTES || ++n > BED_FILES) { skipped++; continue; }
    await yieldToMain();
    if (!alive()) return [];
    try { list.push({ path: r.path, text: await detectEncodingAndReadText(r.file) }); }
    catch (e) { ignored('読めない交換用データは読み取り結果の方で知らせる', e); }
  }
  const steps = geoFindingSteps(list);
  let s = steps.next(), last = performance.now();
  while (!s.done) {
    if (performance.now() - last > 50) { await yieldToMain(); last = performance.now(); if (!alive()) return []; }
    s = steps.next();
  }
  const out = s.value;
  if (skipped) {
    const top = xmls.find(x => /(^|\/)BORING\.XML$/i.test(x.path)) as GeoFile;
    out.push({ path: top.path, level: 'info', msg: 'ボーリング交換用データ ' + skipped + ' 本は大きいか数が多いので、項目を確かめていません' });
  }
  return out;
}

