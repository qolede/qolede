/* 【追加 0.3461】libmpeg2 の configure が作る config.h の代わり。CPU の見分け (ACCEL_DETECT) も特別な命令 (MMX など) も使わない C だけの版 */
#ifndef QD_LIBMPEG2_CONFIG_H
#define QD_LIBMPEG2_CONFIG_H
#define HAVE_BUILTIN_EXPECT 1
#define ATTRIBUTE_ALIGNED_MAX 64
#define restrict __restrict
#endif
