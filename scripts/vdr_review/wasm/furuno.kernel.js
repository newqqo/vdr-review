// SPDX-License-Identifier: MIT
// RFC 1321, for the recorder-supplied FURUNO and HLD-B digests.
// One page. Four little-endian chaining words at 0, input at 64.
// furuno.js pads the final block and supplies multiples of 64 bytes.
'use strict';
const {assemble,func,vars,range,i,set,inc,loop,brIf} = require('./emit.js');

const state = ['a','b','c','d'];
const shifts = [[7,12,17,22],[5,9,14,20],[4,11,16,23],[6,10,15,21]];
function round(t) {
  // Assign the new B to the former A, rotating names on the next round.
  const [a,b,c,d] = range(4,k=>state[(k-t)&3]);
  const group = t>>4, k = Math.floor(Math.abs(Math.sin(t+1))*4294967296)|0;
  const index = [t,5*t+1,3*t+5,7*t][group]&15;
  const f = [
    i.xor(d,i.and(b,i.xor(c,d))),
    i.xor(c,i.and(d,i.xor(b,c))),
    i.xor(b,i.xor(c,d)),
    i.xor(c,i.or(b,i.xor(d,-1)))
  ][group];
  const sum = i.add(i.add(a,f),i.add(i.load('p',4*index),k));
  return set(a,i.add(b,i.rotl(sum,shifts[group][t&3])));
}
module.exports = () => assemble([
  func('md5',vars('i32','p end'),vars('i32',state),[
    state.map((x,k)=>set(x,i.load(0,4*k))),
    loop(
      range(64,round),
      state.map((x,k)=>[inc(x,i.load(0,4*k)),i.store(0,x,4*k)]),
      inc('p',64),brIf(i.ltu('p','end'))
    )
  ])
]);
