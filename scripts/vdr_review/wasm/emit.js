// SPDX-License-Identifier: MIT
// A small WebAssembly binary emitter for the offline kernels. No WAT parser or
// external compiler. Expressions are JS arrays in stack order. In a function
// body a string is a local read, a number is i32.const, a nested array emits
// its contents, and a Uint8Array is literal bytecode. Memory offsets are bytes.
'use strict';
const types = {i32:127, f32:125, f64:124, v128:123};
function u(n) {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw Error('invalid u32 ' + n);
  const a = [];
  while (n >= 128) { a.push((n & 127) | 128); n >>>= 7; }
  return [...a, n];
}
function signed(n) {
  if (!Number.isInteger(n) || n < -2147483648 || n > 0xffffffff) throw Error('invalid i32 ' + n);
  const a = [];
  n |= 0;
  while (n < -64 || n >= 64) { a.push((n & 127) | 128); n >>= 7; }
  return [...a, n & 127];
}
const raw = (...bytes) => Uint8Array.from(bytes);
const op = (...bytes) => {
  const opcode = raw(...bytes);
  return (...args) => [...args, opcode];
};
const simd = n => op(0xfd, ...u(n));
const mem = (code, align, vector = false) => (ptr, offset = 0) =>
  [ptr, raw(...(vector ? [0xfd, ...u(code)] : [code]), align, ...u(offset))];
const store = (code, align, vector = false) => (ptr, val, offset = 0) =>
  [ptr, val, raw(...(vector ? [0xfd, ...u(code)] : [code]), align, ...u(offset))];
const fnum = (n, wide) => {
  const b = Buffer.alloc(wide ? 8 : 4);
  if (wide) b.writeDoubleLE(n); else b.writeFloatLE(n);
  return b;
};
const i = {
  load:mem(0x28,2), s8:mem(0x2c,0), u8:mem(0x2d,0), s16:mem(0x2e,1), u16:mem(0x2f,1),
  store:store(0x36,2), store8:store(0x3a,0), store16:store(0x3b,1),
  eqz:op(0x45), eq:op(0x46), ne:op(0x47), lt:op(0x48), ltu:op(0x49), gt:op(0x4a), gtu:op(0x4b),
  le:op(0x4c), leu:op(0x4d), ge:op(0x4e), geu:op(0x4f), clz:op(0x67), ctz:op(0x68), popcnt:op(0x69),
  add:op(0x6a), sub:op(0x6b), mul:op(0x6c), div:op(0x6d), divu:op(0x6e), rem:op(0x6f),
  and:op(0x71), or:op(0x72), xor:op(0x73), shl:op(0x74), shr:op(0x75), shru:op(0x76),
  rotl:op(0x77), rotr:op(0x78), truncF:op(0xa8), truncD:op(0xaa),
  satF:op(0xfc,0), satD:op(0xfc,2), fromBits:op(0xbc), sx8:op(0xc0), sx16:op(0xc1)
};
const f = {
  c:n=>raw(0x43,...fnum(n,false)), load:mem(0x2a,2), store:store(0x38,2),
  eq:op(0x5b), ne:op(0x5c), lt:op(0x5d), gt:op(0x5e), le:op(0x5f), ge:op(0x60),
  abs:op(0x8b), neg:op(0x8c), floor:op(0x8e), sqrt:op(0x91),
  add:op(0x92), sub:op(0x93), mul:op(0x94), div:op(0x95), min:op(0x96), max:op(0x97),
  fromI:op(0xb2), fromD:op(0xb6), fromBits:op(0xbe)
};
const d = {
  c:n=>raw(0x44,...fnum(n,true)), load:mem(0x2b,3), store:store(0x39,3),
  eq:op(0x61), ne:op(0x62), lt:op(0x63), gt:op(0x64), le:op(0x65), ge:op(0x66),
  abs:op(0x99), neg:op(0x9a), floor:op(0x9c), nearest:op(0x9e), sqrt:op(0x9f),
  add:op(0xa0), sub:op(0xa1), mul:op(0xa2), div:op(0xa3), min:op(0xa4), max:op(0xa5),
  fromI:op(0xb7), fromF:op(0xbb)
};
const vectorConst = (width, encode) => (...xs) => {
  if (xs.length === 1) xs = Array(16 / width).fill(xs[0]);
  if (xs.length !== 16 / width) throw Error('incorrect vector length');
  return raw(0xfd,12,...xs.flatMap(x => Array.from(encode(x))));
};
const shuffle = size => (a,b,...lanes) => {
  if (lanes.length * size !== 16 || lanes.some(x => x < 0 || x * size >= 32)) throw Error('shuffle');
  return [a,b,raw(0xfd,13,...lanes.flatMap(x => range(size,j=>x*size+j)))];
};
const lane = code => (a,n) => [a,raw(0xfd,code,n)];
const replace = code => (a,n,x) => [a,x,raw(0xfd,code,n)];
const v = {
  load:mem(0,4,true), s8:mem(1,3,true), u8:mem(2,3,true), s16:mem(3,3,true), u16:mem(4,3,true),
  splat8:mem(7,0,true), splat16:mem(8,1,true), splat32:mem(9,2,true), splat64:mem(10,3,true),
  load32:mem(92,2,true), load64:mem(93,3,true), store:store(11,4,true),
  load32Lane:(p,x,o,n)=>[p,x,raw(0xfd,86,2,...u(o),n)],
  load64Lane:(p,x,o,n)=>[p,x,raw(0xfd,87,3,...u(o),n)],
  store32:(p,x,o,n)=>[p,x,raw(0xfd,90,2,...u(o),n)],
  store64:(p,x,o=0,n=0)=>[p,x,raw(0xfd,91,3,...u(o),n)],
  shuffle:shuffle(1), swizzle:simd(14), not:simd(77), and:simd(78), andnot:simd(79),
  or:simd(80), xor:simd(81), select:simd(82), any:simd(83)
};
const b16 = {
  c:vectorConst(1,x=>[x]), splat:simd(15), eq:simd(35), ne:simd(36),
  narrowS:simd(0x65), narrowU:simd(0x66), mask:simd(0x64), sub:simd(0x71),
  add:simd(0x6e), avg:simd(0x7b), ltU:simd(38), subSatU:simd(0x73), minU:simd(0x77), maxU:simd(0x79)
};
const s8 = {
  c:vectorConst(2,x=>[x,x>>>8]), splat:simd(16), shuffle:shuffle(2),
  get:lane(24), getU:lane(25), put:replace(26), eq:simd(45), ne:simd(46), lt:simd(47), gt:simd(49),
  abs:simd(0x80), neg:simd(0x81), mask:simd(0x84), q15:simd(0x82), narrowS:simd(0x85), narrowU:simd(0x86),
  low:simd(0x87), high:simd(0x88), lowU:simd(0x89), highU:simd(0x8a),
  shl:simd(0x8b), shr:simd(0x8c), shru:simd(0x8d), add:simd(0x8e), addSat:simd(0x8f),
  sub:simd(0x91), subSat:simd(0x92), subSatU:simd(0x93), mul:simd(0x95), min:simd(0x96), max:simd(0x98),
  pairAdd:simd(0x7c), avg:simd(0x9b)
};
const i4 = {
  c:vectorConst(4,x=>[x,x>>>8,x>>>16,x>>>24]), splat:simd(17), shuffle:shuffle(4),
  get:lane(27), put:replace(28), eq:simd(55), ne:simd(56), lt:simd(57), gt:simd(59),
  abs:simd(0xa0), neg:simd(0xa1), low:simd(0xa7), high:simd(0xa8), lowU:simd(0xa9), highU:simd(0xaa),
  shl:simd(0xab), shr:simd(0xac), shru:simd(0xad), add:simd(0xae), sub:simd(0xb1), mul:simd(0xb5),
  min:simd(0xb6), max:simd(0xb8), dot:simd(0xba), mulLow:simd(0xbc), mulHigh:simd(0xbd),
  pairAdd:simd(0x7e), fromF:simd(0xf8), fromD:simd(0xfc)
};
const f4 = {
  c:vectorConst(4,x=>fnum(x,false)), splat:simd(19), shuffle:shuffle(4), get:lane(31), put:replace(32),
  eq:simd(65), ne:simd(66), lt:simd(67), gt:simd(68), le:simd(69), ge:simd(70),
  fromD:simd(0x5e), fromI:simd(0xfa), floor:simd(0x68), abs:simd(0xe0), neg:simd(0xe1),
  sqrt:simd(0xe3), add:simd(0xe4), sub:simd(0xe5), mul:simd(0xe6), div:simd(0xe7),
  min:simd(0xe8), max:simd(0xe9), pmin:simd(0xea), pmax:simd(0xeb)
};
const d2 = {
  c:vectorConst(8,x=>fnum(x,true)), splat:simd(20), shuffle:shuffle(8), get:lane(33), put:replace(34),
  eq:simd(71), ne:simd(72), lt:simd(73), gt:simd(74), le:simd(75), ge:simd(76),
  fromF:simd(0x5f), fromI:simd(0xfe), floor:simd(0x75), nearest:simd(0x94),
  abs:simd(0xec), neg:simd(0xed), sqrt:simd(0xef), add:simd(0xf0), sub:simd(0xf1),
  mul:simd(0xf2), div:simd(0xf3), min:simd(0xf4), max:simd(0xf5), pmin:simd(0xf6), pmax:simd(0xf7)
};
const set = (name,value) => [value,{local:name,code:0x21}];
const tee = (name,value) => [value,{local:name,code:0x22}];
const inc = (name,amount) => set(name,i.add(name,amount));
const loop = (...body) => [raw(3,64),body,raw(11)];
const block = (...body) => [raw(2,64),body,raw(11)];
const when = (cond,yes,no) => [cond,raw(4,64),yes,...(no === undefined ? [] : [raw(5),no]),raw(11)];
const br = (depth=0) => raw(12,...u(depth));
const brIf = (cond,depth=0) => [cond,raw(13,...u(depth))];
const select = op(0x1b), ret = op(0x0f);
const call = (name,...args) => [args,{call:name}];
const copy = op(0xfc,10,0,0), fill = op(0xfc,11,0);
const range = (n,fn) => Array.from({length:n},(_,k)=>fn(k));
function vars(type,names) {
  return Object.fromEntries((typeof names === 'string' ? names.split(/\s+/) : names).map(k=>[k,type]));
}
function func(name,params,locals,body,result) {
  return {name,params,locals,body,result};
}
const vec = rows => [...u(rows.length),...rows.flat()];
const sized = bytes => [...u(bytes.length),...bytes];
const str = name => sized(Array.from(Buffer.from(name)));
const section = (id,body) => [id,...sized(body)];
function assemble(functions, pages = 1) {
  const type = name => types[name] || (()=>{throw Error('unknown type ' + name);})();
  const signature = fn => [96,...vec(Object.values(fn.params).map(type)),...vec(fn.result ? [type(fn.result)] : [])];
  function emit(fn) {
    const names = [...Object.keys(fn.params), ...Object.keys(fn.locals)];
    if (new Set(names).size !== names.length) throw Error('duplicate local in ' + fn.name);
    const out = vec(Object.values(fn.locals).map(t=>[1,type(t)]));
    function write(x) {
      if (Array.isArray(x)) { for (const e of x) write(e); }
      else if (x instanceof Uint8Array) out.push(...x);
      else if (typeof x === 'number') out.push(65,...signed(x));
      else if (typeof x === 'string' || x?.local) {
        const k = names.indexOf(x.local || x);
        if (k < 0) throw Error('unknown local ' + (x.local || x) + ' in ' + fn.name);
        out.push(x.code || 0x20,...u(k));
      } else if (x?.call) out.push(16,...u(functions.findIndex(f=>f.name===x.call)));
      else throw Error('bad operand in ' + fn.name + ' ' + x);
    }
    write(fn.body);
    out.push(11);
    return sized(out);
  }
  const bytes = Uint8Array.from([0,97,115,109,1,0,0,0,
    ...section(1,vec(functions.map(signature))),
    // A null page count imports a private buffer from the caller. Its
    // fixed size then depends on the dimensions of the decoded picture.
    ...(pages===null ? section(2,vec([[...str('env'),...str('memory'),2,0,1]])) : []),
    ...section(3,vec(functions.map((_,n)=>u(n)))),
    ...(pages===null ? [] : section(5,vec([[1,...u(pages),...u(pages)]]))),
    ...section(7,vec([[...str('memory'),2,0],...functions.map((fn,n)=>[...str(fn.name),0,...u(n)])])),
    ...section(10,vec(functions.map(emit)))
  ]);
  new WebAssembly.Module(bytes); // verify immediates, stack effects and result types
  return bytes;
}
module.exports = {assemble,func,vars,range,i,f,d,v,b16,s8,i4,f4,d2,set,tee,inc,loop,block,when,br,brIf,select,ret,call,copy,fill};
