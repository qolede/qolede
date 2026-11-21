// =================================================================================================
// 【追加 0.926】内容に重ねる部品 (属性・レイヤ・3D 点群の操作。0.927 から操作盤も) を、利用者がドラッグで動かせるようにする (作者の依頼)。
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

// 部品の真ん中 (x, y。入れ物の左上から) と入れ物の大きさから、吸い付く置き場を決める。
// 横は 3 等分 (左・中央・右)、縦は 2 等分 (上・下)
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

// 同じ置き場の部品を積んだときの、それぞれの端からの距離 (px)。items は優先の順。見えていない部品は場所を取らない
export function stackOffsets(items: { edge: number; h: number; shown: boolean }[], gap = 8): number[] {
  const out: number[] = [];
  let next = -1;
  for (const it of items) {
    const off = next < 0 ? it.edge : Math.max(it.edge, next);
    out.push(off);
    if (it.shown && it.h > 0) next = off + it.h + gap;
  }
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
  // 同じ置き場に積む相手として、つまみを持たない部品も並べる (操作盤など)。横いっぱいの部品は、下の 3 か所に 1 つずつ渡す
  followers: (): { el: HTMLElement; place: Place; edge: number; prio: number }[] => {
    const dock = document.getElementById('view-dock'), pane = document.getElementById('content-pane');
    if (!dock || !pane || dock.parentElement !== pane || dock.hidden) return [];
    const places: Place[] = pane.classList.contains('controls-narrow') ? ['bl', 'bc', 'br'] : ['br'];
    return places.map(place => ({ el: dock, place, edge: 12, prio: 0 }));
  },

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
        const cx = r0.left + r0.width / 2 + dx - hr.left, cy = r0.top + r0.height / 2 + dy - hr.top;
        const q = nearestPlace(cx, cy, hr.width, hr.height);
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
      const list = name === 'pv' ? Array.from(pane.querySelectorAll<HTMLElement>('[data-pp="pv"]')) : [d.el()].filter(Boolean) as HTMLElement[];
      for (const el of list) if (pane.contains(el)) ms.push({ el, place: PanelPlace.get(name), edge: d.edge, prio: d.prio });
    }
    for (const f of PanelPlace.followers()) if (pane.contains(f.el)) ms.push(f);   // 置き場 (data-place) は渡す側が付ける
    for (const p of PLACES) {
      const group = ms.filter(m => m.place === p).sort((a, b) => a.prio - b.prio);
      const offs = stackOffsets(group.map(m => {
        const shown = !!m.el.getClientRects().length && getComputedStyle(m.el).visibility !== 'hidden';
        return { edge: m.edge, h: shown ? m.el.getBoundingClientRect().height : 0, shown };
      }));
      group.forEach((m, i) => {
        const v = offs[i] + 'px';
        if (m.el.style.getPropertyValue('--pp-off') !== v) m.el.style.setProperty('--pp-off', v);
      });
    }
  },

  // ---------------------------------------------------------------------------------------------
  init() {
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
