// SPDX-License-Identifier: MIT
// SIMD deblocking for the I/P subset in h264.js. Process commands in
// raster order, one plane at a time. The stripe contains 4 previous rows
// and 16 new rows. Only the lines ALONG an edge are independent.
'use strict';
const {assemble,func,vars,range,i,v,b16,s8,i4,set,inc,loop,block,brIf,when,ret,call,select,fill} = require('./emit.js');
const names=(s,n)=>range(n,j=>s+j);
const zero=i4.c(0);
const {sub,shl,shr}=s8;
const add=(...args)=>args.reduce((x,y)=>s8.add(x,y));
const limit=(x,k)=>s8.min(s8.max(x,s8.neg(k)),k);
const diff=(a,b)=>b16.sub(b16.maxU(a,b),b16.minU(a,b));
const lt=(a,b,t)=>b16.ltU(diff(a,b),t);
const mul2=x=>shl(x,1);
const quarter=(...xs)=>shr(add(...xs,s8.c(2)),2);
const eighth=(...xs)=>shr(add(...xs,s8.c(4)),3);

// Swap one row-index bit with the corresponding column-index bit at
// each stage. This transposes 2 independent 8x8 or 4 independent 4x4
// byte matrices. The same network turns columns back into rows.
function transpose(n) {
  const code=[];
  for (let bit=1;bit<n;bit*=2) {
    for (let a=0;a<n;a++) if (!(a&bit)) {
      const x='x'+a, y='x'+(a+bit);
      const mix=side=>v.shuffle(x,y,...range(16,k=>(k&bit?16:0)+(k&~bit)+side));
      code.push(set('tmp',mix(0)),set(y,mix(bit)),set(x,'tmp'));
    }
  }
  return code;
}
function vertical(n,write) {
  const block=range(n,k=>{
    const val='x'+k;
    if(n===8) return write ?
      [v.store64('r'+k,val),v.store64('r'+(k+8),val,0,1)] :
      set(val,v.load64Lane('r'+(k+8),v.load64('r'+k),0,1));
    if(write) return range(4,j=>v.store32('r'+(k+4*j),val,0,j));
    let x=v.load32('r'+k);
    for(let j=1;j<4;j++) x=v.load32Lane('r'+(k+4*j),x,0,j);
    return set(val,x);
  });
  if (write) return [transpose(n),block];
  return [
    set('r0',i.sub('at',n/2)),
    range(15,k=>set('r'+(k+1),i.add('r'+k,'w'))),
    block,transpose(n)
  ];
}
function horizontal(n,write) {
  const rows=range(n,j=>write?v.store('r'+j,'x'+j):set('x'+j,v.load('r'+j)));
  if(write) return rows;
  return [
    set('r0',i.sub('at',i.mul('w',n/2))),
    range(n-1,k=>set('r'+(k+1),i.add('r'+k,'w'))),
    rows
  ];
}

// Reconstruct each active line from its unmodified samples. For strong
// edges either side can independently choose the long filter.
function strong(n,out) {
  const side=(p,q,j,dir,ap)=>{
    const p0=p+0,p1=p+1,p2=p+2,p3=p+3,q0=q+0,q1=q+1;
    const short=quarter(mul2(p1),p0,q1);
    if(n===4) return out(j,short);
    const long=eighth(p2,mul2(p1),mul2(p0),mul2(q0),q1);
    return [
      set('k',v.and(ap,'close')),
      out(j,v.select(long,short,'k')),
      out(j+dir,v.select(quarter(p2,p1,p0,q0),p1,'k')),
      out(j+2*dir,v.select(eighth(mul2(p3),mul2(p2),p2,p1,p0,q0),p2,'k'))
    ];
  };
  return [side('p','q',n/2-1,-1,'ap'),side('q','p',n/2,1,'aq')];
}
function weak(n,out) {
  const m=n/2;
  const side=(p,j,ap)=>[
    set('t',shr(sub(add(p+2,'mean'),mul2(p+1)),1)),
    out(j,add(p+1,v.and(ap,limit('t','tc'))))
  ];
  return [
    // ap and aq are 0 or -1, so subtract to increase the bound.
    set('k',n===4?add('tc',s8.c(1)):sub(sub('tc','ap'),'aq')),
    set('t',shr(add(shl(sub('q0','p0'),2),sub('p1','q1'),s8.c(4)),3)),
    set('delta',limit('t','k')),
    out(m-1,add('p0','delta')),out(m,sub('q0','delta')),
    n===4?[]:[
      set('mean',shr(add('p0','q0',s8.c(1)),1)),
      side('p',m-2,'ap'),side('q',m+1,'aq'),
      out(m-3,'p2'),out(m+2,'q2')
    ]
  ];
}
function edge(n) {
  const m=n/2, p='x'+(m-1), q='x'+m, p1='x'+(m-2), q1='x'+(m+1);
  const calc = half=>{
    const extend = half ? s8.highU : s8.lowU, flag = half ? s8.high : s8.low;
    const out=(j,x)=>set((half?'h':'l')+j,x);
    return [
      range(m,j=>[set('p'+j,extend('x'+(m-1-j))),set('q'+j,extend('x'+(m+j)))]),
      n===4?[]:[set('ap',flag('ap8')),set('aq',flag('aq8')),set('close',flag('close8'))],
      set('tc',extend('tc8')),
      when('strong',strong(n,out),weak(n,out))
    ];
  };
  const changed=n===8?[1,2,3,4,5,6]:[1,2];
  const flat=range(n-1,j=>v.xor('x'+(j+1),'x0')).reduce((a,b)=>v.or(a,b));
  return func('edge'+n,vars('i32','at w params bs packed'),{
    ...vars('i32',['vertical','strong',...names('r',16)]),
    ...vars('v128',[...names('x',n),...names('p',m),...names('q',m),...names('l',n),...names('h',n)]),
    ...vars('v128','a b tmp mask ap aq close tc ap8 aq8 close8 tc8 t k delta mean')
  },[
    set('vertical',i.lt('at',0)),set('at',i.and('at',0x7fffffff)),
    when('vertical',vertical(n,false),horizontal(n,false)),
    when(i.eqz(v.any(flat)),ret()),
    set('a',b16.splat('params')),set('b',b16.splat(i.shru('params',8))),
    set('mask',v.and(lt(p,q,'a'),v.and(lt(p1,p,'b'),lt(q1,q,'b')))),
    set('tmp',v.shuffle(i4.splat('bs'),zero,...range(16,k=>k>>2))),
    set('mask',v.and('mask',b16.ne('tmp',zero))),
    when(i.eqz(v.any('mask')),ret()),
    set('strong',i.eq('bs',0x04040404)),
    set('tc8',v.swizzle(i4.splat('packed'),'tmp')),
    n===4?[]:[
      set('ap8',lt('x1',p,'b')),set('aq8',lt('x6',q,'b')),
      set('close8',lt(p,q,b16.splat(i.add(i.and(i.shru('params',2),63),2))))
    ],
    calc(0),calc(1),
    changed.map(j=>set('x'+j,v.select(b16.narrowU('l'+j,'h'+j),'x'+j,'mask'))),
    when('vertical',vertical(n,true),horizontal(n,true))
  ]);
}
function run(n) {
  return func('run'+n,vars('i32','w p end plane origin tc'),vars('i32','params'),[
    loop(
      set('params',i.load(i.add('p','plane'))),
      when('params',call('edge'+n,i.add(i.load('p'),'origin'),'w','params',i.load('p',4),
        i.load(i.add(i.shru('params',16),'tc')))),
      inc('p',20),brIf(i.lt('p','end'))
    )
  ]);
}

// A whole coefficient block in one call. The caller stages the current
// slice in the stripe memory, with at least 2 KiB of lookahead or zero
// padding. Tables and registers live above the stripe and command list.
const CTX=262144, REG=262608, POS=262624, COEF=262688;
const STEPS=263168, SCAN=265216, SCALE4=266752, SCALE8=270080;
const plus=i.add, minus=i.sub, shl32=i.shl, shr32=i.shru;
function shiftBits(n) {
  return [
    set('free',plus(i.and(minus('pos',1),7),n)),
    inc('pos',n),
    // If free<8 the masked shift count is 24..31. Its contribution
    // is zero in the low 15 bits, just as on a non-refilling step.
    set('offset',i.or(shl32('offset',n),i.and(32767,
      shl32(i.u8(shr32(plus('pos',7),3)),minus('free',8)))))
  ];
}
function bin(index) {
  return [
    set('idx',index),set('state',i.u8('idx',CTX)),
    set('step',i.load(plus(shl32('state',4),i.and(shr32('range',4),12)),STEPS)),
    set('lps',i.and('step',255)),
    set('split',minus('range','lps')),
    set('lim',shl32('split',15)),
    set('less',i.lt('offset','lim')),
    i.store8('idx',shr32('step',select(16,8,'less')),CTX),
    set('offset',minus('offset',select(0,'lim','less'))),
    set('range',select('split','lps','less')),
    set('n',minus(i.clz('range'),23)), set('range',shl32('range','n')),
    shiftBits('n'),
    i.xor(i.and('state',1),i.eqz('less'))
  ];
}
function bypass() {
  return [
    shiftBits(1),
    set('lim',shl32('range',15)),set('bit',i.ge('offset','lim')),
    set('offset',minus('offset',select('lim',0,'bit'))),'bit'
  ];
}
function suffix() {
  return [
    set('k',0),
    block(loop(
      brIf(i.eqz(bypass()),1),
      when(i.ge('k',15),ret(select(-1,-2,i.gt('pos','end')))),
      inc('value',shl32(1,'k')),inc('k',1),brIf(1)
    )),
    when('k',loop(inc('k',-1),inc('value',shl32(bypass(),'k')),brIf('k')))
  ];
}
function coefficients() {
  const entry=i.load(plus(shl32('cat',8),shl32('j',2)),SCAN);
  return func('coefficients',vars('i32','cat qp level pos range offset end'),{
    ...vars('i32','idx state step lps split lim less n free bit'),
    ...vars('i32','stop cap first greater ctx value at k j count entries index big ac dc scale')
  },[
    set('big',i.eq('cat',5)),set('ac',i.or(i.eq('cat',1),i.eq('cat',4))),
    set('dc',i.or(i.eqz('cat'),i.eq('cat',3))),
    set('stop',select(63,minus(15,'ac'),'big')),
    // Scan positions in forward order. The final one is implicit.
    block(loop(
      set('entries',entry),
      brIf(i.eq('j','stop'),1),
      when(bin(i.and('entries',1023)),[
        brIf(bin(i.and(shr32('entries',10),1023)),2),
        i.store8('count',shr32('entries',20),POS),inc('count',1)
      ]),
      inc('j',1),brIf(1)
    )),
    i.store8('count',shr32('entries',20),POS),
    fill(COEF,0,select(256,64,'big')),
    set('scale',select(plus(SCALE8,shl32('qp',8)),plus(SCALE4,shl32('qp',6)),'big')),
    set('first',1),set('cap',select(3,4,i.eq('cat',3))),
    loop(
      set('value',1),
      when(bin(plus('level','first')),[
        set('ctx',plus(plus('level',5),'greater')),set('value',2),
        block(loop(
          brIf(i.eqz(bin('ctx')),1),
          inc('value',1),brIf(i.lt('value',15))
        )),
        when(i.eq('value',15),suffix()),
        inc('greater',i.lt('greater','cap')),set('first',0)
      ],inc('first',i.and(i.ne('first',0),i.lt('first',4)))),
      when(bypass(),set('value',minus(0,'value'))),
      set('index',shl32(i.u8('count',POS),2)),
      when(i.eqz('dc'),[
        set('value',i.mul('value',i.load(plus('scale','index')))),
        when('big',set('value',i.shr(plus('value',2),2)))
      ]),
      when(i.ne(i.sx16('value'),'value'),ret(select(-1,-3,i.gt('pos','end')))),
      i.store('index','value',COEF),inc('count',-1),brIf(i.ge('count',0))
    ),
    when(i.gt('pos','end'),ret(-1)),
    i.store(0,'pos',REG),i.store(0,'range',REG+4),i.store(0,'offset',REG+8),
    plus('j','ac')
  ],'i32');
}

// Fractional motion for pictures which live in the memory of their own
// kernel. The caller copies the block of the reference with its margin
// next to the planes. The filters always work on 16 samples; what they
// read past a narrow block is never written.
const round5=x=>shr(add(x,s8.c(16)),5);
const half=()=>b16.narrowU(round5('lo'),round5('hi'));
const put=value=>[
  set('o',value),
  when(i.eq('nx',16),v.store('out','o'),
    when(i.eq('nx',8),v.store64('out','o'),v.store32('out','o',0,0))),
  inc('out','w'),inc('base','step'),inc('ny',-1),brIf('ny')
];
// The six-tap filter along d, unrounded, in two vectors of halfwords.
function tap(at,d) {
  const sum=extend=>add(extend('s0'),extend('s5'),s8.mul(s8.c(5),
    sub(shl(s8.add(extend('s2'),extend('s3')),2),s8.add(extend('s1'),extend('s4')))));
  return [
    set('q',i.sub(at,i.shl(d,1))),
    range(6,k=>[set('s'+k,v.load('q')),inc('q',d)]),
    set('lo',sum(s8.lowU)),set('hi',sum(s8.highU))
  ];
}
// The second pass over the unrounded rows from t, in 32 bits.
function middle() {
  const part=(side,at)=>{
    const dot=(k,x,y)=>i4.dot(s8.shuffle(v.load('t',32*k+at),v.load('t',32*k+32+at),
      ...range(8,j=>4*side+(j>>1)+8*(j&1))),s8.c(x,y,x,y,x,y,x,y));
    return i4.shr(i4.add(i4.add(dot(0,1,-5),dot(2,20,20)),i4.add(dot(4,-5,1),i4.c(512))),10);
  };
  return b16.narrowU(s8.narrowS(part(0,0),part(1,0)),s8.narrowS(part(0,16),part(1,16)));
}
function luma() {
  return func('luma',vars('i32','out w base step nx ny fx fy temp'),{
    ...vars('i32','q d t n near'),...vars('v128','s0 s1 s2 s3 s4 s5 lo hi a o')
  },[
    when(i.or(i.eqz('fx'),i.eqz('fy')),[
      set('d',select(1,'step','fx')),set('n',i.add('fx','fy')),
      set('near',i.add(select('d',0,i.eq('n',3)),'base')),
      loop(
        tap('base','d'),set('a',half()),
        when(i.ne('n',2),set('a',b16.avg('a',v.load('near')))),
        inc('near','step'),put('a')
      ),
      ret()
    ]),
    when(i.and(i.and('fx','fy'),1),[
      set('near',select('step',0,i.eq('fy',3))),set('d',i.shr('fx',1)),
      loop(
        tap(i.add('base','near'),1),set('a',half()),
        tap(i.add('base','d'),'step'),put(b16.avg('a',half()))
      ),
      ret()
    ]),
    set('t','temp'),set('n',i.add('ny',5)),set('near',i.sub('base',i.shl('step',1))),
    loop(
      tap('near',1),v.store('t','lo'),v.store('t','hi',16),
      inc('t',32),inc('near','step'),inc('n',-1),brIf('n')
    ),
    set('t','temp'),set('near',select(96,64,i.eq('fy',3))),
    loop(
      set('a',middle()),
      when(i.ne('fy',2),[
        set('q',i.add('t','near')),set('lo',v.load('q')),set('hi',v.load('q',16)),
        set('a',b16.avg('a',half()))
      ],when(i.ne('fx',2),[
        tap(i.add('base',i.shr('fx',1)),'step'),set('a',b16.avg('a',half()))
      ])),
      inc('t',32),put('a')
    )
  ]);
}
function chroma() {
  const side=extend=>shr(add(...range(4,k=>s8.mul(extend('s'+k),'w'+k)),s8.c(8)),4);
  const left=i.sub(4,'fx'), up=i.sub(4,'fy');
  return func('chroma',vars('i32','out w base step nx ny fx fy'),{
    ...vars('i32','q'),...vars('v128','s0 s1 s2 s3 w0 w1 w2 w3 o')
  },[
    set('w0',s8.splat(i.mul(left,up))),set('w1',s8.splat(i.mul('fx',up))),
    set('w2',s8.splat(i.mul(left,'fy'))),set('w3',s8.splat(i.mul('fx','fy'))),
    loop(
      set('q',i.add('base','step')),
      set('s0',v.load('base')),set('s1',v.load('base',1)),set('s2',v.load('q')),set('s3',v.load('q',1)),
      put(b16.narrowU(side(s8.lowU),side(s8.highU)))
    )
  ]);
}
module.exports=()=>assemble([edge(4),edge(8),run(4),run(8),coefficients(),luma(),chroma()],null);
