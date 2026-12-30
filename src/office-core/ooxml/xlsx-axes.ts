// 【追加 0.13751】.xlsx の第 2 軸のある複合グラフ (縦棒と線) で、項目軸を反転すると値の軸が 2 本とも同じ側に書かれる (Excel と同じ並び)。
// 表示用ライブラリは軸の第 1・第 2 を置き場所で見分けるので、第 2 の値軸の指定を失って「Unsupported chart」になる。
// その形のグラフだけ、第 1 の値軸を左・第 2 を右と書き直した写しをライブラリに渡す (置き場所は、描く時に軸の反転から決め直す)
import { ZipReader } from '../../common/archive/zip';
import { zipStored } from '../../common/archive/write';
import { OFFICE_PART_BYTES } from '../../common/limits';

/** 直す形なら直した XML、そうでなければ null。値の軸が 2 本で置き場所が同じ、片方だけが「最大で交差」(第 2 軸) の棒と線の図 */
export function fixChartAxes(xml: string): string | null {
  // 【追加 0.13801】横棒は、表示用ライブラリが項目の軸を「下」・値の軸を「左」と書いた図でだけ値の軸の題を出す (Excel が書く「左」「下」の組では出ない)。その組に書き直した写しを渡す
  if (/<(?:\w+:)?barDir\s+val="bar"/.test(xml) && !/<(?:\w+:)?lineChart\b/.test(xml)) {
    const cat = [...xml.matchAll(/<((?:\w+:)?(?:catAx|dateAx))>[\s\S]*?<\/\1>/g)], val = [...xml.matchAll(/<((?:\w+:)?valAx)>[\s\S]*?<\/\1>/g)];
    const pos = /(<(?:\w+:)?axPos\s+val=")([lrtb])"/;
    const c = cat[0], v = val[0];
    if (cat.length === 1 && val.length === 1 && c && v && /<(?:\w+:)?title\b/.test(v[0]) && pos.test(c[0]) && pos.test(v[0]) && (pos.exec(c[0])![2] !== 'b' || pos.exec(v[0])![2] !== 'l')) {
      let out = xml;
      for (const [a, to] of [[c, 'b'], [v, 'l']].sort((x, y) => (y[0] as RegExpExecArray).index - (x[0] as RegExpExecArray).index) as [RegExpExecArray, string][])
        out = out.slice(0, a.index) + a[0].replace(pos, `$1${to}"`) + out.slice(a.index + a[0].length);
      return out;
    }
  }
  if (!/<(?:\w+:)?barChart\b/.test(xml) || !/<(?:\w+:)?lineChart\b/.test(xml)) return null;
  const axes = [...xml.matchAll(/<((?:\w+:)?valAx)>[\s\S]*?<\/\1>/g)];
  if (axes.length !== 2) return null;
  const pos = axes.map(a => /<(?:\w+:)?axPos\s+val="([lr])"/.exec(a[0])?.[1]);
  const max = axes.map(a => /<(?:\w+:)?crosses\s+val="max"/.test(a[0]));
  if (!pos[0] || pos[0] !== pos[1] || max[0] === max[1]) return null;
  let out = xml;
  for (let i = 1; i >= 0; i--) {   // 後ろから置き換える (前の位置がずれない)
    const a = axes[i]!;
    out = out.slice(0, a.index) + a[0].replace(/(<(?:\w+:)?axPos\s+val=")[lr]"/, `$1${max[i] ? 'r' : 'l'}"`) + out.slice(a.index + a[0].length);
  }
  return out;
}

/** 直すグラフがあれば組み直した ZIP (圧縮なし) を返す。無ければ (読めなければ) 元のまま */
export async function withXlsxAxes(buf: ArrayBuffer): Promise<ArrayBuffer> {
  try {
    const list = ZipReader.listEntries(buf);
    const fixed = new Map<string, Uint8Array>();
    for (const e of list) {
      if (!/(^|\/)charts\/chart\d*\.xml$/i.test(e.name) || e.encrypted || e.uSize > OFFICE_PART_BYTES) continue;
      const out = fixChartAxes(new TextDecoder().decode(await ZipReader.extract(buf, e, 0, OFFICE_PART_BYTES)));
      if (out !== null) fixed.set(e.name, new TextEncoder().encode(out));
    }
    if (!fixed.size) return buf;
    let total = 0;
    const files: { name: string; data: Uint8Array; mtime?: number }[] = [];
    for (const e of list) {
      if (e.encrypted) return buf;
      const data = fixed.get(e.name) ?? await ZipReader.extract(buf, e, 0, OFFICE_PART_BYTES);
      total += data.length;
      if (total > OFFICE_PART_BYTES) return buf;
      files.push({ name: e.name, data, mtime: e.mtime });
    }
    return zipStored(files).slice().buffer as ArrayBuffer;
  } catch { return buf; }
}
