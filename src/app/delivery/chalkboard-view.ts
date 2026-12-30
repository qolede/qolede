// 【追加 0.1070】小黒板の記入内容 (他の電子納品ビューアにある機能_1011 の C1、通しの実装計画の #49c) を属性パネルに出す。
//   ・電子小黒板で撮った写真 (JPEG・レイヤ化した SVG の写真レイヤ) の中の黒板の項目 (工事名・工種・種別・細別・撮影箇所・施工管理値など)
//     を「小黒板の記入内容」の段に出す。読み方は common/delivery/chalkboard (公開の見本写真から推定。公式の仕様書は見ていない)。
//   ・管理ファイル (PHOTO.XML) の同じ項目と違うものは ⚠ で並べる (両方に値があるときだけ)。簡易整合確認でも同じ見比べを成果品全体にする
//     (common/delivery/photo-check)。
//   ・作成ソフト独自の記録 (蔵衛門の黒板の欄など) は、項目名の付いたものだけ後ろに添える。
//   ・写真は外へ送らない。JPEG は頭 (SOS まで、最大 CHALKBOARD_HEAD_BYTES) だけ読む。
import { boardDiffs, boardFromJpeg, measureText } from '../../common/delivery/chalkboard';
import type { Board } from '../../common/delivery/chalkboard';
import { escapeHtml } from '../../common/text/html';
import { devLog } from '../../common/ignore';
import { CHALKBOARD_HEAD_BYTES, PHOTO_AUTH_BYTES } from '../../common/limits';
import type { FileRec } from '../base/file-rec';
import { Svgz } from '../formats/image/svgz';
import { base64ToBytes } from '../../common/wasm/base64';   // 【追加 0.1241】

// 属性パネルの 1 行 (shell/file-info の FileInfo.row と同じ形。file-info がこの部品を呼ぶので、回り込まないように自前で)
const row = (k: string, v: string) => v ? `<div class="attr-row"><span class="attr-tag">${escapeHtml(k)}</span> ${escapeHtml(v)}</div>` : '';
const b64 = base64ToBytes;   // 【変更 0.1241】

export const Chalkboard = {
  cache: new WeakMap<object, Board | null>(),
  /* 写真の中の黒板の項目 (無ければ null) */
  async read(file: File): Promise<Board | null> {
    if (Chalkboard.cache.has(file)) return Chalkboard.cache.get(file) as Board | null;
    let b: Board | null = null;
    try {
      const z = Svgz.isName(file.name) || (/\.svg$/i.test(file.name || '') && await Svgz.sniffGzip(file));
      if (z || /\.svg$/i.test(file.name || '')) {
        if (file.size <= PHOTO_AUTH_BYTES) {
          const text = await (z ? await Svgz.toSvg(file, false) : file).text();
          // 写真レイヤ (dcp_org_img) の最初の埋め込み JPEG。頭だけ base64 を解く
          const at = text.search(/\bid\s*=\s*["']dcp_org_img["']/);
          const m = at < 0 ? null : /data:image\/jpe?g;base64,([A-Za-z0-9+/=\s]+)/.exec(text.slice(at, at + 4096 + CHALKBOARD_HEAD_BYTES * 2));
          if (m) {
            const data = m[1].replace(/\s+/g, '');
            b = boardFromJpeg(b64(data.slice(0, Math.floor(Math.min(data.length, CHALKBOARD_HEAD_BYTES * 4 / 3) / 4) * 4)));
          }
        }
      } else b = boardFromJpeg(new Uint8Array(await file.slice(0, CHALKBOARD_HEAD_BYTES).arrayBuffer()));
    } catch (e) { devLog('Chalkboard.read', e); b = null; }
    Chalkboard.cache.set(file, b);
    return b;
  },
  /* 属性パネルの段 (黒板の記録の無い写真では空) */
  async html(fileData: FileRec): Promise<string> {
    if (!fileData || !fileData.file || !/\.(jpe?g|jpe|svgz?)$/i.test(fileData.name)) return '';
    const b = await Chalkboard.read(fileData.file as unknown as File);
    if (!b) return '';
    let h = '<div class="attr-row attr-header">小黒板の記入内容 (写真の中の電子小黒板の情報)</div>';
    const fields = fileData.fields || [];
    const xml = (n: string) => { const f = fields.find(x => x[0] === n); return f ? f[1] : ''; };   // XML の項目の値を名前で引く (無ければ空)
    for (const d of boardDiffs(b.terms, xml)) {
      h += `<div class="attr-row attr-warn"><span class="attr-tag">${escapeHtml(d.name)}</span> ⚠ 管理ファイルと違います (小黒板「${escapeHtml(d.board)}」・管理ファイル「${escapeHtml(d.xml)}」)</div>`;
    }
    for (const [k, v] of b.items) h += row(k, v);
    b.measures.forEach((m, i) => { h += row('施工管理値' + (b.measures.length > 1 ? ' ' + (i + 1) : '') + (m.name ? ' ' + m.name : ''), measureText(m)); });
    if (b.vendor.length) {
      h += '<div class="attr-row attr-header">小黒板の欄 (' + escapeHtml(b.vendorName) + ' の独自の記録)</div>';
      for (const [k, v] of b.vendor) h += row(k, v);
    }
    h += row('この読み取りについて', '小黒板の情報の格納の形は公開の見本写真から推定したものです (公式の仕様書と照らし合わせていません)。写真は外へ送らず手元で読んでいます。');
    return h;
  }
};
