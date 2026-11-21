// =================================================================================================
// 【追加 0.926】内容に重ねる部品 (操作盤・属性・レイヤ・3D 点群の操作) を、利用者がドラッグで動かせるようにする (作者の依頼)。
//   操作盤は 0.927 から。ページ送り・文字の帯・参考図のボタン・3D の情報は、つまみを持たず、操作盤などに付いて動く (followers)。
//
// ● 置き方: ドラッグ中は指・マウスについて動き、放すと内容の 6 か所 (左上・上の中央・右上・左下・下の中央・右下) のうち近い所に
//   吸い付く。置き場は「右下」のような名前で覚えるので、窓の大きさを変えても同じ隅に残り、画面の外へ出て戻せなくなることがない。
// ● つかむ所: 部品ごとに付けた「つまみ」(6 つの点のボタン) だけ。写真・図面をドラッグして動かす操作とは、つかむ所で分かれる。
//   つまみに Tab で止まり、矢印キーで隣の置き場へ移せる (キーボード・読み上げソフト向け)。
// ● 覚え方: 置き場を localStorage の edeliv-place-<部品の名前> に保存する。⚙ の「すべて初期値に戻す」は edeliv- の
//   キーを全部消すので、何も足さずに元の位置へ戻る。
// ● 同じ置き場に部品が重なるときは、優先の順 (prio の小さい順) に、置き場の端から内側へ積む (--pp-off に端からの距離を入れる)。
//   上の置き場は関連の帯の高さ (--strip-off) の分も下げる (CSS)。
// ● ⚙ の「属性を右側に固定」「操作盤を内容の外の下端に置く」で内容の外へ出しているあいだは、その部品は動かさない (つまみも隠す。CSS)。
// =================================================================================================
import { ignored } from '../common/ignore';

export type Place = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';
export const PLACES: Place[] = ['tl', 'tc', 'tr', 'bl', 'bc', 'br'];
export const PLACE_LABEL: Record<Place, string> = { tl: '左上', tc: '上の中央', tr: '右上', bl: '左下', bc: '下の中央', br: '右下' };
export const isPlace = (v: unknown): v is Place => typeof v === 'string' && (PLACES as string[]).includes(v);

// 指・マウスの位置 (x, y。入れ物の左上から) と入れ物の大きさから、吸い付く置き場を決める。
// 横は 3 等分 (左・中央・右)、縦は 2 等分 (上・下)。【変更 0.927】部品の真ん中ではなく、放した所で決める
// (操作盤のように横に長い部品は、つまみを動かした先と真ん中が大きくずれるため)
export function nearestPlace(x: number, y: number, w: number, h: number): Place {
  const col = x < w / 3 ? 'l' : x > (w * 2) / 3 ? 'r' : 'c';
  const row = y < h / 2 ? 't' : 'b';
  return (row + col) as Place;
}

// 矢印キーで隣の置き場へ。端では止まる (回り込まない)
export function stepPlace(p: Place, key: string): Place {
  const cols = ['l', 'c', 'r'];
  let row = p[0], ci = cols.indexOf(p[1]);
  if (key === 'ArrowLeft') ci = Math.max(0, ci - 1);
  else if (key === 'ArrowRight') ci = Math.min(2, ci + 1);
  else if (key === 'ArrowUp') row = 't';
  else if (key === 'ArrowDown') row = 'b';
  return (row + cols[ci]) as Place;
}

// 上 (または下) の段の部品を積んだときの、それぞれの端からの距離 (px)。items は優先の順。
// 【変更 0.927】置き場の名前ではなく横の範囲 (x0〜x1) が重なる相手の内側に積む (横に長い操作盤は、隣の置き場にもかかるため)。
// 見えていない部品は場所を取らない
export function stackOffsets(items: { edge: number; h: number; shown: boolean; x0?: number; x1?: number }[], gap = 8): number[] {
  const out: number[] = [];
  items.forEach((it, i) => {
    let off = it.edge;
    for (let j = 0; j < i; j++) {
      const o = items[j];
      if (!o.shown || !(o.h > 0)) continue;
      const overlap = it.x0 === undefined || o.x0 === undefined || (it.x0 < (o.x1 as number) && o.x0 < (it.x1 as number));
      if (overlap) off = Math.max(off, out[j] + o.h + gap);
    }
    out.push(off);
  });
  return out;
}

export type PanelDef = {
  name: string;              // 保存のキーに使う (英字)
  label: string;             // 画面の名前 (「属性」など)
  def: Place;                // 初期値
  prio: number;              // 同じ置き場に積むときの順 (小さいほど端に近い)
  edge: number;              // 置き場の端からの距離 (px)
  el: () => HTMLElement | null;
  head: (el: HTMLElement) => HTMLElement | null;   // つまみを入れる所 (先頭に入れる)。中身を描き直す部品は、毎回探す
};

const GRIP_SVG = '<svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true" focusable="false">' +
  [3, 7].map(x => [3, 8, 13].map(y => '<circle cx="' + x + '" cy="' + y + '" r="1.4" fill="currentColor"/>').join('')).join('') + '</svg>';

export const PanelPlace = {
  KEY: 'edeliv-place-',
  defs: new Map<string, PanelDef>(),
  places: new Map<string, Place>(),
  dragging: null as null | { name: string },
  _frame: 0,
  _ro: null as ResizeObserver | null,
  // 【変更 0.927】つまみを持たず、ほかの部品に付いて動く部品 (置き場はここで決めて data-place に付ける)。
  //   ページ送り・文字の帯: 操作盤と同じ置き場の、操作盤の内側の隣 (操作盤が無ければ、ページ送りは下の中央、文字の帯は右下)
  //   参考図のボタン: 操作盤が下にあれば同じ置き場、上にあれば右下
  //   3D 点群の情報 (左下)・操作の説明 (右下): 動かさない。操作盤などと同じ置き場なら、その内側に積む
  followers(): { el: HTMLElement; place: Place; edge: number; prio: number }[] {
    const pane = document.getElementById('content-pane');
    if (!pane) return [];
    const out: { el: HTMLElement; place: Place; edge: number; prio: number }[] = [];
    const dock = document.getElementById('view-dock');
    const dockIn = !!dock && dock.parentElement === pane && !dock.hidden;
    const D = PanelPlace.get('dock');
    const put = (el: HTMLElement | null, place: Place, edge: number, prio: number, name: string) => {
      if (!el || el.parentElement !== pane && !(name.startsWith('pv') && pane.contains(el))) return;
      el.dataset.pp = name;
      if (el.dataset.place !== place) el.dataset.place = place;
      out.push({ el, place, edge, prio });
    };
    if (dockIn) out.push({ el: dock as HTMLElement, place: D, edge: 12, prio: 0 });
    put(document.getElementById('page-bar'), dockIn ? D : 'bc', dockIn ? 12 : 14, 10, 'page-bar');
    put(document.getElementById('text-tools'), dockIn ? D : 'br', 12, 10, 'text-tools');
    put(document.getElementById('floating-ref-container'), dockIn && D[0] === 'b' ? D : 'br', 18, 20, 'ref');
    pane.querySelectorAll<HTMLElement>('.pv-info').forEach(el => put(el, 'bl', 8, 25, 'pv-info'));
    pane.querySelectorAll<HTMLElement>('.pv-hint').forEach(el => put(el, 'br', 8, 25, 'pv-hint'));
    pane.classList.toggle('pp-dock-top', dockIn && D[0] === 't');
    return out;
  },
  afterLayout: [] as (() => void)[],

  get(name: string): Place {
    const p = PanelPlace.places.get(name);
    if (p) return p;
    const d = PanelPlace.defs.get(name);
    let v: string | null = null;
    try { v = localStorage.getItem(PanelPlace.KEY + name); } catch (e) { ignored('保存した位置を読めなければ初期値', e); }
    const place = isPlace(v) ? v : d ? d.def : 'tl';
    PanelPlace.places.set(name, place);
    return place;
  },
  set(name: string, place: Place, save = true) {
    PanelPlace.places.set(name, place);
    if (save) {
      try {
        const d = PanelPlace.defs.get(name);
        if (d && place === d.def) localStorage.removeItem(PanelPlace.KEY + name);
        else localStorage.setItem(PanelPlace.KEY + name, place);
      } catch (e) { ignored('保存できない環境でも今の閲覧では効く', e); }
    }
    PanelPlace.apply(name);
    PanelPlace.layout();
    for (const fn of PanelPlace.onChange) fn(name, place);
  },
  onChange: [] as ((name: string, place: Place) => void)[],
  // 位置をすべて初期値に戻す (保存も消す)
  resetAll() {
    for (const [name, d] of PanelPlace.defs) PanelPlace.set(name, d.def);
  },

  // 部品を登録する。要素がまだ無い部品 (3D 点群の操作は開くたびに作る) は、作ったときに attach を呼ぶ
  register(d: PanelDef) {
    PanelPlace.defs.set(d.name, d);
    const el = d.el();
    if (el) PanelPlace.attach(d.name, el);
  },
  attach(name: string, el: HTMLElement) {
    const d = PanelPlace.defs.get(name);
    if (!d) return;
    el.dataset.pp = name;
    PanelPlace.apply(name, el);
    PanelPlace.ensureGrip(name, el);
    // 中身を描き直す部品 (レイヤ) は、つまみが消えたら入れ直す
    if (!(el as any)._ppObs && window.MutationObserver) {
      const mo = new MutationObserver(() => PanelPlace.ensureGrip(name, el));
      mo.observe(el, { childList: true, subtree: true });
      (el as any)._ppObs = mo;
    }
    if (window.ResizeObserver) {
      if (!PanelPlace._ro) PanelPlace._ro = new ResizeObserver(() => PanelPlace.layout());
      PanelPlace._ro.observe(el);
    }
    PanelPlace.layout();
  },
  apply(name: string, el?: HTMLElement | null) {
    const d = PanelPlace.defs.get(name);
    const target = el || (d ? d.el() : null);
    if (!target) return;
    const p = PanelPlace.get(name);
    target.dataset.place = p;
    const g = target.querySelector<HTMLElement>('.pp-grip');
    if (g) PanelPlace.labelGrip(g, name);
  },
  labelGrip(g: HTMLElement, name: string) {
    const d = PanelPlace.defs.get(name);
    if (!d) return;
    const p = PanelPlace.get(name);
    const t = d.label + 'の位置: ' + PLACE_LABEL[p] + '。ドラッグすると 6 か所のうち近い所に置きます (矢印キーでも動かせます)';
    if (g.title !== t) g.title = t;
    const a = d.label + 'を動かす (今は' + PLACE_LABEL[p] + '。矢印キーで移動)';
    if (g.getAttribute('aria-label') !== a) g.setAttribute('aria-label', a);
  },
  ensureGrip(name: string, el: HTMLElement) {
    const d = PanelPlace.defs.get(name);
    if (!d) return;
    const head = d.head(el);
    if (!head || head.querySelector(':scope > .pp-grip')) return;
    const g = document.createElement('button');
    g.type = 'button';
    g.className = 'pp-grip';
    g.innerHTML = GRIP_SVG;
    head.prepend(g);
    PanelPlace.labelGrip(g, name);
    PanelPlace.bindGrip(g, name, el);
  },

  // ---------------------------------------------------------------------------------------------
  // つまみの操作 (ドラッグ・矢印キー)
  bindGrip(g: HTMLElement, name: string, el: HTMLElement) {
    g.addEventListener('keydown', e => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault(); e.stopPropagation();
        const p = PanelPlace.get(name), q = stepPlace(p, e.key);
        if (q !== p) { PanelPlace.set(name, q); PanelPlace.announce((PanelPlace.defs.get(name)?.label || '') + 'を' + PLACE_LABEL[q] + 'に置きました'); }
        g.focus();
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.stopPropagation();   // 押してもファイルを送らない (つまみは押しても何も起きない)
      }
    });
    g.addEventListener('click', e => e.stopPropagation());
    g.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 || PanelPlace.dragging) return;
      const host = el.parentElement;
      if (!host) return;
      e.preventDefault(); e.stopPropagation();
      try { g.setPointerCapture(e.pointerId); } catch (err) { ignored('捕まえられなくても動く', err); }
      const r0 = el.getBoundingClientRect(), hr = host.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const base = (cs.translate && cs.translate !== 'none' ? cs.translate : '0px 0px').split(' ');
      const bx = base[0], by = base[1] || '0px';
      const sx = e.clientX, sy = e.clientY;
      let moved = false, place = PanelPlace.get(name);
      // 置き場の見本と、標準PDF (iframe) の上でも動きを拾うための覆い
      const veil = document.createElement('div');
      veil.className = 'pp-veil';
      for (const p of PLACES) {
        const s = document.createElement('div');
        s.className = 'pp-slot';
        s.dataset.place = p;
        s.style.width = Math.min(r0.width, hr.width - 24) + 'px';
        s.style.height = Math.min(r0.height, hr.height - 24) + 'px';
        veil.appendChild(s);
      }
      host.appendChild(veil);
      el.classList.add('pp-dragging');
      PanelPlace.dragging = { name };
      const mark = () => veil.querySelectorAll<HTMLElement>('.pp-slot').forEach(s => s.classList.toggle('is-near', s.dataset.place === place));
      mark();
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        moved = true;
        el.style.translate = 'calc(' + bx + ' + ' + dx + 'px) calc(' + by + ' + ' + dy + 'px)';
        const q = nearestPlace(ev.clientX - hr.left, ev.clientY - hr.top, hr.width, hr.height);
        if (q !== place) { place = q; mark(); }
      };
      const end = (ev: PointerEvent, cancel: boolean) => {
        if (ev.pointerId !== e.pointerId) return;
        g.removeEventListener('pointermove', move);
        g.removeEventListener('pointerup', up);
        g.removeEventListener('pointercancel', cc);
        window.removeEventListener('keydown', esc, true);
        veil.remove();
        el.classList.remove('pp-dragging');
        el.style.translate = '';
        PanelPlace.dragging = null;
        if (moved && !cancel && place !== PanelPlace.get(name)) {
          PanelPlace.set(name, place);
          PanelPlace.announce((PanelPlace.defs.get(name)?.label || '') + 'を' + PLACE_LABEL[place] + 'に置きました');
        }
      };
      const up = (ev: PointerEvent) => end(ev, false);
      const cc = (ev: PointerEvent) => end(ev, true);
      // ドラッグ中の Esc は取りやめ (元の場所に戻す)
      const esc = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault(); ev.stopPropagation();
        try { g.releasePointerCapture(e.pointerId); } catch (err) { ignored('放せなくても後片付けはする', err); }
        end({ pointerId: e.pointerId } as PointerEvent, true);
      };
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up);
      g.addEventListener('pointercancel', cc);
      window.addEventListener('keydown', esc, true);
    });
  },
  // 読み上げソフト向けに、置いた場所を知らせる
  announce(text: string) {
    let n = document.getElementById('pp-live');
    if (!n) {
      n = document.createElement('div');
      n.id = 'pp-live';
      n.setAttribute('role', 'status');
      n.setAttribute('aria-live', 'polite');
      document.body.appendChild(n);
    }
    n.textContent = text;
  },

  // ---------------------------------------------------------------------------------------------
  // 同じ置き場の部品を積む。大きさ・置き場・表示が変わるたびに呼ぶ (次の描画の前に 1 回だけ)
  layout() {
    if (PanelPlace._frame) return;
    const run = () => { PanelPlace._frame = 0; PanelPlace.layoutNow(); };
    if (typeof requestAnimationFrame === 'function') PanelPlace._frame = requestAnimationFrame(run) as unknown as number;
    else run();
  },
  layoutNow() {
    const pane = document.getElementById('content-pane');
    if (!pane) return;
    type M = { el: HTMLElement; place: Place; edge: number; prio: number };
    const ms: M[] = [];
    for (const [name, d] of PanelPlace.defs) {
      if (name === 'dock') continue;   // 操作盤は followers が並べる (狭い画面では段の 3 か所に場所を取るため)
      const list = name === 'pv' ? Array.from(pane.querySelectorAll<HTMLElement>('[data-pp="pv"]')) : [d.el()].filter(Boolean) as HTMLElement[];
      for (const el of list) if (pane.contains(el)) ms.push({ el, place: PanelPlace.get(name), edge: d.edge, prio: d.prio });
    }
    for (const f of PanelPlace.followers()) if (pane.contains(f.el)) ms.push(f);   // 置き場 (data-place) は followers が付ける
    // 上の段・下の段ごとに、横の範囲が重なる部品を優先の順に積む (横の位置は積み方で変わらないので、今の位置で測る)
    for (const row of ['t', 'b']) {
      const group = ms.filter(m => m.place[0] === row).sort((a, b) => a.prio - b.prio);
      const offs = stackOffsets(group.map(m => {
        const shown = !!m.el.getClientRects().length && getComputedStyle(m.el).visibility !== 'hidden';
        const r = m.el.getBoundingClientRect();
        return { edge: m.edge, h: shown ? r.height : 0, shown, x0: r.left, x1: r.right };
      }));
      group.forEach((m, i) => {
        const v = offs[i] + 'px';
        if (m.el.style.getPropertyValue('--pp-off') !== v) m.el.style.setProperty('--pp-off', v);
      });
    }
    for (const fn of PanelPlace.afterLayout) fn();
  },

  // ---------------------------------------------------------------------------------------------
  init() {
    // 【追加 0.927】操作盤。つまみは操作盤の左端 (送りの反対側)
    PanelPlace.register({
      name: 'dock', label: '操作盤', def: 'br', prio: 0, edge: 12,
      el: () => document.getElementById('view-dock'),
      head: el => el
    });
    for (const id of ['page-bar', 'text-tools', 'floating-ref-container']) {
      const el = document.getElementById(id);
      if (el && window.ResizeObserver) {
        if (!PanelPlace._ro) PanelPlace._ro = new ResizeObserver(() => PanelPlace.layout());
        PanelPlace._ro.observe(el);
      }
    }
    PanelPlace.register({
      name: 'attr', label: '属性', def: 'tl', prio: 50, edge: 15,
      el: () => document.getElementById('attr-host'),
      head: el => el.querySelector<HTMLElement>('.attr-heading')
    });
    PanelPlace.register({
      name: 'layers', label: 'レイヤ', def: 'tr', prio: 40, edge: 15,
      el: () => document.getElementById('overlay-layers'),
      head: el => el.querySelector<HTMLElement>('.lp-head')
    });
    PanelPlace.register({
      name: 'pv', label: '3D 点群の操作', def: 'tl', prio: 30, edge: 8,
      el: () => null,   // 点群を開くたびに作る (31-point-view が attach を呼ぶ)
      head: el => el
    });
    const pane = document.getElementById('content-pane');
    if (pane && window.ResizeObserver) {
      if (!PanelPlace._ro) PanelPlace._ro = new ResizeObserver(() => PanelPlace.layout());
      PanelPlace._ro.observe(pane);
    }
    window.addEventListener('resize', () => PanelPlace.layout());
  }
};
