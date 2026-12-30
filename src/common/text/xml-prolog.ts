// 【追加 0.1911】XML の前置き (BOM・<?xml … ?> などの処理命令・注釈・<!DOCTYPE …>・空白) を飛ばす小さな部品。ほかの分野を import しない。
// 管理ファイル・写真管理ファイルの読み (common/delivery/spec-check・delivery-diff・delivery-geo・photo-check) が、同じ 3 つの置き換え
//   .replace(/^﻿/, '').replace(/<\?xml[^?]*\?>/, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/i, '')
// をそれぞれ書いていた所を集めた (35 回目のレビュー RF1)。この DOCTYPE の正規表現は、閉じていない「<!DOCTYPE」が続く壊れた文字で
// 読み戻りが文字数の 3 乗になり、2 万字で 150 秒止まった (recheck で見つけ、Node で測った)。ここでは先頭から 1 度だけ読む。
// DOMParser に渡す前に前置きを外すのは、宣言の encoding (文字にした後なので要らない)・外の DTD (読まない) で失敗させないため。

const isSpace = (c: number) => c === 0x20 || c === 0x09 || c === 0x0A || c === 0x0D;   // XML の空白か

/* 前置きの終わり (最初の要素の「<」の位置か、前置きが閉じていなければそこ)。DOCTYPE の内部サブセット [ … ] も飛ばす */
export function xmlPrologEnd(text: string): number {
  let i = text.charCodeAt(0) === 0xFEFF ? 1 : 0;
  for (;;) {
    while (i < text.length && isSpace(text.charCodeAt(i))) i++;
    if (text.startsWith('<?', i)) {
      const e = text.indexOf('?>', i + 2);
      if (e < 0) return i;
      i = e + 2;
    } else if (text.startsWith('<!--', i)) {
      const e = text.indexOf('-->', i + 4);
      if (e < 0) return i;
      i = e + 3;
    } else if (text.slice(i, i + 9).toUpperCase() === '<!DOCTYPE') {
      const gt = text.indexOf('>', i + 9), sq = text.indexOf('[', i + 9);
      let e = gt;
      if (sq >= 0 && (gt < 0 || sq < gt)) {   // 内部サブセット: ] の後の > まで
        const close = text.indexOf(']', sq + 1);
        e = close < 0 ? -1 : text.indexOf('>', close + 1);
      }
      if (e < 0) return i;
      i = e + 1;
    } else return i;
  }
}

/* DOMParser に渡す形: 前置きを外し、dropDefaultNs なら既定の名前空間 (xmlns="…") も外す (要素を名前だけで探すため)。
 *  前置きの改行は残す (簡易整合確認が出す「XML の書き方に誤りがあります (… line 12 …)」の行の番号を、元のファイルと合わせる) */
export function bareXml(text: string, dropDefaultNs: boolean): string {
  const s = String(text || ''), end = xmlPrologEnd(s);
  const body = s.slice(0, end).replace(/[^\n]+/g, '') + s.slice(end);
  return dropDefaultNs ? body.replace(/\bxmlns="[^"]*"/g, '') : body;
}
