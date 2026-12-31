// 【0.10946】0.10945 までの src/app/formats/geotech/boring-draw.ts を凍結したもの (読みは rust/kernels の boring.rs に移した。突き合わせ用)
// =================================================================================================
// 【追加 0.536】ボーリング交換用データ (BEDnnnn.XML) の柱状図 (BoringDraw): 深度を縦軸に、地層・N値・観察記事などを SVG で描く
//
// 地質・土質調査成果電子納品要領 R8.2 の「ボーリング交換用データ」(DTD は BED0500。旧版 BED0210 なども同じ要素名) を読む。
// TextView の「図」で使う (BED のときだけ出る)。ネットには繋がず、部品も増やさない。
//   ・欄: 標高・深度・地層 (記号の模様)・土質名・色調・相対密度/稠度・N値 (棒と数)・観察記事・試料。
//        岩盤のデータがあれば、コア採取率・RQD・岩級・硬軟・風化・割れ目も欄を足す。孔内水位は横線で示す。
//   ・拡大縮小: + − 0 (TextView から) とボタン。縦だけが伸び縮みする (欄の幅は一定)。
//   ・図はすべて textContent と属性で作る (中身を HTML として読まない)。
//   ・模様は土質名と記号から「礫・砂・シルト・粘土・有機質・岩・盛土」に大づかみに分けた略式で、JIS の記号そのままではない。
// =================================================================================================
import { BORING_DEPTH_M } from '../../../src/common/limits';   // 【追加 0.769】
// 【0.10946】凍結: 0.10945 の前の geodeticName (src/common/soil-test-codes.ts) を写した
function geodeticName(code: string): string {
  const c = String(code || '').trim();
  if (!c) return '';
  const two: Record<string, string> = { '00': '日本測地系 (旧)', '01': '世界測地系 (JGD2000)', '02': '世界測地系 (JGD2011)', '03': '世界測地系 (JGD2024)' };
  if (two[c]) return two[c] + ' [' + c + ']';
  if (c === '0') return '日本測地系 (旧) [0]';
  if (c === '1') return '世界測地系 [1]';
  if (c === '2') return '世界測地系 (JGD2011) [2]';
  if (c === '3') return '世界測地系 (JGD2024) [3]';
  return 'コード ' + c + ' (要領の表にありません)';
}
import { noticeBox } from '../../../src/app/base/prelude';   // 【追加 0.1635】
import { xmlParserError } from '../../../src/common/text/xml-error';   // 【追加 0.1931】parsererror の見分けを 1 つに (36 回目のレビュー RF1)
const NS = 'http://www.w3.org/2000/svg';
const kids = (el: Element, name: string) => Array.from(el.children).filter(c => c.localName === name);
const kid = (el: Element | null | undefined, name: string) => (el ? kids(el, name)[0] : undefined) || null;
const txt = (el: Element | null | undefined, name: string) => { const k = kid(el, name); return k ? (k.textContent || '').trim() : ''; };
const num = (s: string) => { const v = parseFloat(s); return Number.isFinite(v) ? v : null; };
/** 【追加 0.8491】柱状図に描ける深さか (地表の上も同じ幅まで) */
const inDepth = (d: number) => Math.abs(d) <= BORING_DEPTH_M;

interface BoringBand { top: number; bottom: number; text: string; extra?: string }
interface BoringLayer extends BoringBand { sym: string; kind: string }
interface SptRow { depth: number; hits: number; pen: number; plot: number; label: string }
interface BoringSample { top: number; bottom: number; no: string }
interface BoringWater { date: string; depth: number | null; memo: string }
interface RockCol { label: string; bands: BoringBand[]; bar?: boolean }
export interface BoringModel {
  head: [string, string][];
  total: number; elev: number | null;
  layers: BoringLayer[]; colors: BoringBand[]; notes: BoringBand[]; dens: BoringBand[];
  spt: SptRow[]; samples: BoringSample[]; water: BoringWater[]; rock: RockCol[];
  cosA?: number;   // 【追加 0.695】孔に沿った深度 1 m あたりの鉛直の深さ (削孔角度の cos。鉛直下方が 0°)
}

// 土質名と記号から、模様の種類を大づかみに決める
export function soilKind(name: string, sym: string): string {
  // 【修正 0.760】「礫混じり砂」「粘土質砂」「シルト質砂」のように修飾 (混じり・混り・まじり・質) が付くときは、最後の土質 (主たる土質) を見る。
  // 0.755 までは礫・粘土・シルト・砂の順に「含まれるか」で決めたので、修飾の側の模様 (礫混じり砂が礫) になった。
  const full = name || '';
  const SOILWORD = /礫|粘土|粘性土|シルト|泥|砂|岩|ローム|火山灰|軽石|凝灰|腐植|泥炭|有機|埋土|盛土|埋め土|造成/;
  const parts = full.split(/混じり|混り|まじり|質/).filter(p => SOILWORD.test(p));
  const n = parts.length ? parts[parts.length - 1] : full;
  if (/埋土|盛土|埋め土|造成/.test(n)) return 'fill';
  if (/腐植|泥炭|有機/.test(n)) return 'org';
  if (/礫/.test(n) && !/礫岩/.test(n)) return 'gravel';
  if (/粘土|粘性土/.test(n)) return 'clay';
  if (/シルト|泥/.test(n) && !/泥岩/.test(n)) return 'silt';
  if (/砂/.test(n) && !/砂岩/.test(n)) return 'sand';
  if (/岩|ローム|火山灰|軽石|凝灰/.test(n)) return /ローム|火山灰|軽石/.test(n) ? 'silt' : 'rock';
  const c = (sym || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (/^(B|F)/.test(c)) return 'fill';
  if (/^G/.test(c)) return 'gravel';
  if (/^S/.test(c)) return 'sand';
  if (/^M/.test(c)) return 'silt';
  if (/^C/.test(c)) return 'clay';
  if (/^(O|P)/.test(c)) return 'org';
  if (/^R/.test(c)) return 'rock';
  return 'other';
}

// 下端深度だけを持つ帯の並びを、上端と下端をもつ帯にする (上端は 1 つ前の下端、先頭は 0)
function bands(root: Element, tag: string, pick: (e: Element) => { text: string; extra?: string } | null, useTop = false): BoringBand[] {
  const out: BoringBand[] = [];
  let prev = 0;
  for (const e of kids(root, tag)) {
    const bottom = num(txt(e, tag + '_下端深度'));
    if (bottom === null) continue;
    const top = useTop ? (num(txt(e, tag + '_上端深度')) ?? prev) : prev;
    const p = pick(e);
    if (p) out.push({ top, bottom, ...p });
    prev = bottom;
  }
  return out;
}

// 判定表 (コード→記号)。岩級区分は判定表の中の「判定」の下にある
function codeMap(root: Element, prefix: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const c of Array.from(root.getElementsByTagName(prefix + '判定表_コード'))) {
    const p = c.parentElement;
    const sym = p ? txt(p, prefix + '判定表_記号') : '';
    const code = (c.textContent || '').trim();
    if (code && sym && !m.has(code)) m.set(code, sym);
  }
  return m;
}

// 【追加 0.1421】年月日。新しい版は 1 つの要素 (…年月日)、BED0110・BED0210 の一部は年・月・日の 3 つの要素 (…年・…月・…日)
function ymd(el: Element | null, pre: string): string {
  const one = txt(el, pre + '年月日');
  if (one) return one;
  const y = txt(el, pre + '年'), m = txt(el, pre + '月'), d = txt(el, pre + '日');
  return y ? [y, m, d].filter(Boolean).join('-') : '';
}

// ボーリング交換用データ (BED) の XML から柱状図に要る値 (標題・孔口標高・地層・N 値・試料・孔内水位など) を読む
export function readBoring(doc: Document): BoringModel | null {
  const root = doc.documentElement;
  if (!root || root.localName !== 'ボーリング情報') return null;
  const t = kid(root, '標題情報'), core = kid(root, 'コア情報');
  if (!core) return null;
  const base = kid(t, 'ボーリング基本情報'), info = kid(t, '調査基本情報');
  const elev = num(txt(base, '孔口標高'));
  // 【追加 0.695】様式の版 (DTD_version、無ければ DOCTYPE の BEDnnnn.DTD)。BED0400 より前は、総長・地層・貫入量の書き方が違う (0.680 のレビューの旧版 BED 柱状図)
  const sys = (doc.doctype && doc.doctype.systemId) || '';
  const dm = /BED(\d)(\d{3})\.DTD/i.exec(sys);
  const ver = parseFloat(root.getAttribute('DTD_version') || '') || (dm ? Number(dm[1] + dm[2].slice(0, 1)) + Number(dm[2].slice(1)) / 100 : 0);
  const oldBed = ver > 0 && ver < 4;
  const totalLen = txt(base, '総削孔長') || txt(base, '総掘進長');   // 【変更 0.695】旧版は総掘進長
  const head: [string, string][] = [];
  const add = (k: string, v: string) => { if (v) head.push([k, v]); };
  add('調査名', txt(info, '調査名'));
  add('事業・工事名', txt(info, '事業工事名'));
  add('ボーリング名', txt(info, 'ボーリング名'));
  // 【変更 0.3442】標高の基準を添える (要領は T.P. (東京湾平均海面) で書く決まり。R8.2 の第 2 編・付属資料 5)
  add('孔口標高', elev !== null ? elev + ' m (T.P.)' : '');
  add('総削孔長', totalLen ? totalLen + ' m' : '');
  // 【変更 0.1421】旧版の削孔の向きは 掘進角度・掘進方位 (BED0110)・掘進方向 (BED0210・BED0300)。0.1420 までは 角度・方位 (BED0400 から) だけを読み、旧版では出なかった
  const ang = txt(base, '角度') || txt(base, '掘進角度'), dir = txt(base, '方位') || txt(base, '掘進方位') || txt(base, '掘進方向');
  if (ang) add('削孔の向き', '角度 ' + ang + '°' + (dir ? '、方位 ' + dir + '°' : ''));
  const ll = kid(t, '経度緯度情報');
  if (ll) {
    add('経度・緯度', '東経 ' + txt(ll, '経度_度') + '°' + txt(ll, '経度_分') + '′' + txt(ll, '経度_秒') + '″、北緯 ' +
      txt(ll, '緯度_度') + '°' + txt(ll, '緯度_分') + '′' + txt(ll, '緯度_秒') + '″');
  }
  // 【追加 0.3442】測地系 (経度緯度情報の中。R8.2 から 00 日本測地系・01 JGD2000・02 JGD2011・03 JGD2024、それより前の版は 1 = 世界測地系)
  add('測地系', geodeticName(txt(ll, '測地系') || txt(base, '測地系') || txt(t, '測地系')));
  const loc = t ? kids(t, 'ローカル座標').map(c => txt(c, '座標定義') + ' ' + txt(c, '座標')).filter(s => s.trim()) : [];
  add('ローカル座標', loc.join('、'));
  add('調査位置', txt(kid(t, '調査位置'), '調査位置住所'));
  add('発注機関', txt(kid(t, '発注機関'), '発注機関名称'));
  const per = kid(t, '調査期間');
  add('調査期間', per ? [ymd(per, '調査期間_開始'), ymd(per, '調査期間_終了')].filter(Boolean).join(' 〜 ') : '');
  add('調査会社', txt(kid(t, '調査会社'), '調査会社_名称'));

  // 地層 (土質名)。工学的地質区分名現場土質名
  const L = '工学的地質区分名現場土質名';
  const layers: BoringLayer[] = [];
  let prev = 0;
  for (const e of kids(core, L)) {
    const bottom = num(txt(e, L + '_下端深度'));
    if (bottom === null) continue;
    const name = txt(e, L + '_' + L), sym = txt(e, L + '_' + L + '記号');
    layers.push({ top: prev, bottom, text: name, sym, kind: soilKind(name, sym) });
    prev = bottom;
  }
  // 【追加 0.695】旧版 (BED0210) の地層は 土質岩種区分 (_下端深度・_土質岩種区分1・_土質岩種記号1)。0.680 までは読まず、地層の欄が空だった
  // 【追加 0.1421】BED0300 は 岩石土区分 (_下端深度・_岩石土名・_岩石土記号)、BED0110 は 地質区分 (_深度 が下端・_地質名称1。記号は無い)。
  // 0.1420 までは BED0300 も 土質岩種区分 だと思って読み、国土地盤情報の 3.00・1.10 の実物で地層の欄が空だった
  // (OSS boring-data-converter (MIT) の版ごとの要素名の表で気付き、実物で確かめた)
  for (const [O, bt, nm, sy] of [
    ['土質岩種区分', '土質岩種区分_下端深度', '土質岩種区分_土質岩種区分1', '土質岩種区分_土質岩種記号1'],
    ['岩石土区分', '岩石土区分_下端深度', '岩石土区分_岩石土名', '岩石土区分_岩石土記号'],
    ['地質区分', '地質区分_深度', '地質区分_地質名称1', '地質区分_地質記号1']
  ] as const) {
    if (layers.length) break;
    for (const e of kids(core, O)) {
      const bottom = num(txt(e, bt));
      if (bottom === null) continue;
      const name = txt(e, nm), sym = txt(e, sy);
      layers.push({ top: prev, bottom, text: name, sym, kind: soilKind(name, sym) });
      prev = bottom;
    }
  }
  // 【変更 0.1421】BED0110 の色調の名前は 色調_状態
  const colors = bands(core, '色調', e => ({ text: txt(e, '色調_色調名') || txt(e, '色調_状態') }));
  const notes: BoringBand[] = [];
  for (const e of kids(core, '観察記事')) {
    const top = num(txt(e, '観察記事_上端深度')), bottom = num(txt(e, '観察記事_下端深度'));
    const text = txt(e, '観察記事_記事').replace(/[¥\\]n/g, '\n');
    // 【修正 0.8491】深さが柱状図に描ける範囲 (±BORING_DEPTH_M) の外の記事は描かない。0.8481 までは 99999 のような値 (空の代わりの値) で
    //   図の高さが何百万 px に伸び、白い図が長く続いた (総削孔長の確かめは地層・N値だけを見ていた)
    if (top !== null && bottom !== null && text && inDepth(top) && inDepth(bottom)) notes.push({ top, bottom, text });
  }
  // 相対密度・相対稠度は、状態の文字があればそれを、無ければコードを出す (コードの意味の表は要領の別の表。ここでは持たない)
  const dens = bands(core, '相対密度稠度', e => {
    const d = txt(e, '相対密度_状態'), dc = txt(e, '相対密度_コード'), c = txt(e, '相対稠度_状態'), cc = txt(e, '相対稠度_コード');
    const parts: string[] = [];
    if (d) parts.push(d); else if (dc && dc !== '00') parts.push('密度 ' + dc);
    if (c) parts.push(c); else if (cc && cc !== '00') parts.push('稠度 ' + cc);
    return parts.length ? { text: parts.join('\n') } : null;
  });
  const spt: SptRow[] = [];
  for (const e of kids(core, '標準貫入試験')) {
    const depth = num(txt(e, '標準貫入試験_開始深度')), hits = num(txt(e, '標準貫入試験_合計打撃回数')), pen = num(txt(e, '標準貫入試験_合計貫入量'));
    if (depth === null || hits === null) continue;
    // 【変更 0.695】旧版 (BED0400 より前) の合計貫入量は cm。mm に直す (bed0400.dtd の冒頭の記録)。0.680 までは mm として 10 分の 1 に読んでいた
    const p = pen === null ? 300 : oldBed ? pen * 10 : pen;
    // 30 cm 入れたときの打撃回数が N値。50 回に達して 30 cm 入らなかったときは「50/貫入量(cm)」と書く
    const plot = p > 0 && p < 300 ? Math.min(50, hits * 300 / p) : hits;
    // 【修正 0.769】貫入量 (cm) は 1 mm の桁まで書く (25 mm は 2.5)。0.766 までは cm に丸め、25 mm と 30 mm がどちらも 50/3 になった
    // (0.701 のレビューの柱状図貫入量端数)
    const label = p < 300 ? hits + '/' + String(Math.round(p) / 10) : String(hits);
    spt.push({ depth, hits, pen: p, plot, label });
  }
  const samples: BoringSample[] = [];
  // 【変更 0.1421】BED0110 は 採取試料 (_上端深度・_下端深度・_試料番号)
  for (const S of ['試料採取', '採取試料']) {
    if (samples.length) break;
    for (const e of kids(core, S)) {
      const top = num(txt(e, S + '_上端深度')), bottom = num(txt(e, S + '_下端深度'));
      if (top !== null && bottom !== null) samples.push({ top, bottom, no: txt(e, S + '_試料番号') });
    }
  }
  const water: BoringWater[] = [];
  for (const e of kids(core, '孔内水位')) {
    // 【修正 0.8491】範囲の外の水位 (-9999 など) は読めない値とみる。0.8481 までは地表の上にその分の場所を取り、図の頭が何十万 px 空いた
    const d = num(txt(e, '孔内水位_孔内水位'));
    water.push({ date: ymd(e, '孔内水位_測定'), depth: d !== null && inDepth(d) ? d : null, memo: txt(e, '孔内水位_水位種別備考') });
  }
  // 岩盤の欄 (あるものだけ)
  const rock: RockCol[] = [];
  const rec = bands(core, 'コア採取率', e => ({ text: txt(e, 'コア採取率_採取率') }));
  if (rec.length) rock.push({ label: 'コア採取率 (%)', bands: rec, bar: true });
  const rq = bands(core, 'RQD', e => ({ text: txt(e, 'RQD_RQD') }));
  if (rq.length) rock.push({ label: 'RQD (%)', bands: rq, bar: true });
  // 【変更 0.1421】BED0210 の名前 (風化区分・割れ目区分) と、BED0210 にある 変質区分・コア形状区分 も読む。0.1420 までは BED0400 からの名前だけで、旧版の欄が出なかった
  for (const [names, label] of [[['岩級区分'], '岩級'], [['硬軟区分'], '硬軟'], [['風化の程度区分', '風化区分'], '風化'], [['割れ目の状態区分', '割れ目区分'], '割れ目'],
    [['熱水変質の程度区分', '変質区分'], '変質'], [['ボーリングコアの形状区分', 'コア形状区分'], 'コア形状']] as [string[], string][]) {
    const tag = names.length < 2 || kids(core, names[0]).length ? names[0] : names[1];
    const map = codeMap(core, tag);
    const bs = bands(core, tag, e => { const c = txt(e, tag + '_' + tag); return c ? { text: map.get(c) || c } : null; });
    if (bs.length) rock.push({ label, bands: bs });
  }
  const crushMap = codeMap(core, '破砕度');
  const crush: { top: number; bottom: number; text: string }[] = [];
  for (const e of kids(core, '破砕度')) {
    const top = num(txt(e, '破砕度_上端深度')), bottom = num(txt(e, '破砕度_下端深度')), c = txt(e, '破砕度_破砕度');
    if (top !== null && bottom !== null && c && inDepth(top) && inDepth(bottom)) crush.push({ top, bottom, text: crushMap.get(c) || c });
  }
  if (crush.length) rock.push({ label: '破砕度', bands: crush });
  const last = Math.max(0, ...layers.map(l => l.bottom), ...spt.map(s => s.depth + 0.45));
  const total = Math.max(num(totalLen) ?? 0, last);
  if (!layers.length && !spt.length && !rock.length) return null;
  // 【追加 0.695】削孔角度 (鉛直下方 0°・水平 90°・鉛直上方 180°) から、孔に沿った深度の鉛直の成分を出す。標高の欄はこれで計算する。
  // 0.680 までは角度にかかわらず孔口標高から深度をそのまま引き、水平の孔でも深さ 10 m で 10 m 低いと出していた (0.680 のレビューの柱状図の標高)
  const angN = num(ang);
  const cosA = angN !== null && angN >= 0 && angN <= 180 ? Math.cos(angN * Math.PI / 180) : 1;
  return { head, total, elev, layers, colors, notes, dens, spt, samples, water, rock, cosA };
}

// ---- 描画 ----------------------------------------------------------------------------------
const PPM_MIN = 4, PPM_MAX = 240, PPM_DEF = 24;
const FONT = 12, LH = 15;
const PAT: Record<string, string> = { fill: '#d9c7a3', org: '#8a6d4b', gravel: '#e6d487', sand: '#f1e3a9', silt: '#cfd8b8', clay: '#aabfcf', rock: '#bdbdbd', other: '#e3e3e3' };

function el(name: string, attrs: Record<string, string | number> = {}, text?: string) {
  const e = document.createElementNS(NS, name);
  for (const k of Object.keys(attrs)) e.setAttribute(k, String(attrs[k]));
  if (text !== undefined) e.textContent = text;
  return e;
}
// 全角を 2、半角を 1 と数えて、幅 (半角の数) で折り返す
function wrap(s: string, cols: number): string[] {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    let cur = '', w = 0;
    for (const ch of Array.from(para)) {
      const cw = /[\u0000-ÿ｡-ﾟ]/.test(ch) ? 1 : 2;
      if (w + cw > cols) { out.push(cur); cur = ''; w = 0; }
      cur += ch; w += cw;
    }
    out.push(cur);
  }
  return out;
}

// 土質の模様 (礫・砂・粘土などの塗り) の SVG の pattern を作る
function defs(): SVGElement {
  const d = el('defs');
  const mk = (id: string, fill: string, body: (p: SVGElement) => void, size = 10) => {
    const p = el('pattern', { id: 'bd-' + id, width: size, height: size, patternUnits: 'userSpaceOnUse' });
    p.appendChild(el('rect', { width: size, height: size, fill }));
    body(p);
    d.appendChild(p);
  };
  // 模様の中の小さな点
  const dot = (x: number, y: number, r = 0.9) => el('circle', { cx: x, cy: y, r, fill: '#555' });
  mk('sand', PAT.sand, p => { p.append(dot(2, 3), dot(7, 2), dot(5, 7), dot(9, 8)); });
  mk('gravel', PAT.gravel, p => { p.append(el('circle', { cx: 4, cy: 4, r: 2.6, fill: 'none', stroke: '#555', 'stroke-width': 0.8 }), dot(9, 9, 1)); });
  mk('silt', PAT.silt, p => { p.append(el('path', { d: 'M0 3H10M0 8H10', stroke: '#667', 'stroke-width': 0.7 }), dot(5, 5.5, 0.7)); });
  mk('clay', PAT.clay, p => { p.append(el('path', { d: 'M0 2.5H10M0 5H10M0 7.5H10', stroke: '#456', 'stroke-width': 0.7 })); });
  mk('org', PAT.org, p => { p.append(el('path', { d: 'M0 10L10 0', stroke: '#2e2418', 'stroke-width': 0.9 })); });
  mk('fill', PAT.fill, p => { p.append(el('path', { d: 'M0 0L10 10M10 0L0 10', stroke: '#7a6845', 'stroke-width': 0.6 })); });
  mk('rock', PAT.rock, p => { p.append(el('path', { d: 'M0 10L5 0L10 10', fill: 'none', stroke: '#555', 'stroke-width': 0.7 })); });
  mk('other', PAT.other, () => {});
  return d;
}

// 柱状図を SVG で描く (標高・深度・地層・土質名・色調・相対密度・N 値・観察記事・試料の列)。ppm は 1 m あたりの px
export function buildSvg(m: BoringModel, ppm: number): SVGSVGElement {
  const cols: { key: string; label: string; w: number }[] = [
    { key: 'elev', label: '標高 (m)', w: 56 }, { key: 'depth', label: '深度 (m)', w: 52 }, { key: 'sym', label: '地層', w: 64 },
    { key: 'name', label: '土質名', w: 150 }, { key: 'color', label: '色調', w: 64 }, { key: 'dens', label: '相対密度・稠度', w: 96 },
    { key: 'spt', label: 'N値 (標準貫入試験)', w: 190 }, { key: 'note', label: '観察記事', w: 250 }, { key: 'samp', label: '試料', w: 56 }
  ];
  for (const r of m.rock) cols.push({ key: 'rock:' + r.label, label: r.label, w: r.bar ? 80 : 46 });
  const x0: Record<string, number> = {};
  let x = 0;
  for (const c of cols) { x0[c.key] = x; x += c.w; }
  // 【変更 0.695】地表より高い孔内水位 (負の値) があれば、地表の上にその分の場所を取る (0.680 のレビューの孔内水位)。
  // 観察記事が下へずれて図の外に出るなら、その分だけ図を伸ばす (0.653 のレビューの X19)
  const above = Math.max(0, ...m.water.map(w => (w.depth !== null && w.depth < 0 ? -w.depth : 0)));
  const W = x, HEAD = 36, TOP = HEAD + (above > 0 ? above * ppm + 16 : 0);
  let notesEnd = 0;
  {
    let fl = 0;
    const cols0 = Math.floor((250 - 8) / 6.5);
    for (const n of m.notes) { const y1 = Math.max(TOP + n.top * ppm, fl); fl = y1 + wrap(n.text, cols0).length * LH + 2; }
    notesEnd = fl;
  }
  const H = Math.max(TOP + m.total * ppm + 8, notesEnd + 8);
  const cosA = m.cosA ?? 1;
  const yd = (d: number) => TOP + d * ppm;
  const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, xmlns: NS, role: 'img', 'aria-label': 'ボーリング柱状図', 'font-size': FONT, 'font-family': 'sans-serif' }) as SVGSVGElement;
  svg.appendChild(defs());
  const cw = (k: string) => cols.find(c => c.key === k)!.w;
  const line = (xa: number, ya: number, xb: number, yb: number, stroke = '#999', sw = 0.6) => svg.appendChild(el('line', { x1: xa, y1: ya, x2: xb, y2: yb, stroke, 'stroke-width': sw }));
  const text = (s: string, xx: number, yy: number, o: Record<string, string | number> = {}) => svg.appendChild(el('text', { x: xx, y: yy, fill: '#222', ...o }, s));

  // 見出しと縦の罫線
  svg.appendChild(el('rect', { x: 0, y: 0, width: W, height: HEAD, fill: '#eef1f5' }));
  for (const c of cols) {
    const lines = wrap(c.label, Math.max(4, Math.floor(c.w / 6.5)));
    lines.slice(0, 2).forEach((s, i) => text(s, x0[c.key] + c.w / 2, 14 + i * 13, { 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 'bold' }));
    line(x0[c.key], 0, x0[c.key], H, '#888', 0.8);
  }
  line(W, 0, W, H, '#888', 0.8);
  if (above > 0) line(0, HEAD, W, HEAD, '#555', 1);   // 【追加 0.695】見出しの下 (地表の上の場所との境)
  line(0, TOP, W, TOP, '#555', 1);
  line(0, H - 8, W, H - 8, '#555', 1);

  // 深度の目盛り (1 m ごと。細かく拡大したら 0.5 m・0.1 m)
  const step = ppm >= 120 ? 0.1 : ppm >= 60 ? 0.5 : ppm >= 12 ? 1 : 5;
  const dec = step < 1 ? 1 : 0;
  for (let d = 0, i = 0; d <= m.total + 1e-9; i++, d = Math.round(i * step * 10) / 10) {
    const y = yd(d);
    line(x0.depth + cw('depth') - 6, y, x0.depth + cw('depth'), y, '#555', 0.8);
    text(d.toFixed(dec), x0.depth + cw('depth') - 8, y + 4, { 'text-anchor': 'end', 'font-size': 11 });
    if (m.elev !== null) text((m.elev - d * cosA).toFixed(2), x0.elev + cw('elev') - 4, y + 4, { 'text-anchor': 'end', 'font-size': 11 });   // 【変更 0.695】角度の鉛直の成分
    if (d > 0) line(x0.sym, y, W, y, '#ddd', 0.4);
  }

  // 地層 (模様と記号) と土質名
  for (const l of m.layers) {
    const y1 = yd(l.top), y2 = yd(l.bottom);
    svg.appendChild(el('rect', { x: x0.sym, y: y1, width: cw('sym'), height: Math.max(0.5, y2 - y1), fill: `url(#bd-${l.kind})`, stroke: '#333', 'stroke-width': 0.8 }));
    if (y2 - y1 >= 13 && l.sym) {
      const w = l.sym.length * 7 + 6, cx = x0.sym + cw('sym') / 2, cy = (y1 + y2) / 2;
      svg.appendChild(el('rect', { x: cx - w / 2, y: cy - 8, width: w, height: 15, fill: '#fff', opacity: 0.85, rx: 2 }));
      text(l.sym, cx, cy + 4, { 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 'bold' });
    }
    line(x0.name, y2, x0.name + cw('name'), y2, '#555', 0.8);
    const ls = wrap(l.text, Math.floor((cw('name') - 8) / 6.5));
    const room = Math.max(1, Math.floor((y2 - y1 - 4) / LH));
    ls.slice(0, room).forEach((s, i) => text(s, x0.name + 4, y1 + 13 + i * LH));
    if (ls.length > room) text('…', x0.name + cw('name') - 12, y1 + 13 + (room - 1) * LH);
    // 下端深度の値 (深度の欄の外側ではなく、地層の境で読めるように地層の欄の右端に小さく)
    text(l.bottom.toFixed(2), x0.name - 3, y2 - 2, { 'text-anchor': 'end', 'font-size': 9, fill: '#555' });
  }

  // 帯の欄 (色調・相対密度稠度・岩盤の区分)
  const bandCol = (key: string, bs: BoringBand[], o: { bar?: boolean } = {}) => {
    const wd = cw(key), xx = x0[key];
    for (const b of bs) {
      const y1 = yd(b.top), y2 = yd(b.bottom), h = y2 - y1;
      if (o.bar) {
        const v = Math.max(0, Math.min(100, parseFloat(b.text) || 0));
        svg.appendChild(el('rect', { x: xx + 2, y: y1 + 1, width: Math.max(0, (wd - 4) * v / 100), height: Math.max(0.5, h - 2), fill: '#9bb8d8', stroke: '#456', 'stroke-width': 0.5 }));
        if (h >= 12) text(b.text, xx + wd / 2, (y1 + y2) / 2 + 4, { 'text-anchor': 'middle', 'font-size': 10 });
      } else {
        line(xx, y2, xx + wd, y2, '#999', 0.6);
        const ls = wrap(b.text, Math.max(2, Math.floor((wd - 6) / 6.5)));
        const room = Math.max(1, Math.floor((h - 2) / LH));
        ls.slice(0, room).forEach((s, i) => text(s, xx + 3, y1 + 12 + i * LH, { 'font-size': 11 }));
      }
    }
  };
  bandCol('color', m.colors);
  bandCol('dens', m.dens);
  for (const r of m.rock) bandCol('rock:' + r.label, r.bands, { bar: r.bar });

  // N値: 0〜50 の目盛り。棒の先に値を書く
  const nx = (v: number) => x0.spt + 14 + Math.min(50, v) / 50 * (cw('spt') - 54);
  for (const v of [0, 10, 20, 30, 40, 50]) {
    line(nx(v), TOP, nx(v), H - 8, '#e4e4e4', 0.5);
    text(String(v), nx(v), TOP - 2, { 'text-anchor': 'middle', 'font-size': 9, fill: '#555' });
  }
  const pts: string[] = [];
  for (const s of m.spt) {
    const y = yd(s.depth + 0.15), x = nx(s.plot);
    svg.appendChild(el('circle', { cx: x, cy: y, r: 3, fill: '#1f5fa8' }));
    text(s.label, x + 6, y + 4, { 'font-size': 10 });
    pts.push(`${x},${y}`);
  }
  if (pts.length > 1) svg.appendChild(el('polyline', { points: pts.join(' '), fill: 'none', stroke: '#1f5fa8', 'stroke-width': 1 }));

  // 観察記事: 前の記事の下端より上にならないよう、重なるときは下へずらす
  let floor = 0;
  for (const n of m.notes) {
    const y1 = Math.max(yd(n.top), floor), ls = wrap(n.text, Math.floor((cw('note') - 8) / 6.5));
    ls.forEach((s, i) => text(s, x0.note + 4, y1 + 12 + i * LH, { 'font-size': 11 }));
    floor = y1 + ls.length * LH + 2;
    line(x0.note, yd(n.bottom), x0.note + cw('note'), yd(n.bottom), '#bbb', 0.5);
  }

  // 試料採取
  for (const s of m.samples) {
    const y1 = yd(s.top), y2 = yd(s.bottom);
    svg.appendChild(el('rect', { x: x0.samp + 6, y: y1, width: 12, height: Math.max(2, y2 - y1), fill: '#e8a54b', stroke: '#8a5a12', 'stroke-width': 0.6 }));
    text(s.no, x0.samp + 22, (y1 + y2) / 2 + 4, { 'font-size': 10 });
  }

  // 孔内水位: 横線と三角の印 (水位があるものだけ。日付ごとに最後のものを実線にする)
  // 【変更 0.695】同じ水位を別の日に測ったものは 1 本の線にし、測定日を並べる (0.680 のレビューの水位のラベルの重なり)
  const ws0 = m.water.filter(w => w.depth !== null);
  const ws: BoringWater[] = [];
  for (const w of ws0) {
    const same = ws.find(x => x.depth === w.depth);
    if (same) { if (w.date) same.date = same.date ? same.date + '、' + w.date : w.date; }
    else ws.push({ ...w });
  }
  ws.forEach((w, i) => {
    const y = yd(w.depth as number), last = i === ws.length - 1;
    line(x0.sym, y, x0.spt, y, '#1c7ed6', last ? 1.4 : 0.8);
    svg.appendChild(el('path', { d: `M${x0.sym + 3} ${y - 9}l8 0l-4 8z`, fill: '#1c7ed6' }));
    const gl = (w.depth as number) < 0 ? 'GL+' + (-(w.depth as number)).toFixed(2) + ' m' : (w.depth as number).toFixed(2) + ' m';   // 【追加 0.695】地表より高い水位
    const label = gl + (w.date ? ' (' + w.date + ')' : '');
    svg.appendChild(el('rect', { x: x0.dens + 1, y: y - 14, width: label.length * 5.6 + 4, height: 12, fill: '#fff', opacity: 0.85 }));
    text(label, x0.dens + 3, y - 4, { 'font-size': 10, fill: '#1c7ed6' });
  });
  return svg;
}

export const BoringDraw = {
  host: null as HTMLElement | null,
  scroll: null as HTMLElement | null,
  model: null as BoringModel | null,
  ppm: PPM_DEF,
  // BED かの判定 (先頭の一部を見る。DOCTYPE の BEDnnnn.DTD か、ボーリング情報の根)
  isBed(head: string) { return /SYSTEM\s+"BED\d+\.DTD"/i.test(head) || /<ボーリング情報[\s>][^]*<標題情報/.test(head); },
  read(doc: Document) { return readBoring(doc); },
  // BED の XML を読んで柱状図を出す。読めない所の知らせを返す
  show(host: HTMLElement, text: string): string[] {
    BoringDraw.dispose();
    host.textContent = '';
    host.classList.add('md-map');
    BoringDraw.host = host;
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const msg = (title: string, body: string) => { noticeBox(host, title, body); };   // 【変更 0.1635】中身は base/prelude の noticeBox
    if (xmlParserError(doc)) { msg('柱状図にできません', 'XML として読み取れませんでした。「文字」で中身を確かめてください。'); return []; }
    let m: BoringModel | null = null;
    try { m = readBoring(doc); } catch (e: any) { msg('柱状図にできません', '読み取りに失敗しました。' + (e && e.message ? ' (' + e.message + ')' : '')); return []; }
    if (!m) { msg('柱状図にできません', 'ボーリング交換用データ (BED) の形ではありませんでした。「整形」で木の形に戻して確かめてください。'); return []; }
    // 【追加 0.769】深さが有限で、上限 (BORING_DEPTH_M) までのときだけ描く。0.766 までは確かめず、とても大きな深さで目盛りを作り続けて
    // 長く固まった (0.701 のレビューの柱状図深度上限)
    if (!Number.isFinite(m.total) || m.total > BORING_DEPTH_M) {
      msg('柱状図にできません', '深さ ' + (Number.isFinite(m.total) ? m.total.toLocaleString('ja-JP') + ' m' : '(数でない値)') + ' は柱状図に描ける深さ (' + BORING_DEPTH_M.toLocaleString('ja-JP') + ' m まで) を超えています。「整形」で値を確かめてください。');
      return [];
    }
    BoringDraw.model = m;
    const wrapEl = document.createElement('div');
    wrapEl.className = 'bd-wrap';
    const head = document.createElement('div');
    head.className = 'bd-head';
    for (const [k, v] of m.head) {
      const row = document.createElement('div');
      const kk = document.createElement('b');
      kk.textContent = k;
      row.append(kk, document.createTextNode(' ' + v));
      head.appendChild(row);
    }
    const bar = document.createElement('div');
    bar.className = 'bd-bar';
    for (const [label, f] of [['縦を縮める', 1 / 1.25], ['縦を伸ばす', 1.25]] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', () => BoringDraw.zoomBy(f));
      bar.appendChild(b);
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = '標準に戻す';
    reset.addEventListener('click', () => BoringDraw.fit());
    bar.appendChild(reset);
    const sheet = document.createElement('div');
    sheet.className = 'bd-sheet';
    BoringDraw.scroll = sheet;
    wrapEl.append(head, bar, sheet);
    host.appendChild(wrapEl);
    BoringDraw.ppm = PPM_DEF;
    BoringDraw.redraw();
    const notes: string[] = [];
    if (!m.layers.length) notes.push('地層 (工学的地質区分名現場土質名) が入っていません');
    return notes;
  },
  redraw() {
    const m = BoringDraw.model, s = BoringDraw.scroll;
    if (!m || !s) return;
    s.textContent = '';
    s.appendChild(buildSvg(m, BoringDraw.ppm));
  },
  zoomBy(f: number) {
    BoringDraw.ppm = Math.max(PPM_MIN, Math.min(PPM_MAX, BoringDraw.ppm * f));
    BoringDraw.redraw();
  },
  fit() {
    BoringDraw.ppm = PPM_DEF;
    BoringDraw.redraw();
  },
  dispose() {
    if (BoringDraw.host) BoringDraw.host.classList.remove('md-map');
    BoringDraw.host = null;
    BoringDraw.scroll = null;
    BoringDraw.model = null;
  }
};
