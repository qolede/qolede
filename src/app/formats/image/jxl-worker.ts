// =================================================================================================
// 【追加 0.2161】JPEG XL を復号する Worker (45 回目のレビュー)。本体は jxl-jxr.ts の decodeJxl。入口 src/entry/tiff-main.ts が window.QdJxlWorker に載せる。
//   ・受け取り {module: WebAssembly.Module (本体が展開して組み立てたもの。最初の 1 回だけ), buf: ArrayBuffer (手渡し)}
//   ・返し {ok: true, width, height, rgba (手渡し), alpha, gray} か {ok: false, kind: 'user' | 'format' | 'trap', message}
//   ・部品は 1 度起こして使い回す。中で止まったら (trap) 捨て、次の受け取りで起こし直す (本体の jxlPromise = null と同じ)
// =================================================================================================
import { FormatError, UserError, errorDetail } from '../../../common/errors';
import { jxlDecodeWith, JxlTrap, type JxlMod } from '../../../common/jxl-core';

let mod: WebAssembly.Module | null = null;
let inst: JxlMod | null = null;
const post = (m: unknown, t?: Transferable[]) => (self as unknown as Worker).postMessage(m, t || []);   // 本体へ知らせる
self.onmessage = async (e: MessageEvent) => {
  const d = e.data as { module?: WebAssembly.Module; buf: ArrayBuffer };
  if (d.module) mod = d.module;
  try {
    if (!inst) {
      if (!mod) throw new Error('JPEG XL の部品を受け取っていません');
      inst = (await WebAssembly.instantiate(mod)).exports as unknown as JxlMod;
    }
    const r = jxlDecodeWith(inst, new Uint8Array(d.buf));
    post({ ok: true, width: r.width, height: r.height, rgba: r.rgba, alpha: r.alpha, gray: r.gray }, [r.rgba.buffer]);
  } catch (err: any) {
    // 知らせの文は本体で同じ種類のエラーに作り直す (Worker から渡すと種類が消えるため)
    if (err instanceof UserError) post({ ok: false, kind: 'user', message: err.message });
    else if (err instanceof FormatError && !(err instanceof JxlTrap)) post({ ok: false, kind: 'format', message: err.message });
    else {
      inst = null;   // 部品の中で止まった・起こせなかった。次は起こし直す
      post({ ok: false, kind: 'trap', message: err instanceof JxlTrap ? err.message : 'JPEG XL を復号できません (' + errorDetail(err, 120) + ')。' });
    }
  }
};
