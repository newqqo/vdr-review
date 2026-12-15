// SPDX-License-Identifier: MIT
// 16.16 YCbCr conversion on blocks of 16 pixels. Split off integer
// multiples of 65536 so the remaining coefficients fit signed halfwords.
// B = Y + 2u + round(-7471 u / 32768)
// G = Y -  v + round((-22554 u + 18734 v) / 65536)
// R = Y +  v + round(26345 v / 65536)
'use strict';
const {assemble,func,vars,range,i,v,b16,s8,i4,set,inc,loop,brIf} = require('./emit.js');
function eight(k) {
  function dot(x,y) {
    const weights = s8.c(x,y,x,y,x,y,x,y);
    const round = a => i4.shr(i4.add(i4.dot(a,weights),i4.c(32768)),16);
    return s8.narrowS(round('l'),round('h'));
  }
  return [
    set('y',v.u8('p',8*k)),
    set('u',s8.sub(v.u8('p',8192+8*k),s8.c(128))),
    set('v',s8.sub(v.u8('p',16384+8*k),s8.c(128))),
    set('l',s8.shuffle('u','v',0,8,1,9,2,10,3,11)),
    set('h',s8.shuffle('u','v',4,12,5,13,6,14,7,15)),
    set('b'+k,s8.add(s8.add('y',s8.shl('u',1)),s8.q15('u',s8.c(-7471)))),
    set('g'+k,s8.add(s8.sub('y','v'),dot(-22554,18734))),
    set('r'+k,s8.add(s8.add('y','v'),dot(0,26345)))
  ];
}
function interleave(j) {
  const idx = range(16,k=>16*j+k);
  const bg = idx.map(x=>x%3===2?0:(x%3)*16+Math.floor(x/3));
  const bgr = idx.map((x,k)=>x%3===2?16+Math.floor(x/3):k);
  return v.store('dst',v.shuffle(v.shuffle('b','g',...bg),'r',...bgr),16*j);
}
module.exports = () => assemble([func('convert',{end:'i32'},{
  ...vars('i32','p dst'),...vars('v128','y u v l h b0 b1 g0 g1 r0 r1 b g r')
},[
  set('dst',24576),
  loop(
    eight(0),eight(1),
    ['b','g','r'].map(x=>set(x,b16.narrowU(x+0,x+1))),
    range(3,interleave),
    inc('p',16),inc('dst',48),brIf(i.lt('p','end'))
  )
])]);
