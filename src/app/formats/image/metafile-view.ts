// =================================================================================================
// 【追加 0.12401】EMF・WMF (Windows のメタファイル) を 1 つのファイルとして開く (MetaImg。作者の依頼 2026-12-26)。
//   図を描く命令の並びなので、Rust の部品 (rust/kernels/src/image/metafile_play.rs) で SVG に直し、写真と同じ <img> に出す。拡大しても線が荒れない。
//   gzip で圧縮した .emz・.wmz は展開してから読む (拡張子が .emf・.wmf のままの gzip も中身で見分ける)。
//   一太郎・Office・Visio・DynaCAD に貼った図は、これまでどおり office-core/common/metafile・common/metafile-kernels の別の描き方。
//   読めないときは、利用者に見せる理由を message に入れた Error を投げる (Svgz と同じ作り)。
// =================================================================================================
import { gunzip } from '../../../common/archive/archive';
import { FormatError, UserError } from '../../../common/errors';
import { ignored } from '../../../common/ignore';
import { METAFILE_FILE_BYTES } from '../../../common/limits';
import { playMetafile, type MetaPlayed } from '../../../common/wasm/metafile-kernels';
import { mbText } from '../../../common/size-text';

export type MetaInfo = Omit<MetaPlayed, 'svg'> & { packed: number };   // 属性の欄に出す値 (packed: gzip を展開した大きさ、圧縮していなければ 0)
interface Made { file: File; info: MetaInfo }   // 作った SVG と、その諸元

export const MetaImg = {
  // 覚えるのは新しい順に CACHE_MAX 件だけ (主表示・属性・写真台帳が同じファイルを続けて使う。Svgz と同じ)
  cache: new Map<Blob, Promise<Made>>(),
  CACHE_MAX: 3,
  isName(name: string | null | undefined) { return /\.(emf|wmf|emz|wmz)$/i.test(String(name || '')); },   // メタファイルの名前か
  /* SVG と諸元を作る。結果は少しの数だけ覚える (失敗も) */
  make(file: File, remember = true): Promise<Made> {
    let p = MetaImg.cache.get(file);
    if (p) { MetaImg.cache.delete(file); MetaImg.cache.set(file, p); return p; }   // 新しい側へ並べ直す
    p = MetaImg._make(file);
    if (remember) {
      MetaImg.cache.set(file, p);
      for (const k of MetaImg.cache.keys()) { if (MetaImg.cache.size <= MetaImg.CACHE_MAX) break; MetaImg.cache.delete(k); }
      p.catch(e => ignored('読めない図の知らせは、待っている側 (主表示・属性) が出す', e));
    }
    return p;
  },
  async toSvg(file: File, remember = true): Promise<File> { return (await MetaImg.make(file, remember)).file; },   // <img> に出す SVG
  async info(file: File): Promise<MetaInfo> { return (await MetaImg.make(file)).info; },   // 諸元 (形式・大きさ・命令の数など)
  // 一覧の縮小画像は 1 件ずつ・覚えずに作る。stale: 順番が来たときにもう要らなければ AbortError で断る
  thumbTail: Promise.resolve() as Promise<unknown>,
  thumb(file: File, stale?: () => boolean): Promise<File> {
    const p = MetaImg.thumbTail.then(() => (stale && stale()) ? Promise.reject(new DOMException('', 'AbortError')) : MetaImg.toSvg(file, false));
    MetaImg.thumbTail = p.then(() => {}, () => {});
    return p;
  },
  async _make(file: File): Promise<Made> {
    if (file.size > METAFILE_FILE_BYTES) throw new UserError('ファイルが ' + mbText(METAFILE_FILE_BYTES) + ' を超えるため開きません。');
    let b = new Uint8Array(await file.arrayBuffer()), packed = 0;
    if (b[0] === 0x1f && b[1] === 0x8b) { b = await gunzip(new Blob([b]), METAFILE_FILE_BYTES) as Uint8Array<ArrayBuffer>; packed = b.length; }
    const r = playMetafile(b);
    if (!r) throw new FormatError('EMF・WMF の中身ではないか、描く命令がありません。');
    const { svg, ...info } = r;
    const name = String(file.name || 'image.emf').replace(/\.[^.]*$/, '') + '.svg';
    return { file: new File([svg as Uint8Array<ArrayBuffer>], name, { type: 'image/svg+xml', lastModified: file.lastModified || Date.now() }), info: { ...info, packed } };
  }
};
