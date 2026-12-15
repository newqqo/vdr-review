// SPDX-License-Identifier: MIT
// Fixed-point synthesis, from the staging and saturation in g7221.js.
// Layout in bytes. A and B are the two 320-element int16 buffers. The
// remaining constants are populated once from JS on the executing engine.
'use strict';
const {assemble,func,vars,range,i,v,b16,s8,i4,set,inc,loop,brIf,when,call,select,ret} = require('./emit.js');
const A=0, B=640, ROUND=1280, OFF=2560, CORE=3200, ROT=3456;
const rev = x => s8.shuffle(x,x,7,6,5,4,3,2,1,0);
// In small transforms the final vector may overlap its predecessor.
// Loads and stores are in different buffers, so this is harmless.
const runs = half => range(Math.ceil(half/8),j=>Math.min(j*8,half-8));

function splits() {
  const pair = sign => s8.c(1,sign,1,sign,1,sign,1,sign);
  const first = (k,sign) => {
    const bias = ROUND + (sign<0 ? 640 : 0) + k*16;
    return i4.shr(i4.add(i4.dot(k?'b':'a',pair(sign)),v.load('p',bias)),1);
  };
  const split = (n,src,dst) => [
    set('p',src), set('q',dst),
    loop(
      runs(n/2).map(j=>[
        set('a',v.load('p',4*j)),set('b',v.load('p',4*j+16)),
        set('u',s8.shuffle('a','b',0,2,4,6,8,10,12,14)),
        set('v',s8.shuffle('a','b',1,3,5,7,9,11,13,15)),
        v.store('q',s8.addSat('u','v'),2*j),
        // Clip -(-32768) to +32767 before the saturating addition.
        set('d',s8.addSat('u',s8.subSat(i4.c(0),'v'))),
        v.store('q',rev('d'),2*(n-j-8))
      ]),
      inc('p',n*2),inc('q',n*2),brIf(i.lt('p',src+640))
    )
  ];
  return func('splits',{}, {...vars('i32','p q'),...vars('v128','a b u v d')},[
    set('p',0),set('q',B),
    loop(
      set('a',v.load('p')),set('b',v.load('p',16)),
      v.store('q',s8.narrowS(first(0,1),first(1,1))),
      // The first reversed difference is a wrapping Int16 store.
      v.store(i.sub(3*B-16,'q'),v.shuffle(first(0,-1),first(1,-1),
        28,29,24,25,20,21,16,17,12,13,8,9,4,5,0,1)),
      inc('p',32),inc('q',16),brIf(i.lt('p',640))
    ),
    split(160,B,A),split(80,A,B),split(40,B,A),split(20,A,B)
  ]);
}
function core() {
  const clamp = x => i4.min(i4.max(x,i4.c(-0x40000000)),i4.c(0x3fffffff));
  const round = x => i4.shr(i4.add(x,i4.c(16384)),15);
  const combine = fast => range(5,j=>[
    set('x',v.splat32('p',4*j)),
    range(3,k=>{
      const acc = 'a'+k;
      const w = v.load(0,CORE+j*48+k*16);
      // The wide dot product can add adjacent terms together only if
      // no intermediate can reach the saturation thresholds.
      if (fast) return set(acc,i4.add(acc,i4.dot('x',w)));
      return [
        set('w',w),
        set(acc,clamp(i4.add(acc,i4.dot('x',v.and('w',i4.c(65535)))))),
        set(acc,clamp(i4.add(acc,i4.dot('x',v.andnot('w',i4.c(65535))))))
      ];
    })
  ]);
  return func('core',{},{
    ...vars('i32','p q bound'),...vars('v128','a0 a1 a2 x w')
  },[
    set('p',B),set('q',A),
    loop(
      // Sum absolute values in 32-bit lanes, including abs(-32768).
      set('x',i4.add(i4.abs(v.s16('p')),i4.abs(v.s16('p',8)))),
      set('x',i4.add('x',i4.abs(i4.low(v.load32('p',16))))),
      set('bound',i.add(i.add(i4.get('x',0),i4.get('x',1)),i.add(i4.get('x',2),i4.get('x',3)))),
      range(3,k=>set('a'+k,i4.c(0))),
      // If sum |x| < 32768 then every partial sum is strictly below
      // 2^30 in magnitude. Otherwise clamp after EACH multiply-add.
      when(i.lt('bound',32768),combine(true),combine(false)),
      v.store('q',s8.narrowS(round('a0'),round('a1'))),
      v.store64('q',s8.narrowS(round('a2'),i4.c(0)),12),
      inc('p',20),inc('q',20),brIf(i.lt('p',B+640))
    )
  ]);
}
function combine() {
  let weights=ROT;
  const stage = (n,src,dst) => {
    const half=n/2, at=weights;
    weights += half*8;
    return [
      set('p',src),set('q',dst),
      loop(
        runs(half).map(k=>{
          const dot = (a,pos) => i4.shr(i4.add(i4.dot(a,v.load(0,pos)),i4.c(8192)),14);
          const rotate = pos => s8.narrowS(dot('l',pos+4*k),dot('h',pos+4*k+16));
          return [
            set('a',v.load('p',2*k)),set('b',v.load('p',2*(half+k))),
            set('l',s8.shuffle('a','b',0,8,1,9,2,10,3,11)),
            set('h',s8.shuffle('a','b',4,12,5,13,6,14,7,15)),
            v.store('q',rotate(at),2*k),
            set('a',rotate(at+4*half)),v.store('q',rev('a'),2*(n-k-8))
          ];
        }),
        inc('p',2*n),inc('q',2*n),brIf(i.lt('p',src+640))
      )
    ];
  };
  return func('combine',{}, {...vars('i32','p q'),...vars('v128','a b l h')},[
    stage(20,A,B),stage(40,B,A),stage(80,A,B),stage(160,B,A),stage(320,A,B)
  ]);
}
function synth() {
  const shift = negative => loop(
    set('t',s8.addSat(v.load('p',B),v.load('p',OFF))),
    v.store('p',negative ? s8.addSat('t','t') : s8.shr('t','shift'),B),
    inc('p',16),brIf(i.lt('p',640))
  );
  return func('synth',{shift:'i32'},{p:'i32',t:'v128'},[
    call('splits'),call('core'),call('combine'),
    when(i.lt('shift',0),shift(true),shift(false))
  ]);
}
// Reflection and overlap. Low and high outputs share the same pair
// of inputs. Only after the complete dot product do we round and clip.
function window() {
  const dot = (val,off) => i4.shr(i4.add(i4.dot(val,v.load('tap',off)),i4.c(4096)),13);
  return func('window',{},{
    ...vars('i32','p q tap'),...vars('v128','a b l h')
  },[
    set('q',624),set('tap',6144),
    loop(
      set('a',v.load('q',320)),set('b',v.load('p',7424)),
      set('l',s8.shuffle('a','b',7,8,6,9,5,10,4,11)),
      set('h',s8.shuffle('a','b',3,12,2,13,1,14,0,15)),
      v.store('p',s8.narrowS(dot('l',0),dot('h',16))),
      set('a',s8.narrowS(dot('l',640),dot('h',656))),
      v.store('q',rev('a')),
      inc('p',16),inc('q',-16),inc('tap',32),brIf(i.lt('p',320))
    )
  ]);
}
// Reconstruct one 20-coefficient region. Read the original high bits
// first via an unaligned little-endian load into the reversed frame.
// Negative return means insufficient bits, with the true cursor in ~pos.
const CENT=8448, NOISE=7904, TABLES=7936, FIRST=8272, CATS=8304, AMP=8320, SEED=8352, MASKS=12288;
function vectors(dim) {
  return func('vectors'+dim,vars('i32','c pos end p scale'),
    vars('i32','limit table cent word entry used signs value mask'),[
    set('limit',i.add('p',40)),
    set('table',i.load(i.shl('c',2),TABLES)),set('cent',i.add(CENT,i.shl('c',5))),
    loop(
      set('word',i.shl(i.load(i.sub(FIRST,i.shru('pos',3))),i.and('pos',7))),
      set('entry',i.load(i.add('table',i.and(i.shru('word',21),2044)))),
      when(i.lt('entry',0),
        set('entry',i.load(i.add('table',i.shl(i.sub(i.and(i.shru('word',16),127),'entry'),2))))),
      set('used',i.and('entry',31)),set('signs',i.and(i.shr('entry',5),7)),
      inc('pos','used'),
      when(i.gt(i.add('pos','signs'),'end'),
        ret(i.xor(-1,select('end','pos',i.gt('pos','end'))))),
      inc('pos','signs'),set('word',i.shl('word','used')),
      range(dim,j=>[
        set('value',i.shr(i.mul('scale',i.s16(i.add('cent',i.and(i.shru('entry',7+4*j),30)))),12)),
        set('mask',i.xor(i.shr('word',31),-1)),
        i.store16('p',i.sub(i.xor('value','mask'),'mask'),2*j),
        // Sign slots were reserved for every nonzero digit, but the
        // sign cursor advances only when the scaled magnitude is nonzero.
        j+1<dim ? set('word',i.shl('word',i.ne('value',0))) : []
      ]),
      inc('p',dim*2),brIf(i.lt('p','limit'))
    ),'pos'
  ],'i32');
}
function spectrum() {
  const decode = dim => set('pos',call('vectors'+dim,'c','pos','end','p','scale'));
  // Each ten-sample half consumes one new pseudo-random word. The
  // mask selects consecutive bits for the zero lanes, skipping nonzeros.
  const half = off => [
    set('w',i.sx16(i.add('s0','s3'))),inc('w',i.lt('w',0)),
    set('s3','s2'),set('s2','s1'),set('s1','s0'),set('s0','w'),
    set('x',v.load('p',off)),set('z',s8.eq('x',i4.c(0))),
    set('mask',s8.mask('z')),
    set('bits',v.and(s8.splat('w'),v.load(i.shl('mask',4),MASKS))),
    set('sign',s8.eq('bits',i4.c(0))),
    v.store('p',v.select(s8.sub(v.xor('amp','sign'),'sign'),'x','z'),off),
    set('w',i.shr('w',i.popcnt('mask'))),
    range(2,j=>[
      set('x0',i.s16('p',off+16+2*j)),
      i.store16('p',select('x0',select('a',i.sub(0,'a'),i.and('w',1)),'x0'),off+16+2*j),
      j ? [] : set('w',i.shr('w',i.eqz('x0')))
    ])
  ];
  return func('spectrum',vars('i32','pos end'),{
    ...vars('i32','c r p scale s0 s1 s2 s3 w a mask x0'),
    ...vars('v128','x z amp bits sign')
  },[
    range(4,j=>set('s'+j,i.s16(0,SEED+2*j))),
    loop(
      set('c',select(7,i.u8('r',CATS),i.lt('pos',0))),
      set('scale',i.s16(i.shl('r',1),AMP)),
      when(i.ne('c',7),[
        when(i.lt('c',3),decode(2),when(i.lt('c',5),decode(4),
          when(i.lt('c',7),decode(5),[
            when(i.lt('pos','end'),ret(0x7fffffff)),set('pos',i.xor('pos',-1))
          ]))),
        when(i.lt('pos',0),set('c',7))
      ]),
      when(i.ge('c',5),[
        when(i.eq('c',7),[
          v.store('p',i4.c(0)),v.store('p',i4.c(0),16),v.store64('p',i4.c(0),32)
        ]),
        set('a',i.shr(i.mul(i.s16(i.shl('c',1),NOISE),'scale'),15)),
        set('amp',s8.splat('a')),half(0),half(20)
      ]),
      inc('p',40),inc('r',1),brIf(i.lt('r',14))
    ),
    range(4,j=>i.store16(0,'s'+j,SEED+2*j)),
    // The final two regions are above the coded bandwidth.
    range(5,j=>v.store(0,i4.c(0),560+16*j)),
    'pos'
  ],'i32');
}
// All fourteen region priorities fit in two signed halfword vectors.
// Pack the index into the low four bits. A minimum chooses the first
// tied item and a maximum the last, as in the two original scans.
const RMS=8704, COST=8736, UP=8752, DOWN=8784, LOW=8816, BAL=8832;
function categorize() {
  const trial = offset => [
    set('base',s8.splat(offset)),
    range(2,k=>[
      set('d'+k,s8.sub('base','r'+k)),
      set('c'+k,s8.max(i4.c(0),s8.min(s8.c(7),s8.shr('d'+k,1))))
    ]),
    set('cats',b16.narrowU('c0','c1')),
    // Indices 14 and 15 are padded low enough for category 7 (cost 0).
    set('sum',i4.pairAdd(s8.pairAdd(v.swizzle('cost','cats')))),
    set('bits',i.add(i.add(i4.get('sum',0),i4.get('sum',1)),i.add(i4.get('sum',2),i4.get('sum',3))))
  ];
  const reduce = (addr,op) => [
    set('tmp',op(v.load(0,addr),v.load(0,addr+16))),
    ...[4,2,1].map(n=>set('tmp',op('tmp',s8.shuffle('tmp','tmp',...range(8,j=>j^n))))),
    set('best',s8.get('tmp',0)),set('pick',i.and('best',15))
  ];
  // The categories of the high/low bit estimates change independently.
  // At each step update just the winning region's priority and cost.
  const update = (higher) => {
    const addr=higher?CATS:LOW, step=higher?-1:1, scores=higher?UP:DOWN;
    return [
      set('old',i.u8('pick',addr)),set('c',i.add('old',step)),
      i.store8('pick','c',addr),
      inc('sumBits',i.sub(i.u8('c',COST),i.u8('old',COST))),
      i.store16(i.shl('pick',1),select(higher?32767:-32768,i.add('best',-32*step),
        i.eq('c',higher?0:7)),scores)
    ];
  };
  return func('categorize',vars('i32','available control'),{
    ...vars('i32','estimate offset bits sumBits lo hi best pick c old n'),
    ...vars('v128','cost base r0 r1 d0 d1 c0 c1 cats sum tmp score')
  },[
    set('estimate',select(i.add(320,i.shr(i.mul(i.sub('available',320),5),3)),'available',i.gt('available',320))),
    set('offset',-25),set('cost',v.load(0,COST)),
    set('r0',v.load(0,RMS)),set('r1',v.load(0,RMS+16)),
    set('n',32),
    loop(
      trial(i.add('offset','n')),
      inc('offset',select('n',0,i.ge('bits',i.sub('estimate',32)))),
      set('n',i.shr('n',1)),brIf('n')
    ),
    trial('offset'),v.store(0,'cats',CATS),v.store(0,'cats',LOW),
    set('sumBits',i.shl('bits',1)),set('estimate',i.shl('estimate',1)),
    range(2,k=>[
      set('score',s8.add(s8.shl(s8.sub('d'+k,s8.shl('c'+k,1)),4),s8.c(...range(8,j=>j+8*k)))),
      v.store(0,v.select(s8.c(32767),'score',v.or(s8.eq('c'+k,i4.c(0)),
        k?s8.c(0,0,0,0,0,0,-1,-1):i4.c(0))),UP+16*k),
      v.store(0,v.select(s8.c(-32768),'score',s8.eq('c'+k,s8.c(7))),DOWN+16*k)
    ]),
    set('lo',16),set('hi',16),set('n',15),
    loop(
      set('best',32767),
      when(i.le('sumBits','estimate'),reduce(UP,s8.min)),
      when(i.ne('best',32767),[
        update(true),inc('lo',-1),i.store8('lo','pick',BAL)
      ],[
        reduce(DOWN,s8.max),
        // A missing pick would make the reference bit count NaN.
        // Keep choosing this branch for the remaining steps.
        when(i.eq('best',-32768),[set('pick',-1),set('sumBits',0x7fffffff)],update(false)),
        i.store8('hi','pick',BAL),inc('hi',1)
      ]),
      inc('n',-1),brIf('n')
    ),
    // Materialize only the requested row of the 16-row result.
    when('control',loop(
      set('pick',i.s8('lo',BAL)),
      when(i.ge('pick',0),i.store8('pick',i.add(1,i.u8('pick',CATS)),CATS)),
      inc('lo',1),inc('control',-1),brIf('control')
    )),
    when(i.and(i.lt('lo','hi'),i.eq(i.s8('lo',BAL),-1)),
      i.store8(0,i.add(1,i.u8(0,CATS+13)),CATS+13))
  ]);
}
module.exports = () => assemble([splits(),core(),combine(),synth(),window(),
  vectors(2),vectors(4),vectors(5),spectrum(),categorize()],2);
