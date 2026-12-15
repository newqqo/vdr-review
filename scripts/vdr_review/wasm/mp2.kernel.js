// SPDX-License-Identifier: MIT
// Layer II synthesis. All strides and offsets are bytes. One 64 KiB page.
// Address 0 holds N transposed, D is the window. At entry V[36..50] holds
// the 15 most recent rows. Write 36 new rows in reverse time order so even
// the longest tap can always be loaded linearly, without a ring or masks.
'use strict';
const {assemble,func,vars,range,i,v,s8,i4,d2,set,inc,loop,brIf,when,copy} = require('./emit.js');
const D = 16384, V = 20480, S = 46592, INDICES = 55232, OUT = 55360;
const mat = (k,j) => 'm' + k + j;
function matrix() {
  const acc = range(3,k=>range(4,j=>mat(k,j))).flat();
  // One granule at a time. Broadcast its three samples and update eight
  // independent rows. Keep the reference order of subbands in every lane.
  return func('matrix', {end:'i32'}, {
    ...vars('i32','dst src row band ptr n'),
    ...vars('v128',[...acc, 'x', 'c0', 'c1', 'c2', 'c3'])
  }, [
    set('dst',V+33*512), set('src',S),
    loop(
      set('row',0),
      loop(
        acc.map(a=>set(a,i4.c(0))),
        set('band',INDICES), set('ptr','src'),
        when(i.lt('band','end'),loop(
          set('n',i.add(i.load('band'),'row')),
          range(4,j=>set('c'+j,v.load('n',16*j))),
          range(3,k=>[
            set('x',v.splat64('ptr',8*k)),
            range(4,j=>set(mat(k,j),d2.add(mat(k,j),d2.mul('c'+j,'x'))))
          ]),
          inc('ptr',24), inc('band',4), brIf(i.lt('band','end'))
        )),
        set('ptr',i.add('dst','row')),
        range(3,k=>range(4,j=>v.store('ptr',mat(k,j),(2-k)*512+16*j))),
        inc('row',64), brIf(i.lt('row',512))
      ),
      inc('src',30*24), inc('dst',-3*512), brIf(i.ge('dst',V))
    )
  ]);
}
// The input is finite and bounded. Rounding, for either sign, equals
// (floor(2*x) + 1) >> 1. Adding 1.5*2^52 to that floor is exact and gives us
// its low word in the significand. A narrowing store handles both clamps.
function pack(y) {
  const scale = v.select(d2.c(65536),d2.c(65534),d2.lt(y,d2.c(0)));
  return d2.add(d2.floor(d2.mul(y,scale)),d2.c(1.5*2**52));
}
function quad(a,b) {
  return i4.shr(i4.add(i4.shuffle(pack(a),pack(b),0,2,4,6),i4.c(1)),1);
}
function window() {
  return func('window',{int:'i32'}, {...vars('i32','dst src j p'), ...vars('v128','a0 a1 a2 a3')},[
    set('dst',OUT), set('src',V+35*512),
    loop(
      set('j',0),
      loop(
        set('p',i.add('src','j')),
        range(4,j=>set('a'+j,i4.c(0))),
        range(8,t=>range(4,j=>{
          const at = t*1024+16*j, w = D+t*512+16*j;
          return set('a'+j,d2.add('a'+j,d2.add(
            d2.mul(v.load('p',at),v.load('j',w)),
            d2.mul(v.load('p',at+768),v.load('j',w+256)))));
        })),
        when('int',[
          v.store('dst',s8.narrowS(quad('a0','a1'),quad('a2','a3'))),
          inc('dst',16)
        ],[
          range(4,j=>v.store('dst','a'+j,16*j)), inc('dst',64)
        ]),
        inc('j',64), brIf(i.lt('j',256))
      ),
      inc('src',-512), brIf(i.ge('src',V))
    ),
    copy(V+36*512,V,15*512)
  ]);
}
module.exports = () => assemble([matrix(),window()]);
