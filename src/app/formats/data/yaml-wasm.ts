// 【追加 0.9931】YAML を読む (rust/kernels の yaml.rs)。0.9925 までは同梱の js-yaml 5.6.0 の loadAll と Core Schema だった。
// 字句・構文は saphyr-parser、値の決め方 (null・真偽・整数・実数・字、明示のタグ、鍵の字、同じ鍵、別名、入れ子の上限) は
// yaml.rs が js-yaml と同じに決める。ここは並びから JS の値を組み立てるだけ (入れ物の別名は同じ物を指し、循環も作る)。
// 並びの意味は yaml.rs の頭の注釈。移す前の js-yaml の読み方との突き合わせは tests/unit/wasm-kernels-9931-yaml.test.ts。
import { kernelsText, withKernels } from '../../../common/wasm/kernels';

/* 読めないときに投げる (行・桁は 0 から数える。js-yaml の mark と同じ) */
export class YamlError extends Error {
  readonly line: number;
  readonly column: number;
  constructor(message: string, line: number, column: number) { super(message); this.name = 'YamlError'; this.line = line; this.column = column; }
}

/*
 * YAML の文書をすべて読む (js-yaml の loadAll と同じ値)。bigNum は安全な整数の外の 10 進の整数を字面のまま包む物を作る。
 * 読めなければ YamlError を投げる
 */
export function yamlLoadAll(text: string, bigNum: (raw: string) => unknown): unknown[] {
  const src = new TextEncoder().encode(text);
  return withKernels((k, put) => {
    const at = put(src);
    const st = k.yaml_read(at.ptr, at.len);
    const f = new Float64Array(k.memory.buffer, k.f64_ptr() >>> 0, k.f64_len() >>> 0).slice();
    const T = kernelsText(k);
    k.f64_free(); k.text_free();
    if (st) throw new YamlError(T(0, Number.MAX_SAFE_INTEGER), f[0] ?? 0, f[1] ?? 0);
    const docs: unknown[] = [];
    const ids: unknown[] = [];
    let i = 0;
    // 値を 1 つ組み立てる (入れ子は積みで。100 段までなので呼び直しでよい)
    const val = (): unknown => {
      const op = f[i++];
      switch (op) {
        case 0: return null;
        case 1: return true;
        case 2: return false;
        case 3: return f[i++];
        case 4: { const s = T(f[i], f[i + 1]); i += 2; return s; }
        case 5: { const s = T(f[i], f[i + 1]); i += 2; return bigNum(s); }
        case 9: return ids[f[i++]];
        case 6: {
          const id = f[i++], a: unknown[] = [];
          if (id >= 0) ids[id] = a;
          while (f[i] !== 8) a.push(val());
          i++;
          return a;
        }
        case 7: {
          const id = f[i++], o: Record<string, unknown> = {};
          if (id >= 0) ids[id] = o;
          while (f[i] !== 8) {
            i++;   // 10 (鍵)
            const key = T(f[i], f[i + 1]);
            i += 2;
            const v = val();
            // js-yaml と同じく __proto__ も自分の鍵にする (プロトタイプを替えない)
            if (key === '__proto__') Object.defineProperty(o, key, { value: v, enumerable: true, configurable: true, writable: true });
            else o[key] = v;
          }
          i++;
          return o;
        }
        default: throw new Error('YAML の部品の並びが読めません (' + op + ')');
      }
    };
    while (i < f.length) { i++; ids.length = 0; docs.push(val()); }   // 11 (文書の始め)
    return docs;
  });
}
