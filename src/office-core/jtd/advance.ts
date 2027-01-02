// 【追加 0.12111】字の幅の丸めを字間で戻す。
// ブラウザは、ＭＳ 明朝・ＭＳ ゴシックのように小さな字の絵 (ビットマップ) を持つ書体の字の幅を、24 px 未満の大きさでは整数の px に丸める
// (太字はさらに 1 px 広がる)。11 pt の字を 1.259 倍で見ると 18.47 px のはずの幅が 18 px (太字は 19 px) になり、1 行 40 字で 4 mm ほど
// ずれていた。丸め方は書体・大きさ・拡大率で変わり、式では書けないので、組ごとに実際の幅を測って、足りない分を字間に足す。
// 組 (書体・大きさ・太さ) は 1 つの文書で多くて数十なので、値は host の変数 (--jtd-a番号・--jtd-b番号) に置き、拡大率が変わったらそこだけ直す。
// 字の幅が同じでない書体 (ＭＳ Ｐ明朝 など) は、字ごとに丸めが違うので触らない
import { htmlEl } from '../../common/text/html';

const N = 40;   // 測る字の数 (1 字の誤差を小さくする)

/* window の知らせで測り直す。弱い参照で持つ (閉じた文書の DOM を window が抱えない。別の関数にするのは、作る所の this を閉じ込めないため) */
function followWindow(ref: WeakRef<JtdAdvance>) {
  const again = () => {
    const a = ref.deref();
    if (!a) for (const e of ['resize', 'beforeprint']) window.removeEventListener(e, again);
    else if (a.connected) a.refit();
  };
  for (const e of ['resize', 'beforeprint']) window.addEventListener(e, again);
}

export class JtdAdvance {   // 組ごとの字間の不足を測って host の変数に置く
  private readonly keys = new Map<string, { font: string; pt: number; bold: boolean }>();
  private readonly host: HTMLElement;
  private scale: string;
  constructor(host: HTMLElement) {
    this.host = host;
    this.scale = this.now();
    // 拡大率 (host の zoom) と画面の細かさ (ブラウザの拡大) が変わったら測り直す
    new MutationObserver(() => this.refit()).observe(host, { attributes: true, attributeFilter: ['style'] });
    // (印刷の直前も。印刷の用意で zoom を外した後、見張りの知らせを待たずに紙へ組まれることがある)
    followWindow(new WeakRef(this));
  }
  get connected() { return this.host.isConnected; }
  private now() { return (this.host.style.zoom || '1') + '/' + window.devicePixelRatio; }   // 今の拡大率と画面の細かさ (測り直すかを見る)
  refit() {   // 測ったときと倍率が違えば、全部の組を測り直す
    const s = this.now();
    if (s === this.scale) return;
    this.scale = s;
    this.measure([...this.keys.entries()]);
  }
  /* 書体 (font-family)・大きさ・太さを変えた要素 el に、その組の値を使わせる */
  use(el: HTMLElement, font: string, pt: number, bold: boolean) {
    const id = font + '|' + pt + '|' + (bold ? 1 : 0);
    if (!this.keys.has(id)) { const k = { font, pt, bold }; this.keys.set(id, k); this.measure([[id, k]]); }
    const n = [...this.keys.keys()].indexOf(id);
    el.style.setProperty('--jtd-ax', `var(--jtd-a${n}, 0em)`);
    el.style.setProperty('--jtd-ah', `var(--jtd-b${n}, 0em)`);
  }
  private measure(list: [string, { font: string; pt: number; bold: boolean }][]) {   // 組ごとに見えない所へ字を並べて幅を測り、足りない分を host の変数に置く
    const box = htmlEl('div');
    box.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;letter-spacing:0;pointer-events:none';
    const order = [...this.keys.keys()];
    const rows = list.map(([id, k]) => {
      const row = htmlEl('div');
      if (k.font) row.style.fontFamily = k.font;
      row.style.fontSize = k.pt + 'pt';
      if (k.bold) row.style.fontWeight = 'bold';
      const span = (s: string) => { const e = htmlEl('span', '', s.repeat(N)); e.style.display = 'inline-block'; row.appendChild(e); return e; };   // 字 s を N 個並べた箱を行に足す
      const em = htmlEl('span');
      em.style.cssText = `display:inline-block;inline-size:${N}em`;
      row.appendChild(em);
      box.appendChild(row);
      return { n: order.indexOf(id), em, full: span('保'), kana: span('り'), half: span('0'), thin: span('i') };
    });
    this.host.appendChild(box);
    const w = (e: HTMLElement) => e.getBoundingClientRect().width;   // 箱の幅 (px)
    const got = rows.map(r => {
      const em = w(r.em), full = w(r.full), half = w(r.half);
      const fixed = em > 0 && Math.abs(full - w(r.kana)) < 0.5 && Math.abs(half - w(r.thin)) < 0.5 && Math.abs(half / em - 0.5) < 0.12;
      return { n: r.n, ok: em > 0, a: fixed ? 1 - full / em : 0, b: fixed ? 0.5 - half / em : 0 };
    });
    box.remove();
    // まだ画面に無くて測れなかった。次の機会に測り直す (host に何も書かない。書くと見張りが呼ばれ、測り直しが止まらなくなる)
    if (!got.some(g => g.ok)) { this.scale = ''; return; }
    for (const g of got) {
      this.host.style.setProperty('--jtd-a' + g.n, g.a.toFixed(4) + 'em');
      this.host.style.setProperty('--jtd-b' + g.n, g.b.toFixed(4) + 'em');
    }
  }
}
