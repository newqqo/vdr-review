// SPDX-License-Identifier: MIT
// Vector kernels for the supplied Speex port. Every individual f32 sum has
// its original order. Layout in bytes, see the matching views in speex.js.
// 0..255 H0, 256..351 SHIFT_FILT padded to rows of 8. Scratch begins
// at 512. Persistent filter and decoder arrays follow it at 4096.
'use strict';
const {assemble,func,vars,range,i,f,d,v,s8,i4,f4,d2,set,tee,inc,loop,brIf,when,ret,copy,call,select} = require('./emit.js');
const zero = i4.c(0);
const diff = 512, sum = diff + 192*4;
const corr = 2112, shift = 256;
const four = (fn) => range(4,fn);
const broadcast = (ptr,k=0) => v.splat32(ptr,k*4);

// QMF. Save the sum and difference once per input pair, in forward time.
// Each lane computes one independent output in increasing tap order.
// Reuse each pair of weights across 16 inputs. Interleave at the store.
function qmf() {
  return func('qmf',{lo:'i32',hi:'i32',out:'i32'},{
    ...vars('i32','p x tap w'),
    ...vars('v128','a b d0 d1 d2 d3 s0 s1 s2 s3')
  },[
    set('p',0),
    loop(
      set('a',v.load(i.add('lo','p'))), set('b',v.load(i.add('hi','p'))),
      v.store('p',f4.sub('a','b'),diff+128),
      v.store('p',f4.add('a','b'),sum+128),
      inc('p',16),brIf(i.lt('p',640))
    ),
    set('p',0),
    loop(
      four(k=>[set('d'+k,zero),set('s'+k,zero)]),
      set('x',i.add('p',128-12)),set('w',0),
      loop(
        four(t=>[
          set('a',broadcast('w',2*t)),set('b',broadcast('w',2*t+1)),
          four(k=>[
            set('d'+k,f4.add('d'+k,f4.mul('a',v.load('x',diff+12-4*t+16*k)))),
            set('s'+k,f4.add('s'+k,f4.mul('b',v.load('x',sum+12-4*t+16*k))))
          ])
        ]),
        inc('x',-16),inc('w',32),brIf(i.lt('w',256))
      ),
      four(k=>[
        set('a',f4.mul(f4.c(2),'d'+k)),set('b',f4.mul(f4.c(2),'s'+k)),
        v.store('out',f4.shuffle('a','b',0,4,1,5),32*k),
        v.store('out',f4.shuffle('a','b',2,6,3,7),32*k+16)
      ]),
      inc('p',64),inc('out',128),brIf(i.lt('p',640))
    ),
    copy(diff,diff+640,128),copy(sum,sum+640,128)
  ]);
}

// Each row holds consecutive lags. The regular build starts a partial
// sum at the first product. The test build starts at 0 and uses 8 terms.
function correlate(group) {
  return [
    set('p','exc'), set('q',i.sub('p',i.add(12,i.shl('pitch',2)))),
    set('a',zero),set('b',zero),
    loop(
      set('c',zero),set('d',zero),
      range(group,j=>{
        const prod = off => f4.mul('u',v.load('q',off+j*4));
        return [
          set('u',broadcast('p',j)),
          set('c',!j && group===4 ? prod(0) : f4.add('c',prod(0))),
          set('d',!j && group===4 ? prod(16) : f4.add('d',prod(16)))
        ];
      }),
      set('a',f4.add('a','c')),set('b',f4.add('b','d')),
      inc('q',group*4),inc('p',group*4),brIf(i.lt('p',i.add('exc',320)))
    ),
    v.store(0,'a',corr),v.store(0,f4.put('b',3,f.c(0)),corr+16)
  ];
}
function interp() {
  return func('interp', {exc:'i32',out:'i32',pitch:'i32',eight:'i32'},{
    ...vars('i32','p q j best row'), high:'f32',
    ...vars('v128','a b c d u')
  },[
    when('eight',correlate(8),correlate(4)),
    // The seven real correlations have a zero halo. Keep the seven
    // filtered results of each phase in a separate, eight-wide row.
    set('row',shift),
    loop(
      set('a',zero),set('b',zero),
      range(7,k=>[
        set('u',broadcast('row',k)),
        set('a',f4.add('a',f4.mul('u',v.load(0,corr-12+4*k)))),
        set('b',f4.add('b',f4.mul('u',v.load(0,corr+4+4*k))))
      ]),
      v.store('row','a',corr+64-shift),v.store('row','b',corr+80-shift),
      inc('row',32),brIf(i.lt('row',shift+96))
    ),
    // Strict greater preserves the first maximum, including tied lags.
    set('p',corr),set('best','p'),set('high',f.load('p')),
    loop(
      range(7,j=>when(f.gt(f.load('p',j*4),'high'),[
        set('best',i.add('p',4*j)), set('high',f.load('best'))
      ])),
      inc('p',32),when(i.eq('p',corr+32),inc('p',32)),
      brIf(i.lt('p',corr+160))
    ),
    set('p',i.add(i.sub('exc',i.add(12,i.shl('pitch',2))),i.and('best',31))),
    when(i.lt('best',corr+32),[copy('out','p',320),ret()]),
    set('q',i.add(i.and('best',-32),shift-corr-64)),
    inc('p',-12), set('j',5),
    loop(
      four(j=>set('abcd'[j],zero)),
      range(7,k=>[
        set('u',broadcast('q',k)),
        four(j=>set('abcd'[j],f4.add('abcd'[j],f4.mul(v.load('p',j*16+4*k),'u'))))
      ]),
      four(j=>v.store('out','abcd'[j],j*16)),
      inc('p',64),inc('out',64),inc('j',-1),brIf('j')
    )
  ]);
}

// The two polynomial cascades of lspToLpc. A section sees the preceding
// section's sequence x and emits (x[j] - 2*cos*x[j-1]) + x[j-2].
// Process a whole polynomial per section instead of visiting every section
// per coefficient. Do not assume symmetry or change either rounding point.
const prev = (x,lo,n) => n===1 ? f4.shuffle(lo,x,3,4,5,6) : f4.shuffle(lo,x,2,3,4,5);
function lpc(order) {
  const groups = 3;
  const step = (s,off) => [
    set('a',f4.mul(f4.c(2),v.splat32('ptr',off))),
    // Descend so the lower neighbour has not been overwritten.
    range(groups,t=>{
      const k = groups-1-t, x = s+k, lo = k ? s+(k-1) : zero;
      return set(x,f4.add(f4.sub(x,f4.mul('a',prev(x,lo,1))),prev(x,lo,2)));
    })
  ];
  return func('lpc'+order,{ptr:'i32',out:'i32'},{
    ...vars('v128','a p0 p1 p2 q0 q1 q2'), count:'i32'
  },[
    set('p0',f4.c(1,0,0,0)),set('q0','p0'),set('count',order/2),
    loop(step('p',0),step('q',4),inc('ptr',8),inc('count',-1),brIf('count')),
    range(groups,k=>{
      const p = 'p'+k, q = 'q'+k;
      return [
        set(p,f4.add(p,prev(p,k?'p'+(k-1):zero,1))),
        set(q,f4.sub(q,prev(q,k?'q'+(k-1):zero,1))),
        set(p,f4.mul(f4.add(p,q),f4.c(0.5)))
      ];
    }).reverse(),
    range(2,j=>v.store('out',f4.shuffle('p'+j,'p'+(j+1),1,2,3,4),16*j)),
    order===10 ? v.store64('out',f4.shuffle('p2','p2',1,2,3,0),32) : []
  ]);
}

// Linear interpolation, spacing constraint and polynomial cosine.
// Keep the spacing sweep serial. The new lower bound depends on
// the preceding, already modified, frequency. The only double
// subtraction in the polynomial is PI minus the folded argument.
function lsp(order) {
  const margin=Math.fround(order===10?0.002:0.05), top=Math.PI-margin;
  const offsets=order===10?[0,16,24]:[0,16];
  const poly = x => {
    let p=f4.c(-0.0012712095);
    for (const c of [0.0414877472,-0.4999124376,0.9999932946]) p=f4.add(f4.c(c),f4.mul(x,p));
    return p;
  };
  const fold = x => f4.fromD(d2.sub(d2.c(Math.PI),d2.fromF(x)));
  return func('lsp'+order,{
    ...vars('i32','old next xf out'),t:'f32',clipAll:'i32',exact:'i32'
  },{
    ...vars('v128','left right x0 x1 x2 mask angle'),
    ...vars('f32','a b c z g')
  },[
    set('left',f4.splat(f.sub(f.c(1),'t'))),set('right',f4.splat('t')),
    offsets.map(k=>[
      set('angle',f4.add(f4.mul('left',v.load('old',k)),f4.mul('right',v.load('next',k)))),
      when('clipAll',set('angle',f4.pmin(f4.pmax('angle',f4.c(margin)),f4.c(top)))),
      v.store('xf','angle',k)
    ]),
    set('a',f.load('xf')),set('b',f.load('xf',4)),
    when(f.lt('a',f.c(margin)),[set('a',f.c(margin)),f.store('xf','a')]),
    // top rounds on store, so comparing against f32(top) is sufficient.
    when(f.gt(f.load('xf',order*4-4),f.c(top)),f.store('xf',f.c(top),order*4-4)),
    range(order-2,k=>[
      set('c',f.load('xf',8+4*k)),set('z',f.add('a',f.c(margin))),
      set('b',select('z','b',f.lt('b','z'))),
      when(f.gt('b',f.sub('c',f.c(margin))),
        set('b',f.mul(f.c(0.5),f.sub(f.add('b','c'),f.c(margin))))),
      f.store('xf','b',4+4*k),set('a','b'),set('b','c')
    ]),
    // The optional test variant completes the exact Math.cos calls in JS.
    when('exact',ret(f.c(0))),
    // For order 10 the final group overlaps by two. Load all groups
    // before storing any result.
    offsets.map((k,j)=>set('x'+j,v.load('xf',k))),
    offsets.map((k,j)=>{
      const x='x'+j;
      const reflected=f4.shuffle(fold(x),fold(f4.shuffle(x,x,2,3,0,1)),0,1,4,5);
      // f32(1.5707963268) rounds upward. The strict test selects
      // exactly the same binary32 inputs as the JS double comparison.
      return [
        set('mask',f4.lt(x,f4.c(1.5707963268))),
        set('angle',v.select(x,reflected,'mask')),
        set('angle',poly(f4.mul('angle','angle'))),
        v.store('xf',v.select('angle',f4.neg('angle'),'mask'),k)
      ];
    }),
    call('lpc'+order,'xf','out'),set('g',f.c(1)),
    range(order/2,k=>set('g',f.add('g',f.sub(f.load('out',8*k+4),f.load('out',8*k))))),
    'g'
  ],'f32');
}

// Shift recursive filter memories in registers. Use a direct product in
// the final lane, as adding an extra zero could change the sign of zero.
function iir(order) {
  const ten = order===10;
  return func('iir'+order,vars('i32','x den y count mem'),{
    ...vars('v128','a b c ma mb mc t'), z:'f32'
  },[
    set('a',v.load('den')),set('b',v.load('den',16)),
    set('ma',v.load('mem')),set('mb',v.load('mem',16)),
    ten ? [set('c',v.load64('den',32)),set('mc',v.load64('mem',32))] : [],
    loop(
      set('z',f.add(f.load('x'),f4.get('ma',0))),f.store('y','z'),
      set('t',f4.splat(f.neg('z'))),
      set('ma',f4.add(f4.shuffle('ma','mb',1,2,3,4),f4.mul('a','t'))),
      ten ? [
        set('mb',f4.add(f4.shuffle('mb','mc',1,2,3,4),f4.mul('b','t'))),
        set('mc',f4.put(f4.mul('c','t'),0,f.add(f4.get('mc',1),f.mul(f4.get('c',0),f.neg('z')))))
      ] : [
        set('mc',f4.mul('b','t')),
        set('mb',f4.shuffle(f4.add(f4.shuffle('mb','mb',1,2,3,0),'mc'),'mc',0,1,2,7))
      ],
      inc('x',4),inc('y',4),inc('count',-1),brIf('count')
    ),
    v.store('mem','ma'),v.store('mem','mb',16),ten?v.store64('mem','mc',32):[]
  ]);
}

// Reductions have explicit group boundaries. rms never reassociates
// additions, even though all the products can be evaluated in parallel.
function reduce() {
  const group = n => loop(
    set('part',f.c(0)),
    range(n/4,j=>[
      set('p',f4.mul(v.load('a',j*16),v.load('b',j*16))),
      four(k=>set('part', n===4 && !j && !k ? f4.get('p',k) : f.add('part',f4.get('p',k))))
    ]),
    set('total',f.add('total','part')),
    inc('a',4*n),inc('b',4*n),inc('len',-n),brIf('len')
  );
  return func('dot',vars('i32','a b len eight'),{p:'v128',part:'f32',total:'f32'},[
    when('eight',group(8),group(4)),'total'
  ],'f32');
}
function squares() {
  return func('squares',vars('i32','a len'),{p:'v128',total:'f32'},[
    loop(
      range(2,j=>[
        set('p',v.load('a',16*j)), set('p',f4.mul('p','p')),
        four(k=>set('total',f.add('total',f4.get('p',k))))
      ]),
      inc('a',32),inc('len',-8),brIf('len')
    ), 'total'
  ],'f32');
}
// Four independent, serial sums. Transpose four 4-sample groups so
// each lane follows one 40-sample subframe from start to finish.
function lowSquares() {
  return func('lowSquares',vars('i32','ptr out'),{
    ...vars('v128','a b c d t u sum'),n:'i32'
  },[
    set('n',10),
    loop(
      four(j=>[
        set('t',v.load('ptr',160*j)),
        set('abcd'[j],f4.mul('t','t'))
      ]),
      [0,2].map(k=>[
        set('t',f4.shuffle('a','b',k,k+4,k+1,k+5)),
        set('u',f4.shuffle('c','d',k,k+4,k+1,k+5)),
        set('sum',f4.add('sum',f4.shuffle('t','u',0,1,4,5))),
        set('sum',f4.add('sum',f4.shuffle('t','u',2,3,6,7)))
      ]),
      inc('ptr',16),inc('n',-1),brIf('n')
    ),
    v.store('out','sum')
  ]);
}
function mix() {
  const body = alternate => loop(
    range(4,j=>{
      const a = f4.mul('u',v.load('ie',16*j)), b = f4.mul('v',v.load('ie',320+16*j));
      const x = v.load('in',16*j);
      return v.store('out',alternate ? f4.add(f4.add(x,a),b) : f4.add(x,f4.add(a,b)),16*j);
    }),
    inc('ie',64),inc('in',64),inc('out',64),inc('count',-1),brIf('count')
  );
  return func('mix',{...vars('i32','in ie out'),g0:'f32',g1:'f32',alt:'i32'},{
    count:'i32',u:'v128',v:'v128'
  },[
    set('count',5),set('u',f4.splat('g0')),set('v',f4.splat('g1')),
    when('alt',body(true),body(false))
  ]);
}
function hp() {
  // The first and last feedforward coefficients are identical.
  return func('hp',{x:'i32',mem:'i32',...vars('f32','b0 b1 a1 a2')},{
    ...vars('f32','m0 m1 t y u'),n:'i32'
  },[
    set('m0',f.load('mem')),set('m1',f.load('mem',4)),set('n',40),
    loop(
      four(k=>[
        set('u',f.load('x',4*k)),set('t',f.mul('b0','u')),
        set('y',f.add('t','m0')),
        set('m0',f.add(f.add('m1',f.mul('b1','u')),f.mul('a1','y'))),
        set('m1',f.add('t',f.mul('a2','y'))),
        f.store('x','y',4*k)
      ]),
      inc('x',16),inc('n',-1),brIf('n')
    ),
    f.store('mem','m0'),f.store('mem','m1',4)
  ]);
}
function clip() {
  const integer = k => [
    set('u',v.load('x',k)),
    // Saturate the positive maximum before the +1 to avoid signed overflow.
    i4.shr(i4.add(i4.min(i4.fromF(f4.floor(f4.add('u','u'))),i4.c(65534)),i4.c(1)),1)
  ];
  return func('clip',vars('i32','x len'),{u:'v128',dst:'i32'},[
    set('dst',3072),
    loop(
      range(2,j=>v.store('dst',s8.narrowS(integer(j*32),integer(j*32+16)),16*j)),
      inc('dst',32),inc('x',64),inc('len',-16),brIf('len')
    )
  ]);
}

// Each subvector indexes an already scaled, optionally signed shape.
function codebook(size) {
  const count = 40/size;
  return func('cb'+size,vars('i32',['dst','book',...range(count,j=>'n'+j)]),{p:'i32'},[
    range(count,j=>[
      set('p',i.add('book',i.mul('n'+j,size*4))),
      range(Math.floor(size/4),k=>v.store('dst',v.load('p',16*k),j*size*4+16*k)),
      size===5 ? f.store('dst',f.load('p',16),j*20+16) : [],
      size===10 ? v.store64('dst',v.load64('p',32),j*40+32) : []
    ])
  ]);
}
function predict() {
  // For short lags, put exactly one extra period at the start of
  // the (as yet empty) subframe. All later taps have zero input.
  return func('predict',{e:'i32',out:'i32',pitch:'i32',g:'i32'},{
    p:'i32',...vars('v128','a b c y')
  },[
    set('p',i.sub('e',i.shl('pitch',2))),
    when(i.lt('pitch',41),copy('e','p',i.shl('pitch',2))),
    inc('p',-4),
    set('a',broadcast('g',2)),set('b',broadcast('g',1)),set('c',broadcast('g',0)),
    range(10,k=>[
      set('y',f4.add(zero,f4.mul('a',v.load('p',16*k)))),
      set('y',f4.add('y',f4.mul('b',v.load('p',16*k+4)))),
      set('y',f4.add('y',f4.mul('c',v.load('p',16*k+8)))),
      set('y',v.and('y',f4.eq('y','y'))),
      v.store('out',f4.pmin(f4.pmax('y',f4.c(-32000)),f4.c(32000)),16*k)
    ])
  ]);
}
function scale() {
  return func('scale',{x:'i32',gain:'f32',n:'i32'},{g:'v128'},[
    set('g',f4.splat('gain')),
    loop(
      range(2,j=>v.store('x',f4.mul('g',v.load('x',j*16)),j*16)),
      inc('x',32),inc('n',-8),brIf('n')
    )
  ]);
}
function addInnovation() {
  return func('addInnovation',{...vars('i32','dst pred innov'),scale:'f32'},{y:'v128',gain:'v128'},[
    set('gain',f4.splat('scale')),
    range(10,k=>[
      set('y',f4.mul('gain',v.load('innov',16*k))),
      v.store('innov','y',16*k),
      v.store('dst',f4.add(v.load('pred',16*k),'y'),16*k)
    ])
  ]);
}
module.exports = () => assemble([
  qmf(),interp(),lpc(8),lpc(10),iir(8),iir(10),reduce(),squares(),mix(),hp(),clip(),
  ...[5,8,10,20].map(codebook),predict(),scale(),addInnovation(),lsp(10),lsp(8),lowSquares()
]);
