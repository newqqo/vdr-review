// MPEG audio Layer III decoder, mono only: MPEG-1 (32, 44.1, 48 kHz), MPEG-2 LSF (16, 22.05, 24 kHz) and MPEG-2.5
// (8, 11.025, 12 kHz), with or without CRC (skipped, not checked), long, short and mixed blocks and the bit reservoir.
// The VDR streams seen so far are MPEG-2 LSF, 16 kHz, 24 kbit/s, mono, no CRC (header ff f3 38 c4): 108-byte frames
// of 576 samples. Input must be whole frames back to back from the first byte; free format, stereo and anything that
// is not a Layer III frame stop with an error.
// A port of the scalar (non-SIMD) Layer III path of minimp3 (https://github.com/lieff/minimp3 by lieff, CC0 1.0 /
// public domain): side information, scale factors, Huffman decoding with its packed tables, reordering, alias
// reduction, IMDCT and the polyphase synthesis (DCT-II plus 16-tap windowing), reduced to one channel (minimp3 runs
// the synthesis on four lanes, left and right of two subband sets; only the two left lanes are kept). Departures:
// - arithmetic is in doubles, and |x|^(4/3) and 2^(n/4) are exact instead of minimp3's table, its second-order
//   interpolation above 128 and single-precision constants;
// - the IMDCT overlap is kept windowed, as in the ISO decoder and FFmpeg (see imdct36), which changes nothing for the
//   block sequences the standard allows but corrects the two long subbands of mixed blocks; and for MPEG-2 mixed
//   blocks at 16-24 kHz Huffman region 1 starts at line 36 as in the ISO decoder and FFmpeg (minimp3: line 48);
// - a granule whose main data is not there (decoding started inside a stream, main_data_begin points before the first
//   byte given) or whose side information is impossible is decoded as silence through the IMDCT and the filterbank,
//   as FFmpeg does, so frame n always fills samples [n * N, (n + 1) * N); minimp3 outputs nothing for such a frame;
// - the MPEG-1 private bits are skipped instead of reaching granule 0's scfsi;
// - 16-bit output rounds to nearest (ties to even) and clips, like FFmpeg's float-to-s16 conversion.
// Mixed blocks at 8 kHz are left as in minimp3; FFmpeg treats them differently and neither follows a standard.
// Decoding a cut stream after primeFrames(header) earlier frames of the same stream reproduces the continuous decode.
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const ui = (key, params) => I18N.t('core.' + key, params);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}

// Tables copied from minimp3.h (g_scf_long, g_scf_short, g_scf_mixed, g_scf_partitions, g_mod, g_scfc_decode, g_preamp,
// tabs, tab32, tab33, tabindex, g_linbits, g_aa, g_twid9, g_twid3, g_mdct_window, g_sec, g_win). Scale factor bands
// per sampling rate, rows 11.025/12, 8, 22.05, 24, 16, 44.1, 48, 32 kHz, each ending in 0: long blocks, short blocks
// (three windows per band), mixed blocks.
const SCF_LONG = [
  [6, 6, 6, 6, 6, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 38, 46, 52, 60, 68, 58, 54, 0],
  [12, 12, 12, 12, 12, 12, 16, 20, 24, 28, 32, 40, 48, 56, 64, 76, 90, 2, 2, 2, 2, 2, 0],
  [6, 6, 6, 6, 6, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 38, 46, 52, 60, 68, 58, 54, 0],
  [6, 6, 6, 6, 6, 6, 8, 10, 12, 14, 16, 18, 22, 26, 32, 38, 46, 54, 62, 70, 76, 36, 0],
  [6, 6, 6, 6, 6, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 38, 46, 52, 60, 68, 58, 54, 0],
  [4, 4, 4, 4, 4, 4, 6, 6, 8, 8, 10, 12, 16, 20, 24, 28, 34, 42, 50, 54, 76, 158, 0],
  [4, 4, 4, 4, 4, 4, 6, 6, 6, 8, 10, 12, 16, 18, 22, 28, 34, 40, 46, 54, 54, 192, 0],
  [4, 4, 4, 4, 4, 4, 6, 6, 8, 10, 12, 16, 20, 24, 30, 38, 46, 56, 68, 84, 102, 26, 0]
];
const SCF_SHORT = [
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12, 12, 14, 14, 14, 18, 18, 18, 24, 24, 24, 30, 30, 30, 40, 40, 40, 18, 18, 18, 0],
  [8, 8, 8, 8, 8, 8, 8, 8, 8, 12, 12, 12, 16, 16, 16, 20, 20, 20, 24, 24, 24, 28, 28, 28, 36, 36, 36, 2, 2, 2, 2, 2, 2, 2, 2, 2, 26, 26, 26, 0],
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 6, 6, 6, 8, 8, 8, 10, 10, 10, 14, 14, 14, 18, 18, 18, 26, 26, 26, 32, 32, 32, 42, 42, 42, 18, 18, 18, 0],
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12, 12, 14, 14, 14, 18, 18, 18, 24, 24, 24, 32, 32, 32, 44, 44, 44, 12, 12, 12, 0],
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12, 12, 14, 14, 14, 18, 18, 18, 24, 24, 24, 30, 30, 30, 40, 40, 40, 18, 18, 18, 0],
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12, 12, 14, 14, 14, 18, 18, 18, 22, 22, 22, 30, 30, 30, 56, 56, 56, 0],
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 6, 6, 6, 10, 10, 10, 12, 12, 12, 14, 14, 14, 16, 16, 16, 20, 20, 20, 26, 26, 26, 66, 66, 66, 0],
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 6, 6, 6, 8, 8, 8, 12, 12, 12, 16, 16, 16, 20, 20, 20, 26, 26, 26, 34, 34, 34, 42, 42, 42, 12, 12, 12, 0]
];
const SCF_MIXED = [
  [6, 6, 6, 6, 6, 6, 6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12, 12, 14, 14, 14, 18, 18, 18, 24, 24, 24, 30, 30, 30, 40, 40, 40, 18, 18, 18, 0],
  [12, 12, 12, 4, 4, 4, 8, 8, 8, 12, 12, 12, 16, 16, 16, 20, 20, 20, 24, 24, 24, 28, 28, 28, 36, 36, 36, 2, 2, 2, 2, 2, 2, 2, 2, 2, 26, 26, 26, 0],
  [6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 8, 8, 8, 10, 10, 10, 14, 14, 14, 18, 18, 18, 26, 26, 26, 32, 32, 32, 42, 42, 42, 18, 18, 18, 0],
  [6, 6, 6, 6, 6, 6, 6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12, 12, 14, 14, 14, 18, 18, 18, 24, 24, 24, 32, 32, 32, 44, 44, 44, 12, 12, 12, 0],
  [6, 6, 6, 6, 6, 6, 6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12, 12, 14, 14, 14, 18, 18, 18, 24, 24, 24, 30, 30, 30, 40, 40, 40, 18, 18, 18, 0],
  [4, 4, 4, 4, 4, 4, 6, 6, 4, 4, 4, 6, 6, 6, 8, 8, 8, 10, 10, 10, 12, 12, 12, 14, 14, 14, 18, 18, 18, 22, 22, 22, 30, 30, 30, 56, 56, 56, 0],
  [4, 4, 4, 4, 4, 4, 6, 6, 4, 4, 4, 6, 6, 6, 6, 6, 6, 10, 10, 10, 12, 12, 12, 14, 14, 14, 16, 16, 16, 20, 20, 20, 26, 26, 26, 66, 66, 66, 0],
  [4, 4, 4, 4, 4, 4, 6, 6, 4, 4, 4, 6, 6, 6, 8, 8, 8, 12, 12, 12, 16, 16, 16, 20, 20, 20, 26, 26, 26, 34, 34, 34, 42, 42, 42, 12, 12, 12, 0]
];
// MPEG-1 counts, then MPEG-2 nr_of_sfb by block kind and scalefac_compress
const SCF_PARTITIONS = [
  [6, 5, 5, 5, 6, 5, 5, 5, 6, 5, 7, 3, 11, 10, 0, 0, 7, 7, 7, 0, 6, 6, 6, 3, 8, 8, 5, 0],
  [8, 9, 6, 12, 6, 9, 9, 9, 6, 9, 12, 6, 15, 18, 0, 0, 6, 15, 12, 0, 6, 12, 9, 6, 6, 18, 9, 0],
  [9, 9, 6, 12, 9, 9, 9, 9, 9, 9, 12, 6, 18, 18, 0, 0, 12, 12, 12, 0, 12, 9, 9, 6, 15, 12, 9, 0]
];
// MPEG-2 slen moduli
const MOD = [5, 5, 4, 4, 5, 5, 4, 1, 4, 3, 1, 1, 5, 6, 6, 1, 4, 4, 4, 1, 4, 3, 1, 1];
// MPEG-1 slen1 << 2 | slen2
const SCFC_DECODE = [0, 1, 2, 3, 12, 5, 6, 7, 9, 10, 11, 13, 14, 15, 18, 19];
// pretab for bands 11-20
const PREAMP = [1, 1, 1, 1, 2, 2, 3, 3, 3, 2];
// Huffman: TABS holds every big-values table; a leaf is length << 8 | y << 4 | x, a negative entry points to a subtable.
const TABS = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 785, 785, 785, 785,
  784, 784, 784, 784, 513, 513, 513, 513, 513, 513, 513, 513, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256,
  256, 256, 256, 256, 256, -255, 1313, 1298, 1282, 785, 785, 785, 785, 784, 784, 784, 784, 769, 769, 769, 769, 256,
  256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 290, 288, -255, 1313, 1298, 1282, 769,
  769, 769, 769, 529, 529, 529, 529, 529, 529, 529, 529, 528, 528, 528, 528, 528, 528, 528, 528, 512, 512, 512, 512,
  512, 512, 512, 512, 290, 288, -253, -318, -351, -367, 785, 785, 785, 785, 784, 784, 784, 784, 769, 769, 769, 769,
  256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 819, 818, 547, 547, 275, 275, 275,
  275, 561, 560, 515, 546, 289, 274, 288, 258, -254, -287, 1329, 1299, 1314, 1312, 1057, 1057, 1042, 1042, 1026,
  1026, 784, 784, 784, 784, 529, 529, 529, 529, 529, 529, 529, 529, 769, 769, 769, 769, 768, 768, 768, 768, 563, 560,
  306, 306, 291, 259, -252, -413, -477, -542, 1298, -575, 1041, 1041, 784, 784, 784, 784, 769, 769, 769, 769, 256,
  256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, -383, -399, 1107, 1092, 1106, 1061, 849,
  849, 789, 789, 1104, 1091, 773, 773, 1076, 1075, 341, 340, 325, 309, 834, 804, 577, 577, 532, 532, 516, 516, 832,
  818, 803, 816, 561, 561, 531, 531, 515, 546, 289, 289, 288, 258, -252, -429, -493, -559, 1057, 1057, 1042, 1042,
  529, 529, 529, 529, 529, 529, 529, 529, 784, 784, 784, 784, 769, 769, 769, 769, 512, 512, 512, 512, 512, 512, 512,
  512, -382, 1077, -415, 1106, 1061, 1104, 849, 849, 789, 789, 1091, 1076, 1029, 1075, 834, 834, 597, 581, 340, 340,
  339, 324, 804, 833, 532, 532, 832, 772, 818, 803, 817, 787, 816, 771, 290, 290, 290, 290, 288, 258, -253, -349,
  -414, -447, -463, 1329, 1299, -479, 1314, 1312, 1057, 1057, 1042, 1042, 1026, 1026, 785, 785, 785, 785, 784, 784,
  784, 784, 769, 769, 769, 769, 768, 768, 768, 768, -319, 851, 821, -335, 836, 850, 805, 849, 341, 340, 325, 336,
  533, 533, 579, 579, 564, 564, 773, 832, 578, 548, 563, 516, 321, 276, 306, 291, 304, 259, -251, -572, -733, -830,
  -863, -879, 1041, 1041, 784, 784, 784, 784, 769, 769, 769, 769, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256,
  256, 256, 256, 256, 256, 256, -511, -527, -543, 1396, 1351, 1381, 1366, 1395, 1335, 1380, -559, 1334, 1138, 1138,
  1063, 1063, 1350, 1392, 1031, 1031, 1062, 1062, 1364, 1363, 1120, 1120, 1333, 1348, 881, 881, 881, 881, 375, 374,
  359, 373, 343, 358, 341, 325, 791, 791, 1123, 1122, -703, 1105, 1045, -719, 865, 865, 790, 790, 774, 774, 1104,
  1029, 338, 293, 323, 308, -799, -815, 833, 788, 772, 818, 803, 816, 322, 292, 307, 320, 561, 531, 515, 546, 289,
  274, 288, 258, -251, -525, -605, -685, -765, -831, -846, 1298, 1057, 1057, 1312, 1282, 785, 785, 785, 785, 784,
  784, 784, 784, 769, 769, 769, 769, 512, 512, 512, 512, 512, 512, 512, 512, 1399, 1398, 1383, 1367, 1382, 1396,
  1351, -511, 1381, 1366, 1139, 1139, 1079, 1079, 1124, 1124, 1364, 1349, 1363, 1333, 882, 882, 882, 882, 807, 807,
  807, 807, 1094, 1094, 1136, 1136, 373, 341, 535, 535, 881, 775, 867, 822, 774, -591, 324, 338, -671, 849, 550, 550,
  866, 864, 609, 609, 293, 336, 534, 534, 789, 835, 773, -751, 834, 804, 308, 307, 833, 788, 832, 772, 562, 562, 547,
  547, 305, 275, 560, 515, 290, 290, -252, -397, -477, -557, -622, -653, -719, -735, -750, 1329, 1299, 1314, 1057,
  1057, 1042, 1042, 1312, 1282, 1024, 1024, 785, 785, 785, 785, 784, 784, 784, 784, 769, 769, 769, 769, -383, 1127,
  1141, 1111, 1126, 1140, 1095, 1110, 869, 869, 883, 883, 1079, 1109, 882, 882, 375, 374, 807, 868, 838, 881, 791,
  -463, 867, 822, 368, 263, 852, 837, 836, -543, 610, 610, 550, 550, 352, 336, 534, 534, 865, 774, 851, 821, 850,
  805, 593, 533, 579, 564, 773, 832, 578, 578, 548, 548, 577, 577, 307, 276, 306, 291, 516, 560, 259, 259, -250,
  -2107, -2507, -2764, -2909, -2974, -3007, -3023, 1041, 1041, 1040, 1040, 769, 769, 769, 769, 256, 256, 256, 256,
  256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, -767, -1052, -1213, -1277, -1358, -1405, -1469, -1535,
  -1550, -1582, -1614, -1647, -1662, -1694, -1726, -1759, -1774, -1807, -1822, -1854, -1886, 1565, -1919, -1935,
  -1951, -1967, 1731, 1730, 1580, 1717, -1983, 1729, 1564, -1999, 1548, -2015, -2031, 1715, 1595, -2047, 1714, -2063,
  1610, -2079, 1609, -2095, 1323, 1323, 1457, 1457, 1307, 1307, 1712, 1547, 1641, 1700, 1699, 1594, 1685, 1625, 1442,
  1442, 1322, 1322, -780, -973, -910, 1279, 1278, 1277, 1262, 1276, 1261, 1275, 1215, 1260, 1229, -959, 974, 974,
  989, 989, -943, 735, 478, 478, 495, 463, 506, 414, -1039, 1003, 958, 1017, 927, 942, 987, 957, 431, 476, 1272,
  1167, 1228, -1183, 1256, -1199, 895, 895, 941, 941, 1242, 1227, 1212, 1135, 1014, 1014, 490, 489, 503, 487, 910,
  1013, 985, 925, 863, 894, 970, 955, 1012, 847, -1343, 831, 755, 755, 984, 909, 428, 366, 754, 559, -1391, 752, 486,
  457, 924, 997, 698, 698, 983, 893, 740, 740, 908, 877, 739, 739, 667, 667, 953, 938, 497, 287, 271, 271, 683, 606,
  590, 712, 726, 574, 302, 302, 738, 736, 481, 286, 526, 725, 605, 711, 636, 724, 696, 651, 589, 681, 666, 710, 364,
  467, 573, 695, 466, 466, 301, 465, 379, 379, 709, 604, 665, 679, 316, 316, 634, 633, 436, 436, 464, 269, 424, 394,
  452, 332, 438, 363, 347, 408, 393, 448, 331, 422, 362, 407, 392, 421, 346, 406, 391, 376, 375, 359, 1441, 1306,
  -2367, 1290, -2383, 1337, -2399, -2415, 1426, 1321, -2431, 1411, 1336, -2447, -2463, -2479, 1169, 1169, 1049, 1049,
  1424, 1289, 1412, 1352, 1319, -2495, 1154, 1154, 1064, 1064, 1153, 1153, 416, 390, 360, 404, 403, 389, 344, 374,
  373, 343, 358, 372, 327, 357, 342, 311, 356, 326, 1395, 1394, 1137, 1137, 1047, 1047, 1365, 1392, 1287, 1379, 1334,
  1364, 1349, 1378, 1318, 1363, 792, 792, 792, 792, 1152, 1152, 1032, 1032, 1121, 1121, 1046, 1046, 1120, 1120, 1030,
  1030, -2895, 1106, 1061, 1104, 849, 849, 789, 789, 1091, 1076, 1029, 1090, 1060, 1075, 833, 833, 309, 324, 532,
  532, 832, 772, 818, 803, 561, 561, 531, 560, 515, 546, 289, 274, 288, 258, -250, -1179, -1579, -1836, -1996, -2124,
  -2253, -2333, -2413, -2477, -2542, -2574, -2607, -2622, -2655, 1314, 1313, 1298, 1312, 1282, 785, 785, 785, 785,
  1040, 1040, 1025, 1025, 768, 768, 768, 768, -766, -798, -830, -862, -895, -911, -927, -943, -959, -975, -991,
  -1007, -1023, -1039, -1055, -1070, 1724, 1647, -1103, -1119, 1631, 1767, 1662, 1738, 1708, 1723, -1135, 1780, 1615,
  1779, 1599, 1677, 1646, 1778, 1583, -1151, 1777, 1567, 1737, 1692, 1765, 1722, 1707, 1630, 1751, 1661, 1764, 1614,
  1736, 1676, 1763, 1750, 1645, 1598, 1721, 1691, 1762, 1706, 1582, 1761, 1566, -1167, 1749, 1629, 767, 766, 751,
  765, 494, 494, 735, 764, 719, 749, 734, 763, 447, 447, 748, 718, 477, 506, 431, 491, 446, 476, 461, 505, 415, 430,
  475, 445, 504, 399, 460, 489, 414, 503, 383, 474, 429, 459, 502, 502, 746, 752, 488, 398, 501, 473, 413, 472, 486,
  271, 480, 270, -1439, -1455, 1357, -1471, -1487, -1503, 1341, 1325, -1519, 1489, 1463, 1403, 1309, -1535, 1372,
  1448, 1418, 1476, 1356, 1462, 1387, -1551, 1475, 1340, 1447, 1402, 1386, -1567, 1068, 1068, 1474, 1461, 455, 380,
  468, 440, 395, 425, 410, 454, 364, 467, 466, 464, 453, 269, 409, 448, 268, 432, 1371, 1473, 1432, 1417, 1308, 1460,
  1355, 1446, 1459, 1431, 1083, 1083, 1401, 1416, 1458, 1445, 1067, 1067, 1370, 1457, 1051, 1051, 1291, 1430, 1385,
  1444, 1354, 1415, 1400, 1443, 1082, 1082, 1173, 1113, 1186, 1066, 1185, 1050, -1967, 1158, 1128, 1172, 1097, 1171,
  1081, -1983, 1157, 1112, 416, 266, 375, 400, 1170, 1142, 1127, 1065, 793, 793, 1169, 1033, 1156, 1096, 1141, 1111,
  1155, 1080, 1126, 1140, 898, 898, 808, 808, 897, 897, 792, 792, 1095, 1152, 1032, 1125, 1110, 1139, 1079, 1124,
  882, 807, 838, 881, 853, 791, -2319, 867, 368, 263, 822, 852, 837, 866, 806, 865, -2399, 851, 352, 262, 534, 534,
  821, 836, 594, 594, 549, 549, 593, 593, 533, 533, 848, 773, 579, 579, 564, 578, 548, 563, 276, 276, 577, 576, 306,
  291, 516, 560, 305, 305, 275, 259, -251, -892, -2058, -2620, -2828, -2957, -3023, -3039, 1041, 1041, 1040, 1040,
  769, 769, 769, 769, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, 256, -511, -527,
  -543, -559, 1530, -575, -591, 1528, 1527, 1407, 1526, 1391, 1023, 1023, 1023, 1023, 1525, 1375, 1268, 1268, 1103,
  1103, 1087, 1087, 1039, 1039, 1523, -604, 815, 815, 815, 815, 510, 495, 509, 479, 508, 463, 507, 447, 431, 505,
  415, 399, -734, -782, 1262, -815, 1259, 1244, -831, 1258, 1228, -847, -863, 1196, -879, 1253, 987, 987, 748, -767,
  493, 493, 462, 477, 414, 414, 686, 669, 478, 446, 461, 445, 474, 429, 487, 458, 412, 471, 1266, 1264, 1009, 1009,
  799, 799, -1019, -1276, -1452, -1581, -1677, -1757, -1821, -1886, -1933, -1997, 1257, 1257, 1483, 1468, 1512, 1422,
  1497, 1406, 1467, 1496, 1421, 1510, 1134, 1134, 1225, 1225, 1466, 1451, 1374, 1405, 1252, 1252, 1358, 1480, 1164,
  1164, 1251, 1251, 1238, 1238, 1389, 1465, -1407, 1054, 1101, -1423, 1207, -1439, 830, 830, 1248, 1038, 1237, 1117,
  1223, 1148, 1236, 1208, 411, 426, 395, 410, 379, 269, 1193, 1222, 1132, 1235, 1221, 1116, 976, 976, 1192, 1162,
  1177, 1220, 1131, 1191, 963, 963, -1647, 961, 780, -1663, 558, 558, 994, 993, 437, 408, 393, 407, 829, 978, 813,
  797, 947, -1743, 721, 721, 377, 392, 844, 950, 828, 890, 706, 706, 812, 859, 796, 960, 948, 843, 934, 874, 571,
  571, -1919, 690, 555, 689, 421, 346, 539, 539, 944, 779, 918, 873, 932, 842, 903, 888, 570, 570, 931, 917, 674,
  674, -2575, 1562, -2591, 1609, -2607, 1654, 1322, 1322, 1441, 1441, 1696, 1546, 1683, 1593, 1669, 1624, 1426, 1426,
  1321, 1321, 1639, 1680, 1425, 1425, 1305, 1305, 1545, 1668, 1608, 1623, 1667, 1592, 1638, 1666, 1320, 1320, 1652,
  1607, 1409, 1409, 1304, 1304, 1288, 1288, 1664, 1637, 1395, 1395, 1335, 1335, 1622, 1636, 1394, 1394, 1319, 1319,
  1606, 1621, 1392, 1392, 1137, 1137, 1137, 1137, 345, 390, 360, 375, 404, 373, 1047, -2751, -2767, -2783, 1062,
  1121, 1046, -2799, 1077, -2815, 1106, 1061, 789, 789, 1105, 1104, 263, 355, 310, 340, 325, 354, 352, 262, 339, 324,
  1091, 1076, 1029, 1090, 1060, 1075, 833, 833, 788, 788, 1088, 1028, 818, 818, 803, 803, 561, 561, 531, 531, 816,
  771, 546, 546, 289, 274, 288, 258, -253, -317, -381, -446, -478, -509, 1279, 1279, -811, -1179, -1451, -1756,
  -1900, -2028, -2189, -2253, -2333, -2414, -2445, -2511, -2526, 1313, 1298, -2559, 1041, 1041, 1040, 1040, 1025,
  1025, 1024, 1024, 1022, 1007, 1021, 991, 1020, 975, 1019, 959, 687, 687, 1018, 1017, 671, 671, 655, 655, 1016,
  1015, 639, 639, 758, 758, 623, 623, 757, 607, 756, 591, 755, 575, 754, 559, 543, 543, 1009, 783, -575, -621, -685,
  -749, 496, -590, 750, 749, 734, 748, 974, 989, 1003, 958, 988, 973, 1002, 942, 987, 957, 972, 1001, 926, 986, 941,
  971, 956, 1000, 910, 985, 925, 999, 894, 970, -1071, -1087, -1102, 1390, -1135, 1436, 1509, 1451, 1374, -1151,
  1405, 1358, 1480, 1420, -1167, 1507, 1494, 1389, 1342, 1465, 1435, 1450, 1326, 1505, 1310, 1493, 1373, 1479, 1404,
  1492, 1464, 1419, 428, 443, 472, 397, 736, 526, 464, 464, 486, 457, 442, 471, 484, 482, 1357, 1449, 1434, 1478,
  1388, 1491, 1341, 1490, 1325, 1489, 1463, 1403, 1309, 1477, 1372, 1448, 1418, 1433, 1476, 1356, 1462, 1387, -1439,
  1475, 1340, 1447, 1402, 1474, 1324, 1461, 1371, 1473, 269, 448, 1432, 1417, 1308, 1460, -1711, 1459, -1727, 1441,
  1099, 1099, 1446, 1386, 1431, 1401, -1743, 1289, 1083, 1083, 1160, 1160, 1458, 1445, 1067, 1067, 1370, 1457, 1307,
  1430, 1129, 1129, 1098, 1098, 268, 432, 267, 416, 266, 400, -1887, 1144, 1187, 1082, 1173, 1113, 1186, 1066, 1050,
  1158, 1128, 1143, 1172, 1097, 1171, 1081, 420, 391, 1157, 1112, 1170, 1142, 1127, 1065, 1169, 1049, 1156, 1096,
  1141, 1111, 1155, 1080, 1126, 1154, 1064, 1153, 1140, 1095, 1048, -2159, 1125, 1110, 1137, -2175, 823, 823, 1139,
  1138, 807, 807, 384, 264, 368, 263, 868, 838, 853, 791, 867, 822, 852, 837, 866, 806, 865, 790, -2319, 851, 821,
  836, 352, 262, 850, 805, 849, -2399, 533, 533, 835, 820, 336, 261, 578, 548, 563, 577, 532, 532, 832, 772, 562,
  562, 547, 547, 305, 275, 560, 515, 290, 290, 288, 258
];
const TAB32 = [
  130, 162, 193, 209, 44, 28, 76, 140, 9, 9, 9, 9, 9, 9, 9, 9, 190, 254, 222, 238, 126, 94, 157, 157, 109, 61, 173,
  205
];
const TAB33 = [252, 236, 220, 204, 188, 172, 156, 140, 124, 108, 92, 76, 60, 44, 28, 12];
const TABINDEX = [
  0, 32, 64, 98, 0, 132, 180, 218, 292, 364, 426, 538, 648, 746, 0, 1126, 1460, 1460, 1460, 1460, 1460, 1460, 1460,
  1460, 1842, 1842, 1842, 1842, 1842, 1842, 1842, 1842
];
const LINBITS = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 6, 8, 10, 13, 4, 5, 6, 7, 8, 9, 11, 13
];
// alias reduction cs, ca
const AA = [
  [0.85749293, 0.881742, 0.94962865, 0.98331459, 0.99551782, 0.99916056, 0.9998992, 0.99999316],
  [0.51449576, 0.47173197, 0.31337745, 0.1819132, 0.09457419, 0.04096558, 0.01419856, 0.00369997]
];
const TWID9 = [
  0.73727734, 0.79335334, 0.84339145, 0.88701083, 0.92387953, 0.95371695, 0.97629601, 0.99144486, 0.99904822,
  0.67559021, 0.60876143, 0.53729961, 0.46174861, 0.38268343, 0.3007058, 0.21643961, 0.13052619, 0.04361938
];
const TWID3 = [0.79335334, 0.92387953, 0.99144486, 0.60876143, 0.38268343, 0.13052619];
// folded IMDCT windows: normal; short-window transition (stop block first half, start block second half)
const MDCT_WINDOW = [
  [0.99904822, 0.99144486, 0.97629601, 0.95371695, 0.92387953, 0.88701083, 0.84339145, 0.79335334, 0.73727734, 0.04361938, 0.13052619, 0.21643961, 0.3007058, 0.38268343, 0.46174861, 0.53729961, 0.60876143, 0.67559021],
  [1, 1, 1, 1, 1, 1, 0.99144486, 0.92387953, 0.79335334, 0, 0, 0, 0, 0, 0, 0.13052619, 0.38268343, 0.60876143]
];
// DCT-II
const SEC = [
  10.19000816, 0.50060302, 0.50241929, 3.40760851, 0.50547093, 0.52249861, 2.05778098, 0.51544732, 0.56694406,
  1.4841646, 0.53104258, 0.6468218, 1.16943991, 0.55310392, 0.7881546, 0.97256821, 0.58293498, 1.06067765,
  0.83934963, 0.62250412, 1.72244716, 0.74453628, 0.67480832, 5.10114861
];
// synthesis window, pairs per tap
const WIN = [
  -1, 26, -31, 208, 218, 401, -519, 2063, 2000, 4788, -5517, 7134, 5959, 35640, -39336, 74992, -1, 24, -35, 202, 222,
  347, -581, 2080, 1952, 4425, -5879, 7640, 5288, 33791, -41176, 74856, -1, 21, -38, 196, 225, 294, -645, 2087, 1893,
  4063, -6237, 8092, 4561, 31947, -43006, 74630, -1, 19, -41, 190, 227, 244, -711, 2085, 1822, 3705, -6589, 8492,
  3776, 30112, -44821, 74313, -1, 17, -45, 183, 228, 197, -779, 2075, 1739, 3351, -6935, 8840, 2935, 28289, -46617,
  73908, -1, 16, -49, 176, 228, 153, -848, 2057, 1644, 3004, -7271, 9139, 2037, 26482, -48390, 73415, -2, 14, -53,
  169, 227, 111, -919, 2032, 1535, 2663, -7597, 9389, 1082, 24694, -50137, 72835, -2, 13, -58, 161, 224, 72, -991,
  2001, 1414, 2330, -7910, 9592, 70, 22929, -51853, 72169, -2, 11, -63, 154, 221, 36, -1064, 1962, 1280, 2006, -8209,
  9750, -998, 21189, -53534, 71420, -2, 10, -68, 147, 215, 2, -1137, 1919, 1131, 1692, -8491, 9863, -2122, 19478,
  -55178, 70590, -3, 9, -73, 139, 208, -29, -1210, 1870, 970, 1388, -8755, 9935, -3300, 17799, -56778, 69679, -3, 8,
  -79, 132, 200, -57, -1283, 1817, 794, 1095, -8998, 9966, -4533, 16155, -58333, 68692, -4, 7, -85, 125, 189, -83,
  -1356, 1759, 605, 814, -9219, 9959, -5818, 14548, -59838, 67629, -4, 7, -91, 117, 177, -106, -1428, 1698, 402, 545,
  -9416, 9916, -7154, 12980, -61289, 66494, -5, 6, -97, 111, 163, -127, -1498, 1634, 185, 288, -9585, 9838, -8540,
  11455, -62684, 65290
];

const POW43 = Float64Array.from({ length: 16 + 8191 }, (_, i) => Math.pow(i, 4 / 3));
const BITRATE = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
// by the 2-bit version field
const RATE = [[11025, 12000, 8000], null, [22050, 24000, 16000], [44100, 48000, 32000]];
const SAMPLES_PER_FRAME = 576;        // MPEG-2 and MPEG-2.5; MPEG-1 frames carry 1152 (header().samples)
const MAX_RESERVOIR = 511;

// Frame header at offset o, or null when there is no Layer III frame of a known bit rate there.
function header(bytes, o = 0) {
  if (o < 0 || o + 4 > bytes.length || bytes[o] !== 0xff) return null;
  const b1 = bytes[o + 1], b2 = bytes[o + 2], b3 = bytes[o + 3], v = (b1 >> 3) & 3;
  if ((b1 & 0xe0) !== 0xe0 || v === 1 || ((b1 >> 1) & 3) !== 1) return null;   // sync, version, Layer III
  const mpeg1 = v === 3, kbps = BITRATE[mpeg1 ? 1 : 2][b2 >> 4], rate = RATE[v][(b2 >> 2) & 3];
  if (!kbps || !rate) return null;                                               // free format, bad index
  const samples = mpeg1 ? 1152 : 576;
  return { version: mpeg1 ? 1 : v === 2 ? 2 : 2.5, rate, bitrate: kbps * 1000, samples,
    size: Math.floor(samples * 125 * kbps / rate) + ((b2 >> 1) & 1), mono: (b3 >> 6) === 3, crc: !(b1 & 1) };
}
// Frames to decode before a cut so the output from the cut on is the continuous decode, for a constant bit rate: a
// granule's output depends on its own spectrum, the previous granule's (IMDCT overlap) and the one before that (the
// 15-slot synthesis history comes from the previous granule's subband samples), so 2 frames of 576 samples or 1 of
// 1152; the first of those needs main_data_begin (at most 255 or 511) bytes of main data from the frames before it.
function primeFrames(h) {
  const mpeg1 = h.version === 1, payload = Math.floor(h.samples * 125 * h.bitrate / 1000 / h.rate) - 4 - (h.crc ? 2 : 0) - (mpeg1 ? 17 : 9);
  return (mpeg1 ? 1 : 2) + Math.ceil((mpeg1 ? 511 : 255) / payload);
}
const PRIME_FRAMES = primeFrames(header(Uint8Array.of(0xff, 0xf3, 0x38, 0xc4)));   // the observed stream: 5
// Every frame of a run of back-to-back mono frames of one sampling rate, which must fill the bytes exactly.
function scan(bytes, path) {
  const first = header(bytes, 0);
  if (!first) throw coreError('mp3.format', { path });
  if (!first.mono) throw coreError('mp3.channels', { path });
  const offsets = [];
  for (let o = 0; o < bytes.length;) {
    const h = header(bytes, o);
    if (!h || h.rate !== first.rate) throw coreError('mp3.format', { path });
    if (!h.mono) throw coreError('mp3.channels', { path });
    if (o + h.size > bytes.length) throw coreError('mp3.format', { path });
    offsets.push(o); o += h.size;
  }
  return { rate: first.rate, version: first.version, bitrate: first.bitrate, samplesPerFrame: first.samples,
    frames: offsets.length, samples: offsets.length * first.samples, offsets, trailing: 0 };
}

// Scratch shared by all decodes (decoding is synchronous).
const SIDE = { buf: null, pos: 0, limit: 0 }, MAIN = { buf: new Uint8Array(MAX_RESERVOIR + 2304 + 16), pos: 0, limit: 0 };
// GRBUF is two granules long like minimp3's grbuf[2][576]: the 8 kHz mixed-block table runs past the first.
const GRBUF = new Float64Array(2 * 576), TMP = new Float64Array(2 * 576), PCM = new Float64Array(576), LINS = new Float64Array(33 * 32);
const SCF = new Float64Array(40), ISCF = new Uint8Array(40), IST_POS = new Uint8Array(39), SCF_SIZE = new Uint8Array(4);
const CO = new Float64Array(9), SI = new Float64Array(9), CO3 = new Float64Array(3), SI3 = new Float64Array(3);
const S3 = new Float64Array(3), R3 = new Float64Array(3), R0 = new Float64Array(3);
const T18 = new Float64Array(18), T32 = new Float64Array(32);
const granuleInfo = () => ({ part23: 0, bigValues: 0, globalGain: 0, sfc: 0, sfb: SCF_LONG[0], nLong: 22, nShort: 0, blockType: 0,
  mixed: 0, table: [0, 0, 0], region: [0, 0, 0], subblockGain: [0, 0, 0], preflag: 0, scalefacScale: 0, count1Table: 0, scfsi: 0 });
const GR = [granuleInfo(), granuleInfo()];
function makeState() {
  return { reserv: new Uint8Array(MAX_RESERVOIR), reservLen: 0, overlap: new Float64Array(18 * 32), qmf: new Float64Array(15 * 32), missing: 0 };
}

// minimp3 get_bits: n bits (up to 24) at bs.pos, 0 once past bs.limit.
function getBits(bs, n) {
  const s = bs.pos & 7, buf = bs.buf;
  let p = bs.pos >> 3;
  if ((bs.pos += n) > bs.limit) return 0;
  let next = buf[p++] & (255 >> s), cache = 0, shl = n + s;
  while ((shl -= 8) > 0) { cache |= next << shl; next = buf[p++]; }
  return cache | (next >> -shl);
}

// L3_read_side_info for one channel: main_data_begin, or -1 for impossible side information.
function sideInfo(bs, mpeg1, sr) {
  let mdb, scfsi = 0, part23Sum = 0;
  if (mpeg1) { mdb = getBits(bs, 9); getBits(bs, 5); scfsi = getBits(bs, 4); }
  else mdb = getBits(bs, 9) >> 1;
  for (let gr = 0; gr < (mpeg1 ? 2 : 1); gr++) {
    const g = GR[gr];
    let tables;
    g.part23 = getBits(bs, 12); part23Sum += g.part23;
    g.bigValues = getBits(bs, 9);
    if (g.bigValues > 288) return -1;
    g.globalGain = getBits(bs, 8);
    g.sfc = getBits(bs, mpeg1 ? 4 : 9);
    g.sfb = SCF_LONG[sr]; g.nLong = 22; g.nShort = 0;
    if (getBits(bs, 1)) {
      g.blockType = getBits(bs, 2);
      if (!g.blockType) return -1;
      g.mixed = getBits(bs, 1);
      g.region[0] = 7; g.region[1] = 255; g.region[2] = 255;
      if (g.blockType === 2) {
        scfsi = 0;                                       // a short granule anywhere in the frame turns scfsi off
        if (!g.mixed) { g.region[0] = 8; g.sfb = SCF_SHORT[sr]; g.nLong = 0; g.nShort = 39; }
        else {
          g.sfb = SCF_MIXED[sr]; g.nLong = mpeg1 ? 8 : 6; g.nShort = 30;
          // MPEG-2 16-24 kHz: region 1 starts at line 36 as in the ISO reference decoder and FFmpeg (minimp3 counts 8
          // mixed-table bands, line 48). 8 kHz is left as in minimp3.
          if (!mpeg1 && sr !== 1) g.region[0] = 5;
        }
      }
      tables = getBits(bs, 10) << 5;
      for (let w = 0; w < 3; w++) g.subblockGain[w] = getBits(bs, 3);
    } else {
      g.blockType = 0; g.mixed = 0;
      tables = getBits(bs, 15);
      g.region[0] = getBits(bs, 4); g.region[1] = getBits(bs, 3); g.region[2] = 255;
    }
    g.table[0] = tables >> 10; g.table[1] = (tables >> 5) & 31; g.table[2] = tables & 31;
    g.preflag = mpeg1 ? getBits(bs, 1) : g.sfc >= 500 ? 1 : 0;
    g.scalefacScale = getBits(bs, 1);
    g.count1Table = getBits(bs, 1);
    g.scfsi = gr === 1 ? scfsi : 0;
  }
  return part23Sum + bs.pos > bs.limit + mdb * 8 ? -1 : mdb;
}

// L3_read_scalefactors and L3_decode_scalefactors: SCF[band] = the dequantizer gain of each scale factor band.
function scalefactors(bs, g, mpeg1) {
  const part = SCF_PARTITIONS[(g.nShort ? 1 : 0) + (g.nLong ? 0 : 1)], shift = g.scalefacScale + 1;
  let p = 0, scfsi = g.scfsi;
  if (mpeg1) {
    const c = SCFC_DECODE[g.sfc];
    SCF_SIZE[0] = SCF_SIZE[1] = c >> 2; SCF_SIZE[2] = SCF_SIZE[3] = c & 3;
  } else {
    let k = 0, modprod;
    for (let sfc = g.sfc; sfc >= 0; sfc -= modprod, k += 4) {
      modprod = 1;
      for (let i = 3; i >= 0; i--) { SCF_SIZE[i] = Math.floor(sfc / modprod) % MOD[k + i]; modprod *= MOD[k + i]; }
    }
    p = k; scfsi = -16;
  }
  let s = 0;
  for (let i = 0; i < 4 && part[p + i]; i++, scfsi *= 2) {
    const cnt = part[p + i];
    if (scfsi & 8) for (let k = 0; k < cnt; k++) ISCF[s + k] = IST_POS[s + k];      // MPEG-1: reuse granule 0's
    else {
      const bits = SCF_SIZE[i];
      if (!bits) for (let k = 0; k < cnt; k++) ISCF[s + k] = IST_POS[s + k] = 0;
      else {
        const max = scfsi < 0 ? (1 << bits) - 1 : -1;
        for (let k = 0; k < cnt; k++) { const v = getBits(bs, bits); IST_POS[s + k] = v === max ? 255 : v; ISCF[s + k] = v; }
      }
    }
    s += cnt;
  }
  ISCF[s] = ISCF[s + 1] = ISCF[s + 2] = 0;
  if (g.nShort) {
    const sh = 3 - shift;
    for (let i = 0; i < g.nShort; i += 3) for (let w = 0; w < 3; w++) ISCF[g.nLong + i + w] += g.subblockGain[w] << sh;
  } else if (g.preflag) for (let i = 0; i < 10; i++) ISCF[11 + i] += PREAMP[i];
  // 2^((global_gain - 210) / 4 - scale factor) with minimp3's output scaling (BITS_DEQUANTIZER_OUT = -1)
  const gainExp = g.globalGain - 214;
  for (let i = 0; i < g.nLong + g.nShort; i++) SCF[i] = Math.pow(2, (gainExp - (ISCF[i] << shift)) / 4);
}

// L3_huffman: the big values with their tables and linbits, then count1 quadruples, up to bit limit.
function huffman(dst, bs, g, limit) {
  const buf = bs.buf, end = bs.limit >> 3, sfb = g.sfb;
  let one = 0, ireg = 0, bigValCnt = g.bigValues, si = 0, sc = 0, d = 0, np;
  let ptr = bs.pos >> 3, cache = 0, sh = (bs.pos & 7) - 8;
  for (let k = 0; k < 4; k++) cache = (cache << 8) | (ptr + k < end ? buf[ptr + k] : 0);
  cache <<= bs.pos & 7; ptr += 4;
  // bit position: ptr * 8 - 24 + sh; refill: while (sh >= 0 && ptr < end) { cache |= buf[ptr++] << sh; sh -= 8; }
  while (bigValCnt > 0 && ptr * 8 - 24 + sh <= limit) {
    const tab = g.table[Math.min(ireg, 2)], cb = TABINDEX[tab], linbits = LINBITS[tab];
    let sfbCnt = g.region[Math.min(ireg, 2)];
    ireg++;
    do {
      np = sfb[si++] >> 1;
      let pairs = Math.min(bigValCnt, np);
      one = SCF[sc++];
      do {
        let w = 5, leaf = TABS[cb + (cache >>> 27)];
        if (ptr * 8 - 24 + sh > limit) break;
        while (leaf < 0) {
          cache <<= w; sh += w;
          w = leaf & 7;
          leaf = TABS[cb + (cache >>> (32 - w)) - (leaf >> 3)];
        }
        cache <<= leaf >> 8; sh += leaf >> 8;
        for (let j = 0; j < 2; j++, d++, leaf >>= 4) {
          let lsb = leaf & 15;
          if (lsb === 15 && linbits) {
            lsb += cache >>> (32 - linbits); cache <<= linbits; sh += linbits;
            while (sh >= 0 && ptr < end) { cache |= buf[ptr++] << sh; sh -= 8; }
            dst[d] = cache < 0 ? -one * POW43[lsb] : one * POW43[lsb];
          } else dst[d] = cache < 0 ? -POW43[lsb] * one : POW43[lsb] * one;
          if (lsb) { cache <<= 1; sh++; }
        }
        while (sh >= 0 && ptr < end) { cache |= buf[ptr++] << sh; sh -= 8; }
      } while (--pairs);
    } while ((bigValCnt -= np) > 0 && --sfbCnt >= 0);
  }
  const c1 = g.count1Table ? TAB33 : TAB32;
  for (np = 1 - bigValCnt; ; d += 4) {
    let leaf = c1[cache >>> 28];
    if (!(leaf & 8)) leaf = c1[(leaf >> 3) + ((cache << 4) >>> (32 - (leaf & 3)))];
    cache <<= leaf & 7; sh += leaf & 7;
    if (ptr * 8 - 24 + sh > limit) break;
    if (!--np) { np = sfb[si++] >> 1; if (!np) break; one = SCF[sc++]; }
    if (leaf & 128) { dst[d] = cache < 0 ? -one : one; cache <<= 1; sh++; }
    if (leaf & 64) { dst[d + 1] = cache < 0 ? -one : one; cache <<= 1; sh++; }
    if (!--np) { np = sfb[si++] >> 1; if (!np) break; one = SCF[sc++]; }
    if (leaf & 32) { dst[d + 2] = cache < 0 ? -one : one; cache <<= 1; sh++; }
    if (leaf & 16) { dst[d + 3] = cache < 0 ? -one : one; cache <<= 1; sh++; }
    while (sh >= 0 && ptr < end) { cache |= buf[ptr++] << sh; sh -= 8; }
  }
  bs.pos = limit;
}

// L3_reorder: short-block lines from window-major to frequency-major order.
function reorder(g, at, sfb, si) {
  let src = at, n = 0, len;
  for (; (len = sfb[si]) !== 0; si += 3, src += 2 * len) {
    for (let i = 0; i < len; i++, src++) { TMP[n++] = g[src]; TMP[n++] = g[src + len]; TMP[n++] = g[src + 2 * len]; }
  }
  for (let i = 0; i < n; i++) g[at + i] = TMP[i];
}
function antialias(g, nbands) {
  for (let at = 0; nbands > 0; nbands--, at += 18) {
    for (let i = 0; i < 8; i++) {
      const u = g[at + 18 + i], d = g[at + 17 - i];
      g[at + 18 + i] = u * AA[0][i] - d * AA[1][i];
      g[at + 17 - i] = u * AA[1][i] + d * AA[0][i];
    }
  }
}
function dct3x9(y) {
  let s0 = y[0], s2 = y[2], s4 = y[4], s6 = y[6], s8 = y[8], t0 = s0 + s6 * 0.5, t2, t4;
  s0 -= s6;
  t4 = (s4 + s2) * 0.93969262;
  t2 = (s8 + s2) * 0.76604444;
  s6 = (s4 - s8) * 0.17364818;
  s4 += s8 - s2;
  s2 = s0 - s4 * 0.5;
  y[4] = s4 + s0;
  s8 = t0 - t2 + s6;
  s0 = t0 - t4 + t2;
  s4 = t0 + t4 - s6;
  let s1 = y[1], s3 = y[3], s5 = y[5], s7 = y[7];
  s3 *= 0.86602540;
  t0 = (s5 + s1) * 0.98480775;
  t4 = (s5 - s7) * 0.34202014;
  t2 = (s1 + s7) * 0.64278761;
  s1 = (s1 - s5 - s7) * 0.86602540;
  s5 = t0 - s3 - t2;
  s7 = t4 - s3 - t0;
  s3 = t4 + s3 - t2;
  y[0] = s4 - s7; y[1] = s2 + s1; y[2] = s0 - s3; y[3] = s8 + s5;
  y[5] = s8 - s5; y[6] = s0 + s3; y[7] = s2 - s1; y[8] = s4 + s7;
}
// The IMDCTs keep, per subband, the windowed second half of the last block (18 samples to add to the next granule),
// as the ISO decoder and FFmpeg do. minimp3 keeps it unwindowed and windows it with the next block's first-half window,
// which is the same for the block sequences the standard allows but not for the two long subbands of a mixed block
// next to a start, short or stop block. Windows are in minimp3's folded form: w[i] and w[9 + i] pair samples i and
// 17 - i; MDCT_WINDOW[1] is the stop block's first half and, mirrored, the start block's second half.
function imdct36(g, at, ov, oat, w1, w2, nbands) {
  for (let j = 0; j < nbands; j++, at += 18, oat += 18) {
    CO[0] = -g[at]; SI[0] = g[at + 17];
    for (let i = 0; i < 4; i++) {
      SI[8 - 2 * i] = g[at + 4 * i + 1] - g[at + 4 * i + 2];
      CO[1 + 2 * i] = g[at + 4 * i + 1] + g[at + 4 * i + 2];
      SI[7 - 2 * i] = g[at + 4 * i + 4] - g[at + 4 * i + 3];
      CO[2 + 2 * i] = -(g[at + 4 * i + 3] + g[at + 4 * i + 4]);
    }
    dct3x9(CO); dct3x9(SI);
    SI[1] = -SI[1]; SI[3] = -SI[3]; SI[5] = -SI[5]; SI[7] = -SI[7];
    for (let i = 0; i < 9; i++) {
      const sum = CO[i] * TWID9[9 + i] + SI[i] * TWID9[i], next = CO[i] * TWID9[i] - SI[i] * TWID9[9 + i];
      g[at + i] = ov[oat + i] - sum * w1[9 + i];
      g[at + 17 - i] = ov[oat + 17 - i] + sum * w1[i];
      ov[oat + i] = next * w2[i];
      ov[oat + 17 - i] = next * w2[9 + i];
    }
  }
}
function idct3(x0, x1, x2, dst) {
  const m1 = x1 * 0.86602540, a1 = x0 - x2 * 0.5;
  dst[1] = x0 + x2; dst[0] = a1 + m1; dst[2] = a1 - m1;
}
// One 12-point IMDCT of short window w (lines w, w + 3, ...): S3 = first half, R3 = second half, both unwindowed.
function imdct12(x, w) {
  idct3(-x[w], x[w + 6] + x[w + 3], x[w + 12] + x[w + 9], CO3);
  idct3(x[w + 15], x[w + 12] - x[w + 9], x[w + 6] - x[w + 3], SI3);
  SI3[1] = -SI3[1];
  for (let i = 0; i < 3; i++) { S3[i] = CO3[i] * TWID3[3 + i] + SI3[i] * TWID3[i]; R3[i] = CO3[i] * TWID3[i] - SI3[i] * TWID3[3 + i]; }
}
// Three short windows at samples 6, 12 and 18 of the 36-sample block.
function imdctShort(g, at, ov, oat, nbands) {
  for (; nbands > 0; nbands--, oat += 18, at += 18) {
    for (let i = 0; i < 18; i++) T18[i] = g[at + i];
    for (let i = 0; i < 6; i++) g[at + i] = ov[oat + i];
    imdct12(T18, 0);
    for (let i = 0; i < 3; i++) {
      g[at + 6 + i] = ov[oat + 6 + i] - S3[i] * TWID3[5 - i];
      g[at + 11 - i] = ov[oat + 11 - i] + S3[i] * TWID3[2 - i];
      R0[i] = R3[i];
    }
    imdct12(T18, 1);
    for (let i = 0; i < 3; i++) {
      g[at + 12 + i] = R0[i] * TWID3[2 - i] - S3[i] * TWID3[5 - i] + ov[oat + 12 + i];
      g[at + 17 - i] = R0[i] * TWID3[5 - i] + S3[i] * TWID3[2 - i] + ov[oat + 17 - i];
      R0[i] = R3[i];
    }
    imdct12(T18, 2);
    for (let i = 0; i < 3; i++) {
      ov[oat + i] = R0[i] * TWID3[2 - i] - S3[i] * TWID3[5 - i];
      ov[oat + 5 - i] = R0[i] * TWID3[5 - i] + S3[i] * TWID3[2 - i];
      ov[oat + 6 + i] = R3[i] * TWID3[2 - i];
      ov[oat + 11 - i] = R3[i] * TWID3[5 - i];
      ov[oat + 12 + i] = ov[oat + 15 + i] = 0;
    }
  }
}
// Long subbands of a mixed block use the normal window on both halves; a start block ends, a stop block begins, with
// the short-window transition.
function imdctGranule(g, ov, blockType, nLongBands) {
  const [normal, transition] = MDCT_WINDOW;
  if (nLongBands) imdct36(g, 0, ov, 0, normal, normal, nLongBands);
  if (blockType === 2) imdctShort(g, 18 * nLongBands, ov, 18 * nLongBands, 32 - nLongBands);
  else imdct36(g, 18 * nLongBands, ov, 18 * nLongBands, blockType === 3 ? transition : normal, blockType === 1 ? transition : normal, 32 - nLongBands);
}
function changeSign(g) {
  for (let b = 0, at = 18; b < 32; b += 2, at += 36) for (let i = 1; i < 18; i += 2) g[at + i] = -g[at + i];
}
// mp3d_DCT_II on each of the n time slots (column k of the 32 x 18 subband matrix).
function dct2(g, n) {
  const t = T32;
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < 8; i++) {
      const x0 = g[k + i * 18], x1 = g[k + (15 - i) * 18], x2 = g[k + (16 + i) * 18], x3 = g[k + (31 - i) * 18];
      const t0 = x0 + x3, t1 = x1 + x2, t2 = (x1 - x2) * SEC[3 * i], t3 = (x0 - x3) * SEC[3 * i + 1];
      t[i] = t0 + t1; t[8 + i] = (t0 - t1) * SEC[3 * i + 2]; t[16 + i] = t3 + t2; t[24 + i] = (t3 - t2) * SEC[3 * i + 2];
    }
    for (let b = 0; b < 32; b += 8) {
      let x0 = t[b], x1 = t[b + 1], x2 = t[b + 2], x3 = t[b + 3], x4 = t[b + 4], x5 = t[b + 5], x6 = t[b + 6], x7 = t[b + 7], xt;
      xt = x0 - x7; x0 += x7;
      x7 = x1 - x6; x1 += x6;
      x6 = x2 - x5; x2 += x5;
      x5 = x3 - x4; x3 += x4;
      x4 = x0 - x3; x0 += x3;
      x3 = x1 - x2; x1 += x2;
      t[b] = x0 + x1;
      t[b + 4] = (x0 - x1) * 0.70710677;
      x5 = x5 + x6;
      x6 = (x6 + x7) * 0.70710677;
      x7 = x7 + xt;
      x3 = (x3 + x4) * 0.70710677;
      x5 -= x7 * 0.198912367;                  // rotate by PI/8
      x7 += x5 * 0.382683432;
      x5 -= x7 * 0.198912367;
      x0 = xt - x6; xt += x6;
      t[b + 1] = (xt + x7) * 0.50979561;
      t[b + 2] = (x4 + x3) * 0.54119611;
      t[b + 3] = (x0 - x5) * 0.60134488;
      t[b + 5] = (x0 + x5) * 0.89997619;
      t[b + 6] = (x4 - x3) * 1.30656302;
      t[b + 7] = (xt - x7) * 2.56291556;
    }
    let y = k;
    for (let i = 0; i < 7; i++, y += 4 * 18) {
      g[y] = t[i];
      g[y + 18] = t[16 + i] + t[24 + i] + t[25 + i];
      g[y + 36] = t[8 + i] + t[9 + i];
      g[y + 54] = t[17 + i] + t[24 + i] + t[25 + i];
    }
    g[y] = t[7]; g[y + 18] = t[23] + t[31]; g[y + 36] = t[15]; g[y + 54] = t[31];
  }
}
// The synthesis works on minimp3's lins layout with 2 lanes instead of 4: minimp3 offset 4p + lane (lane 0 or 2)
// is 2p + lane / 2 here, so its row of 64 is 32.
function synthPair(dst, at, z, p) {
  let a = (z[p + 14 * 32] - z[p]) * 29;
  a += (z[p + 1 * 32] + z[p + 13 * 32]) * 213;
  a += (z[p + 12 * 32] - z[p + 2 * 32]) * 459;
  a += (z[p + 3 * 32] + z[p + 11 * 32]) * 2037;
  a += (z[p + 10 * 32] - z[p + 4 * 32]) * 5153;
  a += (z[p + 5 * 32] + z[p + 9 * 32]) * 6574;
  a += (z[p + 8 * 32] - z[p + 6 * 32]) * 37489;
  a += z[p + 7 * 32] * 75038;
  dst[at] = a;
  p++;
  a = z[p + 14 * 32] * 104;
  a += z[p + 12 * 32] * 1567;
  a += z[p + 10 * 32] * 9727;
  a += z[p + 8 * 32] * 64019;
  a += z[p + 6 * 32] * -9975;
  a += z[p + 4 * 32] * -45;
  a += z[p + 2 * 32] * 146;
  a += z[p] * -5;
  dst[at + 16] = a;
}
function synth(x, xat, dst, at, z, lat) {
  const zl = lat + 15 * 32;
  z[zl + 30] = x[xat + 18 * 16]; z[zl + 31] = x[xat];
  z[zl + 62] = x[xat + 1 + 18 * 16]; z[zl + 63] = x[xat + 1];
  synthPair(dst, at, z, lat + 30);
  synthPair(dst, at + 32, z, lat + 30 + 32);
  let w = 0;
  for (let i = 14; i >= 0; i--) {
    z[zl + 2 * i] = x[xat + 18 * (31 - i)];
    z[zl + 2 * i + 1] = x[xat + 1 + 18 * (31 - i)];
    z[zl + 2 * (i + 16)] = x[xat + 1 + 18 * (1 + i)];
    z[zl + 2 * (i - 16) + 1] = x[xat + 18 * (1 + i)];
    let a0 = 0, a1 = 0, b0 = 0, b1 = 0;
    for (let k = 0; k < 8; k++) {
      const w0 = WIN[w++], w1 = WIN[w++], vz = zl + 2 * i - k * 32, vy = zl + 2 * i - (15 - k) * 32;
      const z0 = z[vz], z1 = z[vz + 1], y0 = z[vy], y1 = z[vy + 1];
      b0 += z0 * w1 + y0 * w0; b1 += z1 * w1 + y1 * w0;
      if (k & 1) { a0 += y0 * w1 - z0 * w0; a1 += y1 * w1 - z1 * w0; }
      else { a0 += z0 * w0 - y0 * w1; a1 += z1 * w0 - y1 * w1; }
    }
    dst[at + 15 - i] = a0; dst[at + 17 + i] = b0; dst[at + 47 - i] = a1; dst[at + 49 + i] = b1;
  }
}
// mp3d_synth_granule: 576 samples (in 16-bit units) into PCM, keeping 15 slots of history in state.qmf.
function synthGranule(state, g) {
  dct2(g, 18);
  LINS.set(state.qmf, 0); LINS.fill(0, 15 * 32, 15 * 32 + 18 * 32);
  for (let i = 0; i < 18; i += 2) synth(g, i, PCM, 32 * i, LINS, 32 * i);
  state.qmf.set(LINS.subarray(18 * 32, 18 * 32 + 15 * 32));
}
// Nearest 16-bit value, ties to even, clipped: FFmpeg's lrintf(x * 32768) with av_clip_int16.
function s16(v) {
  if (v >= 32767) return 32767;
  if (v <= -32768) return -32768;
  let r = Math.round(v);
  if (r - v === 0.5 && (r & 1)) r--;
  return r;
}

// One frame into out at sample offset at (out null: decode only, to carry the state on).
function decodeFrame(bytes, o, state, out, at, toInt) {
  const h = header(bytes, o), mpeg1 = h.version === 1, b1 = bytes[o + 1];
  const mySr = ((bytes[o + 2] >> 2) & 3) + (((b1 >> 3) & 1) + ((b1 >> 4) & 1)) * 3, sr = mySr - (mySr ? 1 : 0);
  SIDE.buf = bytes; SIDE.pos = (o + 4 + (h.crc ? 2 : 0)) * 8; SIDE.limit = (o + h.size) * 8;
  const mdb = sideInfo(SIDE, mpeg1, sr), ngr = mpeg1 ? 2 : 1;
  const start = SIDE.pos >> 3, frameBytes = o + h.size - start, main = MAIN.buf;
  let have = 0, pos = -1;
  if (mdb >= 0) {
    have = Math.min(state.reservLen, mdb);
    main.set(state.reserv.subarray(state.reservLen - have, state.reservLen), 0);
    pos = (have - mdb) * 8;                 // negative: the granule data starts before the bytes we have
  } else for (let gr = 0; gr < ngr; gr++) Object.assign(GR[gr], { blockType: 0, mixed: 0, nLong: 22, nShort: 0, sfb: SCF_LONG[sr] });
  main.set(bytes.subarray(start, start + frameBytes), have);
  const total = have + frameBytes;
  main.fill(0, total, total + 16);
  MAIN.limit = total * 8;
  IST_POS.fill(0);
  for (let gr = 0; gr < ngr; gr++) {
    const g = GR[gr];
    GRBUF.fill(0);
    if (pos < 0) {                          // no data: silence through the IMDCT and the filterbank, as FFmpeg does
      state.missing++;
      if (mdb >= 0) pos += g.part23;
    } else {
      MAIN.pos = pos;
      scalefactors(MAIN, g, mpeg1);
      huffman(GRBUF, MAIN, g, pos + g.part23);
      pos = MAIN.pos;
    }
    const nLongBands = g.mixed ? 2 << (mySr === 2 ? 1 : 0) : 0;
    let aaBands = 31;
    if (g.nShort) { aaBands = nLongBands - 1; reorder(GRBUF, nLongBands * 18, g.sfb, g.nLong); }
    antialias(GRBUF, aaBands);
    imdctGranule(GRBUF, state.overlap, g.blockType, nLongBands);
    changeSign(GRBUF);
    synthGranule(state, GRBUF);
    if (out) {
      if (toInt) for (let i = 0; i < 576; i++) out[at + i] = s16(PCM[i]);
      else for (let i = 0; i < 576; i++) out[at + i] = PCM[i] / 32768;
    }
    at += 576;
  }
  // L3_save_reservoir: what follows the last granule's data, at most 511 bytes.
  let p = pos > 0 ? (pos + 7) >> 3 : 0, remains = total - p;
  if (remains > MAX_RESERVOIR) { p += remains - MAX_RESERVOIR; remains = MAX_RESERVOIR; }
  if (remains > 0) state.reserv.set(main.subarray(p, p + remains));
  state.reservLen = Math.max(0, remains);
  return at;
}
function run(bytes, path, prime, toInt) {
  const info = scan(bytes, path), state = makeState();
  let primed = false;
  if (prime && prime.length) {
    const p = scan(prime, path);
    if (p.rate === info.rate) { for (const o of p.offsets) decodeFrame(prime, o, state, null, 0, false); primed = true; }
  }
  state.missing = 0;
  const out = toInt ? new Int16Array(info.samples) : new Float64Array(info.samples);
  let at = 0;
  for (const o of info.offsets) at = decodeFrame(bytes, o, state, out, at, toInt);
  return { info, out, primed, missing: state.missing };
}
// A run of frames into 16-bit PCM. prime: the frames just before them in the same stream (or null), decoded first and
// discarded so that the bit reservoir, the IMDCT overlap and the filterbank carry over; primeFrames(header) of them
// reproduce the continuous decode. missing counts granules decoded as silence because their data was not given.
function decode(bytes, path, prime = null) {
  const r = run(bytes, path, prime, true);
  return { pcm: r.out, rate: r.info.rate, frames: r.info.frames, samplesPerFrame: r.info.samplesPerFrame,
    trailing: r.info.trailing, primed: r.primed, missing: r.missing };
}
function decodeFloat(bytes, path, prime = null) { return run(bytes, path, prime, false).out; }

const api = { header, scan, decode, decodeFloat, primeFrames, PRIME_FRAMES, SAMPLES_PER_FRAME };
root.VDRMp3 = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
