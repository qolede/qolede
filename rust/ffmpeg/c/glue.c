// =================================================================================================
// Qolede の FFmpeg の部品の入口 (【追加 0.10771】)。FFmpeg 9.1 の libavformat・libavcodec・libswresample の一部を
// wasi-sdk の clang で wasm32-wasip1 の reactor に組む (tools/wasm-build.mjs、rust/ffmpeg/README_qolede.txt)。
//   ・入力は JS の qd_read (位置, 置き場, 長さ) で同期に読む (Worker の FileReaderSync)。出力は qd_write (位置つき。後から頭を書き直す)。
//   ・MPEG-TS・MP4 を MP4 に詰め替える (qd_rx_*)。映像は写すだけ。音は写すか、PCM (48 kHz・2ch・f32 の交互) にして JS に返し、
//     JS がブラウザーの AudioEncoder (AAC か Opus) で符号化して qd_rx_audio で戻す。FFmpeg の AAC の符号化は使わない (組み込まない)。
//   ・同時に扱う動画は 1 本だけ (状態は static)。失敗したら qd_msg に日本語の理由。
// =================================================================================================
#include <stdint.h>
#include <string.h>
#include <stdio.h>
#include <stdlib.h>
#include "libavformat/avformat.h"
#include "libavcodec/avcodec.h"
#include "libavutil/channel_layout.h"
#include "libavutil/mem.h"
#include "libswresample/swresample.h"

#define IMPORT(n) __attribute__((import_module("env"), import_name(n)))
#define EXPORT(n) __attribute__((export_name(n)))
IMPORT("qd_read") int qd_read(double pos, uint8_t *p, int n);           // 返り値: 読んだバイト数
IMPORT("qd_write") int qd_write(double pos, const uint8_t *p, int n);   // 位置つき書き出し。負なら失敗

#define IOBUF (1 << 20)
#define TICK (1 << 20)   // これだけ読むごとに qd_rx_step を返す (JS が進み具合を出し、AudioEncoder の出力を受ける)
static int64_t in_size, in_pos, out_pos, out_end;
static char msg[512];
static char info[1024];
EXPORT("qd_msg") const char *qd_msg(void) { return msg; }
EXPORT("qd_info") const char *qd_info(void) { return info; }
EXPORT("qd_alloc") void *qd_alloc(int n) { return malloc(n); }
EXPORT("qd_free") void qd_free(void *p) { free(p); }

static int rd(void *o, uint8_t *buf, int n) {
  (void)o;
  if (in_pos >= in_size) return AVERROR_EOF;
  if (n > in_size - in_pos) n = (int)(in_size - in_pos);
  int r = qd_read((double)in_pos, buf, n);
  if (r <= 0) return AVERROR_EOF;
  in_pos += r;
  return r;
}
static int64_t sk(void *o, int64_t off, int wh) {
  (void)o;
  if (wh & AVSEEK_SIZE) return in_size;
  wh &= ~AVSEEK_FORCE;
  int64_t p = wh == SEEK_SET ? off : wh == SEEK_CUR ? in_pos + off : wh == SEEK_END ? in_size + off : -1;
  if (p < 0 || p > in_size) return AVERROR(EINVAL);
  in_pos = p;
  return p;
}
static int wr(void *o, const uint8_t *buf, int n) {
  (void)o;
  if (qd_write((double)out_pos, buf, n) < 0) return AVERROR(EIO);
  out_pos += n;
  if (out_pos > out_end) out_end = out_pos;
  return n;
}
static int64_t wsk(void *o, int64_t off, int wh) {
  (void)o;
  if (wh & AVSEEK_SIZE) return out_end;
  wh &= ~AVSEEK_FORCE;
  int64_t p = wh == SEEK_SET ? off : wh == SEEK_CUR ? out_pos + off : wh == SEEK_END ? out_end + off : -1;
  if (p < 0) return AVERROR(EINVAL);
  out_pos = p;
  return p;
}
static int fail(const char *what, int e) {
  char b[128];
  av_strerror(e, b, sizeof b);
  snprintf(msg, sizeof msg, "%s (%s)", what, b);
  return e < 0 ? e : -1;
}

// ---- 詰め替えの状態 ----
static AVFormatContext *ic, *oc;
static AVIOContext *iio, *oio;
static AVCodecContext *dec;
static SwrContext *swr;
static AVFrame *fr;
static AVPacket *pk;
static int vi = -1, ai = -1, amode, a_out = -1, v_out = -1, dec_done, at_end;
static int64_t next_pts, last_dts[2], last_tick, t0;   // t0 = 入力の始まりの時刻 (AV_TIME_BASE)。MP4 は 0 から始める
static int skipped, need_key;   // need_key: 欠けた区切りの後、次のキーフレームまで映像を飛ばす
static float *pcm;
static int pcm_cap, pcm_n;
static double pcm_ts;
EXPORT("qd_pcm_ptr") float *qd_pcm_ptr(void) { return pcm; }
EXPORT("qd_pcm_frames") int qd_pcm_frames(void) { return pcm_n; }
EXPORT("qd_pcm_time") double qd_pcm_time(void) { return pcm_ts; }   // マイクロ秒

EXPORT("qd_rx_close") void qd_rx_close(void) {
  if (dec) avcodec_free_context(&dec);
  if (swr) swr_free(&swr);
  if (fr) av_frame_free(&fr);
  if (pk) av_packet_free(&pk);
  if (oc) avformat_free_context(oc);
  oc = NULL;
  if (oio) { av_freep(&oio->buffer); avio_context_free(&oio); }
  if (ic) avformat_close_input(&ic);
  if (iio) { av_freep(&iio->buffer); avio_context_free(&iio); }
  free(pcm);
  pcm = NULL;
  pcm_cap = pcm_n = 0;
  vi = ai = a_out = v_out = -1;
}

// 開いて流れを調べる。fmt: 0 = 見分ける、1 = MPEG-TS、2 = MP4 (QuickTime)。
// info に {"format","v","w","h","a","ach","arate"} (音が無ければ a は "")。返り値 0 = 成功、負 = 失敗 (qd_msg)
EXPORT("qd_rx_open") int qd_rx_open(double size, int fmt) {
  qd_rx_close();
  av_log_set_level(AV_LOG_QUIET);
  in_size = (int64_t)size;
  in_pos = 0;
  ic = avformat_alloc_context();
  uint8_t *b = av_malloc(IOBUF);
  if (!ic || !b) { av_free(b); return fail("メモリーが足りません", AVERROR(ENOMEM)); }
  iio = avio_alloc_context(b, IOBUF, 0, NULL, rd, NULL, sk);
  ic->pb = iio;
  ic->flags |= AVFMT_FLAG_CUSTOM_IO;
  int e = avformat_open_input(&ic, NULL, fmt == 1 ? av_find_input_format("mpegts") : fmt == 2 ? av_find_input_format("mov") : NULL, NULL);
  if (e < 0) return fail("入れ物として読めません", e);
  if ((e = avformat_find_stream_info(ic, NULL)) < 0) return fail("中身を調べられません", e);
  vi = av_find_best_stream(ic, AVMEDIA_TYPE_VIDEO, -1, -1, NULL, 0);
  ai = av_find_best_stream(ic, AVMEDIA_TYPE_AUDIO, -1, vi, NULL, 0);
  if (vi < 0) vi = -1;
  if (ai < 0) ai = -1;
  const AVCodecParameters *v = vi >= 0 ? ic->streams[vi]->codecpar : NULL, *a = ai >= 0 ? ic->streams[ai]->codecpar : NULL;
  snprintf(info, sizeof info, "{\"format\":\"%s\",\"v\":\"%s\",\"w\":%d,\"h\":%d,\"a\":\"%s\",\"ach\":%d,\"arate\":%d}", ic->iformat->name,
    v ? avcodec_get_name(v->codec_id) : "", v ? v->width : 0, v ? v->height : 0, a ? avcodec_get_name(a->codec_id) : "", a ? a->ch_layout.nb_channels : 0, a ? a->sample_rate : 0);
  return 0;
}

// 書き出しを始める。amode: 0 = 音を省く、1 = 音を写す、2 = 音を PCM にして JS に返す (JS が acodec で符号化して qd_rx_audio で戻す)。
// acodec: 0 = AAC、1 = Opus。ex・exlen は符号化した音の頭 (AAC の AudioSpecificConfig・Opus の OpusHead)
EXPORT("qd_rx_start") int qd_rx_start(int mode, int acodec, const uint8_t *ex, int exlen) {
  int e;
  if (vi < 0) return fail("映像が見つかりません", AVERROR_STREAM_NOT_FOUND);
  amode = ai >= 0 ? mode : 0;
  if ((e = avformat_alloc_output_context2(&oc, NULL, "mp4", NULL)) < 0) return fail("MP4 の書き出しを用意できません", e);
  out_pos = out_end = 0;
  oio = avio_alloc_context(av_malloc(65536), 65536, 1, NULL, NULL, wr, wsk);
  oc->pb = oio;
  oc->flags |= AVFMT_FLAG_CUSTOM_IO;
  AVStream *s = avformat_new_stream(oc, NULL);
  avcodec_parameters_copy(s->codecpar, ic->streams[vi]->codecpar);
  // H.265 は hvc1 と書く (Chrome・Safari が再生できるのは hvc1)
  s->codecpar->codec_tag = s->codecpar->codec_id == AV_CODEC_ID_HEVC ? MKTAG('h', 'v', 'c', '1') : 0;
  s->time_base = ic->streams[vi]->time_base;
  v_out = s->index;
  if (amode == 1) {
    s = avformat_new_stream(oc, NULL);
    avcodec_parameters_copy(s->codecpar, ic->streams[ai]->codecpar);
    s->codecpar->codec_tag = 0;
    s->time_base = ic->streams[ai]->time_base;
    a_out = s->index;
  } else if (amode == 2) {
    const AVCodecParameters *p = ic->streams[ai]->codecpar;
    const AVCodec *dc = avcodec_find_decoder(p->codec_id);
    if (!dc) return fail("この音の形式は読めません", AVERROR_DECODER_NOT_FOUND);
    dec = avcodec_alloc_context3(dc);
    avcodec_parameters_to_context(dec, p);
    dec->pkt_timebase = ic->streams[ai]->time_base;
    if ((e = avcodec_open2(dec, dc, NULL)) < 0) return fail("音の部品を起こせません", e);
    s = avformat_new_stream(oc, NULL);
    AVCodecParameters *q = s->codecpar;
    q->codec_type = AVMEDIA_TYPE_AUDIO;
    q->codec_id = acodec ? AV_CODEC_ID_OPUS : AV_CODEC_ID_AAC;
    q->sample_rate = 48000;
    q->frame_size = acodec ? 960 : 1024;
    av_channel_layout_default(&q->ch_layout, 2);
    if (exlen > 0) {
      q->extradata = av_mallocz(exlen + AV_INPUT_BUFFER_PADDING_SIZE);
      if (!q->extradata) return fail("メモリーが足りません", AVERROR(ENOMEM));
      memcpy(q->extradata, ex, exlen);
      q->extradata_size = exlen;
    }
    s->time_base = (AVRational){1, 48000};
    a_out = s->index;
    fr = av_frame_alloc();
    next_pts = AV_NOPTS_VALUE;
  }
  if ((e = avformat_write_header(oc, NULL)) < 0) return fail("MP4 の頭を書けません", e);
  pk = av_packet_alloc();
  t0 = ic->start_time != AV_NOPTS_VALUE ? ic->start_time : 0;
  last_dts[0] = last_dts[1] = AV_NOPTS_VALUE;
  skipped = dec_done = at_end = need_key = 0;
  last_tick = in_pos;
  return 0;
}

// 入力の区切りの時刻を、始まりを 0 にして出力の流れの単位にする
static void shift(AVPacket *p, int in, int o) {
  int64_t d = av_rescale_q(t0, AV_TIME_BASE_Q, ic->streams[in]->time_base);
  if (p->pts != AV_NOPTS_VALUE) p->pts -= d;
  if (p->dts != AV_NOPTS_VALUE) p->dts -= d;
  av_packet_rescale_ts(p, ic->streams[in]->time_base, oc->streams[o]->time_base);
}
// 区切りを 1 つ MP4 に書く (時刻は出力の流れの単位)。壊れて時刻が戻った・欠けた区切りは飛ばす (1 つの壊れで全体を止めない)
static int put(AVPacket *p, int o) {
  p->stream_index = o;
  p->pos = -1;
  if (p->dts == AV_NOPTS_VALUE && p->pts == AV_NOPTS_VALUE) { skipped++; av_packet_unref(p); return 0; }
  if (p->dts == AV_NOPTS_VALUE) p->dts = p->pts;
  if (p->pts == AV_NOPTS_VALUE || p->pts < p->dts) p->pts = p->dts;
  if (last_dts[o] != AV_NOPTS_VALUE && p->dts <= last_dts[o]) { skipped++; av_packet_unref(p); return 0; }
  last_dts[o] = p->dts;
  int e = av_interleaved_write_frame(oc, p);
  if (e == AVERROR(EINVAL)) { skipped++; return 0; }
  return e < 0 ? fail("MP4 に書けません", e) : 0;
}

// PCM の置き場を広げる (フレーム数)
static int pcm_room(int frames) {
  if (pcm_n + frames <= pcm_cap) return 0;
  int cap = (pcm_n + frames) * 2;
  float *p = realloc(pcm, (size_t)cap * 2 * sizeof(float));
  if (!p) return AVERROR(ENOMEM);
  pcm = p;
  pcm_cap = cap;
  return 0;
}
// 復号した音を 48 kHz・2ch の f32 (交互) にして PCM の置き場に足す。f が NULL なら変換の残りを出す
static int add_pcm(AVFrame *f) {
  int e;
  if (f) {
    if (!swr) {
      AVChannelLayout to = AV_CHANNEL_LAYOUT_STEREO;
      if ((e = swr_alloc_set_opts2(&swr, &to, AV_SAMPLE_FMT_FLT, 48000, &f->ch_layout, f->format, f->sample_rate ? f->sample_rate : 48000, 0, NULL)) < 0) return e;
      if ((e = swr_init(swr)) < 0) return e;
    }
    // 時刻 (48 kHz の標本の数)。最初の 1 つと、0.1 秒より大きくずれたとき (途切れ) だけ区切りの時刻に合わせる
    if (f->pts != AV_NOPTS_VALUE) {
      int64_t t = av_rescale_q(f->pts, dec->pkt_timebase, (AVRational){1, 48000}) - av_rescale_q(t0, AV_TIME_BASE_Q, (AVRational){1, 48000});
      if (next_pts == AV_NOPTS_VALUE || (pcm_n == 0 && llabs(t - next_pts) > 4800)) next_pts = t;
    }
    if (next_pts == AV_NOPTS_VALUE) next_pts = 0;
  } else if (!swr) return 0;
  if (pcm_n == 0) pcm_ts = (double)next_pts * 1e6 / 48000;
  int cap = swr_get_out_samples(swr, f ? f->nb_samples : 0);
  if (cap <= 0) return 0;
  if ((e = pcm_room(cap)) < 0) return e;
  uint8_t *out = (uint8_t *)(pcm + (size_t)pcm_n * 2);
  int got = swr_convert(swr, &out, cap, f ? (const uint8_t **)f->extended_data : NULL, f ? f->nb_samples : 0);
  if (got < 0) return got;
  pcm_n += got;
  next_pts += got;
  return 0;
}
static int drain(void) {
  int e;
  while ((e = avcodec_receive_frame(dec, fr)) >= 0) {
    e = add_pcm(fr);
    av_frame_unref(fr);
    if (e < 0) return fail("音を変換できません", e);
  }
  return 0;
}

// 1 歩進める。返り値 1 = PCM がある (qd_pcm_*。次の歩みで消える)、2 = 進んだだけ (進み具合は qd_rx_pos)、0 = 終わり、負 = 失敗
EXPORT("qd_rx_step") int qd_rx_step(void) {
  int e;
  pcm_n = 0;
  if (at_end) return 0;
  for (;;) {
    if ((e = av_read_frame(ic, pk)) < 0) {
      // 終わり (読めなくなったところまでで止める)。復号の残りを出す
      if (dec && !dec_done) {
        dec_done = 1;
        avcodec_send_packet(dec, NULL);
        if ((e = drain()) < 0) return e;
        if ((e = add_pcm(NULL)) < 0) return fail("音を変換できません", e);
        if (pcm_n) { at_end = 1; return 1; }
      }
      at_end = 1;
      return 0;
    }
    int i = pk->stream_index;   // find_stream_info の後に MPEG-TS が新しい流れを足すことがある
    if (i == vi) {
      // 途中が欠けた (MPEG-TS の続き番号が飛んだ) 映像の区切りと、その後の次のキーフレームまでは書かない。
      // 欠けたまま書くと、ブラウザーによってはその先を再生・移動できなくなる
      if (pk->flags & AV_PKT_FLAG_CORRUPT) need_key = 1;
      if (need_key && (pk->flags & (AV_PKT_FLAG_KEY | AV_PKT_FLAG_CORRUPT)) != AV_PKT_FLAG_KEY) { skipped++; av_packet_unref(pk); continue; }
      need_key = 0;
      shift(pk, vi, v_out);
      if ((e = put(pk, v_out)) < 0) return e;
    } else if (i == ai && amode == 1) {
      shift(pk, ai, a_out);
      if ((e = put(pk, a_out)) < 0) return e;
    } else if (i == ai && amode == 2) {
      e = avcodec_send_packet(dec, pk);   // 壊れた区切りは飛ばす
      if (e >= 0 || e == AVERROR(EAGAIN)) if ((e = drain()) < 0) { av_packet_unref(pk); return e; }
    }
    av_packet_unref(pk);
    if (pcm_n) return 1;
    if (in_pos - last_tick >= TICK) { last_tick = in_pos; return 2; }
  }
}
EXPORT("qd_rx_pos") double qd_rx_pos(void) { return in_size > 0 ? (double)in_pos / in_size : 1; }

// JS が符号化した音の区切りを書く。時刻はマイクロ秒
EXPORT("qd_rx_audio") int qd_rx_audio(const uint8_t *d, int n, double pts, double dur) {
  if (a_out < 0 || amode != 2) return fail("音の流れがありません", AVERROR(EINVAL));
  AVPacket *p = av_packet_alloc();
  if (!p || av_new_packet(p, n) < 0) { av_packet_free(&p); return fail("メモリーが足りません", AVERROR(ENOMEM)); }
  memcpy(p->data, d, n);
  p->pts = p->dts = (int64_t)pts;
  p->duration = (int64_t)dur;
  p->flags |= AV_PKT_FLAG_KEY;
  av_packet_rescale_ts(p, (AVRational){1, 1000000}, oc->streams[a_out]->time_base);
  int e = put(p, a_out);
  av_packet_free(&p);
  return e;
}

// 書き終える。info に飛ばした区切りの数。返り値 0 = 成功、負 = 失敗
EXPORT("qd_rx_finish") int qd_rx_finish(void) {
  int e = av_write_trailer(oc);
  if (e < 0) return fail("MP4 の終わりを書けません", e);
  avio_flush(oio);
  snprintf(info, sizeof info, "%d", skipped);
  return 0;
}

// ---- 符号化した区切りを MP4 にまとめる (【追加 0.10772】WebCodecs の VideoEncoder・AudioEncoder の出力と、写すだけの AC-3・AAC。
//      formats/media/mp4-writer.ts が使う。0.10771 までは mediabunny の Output) ----
static AVFormatContext *mx;
static AVIOContext *mxio;
static int64_t mx_last[4];
EXPORT("qd_mux_close") void qd_mux_close(void) {
  if (mx) avformat_free_context(mx);
  mx = NULL;
  if (mxio) { av_freep(&mxio->buffer); avio_context_free(&mxio); }
}
EXPORT("qd_mux_open") int qd_mux_open(void) {
  qd_mux_close();
  av_log_set_level(AV_LOG_QUIET);
  out_pos = out_end = 0;
  int e = avformat_alloc_output_context2(&mx, NULL, "mp4", NULL);
  if (e < 0) return fail("MP4 の書き出しを用意できません", e);
  mxio = avio_alloc_context(av_malloc(65536), 65536, 1, NULL, NULL, wr, wsk);
  if (!mxio) return fail("メモリーが足りません", AVERROR(ENOMEM));
  mx->pb = mxio;
  mx->flags |= AVFMT_FLAG_CUSTOM_IO;
  for (int i = 0; i < 4; i++) mx_last[i] = AV_NOPTS_VALUE;
  return 0;
}
// 流れを足す。codec: 0 = H.264 (ex は avcC)、1 = VP9、2 = AAC (ex は AudioSpecificConfig)、3 = Opus (ex は OpusHead)、4 = AC-3。
// 映像は w・h と画素の縦横比 (sar_n / sar_d、1 / 1 なら書かない)、音は rate・ch。時刻はマイクロ秒。返り値は流れの番号 (負なら失敗)
EXPORT("qd_mux_stream") int qd_mux_stream(int codec, int w, int h, int rate, int ch, const uint8_t *ex, int exlen, int sar_n, int sar_d) {
  static const enum AVCodecID ids[] = { AV_CODEC_ID_H264, AV_CODEC_ID_VP9, AV_CODEC_ID_AAC, AV_CODEC_ID_OPUS, AV_CODEC_ID_AC3 };
  if (!mx || codec < 0 || codec > 4 || mx->nb_streams >= 4) return fail("流れを足せません", AVERROR(EINVAL));
  AVStream *s = avformat_new_stream(mx, NULL);
  if (!s) return fail("メモリーが足りません", AVERROR(ENOMEM));
  AVCodecParameters *p = s->codecpar;
  p->codec_type = codec < 2 ? AVMEDIA_TYPE_VIDEO : AVMEDIA_TYPE_AUDIO;
  p->codec_id = ids[codec];
  if (codec < 2) {
    p->width = w;
    p->height = h;
    if (sar_n > 0 && sar_d > 0 && sar_n != sar_d) { p->sample_aspect_ratio = (AVRational){sar_n, sar_d}; s->sample_aspect_ratio = p->sample_aspect_ratio; }
  } else {
    p->sample_rate = rate;
    av_channel_layout_default(&p->ch_layout, ch);
    p->frame_size = codec == 2 ? 1024 : codec == 3 ? 960 : 1536;
  }
  if (exlen > 0) {
    p->extradata = av_mallocz(exlen + AV_INPUT_BUFFER_PADDING_SIZE);
    if (!p->extradata) return fail("メモリーが足りません", AVERROR(ENOMEM));
    memcpy(p->extradata, ex, exlen);
    p->extradata_size = exlen;
  }
  s->time_base = (AVRational){1, 1000000};
  return s->index;
}
EXPORT("qd_mux_start") int qd_mux_start(void) {
  int e = avformat_write_header(mx, NULL);
  return e < 0 ? fail("MP4 の頭を書けません", e) : 0;
}
// 区切りを書く (時刻はマイクロ秒)。復号の順の時刻 (dts) が戻ったものは 1 つ先にずらす
EXPORT("qd_mux_packet") int qd_mux_packet(int st, const uint8_t *d, int n, double pts, double dts, double dur, int key) {
  if (!mx || st < 0 || st >= (int)mx->nb_streams) return fail("流れがありません", AVERROR(EINVAL));
  AVPacket *pk = av_packet_alloc();
  if (!pk || av_new_packet(pk, n) < 0) { av_packet_free(&pk); return fail("メモリーが足りません", AVERROR(ENOMEM)); }
  memcpy(pk->data, d, n);
  pk->stream_index = st;
  pk->pts = (int64_t)pts;
  pk->dts = (int64_t)dts;
  pk->duration = (int64_t)dur;
  if (key) pk->flags |= AV_PKT_FLAG_KEY;
  av_packet_rescale_ts(pk, (AVRational){1, 1000000}, mx->streams[st]->time_base);
  // ずらすのは書き出しの時刻の単位にしてから (音は 1/48000 秒などになり、違うマイクロ秒が同じ値になることがある)
  if (mx_last[st] != AV_NOPTS_VALUE && pk->dts <= mx_last[st]) pk->dts = mx_last[st] + 1;
  if (pk->pts < pk->dts) pk->pts = pk->dts;
  mx_last[st] = pk->dts;
  int e = av_interleaved_write_frame(mx, pk);
  av_packet_free(&pk);
  return e < 0 ? fail("MP4 に書けません", e) : 0;
}
EXPORT("qd_mux_finish") int qd_mux_finish(void) {
  int e = av_write_trailer(mx);
  if (e < 0) return fail("MP4 の終わりを書けません", e);
  avio_flush(mxio);
  return 0;
}

// ---- 音を 48 kHz の f32 (交互) にする (【追加 0.10772】AVI・MPEG の音を AudioEncoder に渡す前。0.10771 までは mediabunny が直した) ----
static SwrContext *rs;
static int rs_ch;
EXPORT("qd_swr_close") void qd_swr_close(void) { if (rs) swr_free(&rs); }
// in_fmt: 0 = s16 (交互)、1 = f32 (交互)。in_ch・out_ch は 1 か 2 (3 つ以上の音は呼ぶ側が先にまとめる)
EXPORT("qd_swr_open") int qd_swr_open(int in_fmt, int in_ch, int in_rate, int out_ch) {
  qd_swr_close();
  AVChannelLayout il, ol;
  av_channel_layout_default(&il, in_ch);
  av_channel_layout_default(&ol, out_ch);
  int e = swr_alloc_set_opts2(&rs, &ol, AV_SAMPLE_FMT_FLT, 48000, &il, in_fmt ? AV_SAMPLE_FMT_FLT : AV_SAMPLE_FMT_S16, in_rate, 0, NULL);
  if (e >= 0) e = swr_init(rs);
  if (e < 0) return fail("音を変換できません", e);
  rs_ch = out_ch;
  return 0;
}
// in に frames 個 (交互) を渡す。in が NULL なら残りを出す。結果は qd_pcm_ptr・qd_pcm_frames (out_ch 個ずつ交互)
EXPORT("qd_swr_run") int qd_swr_run(const uint8_t *in, int frames) {
  pcm_n = 0;
  if (!rs) return fail("音の変換を用意していません", AVERROR(EINVAL));
  int cap = swr_get_out_samples(rs, in ? frames : 0);
  if (cap <= 0) return 0;
  if ((size_t)cap * rs_ch > (size_t)pcm_cap * 2) {
    float *p = realloc(pcm, (size_t)cap * rs_ch * sizeof(float));
    if (!p) return fail("メモリーが足りません", AVERROR(ENOMEM));
    pcm = p;
    pcm_cap = (cap * rs_ch + 1) / 2;
  }
  uint8_t *out = (uint8_t *)pcm;
  int got = swr_convert(rs, &out, cap, in ? &in : NULL, in ? frames : 0);
  if (got < 0) return fail("音を変換できません", got);
  pcm_n = got;
  return got;
}
