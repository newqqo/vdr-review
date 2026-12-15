// SPDX-License-Identifier: MIT
// Waveform filter. One time step advances four staggered sections.
//   H = hp1(t), hp2(t-2)     L = lp1(t-4), lp2(t-6)
// Keep the unrounded feedback, narrow only at section boundaries. Each
// numerator and denominator is evaluated in the original order.
'use strict';
const {assemble,func,vars,i,f,d,v,d2,f4,set,inc,loop,block,when,brIf} = require('./emit.js');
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
function tick() {
  return [
    set('hx',d2.fromF(f4Input())),
    set('lx',d2.fromF(toFloat(d2.shuffle('hy2','ly2',1,2)))),
    section('h'), section('l'),
    set('z',d.fromF(f.fromD(d2.get('ly',1)))),
    set('e',d.add('e',d.mul('z','z'))),
    inc('p',2),inc('count',-1)
  ];
}
// On digital silence subnormal feedback can settle into a fixed point
// or a period-two orbit. Check all 16 doubles, including zero signs.
// If two zero ticks emitted no energy and returned to the identical
// state, every further pair of zero inputs here is an exact no-op.
function silence() {
  const changed = state.map(x=>v.xor(x,'old'+x)).reduce((a,b)=>v.or(a,b));
  function skip(n, nonzero) {
    return block(loop(
      brIf(i.lt('count',n),1),brIf(nonzero,1),
      inc('p',2*n),inc('count',-n),brIf(1)
    ));
  }
  return when(i.eqz(i.load('p')),[
    state.map(x=>set('old'+x,x)),tick(),tick(),
    when(i.and(d.eq('e',d.c(0)),i.eqz(v.any(changed))),[
      skip(8,v.any(v.load('p'))),skip(2,i.load('p'))
    ])
  ]);
}
function filter() {
  return func('filter',{bins:'i32',hop:'i32',warm:'i32'},{
    ...vars('v128',[...state,...state.map(x=>'old'+x),...taps,'hx','lx','hy','ly']),
    ...vars('i32','p count dst'), z:'f64', e:'f64'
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
module.exports = () => assemble([filter()]);
