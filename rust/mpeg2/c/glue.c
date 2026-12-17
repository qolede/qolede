/* 【追加 0.3461】libmpeg2 (GPL-2.0 以降) と JS の受け渡し。JS から呼ぶ所は src/app/formats/media/mpeg2.ts。
 * 映像: v_open() で始め、v_feed(p, n) で映像の基本ストリーム (PES の中身をつないだもの) を渡し、v_step() を 0 が返るまで呼ぶ。
 *   v_step(): 0 = データが足りない (次を v_feed する)、1 = 見せるコマができた (v_plane_* で読む)、2 = 系列の見出しを読んだ (v_width など)、
 *   -1 = 壊れている所を読み飛ばした。終わりは v_finish() (系列の終わりの符号を渡す。残った参照のコマが出る)。
 *   v_feed の中身はここで写して持つ (libmpeg2 は渡した所を指したまま読むので、JS の受け皿をすぐ放せるように)。
 * 音 (MPEG-1・2 Audio Layer II、MP2): 復号は pl_mpeg (MIT、../../mpeg1/c/plm.c) の plm_audio。a_open・a_push・a_decode。 */
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include <stdlib.h>
#include "mpeg2.h"

#define EXPORT(n) __attribute__((export_name(#n)))

static mpeg2dec_t *dec;   /* libmpeg2 の復号の状態と、その情報 (mpeg2_info) */
static const mpeg2_info_t *info;
static uint8_t *in; static size_t inCap;   /* v_feed で写した映像のデータとその置き場の大きさ */
static const mpeg2_fbuf_t *shown;   /* 見せるコマの画素とその見出し (v_step が 1 を返したとき) */
static const mpeg2_picture_t *shownPic;
static const mpeg2_sequence_t *seq;   /* 系列の見出し (大きさ・縦横比など) */

EXPORT(v_close) void v_close(void) {   /* 映像の復号を終えて放す (v_open の前にも呼ぶ) */
  if (dec) mpeg2_close(dec);
  dec = NULL; info = NULL; shown = NULL; shownPic = NULL; seq = NULL;
  if (in) free(in);
  in = NULL; inCap = 0;
}
EXPORT(v_open) int v_open(void) {   /* 映像の復号を始める。1 = できた */
  v_close();
  dec = mpeg2_init();
  if (!dec) return 0;
  info = mpeg2_info(dec);
  return 1;
}
EXPORT(v_feed) int v_feed(const uint8_t *p, size_t n) {   /* 映像の基本ストリームの続きを写して libmpeg2 に渡す。1 = 渡した */
  if (!dec || !n) return 0;
  if (n > inCap) {
    if (in) free(in);
    in = malloc(n); inCap = in ? n : 0;
    if (!in) return 0;
  }
  memcpy(in, p, n);
  mpeg2_buffer(dec, in, in + n);
  return 1;
}
static const uint8_t SEQ_END[4] = { 0, 0, 1, 0xB7 };   /* 系列の終わりの符号 (sequence_end_code) */
EXPORT(v_finish) void v_finish(void) { if (dec) v_feed(SEQ_END, 4); }
EXPORT(v_step) int v_step(void) {   /* libmpeg2 が止まるまで読み進める (戻り値は頭の説明のとおり) */
  if (!dec) return 0;
  for (;;) {
    mpeg2_state_t st = mpeg2_parse(dec);
    switch (st) {
      case STATE_BUFFER: return 0;
      case STATE_SEQUENCE: case STATE_SEQUENCE_MODIFIED: seq = info->sequence; return 2;   /* 系列の見出しが変わった */
      case STATE_SLICE: case STATE_END: case STATE_INVALID_END:   /* ピクチャを読み終えた (見せる順のコマがあれば返す。飛ばすコマは見せない) */
        if (info->display_fbuf && info->display_picture && info->sequence) {
          seq = info->sequence; shown = info->display_fbuf; shownPic = info->display_picture;
          if (!(shownPic->flags & PIC_FLAG_SKIP)) return 1;
        }
        if (st == STATE_INVALID_END) return -1;
        break;
      case STATE_INVALID: return -1;
      default: break;
    }
  }
}
EXPORT(v_width) int v_width(void) { return seq ? (int)seq->width : 0; }          /* 面の幅 (16 の倍数) */
EXPORT(v_height) int v_height(void) { return seq ? (int)seq->height : 0; }   /* 面の高さ (16 または 32 の倍数) */
EXPORT(v_picture_width) int v_picture_width(void) { return seq ? (int)seq->picture_width : 0; }   /* 見せる幅 */
EXPORT(v_picture_height) int v_picture_height(void) { return seq ? (int)seq->picture_height : 0; }   /* 見せる高さ */
EXPORT(v_chroma_width) int v_chroma_width(void) { return seq ? (int)seq->chroma_width : 0; }   /* 色差の面の幅 */
EXPORT(v_chroma_height) int v_chroma_height(void) { return seq ? (int)seq->chroma_height : 0; }   /* 色差の面の高さ */
EXPORT(v_pixel_width) int v_pixel_width(void) { return seq ? (int)seq->pixel_width : 0; }       /* 画素の縦横比 (横) */
EXPORT(v_pixel_height) int v_pixel_height(void) { return seq ? (int)seq->pixel_height : 0; }   /* 画素の縦横比 (縦) */
EXPORT(v_frame_period) int v_frame_period(void) { return seq ? (int)seq->frame_period : 0; }   /* 1 コマの長さ (27 MHz の数) */
EXPORT(v_seq_flags) int v_seq_flags(void) { return seq ? (int)seq->flags : 0; }   /* 系列の印 (プログレッシブなど) */
EXPORT(v_matrix) int v_matrix(void) { return seq ? seq->matrix_coefficients : 0; }   /* 色の変換の係数の番号 (1 = BT.709、5・6 = BT.601 など) */
EXPORT(v_fields) int v_fields(void) { return shownPic ? (int)shownPic->nb_fields : 2; }         /* 見せるコマの場の数 (2、繰り返しで 3) */
EXPORT(v_pic_flags) int v_pic_flags(void) { return shownPic ? (int)shownPic->flags : 0; }   /* コマの印 (コマの種類・飛ばすか など) */
EXPORT(v_plane) const uint8_t *v_plane(int k) { return shown ? shown->buf[k < 0 ? 0 : k > 2 ? 2 : k] : NULL; }   /* 0 = Y、1 = Cb、2 = Cr */

/* ---- 音 (MP2) ---- */
typedef struct plm_buffer_t plm_buffer_t;   /* pl_mpeg の音の部分の宣言 (../../mpeg1/c/plm.c で組む。pl_mpeg.h を読み込まずに使う形だけ) */
typedef struct plm_audio_t plm_audio_t;
typedef struct { double time; unsigned int count; float interleaved[1152 * 2]; } plm_samples_t;
plm_buffer_t *plm_buffer_create_with_capacity(size_t capacity);
size_t plm_buffer_write(plm_buffer_t *self, uint8_t *bytes, size_t length);
void plm_buffer_signal_end(plm_buffer_t *self);
plm_audio_t *plm_audio_create_with_buffer(plm_buffer_t *buffer, int destroy_when_done);
void plm_audio_destroy(plm_audio_t *self);
int plm_audio_has_header(plm_audio_t *self);
int plm_audio_get_samplerate(plm_audio_t *self);
plm_samples_t *plm_audio_decode(plm_audio_t *self);

static plm_audio_t *aud;   /* 音の復号の状態・受け皿・直前に復号した区切り */
static plm_buffer_t *abuf;
static plm_samples_t *smp;
EXPORT(a_close) void a_close(void) { if (aud) plm_audio_destroy(aud); aud = NULL; abuf = NULL; smp = NULL; }   /* 受け皿も一緒に放す */
EXPORT(a_open) int a_open(void) {   /* 音の復号を始める (受け皿は 256 KB から)。1 = できた */
  a_close();
  abuf = plm_buffer_create_with_capacity(256 * 1024);
  if (!abuf) return 0;
  aud = plm_audio_create_with_buffer(abuf, 1);
  if (!aud) { abuf = NULL; return 0; }
  return 1;
}
/* 音の基本ストリームの続きを渡す (受け皿は読んだ所を捨てて広がる) */
EXPORT(a_push) size_t a_push(uint8_t *p, size_t n) { return abuf ? plm_buffer_write(abuf, p, n) : 0; }
EXPORT(a_end) void a_end(void) { if (abuf) plm_buffer_signal_end(abuf); }   /* 音の終わりを知らせる */
/* 1 区切り (1152 標本) 復号する。1 = できた (a_samples に左右交互の f32 が 2304 個)、0 = データが足りないか終わり */
EXPORT(a_decode) int a_decode(void) { if (!aud) return 0; smp = plm_audio_decode(aud); return smp ? 1 : 0; }
EXPORT(a_samplerate) int a_samplerate(void) { return aud && plm_audio_has_header(aud) ? plm_audio_get_samplerate(aud) : 0; }   /* 音の 1 秒の標本の数 (見出しを読む前は 0) */
EXPORT(a_samples) const float *a_samples(void) { return smp ? smp->interleaved : NULL; }   /* 直前に復号した区切りの標本 */
