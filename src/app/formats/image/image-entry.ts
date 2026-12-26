// =================================================================================================
// 【追加 0.802】画像を表示する一か所の入口 (ImageEntry)
//
// 主表示 (shell/preview-strategies)・一覧の縮小画像 (shell/thumbnails)・関連の帯 (delivery/ref-strip) は、JPEG XL・JPEG XR・JPEG 2000・TIFF・
// HEIC・AVIF をここを通して出す。どちらの道で出すかは formats/image/native-img (判定と振り分け) が決める。
//   ・ブラウザの道: 元のファイルの Blob URL をそのまま <img> に入れる。入れる前に decode() させ、失敗・大きさ 0 なら
//     そのファイルを覚えて (NativeImg.markFailed) 自前の道で出し直す。縮小画像は onerror で同じことをする。
//   ・自前の道: 今までどおり (formats/image/jxl-jxr の JxlJxr・formats/image/jpx の Jpx (PDFium)・formats/image/tiff-queue の TIFF の Worker と PDFium・
//     shell/preview-strategies の TiffPane の窓描き)。中身はここでは変えない。呼ぶ側が持っている今までの組み立てをそのまま使う。
//   ・印刷 (shell/print) は、主表示に出ている <img> (または TIFF の窓描き) を使うので、ここを通さなくても同じ道になる。
// 振り分けに使う画素数と TIFF の諸元 (measureImage) は、ブラウザが対応している形式のときだけ読む (Edge・Chrome では
// TIFF・JPEG XL などはたいてい非対応なので、今までと同じく読まずに自前へ進む)。
// =================================================================================================
import { bigLimitOf } from '../../base/big-limit';   // 【変更 0.2871】上限は「開く」を押したかで変わる (shell/big-file)
import { tiffPages } from '../../../tiff/tiff-pdf';
import { jbigKind } from '../../../tiff/jbig-file';   // 【追加 0.17201】
import { pageInfo } from '../../../tiff/tiff-decoder';
import { Jpx } from './jpx';
import { JxlJxr } from './jxl-jxr';
import { HAS_SELF, NATIVE_FMT_LABEL, NativeImg, nativeFmtOfName, type ImgPlan, type ImgRoute, type NativeFmt, type TiffBrief } from './native-img';

// TIFF のタグの最初の値 (無ければ dflt)
const first = (tags: Record<number, any[]>, tag: number, dflt: number) => { const v = tags[tag]; return v?.length ? v[0] : dflt; };

/* ブラウザに任せた TIFF の諸元 (属性の欄の「圧縮方式」など。自前の道では TiffPager.info に入る) */
export const browserTiffInfo = new WeakMap<Blob, { width: number; height: number; info: any }>();

/* 振り分けに使う画素数と、TIFF の 1 ページ目の諸元を読む */
export async function measureImage(fmt: NativeFmt, file: Blob): Promise<{ pixels?: number; tiff?: TiffBrief | null }> {
  if (fmt === 'tiff') {
    if (file.size > bigLimitOf('tiff', file)) return { tiff: null };   // 自前の道が「大きすぎる」と理由を出す
    if (jbigKind(new Uint8Array(await file.slice(0, 64).arrayBuffer()))) return { tiff: null };   // 【追加 0.17201】JBIG・JBIG2 は自前の道だけ
    const { pages } = tiffPages(await file.arrayBuffer());
    const p = pages[0];
    if (!p) return { tiff: null };
    const comp = first(p.tags, 259, 1);
    const ccitt = comp === 2 || comp === 3 || comp === 4;
    const blocks = (p.tags[324] || p.tags[273] || []).length;   // タイルかストリップの数
    const photometric = first(p.tags, 262, ccitt ? 0 : 1), bps = first(p.tags, 258, 1), spp = first(p.tags, 277, 1);
    browserTiffInfo.set(file, { width: p.width, height: p.height, info: pageInfo(p.tags, comp, photometric, bps, spp) });
    return { pixels: p.width * p.height, tiff: { pages: pages.length, width: p.width, height: p.height, ccitt, blocks } };
  }
  if (fmt === 'jxl' || fmt === 'jxr') {
    const h = await JxlJxr.readHead(file);
    return h ? { pixels: h.width * h.height } : {};
  }
  if (fmt === 'jp2') {
    const i = Jpx.parse(new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer()));
    return i ? { pixels: i.width * i.height } : {};
  }
  return {};
}

export const ImageEntry = {
  /* 縮小画像・関連の帯で入口を通す画像か (自前の道がある形式の拡張子。HEIC・AVIF は今までどおり元のファイルを入れる) */
  handles(name: string | null | undefined): boolean { const f = nativeFmtOfName(name); return !!f && HAS_SELF[f]; },
  /* どちらの道で出すか */
  plan(file: Blob, name: string): Promise<ImgPlan> { return NativeImg.plan(file, name, measureImage); },
  /* 主表示で使った道を覚える (属性の欄の「表示」) */
  noteShown(file: Blob, route: ImgRoute) { NativeImg.shown.set(file, route); },
  shownRoute(file: Blob): ImgRoute | undefined { return NativeImg.shown.get(file); },   // 画像を出した経路 (まだなら undefined)
  /*
   * 主表示をブラウザの道で出す。url (元のファイルの Blob URL) を見えない Image で展開し、できたら el に入れて true。
   * 展開できなければ、このファイルを覚えて false (呼んだ側が自前の道で出す)。stale になったら何もせず true。
   */
  async showMain(file: Blob, url: string, el: HTMLImageElement, stale: () => boolean, done: () => void): Promise<boolean> {
    const pre = new Image();
    pre.src = url;
    let ok = false;
    try { await pre.decode(); ok = pre.naturalWidth > 0 && pre.naturalHeight > 0; } catch { ok = false; }
    if (stale()) { pre.removeAttribute('src'); return true; }
    if (!ok) { NativeImg.markFailed(file); pre.removeAttribute('src'); return false; }
    el.src = url;
    el.style.display = 'block';
    done();
    NativeImg.shown.set(file, 'browser');
    return true;
  },
  /* HEIC・AVIF (自前の道が無い) をブラウザが出せないときの説明 */
  async cannotShow(url: string, fmt: NativeFmt): Promise<string | null> {   // 【変更 0.1633】使っていなかった第 1 引数 (file) を外した
    if (HAS_SELF[fmt]) return null;
    if (await NativeImg.decodes(url)) return null;
    const r = NativeImg.results.get(fmt);
    return 'このブラウザは ' + NATIVE_FMT_LABEL[fmt] + ' を表示できません' + (r && !r.ok ? ' (判定: 非対応)' : '') +
      '。Safari (Mac・iPhone・iPad) で開くか、JPEG などに変換してから開いてください。';
  },
  /*
   * 縮小画像・関連の帯の <img> に出す。ブラウザの道なら元のファイル、自前の道なら selfThumb() を呼ぶ。
   * ブラウザで出せなかったら (onerror) このファイルを覚えて selfThumb() で出し直す。
   * urlOf・revoke は呼ぶ側の Blob URL の作り方 (createTrackedObjectURL・revokePreviewUrl)。
   */
  thumb(el: HTMLImageElement, file: Blob, name: string, gone: () => boolean, selfThumb: () => void,
    urlOf: (b: Blob) => string, revoke: (u: string) => void): void {
    void (async () => {   // 【変更 0.1247】.then を await に (J7)
      try {
        const p = await ImageEntry.plan(file, name);
        if (gone()) return;
        if (p.route !== 'browser') { selfThumb(); return; }
        const u = urlOf(file);
        el.onload = () => { revoke(u); if (!(el.naturalWidth > 0)) { NativeImg.markFailed(file); if (!gone()) selfThumb(); } };
        el.onerror = () => { revoke(u); NativeImg.markFailed(file); if (!gone()) selfThumb(); };
        el.src = u;
      } catch { if (!gone()) selfThumb(); }
    })();
  },
};
