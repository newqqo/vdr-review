// SPDX-License-Identifier: MIT
// Waveform filter. One time step advances four staggered sections.
//   H = hp1(t), hp2(t-2)     L = lp1(t-4), lp2(t-6)
// Keep the unrounded feedback, narrow only at section boundaries. Each
// numerator and denominator is evaluated in the original order.
'use strict';
const {assemble,func,vars,range,i,f,d,v,d2,f4,i4,s8,set,inc,loop,block,when,brIf} = require('./emit.js');
const state = ['x1','x2','y1','y2'].flatMap(n=>['h'+n,'l'+n]);
const taps = ['b0','b1','a1','a2','a0'].flatMap(n=>['h'+n,'l'+n]);
const stateAt = 0, tapsAt = 128, energyAt = 320, inputAt = 8192;
function section(s) {
  const x = s+'x', y = s+'y', x1 = x+1, x2 = x+2, y1 = y+1, y2 = y+2;
  const b0 = s+'b0', b1 = s+'b1', a0 = s+'a0', a1 = s+'a1', a2 = s+'a2';
  return [
    set(y, d2.div(d2.sub(d2.sub(
      d2.add(d2.add(d2.mul(b0,x),d2.mul(b1,x1)),d2.mul(b0,x2)),
      d2.mul(a1,y1)), d2.mul(a2,y2)), a0)),
    set(x2,x1),set(x1,x),set(y2,y1),set(y1,y)
  ];
}
function tick(samples = false) {
  return [
    set('hx',d2.fromF(f4Input())),
    set('lx',d2.fromF(toFloat(d2.shuffle('hy2','ly2',1,2)))),
    section('h'), section('l'),
    samples ? [f.store('dst',f.fromD(d2.get('ly',1))),inc('dst',4)] :
      [set('z',d.fromF(f.fromD(d2.get('ly',1)))),
       set('e',d.add('e',d.mul('z','z')))],
    inc('p',2),inc('count',-1)
  ];
}
// After a burst, the low-pass pair can reach a subnormal fixed point or
// period-two orbit long before the high-pass pair does. Test the complete
// low-pass history over two zero-input steps. When both feedback lanes
// have nonzero results, changing only the signs of zero inputs cannot
// change a result: a nonzero term absorbs any zero sign before division.
// Keep the actual signed inputs so a later transition starts identically.
function settledLow(samples) {
  const zeros = xs=>i.eqz(v.any(d2.abs(xs.reduce((a,b)=>v.or(a,b)))));
  const changes = v.or(v.xor('ly1','oldly1'),v.xor('ly2','oldly2'));
  const nonzero = v.and(d2.gt(d2.abs('ly1'),d2.c(0)),d2.gt(d2.abs('ly2'),d2.c(0)));
  const lowInput = n=>d2.fromF(toFloat(d2.shuffle('hy'+n,'ly'+n,1,2)));
  const high = ()=>[set('hx',d2.fromF(f4Input())),section('h'),inc('p',2)];
  return when(i.and(zeros(['oldlx1','oldlx2','lx1','lx2']),i.eqz(v.any(v.or(changes,v.not(nonzero))))),[
    samples ? set('pair',v.splat64(i.sub('dst',8))) : [],
    block(loop(
      brIf(i.lt('count',2),1),
      // Leave the last two samples to normal ticks so
      // the next 128-sample boundary can test the full cycle again.
      samples ? brIf(i.eq(i.and('p',255),252),1) : [],
      set('lxThen',lowInput(1)),set('lxNext',lowInput(2)),
      brIf(i.eqz(zeros(['lxThen','lxNext'])),1),
      set('lx1','lxThen'),set('lx2','lxNext'),
      high(),high(),
      samples ? [v.store64('dst','pair'),inc('dst',8)] : [],
      inc('count',-2),brIf(1)
    ))
  ]);
}
// Six ticks also catch periods 3 and 6 (e.g. 12 kHz). Only spend the
// extra four steps looking for this cycle when high-pass feedback is
// below the smallest normal double. This is just a cost heuristic. To
// skip even one cycle all 16 doubles must match, including zero signs.
function silence(samples = false) {
  const changed = state.map(x=>v.xor(x,'old'+x)).reduce((a,b)=>v.or(a,b));
  const quiet = samples ? 1 : d.eq('e',d.c(0));
  function skip(n, nonzero, write) {
    return block(loop(
      brIf(i.lt('count',n),1),brIf(nonzero,1),
      samples ? [write,inc('dst',4*n)] : [],
      inc('p',2*n),inc('count',-n),brIf(1)
    ));
  }
  const repeatPair = [
    samples ? set('pair',v.splat64(i.sub('dst',8))) : [],
    skip(8,v.any(v.load('p')),[v.store('dst','pair'),v.store('dst','pair',16)]),
    skip(2,i.load('p'),v.store64('dst','pair'))
  ];
  const trySix = when(i.eqz(v.any(v.load64('p'))),[
    set('j',4),loop(tick(samples),inc('j',-1),brIf('j')),
    when(i.and(quiet,i.eqz(v.any(changed))),[
      samples ? [set('first',v.load(i.sub('dst',24))),set('pair',v.load64(i.sub('dst',8)))] : [],
      skip(6,i.or(i.load('p'),v.any(v.load64('p',4))),[v.store('dst','first'),v.store64('dst','pair',16)])
    ])
  ]);
  const tail = i.eqz(v.any(d2.ge(d2.abs('hy1'),d2.c(2**-1022))));
  return when(i.eqz(i.load('p')),[
    state.map(x=>set('old'+x,x)),tick(samples),tick(samples),
    when(quiet,when(i.eqz(v.any(changed)),repeatPair,
      when(i.and(i.ge('count',4),tail),trySix,settledLow(samples))))
  ]);
}
function filter() {
  return func('filter',{bins:'i32',hop:'i32',warm:'i32'},{
    ...vars('v128',[...state,...state.map(x=>'old'+x),...taps,'lxThen','lxNext','hx','lx','hy','ly']),
    ...vars('i32','p count dst j'), z:'f64', e:'f64'
  },[
    set('p',inputAt),set('dst',energyAt),
    state.map((a,k)=>set(a,v.load(0,stateAt+16*k))),
    taps.map((a,k)=>set(a,v.splat64(0,tapsAt+8*k))),
    loop(
      set('e',d.c(0)),
      set('count',i.add('hop','warm')),set('warm',0),
      silence(),
      when('count',loop(tick(),brIf('count'))),
      d.store('dst','e'),inc('dst',8),inc('bins',-1),brIf('bins')
    ),
    state.map((a,k)=>v.store(0,a,stateAt+16*k))
  ]);
}
const toFloat = f4.fromD;
function f4Input() {
  // PCM/32768 is already exactly representable in single precision.
  const pcm = d.mul(d.fromI(i.s16('p')),d.c(1/32768));
  return toFloat(d2.shuffle(d2.splat(pcm),'hy2',0,2));
}
// Listening clips need every sample, including any fraction of a bin.
// At most 8192 inputs at 8192..24575 and Float32 output at 32768..65535.
function samples() {
  return func('samples',{count:'i32'},{
    ...vars('v128',[...state,...state.map(x=>'old'+x),...taps,'lxThen','lxNext','hx','lx','hy','ly','first','pair']),
    ...vars('i32','p dst j')
  },[
    set('p',inputAt),set('dst',32768),
    state.map((a,k)=>set(a,v.load(0,stateAt+16*k))),
    taps.map((a,k)=>set(a,v.splat64(0,tapsAt+8*k))),
    loop(
      when(i.and(i.eqz(i.and('p',255)),i.ge('count',2)),silence(true)),
      when('count',tick(true)),brIf('count')
    ),
    state.map((a,k)=>v.store(0,a,stateAt+16*k))
  ]);
}
// Eight normalized Float32 samples at a time. Scale in double precision:
// rounding a product to Float32 first can change a PCM sample by one.
// The listening transform uses 32767 on both sides of zero, while browser
// audio uses the full negative range.
function pcm(listening) {
  const pair = raw => {
    if (!listening) {
      // A Float32 times either integer needs at most 39 significant
      // bits. Adding 0.5 cannot cross a rounding threshold. The signed
      // saturating conversions clamp out-of-range inputs, and map NaN to 0.
      const scale = v.select(d2.c(32768),d2.c(32767),d2.lt('x',d2.c(0)));
      return [set('x',d2.fromF(raw)),i4.fromD(d2.floor(d2.add(d2.mul('x',scale),d2.c(0.5))))];
    }
    // After a double-precision gain, adding 0.5 could round early.
    // Compare the fractional part for Math.round ties toward +infinity.
    const x = d2.mul(d2.fromF(raw),d2.splat('gain'));
    const clipped = d2.pmax(d2.pmin(x,d2.c(1)),d2.c(-1));
    return [
      set('value',d2.mul(clipped,d2.c(32767))),
      set('whole',d2.floor('value')),
      i4.fromD(d2.add('whole',v.and(d2.ge(d2.sub('value','whole'),d2.c(0.5)),d2.c(1))))
    ];
  };
  const four = off => [
    set('raw',v.load('src',off)),
    i4.shuffle(pair('raw'),pair(f4.shuffle('raw','raw',2,3,0,1)),0,1,4,5)
  ];
  return func(listening?'listeningPCM':'audioPCM',listening?{count:'i32',gain:'f64'}:{count:'i32'},{
    ...vars('v128','raw x value whole'), ...vars('i32','src dst')
  },[
    set('src',32768),set('dst',inputAt),
    loop(
      v.store('dst',s8.narrowS(four(0),four(16))),
      inc('src',32),inc('dst',16),inc('count',-8),brIf('count')
    )
  ]);
}
// The Fourier transform of a power of two from 8 to 2048 points, in place: radix 2, decimation in time,
// the points given in bit-reversed order. Every butterfly is
//   a = re*c + im*s, b = im*c - re*s; (x, y) = (x + ab, x - ab)
// for two neighbouring angles at once. One pass over the points does two stages: that saves loads and
// stores and leaves each operation, its order within a butterfly and its rounding as they are one by one.
// The angles of the stage with blocks of 2h points lie together, from entry h of the tables on.
const reAt = 65536, imAt = reAt + 16384, cosAt = imAt + 16384, sinAt = cosAt + 16384;
function butterfly(x, y, w) {
  return [
    set('a',d2.add(d2.mul('re'+y,'c'+w),d2.mul('im'+y,'s'+w))),
    set('b',d2.sub(d2.mul('im'+y,'c'+w),d2.mul('re'+y,'s'+w))),
    set('re'+y,d2.sub('re'+x,'a')),set('im'+y,d2.sub('im'+x,'b')),
    set('re'+x,d2.add('re'+x,'a')),set('im'+x,d2.add('im'+x,'b'))
  ];
}
function fourier() {
  const angle = (w,at) => [set('c'+w,v.load(at,cosAt)),set('s'+w,v.load(at,sinAt))];
  const point = k => [set('re'+k,v.load('p'+k,reAt)),set('im'+k,v.load('p'+k,imAt))];
  const keep = k => [v.store('p'+k,'re'+k,reAt),v.store('p'+k,'im'+k,imAt)];
  // Points and angles are counted in bytes: h is half a block, k the place in it.
  const pass = (points,angles,butterflies) => [
    set('k',0),loop(
      angles,set('p0','k'),
      loop(
        range(points-1,n=>set('p'+(n+1),i.add('p'+n,'h'))),
        range(points,point),butterflies,range(points,keep),
        set('p0',i.add('p'+(points-1),'h')),brIf(i.lt('p0','bytes'))
      ),
      inc('k',16),brIf(i.lt('k','h'))
    )
  ];
  // Neighbours: both of a pair lie in one vector.
  const apart = (x,at) => [set('a',v.load('p0',at)),set('b',v.load('p0',at+16)),set(x+0,d2.shuffle('a','b',0,2)),set(x+1,d2.shuffle('a','b',1,3))];
  const together = (x,at) => [v.store('p0',d2.shuffle(x+0,x+1,0,2),at),v.store('p0',d2.shuffle(x+0,x+1,1,3),at+16)];
  return func('fourier',{size:'i32'},{
    ...vars('v128','a b re0 re1 re2 re3 im0 im1 im2 im3 c0 c1 c2 s0 s1 s2'), ...vars('i32','bytes h k p0 p1 p2 p3')
  },[
    set('bytes',i.shl('size',3)),
    set('c0',d2.c(1)),set('s0',d2.c(0)),
    loop(
      apart('re',reAt),apart('im',imAt),butterfly(0,1,0),together('re',reAt),together('im',imAt),
      inc('p0',32),brIf(i.lt('p0','bytes'))
    ),
    set('h',16),
    // An odd number of stages is left: one of them on its own.
    when(i.eqz(i.and(i.ctz('size'),1)),[pass(2,angle(0,i.add('h','k')),butterfly(0,1,0)),set('h',32)]),
    loop(
      pass(4,[angle(0,i.add('h','k')),angle(1,i.add(i.shl('h',1),'k')),angle(2,i.add(i.mul('h',3),'k'))],
        [butterfly(0,1,0),butterfly(2,3,0),butterfly(0,2,1),butterfly(1,3,2)]),
      set('h',i.shl('h',2)),brIf(i.lt('h','bytes'))
    )
  ]);
}
module.exports = () => assemble([filter(),samples(),pcm(false),pcm(true),fourier()],2);
