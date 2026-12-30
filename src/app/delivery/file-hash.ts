// 【追加 0.841】ファイルの SHA-256 (改良案 V3。同一性の確認)。ファイル情報の「サイズ」の下の行に、裏で計算して差し込む。
// 計算はブラウザの Web Crypto (crypto.subtle.digest)。同梱の部品は増やさない。外へは何も送らない。
// 結果はこの閲覧の間だけ覚える (同じファイルを開き直しても計算し直さない)。同じ中身のファイルを開いていれば、その名前も出す。
// 大きなファイルは読み込みの進み具合を出す。0.897 までは HASH_MAX_BYTES を超えるものを計算しなかった (丸ごと読むので)。
// 【変更 0.898】今は HASH_MAX_BYTES を超えるものも計算する。Web Crypto は丸ごとのデータしか受け取らないので、そこから先は
// 同梱の WASM (rust/sha256、id="qd-sha256-pack") で流し読みにする。メモリは読み込みの塊の分しか使わない。
// HASH_MAX_BYTES までは今までどおり Web Crypto (そのほうが速い。この分は同梱の部品を使わない)。
// 【変更 0.1631】流し読みの部品は計算の芯 (rust/kernels、id="qd-kernels-pack") の sha256_*。0.1630 までは別の部品 qd-sha256-pack だった。
import { ignored } from '../../common/ignore';
import { HASH_MAX_BYTES, HASH_PROGRESS_BYTES } from '../../common/limits';
import { readWhole, streamBytes } from '../../common/reader-context';   // 【追加 0.1632】【変更 0.1791】readWhole
import { sha256Stream } from '../../common/wasm/sha256-wasm';
import type { Sha256Stream } from '../../common/wasm/sha256-wasm';
import { fileOf } from '../base/file-rec';
import type { FileRec } from '../base/file-rec';

export const FileHash = {
  // 【追加 0.898】流し読みの部品。初めて大きなファイルを計算するときに起こす
  // 【変更 0.1631】計算の芯 (kernels) を自分用に起こす。起こすのは同期 (組み立て済みの部品から作る)。失敗したら覚えず、次の頼みでやり直す
  wasm: null as Sha256Stream | null,
  stream() {   // SHA-256 の部品 (初めて使うときに起こす)
    return FileHash.wasm ??= sha256Stream();
  },
  /* 【追加 0.898】少しずつ読みながら計算する (HASH_MAX_BYTES を超えるファイル) */
  async streamDigest(file: Blob, progress: (p: number) => void, stopped: () => boolean) {
    const h = FileHash.stream();
    h.reset();
    let at = 0, last = -1;
    // 【変更 0.1632】片ずつ読む繰り返しは common/reader-context の streamBytes (0.1631 までは同じ繰り返しをここに書いていた)
    const ok = await streamBytes(file, value => {
      h.update(value);
      at += value.length;
      const p = Math.floor(at * 100 / Math.max(1, file.size));
      if (p !== last) { last = p; progress(p); }
    }, { after: () => !stopped() });
    if (!ok) throw FileHash.quit();
    return h.hex();
  },
  cache: new WeakMap<Blob, string>(),
  pending: new WeakMap<Blob, Promise<string>>(),
  names: new Map<string, Set<string>>(),   // SHA-256 → それを持つファイルの格納パス (この閲覧で計算したものだけ)
  available() { return !!(globalThis.crypto && crypto.subtle && typeof crypto.subtle.digest === 'function'); },
  // 【追加 0.873】いま計算している 1 件の取り消し。計算は 1 つずつにし、新しい頼みが来たら前のものをやめる。
  // 0.872 までは、別のファイルへ移っても読み込み (512 MB まで) を止めず、送るたびに読み込みと確保が並んで走った (0.848 のレビュー A6)
  current: null as null | { file: Blob; stop: () => void; alive: () => boolean; progress: (p: number) => void },
  // 丸ごと読む。大きいときは読んだ割合を知らせる。stopped が真になったら、読むのをやめて確保を捨てる (AbortError)
  /* 【追加 0.1632】やめたときの例外 (0.1631 までは read と streamDigest がそれぞれ作っていた) */
  quit: () => Object.assign(new Error('計算をやめました'), { name: 'AbortError' }),
  async read(file: Blob, progress: (p: number) => void, stopped: () => boolean = () => false) {   // ファイルを読んでハッシュ値を求める (大きければ少しずつ)
    if (file.size < HASH_PROGRESS_BYTES || typeof file.stream !== 'function') {
      const u8 = new Uint8Array(await file.arrayBuffer());
      if (stopped()) throw FileHash.quit();
      return u8;
    }
    let last = -1;
    // 【変更 0.1791】片ずつ読む繰り返しは common/reader-context の readWhole (図面の読み込みと同じ)。途中で止めたら確保はそこで捨てられる
    const u8 = await readWhole(file, at => {
      const p = Math.floor(at * 100 / file.size);
      if (p !== last) { last = p; progress(p); }
    }, stopped);
    if (!u8) throw FileHash.quit();
    return u8;
  },
  // alive: 頼んだ側がまだ結果を待っているか (偽になったら読み込みをやめる)。やめたときは AbortError で断る
  async digest(file: Blob, progress: (p: number) => void, alive: () => boolean = () => true) {
    const done = FileHash.cache.get(file);
    if (done) return done;
    const waiting = FileHash.pending.get(file);
    if (waiting) {
      // 同じファイルの計算が続いているところへ戻ってきた: 待つ側 (行) を新しい方に替えて、同じ計算の結果を待つ
      if (FileHash.current && FileHash.current.file === file) { FileHash.current.alive = alive; FileHash.current.progress = progress; }
      return waiting;
    }
    // 【追加 0.873】前の計算 (別のファイル) が残っていれば、やめさせる
    if (FileHash.current) FileHash.current.stop();
    let stop = false;
    const me = { file, stop: () => { stop = true; FileHash.pending.delete(file); }, alive, progress };
    FileHash.current = me;
    const p = (async () => {
      // 【変更 0.898】HASH_MAX_BYTES を超えるものは流し読み (WASM)
      if (file.size > HASH_MAX_BYTES) {
        const hex = await FileHash.streamDigest(file, n => me.progress(n), () => stop || !me.alive());
        FileHash.cache.set(file, hex);
        return hex;
      }
      const u8 = await FileHash.read(file, n => me.progress(n), () => stop || !me.alive());
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', u8 as unknown as ArrayBuffer));
      let s = '';
      for (let i = 0; i < h.length; i++) s += (h[i] < 16 ? '0' : '') + h[i].toString(16);
      FileHash.cache.set(file, s);
      return s;
    })();
    FileHash.pending.set(file, p);
    try { return await p; } finally {
      if (FileHash.pending.get(file) === p) FileHash.pending.delete(file);
      if (FileHash.current === me) FileHash.current = null;
    }
  },
  // ファイル情報の行 (FileInfo.html が置いた .attr-hash) を埋める。alive が偽になったら (別のファイルに移ったら) 書かない
  attach(attrEl: HTMLElement, fd: FileRec, alive: () => boolean) {
    const row = attrEl.querySelector<HTMLElement>('.attr-hash');
    if (!row || !fd.file) return;
    const v = row.querySelector<HTMLElement>('.attr-hash-v') || row;
    const file = fileOf(fd);
    // 【変更 0.898】HASH_MAX_BYTES を超えるものは流し読み (WASM) で計算するので、Web Crypto が無くても計算できる
    if (file.size <= HASH_MAX_BYTES && !FileHash.available()) { v.textContent = '計算できません (このブラウザでは Web Crypto が使えません)'; return; }
    // 【追加 0.2121】大きなファイル (HASH_PROGRESS_BYTES 以上) は、属性の欄が閉じている間は計算しない。欄を開いたら計算を始める。
    //   0.2120 までは欄を閉じていても開くたびに丸ごと読んで計算し、PC の Edge で 343 MB の TIFF に本体で約 1.6 秒かかっていた
    //   (表示しない大きさの TIFF でも。43 回目のレビュー)。小さなファイルは今までどおりすぐ計算する (同じ中身の名前を出すため)
    if (!FileHash.cache.has(file) && file.size >= HASH_PROGRESS_BYTES && !attrEl.classList.contains('show')) {
      v.textContent = '属性の欄を開いたときに計算します';
      const mo = new MutationObserver(() => {
        if (!alive() || !row.isConnected) { mo.disconnect(); return; }
        if (!attrEl.classList.contains('show')) return;
        mo.disconnect();
        FileHash.attach(attrEl, fd, alive);
      });
      mo.observe(attrEl, { attributes: true, attributeFilter: ['class'] });
      return;
    }
    if (!FileHash.cache.has(file)) v.textContent = '計算しています…';
    void (async () => {   // 【変更 0.1247】.then を await に (J7)
    try {
      const hex = await FileHash.digest(file, p => { if (alive() && row.isConnected) v.textContent = '計算しています… ' + p + '%'; }, () => alive() && row.isConnected);
      const path = String((fd.file && fd.file.customPath) || fd.name);
      let set = FileHash.names.get(hex);
      if (!set) FileHash.names.set(hex, set = new Set());
      set.add(path);
      if (!alive() || !row.isConnected) return;
      FileHash.fill(v, hex, Array.from(set).filter(x => x !== path));
    } catch (e: any) { if (e && e.name === 'AbortError') return; if (alive() && row.isConnected) v.textContent = '計算できませんでした (' + (e && e.message ? e.message : String(e)) + ')'; }
    })();
  },
  // ハッシュ値の欄 (値・写すボタン・同じ中身のファイル) を書く
  fill(v: HTMLElement, hex: string, same: string[]) {
    v.textContent = '';
    const code = document.createElement('code');
    code.className = 'attr-hash-hex';
    code.textContent = hex;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'attr-hash-btn';
    copy.textContent = 'コピー';
    copy.title = 'SHA-256 の値をクリップボードへ写す';
    copy.addEventListener('click', () => {
      const ok = () => { copy.textContent = '写しました'; setTimeout(() => { copy.textContent = 'コピー'; }, 1500); };   // 写せたことをボタンの文字で 1.5 秒だけ知らせる
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(hex).then(ok, () => FileHash.select(code));
      else FileHash.select(code);
    });
    const cmp = document.createElement('input');
    cmp.type = 'text';
    cmp.className = 'attr-hash-cmp';
    cmp.placeholder = '比べる値を貼り付け';
    cmp.setAttribute('aria-label', '比べる SHA-256 の値');
    cmp.spellcheck = false;
    const res = document.createElement('span');
    res.className = 'attr-hash-res';
    res.setAttribute('role', 'status');
    cmp.addEventListener('input', () => {
      const t = cmp.value.trim().toLowerCase().replace(/[^0-9a-f]/g, '');
      res.classList.remove('ok', 'ng');
      if (!t) { res.textContent = ''; return; }
      const hit = t === hex;
      res.textContent = hit ? '✓ 一致' : (t.length === 64 ? '✗ 不一致' : '✗ 64 桁の 16 進数ではありません');
      res.classList.add(hit ? 'ok' : 'ng');
    });
    cmp.addEventListener('keydown', e => e.stopPropagation());   // 打った文字を閲覧のキー操作に渡さない
    v.append(code, ' ', copy, document.createElement('br'), cmp, ' ', res);
    if (same.length) {
      const s = document.createElement('div');
      s.className = 'attr-hash-same';
      s.textContent = '同じ中身のファイル (この閲覧で開いたもの): ' + same.join('、');
      v.appendChild(s);
    }
  },
  select(el: HTMLElement) {   // 要素の字を選んだ状態にする
    try {
      const r = document.createRange();
      r.selectNodeContents(el);
      const sel = window.getSelection();
      if (sel) { sel.removeAllRanges(); sel.addRange(r); }
    } catch (e) { ignored('選べなくても値は見える', e); }
  }
};
