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
import { BORING_DEPTH_M } from '../../../common/limits';   // 【追加 0.769】
import { noticeBox } from '../../base/prelude';   // 【追加 0.1635】
import { takeResult, withKernels } from '../../../common/wasm/kernels';   // 【追加 0.10946】
// 【変更 0.10946】XML の読み (DOMParser の代わり)・様式の版・標題・地層 (版ごとの要素名)・模様の種類 (soilKind)・帯・判定表・N 値・試料・
//   孔内水位・岩盤の欄・削孔角度は rust/kernels の boring.rs (0.10945 までの TypeScript は tests/unit/ref/boring-draw-ts.ts)。ここは返った形で SVG を描くだけ
interface BoringBand { top: number; bottom: number; text: string; extra?: string }
interface BoringLayer extends BoringBand { sym: string; kind: string }   // 地層 1 つ (柱状図の記号と土の種類つき)
interface SptRow { depth: number; hits: number; pen: number; plot: number; label: string }   // 標準貫入試験 1 回
interface BoringSample { top: number; bottom: number; no: string }   // 試料 1 つ
interface BoringWater { date: string; depth: number | null; memo: string }   // 孔内水位 1 つ
interface RockCol { label: string; bands: BoringBand[]; bar?: boolean }   // 岩の区分の列 1 つ
export interface BoringModel {   // 柱状図を描く材料
  head: [string, string][];
  total: number; elev: number | null;
  layers: BoringLayer[]; colors: BoringBand[]; notes: BoringBand[]; dens: BoringBand[];
  spt: SptRow[]; samples: BoringSample[]; water: BoringWater[]; rock: RockCol[];
  cosA?: number;   // 【追加 0.695】孔に沿った深度 1 m あたりの鉛直の深さ (削孔角度の cos。鉛直下方が 0°)
}

/*
 * 【変更 0.10946】ボーリング交換用データ (BED) の XML の文字から柱状図に要る値を読む (rust/kernels の boring_read)。
 * BED の形でなければ null、XML として読めないときは undefined
 */
export function readBoring(text: string): BoringModel | null | undefined {
  return withKernels((k, put) => {
    const u16 = new Uint16Array(text.length);
    for (let i = 0; i < text.length; i++) u16[i] = text.charCodeAt(i);
    const w = put(new Uint8Array(u16.buffer));
    if (k.boring_read(w.ptr, text.length, BORING_DEPTH_M) !== 0) return undefined;
    return JSON.parse(new TextDecoder().decode(takeResult(k))) as BoringModel | null;
  });
}

// ---- 描画 ----------------------------------------------------------------------------------
const PPM_MIN = 4, PPM_MAX = 240, PPM_DEF = 24;
// 【変更 0.11259】柱状図の SVG の組み立て (欄の幅・折り返し・地層の模様・目盛り・N 値・観察記事・試料・孔内水位) は rust/kernels の boring_svg.rs。
//   ここは BoringModel を数の並びと文字の並びに写して、返った SVG の文字列を DOM にするだけ (0.11258 までの TypeScript は tests/unit/ref/boring-svg-11259-ts.ts)
export function packBoring(m: BoringModel, ppm: number): { nums: number[]; strs: string } {
  const g: number[] = [ppm, m.total, m.elev === null ? 0 : 1, m.elev ?? 0, m.cosA ?? 1], s: string[] = [];
  g.push(m.layers.length);
  for (const l of m.layers) { g.push(l.top, l.bottom); s.push(l.sym, l.kind, l.text); }
  const bands = (bs: BoringBand[]) => { g.push(bs.length); for (const b of bs) { g.push(b.top, b.bottom); s.push(b.text); } };   // 深さの帯の並びを、数と文字に分けて積む
  bands(m.colors); bands(m.notes); bands(m.dens);
  g.push(m.spt.length);
  for (const p of m.spt) { g.push(p.depth, p.plot); s.push(p.label); }
  g.push(m.samples.length);
  for (const p of m.samples) { g.push(p.top, p.bottom); s.push(p.no); }
  g.push(m.water.length);
  for (const w of m.water) { g.push(w.depth === null ? 0 : 1, w.depth ?? 0); s.push(w.date); }
  g.push(m.rock.length);
  for (const r of m.rock) { g.push(r.bar ? 1 : 0); s.push(r.label); bands(r.bands); }
  return { nums: g, strs: s.join('\0') };
}

// 柱状図を SVG で描く (標高・深度・地層・土質名・色調・相対密度・N 値・観察記事・試料の列)。ppm は 1 m あたりの px
export function buildSvg(m: BoringModel, ppm: number): SVGSVGElement {
  const { nums, strs } = packBoring(m, ppm);
  const xml = new TextDecoder().decode(withKernels((k, put) => {
    const a = put(new Uint8Array(Float64Array.from(nums).buffer)), b = put(new TextEncoder().encode(strs));
    k.boring_svg(a.ptr, nums.length, b.ptr, b.len);
    return takeResult(k);
  }));
  return document.importNode(new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement, true) as unknown as SVGSVGElement;
}

export const BoringDraw = {
  host: null as HTMLElement | null,
  scroll: null as HTMLElement | null,
  model: null as BoringModel | null,
  ppm: PPM_DEF,
  // BED かの判定 (先頭の一部を見る。DOCTYPE の BEDnnnn.DTD か、ボーリング情報の根)
  isBed(head: string) { return /SYSTEM\s+"BED\d+\.DTD"/i.test(head) || /<ボーリング情報[\s>][^]*<標題情報/.test(head); },
  // BED の XML を読んで柱状図を出す。読めない所の知らせを返す
  show(host: HTMLElement, text: string): string[] {
    BoringDraw.dispose();
    host.textContent = '';
    host.classList.add('md-map');
    BoringDraw.host = host;
    const msg = (title: string, body: string) => { noticeBox(host, title, body); };   // 【変更 0.1635】中身は base/prelude の noticeBox
    let m: BoringModel | null | undefined = null;
    try { m = readBoring(text); } catch (e: any) { msg('柱状図にできません', '読み取りに失敗しました。' + (e && e.message ? ' (' + e.message + ')' : '')); return []; }
    if (m === undefined) { msg('柱状図にできません', 'XML として読み取れませんでした。「文字」で中身を確かめてください。'); return []; }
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
  redraw() {   // 柱状図を描き直す
    const m = BoringDraw.model, s = BoringDraw.scroll;
    if (!m || !s) return;
    s.textContent = '';
    s.appendChild(buildSvg(m, BoringDraw.ppm));
  },
  zoomBy(f: number) {   // 1 m あたりの高さを f 倍にする
    BoringDraw.ppm = Math.max(PPM_MIN, Math.min(PPM_MAX, BoringDraw.ppm * f));
    BoringDraw.redraw();
  },
  fit() {   // 1 m あたりの高さを元に戻す
    BoringDraw.ppm = PPM_DEF;
    BoringDraw.redraw();
  },
  dispose() {   // 柱状図を片付ける
    if (BoringDraw.host) BoringDraw.host.classList.remove('md-map');
    BoringDraw.host = null;
    BoringDraw.scroll = null;
    BoringDraw.model = null;
  }
};
