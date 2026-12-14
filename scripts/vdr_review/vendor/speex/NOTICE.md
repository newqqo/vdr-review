# Speex decoder notice

`scripts/vdr_review/src/speex.js` is a JavaScript port of the floating-point
decoder of libspeex 1.2.1 (narrowband and wideband modes), including its
codebook and quantizer tables, from the release archive `speex-1.2.1.tar.gz`
published by the Xiph.Org Foundation (SHA-256
4b44d4f2b38a370a2d98a78329fefc56a0cf93d1c1be70029217baae6628feea).
libspeex is distributed under the BSD-style licence in `COPYING`, which this
port keeps. Tests compare its output with FFmpeg's Speex decoder, with FFmpeg's
known departures from libspeex switched into a copy of the port
(`tests/test_vdr_speex.py`).

The built single HTML file embeds this source together with the licence text.
