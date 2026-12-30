// 【追加 0.13451】地質データ (BORING フォルダ) の項目の確かめ。管理ファイルとボーリング交換用データ (BED) の間で、
// 同じものを指す項目が食い違っていないかを見る。根拠は「地質・土質調査成果電子納品要領」(令和8年2月版):
//   ・BEDNNNN.XML・BRGNNNN の NNNN はボーリング連番 (第 2 編 ファイルの命名規則)
//   ・COREPIC.XML のボーリング名・連番は地質情報管理項目に一致させる。写真ファイル名の番号はボーリング連番 (第 5 編)
//   ・GRNDTST.XML の地点名・経緯度・標高は、当該調査のボーリングでは BED の A 様式と一致させる。BRGNNNN の番号はボーリング連番 (第 6 編)
//   ・測地系のコードは 00〜03
// BORING.XML と BED の項目の一致と、深さの前後は、要領に明記が無いので「注意」にとどめる (このほかの指摘もすべて「注意」)。
// 空の項目は比べない (必須の項目が空なことは簡易整合確認の本体が言う)。画面に触らない。
import type { SpecFinding } from './spec-check';
import { bareXml } from '../text/xml-prolog';
import { xmlParserError } from '../text/xml-error';

// 読んだ管理ファイル・交換用データ 1 つ (path は成果品の中の道、text は中身)
export interface GeoFile { path: string; text: string; }

// 道のフォルダーの部分 (末尾の / まで) と、ファイル名の部分
const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);
const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const DATUMS = ['00', '01', '02', '03'];
const SAMPLES = 3;   // 同じ指摘が多いときに並べる例の数

// e の下で最初に現れる要素の値 (無ければ '')
const val = (e: Element, tag: string) => (e.getElementsByTagName(tag)[0]?.textContent || '').trim();
// 数の形の文字なら数に、ほかは null
const num = (s: string) => /^-?(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : null;

// XML を読む (読めなければ null)
function parse(text: string): Document | null {
  const doc = new DOMParser().parseFromString(bareXml(text, true), 'text/xml');
  return xmlParserError(doc) || !doc.documentElement ? null : doc;
}

/* 経緯度 (度・分・秒) を秒にする。欠けや数でないものがあれば null。西経・南緯は度の頭の - */
function seconds(e: Element, axis: '経度' | '緯度'): number | null {
  const ds = val(e, axis + '_度'), d = num(ds), m = num(val(e, axis + '_分')), s = num(val(e, axis + '_秒'));
  if (d === null || m === null || s === null) return null;
  return (ds.startsWith('-') ? -1 : 1) * (Math.abs(d) * 3600 + m * 60 + s);
}

// ボーリング 1 本の、比べる項目 (経緯度は秒)
interface Hole {
  name: string; no: number | null; datum: string;
  lon: number | null; lat: number | null; elev: number | null; total: number | null;
}
// 要素からボーリングの項目を拾う
function hole(e: Element): Hole {
  return {
    name: val(e, 'ボーリング名'), no: num(val(e, 'ボーリング連番')), datum: val(e, '測地系'),
    lon: seconds(e, '経度'), lat: seconds(e, '緯度'), elev: num(val(e, '孔口標高')),
    total: num(val(e, '総削孔長') || val(e, '総掘進長')),
  };
}

// どちらも値があって、差が tol より大きいか
const differ = (a: number | null, b: number | null, tol: number) => a !== null && b !== null && Math.abs(a - b) > tol;
/* 2 つの記録で食い違う項目の名前 */
function diffItems(a: Hole, b: Hole, items: ('name' | 'no' | 'pos' | 'datum' | 'elev' | 'total')[]): string[] {
  const out: string[] = [];
  for (const k of items) {
    if (k === 'name' && a.name && b.name && a.name !== b.name) out.push('ボーリング名 (' + a.name + ' と ' + b.name + ')');
    if (k === 'no' && differ(a.no, b.no, 0)) out.push('ボーリング連番 (' + a.no + ' と ' + b.no + ')');
    if (k === 'pos' && (differ(a.lon, b.lon, 0.00005) || differ(a.lat, b.lat, 0.00005))) out.push('経緯度');
    if (k === 'datum' && a.datum && b.datum && a.datum !== b.datum) out.push('測地系 (' + a.datum + ' と ' + b.datum + ')');
    if (k === 'elev' && differ(a.elev, b.elev, 0.005)) out.push('標高 (' + a.elev + ' と ' + b.elev + ')');
    if (k === 'total' && differ(a.total, b.total, 0.005)) out.push('総削孔長 (' + a.total + ' と ' + b.total + ')');
  }
  return out;
}

/* 同じ種類の指摘を 1 件にまとめる */
class Bag {
  private m = new Map<string, { path: string; msg: string; fix: string; ex: string[]; n: number }>();
  // 指摘を足す (同じファイル・同じ文は数と例をまとめる)
  add(path: string, msg: string, fix: string, example = '') {
    const key = path + '\0' + msg;
    let g = this.m.get(key);
    if (!g) this.m.set(key, g = { path, msg, fix, ex: [], n: 0 });
    g.n++;
    if (example && g.ex.length < SAMPLES && !g.ex.includes(example)) g.ex.push(example);
  }
  // まとめた指摘 (すべて「注意」)
  list(): SpecFinding[] {
    return [...this.m.values()].map(g => ({
      path: g.path, level: 'warn' as const, fix: g.fix,
      msg: g.msg + (g.ex.length ? ' (' + (g.n > 1 ? g.n + ' 件。例: ' : '') + g.ex.join('、') + ')' : ''),
    }));
  }
}

/* 値の形 (度分秒の範囲・測地系のコード) */
function checkPlace(bag: Bag, path: string, e: Element, who: string) {
  const datum = val(e, '測地系');
  if (datum && !DATUMS.includes(datum)) bag.add(path, '測地系のコードが 00〜03 ではありません', '日本測地系は 00、JGD2000 は 01、JGD2011 は 02、JGD2024 は 03 です', who + ' ' + datum);
  for (const axis of ['経度', '緯度'] as const) {
    const m = num(val(e, axis + '_分')), s = num(val(e, axis + '_秒')), d = num(val(e, axis + '_度'));
    const bad = (m !== null && (m < 0 || m >= 60)) || (s !== null && (s < 0 || s >= 60)) || (d !== null && Math.abs(d) > (axis === '経度' ? 180 : 90));
    if (bad) bag.add(path, axis + 'の度・分・秒が範囲の外です', '分と秒は 0 以上 60 未満で書きます', who);
  }
}

/* ファイル名 (BEDnnnn.XML・BRGnnnn.*) の番号とボーリング連番 */
function checkNumber(bag: Bag, path: string, file: string, re: RegExp, no: number | null, who: string) {
  const m = re.exec(file);
  if (m && no !== null && Number(m[1]) !== no) bag.add(path, 'ファイル名の番号がボーリング連番と違います', 'ファイル名の番号はボーリング連番に合わせます', who + ' の連番 ' + no + ' に ' + file);
}

// BORING フォルダ 1 つ分を確かめる (files は大文字にした道 → ファイル)
function* checkFolder(bag: Bag, boring: GeoFile, files: Map<string, GeoFile>): Generator<void, void> {
  const root = dirOf(boring.path);
  const under = (p: string) => files.get((root + p).toUpperCase());
  const doc = parse(boring.text);
  if (!doc) return;
  const beds = new Map<string, Hole | null>();
  const bed = (file: string): Hole | null => {
    const key = file.toUpperCase();
    let h = beds.get(key);
    if (h === undefined) {
      const f = under('DATA/' + file), d = f ? parse(f.text) : null;
      beds.set(key, h = d ? hole(d.documentElement) : null);
    }
    return h;
  };

  const holes: Hole[] = [];
  for (const e of Array.from(doc.getElementsByTagName('ボーリング情報'))) {
    const h = hole(e), who = h.name || '連番 ' + h.no;
    holes.push(h);
    checkPlace(bag, boring.path, e, who);
    const bedName = val(e, 'ボーリング交換用データファイル名');
    checkNumber(bag, boring.path, bedName, /^BED(\d{4})\.XML$/i, h.no, who);
    checkNumber(bag, boring.path, val(e, '電子柱状図ファイル名'), /^BRG(\d{4})\./i, h.no, who);
    checkNumber(bag, boring.path, val(e, '電子簡略柱状図ファイル名'), /^BRG(\d{4})\./i, h.no, who);
    const b = bedName ? bed(bedName) : null;
    yield;
    if (!b) continue;
    const items = diffItems(h, b, ['name', 'no', 'pos', 'datum', 'elev', 'total']);
    if (items.length) bag.add(boring.path, who + ' の項目が ' + bedName + ' と違います: ' + items.join('、'), 'ボーリング交換用データと地質情報管理ファイルのどちらが正しいかを確かめて、そろえます');
  }
  // 連番・名前で地質情報管理ファイルのボーリングを引く
  const byNo = new Map<number, Hole>(), names = new Set<string>();
  for (const h of holes) { if (h.no !== null) byNo.set(h.no, h); if (h.name) names.add(h.name); }

  const core = under('PIC/COREPIC.XML'), coreDoc = core ? parse(core.text) : null;
  if (core && coreDoc && holes.length) for (const e of Array.from(coreDoc.getElementsByTagName('ボーリングコア写真情報'))) {
    const file = val(e, '写真ファイル名'), name = val(e, 'ボーリング名'), no = num(val(e, 'ボーリング連番'));
    const h = no === null ? undefined : byNo.get(no);
    if (no !== null && !h) bag.add(core.path, 'ボーリング連番が BORING.XML にありません', 'BORING.XML の連番に合わせます', '連番 ' + no + ' の ' + file);
    else if (h && name && h.name && name !== h.name) bag.add(core.path, 'ボーリング名が BORING.XML の同じ連番と違います', 'BORING.XML のボーリング名に合わせます', '連番 ' + no + ' は ' + h.name + '、写真は ' + name);
    else if (no === null && name && !names.has(name)) bag.add(core.path, 'ボーリング名が BORING.XML にありません', 'BORING.XML のボーリング名に合わせます', name);
    const fm = /^[CR](\d{4})\d{3}\./i.exec(file);
    if (fm && no !== null && Number(fm[1]) !== no) bag.add(core.path, '写真ファイル名の番号がボーリング連番と違います', '写真ファイル名の 2〜5 字目はボーリング連番にします', '連番 ' + no + ' に ' + file);
    const top = num(val(e, 'コア上端深度')), bottom = num(val(e, 'コア下端深度'));
    if (top !== null && bottom !== null && bottom < top) bag.add(core.path, 'コア下端深度がコア上端深度より浅くなっています', '上端と下端の深度を確かめます', file);
    if (h && h.total !== null && bottom !== null && bottom > h.total + 0.005) bag.add(core.path, 'コア下端深度がボーリングの総削孔長を超えています', '深度と総削孔長を確かめます', file + ' は ' + bottom + ' m、総削孔長は ' + h.total + ' m');
  }

  const test = under('TEST/GRNDTST.XML'), testDoc = test ? parse(test.text) : null;
  if (test && testDoc) for (const e of Array.from(testDoc.getElementsByTagName('試験情報'))) {
    const place = val(e, '地点名'), folder = val(e, 'フォルダ名'), bedName = val(e, 'ボーリング交換用データファイル名'), who = place || folder;
    checkPlace(bag, test.path, e, who);
    const fm = /^BRG(\d{4})$/i.exec(folder);   // 末尾に A の付く既設の孔は、当該調査の連番ではない
    if (fm && holes.length && !byNo.has(Number(fm[1]))) bag.add(test.path, 'フォルダ名の番号のボーリング連番が BORING.XML にありません', '当該調査のボーリングは連番に合わせ、既設の孔は BRGNNNNA にします', who + ' の ' + folder);
    const bm = /^BED(\d{4})\.XML$/i.exec(bedName);
    if (fm && bm && fm[1] !== bm[1]) bag.add(test.path, 'フォルダ名の番号とボーリング交換用データの番号が違います', 'どちらもボーリング連番にします', who + ' の ' + folder + ' と ' + bedName);
    const b = bedName ? bed(bedName) : null;
    yield;
    if (b) {
      const pos = e.getElementsByTagName('位置情報')[0];
      const t: Hole = pos ? { ...hole(pos), name: place, elev: num(val(pos, '標高')) } : { ...hole(e), name: place };
      const items = diffItems({ ...t, no: null, total: null }, b, ['name', 'pos', 'datum', 'elev']);
      if (items.length) bag.add(test.path, who + ' の地点の項目が ' + bedName + ' と違います: ' + items.join('、'), '当該調査のボーリングは、交換用データの標題情報と地点名・経緯度・標高をそろえます');
    }
    for (const t of Array.from(e.getElementsByTagName('各種試験情報'))) {
      const top = num(val(t, '試験上端深度')), bottom = num(val(t, '試験下端深度'));
      if (top !== null && bottom !== null && bottom < top) bag.add(test.path, '試験下端深度が試験上端深度より浅くなっています', '上端と下端の深度を確かめます', who + ' ' + val(t, '試験名称'));
    }
  }
}

/* 地質データの指摘。list は BORING.XML・COREPIC.XML・GRNDTST.XML・BEDnnnn.XML (ほかが混じってもよい) */
export function geoFindings(list: GeoFile[]): SpecFinding[] {
  const steps = geoFindingSteps(list);
  let s = steps.next();
  while (!s.done) s = steps.next();
  return s.value;
}
// 【追加 0.13851】geoFindings を、交換用データを 1 本読むごとに yield する形で (ボーリングが数百本あると、まとめて読む間は画面が止まる)
export function* geoFindingSteps(list: GeoFile[]): Generator<void, SpecFinding[]> {
  const files = new Map(list.map(f => [f.path.toUpperCase(), f] as [string, GeoFile]));
  const bag = new Bag();
  for (const f of list) if (nameOf(f.path).toUpperCase() === 'BORING.XML') yield* checkFolder(bag, f, files);
  return bag.list();
}

/* GRNDTST.XML のボーリング交換用データは、隣の DATA フォルダにある (第 6 編)。管理ファイルの下だけを探す確かめが
 * 「下にありません」とした指摘のうち、DATA にあるものを外す */
export function withoutFoundBeds(findings: SpecFinding[], files: string[]): SpecFinding[] {
  const have = new Set(files.map(f => f.toUpperCase()));
  return findings.filter(f => {
    if (!/(^|\/)TEST\/GRNDTST\.XML$/i.test(f.path)) return true;
    const m = /^<ボーリング交換用データファイル名> に書かれたファイル (BED\d{4}\.XML) が/i.exec(f.msg);
    return !m || !have.has((dirOf(dirOf(f.path).slice(0, -1)) + 'DATA/' + m[1]).toUpperCase());
  });
}
