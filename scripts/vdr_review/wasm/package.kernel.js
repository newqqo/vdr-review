// SPDX-License-Identifier: MIT
// Full blocks only. package.js owns streaming, SHA padding and the final CRC
// xor. The single scratch page holds the eight chaining words at 0, SHA_K at
// 32, the CRC tables at 512 and input from byte 16896 to the end of the page.
'use strict';
const {assemble,func,vars,range,i,v,i4,set,inc,loop,brIf} = require('./emit.js');

function sha256() {
  const state = 'abcdefgh'.split('');
  const word = t => 'w' + (t & 15);
  const sigma = (x,a,b,c) => i.xor(i.xor(i.rotr(x,a),i.rotr(x,b)),c);
  const add = (...terms) => terms.reduce((x,y)=>i.add(x,y));
  const round = t => {
    // Rotate the *names* after each round. Only d and h need assignments.
    const [a,b,c,d,e,f,g,h] = range(8,k=>state[(k-t)&7]);
    const w = word(t), x = word(t-15), y = word(t-2);
    const schedule = t<16 ? [] : set(w,add(w,sigma(x,7,18,i.shru(x,3)),word(t-7),sigma(y,17,19,i.shru(y,10))));
    const choose = i.xor(g,i.and(e,i.xor(f,g)));
    const majority = i.xor(i.and(a,b),i.and(c,i.xor(a,b)));
    return [schedule,
      set(h,add(h,add(w,i.load(0,32+t*4)),add(sigma(e,6,11,i.rotr(e,25)),choose))),
      inc(d,h),inc(h,add(sigma(a,2,13,i.rotr(a,22)),majority))];
  };
  return func('sha256',vars('i32','p end'),{...vars('i32',state.concat(range(16,word))),block:'v128'},[
    state.map((x,k)=>set(x,i.load(0,k*4))),
    loop(
      // SHA message words are big-endian.
      range(4,k=>[
        set('block',v.load('p',16*k)),
        set('block',v.shuffle('block','block',...range(16,n=>n^3))),
        range(4,j=>set(word(4*k+j),i4.get('block',j)))
      ]),
      range(64,round),
      state.map((x,k)=>[inc(x,i.load(0,k*4)),i.store(0,x,k*4)]),
      inc('p',64),brIf(i.ltu('p','end'))
    )
  ]);
}

function crc32() {
  // CRC is linear over xor. Each table advances the contribution from
  // one byte by the number of bytes following it in this 16-byte group.
  const terms = range(16,k=>{
    const byte = k<4 ? i.and(i.shru('head',8*k),255) : i.u8('p',k);
    return i.load(i.shl(byte,2),512+(15-k)*1024);
  });
  // Pair independent lookups before combining the partial sums.
  const sum = (k,n) => n===1 ? terms[k] : i.xor(sum(k,n/2),sum(k+n/2,n/2));
  return func('crc32',vars('i32','p end c'),{head:'i32'},[
    loop(set('head',i.xor('c',i.load('p'))),set('c',sum(0,16)),inc('p',16),brIf(i.ltu('p','end'))),
    'c'
  ],'i32');
}
module.exports = () => assemble([sha256(),crc32()]);
