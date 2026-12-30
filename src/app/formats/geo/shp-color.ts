// 【追加 0.13441】Shapefile を属性 (.dbf の項目) の値で塗り分ける。図面の左上の欄で項目を選び、凡例 (色・値・件数) を出す。
//   面は色で塗り、線はその色の太い線、点はその色の丸を、図の上に重ねて描く (図面の描き方は変えない)。色の決まりは common/delivery/thematic。
//   画面の表示だけ (印刷・地図に重ねる・3D には色を付けない)。.dbf は大きくても先頭の SHP_DBF_TABLE_BYTES に入る行まで読む。
//   shapefile-view (prepare・overlay・dispose3d) から呼ぶ。逆向きには読み込まない (項目と列の読み方は offer で受け取る)。
import { ignored } from '../../../common/ignore';
import { makeTheme, type Theme } from '../../../common/delivery/thematic';
import { CadPoint, CadPolyline } from '../../../cad-engine/index';
import type { CadEntity } from '../../../cad-engine/index';
import { layerShown } from './geo-pick';

// 塗り分けの元になる物 (shapefile-view が渡す)
export interface ShpColorSource {
  fields: { name: string; numeric: boolean }[];
  byRec: Map<number, CadEntity[]>;                  // 記録の番号 → 図形
  area: boolean;                                    // 面の図形か (塗る)
  column(i: number): Promise<{ values: string[]; cut: boolean }>;   // i 番の項目の、記録の順の値 (削除の印の行は空)
}
interface Shapes { paths: Path2D[]; points: number[][]; }   // 区分ごとの線・面の道筋 (基準の点からの相対) と点

export const ShpColor = {
  renderer: null as any,
  src: null as ShpColorSource | null,
  panel: null as HTMLElement | null,
  theme: null as Theme | null,
  shapes: null as Shapes | null,
  origin: [0, 0] as [number, number],
  seq: 0,
  /* 図面を開いたとき: 塗り分けの欄を図面の左上に出す */
  offer(r: any, src: ShpColorSource) {
    ShpColor.dispose();
    const host = (r.canvas as HTMLCanvasElement | null)?.parentElement;
    if (!host || !src.fields.length) return;
    ShpColor.renderer = r;
    ShpColor.src = src;
    const panel = document.createElement('div');
    panel.id = 'shp-color';
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', '属性で塗り分け');
    const lab = document.createElement('label');
    lab.textContent = '塗り分け ';
    const sel = document.createElement('select');
    sel.add(new Option('なし', '-1'));
    src.fields.forEach((f, i) => sel.add(new Option(f.name, String(i))));
    sel.addEventListener('change', () => void ShpColor.apply(Number(sel.value)));
    lab.appendChild(sel);
    const legend = document.createElement('div');
    legend.className = 'shpc-legend';
    panel.append(lab, legend);
    host.appendChild(panel);
    ShpColor.panel = panel;
  },
  /* 欄を消して、色を付けない状態に戻す */
  dispose() {
    ShpColor.seq++;
    ShpColor.panel?.remove();
    ShpColor.panel = null; ShpColor.renderer = null; ShpColor.src = null; ShpColor.theme = null; ShpColor.shapes = null;
  },
  /* i 番の項目で塗り分ける (-1 はやめる) */
  async apply(i: number) {
    const src = ShpColor.src, r = ShpColor.renderer, legend = ShpColor.panel?.querySelector<HTMLElement>('.shpc-legend');
    if (!src || !r || !legend) return;
    const g = ++ShpColor.seq;
    ShpColor.theme = null; ShpColor.shapes = null;
    legend.textContent = i < 0 ? '' : '読んでいます…';
    r._queueDraw();
    if (i < 0) return;
    let col: { values: string[]; cut: boolean };
    try { col = await src.column(i); }
    catch (e) { ignored('読めなければ欄にそう書く', e); if (g === ShpColor.seq) legend.textContent = '属性のファイル (.dbf) を読めませんでした'; return; }
    if (g !== ShpColor.seq) return;
    const last = [...src.byRec.keys()].reduce((a, b) => Math.max(a, b), -1);
    const values = col.values.slice();
    while (values.length <= last) values.push('');   // .dbf に行の無い図形は「値なし」
    const theme = makeTheme(values, src.fields[i].numeric);
    ShpColor.theme = theme;
    ShpColor.shapes = ShpColor.build(src, theme);
    legend.textContent = '';
    for (const c of theme.classes) {
      const row = document.createElement('div'), sw = document.createElement('span'), name = document.createElement('span'), n = document.createElement('span');
      row.className = 'shpc-row'; sw.className = 'shpc-swatch'; name.className = 'shpc-name'; n.className = 'shpc-count';
      sw.style.background = c.color;
      name.textContent = name.title = c.label;
      n.textContent = c.count.toLocaleString('ja-JP');
      row.append(sw, name, n);
      legend.appendChild(row);
    }
    const note = [theme.note, col.cut ? '.dbf が大きいので先頭の行だけを読みました' : ''].filter(Boolean).join('。');
    if (note) legend.appendChild(Object.assign(document.createElement('div'), { className: 'shpc-note', textContent: note }));
    r._queueDraw();
  },
  build(src: ShpColorSource, theme: Theme): Shapes {   // 区分ごとの道筋を作る (基準の点からの相対で持ち、大きな座標でも桁が落ちないようにする)
    let origin: [number, number] | null = null;
    const paths = theme.classes.map(() => new Path2D()), points: number[][] = theme.classes.map(() => []);
    for (const [rec, ents] of src.byRec) {
      const c = theme.of[rec];
      if (c === undefined) continue;
      for (const e of ents) {
        if (e instanceof CadPolyline) {
          const vs = e.vertices();
          if (!vs.length) continue;
          origin ||= [vs[0].point.x, vs[0].point.y];
          for (let k = 0; k < vs.length; k++) {
            const x = vs[k].point.x - origin[0], y = vs[k].point.y - origin[1];
            if (k) paths[c].lineTo(x, y); else paths[c].moveTo(x, y);
          }
          if (e.closed()) paths[c].closePath();
        } else if (e instanceof CadPoint) {
          origin ||= [e.pos.x, e.pos.y];
          points[c].push(e.pos.x - origin[0], e.pos.y - origin[1]);
        }
      }
    }
    ShpColor.origin = origin || [0, 0];
    return { paths, points };
  },
  /* 図の上に色を重ねる (ShpView.overlay から。選んだ地物の赤い印はこの後に描く) */
  paint(ctx: CanvasRenderingContext2D, r: any) {
    const theme = ShpColor.theme, sh = ShpColor.shapes, src = ShpColor.src;
    if (!theme || !sh || !src || ShpColor.renderer !== r) return;
    const shown = layerShown(r);
    const first = src.byRec.values().next().value?.[0];
    if (first && !shown(first.properties().layerName)) return;   // レイヤを隠したら色も出さない
    const s = r.view.scale, [ox, oy] = ShpColor.origin;
    ctx.save();
    ctx.transform(s, 0, 0, -s, ox * s + r.view.tx, -oy * s + r.view.ty);   // CadRenderer.toScreen と同じ (基準の点から)
    ctx.setLineDash([]);
    ctx.lineJoin = 'round';
    theme.classes.forEach((c, i) => {
      ctx.fillStyle = ctx.strokeStyle = c.color;
      if (src.area) { ctx.globalAlpha = 0.6; ctx.fill(sh.paths[i], 'nonzero'); ctx.globalAlpha = 1; ctx.lineWidth = 1 / s; }
      else ctx.lineWidth = 3 / s;
      ctx.stroke(sh.paths[i]);
      const p = sh.points[i];
      if (p.length) {
        ctx.beginPath();
        ShpColor.dots(ctx, p, 5 / s);
        ctx.fill();
      }
    });
    ctx.restore();
  },
  /* 【追加 0.14011】点の丸を道筋に足す。画面の外の点は足さない (結果は同じ。拡大して見るときに、点が多くても描き直しが速い) */
  dots(ctx: CanvasRenderingContext2D, p: number[], rad: number) {
    const inv = ctx.getTransform().inverse(), { width, height } = ctx.canvas;
    const cs = [inv.transformPoint({ x: 0, y: 0 }), inv.transformPoint({ x: width, y: height })];
    const x0 = Math.min(cs[0]!.x, cs[1]!.x) - rad * 2, x1 = Math.max(cs[0]!.x, cs[1]!.x) + rad * 2;
    const y0 = Math.min(cs[0]!.y, cs[1]!.y) - rad * 2, y1 = Math.max(cs[0]!.y, cs[1]!.y) + rad * 2;
    for (let k = 0; k < p.length; k += 2) {
      const x = p[k]!, y = p[k + 1]!;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      ctx.moveTo(x + rad, y);
      ctx.arc(x, y, rad, 0, Math.PI * 2);
    }
  },
};
