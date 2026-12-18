// 【追加 0.9462】0.9461 までの 1 ページ目の大きさ (src/app/formats/pdf/pdf-facts.ts の PdfFacts.pageSizeOf。正規表現で探していた) を凍結したもの。
// rust/kernels の pdf_facts.rs (pdf_page_size) を使う今の版と同じ結果かを wasm-kernels-9461.test.ts が比べる。
export function pageSizeOf(s: string): { w: number; h: number } | null {
    type Rect = [number, number, number, number];
    // 【修正 0.939】数は PDF の書き方 (整数・実数、先頭の + と -、「.5」「4.」) をどれも読む (938-01)。0.938 は - だけを許したので、
    // 「+320」のような値のある /CropBox を読み落とし、/MediaBox の大きさで幅・高さの選び方を決めた。直書きの配列と参照先の配列で同じ式を使う
    // 【修正 0.948】整数の部分と小数の部分の分け方が 1 通りになるように書く。0.946 までは \d+\.?\d* で、長い数字の並び (n 桁) を
    // n 通りに分けて試し、細工した PDF (/MediaBox [ の後ろに数字を 200 万字) で数十分止まった
    const NUM = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))';
    const NUM4 = '\\[\\s*' + NUM + '\\s+' + NUM + '\\s+' + NUM + '\\s+' + NUM + '\\s*\\]';
    const rect = (a: string[]): Rect | null => {
      const v = a.map(Number);
      if (!v.every(isFinite)) return null;
      return [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])];
    };
    // 辞書 t の key (MediaBox・CropBox) の四角。直書きの配列か、配列だけを持つオブジェクトへの参照
    const rectOf = (t: string, key: string): Rect | null => {
      const m = new RegExp('/' + key + '(?![a-zA-Z])\\s*(?:' + NUM4 + '|(\\d+)\\s+(\\d+)\\s+R)').exec(t);
      if (!m) return null;
      if (m[1] !== undefined) return rect([m[1], m[2], m[3], m[4]]);
      const o = objOf(m[5], m[6]);
      const a = o ? new RegExp('obj\\s*' + NUM4).exec(o) : null;
      return a ? rect([a[1], a[2], a[3], a[4]]) : null;
    };
    const sizeOf = (media: Rect | null, crop: Rect | null): { w: number; h: number } | null => {
      let r = media;
      if (media && crop) {
        const c: Rect = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])];
        if (c[2] > c[0] && c[3] > c[1]) r = c;
      }
      if (!r) return null;
      const w = r[2] - r[0], h = r[3] - r[1];
      return w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h) ? { w, h } : null;
    };
    const own = (o: string) => o.replace(/\/Kids\s*\[[^\]]*\]/, '');   // 子の /Kids の配列を除いた、自分の辞書の値
    const rotOf = (t: string) => { const r = /\/Rotate\s+(-?\d+)/.exec(t); return r ? ((+r[1] % 360) + 360) % 360 : null; };
    // 番号 n・世代 g のオブジェクトの中身 (obj から endobj まで)。追記で同じ番号が何度も出るときは、後ろ (新しい方) を使う
    const objOf = (n: string, g: string) => {
      const re = new RegExp('(?:^|[^0-9])' + n + '\\s+' + g + '\\s+obj\\b', 'g');
      let at = -1;
      for (const m of s.matchAll(re)) at = m.index;
      if (at < 0) return null;
      const end = s.indexOf('endobj', at);
      return s.slice(at, end >= 0 ? end : at + 65536);
    };
    // 辞書の中で key が指す参照 (n g R) の最初のもの
    const refOf = (t: string, key: string) => {
      const m = new RegExp('/' + key + '\\s*(\\[\\s*)?(\\d+)\\s+(\\d+)\\s+R').exec(t);
      return m ? [m[2], m[3]] as [string, string] : null;
    };
    // 辞書の字が /Type /name か (名前の続きの字は除く)
    const isType = (t: string, name: string) => new RegExp('/Type\\s*/' + name + '(?![a-zA-Z])').test(t);
    const shape = (size: { w: number; h: number } | null, rot: number | null) =>
      !size ? null : rot === 90 || rot === 270 ? { w: size.h, h: size.w } : size;
    // ページの木の根 (/Pages) を探す: 末尾の /Root (trailer か xref ストリームの辞書) の /Pages、無ければ /Type /Catalog の /Pages
    let rootRef: [string, string] | null = null;
    { const re = /\/Root\s+(\d+)\s+(\d+)\s+R/g; for (const m of s.matchAll(re)) rootRef = [m[1], m[2]]; }
    let catalog = rootRef ? objOf(rootRef[0], rootRef[1]) : null;
    if (!catalog) { const c = /\/Type\s*\/Catalog(?![a-zA-Z])/.exec(s); if (c) { const st = s.lastIndexOf('obj', c.index); const en = s.indexOf('endobj', c.index); catalog = s.slice(st >= 0 ? st : c.index, en >= 0 ? en : c.index + 4096); } }
    const pagesRef = catalog ? refOf(catalog, 'Pages') : null;
    if (pagesRef) {
      // 根から /Kids の先頭をたどる。/MediaBox・/Rotate は下の段にあれば上書き (受け継ぎ)。輪や深すぎる木は諦める
      let ref: [string, string] | null = pagesRef, media: Rect | null = null, crop: Rect | null = null, rot: number | null = null;
      for (let depth = 0; ref && depth < 64; depth++) {
        const o = objOf(ref[0], ref[1]);
        if (!o) return null;   // 圧縮された部分か、読んでいない所にある
        // 子の /Kids の配列より前の部分 (自分の辞書の値) から /MediaBox・/CropBox・/Rotate を読む
        const d = own(o);
        media = rectOf(d, 'MediaBox') || media;
        crop = rectOf(d, 'CropBox') || crop;
        const r = rotOf(o); if (r !== null) rot = r;
        if (isType(o, 'Page')) return shape(sizeOf(media, crop), rot);
        if (!isType(o, 'Pages')) return null;
        ref = refOf(o, 'Kids');
      }
      return null;
    }
    // 木が見つからないとき (断片だけのとき): ページが 1 つだけなら、そのページと親から読む
    const pages = s.match(/\/Type\s*\/Page(?![a-zA-Z])/g);
    if (!pages || pages.length !== 1) return null;
    const page = /\/Type\s*\/Page(?![a-zA-Z])/.exec(s)!;
    const start = s.lastIndexOf('obj', page.index), end = s.indexOf('endobj', page.index);
    let obj: string | null = s.slice(start >= 0 ? start : page.index, end >= 0 ? end : page.index + 4096);
    let media: Rect | null = null, crop: Rect | null = null, rot: number | null = null;
    for (let depth = 0; obj && depth < 64; depth++) {
      const d = own(obj);
      if (!media) media = rectOf(d, 'MediaBox');
      if (!crop) crop = rectOf(d, 'CropBox');
      if (rot === null) rot = rotOf(obj);
      if (media && crop && rot !== null) break;
      const p = refOf(obj, 'Parent');
      obj = p ? objOf(p[0], p[1]) : null;
    }
    return shape(sizeOf(media || rectOf(s, 'MediaBox'), crop), rot);
  }
