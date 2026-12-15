// SPDX-License-Identifier: MIT
// MSB-first packed G.726. A fixed-size chunk starts on a code boundary.
// The JS launcher initializes the tables, clears state once per decode and
// copies only the current chunk in and its PCM out.
'use strict';
const {assemble,func,vars,range,i,set,tee,inc,loop,brIf,when,select} = require('./emit.js');
const WT=131072, HIST=163840, LOG=294912, PARAM=311296;
const STATE=311424, INPUT=311552, OUTPUT=314112;
const six=fn=>range(6,fn);
const state=[...six(j=>'w'+j),...six(j=>'h'+j),
  'near','far','recent','older','last','prior','fast','slow','speed','short','long'];
const add=(...xs)=>xs.reduce((a,b)=>i.add(a,b));
const sub=(a,b)=>i.sub(a,b), neg=x=>sub(0,x);
const mask=x=>i.and(x,65535);
const min=(a,b)=>select(a,b,i.lt(a,b));
const max=(a,b)=>select(a,b,i.gt(a,b));
const clamp=(x,lo,hi)=>[set('clip',max(x,lo)),min('clip',hi)];
const abs=x=>sub(i.xor(x,i.shr(x,31)),i.shr(x,31));
const weight=x=>i.u16(i.and(i.shr(x,1),32766),WT);
const product=(x,h)=>i.s16(i.shl(mask(add(x,h)),1));
function decode() {
  return func('decode',vars('i32','bits count'),{
    ...vars('i32',[...state,...six(j=>'t'+j)]),
    ...vars('i32','at pos p code word mask shift sign base mix scale entry mag diff tr whole limit move'),
    ...vars('i32','partial total x err dir match coupling farGain bound strength stable target clip tmp')
  },[
    state.map((a,k)=>set(a,i.load(0,STATE+k*4))),
    set('mask',sub(i.shl(1,'bits'),1)),set('shift',sub(16,'bits')),
    set('at',OUTPUT),
    loop(
      set('p',i.shru('pos',3)),
      set('word',i.or(i.shl(i.u8('p',INPUT),8),i.u8('p',INPUT+1))),
      set('word',i.and(i.shru('word',sub('shift',i.and('pos',7))),'mask')),
      inc('pos','bits'),
      set('code',i.load(i.shl('word',2),PARAM)),
      set('sign',i.and('code',32768)),
      // Fast and slow step size mixture. Retain the fractional slow bits.
      set('base',i.shr('slow',6)),set('mix',min(64,i.shr('speed',2))),
      set('scale',i.shr(add('slow',i.mul(sub('fast','base'),'mix')),6)),
      set('entry',i.load(i.shl(add(i.and('code',4095),i.shr('scale',2)),2),LOG)),
      set('mag',mask('entry')),set('diff',select(neg('mag'),'mag','sign')),
      set('tr',0),
      when(i.lt('far',-11776),[
        set('whole',i.shr('slow',15)),
        set('limit',select(31<<10,i.shl(add(32,i.and(i.shr('slow',10),31)),'whole'),i.gt('whole',9))),
        set('tr',i.gt('mag',i.shr(i.mul(3,'limit'),2)))
      ]),
      // Compute the six zero-predictor terms in two groups. Four
      // adjacent signed weights share one contribution index.
      // Keep the original unshifted weights for leakage below.
      six(j=>set('t'+j,weight('w'+j))),
      set('partial',add(...range(2,k=>add(...range(3,j=>product('t'+(3*k+j),'h'+(3*k+j))))))),
      set('total',add('partial',product(weight('far'),'older'),product(weight('near'),'recent'))),
      set('move',select(select(-128,128,'sign'),0,'mag')),
      six(j=>{
        const delta = select(neg('move'),'move',i.and('h'+j,32768));
        return set('w'+j,i.sx16(add(sub('w'+j,i.shr('w'+j,8)),delta)));
      }),
      range(5,j=>set('h'+(5-j),'h'+(4-j))),
      set('h0',i.or(i.shru('entry',16),'sign')),
      set('x',i.sx16(add(i.shr('total',1),'diff'))),
      set('err',i.sx16(add(i.shr('partial',1),'diff'))),
      set('older','recent'),
      set('recent',i.u16(i.shl(mask('x'),1),HIST)),
      set('tmp',i.shl('x',2)),i.store16('at',clamp('tmp',-65535,65535)),
      // Pole update. Do the limiting before clearing on a transition.
      set('dir',i.or(i.shr('err',31),1)),set('match',i.mul('dir','last')),
      set('coupling',clamp('near',-8191,8191)),
      set('farGain',add(i.shl(i.mul('dir','prior'),7),i.shr(i.mul(neg('match'),'coupling'),5))),
      inc('far',sub(select('farGain',0,'err'),i.shr('far',7))),
      set('far',clamp('far',-12288,12288)),
      set('bound',sub(15360,'far')),
      inc('near',sub(select(i.mul('match',192),0,'err'),i.shr('near',8))),
      set('near',clamp('near',neg('bound'),'bound')),
      when('tr',[set('near',0),set('far',0),six(j=>set('w'+j,0))]),
      set('prior','last'),set('last','dir'),
      set('fast',add('scale',i.shr('code',16),i.shr(neg('scale'),5))),
      set('fast',clamp('fast',544,5120)),
      inc('slow',add('fast',i.shr(neg('slow'),6))),
      set('strength',i.and(i.shru('code',12),7)),
      inc('short',i.shr(sub(i.shl('strength',9),'short'),5)),
      inc('long',i.shr(sub(i.shl('strength',11),'long'),7)),
      set('tmp',sub(i.shl('short',2),'long')),
      set('stable',i.lt(abs('tmp'),i.shr('long',3))),
      set('target',select(0,512,i.and(i.and(i.ge('scale',1536),'stable'),i.ge('far',-11776)))),
      set('speed',select(256,add('speed',i.shr(sub('target','speed'),4)),'tr')),
      inc('at',2),inc('count',-1),brIf('count')
    ),
    state.map((a,k)=>i.store(0,a,STATE+k*4))
  ]);
}
module.exports = () => assemble([decode()],5);
