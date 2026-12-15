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
module.exports=()=>assemble([edge(4),edge(8),run(4),run(8),coefficients()],null);
