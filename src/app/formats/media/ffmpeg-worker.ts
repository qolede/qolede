// =================================================================================================
// 【追加 0.10771】FFmpeg の部品で動画を MP4 に詰め替える Worker (formats/media/ffmpeg.ts が起こす)。
//   ・受け取り {id, mod (本体が組み立てた FFmpeg の部品), file: Blob, from: 'ts' | 'mp4', playable}。【追加 0.10772】probe: true なら方式を調べるだけ ({id, type: 'probe', info})
//   ・返し {id, type: 'progress', f} を何回か、最後に {id, type: 'done', blob, notes} か {id, type: 'error', kind, message}
//   ・ファイルは FileReaderSync で読みたい所だけを同期に読む (メモリーに全部を持たない)。中止は本体が Worker ごと止める
// =================================================================================================
import { ffProbe, ffRemux, FfRemuxError, type Playable } from './ffmpeg-remux';

// FileReaderSync は Worker だけにある (TypeScript の dom の型に無い)
declare const FileReaderSync: { new(): { readAsArrayBuffer(b: Blob): ArrayBuffer } };
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);   // 本体へ知らせる
self.onmessage = async (e: MessageEvent) => {
  const { id, mod, file, from, playable, probe } = e.data as { id: number; mod: WebAssembly.Module; file: Blob; from: 'ts' | 'mp4'; playable: Playable; probe?: boolean };
  try {
    const fr = new FileReaderSync();
    // 【追加 0.10772】入れ物と方式の名前だけを調べる (再生できない動画の案内。formats/media/avi の codecHint)
    if (probe) {
      post({ id, type: 'probe', info: await ffProbe(mod, file.size, (pos, n) => new Uint8Array(fr.readAsArrayBuffer(file.slice(pos, pos + n)))) });
      return;
    }
    let last = 0;
    const r = await ffRemux(mod, {
      size: file.size, from, playable,
      read: (pos, n) => new Uint8Array(fr.readAsArrayBuffer(file.slice(pos, pos + n))),
      progress: f => { const t = performance.now(); if (t - last > 100 || f >= 1) { last = t; post({ id, type: 'progress', f }); } return false; },
    });
    post({ id, type: 'done', blob: r.blob, notes: r.notes });
  } catch (err) {
    post({ id, type: 'error', kind: err instanceof FfRemuxError ? err.kind : 'other', message: String((err as Error)?.message || err) });
  }
};
