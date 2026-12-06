// 【追加 0.841】ファイルの SHA-256 (改良案 V3。同一性の確認)。ファイル情報の「サイズ」の下の行に、裏で計算して差し込む。
// 計算はブラウザの Web Crypto (crypto.subtle.digest)。同梱の部品は増やさない。外へは何も送らない。
// 結果はこの閲覧の間だけ覚える (同じファイルを開き直しても計算し直さない)。同じ中身のファイルを開いていれば、その名前も出す。
// 大きなファイルは読み込みの進み具合を出す。HASH_MAX_BYTES を超えるものは計算しない (丸ごと読むので)。
// 【変更 0.898】HASH_MAX_BYTES を超えるものも計算する。Web Crypto は丸ごとのデータしか受け取らないので、そこから先は
// 同梱の WASM (rust/sha256、id="qd-sha256-pack") で流し読みにする。メモリは読み込みの塊の分しか使わない。
// HASH_MAX_BYTES までは今までどおり Web Crypto (そのほうが速い)。
import { ignored } from '../../common/ignore';
import { HASH_MAX_BYTES, HASH_PROGRESS_BYTES } from '../../common/limits';
import { sha256FromPack } from '../../common/sha256-wasm';
import type { Sha256Stream } from '../../common/sha256-wasm';
import { packText } from '../formats/cad/cad-worker-pool';
import { fileOf } from '../base/file-rec';
import type { FileRec } from '../base/file-rec';

export const FileHash = {
  // 【追加 0.898】流し読みの部品。初めて大きなファイルを計算するときに起こす
  wasm: null as Promise<Sha256Stream> | null,
  stream() {
    if (!FileHash.wasm) {
      const el = document.getElementById('qd-sha256-pack');
      const pack = el ? packText(el.textContent) : '';
      FileHash.wasm = pack ? sha256FromPack(pack) : Promise.reject(new Error('流し読みの部品が見つかりません'));
      FileHash.wasm.catch(() => { FileHash.wasm = null; });   // 失敗したら次の頼みでやり直す
    }
    return FileHash.wasm;
  },
  /** 【追加 0.898】少しずつ読みながら計算する (HASH_MAX_BYTES を超えるファイル) */
  async streamDigest(file: Blob, progress: (p: number) => void, stopped: () => boolean) {
    const h = await FileHash.stream();
    h.reset();
    const reader = file.stream().getReader();
    let at = 0, last = -1;
    for (;;) {
      const { done, value } = await reader.read();
      if (stopped()) {
        try { await reader.cancel(); } catch (e) { ignored('取り消しの失敗は次の計算に影響しない', e); }
        throw Object.assign(new Error('計算をやめました'), { name: 'AbortError' });
      }
      if (done) break;
      h.update(value);
      at += value.length;
      const p = Math.floor(at * 100 / Math.max(1, file.size));
      if (p !== last) { last = p; progress(p); }
    }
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
  async read(file: Blob, progress: (p: number) => void, stopped: () => boolean = () => false) {
    const quit = () => Object.assign(new Error('計算をやめました'), { name: 'AbortError' });
    if (file.size < HASH_PROGRESS_BYTES || typeof file.stream !== 'function') {
      const u8 = new Uint8Array(await file.arrayBuffer());
      if (stopped()) throw quit();
      return u8;
    }
    let out: Uint8Array | null = new Uint8Array(file.size);
    const reader = file.stream().getReader();
    let at = 0, last = -1;
    for (;;) {
      const { done, value } = await reader.read();
      if (stopped()) {
        out = null;
        try { await reader.cancel(); } catch (e) { ignored('取り消しの失敗は次の計算に影響しない', e); }
        throw quit();
      }
      if (done) break;
      if (at + value.length > out.length) throw new Error('読んだ大きさが合いません');
      out.set(value, at);
      at += value.length;
      const p = Math.floor(at * 100 / out.length);
      if (p !== last) { last = p; progress(p); }
    }
    return at === out.length ? out : out.subarray(0, at);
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
      const ok = () => { copy.textContent = '写しました'; setTimeout(() => { copy.textContent = 'コピー'; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(hex).then(ok, () => FileHash.select(code));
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
  select(el: HTMLElement) {
    try {
      const r = document.createRange();
      r.selectNodeContents(el);
      const sel = window.getSelection();
      if (sel) { sel.removeAllRanges(); sel.addRange(r); }
    } catch (e) { ignored('選べなくても値は見える', e); }
  }
};
