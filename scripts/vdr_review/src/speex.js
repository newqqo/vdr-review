// Speex decoder: a JavaScript port of the floating-point decoder of libspeex 1.2.1 (narrowband and wideband modes;
// no ultra-wideband, no lost-frame concealment except the wideband DTX case that the bit stream itself selects).
//   Copyright 2002-2008 Xiph.org Foundation
//   Copyright 2002-2008 Jean-Marc Valin
//   Copyright 2005-2007 Analog Devices Inc.
//   Copyright 2005-2008 Commonwealth Scientific and Industrial Research Organisation (CSIRO)
//   Copyright 1993, 2002, 2006 David Rowe
//   Copyright 2003 EpicGames
//   Copyright 1992-1994 Jutta Degener, Carsten Bormann
// libspeex is distributed under the 3-clause BSD license in its COPYING file; this port keeps that license.
// The arithmetic follows the C float build step by step: every float operation is rounded to 32 bits (Math.fround or a
// Float32Array store) and the places where C promotes to double (double literals, exp, sqrt) are computed in double.
// Decoder settings are libspeex's defaults: perceptual enhancement on, output high-pass filter on.
// A raw file is a run of byte-aligned packets as libspeex writes them. After each frame, the bits up to the next byte
// boundary are the terminator padding of speex_bits_insert_terminator if they are '0' then '1's (the packet ends there);
// otherwise they start the next frame of the same packet. A terminator code (15) also ends the packet. Frames have the
// bit counts of their submodes. (A packed frame whose first bits look like padding cannot be told apart; the observed
// files hold one frame per packet.)
(function (root) {
'use strict';
const I18N = typeof module !== 'undefined' && module.exports ? require('./i18n_core.js') : root.VDRI18n;
const ui = (key, params) => I18N.t('core.' + key, params);
function coreError(key, params = {}) {
  const error = new Error(ui(key, params));
  error.i18nKey = 'core.' + key; error.i18nParams = { ...params };
  return error;
}
const f32 = Math.fround;
const PRIME_FRAMES = 50;   // 1 s; random-frame streams reconverge to within a few LSB, real speech sooner

// Codebooks: the signed char tables of libspeex, as base64 of Int8Array data (source file and entry count noted).
const B64 = {
  cdbk_nb: 'HhMmIiggLis6KwXu59jfycwUIhzswZ+kPTUvMTVL8suzsQD9+xMWGvfLyUJaSFVESjT818bh7uEbIB4SGAMIBfT9GhxKP/7ZvbOWtjs7SUEsKEdIUlNiWFk8+uHR0PPZ9wcCT//ZxO9XUUEyLRPrvaWp184HEidKCuHkJxgNFwU4LR0K+/P13e749vjnubPrAhAyP1dXBeDYzbwADAY2IgX0IDREQEU7QS0O8OHYv70pMS8l9cy1rPw5MCoqIfXNvPoNAAj4GiDpywAkOExhaW9h/+TZ2NXK1NjuIxDs7eTWHS8mSi0D49DCsJjfODs7ChEuSFRldXt7avnfz826veXhRkPwwqvsUkdWUFVK7ca10+Pf7uctOfTW+wwcJDRAUVIN9+XkFgMCFhoG+tTNAg8KMCsxIu3CrKea6AgRPUQnGBcTEPsMDxsP+NTPxO7g5DQ2PvjQs7pCZVM/PSX0zrXAIRENGQ9NAdbjSEAuMR89LPjRytLiExT/8AAQ9O735uX26jUt9tG1rpeTCBkxTTJBcnV8dnNgWj3308HEtccICxQdAN3P1SgvIyg3Jui0mZDlAxciNEsI49UMPyYjHRgIGQsB8e7V+SUoFezI7e38/gsdMz/+1MK1px45M0ozMi5EQEE0PzdBKxL35t3JuwMGCBHxw6qfAVZdSk5D/9q+0DAnHRkR/w0NHScyM0VSYWL+3NLl8OLz/Pn8Gfv1+ufrIQwfHfjazMG8p9//Ckr+8TtbaWllV1Q++d/O3crRGRFSUfPIrRU6HyoZSEHovqXICf4VCkVLAugLFhkcJiIwIQfj5hEP/w4A/gD6170G/vcTAlVK6r2suc4DC/cCPg==', // lsp_tables_nb.c (640)
  cdbk_nb_low1: '3szxLQIXFTQY3/f/CdTX8+8sFu/6/P8WJhoQAjIb3d731wYA8N4zCPLhzw/fLTEh9dvCyi0L+7gL//T1GBv11S4rIfT3/wH86ce5CwgQEfjs4dc1MPADQej46eDb4M/27wYmBffv0gg0AwYtKCf5+t62HwgB8CtE9e3hBAYA+u/w2vDiAgnZ8P8r9jADA/Dh/T5EKw0D9ggUyAwM/u4W8djcAQcpAAEu+sL89P71rfP+WyH2AAT18E8gJQ4JM+vkyN4AFQnmCxzWyun+8R8eCNm+2dwf5NjSIygWGCEwF94OKCARG/0ZGvPD7wsEHzz65tfADRDmNh/16ff13rnr3t03Mh3q5c7aOSEqOTAaCwDP4Rr88gVOJREAz/TpGg4CAtXv9Ar4/AgSDPoU9Prz5yIPKDEHCA0UFO3q/vgCM80=', // lsp_tables_nb.c (320)
  cdbk_nb_low2: '+jXr6AQaEfzbGRHc8x8D+hsP9h8cGvb22BD5Dw0p9wD8Mvr5DiYWANACAfPtIP3EC+//6N7/I/vlHCwNGQ8q9Q8zI9wUCPz04xPRMfH8EOPZDuIEGff7zfL92OAmBff4/P/qR/0OGu7qGNfn6AYXE/Yn5uVBLQL55vgW9BAPEN37Iev4ABchIgYVJAb56gjb8h8mC/z92eD4IOn69BAU5PwXDcz/Fgbf2PoEwg0F5iMnCwI59Qns5N80+/r+FvLw0CMBxhQNIf+2OO7q4QwG8gT+99EK/R3v+z0OL/QCSNnvXEDLzfHi2tfj5BsJJAnd1lHrFBnw++/dFQ/kMAL+Ce0d2B7u7hLwxw/s9PHb8SHZFerzIwsN2sEdF+UgEgPmKiHAvu8QOAIkAx8V19kIxw4l/hPc7enj8AH9+PYfQL8=', // lsp_tables_nb.c (320)
  cdbk_nb_high1: '5vgdFQQT2SH53Dg2MCgd/OjWvtXEE/4lKfbbxMAS6k1JKBkEE+2+/gsFFQ4a56r8EgEa2wol/xj0xfUU+iLw8CoT5M01IAQKPhX03hsE0NDOzx/569bn/NXqOwIbDPf68PjgxvDj+ykX4t/S8/baNDQB7/cKGuf6Iew1Nxng+9YXFUIF5BQJSx351tkPA+kVBgsB4w4/CjYa6M3PB+nND74BPBkKAOL88RETOygE+yEG6sa6+xf6PCzj8NHjNO0yHBAjHyQA6wYVGxYqB77Y+AcTLgD8PCQt+eP64NkCBvchFM3eEvoTBgsF7eP+KvXT68k5JQLyvfDl2kUwEwLvFOzw3u/nwwpJLRDYwO/j6jgR2Qj1COfu8+0INjkk7+b8BusoKvwUHzUK3ssf7yMAD/rswbcWGR0RCOPZuxIP8fs=', // lsp_tables_nb.c (320)
  cdbk_nb_high2: 'Cy8Q99LgGsAi+yb5LxQCt5390xRGzA/6+a4fFS8zJ/0JANf58coCABvhCdPq2ujoCN8XBTLc7+7N/g0TKwzx9D0mJgcNAAb/Az4JGxbfJt33HtX34P8E/AH79fgmHwv21uvbASsP893t7g8X5jsB6zUI187y5AQVGeTYBdjXBDPf+PgBEcQMGdcRIisTLQfbGPE4/iP2MATR/gX7ygX93/Ye/tTo2gn3KgQGyCzwCdjmEuwKHNfr/A3uIOL9JQ8WHDLYA+PABzPt9RHl2MAY9PnlAyUw/wL32t4uARv6E/MaCiIUGSgy+vkeCegA6UfDFjre/ALP3xke+PrwTQIm+N364jhOHyHsDdkUFgQV+AT6Cq3XCefVD/n03tnb3xMeEN8q5xm8LPH1/BcyDgTZ1RTiPAnsBxAT3yUdEN0HJuU=', // lsp_tables_nb.c (320)
  high_lsp_cdbk: 'Jwzy7OPDvbTgub1ETS4iBfPQ0rivrMTG2ORSXUQtHQPt0eTV3eL489mlpYWgCgr67snEpcjc5fDQtSgc9uQjCSUTAezh1+7n3bywLRv/Lw0A493HzrG32u0FIw726RD4BejYwunl6vDu0rizKxUhAbC6usDIzNnf4drt7fEgIf4H8fHo6d/XyOjHBVlAKRsF99HEn5+E7PfUtx8d/EAwB93HAP3m0f362LSx0AxRNwoJ6NW3x7sQBeTLEh0UAPz1BvMXB+/d29vivMEGGPfyAxXz5cfPsOjX+/D7AS0ZDPkD8frw8fgG89avsKkOAfb91bvS6OTjJAbVyPQMNk8rCTYWAgj01dLM2run+0smIQXzy8Kpp4+dyd7bPjchEBX+79Lj2trQ2dbctbio0OIVAvHHwJ6stBkB0rD0EvkDIgYmHxcE/xQO8dWypegO/TYQAOXk1MitpKf9IjgpJBYU+Pnd1sLPAwz2zqmgvlxGJgm6ucLW2dX1+c6xxs7hIB/6/OcH79q6xuXVreQ7JBQfAuW5sJOetd/g4f4hD/orIfsA6vbl3s/17NelnIfZOSkK7c7axcS67uz44fjxAfLm5yEVIBEB7e3mxq/d6i0eC/UD5tCpva3GA//m7CwKGScF993l2gcKBPfWq5qBNCwcCtHD2Nnv//bf1rbQFfxGNAo=', // high_lsp_tables.c (512)
  high_lsp_cdbk2: '3MIG9/byyBcB5hfQ7wwI+Rcd3OT64+/7KBcKCtLzJAYE4uM+IOD/FvIB/OrTAjYE4sfF9Bv94Qj3BQryIEITCQLn2xfxEtrhBffrDwAWPh4P9PLSTRUhAyId7TICCwna9Ns+AfE2IAYC6BQj6wITGPM3BAkn7R7/60k2IQgSAw8G7dEG/dDOARoUCOnOQfLJ7+Hb5DX/78sBOQv45+LbQAXM0w8XHw8O5xgh/tTI7gbr1QT0EdsU9iIPAg83FfXh+i4ZEPfn+MIcERTg4xoeGe0C8O8azQIyKhO+Fx3+AxPt2yAPBh7eDQv7KB8K1gT3Gve6Ef7pFOrJM+jhFuoP8wP25PA4BMEL7vHu2t0Q+SL/68/RCdsHCEU3FAbf0/b3BvcMRw/91vnoIN3+1u/7AP7fyg303i8XEzcH+EofDhDp5hMM7s/k4ewC8uzRTigN6fUV+hIBLwUmIyAuFggNEPISMxMoJwvm/+8vAsvxH+omFfHwBd81D9pWC/3oMQ389e4cFPTl5iPn3f3swx4KyfTqzMryE+D0LQ/40PcL4Ajw3vMzEib+4O8W/u7kujsb5O327Pf3+OsV+CP+Lf33DAAeB9krG9qlHhoTyfw/Du8NCQ0CBwQGPUj/7x3/6u8I5Ns/LCkDAg4J+kv4+fTx9A0J/B7qvw8A0wT8AQUWCxc=', // high_lsp_tables.c (512)
  gain_cdbk_nb: '4ODgAOS9+yHW+uASx/bKI/Ab1yoT7dgk0xjrKPjy7hwBDsY17qjZJ9oV7iXtFNUmChHQNszG8yHU//Ug9PXeFg4A0i7b3d4F5yziKwb8wTHhK9cr6R7VKdUa8izfAfMb8xLbJdK30yLcGOci3PXsE+cM7iHcu8Ui0wYILury6BL/DdQs2dDmD+Af2yLfD9If6B7cJdcf6SnOFvwy6gLrHO8e3ij5xOQd2irkKtT1FSvwCNQi2cnVFfXdGin3AN4d+HmvcQfw6iHbIeEk5fncEd5Gx0Hb9dAV2BH/LN8G+iH3AOwi60XfOeMh4SPJDP8x3xvqI87f0RHONjNe//vUI/wW2C3ZvucY3wHmFOjp5wz1FdMs59PtEdVp8FIF6wEp8AvfHvOd/DnbIfEs5yXBNtwY4R/LyNoa1/wEJd8N4hgxNKJy++LxFwEm2DjpDNwd7yjRM9vX2QvPIgA67vn8IvAR5SMeBcJBBDC8TNUL9SbuE/Ep6cLZF9YK/inr8/MZ9w3RKunC6BjUPOs67v3MIOoW3CK1ORBa7QMKLeMX2iD7ws0mzSjuNdYN6CDeDuweyLXmJeYgDzvmEeMd+RzMNfTiBR770PsjAgLVKBUQEEvn0+AK1RL2KgkA/zT/B+IkE9D8MOQZ4yDqAOEW4BH2JMDXwiTMDxA64urgBvkJ2iQ=', // gain_table.c (512)
  gain_cdbk_lbr: '4ODgAOHG8BbX6NUOyOrJHfMh1y/82fcd1w/0Jvjx9B8BAtQo6r7WG9oc6SbrDtsfABXONMu55SHb/+0Z7fvkFgZB1Erf0N8J2DnyOu8E0yDhJt8k6RzYJ9Ud9C7eDekc8A/lIvKu8SvhGeAd6wX7JtHBzSHSDAMv5O/jC/YO2CY=', // gain_table_lbr.c (128)
  exc_5_64_table: 'AQXxMb7Q/DLUByUQ7hnm5vETE+XRHDkF7+DXRBX+QDgI8PPm9/ALBtkZ7RbhFNM31QrwL9go7M0D7/Lx6DXs0i4bvCAD7vsJ4RD39v/pMF8vGdfg/Q/nySQp5RQFDQ7qBQLpEi7xEe7e+/gbyUkQAv/vKLIhAAITBDXw8fDk/fMxCPnjG/MgFCDDEA4pLCgYFAcEMMSzEfrQQfEg4rn2/foK/vnjyEPiB/tW+vYABeE8Itr9GAr+HhcY1wxG1Q/vBg0Q8wge8fgFF96e/PMN0OFGDB8ZGOga+SHwCAX18vi/DQr+9wD9vAUjBwDh/+/39xDb7v9F0OQW6/UFMTcXqtwQAg0/zR71DRju+g7tASkJ+xvc1N7b6+Yf2Q8rBfgdFPjszOT/DRre9vcb+AgbvgQM6jEKsyDuA9oM/f8CAgA=', // exc_5_64_table.c (320)
  exc_5_256_table: '+NsF1QVJPScM/cPgAioe/RHlCSIU//sCF/nSGjXRFP7fp83AGwsP3vvIGff/4wEoQ+nwECETBw5VFvb29Pn/NFkdC+zb0vER6OQYAgEAF5sXDv/p7gkF8yYB5OQEGzPmItgjLzYmyub6KucN4twSKfzfF+D5/DP9Ecw40ST+6yQKCN8fEwn72Ar36xMSsu77AObc0c3UEigb/h0x5gIgyh63NgP7JBY1Cv+sy+P7A9Q1zQQWR93/Ifvl+SQR6dkQ98nx7CfdBtnyEjDA7/EJJ1ElvCUv6/qYDQYJ/iMI6RIqLRUh+88J+tXIJwLw51cB/fcR5/X3/woC8vIE//Yc6SjgGvcaBOXpAyrEATH9GwrM2P4SLekR1AP9EdI02NEZSx/PNR7i4Nwm+vHwNuXQAybj4Ory/OnzINkJCNPzIvAxKCAfHBcXIC87vAg+LBny6L/wJEPn2usE3/4qBcEoCxrW6cNP4RfsCuA159wK5vsDALkF9tsB6BXK7wHj5/HlIEQt8Nvu+wEAs0f6A+xHvR3dCuITBBARBQDyEwIcGjsDAhgnN87T7u8h3Q7/AQhX3eMA5Q35F/Ml2DLdDhP58jE2+xb+4/jlJg0bMAzX6/EcB/Do7ewL7AkCDRfsCxvlR7sIAvoWDBAQCfD47wEZASjb30JeNQTq59fWGSPw8Tkf4+AVEMQtD/8HOebR4wsIDxOX+DYbCu8G9P/2BAAX9h8NCwoMwBf9+O0QNBjYEAooBQkA8/nr+Pr56zsQyxLEC9EO7hnz6ATZEOQ2Gr0eG+zMFPQ3DBLwJ/L65jioyQwZGtsGSwDerzbiAfkx6fIVCsLGx9HeD/wish8Z9Qcy9irBDtz8OTc5NSrW/w8oJQ8Z9QYBH/76//nAIhwe/wMVAKj0yBnkKAjk8gkMAvrvFjH65g4c7AT0MiMoDdrG4xEeFjwaytn0OuTBCuv49BrCBvb16vr5BAESAroLDgQNE+jeGEMRM+sNFzbiMAHzUBrw/g38BuId6EnGHuUU/uspLR7l/fvu7M/93Qoq7b3L9QkN8d/N4g8HGeIEHOreNuMn0hQQIvwvSwHUyegH/wnWMvjcKUQA/Pbp8c5AJPflDBna0dsgzzPcAvxF5hMHLUMuDcEuD9EE1w36BeslGsn5If/kCu/A8gDc7139974s6wP0Jvrz9BMNK9X29Ab7Cc8g+wIEBQ/wCusIwvhACE//vs/uBSj74tMB+hXgXe7i6yAV7hYIBdfKUBb2+fjpwEI48uLX0vLj2xvyKv734yIOIfIWBAoaGhwgF7jgAwDyI9ay4AYd7tP7B9/T/ereCPgEzef3O7IV++fQQvHv6M/zGenA+ijo7fU53/gBCszKHCcxIvXD19UKD/EzHg/NIN7+3g4SEAEB/f0BAe4GEDAM+9YHJDAH7PYHDAI2J9olNgT1+NL2BfbeLvQd2yck9Rg4EQ4UGQDn5Df5+xsDCeb4Buj24uHeEgQWFSj/49v461zjC/0LSRcWBwTU9/UV8wsJsv8vcvTb7fv16hMM4gcmLev49zfTOOsHES7HqfobHx8HyPQuFfv0JAMD6ysTDPkJ8gD336UHGgP1QFPh0hkCCQUCAv8U7wr75fgUCO0Q6/PhBQUqGAki7BzDFgvZQOz/4vfsGOfo4xbEBvsp96kOIg/HNEUP/Zo6EAMGPLXgGgfH5eDo6+PwPtIfHuXxBw8=', // exc_5_256_table.c (1280)
  exc_8_128_table: '8gkN4AL2H/b4+Ab8/wrAFwYUDQYI6hAiByrP5AUaBPEpIikgIRgXDggoIgTo1+3xDfMhyhgb1CEb8fEY7Q7cDvcY9Pwl+xDeBQoh8crwDBkMAQIAA//8/AsCyDYb7A360tff9fsHDA7y+wgUBgME+PvWCwjyGf4CDQvqJ/cJBdP3B/cM+SLvmgcC1hIj994L+/4DFi7M5/eiCAv7+/sE+d35NgXgAxj36ghBJf/06fr35DffDv0CEsQp7wjwEfUA9R3kJQnLIfL3B+f59Rrg+BjrFu0T9h3yAAAAAAAAAAD7zAopBuL8ECAW5eog/eT9A90GERcVCAIE0+8OF/zh9f0OARP1Aj34CfQH9gz96GPQFzLb++kACPIjwPsu5w3/z+3xCSIyGQv69/Ds4N/g5Qr4DPE48uAhA/cBQff39v766QkRA+QN4AT+9gTwTAzMBg0h+gTy9/0B8fAcAfELEAkE69vY+hYM8eny7/D39vcN2SkF9xDaGS7RBDHyEf4GEgX63+osMv4BA/oHB/3rJu4i8tc88wYQ6CMT89wYA+/y9iQs1OP9A8r4DDcaBP77AvUW6QIWAefZQs8V+P4K8sQZBgob5xAF/vca8+w6/gc09wIF/PEX/9oXCBv6AOX5J/byGgvT9An7IgTdCivq9Tj5FAEKAeYJXgvl8vMB9QAO+/r2/PH41xX7AeT4Fvch6fz89CcE+QPEUAjvAvoM+wEJDxsfHhsXPS8aCvv49PMF7hnx/PH1DP7+8P76GAwL/AkB9w7TOQwU3RoLwCD29ir89/AgGAcKNPXHHQAIAPoR78jYBxQSDPoQBQf/CQEKHQwQDf4XBwn9/PsSwA035wn3GA7nD/XY4iUB7Rb74Q3+AAf8EL0MQtwY+BLx6RMA0/kEA/MNIwUNIQobFwD59Su2JPQCBfgG3wvw8vv5/RHeG/AL9w8h4QjwB/r5P8nvC/8U0iLiBgkTHPcF6Pjp/h/t8Pvx7gAaEiX78f4RBeUV3ywM5fcRCxnr4fkNIfjn+Qf2BPr3MK7p+AYL6QP9MeMZHwQOEAn87grmAwXU9wnRyQ8JHAEE/S4G+trj4fH6AwAO+gjKziH7AfIh0Br8+/37/fvk6k03/wIKCvfyvs8L3PrsCvYQDAT/8C3Uzh/+GSoX4OoACxTY3djc4Obr8zTqBujsEfv4JOf1FeYGIvgHFP0F5/gS+/f8AfcUFCcw6AkFvxYdBAPV9SD6CRPl9tHyGAr53Pn//Pv7EDUZ5uP89C3G3iH7Av8b0B/xFvsEBwfn/QvqEPQI/Qf1LQ637TjSGOwc9P7/3P3fE/oHAvEF4dMIIw0UAPcw89X98wL7SLzlAgH++QUkIdj0/PsXEw==', // exc_8_128_table.c (1024)
  exc_10_16_table: 'FicOLAsj/hf8Bi7kDeXpDAQU+wkl7ukXAAn67AT/7/v8EQABCf4BAgL0COcnDwkQyfUJCwUK/sQIDfoL8BvR9AsBEPkJ/eMJ8hntIiQMKPb96PLb693+3AP6QxwG7/308PHv+cXc8wEHAQIKAgsNCgj+BwMFBAIC/fgE+wYH1g8j/tImHOz3AQf9AP4AAAAAAAAAAAAA8eQ0IAX77+z2/w==', // exc_10_16_table.c (160)
  exc_10_32_table: 'BxERGxkWDAT9ABzcJ+jxA/cP+wof5Asf6wn19f755w7qHwTyE/QO+wT5BPsJAP4q0fABCAAJF8cAHPUG4TfTA/sEAv4E+f0G/gf9DAUINvYI+fjo5+Xy+wgFLBcF9/X18/f0+OP46gbxA/T/+/0i/x3wEfwMAgEE/vwC/wv9zBwe9+AZLOzoBAb/AAAAAAAAAAAAAAAA5/YWHQ3z6vP8APzwCg/c6BwZ//1C3/XxBgADBP4FGOzRHRP+/P8A//4DAQj1BQXHHBwA8AT8DPr/Auw99xjq1h0GEQgEAr8PCAoFBgUDAv79BfcE+xcNF/3BA/v8+gD9F9zSCQUFCAQJ+wH9CgH6CvUY0R8W9A72Bgv5+QfhM/T6BwbvCfXsNO0D+vr4+xfXJQHrCvIIBwXx8Rcn5t8HAuDi6/gEDBEPDgs=', // exc_10_32_table.c (320)
  exc_20_32_table: 'DCAZLiQhCQ79BgH4APb7+fn5+/sf5Rjg/Ar1Ff0TF/cWGPb/9vP59SrfHxP4APbwAevvCvgOCAQL/gX+3wvwIQv8CfwLAgb7CPsL/Poa3PAABP74DAb/ItLqCQkVCQW++xoCCg0CEwkMrwMNDQDyFt0G+fwG+gr64SbfAPb1BfQM7wUA+g33CggZIQL0CPoK/hUHESsFC/n37Nzs6fz8/Rv398/Z2vX3BgUXGQUDAwQBAv3/VycR6/ft9/Hz8u/19vX4+v/9/f/K3uX49fz7AAAECAYJBwkHBgUFBTAKE/YM/wn9AgX9Av7+AP7mBgn58PcCBwf71QsW9fciJfHz+gH/AQHAODT15QUEAwECAQP//Pz2+fz8Av/5+fT28ff7+/Xw8wYQBPPw9vwC0fMZLxPy7PjvAP3zAQbv8g8BCgboAPYTu/gOMRH7IeMD/AAC+AX6AnjI9NEX9wb7AQL7AfYE//8E/wD9Hsy9HhYL//wDAAcCAAH2/PjzBQEB/wUN9/32whYw/PoCAwUBAQQBDQPsCvcN/vwJ7Cz/FOC9EwAcCwgC9Q/tyx8CIgoG/MYICg0OAQwCAACAJfgs9xr9EgIGC/8JAQUDAAEBAgwD/v0HGQkS+tsD+PAD9vkR3tQLEfH98P/zC9K//ggNAgQEBQ8FCQYAAAAAAAAAAAAAAAAAAAAAAAAAAPcT9AzkJh3/DAIFF/YDBPEV/AMDBhH3/PjsGgX2BgHtEvH0L/r++ff/7/7+8h7yAvn8//QL5xD99Av5B+8BE+Qf+fYH9gMMBfAGGCnjygABB/8F+g0K/PgI9+XL2v8KExEQDAwAA/n8DQzh8gb7AwURKzIZCgH6/g==', // exc_20_32_table.c (640)
  hexc_table: '6BXsBfv5DvYC5RDsAOAaEwj11x8c5eAiKiLvFvYN4xL05ugLFgX7+za81TnnGAQEGvj07zYe0wEK8RLXC0S9JfDo8CbqBuMeQuUFB/ANAvT5/ewkBOQJAyAwGicDAAfr8wWu+UnsIvf7Af8K+/b/CQH3CgDyC//+/wsUYK/q9PfGCRjiGt0b9A3uOMUP+Rfx/wbnDursL/UQAibp7eL3KPUFBPoIGuv1fwQBBvcC+f79B/sK7QeWW/0J/BX4GrAIAf727+/lIEcG4wvpNtod6idX4fTsA/7+AhQA/90bCfr0A/T6DQEO6sXx7+cN+QcDAAH5Bv092+np4ybhGwH4AuUX5iTeBRjo+gcDxU7CLPABBgARCC0AkgYO/iCzyD79A/ME8Gbx3P8JjwYXAAkJBfj/8gX0ecvl+PcW8wMC/QH+uV8m7Q/w+0cKAuDz+w///vKrHh0GAwIAAAAAAAAAAAK/yPcSEhfy/gAM4xr0AQL0wFr6BAEF+5L94RbjCQAI2PsV+/sNCu4oASPsHuQL+hMHDhLACfoQM0QIEAz4APcU6hkH/PMp3V3uygv/AfcEvkLhFOoZ6QsKCRMPC/vh9unk+vr9/AUD5Bb11hnn8CkiL/oCKu3qBdkgBt0WEeII5vX1A/QhIdsV/wb8AwD7BQz0ORvD/RTvAgAEAP7fxlHpJ/b7Agb5BQT9/vPpuGsP+wD5/foF/A8vDOEZ8AgW58LI7g4cDAL1Sr4p7PkQ7BD4APAE7VwMxfLZMefwF+UT/d8TVeMG+fYQ+fQB+gIE/kAK5yn+4Q8AbjJFIxwT9gLVz8jx8AoDDP/4ARr0/wf15SkZAfXuFvn/0fgX/e/5EoM7+wMSAQIDG91ByzLSJevkBw7b+/sMBfhO7RX68Aj5BQIHAgr6DMQsC9zgHwAC/gIB/Qf2EesKBv4T/jvaqiYI1+LT3wcPHB35GNgHBwX+CRjp7gbjHgIcMfXSCivz9//9+fnv+mHf6wMFAQzV+BwH1fkR7BP/AvMJNiIJ5PX3727FLOYAA/TRSd7VJt8Q+9L8+v7nE+Mc8wUOG9jVBCDz/t38cNYJ9CXkEQ7tI9kXA/L/x/te9wPZBR724Crz8p/BHvcB+QwFFBH33OIZL/fxDOpi+M4P5RXw9QIM9gr9ISSgAO8f9wkD7A31CPwK9gkBcLrlBesCx/3jChPrFfa+/VvdHvQA+TvkGgIO7gEBCxEUysUbBB0gBRMM/AEH9gX+CgAX+xyYLgsQAx0B+PIBB85YwhoI7/IyACD0/eUS+PsIA+z1JfQJIS6b//wBBv8c1vEQBf/+yVUm9/wL/vf6A+z2s1kY/ZjH5uHs+vcOFOku8eEcAfH+Bv4fLbQX5w==', // hexc_table.c (1024)
  hexc_10_32_table: '/f7/APwFI9j3DdQF5f/5BvUH+AcT8g/8CfYK+Ar3/wEAAAIF7hbLMgHpMtwPA/MO9gYBBf0E/gXgGQX+//wBC+Ma+vEe7gAP7yjXAwn+/gP9//sCFfrw6xcCPA8Q8PcOCf8H9wABAQD/+hHkNtP/Af/6+gILGuP+LusiDOkg6RD2A0IT7BgHC/0A/f/O0gLu/QT//gP97SncCQvoFfAJ/ef9ChL3/vv/+wb8/QLmFe0j8QfzEe0n1TDhEPcH/vsD/AntG8k/3Qoa1P4JBAH6CPcF+P/98C3WBQ/wCgAAAAAAAAAAAADwGMkv2hvtB/0BEBsU7RIF+QH7AvoI6gD9/Qj/B/gB/QUAEdA6zB35/gP2BuY64QH6A13jJwMRBQb///8bDQoT+d4MCvwJtAkI5P71Av8DAa0m2QTw+v77Bf4=', // hexc_10_32_table.c (320)
};
const fromBase64 = typeof atob === 'function' ? atob : (s) => Buffer.from(s, 'base64').toString('binary');
const T = {};
for (const [name, b64] of Object.entries(B64)) {
  const s = fromBase64(b64), a = new Int8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) << 24 >> 24;
  T[name] = a;
}
const F = (list) => Float32Array.from(list);
// nb_celp.c (float): sub-frame gain quantizers.
const SCAL3 = F([0.061130, 0.163546, 0.310413, 0.428220, 0.555887, 0.719055, 0.938694, 1.326874]);
const SCAL1 = F([0.70469, 1.05127]);
// sb_celp.c (float): high-band innovation gain quantizer and QMF prototype filter h0.
const GC_BOUND = F([0.97979, 1.28384, 1.68223, 2.20426, 2.88829, 3.78458, 4.95900, 6.49787,
  8.51428, 11.15642, 14.61846, 19.15484, 25.09895, 32.88761, 43.09325, 56.46588]);
const H0_HALF = [3.596189e-05, -0.0001123515, -0.0001104587, 0.0002790277, 0.0002298438, -0.0005953563, -0.0003823631,
  0.00113826, 0.0005308539, -0.001986177, -0.0006243724, 0.003235877, 0.0005743159, -0.004989147, -0.0002584767,
  0.007367171, -0.0004857935, -0.01050689, 0.001894714, 0.01459396, -0.004313674, -0.01994365, 0.00828756, 0.02716055,
  -0.01485397, -0.03764973, 0.026447, 0.05543245, -0.05095487, -0.09779096, 0.1382363, 0.4600981];
const H0 = F([...H0_HALF, ...H0_HALF.slice().reverse()]);
// filters.c (float): pitch interpolation filters of the enhancer and the output high-pass filters (rows 1 and 3 used).
const SHIFT_FILT = [F([-0.011915, 0.046995, -0.152373, 0.614108, 0.614108, -0.152373, 0.046995]),
  F([-0.0324855, 0.0859768, -0.2042986, 0.9640297, 0.2086420, -0.0302054, -0.0063646]),
  F([-0.0063646, -0.0302054, 0.2086420, 0.9640297, -0.2042986, 0.0859768, -0.0324855])];
const HP_DEN = { 1: F([1.00000, -1.92683, 0.93071]), 3: F([1.00000, -1.97226, 0.97332]) };
const HP_NUM = { 1: F([0.96446, -1.92879, 0.96446]), 3: F([0.98645, -1.97277, 0.98645]) };
// math_approx.h (float): the polynomial cosine used by lsp_to_lpc.
const C1 = f32(0.9999932946), C2 = f32(-0.4999124376), C3 = f32(0.0414877472), C4 = f32(-0.0012712095);

const NB_FRAME = 160, NB_SUB = 40, NB_ORDER = 10, PITCH_START = 17, PITCH_END = 144;
const EXC = 2 * PITCH_END + NB_SUB + 6;                // st->exc - st->excBuf
const DEC_BUFFER = NB_FRAME + 2 * PITCH_END + NB_SUB + 12;
const SB_ORDER = 8;
// Bits per frame including the header (modes.c, modes_wb.c); nb_celp.c wb_skip_table for wideband layers met by nb_decode.
const NB_BITS = [5, 43, 119, 160, 220, 300, 364, 492, 79];
const WB_BITS = [4, 36, 112, 192, 352];
const WB_SKIP = [0, 36, 112, 192, 352, 0, 0, 0];

const cb = (size, n, table, bits, sign) => ({ size, n, table, bits, sign });
const ltp = (table, gainBits, pitchBits) => ({ table, gainBits, pitchBits });
const LTP_NB = ltp('gain_cdbk_nb', 7, 7), LTP_VLBR = ltp('gain_cdbk_lbr', 5, 0), LTP_LBR = ltp('gain_cdbk_lbr', 5, 7);
const CB_NB = cb(5, 8, 'exc_5_64_table', 6, 0);
// modes.c: lbr_pitch, forced_pitch_gain, have_subframe_gain, double_codebook, LSP, pitch, innovation, comb_gain.
const nbMode = (lbrPitch, forced, subGain, dbl, lsp, pitch, innov, comb) => ({ lbrPitch, forced, subGain, dbl, lsp, pitch, innov, comb: f32(comb) });
const NB_MODES = [null,
  nbMode(0, 1, 0, 0, 'lbr', null, null, -1),
  nbMode(0, 0, 0, 0, 'lbr', LTP_VLBR, cb(10, 4, 'exc_10_16_table', 4, 0), 0.6),
  nbMode(-1, 0, 1, 0, 'lbr', LTP_LBR, cb(10, 4, 'exc_10_32_table', 5, 0), 0.55),
  nbMode(-1, 0, 1, 0, 'lbr', LTP_LBR, cb(8, 5, 'exc_8_128_table', 7, 0), 0.45),
  nbMode(-1, 0, 3, 0, 'nb', LTP_NB, CB_NB, 0.25),
  nbMode(-1, 0, 3, 0, 'nb', LTP_NB, cb(5, 8, 'exc_5_256_table', 8, 0), 0.15),
  nbMode(-1, 0, 3, 1, 'nb', LTP_NB, CB_NB, 0.05),
  nbMode(0, 1, 0, 0, 'lbr', null, cb(20, 2, 'exc_20_32_table', 5, 0), 0.5)];
// modes_wb.c: innovation codebook (null: spectral folding) and double_codebook.
const CB_HIGH = cb(8, 5, 'hexc_table', 7, 1);
const WB_MODES = [null, { innov: null, dbl: 0 }, { innov: cb(10, 4, 'hexc_10_32_table', 5, 0), dbl: 0 },
  { innov: CB_HIGH, dbl: 0 }, { innov: CB_HIGH, dbl: 1 }];
const FOLDING_GAIN = f32(0.9);

// bits.c: reading past the end sets the overflow flag; reads then return 0 and remaining() is -1.
function reader(bytes) { return { bytes, pos: 0, end: bytes.length * 8, overflow: false }; }
function unpack(r, n) {
  if (r.pos + n > r.end) r.overflow = true;
  if (r.overflow) return 0;
  let d = 0;
  for (; n > 0; n--, r.pos++) d = (d << 1) | ((r.bytes[r.pos >>> 3] >> (7 - (r.pos & 7))) & 1);
  return d;
}
function peek(r) {
  if (r.pos + 1 > r.end) r.overflow = true;
  if (r.overflow) return 0;
  return (r.bytes[r.pos >>> 3] >> (7 - (r.pos & 7))) & 1;
}
function advance(r, n) {
  if (r.pos + n > r.end || r.overflow) { r.overflow = true; return; }
  r.pos += n;
}
const remaining = (r) => r.overflow ? -1 : r.end - r.pos;

const END = -1, CORRUPT = -2, TERMINATOR = -3;
// The header loop of nb_decode: skips up to two wideband layers and in-band requests (no handlers are registered, so
// speex_inband_handler and speex_default_user_handler only skip their bits). Returns the narrowband submode 0-8.
function nbHeader(r) {
  for (;;) {
    if (remaining(r) < 5) return END;
    if (unpack(r, 1)) {
      advance(r, WB_SKIP[unpack(r, 3)] - 4);
      if (remaining(r) < 5) return END;
      if (unpack(r, 1)) {
        advance(r, WB_SKIP[unpack(r, 3)] - 4);
        if (unpack(r, 1)) return CORRUPT;
      }
    }
    if (remaining(r) < 4) return END;
    const m = unpack(r, 4);
    if (m === 15) return TERMINATOR;
    if (m === 14) {
      const id = unpack(r, 4);
      advance(r, id < 2 ? 1 : id < 8 ? 4 : id < 10 ? 8 : id < 12 ? 16 : id < 14 ? 32 : 64);
    } else if (m === 13) advance(r, 5 + 8 * unpack(r, 4));
    else if (m > 8) return CORRUPT;
    else return m;
  }
}

// Every frame of a raw file. bitOffsets[i] is where frame i's header loop starts (in-band requests included).
function scan(bytes, path) {
  const total = bytes.length * 8, r = reader(bytes), bitOffsets = [], submodes = {};
  let wide = null, pos = 0, trailingBits = 0;
  const bad = () => coreError('speex.format', { path });
  while (pos < total) {
    r.pos = pos; r.overflow = false;
    const m = nbHeader(r);
    if (m === CORRUPT) throw bad();
    if (m === END) { trailingBits = total - pos; break; }
    if (m === TERMINATOR) { pos = Math.ceil(r.pos / 8) * 8; continue; }
    const nbEnd = r.pos + NB_BITS[m] - 5;
    if (nbEnd > total) { trailingBits = total - pos; break; }
    let wb = -1, end = nbEnd;
    if (nbEnd < total) { r.pos = nbEnd; r.overflow = false; if (peek(r)) { r.pos++; wb = unpack(r, 3); } }
    if (wb >= 0) {
      if (r.overflow) { trailingBits = total - pos; break; }
      if (wb > 4) throw bad();
      end = nbEnd + WB_BITS[wb];
      if (end > total) { trailingBits = total - pos; break; }
    } else if (wide && nbEnd === total) { trailingBits = total - pos; break; }
    if (wide === null) wide = wb >= 0;
    else if (wide !== wb >= 0) throw bad();
    bitOffsets.push(pos);
    const key = wb >= 0 ? m + '/' + wb : String(m);
    submodes[key] = (submodes[key] || 0) + 1;
    pos = end;
    if (pos % 8) {
      // The packet ends with terminator padding up to the byte boundary; any other bits there start the next frame of
      // the same packet (a raw file does not mark packet ends, so padding-like bits are always taken as padding).
      const n = 8 - pos % 8;
      r.pos = pos; r.overflow = false;
      if (unpack(r, n) === (1 << (n - 1)) - 1) pos += n;
      else if (pos + n === total) throw bad();
    }
  }
  if (!bitOffsets.length) throw bad();
  const frameSize = wide ? 2 * NB_FRAME : NB_FRAME;
  return { wideband: wide, rate: wide ? 16000 : 8000, frames: bitOffsets.length, samples: bitOffsets.length * frameSize,
    submodes, trailingBits, bitOffsets };
}

// ---- DSP (filters.c, lsp.c, quant_lsp.c, ltp.c, cb_search.c, math_approx.h; float versions) ----
const randBits = new Int32Array(1), randFloat = new Float32Array(randBits.buffer);
// speex_rand: seed = 1664525 * seed + 1013904223 (32-bit), a float in [-0.5, 0.5) from its low 23 bits.
function speexRand(std, st) {
  st.seed = (Math.imul(1664525, st.seed) + 1013904223) >>> 0;
  randBits[0] = 0x3f800000 | (st.seed & 0x7fffff);
  return f32(3.4642 * std * f32(randFloat[0] - 1.5));
}
function computeRms(x, o, len) {
  let sum = 0;
  for (let i = 0; i < len; i++) sum = f32(sum + f32(x[o + i] * x[o + i]));
  return f32(Math.sqrt(0.1 + f32(sum / len)));
}
function innerProd(x, xo, y, yo, len) {
  let sum = 0;
  for (let i = 0; i < len; i += 4) {
    let part = f32(x[xo + i] * y[yo + i]);
    part = f32(part + f32(x[xo + i + 1] * y[yo + i + 1]));
    part = f32(part + f32(x[xo + i + 2] * y[yo + i + 2]));
    part = f32(part + f32(x[xo + i + 3] * y[yo + i + 3]));
    sum = f32(sum + part);
  }
  return sum;
}
function bwLpc(gamma, inp, out, order) {
  let tmp = gamma;
  for (let i = 0; i < order; i++) { out[i] = tmp * inp[i]; tmp = f32(tmp * gamma); }
}
function iirMem16(x, xo, den, y, yo, n, ord, mem) {
  for (let i = 0; i < n; i++) {
    const yi = f32(x[xo + i] + mem[0]), nyi = -yi;
    for (let j = 0; j < ord - 1; j++) mem[j] = mem[j + 1] + f32(den[j] * nyi);
    mem[ord - 1] = den[ord - 1] * nyi;
    y[yo + i] = yi;
  }
}
function highpass(y, n, id, mem) {
  const den = HP_DEN[id], num = HP_NUM[id];
  for (let i = 0; i < n; i++) {
    const x = y[i], vout = f32(f32(num[0] * x) + mem[0]);
    mem[0] = f32(mem[1] + f32(num[1] * x)) + f32(-den[1] * vout);
    mem[1] = f32(num[2] * x) + f32(-den[2] * vout);
    y[i] = vout;
  }
}
function spxCos(x) {
  if (x < 1.5707963268) { x = f32(x * x); return f32(C1 + f32(x * f32(C2 + f32(x * f32(C3 + f32(C4 * x)))))); }
  x = f32(Math.PI - x); x = f32(x * x);
  return -f32(C1 + f32(x * f32(C2 + f32(x * f32(C3 + f32(C4 * x))))));
}
function lspToLpc(freq, ak, order, wp, xf) {
  const m = order >> 1;
  wp.fill(0);
  let xin1 = 1, xin2 = 1;
  for (let i = 0; i < order; i++) xf[i] = spxCos(freq[i]);
  for (let j = 0; j <= order; j++) {
    for (let i = 0, i2 = 0; i < m; i++, i2 += 2) {
      const n = 4 * i;
      const xout1 = f32(f32(xin1 - f32(f32(2 * xf[i2]) * wp[n])) + wp[n + 1]);
      const xout2 = f32(f32(xin2 - f32(f32(2 * xf[i2 + 1]) * wp[n + 2])) + wp[n + 3]);
      wp[n + 1] = wp[n]; wp[n + 3] = wp[n + 2]; wp[n] = xin1; wp[n + 2] = xin2;
      xin1 = xout1; xin2 = xout2;
    }
    const xout1 = f32(xin1 + wp[4 * m]), xout2 = f32(xin2 - wp[4 * m + 1]);
    if (j > 0) ak[j - 1] = f32(xout1 + xout2) * 0.5;
    wp[4 * m] = xin1; wp[4 * m + 1] = xin2;
    xin1 = 0; xin2 = 0;
  }
}
function lspInterpolate(oldLsp, newLsp, lsp, len, sub, nbSub, margin) {
  const tmp = f32(f32(1 + sub) / nbSub), omt = f32(1 - tmp);
  for (let i = 0; i < len; i++) lsp[i] = f32(omt * oldLsp[i]) + f32(tmp * newLsp[i]);
  if (lsp[0] < margin) lsp[0] = margin;
  if (lsp[len - 1] > Math.PI - margin) lsp[len - 1] = Math.PI - margin;
  for (let i = 1; i < len - 1; i++) {
    if (lsp[i] < f32(lsp[i - 1] + margin)) lsp[i] = lsp[i - 1] + margin;
    if (lsp[i] > f32(lsp[i + 1] - margin)) lsp[i] = 0.5 * f32(f32(lsp[i] + lsp[i + 1]) - margin);
  }
}
// quant_lsp.c: LSP_LINEAR(i) = .25i+.25, LSP_LINEAR_HIGH(i) = .3125i+.75, LSP_DIV_256/512/1024 as literal factors.
function lspUnquantNb(lsp, r) {
  for (let i = 0; i < 10; i++) lsp[i] = 0.25 * i + 0.25;
  let id = unpack(r, 6);
  for (let i = 0; i < 10; i++) lsp[i] = lsp[i] + 0.0039062 * T.cdbk_nb[id * 10 + i];
  id = unpack(r, 6);
  for (let i = 0; i < 5; i++) lsp[i] = lsp[i] + 0.0019531 * T.cdbk_nb_low1[id * 5 + i];
  id = unpack(r, 6);
  for (let i = 0; i < 5; i++) lsp[i] = lsp[i] + 0.00097656 * T.cdbk_nb_low2[id * 5 + i];
  id = unpack(r, 6);
  for (let i = 0; i < 5; i++) lsp[i + 5] = lsp[i + 5] + 0.0019531 * T.cdbk_nb_high1[id * 5 + i];
  id = unpack(r, 6);
  for (let i = 0; i < 5; i++) lsp[i + 5] = lsp[i + 5] + 0.00097656 * T.cdbk_nb_high2[id * 5 + i];
}
function lspUnquantLbr(lsp, r) {
  for (let i = 0; i < 10; i++) lsp[i] = 0.25 * i + 0.25;
  let id = unpack(r, 6);
  for (let i = 0; i < 10; i++) lsp[i] = lsp[i] + 0.0039062 * T.cdbk_nb[id * 10 + i];
  id = unpack(r, 6);
  for (let i = 0; i < 5; i++) lsp[i] = lsp[i] + 0.0019531 * T.cdbk_nb_low1[id * 5 + i];
  id = unpack(r, 6);
  for (let i = 0; i < 5; i++) lsp[i + 5] = lsp[i + 5] + 0.0019531 * T.cdbk_nb_high1[id * 5 + i];
}
function lspUnquantHigh(lsp, r) {
  for (let i = 0; i < 8; i++) lsp[i] = 0.3125 * i + 0.75;
  let id = unpack(r, 6);
  for (let i = 0; i < 8; i++) lsp[i] = lsp[i] + 0.0039062 * T.high_lsp_cdbk[id * 8 + i];
  id = unpack(r, 6);
  for (let i = 0; i < 8; i++) lsp[i] = lsp[i] + 0.0019531 * T.high_lsp_cdbk2[id * 8 + i];
}
// cb_search.c split_cb_shape_sign_unquant (adds to exc) and noise_codebook_unquant.
function splitCbUnquant(exc, p, r, ind, signs) {
  const shape = T[p.table];
  for (let i = 0; i < p.n; i++) { signs[i] = p.sign ? unpack(r, 1) : 0; ind[i] = unpack(r, p.bits); }
  for (let i = 0; i < p.n; i++) {
    const s = signs[i] ? -1 : 1;
    for (let j = 0; j < p.size; j++) exc[p.size * i + j] = exc[p.size * i + j] + s * 0.03125 * shape[ind[i] * p.size + j];
  }
}
// filters.c interp_pitch and multicomb (the perceptual enhancer).
function interpPitch(exc, eo, interp, io, pitch, len, corr) {
  for (let i = 0; i < 7; i++) corr[i] = innerProd(exc, eo, exc, eo - pitch - 3 + i, len);
  for (let i = 0; i < 3; i++) {
    const sf = SHIFT_FILT[i];
    for (let j = 0; j < 7; j++) {
      const i1 = Math.max(0, 3 - j), i2 = Math.min(7, 10 - j);
      let tmp = 0;
      for (let k = i1; k < i2; k++) tmp = f32(tmp + f32(sf[k] * corr[j + k - 3]));
      corr[7 * (i + 1) + j] = tmp;
    }
  }
  let maxi = 0, maxj = 0, maxcorr = corr[0];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 7; j++) if (corr[7 * i + j] > maxcorr) { maxcorr = corr[7 * i + j]; maxi = i; maxj = j; }
  const lag = pitch - maxj + 3;
  for (let i = 0; i < len; i++) {
    if (maxi > 0) {
      const sf = SHIFT_FILT[maxi - 1];
      let tmp = 0;
      for (let k = 0; k < 7; k++) tmp = f32(tmp + f32(exc[eo + i - lag + k - 3] * sf[k]));
      interp[io + i] = tmp;
    } else interp[io + i] = exc[eo + i - lag];
  }
}
function multicomb(exc, eo, out, oo, nsf, pitch, maxPitch, combGain, w) {
  const iexc = w.iexc;
  interpPitch(exc, eo, iexc, 0, pitch, 80, w.corr);
  interpPitch(exc, eo, iexc, nsf, pitch > maxPitch ? 2 * pitch : -pitch, 80, w.corr);
  const iexc0Mag = f32(Math.sqrt(f32(1000 + innerProd(iexc, 0, iexc, 0, nsf))));
  const iexc1Mag = f32(Math.sqrt(f32(1000 + innerProd(iexc, nsf, iexc, nsf, nsf))));
  const excMag = f32(Math.sqrt(f32(1 + innerProd(exc, eo, exc, eo, nsf))));
  let corr0 = innerProd(iexc, 0, exc, eo, nsf), corr1 = innerProd(iexc, nsf, exc, eo, nsf);
  if (corr0 < 0) corr0 = 0;
  if (corr1 < 0) corr1 = 0;
  const pgain1 = corr0 > f32(iexc0Mag * excMag) ? 1 : f32(f32(corr0 / excMag) / iexc0Mag);
  const pgain2 = corr1 > f32(iexc1Mag * excMag) ? 1 : f32(f32(corr1 / excMag) / iexc1Mag);
  const gg1 = f32(excMag / iexc0Mag), gg2 = f32(excMag / iexc1Mag);
  let c1 = 0, c2 = 0;
  if (combGain > 0) { c1 = f32(0.4 * combGain + 0.07); c2 = f32(0.5 + 1.72 * (c1 - 0.07)); }
  let g1 = f32(1 - f32(f32(c2 * pgain1) * pgain1)), g2 = f32(1 - f32(f32(c2 * pgain2) * pgain2));
  if (g1 < c1) g1 = c1;
  if (g2 < c1) g2 = c1;
  g1 = f32(c1 / g1); g2 = f32(c1 / g2);
  let gain0, gain1;
  if (pitch > maxPitch) { gain0 = f32(0.7 * f32(g1 * gg1)); gain1 = f32(0.3 * f32(g2 * gg2)); }
  else { gain0 = f32(0.6 * f32(g1 * gg1)); gain1 = f32(0.6 * f32(g2 * gg2)); }
  for (let i = 0; i < nsf; i++) out[oo + i] = exc[eo + i] + f32(f32(gain0 * iexc[i]) + f32(gain1 * iexc[i + nsf]));
  let newEner = computeRms(out, oo, nsf), oldEner = computeRms(exc, eo, nsf);
  if (oldEner < 1) oldEner = 1;
  if (newEner < 1) newEner = 1;
  if (oldEner > newEner) oldEner = newEner;
  const ngain = f32(oldEner / newEner);
  for (let i = 0; i < nsf; i++) out[oo + i] = ngain * out[oo + i];
}
// filters.c qmf_synth with N = 320, M = 64: low band x1 and high band x2 (160 each) into y (320; may be x1's buffer).
function qmfSynth(x1, x2, y, mem1, mem2, xx1, xx2) {
  const N2 = 160, M2 = 32;
  for (let i = 0; i < N2; i++) { xx1[i] = x1[N2 - 1 - i]; xx2[i] = x2[N2 - 1 - i]; }
  for (let i = 0; i < M2; i++) { xx1[N2 + i] = mem1[2 * i + 1]; xx2[N2 + i] = mem2[2 * i + 1]; }
  for (let i = 0; i < N2; i += 2) {
    let y0 = 0, y1 = 0, y2 = 0, y3 = 0, x10 = xx1[N2 - 2 - i], x20 = xx2[N2 - 2 - i];
    for (let j = 0; j < M2; j += 2) {
      let a0 = H0[2 * j], a1 = H0[2 * j + 1];
      const x11 = xx1[N2 - 1 + j - i], x21 = xx2[N2 - 1 + j - i];
      y0 = f32(y0 + f32(a0 * f32(x11 - x21)));
      y1 = f32(y1 + f32(a1 * f32(x11 + x21)));
      y2 = f32(y2 + f32(a0 * f32(x10 - x20)));
      y3 = f32(y3 + f32(a1 * f32(x10 + x20)));
      a0 = H0[2 * j + 2]; a1 = H0[2 * j + 3];
      x10 = xx1[N2 + j - i]; x20 = xx2[N2 + j - i];
      y0 = f32(y0 + f32(a0 * f32(x10 - x20)));
      y1 = f32(y1 + f32(a1 * f32(x10 + x20)));
      y2 = f32(y2 + f32(a0 * f32(x11 - x21)));
      y3 = f32(y3 + f32(a1 * f32(x11 + x21)));
    }
    y[2 * i] = 2 * y0; y[2 * i + 1] = 2 * y1; y[2 * i + 2] = 2 * y2; y[2 * i + 3] = 2 * y3;
  }
  for (let i = 0; i < M2; i++) { mem1[2 * i + 1] = xx1[i]; mem2[2 * i + 1] = xx2[i]; }
}

// ---- nb_celp.c: narrowband decoder ----
function nbState(wideband) {
  return {
    excBuf: new Float32Array(DEC_BUFFER), oldQlsp: new Float32Array(NB_ORDER), interpQlpc: new Float32Array(NB_ORDER),
    memSp: new Float32Array(NB_ORDER), memHp: new Float32Array(2), piGain: new Float32Array(4),
    first: 1, seed: 1000, enh: 1, highpass: 1, isWideband: wideband ? 1 : 0, dtx: 0,
    vocM1: 0, vocM2: 0, vocMean: 0, vocOffset: 0, lastPitch: 40, lastPitchGain: 0, innovSave: null,
    // scratch
    qlsp: new Float32Array(NB_ORDER), interpQlsp: new Float32Array(NB_ORDER), ak: new Float32Array(NB_ORDER),
    lpc: new Float32Array(NB_ORDER), innov: new Float32Array(NB_SUB), innov2: new Float32Array(NB_SUB),
    exc32: new Float32Array(NB_SUB), gain: new Float32Array(3), ind: new Int32Array(8), signs: new Int32Array(8),
    wp: new Float32Array(22), xf: new Float32Array(NB_ORDER), iexc: new Float32Array(160), corr: new Float32Array(28)
  };
}
// One narrowband frame into out[0..160). Returns 0, END/TERMINATOR (no frame) or CORRUPT.
function nbDecode(st, r, out) {
  const m = nbHeader(r);
  if (m < 0) return m;
  const xb = st.excBuf;
  xb.copyWithin(0, NB_FRAME, DEC_BUFFER);
  if (m === 0) {
    // Null mode: noise at the previous excitation's level through the bandwidth-expanded previous filter.
    bwLpc(f32(0.93), st.interpQlpc, st.lpc, NB_ORDER);
    const g = computeRms(xb, EXC, NB_FRAME);
    for (let i = 0; i < NB_FRAME; i++) xb[EXC + i] = speexRand(g, st);
    st.first = 1;
    iirMem16(xb, EXC, st.lpc, out, 0, NB_FRAME, NB_ORDER, st.memSp);
    return 0;
  }
  const sm = NB_MODES[m], qlsp = st.qlsp, exc32 = st.exc32, innov = st.innov, gain = st.gain;
  if (sm.lsp === 'nb') lspUnquantNb(qlsp, r); else lspUnquantLbr(qlsp, r);
  if (st.first) st.oldQlsp.set(qlsp);
  let olPitch = 0, olPitchCoef = 0;
  if (sm.lbrPitch !== -1) olPitch = PITCH_START + unpack(r, 7);
  if (sm.forced) olPitchCoef = f32(0.066667 * unpack(r, 4));
  const olGain = f32(Math.exp(unpack(r, 5) / 3.5));
  if (m === 1) st.dtx = unpack(r, 4) === 15 ? 1 : 0;
  else st.dtx = 0;
  let bestPitch = 40, bestPitchGain = 0, pitchAverage = 0;
  for (let sub = 0; sub < 4; sub++) {
    const offset = NB_SUB * sub, e = EXC + offset;
    xb.fill(0, e, e + NB_SUB);
    let pitMin = PITCH_START, pitMax = PITCH_END;
    if (sm.lbrPitch !== -1) {
      const margin = sm.lbrPitch;
      if (margin) {
        pitMin = Math.max(PITCH_START, olPitch - margin + 1); pitMax = Math.min(PITCH_END, olPitch + margin);
      } else pitMin = pitMax = olPitch;
    }
    let pitch;
    if (sm.forced) {
      // ltp.c forced_pitch_unquant
      let pc = olPitchCoef;
      if (pc > 0.99) pc = f32(0.99);
      for (let i = 0; i < NB_SUB; i++) { exc32[i] = xb[e + i - pitMin] * pc; xb[e + i] = exc32[i]; }
      pitch = pitMin; gain[0] = 0; gain[1] = pc; gain[2] = 0;
    } else {
      // ltp.c pitch_unquant_3tap
      const p = sm.pitch, cdbk = T[p.table];
      pitch = unpack(r, p.pitchBits) + pitMin;
      const gi = unpack(r, p.gainBits);
      for (let k = 0; k < 3; k++) gain[k] = 0.015625 * cdbk[gi * 4 + k] + 0.5;
      exc32.fill(0);
      for (let i = 0; i < 3; i++) {
        const pp = pitch + 1 - i, g = gain[2 - i], tmp1 = Math.min(NB_SUB, pp), tmp3 = Math.min(NB_SUB, pp + pitch);
        for (let j = 0; j < tmp1; j++) exc32[j] = exc32[j] + f32(g * xb[e + j - pp]);
        for (let j = tmp1; j < tmp3; j++) exc32[j] = exc32[j] + f32(g * xb[e + j - pp - pitch]);
      }
    }
    // sanitize_values32 to +-32000 (NaN to 0)
    for (let i = 0; i < NB_SUB; i++) {
      const v = exc32[i];
      if (!(v >= -32000 && v <= 32000)) exc32[i] = v < -32000 ? -32000 : v > 32000 ? 32000 : 0;
    }
    const g0 = gain[0], g2 = gain[2];
    const tmp = f32(Math.abs(gain[1]) + (g0 > 0 ? g0 : -0.5 * g0) + (g2 > 0 ? g2 : -0.5 * g2));   // gain_3tap_to_1tap
    pitchAverage = f32(pitchAverage + tmp);
    const a2 = Math.abs(2 * bestPitch - pitch), a3 = Math.abs(3 * bestPitch - pitch), a4 = Math.abs(4 * bestPitch - pitch);
    if ((tmp > bestPitchGain && a2 >= 3 && a3 >= 4 && a4 >= 5)
      || (tmp > 0.6 * bestPitchGain && (Math.abs(bestPitch - 2 * pitch) < 3 || Math.abs(bestPitch - 3 * pitch) < 4 || Math.abs(bestPitch - 4 * pitch) < 5))
      || (0.67 * tmp > bestPitchGain && (a2 < 3 || a3 < 4 || a4 < 5))) {
      bestPitch = pitch;
      if (tmp > bestPitchGain) bestPitchGain = tmp;
    }
    // Innovation
    innov.fill(0);
    let ener = olGain;
    if (sm.subGain === 3) ener = f32(SCAL3[unpack(r, 3)] * olGain);
    else if (sm.subGain === 1) ener = f32(SCAL1[unpack(r, 1)] * olGain);
    if (sm.innov) splitCbUnquant(innov, sm.innov, r, st.ind, st.signs);
    else for (let i = 0; i < NB_SUB; i++) innov[i] = speexRand(1, st);
    for (let i = 0; i < NB_SUB; i++) innov[i] = ener * innov[i];
    if (sm.dbl) {
      const innov2 = st.innov2, s2 = f32(f32(0.454545) * ener);
      innov2.fill(0);
      splitCbUnquant(innov2, sm.innov, r, st.ind, st.signs);
      for (let i = 0; i < NB_SUB; i++) { innov2[i] = s2 * innov2[i]; innov[i] = innov[i] + innov2[i]; }
    }
    for (let i = 0; i < NB_SUB; i++) xb[e + i] = exc32[i] + innov[i];
    if (st.innovSave) st.innovSave.set(innov, offset);
    if (m === 1) {
      // Vocoder mode
      let g = f32(1.5 * f32(olPitchCoef - f32(0.2)));
      if (g < 0) g = 0;
      if (g > 1) g = 1;
      xb.fill(0, e, e + NB_SUB);
      while (st.vocOffset < NB_SUB) {
        if (st.vocOffset >= 0) xb[e + st.vocOffset] = f32(Math.sqrt(2 * olPitch)) * f32(g * olGain);
        st.vocOffset += olPitch;
      }
      st.vocOffset -= NB_SUB;
      const k1 = f32(1 - f32(f32(0.85) * g)), k2 = f32(f32(0.15) * g);
      for (let i = 0; i < NB_SUB; i++) {
        const exci = xb[e + i];
        const s1 = f32(f32(f32(0.7) * exci) + f32(f32(0.3) * st.vocM1));
        const s2 = f32(f32(k1 * innov[i]) - f32(k2 * st.vocM2));
        const v = f32(s1 + s2);
        st.vocM1 = exci; st.vocM2 = innov[i];
        st.vocMean = f32(f32(f32(0.8) * st.vocMean) + f32(f32(0.2) * v));
        xb[e + i] = v - st.vocMean;
      }
    }
  }
  if (st.enh && sm.comb > 0) {
    multicomb(xb, EXC - NB_SUB, out, 0, 2 * NB_SUB, bestPitch, 40, sm.comb, st);
    multicomb(xb, EXC + NB_SUB, out, 2 * NB_SUB, 2 * NB_SUB, bestPitch, 40, sm.comb, st);
  } else for (let i = 0; i < NB_FRAME; i++) out[i] = xb[EXC - NB_SUB + i];
  // Synthesis, one sub-frame behind the excitation (the filter of the previous sub-frame).
  const ak = st.ak, margin = f32(0.002);
  for (let sub = 0; sub < 4; sub++) {
    lspInterpolate(st.oldQlsp, qlsp, st.interpQlsp, NB_ORDER, sub, 4, margin);
    lspToLpc(st.interpQlsp, ak, NB_ORDER, st.wp, st.xf);
    let piG = 1;
    for (let i = 0; i < NB_ORDER; i += 2) piG = f32(piG + f32(ak[i + 1] - ak[i]));
    st.piGain[sub] = piG;
    iirMem16(out, NB_SUB * sub, st.interpQlpc, out, NB_SUB * sub, NB_SUB, NB_ORDER, st.memSp);
    st.interpQlpc.set(ak);
  }
  if (st.highpass) highpass(out, NB_FRAME, st.isWideband ? 3 : 1, st.memHp);
  st.oldQlsp.set(qlsp);
  st.first = 0;
  st.lastPitch = bestPitch;
  st.lastPitchGain = f32(0.25 * pitchAverage);
  return 0;
}

// ---- sb_celp.c: wideband decoder (narrowband low band + high band, QMF synthesis) ----
function sbState() {
  return {
    nb: nbState(true), lowInnov: new Float32Array(NB_FRAME), hi: new Float32Array(NB_FRAME),
    g0Mem: new Float32Array(64), g1Mem: new Float32Array(64), excBuf: new Float32Array(NB_SUB),
    oldQlsp: new Float32Array(SB_ORDER), interpQlpc: new Float32Array(SB_ORDER), memSp: new Float32Array(2 * SB_ORDER),
    first: 1, seed: 1000, lastEner: 0,
    // scratch
    qlsp: new Float32Array(SB_ORDER), interpQlsp: new Float32Array(SB_ORDER), ak: new Float32Array(SB_ORDER),
    exc: new Float32Array(NB_SUB), innov2: new Float32Array(NB_SUB), lowExcRms: new Float32Array(4),
    ind: new Int32Array(8), signs: new Int32Array(8), wp: new Float32Array(18), xf: new Float32Array(SB_ORDER),
    xx1: new Float32Array(192), xx2: new Float32Array(192)
  };
}
function sbDecode(st, r, out) {
  const nb = st.nb, hi = st.hi, low = st.lowInnov;
  // The low band saves its innovation for spectral folding. In C this is the caller's output buffer, which keeps stale
  // samples when the low band is in null mode; here it is cleared instead.
  low.fill(0);
  nb.innovSave = low;
  const ret = nbDecode(nb, r, out);
  if (ret) return ret;
  let id = 0;
  if (remaining(r) > 0 && peek(r)) { unpack(r, 1); id = unpack(r, 3); }
  if (id !== 0 && !WB_MODES[id]) return CORRUPT;
  if (!WB_MODES[id]) {
    st.first = 1;
    if (nb.dtx) {
      // sb_decode_lost with dtx: noise at the last high-band excitation level
      for (let i = 0; i < NB_FRAME; i++) hi[i] = speexRand(st.lastEner, st);
    } else hi.fill(f32(1e-15));
    iirMem16(hi, 0, st.interpQlpc, hi, 0, NB_FRAME, SB_ORDER, st.memSp);
    qmfSynth(out, hi, out, st.g0Mem, st.g1Mem, st.xx1, st.xx2);
    return 0;
  }
  const sm = WB_MODES[id], qlsp = st.qlsp, ak = st.ak, exc = st.exc;
  for (let i = 0; i < 4; i++) st.lowExcRms[i] = computeRms(nb.excBuf, EXC + NB_SUB * i, NB_SUB);
  lspUnquantHigh(qlsp, r);
  if (st.first) st.oldQlsp.set(qlsp);
  let excEnerSum = 0;
  const margin = f32(0.05);
  for (let sub = 0; sub < 4; sub++) {
    const offset = NB_SUB * sub;
    lspInterpolate(st.oldQlsp, qlsp, st.interpQlsp, SB_ORDER, sub, 4, margin);
    lspToLpc(st.interpQlsp, ak, SB_ORDER, st.wp, st.xf);
    let rh = 1;
    for (let i = 0; i < SB_ORDER; i += 2) rh = f32(rh + f32(ak[i + 1] - ak[i]));
    const filterRatio = f32((nb.piGain[sub] + 0.01) / (rh + 0.01));
    exc.fill(0);
    if (!sm.innov) {
      let g = f32(Math.exp(f32(0.125 * (unpack(r, 5) - 10))));
      g = f32(g / filterRatio);
      for (let i = 0; i < NB_SUB; i += 2) {
        exc[i] = f32(FOLDING_GAIN * low[offset + i]) * g;
        exc[i + 1] = -f32(f32(FOLDING_GAIN * low[offset + i + 1]) * g);
      }
    } else {
      const gc = f32(0.87360 * GC_BOUND[unpack(r, 4)]);
      const scale = f32(f32(gc * st.lowExcRms[sub]) / filterRatio);
      splitCbUnquant(exc, sm.innov, r, st.ind, st.signs);
      for (let i = 0; i < NB_SUB; i++) exc[i] = scale * exc[i];
      if (sm.dbl) {
        const innov2 = st.innov2, s2 = f32(f32(0.4) * scale);
        innov2.fill(0);
        splitCbUnquant(innov2, sm.innov, r, st.ind, st.signs);
        for (let i = 0; i < NB_SUB; i++) { innov2[i] = s2 * innov2[i]; exc[i] = exc[i] + innov2[i]; }
      }
    }
    iirMem16(st.excBuf, 0, st.interpQlpc, hi, offset, NB_SUB, SB_ORDER, st.memSp);
    st.excBuf.set(exc);
    st.interpQlpc.set(ak);
    const rms = computeRms(st.excBuf, 0, NB_SUB);
    excEnerSum = f32(excEnerSum + f32(f32(rms * rms) / 4));
  }
  st.lastEner = f32(Math.sqrt(excEnerSum));
  qmfSynth(out, hi, out, st.g0Mem, st.g1Mem, st.xx1, st.xx2);
  st.oldQlsp.set(qlsp);
  st.first = 0;
  return 0;
}

function decoder(wideband) {
  const st = wideband ? sbState() : nbState(false), size = wideband ? 2 * NB_FRAME : NB_FRAME;
  const out = new Float32Array(size), r = reader(new Uint8Array(0));
  return {
    size, out, st,
    // Decodes the frame whose header loop starts at bit offset start of bytes into out.
    frame(bytes, start, path) {
      r.bytes = bytes; r.end = bytes.length * 8; r.pos = start; r.overflow = false;
      if ((wideband ? sbDecode(st, r, out) : nbDecode(st, r, out)) !== 0) throw coreError('speex.format', { path });
      return out;
    }
  };
}
// Warms the decoder up with the last PRIME_FRAMES frames of the previous file of the same stream (if it reads as one).
function prime(dec, prev, wideband, path) {
  if (!prev || !prev.length) return false;
  let info;
  try { info = scan(prev, path); } catch (error) { return false; }
  if (info.wideband !== wideband) return false;
  const from = Math.max(0, info.frames - PRIME_FRAMES);
  skipHistory(dec.st, prev, info.bitOffsets.slice(0, from), wideband);
  for (const start of info.bitOffsets.slice(from)) dec.frame(prev, start, path);
  return true;
}
// Decoder state that never decays depends on every frame since the start of the previous file: the noise generators'
// seeds (160 draws per narrowband null or submode-1 frame, 160 per wideband DTX high band), the vocoder's pulse phase
// and the DTX flag. Replay them over the frames before the priming window.
function skipHistory(st, bytes, offsets, wideband) {
  const nb = wideband ? st.nb : st, r = reader(bytes);
  let draws = 0, hiDraws = 0;
  for (const start of offsets) {
    r.pos = start; r.overflow = false;
    const m = nbHeader(r), end = r.pos + NB_BITS[m] - 5;
    if (m === 1) {
      r.pos += 18;   // LSPs (lbr); then open-loop pitch, pitch coefficient, gain, DTX code
      const pitch = PITCH_START + unpack(r, 7);
      for (let sub = 0; sub < 4; sub++) {
        while (nb.vocOffset < NB_SUB) nb.vocOffset += pitch;
        nb.vocOffset -= NB_SUB;
      }
      r.pos = end - 4; nb.dtx = unpack(r, 4) === 15 ? 1 : 0;
    } else if (m > 1) nb.dtx = 0;
    if (m <= 1) draws += NB_FRAME;
    if (wideband && nb.dtx) {
      r.pos = end;
      if (!(remaining(r) > 0 && peek(r)) || (unpack(r, 1), unpack(r, 3)) === 0) hiDraws += NB_FRAME;
    }
  }
  nb.seed = lcgSkip(nb.seed, draws);
  if (wideband) st.seed = lcgSkip(st.seed, hiDraws);
}
// n steps of speex_rand's seed = 1664525 * seed + 1013904223 (mod 2^32), by repeated squaring of the affine map.
function lcgSkip(seed, n) {
  let a = 1664525, c = 1013904223;
  for (; n > 0; n = Math.floor(n / 2)) {
    if (n % 2) seed = (Math.imul(a, seed) + c) >>> 0;
    c = (Math.imul(a, c) + c) >>> 0; a = Math.imul(a, a) >>> 0;
  }
  return seed;
}
// A whole file into 16-bit PCM, rounded and clipped as speex_decode_int does. prev: the previous file's bytes (or null).
function decode(bytes, path, prev = null) {
  const info = scan(bytes, path), dec = decoder(info.wideband), pcm = new Int16Array(info.samples);
  const primed = prime(dec, prev, info.wideband, path);
  let at = 0;
  for (const start of info.bitOffsets) {
    const out = dec.frame(bytes, start, path);
    for (let i = 0; i < dec.size; i++) {
      const x = out[i];
      pcm[at++] = x > 32767 ? 32767 : x < -32768 ? -32768 : Math.floor(0.5 + x);
    }
  }
  return { pcm, rate: info.rate, frames: info.frames, primed };
}
// The float output of the decoder (16-bit scale, not clipped).
function decodeFloat(bytes, path) {
  const info = scan(bytes, path), dec = decoder(info.wideband), pcm = new Float32Array(info.samples);
  let at = 0;
  for (const start of info.bitOffsets) { pcm.set(dec.frame(bytes, start, path), at); at += dec.size; }
  return pcm;
}

const api = { scan, decode, decodeFloat, PRIME_FRAMES };
root.VDRSpeex = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
