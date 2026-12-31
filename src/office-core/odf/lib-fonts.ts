// =================================================================================================
// ODF の書体の種類の指定 (style:font-family-generic、ODF 1.4 Part 3 20.) を表示用ライブラリへ渡す
//
// ods・odp の変換の部品はこの指定を読まないので、端末に無い書体はゴシック系になる (odt の部品は読む)。
// 書体の名前ごとの種類を作り、書体の種類を決める所 (common/lib-patches の FONT_NAME_CLASS) が名前の判断より先に使う。
// roman は明朝系、swiss はゴシック系、modern は字の幅が可変と書かれていなければ等幅。ほかの指定は今までどおり名前で決める
// =================================================================================================
import { openZip, parseXml } from '../common/prelude';
import { ignored } from '../../common/ignore';
import { ODS_LIB_NUMFMT_BYTES } from '../../common/limits';
import { odfAttr, odfDescendants } from './xml';

export type OdfFontClass = 'serif' | 'sans' | 'mono';

/* 書体の並びの先頭の名前を、引用符を外して小文字にする (lib-patches の qdNameClass と同じ形) */
const key = (family: string) => family.split(',')[0]!.trim().replace(/^['"]+|['"]+$/g, '').trim().toLowerCase();

/* 1 つの XML から、書体の名前 → 種類 を out に足す (先に書かれた方を使う)。書体の宣言と、文字の書式に直に書いた指定を見る */
export function odfFontClassesInto(xml: string, out: Map<string, OdfFontClass>) {
  if (!xml.includes('font-family-generic')) return;
  const root = parseXml(xml, 'content.xml').documentElement;
  for (const e of [...odfDescendants(root, 'font-face'), ...odfDescendants(root, 'text-properties')]) {
    for (const s of ['', '-asian', '-complex']) {
      const family = odfAttr(e, 'font-family' + s), generic = odfAttr(e, 'font-family-generic' + s);
      if (!family || !generic) continue;
      const cls = generic === 'roman' ? 'serif' : generic === 'swiss' ? 'sans' : generic === 'modern' && odfAttr(e, 'font-pitch' + s) !== 'variable' ? 'mono' : null;
      if (cls && !out.has(key(family))) out.set(key(family), cls);
    }
  }
}

/* ODF の書庫 → 書体の名前ごとの種類。指定が無い・読めないときは null */
export async function odfFontClasses(buf: ArrayBuffer): Promise<Map<string, OdfFontClass> | null> {
  const out = new Map<string, OdfFontClass>();
  try {
    const z = await openZip(buf);
    for (const name of ['content.xml', 'styles.xml']) {
      if (z.size(name) > ODS_LIB_NUMFMT_BYTES) continue;
      const x = await z.text(name);
      if (x) odfFontClassesInto(x, out);
    }
  } catch (e) { ignored('書体の種類の指定が読めなければ、名前で決める', e); }
  return out.size ? out : null;
}
