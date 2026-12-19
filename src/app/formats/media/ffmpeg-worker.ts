// =================================================================================================
// 【追加 0.11001】FFmpeg の部品で動画を MP4 に詰め替える Worker (formats/media/ffmpeg.ts が起こす)。
//   ・受け取り {id, mod (本体が組み立てた FFmpeg の部品), file: Blob, from: 'ts' | 'mp4', playable}
//   ・返し {id, type: 'progress', f} を何回か、最後に {id, type: 'done', blob, notes} か {id, type: 'error', kind, message}
//   ・ファイルは FileReaderSync で読みたい所だけを同期に読む (メモリーに全部を持たない)。中止は本体が Worker ごと止める
// =================================================================================================
import { ffRemux, FfRemuxError, type Playable } from './ffmpeg-remux';

// FileReaderSync は Worker だけにある (TypeScript の dom の型に無い)
declare const FileReaderSync: { new(): { readAsArrayBuffer(b: Blob): ArrayBuffer } };
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
self.onmessage = async (e: MessageEvent) => {
  const { id, mod, file, from, playable } = e.data as { id: number; mod: WebAssembly.Module; file: Blob; from: 'ts' | 'mp4'; playable: Playable };
  try {
    const fr = new FileReaderSync();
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
