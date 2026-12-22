// SPDX-License-Identifier: MIT
// MSB-first packed G.726. A fixed-size chunk starts on a code boundary.
// The JS launcher initializes the tables, clears state once per decode and
// copies only the current chunk in and its PCM out.
'use strict';
const {assemble,func,vars,range,i,v,s8,i4,f4,set,inc,loop,brIf,when,select} = require('./emit.js');
const WT=131072, HIST=163840, LOG=294912, PARAM=311296;
const STATE=311424, INPUT=311552, OUTPUT=314112;
const six=fn=>range(6,fn);
const scalar=['near','far','recent','older','last','prior','fast','slow','speed','short','long'];
const add=(...xs)=>xs.reduce((a,b)=>i.add(a,b));
const sub=(a,b)=>i.sub(a,b), neg=x=>sub(0,x);
const mask=x=>i.and(x,65535);
const min=(a,b)=>select(a,b,i.lt(a,b));
const max=(a,b)=>select(a,b,i.gt(a,b));
const clamp=(x,lo,hi)=>[set('clip',max(x,lo)),min('clip',hi)];
const abs=x=>sub(i.xor(x,i.shr(x,31)),i.shr(x,31));
const weight=x=>i.u16(i.and(i.shr(x,1),32766),WT);
const product=(x,h)=>i.s16(i.shl(mask(add(x,h)),1));
// Encode all six zero-predictor weights like the scalar pole table.
// For a positive integer up to 8191, Float32 is exact. Its exponent
// minus 126 is the bit length, and bits 22..18 are the five fraction
// bits. Unsigned saturating subtraction also maps zero to code zero.
const packed = lanes => i4.shru(f4.fromI(lanes),18);
function predictor() {
  const term = j => i.s16(i.shl(s8.getU('indices',j),1));
  return [
    set('wa',v.and(s8.abs(s8.shr('weights',2)),s8.c(8191))),
    set('indices',s8.narrowU(packed(i4.lowU('wa')),packed(i4.highU('wa')))),
    set('indices',s8.shl(s8.subSatU('indices',s8.c(126<<5)),5)),
    set('indices',v.or('indices',v.and('weights',s8.c(32768)))),
    // Wrap the sum in 16 bits so the two sign bits combine by XOR.
    set('indices',s8.add('indices','history')),
    set('partial',add(add(term(0),term(1),term(2)),add(term(3),term(4),term(5)))),
    set('partial',i.sx16('partial')),
    set('total',i.sx16(add('partial',product(weight('far'),'older'),product(weight('near'),'recent'))))
  ];
}
function decode() {
  return func('decode',vars('i32','bits count'),{
    ...vars('v128','weights history signs wa indices'),
    ...vars('i32',scalar),
    ...vars('i32','at pos p code word mask shift sign base mix scale leak entry mag diff tr whole limit move'),
    ...vars('i32','partial total x err dir match coupling farGain bound strength stable target clip tmp')
  },[
    // Six signed weights and six unsigned history indices, each stored
    // in a 32-bit state slot. Only the first six lanes are ever read.
    set('weights',s8.narrowS(v.load(0,STATE),v.load(0,STATE+16))),
    set('history',s8.narrowU(v.load(0,STATE+24),v.load(0,STATE+40))),
    scalar.map((a,k)=>set(a,i.load(0,STATE+48+k*4))),
    set('mask',sub(i.shl(1,'bits'),1)),set('shift',sub(16,'bits')),
    // The zero predictor leaks 1/256, or 1/512 at five bits.
    set('leak',add(8,i.eq('bits',5))),set('at',OUTPUT),
    loop(
      predictor(),
      set('p',i.shru('pos',3)),
      set('word',i.or(i.shl(i.u8('p',INPUT),8),i.u8('p',INPUT+1))),
      set('word',i.and(i.shru('word',sub('shift',i.and('pos',7))),'mask')),
      inc('pos','bits'),
      set('code',i.load(i.shl('word',2),PARAM)),
      set('sign',i.and('code',32768)),
      // Fast and slow step size mixture (4.2.4). The slow factor is truncated
      // first, and the product is truncated as a magnitude.
      set('base',i.shr('slow',6)),set('mix',min(64,i.shr('speed',2))),
      set('tmp',sub('fast','base')),set('scale',i.shr(i.mul(abs('tmp'),'mix'),6)),
      set('scale',add('base',select(neg('scale'),'scale',i.lt('tmp',0)))),
      set('entry',i.load(i.shl(add(i.and('code',4095),i.shr('scale',2)),2),LOG)),
      set('mag',mask('entry')),set('diff',select(neg('mag'),'mag','sign')),
      set('tr',0),
      when(i.lt('far',-11776),[
        set('whole',i.shr('slow',15)),
        set('limit',select(31<<10,i.shl(add(32,i.and(i.shr('slow',10),31)),'whole'),i.gt('whole',9))),
        set('tr',i.gt('mag',i.shr(i.mul(3,'limit'),2)))
      ]),
      // Scale adaptation is independent of this sample's pole update.
      set('fast',add('scale',i.shr('code',16),i.shr(neg('scale'),5))),
      set('fast',clamp('fast',544,5120)),
      inc('slow',add('fast',i.shr(neg('slow'),6))),
      set('strength',i.and(i.shru('code',12),7)),
      inc('short',i.shr(sub(i.shl('strength',9),'short'),5)),
      inc('long',i.shr(sub(i.shl('strength',11),'long'),7)),
      set('move',select(select(-128,128,'sign'),0,'mag')),
      // (move XOR sign mask) - sign mask selects +/-move per tap.
      // The lane additions wrap exactly like the scalar 16-bit update.
      set('signs',s8.shr('history',15)),
      set('weights',s8.add(s8.sub('weights',s8.shr('weights','leak')),
        s8.sub(v.xor(s8.splat('move'),'signs'),'signs'))),
      set('history',s8.shuffle(s8.splat(i.or(i.shru('entry',16),'sign')),'history',0,8,9,10,11,12,13,14)),
      set('x',i.sx16(add(i.shr('total',1),'diff'))),
      set('err',i.sx16(add(i.shr('partial',1),'diff'))),
      set('older','recent'),
      set('recent',i.u16(i.shl(mask('x'),1),HIST)),
      // Linear output: limit to 14 bits, then scale to 16.
      i.store16('at',i.shl(clamp('x',-8191,8191),2)),
      // Pole update. Do the limiting before clearing on a transition.
      set('dir',i.or(i.shr('err',31),1)),set('match',i.mul('dir','last')),
      set('coupling',clamp('near',-8191,8191)),
      set('farGain',add(i.shl(i.mul('dir','prior'),7),i.shr(i.mul(neg('match'),'coupling'),5))),
      inc('far',sub(select('farGain',0,'err'),i.shr('far',7))),
      set('far',clamp('far',-12288,12288)),
      set('bound',sub(15360,'far')),
      inc('near',sub(select(i.mul('match',192),0,'err'),i.shr('near',8))),
      set('near',clamp('near',neg('bound'),'bound')),
      when('tr',[set('near',0),set('far',0),set('weights',s8.c(0))]),
      set('prior','last'),set('last','dir'),
      set('tmp',sub(i.shl('short',2),'long')),
      set('stable',i.lt(abs('tmp'),i.shr('long',3))),
      set('target',select(0,512,i.and(i.and(i.ge('scale',1536),'stable'),i.ge('far',-11776)))),
      set('speed',select(256,add('speed',i.shr(sub('target','speed'),4)),'tr')),
      inc('at',2),inc('count',-1),brIf('count')
    ),
    six(j=>i.store(0,s8.get('weights',j),STATE+j*4)),
    six(j=>i.store(0,s8.getU('history',j),STATE+24+j*4)),
    scalar.map((a,k)=>i.store(0,a,STATE+48+k*4))
  ]);
}
module.exports = () => assemble([decode()],5);
