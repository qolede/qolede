// 【追加 0.1069】PDF の中の見つけた文字に印を付ける (他の電子納品ビューアにある機能_1011 の E2)。
//   本文で探す (delivery/fulltext-search) が、探した文字とファイルを set で渡す。PdfPane (pdf-view) はページを描くたびに draw を呼び、
//   そのページの印の四角がまだ無ければ PDFium に頼んで (getTextRectsQd)、届いたら描き直す。
//   印は、ページの上に薄い黄色の四角。「今の所」(結果の一覧で押した所) は橙の枠も付ける。別のファイルを開くと消える (clear)。
import { findAll, findExact } from '../../../common/delivery/fulltext';
import { ignored } from '../../../common/ignore';

type Rect = [number, number, number, number];   // 四角の範囲
interface FindSession { base?: { width: number; height: number } | null; rot: number; index: number; pdf: any; fileData: { id: string }; tiff?: unknown }   // 探す相手の、開いているページの状態
interface FindGeom { x0: number; y0: number; pw: number; ph: number }   // 見つけた所を画面に重ねるための、ページの原点と大きさ

export const PdfFind = {
  fileId: '',
  query: '',
  exact: false,        // 【追加 0.13431】字をそのままの形で探す (機種依存文字。全角・半角をそろえると ① が 1 に当たる)
  focusPage: -1,       // 今の所のページ (0 始まり) と、そのページの何番目の印か
  focusHit: 0,
  texts: new Map<number, string>(),        // ページ → 文字 (探した側が渡したもの。無ければここで読む)
  rects: new Map<number, Rect[][]>(),      // ページ → 見つけた所ごとの四角
  asked: new Set<number>(),
  gen: 0,
  set(fileId: string, query: string, texts: Map<number, string> | null, page = -1, hit = 0, exact = false) {   // 探す字と今の所を入れる (字やファイルが替われば覚えた印を消す)
    if (fileId !== PdfFind.fileId || query !== PdfFind.query || exact !== PdfFind.exact) { PdfFind.rects.clear(); PdfFind.asked.clear(); PdfFind.texts.clear(); PdfFind.gen++; }
    PdfFind.fileId = fileId; PdfFind.query = query; PdfFind.exact = exact;
    if (texts) for (const [k, v] of texts) PdfFind.texts.set(k, v);
    PdfFind.focusPage = page; PdfFind.focusHit = hit;
  },
  clear() { PdfFind.fileId = ''; PdfFind.query = ''; PdfFind.rects.clear(); PdfFind.asked.clear(); PdfFind.texts.clear(); PdfFind.focusPage = -1; PdfFind.gen++; },   // 探した結果を消す
  active(s: FindSession) { return !!PdfFind.query && !!s && !s.tiff && !!s.fileData && s.fileData.id === PdfFind.fileId; },   // この PDF に印を付けるか
  /* 印の四角を頼む (まだなら)。届いたら repaint */
  async ask(s: FindSession, page: number, repaint: () => void) {
    if (PdfFind.asked.has(page) || !s.pdf || typeof s.pdf.getTextRectsQd !== 'function') return;
    PdfFind.asked.add(page);
    const g = PdfFind.gen;
    try {
      let text = PdfFind.texts.get(page);
      if (text === undefined) { text = await s.pdf.getPageTextQd(page); PdfFind.texts.set(page, text || ''); }
      const ranges = (PdfFind.exact ? findExact : findAll)(text || '', PdfFind.query, 500);
      const rects: Rect[][] = ranges.length ? await s.pdf.getTextRectsQd(page, ranges) : [];
      if (g !== PdfFind.gen) return;
      PdfFind.rects.set(page, rects);
      repaint();
    } catch (e) { ignored('印を付けられなくても表示は続ける', e); }
  },
  /* PdfPane.paint から。ページを置いた所 g (canvas の画素) に印を描く */
  draw(ctx: CanvasRenderingContext2D, s: FindSession, g: FindGeom, repaint: () => void) {
    if (!PdfFind.active(s) || !s.base) return;
    const page = s.index;
    const rs = PdfFind.rects.get(page);
    if (!rs) { void PdfFind.ask(s, page, repaint); return; }
    const W = s.base.width, H = s.base.height, rot = (((s.rot || 0) % 360) + 360) % 360;
    const odd = rot % 180 !== 0;
    const k = g.pw / (odd ? H : W);
    // ページの点 (pt、左下が原点) → canvas の画素 (回したあと)
    const P = (x: number, y: number): [number, number] => {
      const yt = H - y;
      const [u, v] = rot === 90 ? [H - yt, x] : rot === 180 ? [W - x, H - yt] : rot === 270 ? [yt, W - x] : [x, yt];
      return [g.x0 + u * k, g.y0 + v * k];
    };
    ctx.save();
    rs.forEach((one, i) => {
      const cur = page === PdfFind.focusPage && i === PdfFind.focusHit;
      for (const [l, t, r, b] of one) {
        const a = P(l, t), c = P(r, b);
        const x = Math.min(a[0], c[0]), y = Math.min(a[1], c[1]), w = Math.abs(c[0] - a[0]), h = Math.abs(c[1] - a[1]);
        ctx.fillStyle = cur ? 'rgba(255,152,0,0.40)' : 'rgba(255,235,59,0.45)';
        ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
        if (cur) { ctx.strokeStyle = '#e65100'; ctx.lineWidth = Math.max(1, k * 0.8); ctx.strokeRect(x - 2, y - 2, w + 4, h + 4); }
      }
    });
    ctx.restore();
  }
};
