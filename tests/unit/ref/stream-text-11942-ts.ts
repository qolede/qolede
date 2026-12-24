// 【試験のため 0.11942】0.11941 までの src/common/reader-context.ts の streamText (文字の点群の読みを rust/kernels の pts_lines.rs に移し、本体では使わなくなった)
import { streamBytes, type ReaderContext } from '../../../src/common/reader-context';

/**
 * 【追加 0.570】UTF-8 の文字として流して読む (点群の文字の形式)。onText は読み終えた位置を返す。残りは次の回に回す。
 * skip は先頭から飛ばすバイトの数。回ごとに alive を見て、進み具合を出して、譲る。
 * 最後に残った文字を返す。中断なら null。
 * 【変更 0.689】skip を文字の数でなくバイトの数にし、最初の片より長くても次の片へ持ち越す。0.680 までは UTF-8 にした後の文字の数で
 * 飛ばしていたので、見出しに日本語のコメントがあると本文の先頭を余分に捨て、先頭の点の座標が変わった (0.653 のレビューの X21)。
 * 見出しが最初の片より長いと、飛ばす残りを持ち越さず点を読めなかった (0.680 のレビューの PLY ストリーム分割)
 */
export async function streamText(file: Blob, ctx: ReaderContext, o: { skip?: number; onText: (text: string) => number; info: () => string; stop?: () => boolean }): Promise<string | null> {
  const td = new TextDecoder('utf-8');
  let rest = '', done = 0, skip = o.skip || 0;
  const ok = await streamBytes(file, async value => {
    done += value.length;
    if (skip > 0) {
      if (value.length <= skip) { skip -= value.length; return; }
      value = value.subarray(skip);
      skip = 0;
    }
    let text = rest + td.decode(value, { stream: true });
    rest = text.slice(o.onText(text));
    ctx.progress(Math.min(1, done / file.size), o.info());
    await ctx.yield();
    if (o.stop && o.stop()) return 'stop';
  }, { before: () => ctx.alive() });
  return ok ? rest : null;
}
