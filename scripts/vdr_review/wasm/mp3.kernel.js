// SPDX-License-Identifier: MIT
// Paired binary64 arithmetic for the provided CC0 mp3.js. Use two bands
// for the long IMDCT and two adjacent time slots for synthesis. No fused
// operations, no fast-math reassociation, including in the window sums.
'use strict';
const {assemble,func,vars,range,i,d,v,s8,i4,d2,set,inc,loop,brIf,when,call,copy} = require('./emit.js');
const OVER=9216, L=13824, PCM=22272, WIN=26880, AA=28800, TW=28928, SEC=29360;
const {add,sub,mul,neg,c} = d2;
const names = (prefix,n) => range(n,j=>prefix+j);
const many = (...names) => vars('v128',names.flat());
const reverse = x => d2.shuffle(x,x,1,0);
function alias() {
  return func('alias',{bands:'i32'},{p:'i32',...many('u','d','a','b')},[
    loop(
      range(4,k=>{
        const r=16*k, q=128-r;
        return [
          set('u',v.load('p',144+r)),set('d',v.load('p',q)),set('d',reverse('d')),
          set('a',v.load(0,AA+r)),set('b',v.load(0,AA+64+r)),
          v.store('p',sub(mul('u','a'),mul('d','b')),144+r),
          set('u',add(mul('u','b'),mul('d','a'))),v.store('p',reverse('u'),q)
        ];
      }),
      inc('p',144),inc('bands',-1),brIf('bands')
    )
  ]);
}
function dct9(y) {
  return [
    range(9,j=>set('s'+j,y+j)),
    set('t0',add('s0',mul('s6',c(.5)))),set('s0',sub('s0','s6')),
    set('t4',mul(add('s4','s2'),c(.93969262))),
    set('t2',mul(add('s8','s2'),c(.76604444))),
    set('s6',mul(sub('s4','s8'),c(.17364818))),
    set('s4',add('s4',sub('s8','s2'))),set('s2',sub('s0',mul('s4',c(.5)))),
    set(y+4,add('s4','s0')),set('s8',add(sub('t0','t2'),'s6')),
    set('s0',add(sub('t0','t4'),'t2')),set('s4',sub(add('t0','t4'),'s6')),
    set('s3',mul('s3',c(.86602540))),
    set('t0',mul(add('s5','s1'),c(.98480775))),
    set('t4',mul(sub('s5','s7'),c(.34202014))),
    set('t2',mul(add('s1','s7'),c(.64278761))),
    set('s1',mul(sub(sub('s1','s5'),'s7'),c(.86602540))),
    set('s5',sub(sub('t0','s3'),'t2')),set('s7',sub(sub('t4','s3'),'t0')),
    set('s3',sub(add('t4','s3'),'t2')),
    set(y+0,sub('s4','s7')),set(y+1,add('s2','s1')),set(y+2,sub('s0','s3')),set(y+3,add('s8','s5')),
    set(y+5,sub('s8','s5')),set(y+6,add('s0','s3')),set(y+7,sub('s2','s1')),set(y+8,add('s4','s7'))
  ];
}
function imdct36() {
  const read = (base,k) => d2.put(v.load64('p',base+k*8),1,d.load('p',base+k*8+144));
  const write = (base,k,x) => [
    set('y',x),v.store64('p','y',base+k*8),v.store64('p','y',base+k*8+144,1)
  ];
  return func('imdct36',vars('i32','p bands w1 w2'),
    many(names('co',9),names('si',9),names('s',9),'t0','t2','t4','a','b','y','sum','next'),[
    loop(
      set('co0',neg(read(0,0))),set('si0',read(0,17)),
      range(4,k=>[
        set('a',read(0,4*k+1)),set('b',read(0,4*k+2)),
        set('si'+(8-2*k),sub('a','b')),set('co'+(1+2*k),add('a','b')),
        set('a',read(0,4*k+3)),set('b',read(0,4*k+4)),
        set('si'+(7-2*k),sub('b','a')),set('co'+(2+2*k),neg(add('a','b')))
      ]),
      dct9('co'),dct9('si'),
      range(9,j=>{
        const co='co'+j, si='si'+j, r=8*j;
        return [
          j&1 ? set(si,neg(si)) : [],
          set('a',v.splat64(0,TW+r)),set('b',v.splat64(0,TW+72+r)),
          set('sum',add(mul(co,'b'),mul(si,'a'))),set('next',sub(mul(co,'a'),mul(si,'b'))),
          write(0,j,sub(read(OVER,j),mul('sum',v.splat64('w1',72+r)))),
          write(0,17-j,add(read(OVER,17-j),mul('sum',v.splat64('w1',r)))),
          write(OVER,j,mul('next',v.splat64('w2',r))),
          write(OVER,17-j,mul('next',v.splat64('w2',72+r)))
        ];
      }),
      inc('p',288),inc('bands',-2),brIf('bands')
    )
  ]);
}
function eight(b) {
  const t = j => 't'+(b+j);
  const pair = (a,b,tmp) => [set(tmp,sub(a,b)),set(a,add(a,b))];
  return [
    range(8,j=>set('x'+j,t(j))),
    pair('x0','x7','xt'),pair('x1','x6','x7'),pair('x2','x5','x6'),pair('x3','x4','x5'),
    pair('x0','x3','x4'),pair('x1','x2','x3'),
    set(t(0),add('x0','x1')),set(t(4),mul(sub('x0','x1'),c(.70710677))),
    set('x5',add('x5','x6')),set('x6',mul(add('x6','x7'),c(.70710677))),
    set('x7',add('x7','xt')),set('x3',mul(add('x3','x4'),c(.70710677))),
    set('x5',sub('x5',mul('x7',c(.198912367)))),
    set('x7',add('x7',mul('x5',c(.382683432)))),
    set('x5',sub('x5',mul('x7',c(.198912367)))),
    set('x0',sub('xt','x6')),set('xt',add('xt','x6')),
    set(t(1),mul(add('xt','x7'),c(.50979561))),
    set(t(2),mul(add('x4','x3'),c(.54119611))),
    set(t(3),mul(sub('x0','x5'),c(.60134488))),
    set(t(5),mul(add('x0','x5'),c(.89997619))),
    set(t(6),mul(sub('x4','x3'),c(1.30656302))),
    set(t(7),mul(sub('xt','x7'),c(2.56291556)))
  ];
}
// Produce LINS directly. p advances along the two paired time slots.
// q is row 14+k. The latest row's unused odd entries are overwritten
// before any window can read them, including across granule boundaries.
function dct2() {
  function store(row,x) {
    if (row===0 || row===16) {
      const off = 256+(row===0?248:240);
      return [set('r',x),v.store64('q','r',off),v.store64('q','r',off+256,1)];
    }
    if (row<16) {
      const off = (row-1)*16;
      return [set('r',x),v.store64('q','r',off+8),v.store64('q','r',off+512,1)];
    }
    return v.store('q',x,256+(31-row)*16);
  }
  return func('dct2',{},{
    p:'i32',q:'i32',...many(names('t',32),names('x',8),'xt','r','a','b','u','w')
  },[
    set('q',L+14*256),
    loop(
      range(8,j=>{
        // changeSign negates precisely the odd slot of odd subbands.
        const x = r => r&1 ? v.xor(v.load('p',r*144),c(0,-0)) : v.load('p',r*144);
        const sec = k=>v.splat64(0,SEC+24*j+8*k);
        return [
          set('x0',x(j)),set('x1',x(15-j)),set('x2',x(16+j)),set('x3',x(31-j)),
          set('a',add('x0','x3')),set('b',add('x1','x2')),
          set('u',mul(sub('x1','x2'),sec(0))),set('w',mul(sub('x0','x3'),sec(1))),
          set('t'+j,add('a','b')),set('t'+(8+j),mul(sub('a','b'),sec(2))),
          set('t'+(16+j),add('w','u')),set('t'+(24+j),mul(sub('w','u'),sec(2)))
        ];
      }),
      range(4,j=>eight(8*j)),
      range(7,j=>[
        store(4*j,'t'+j),
        store(4*j+1,add(add('t'+(16+j),'t'+(24+j)),'t'+(25+j))),
        store(4*j+2,add('t'+(8+j),'t'+(9+j))),
        store(4*j+3,add(add('t'+(17+j),'t'+(24+j)),'t'+(25+j)))
      ]),
      store(28,'t7'),store(29,add('t23','t31')),store(30,'t15'),store(31,'t31'),
      inc('p',16),inc('q',512),brIf(i.lt('p',144))
    )
  ]);
}

function pair(offset) {
  const z = (j,b=0) => d.load('p',offset+240+j*256+b*8);
  const first = [29,213,459,2037,5153,6574,37489,75038];
  const second = [104,1567,9727,64019,-9975,-45,146,-5];
  const sum = a=>a.reduce((x,y)=>d.add(x,y));
  return [
    d.store('dst',sum(first.map((w,j)=>d.mul(j===7?z(7):j&1?
      d.add(z(j),z(14-j)):d.sub(z(14-j),z(j)),d.c(w)))),offset),
    d.store('dst',sum(second.map((w,j)=>d.mul(z(14-2*j,1),d.c(w)))),offset+128)
  ];
}
function window() {
  return func('window',{},{
    ...vars('i32','p q w dst x'),...many('a','b','z','y','w0','w1')
  },[
    set('p',L),set('dst',PCM),
    loop(
      pair(0),pair(256),set('w',WIN),set('q',i.add('p',224)),set('x',i.add('dst',8)),
      loop(
        set('a',i4.c(0)),set('b',i4.c(0)),
        range(8,j=>{
          const zw=mul('z','w0'),yw=mul('y','w1');
          return [
            set('w0',v.splat64('w',16*j)),set('w1',v.splat64('w',16*j+8)),
            set('z',v.load('q',(15-j)*256)),set('y',v.load('q',j*256)),
            set('b',add('b',add(mul('z','w1'),mul('y','w0')))),
            set('a',add('a',j&1?sub(yw,zw):sub(zw,yw)))
          ];
        }),
        v.store64('x','a'),v.store64('x','a',256,1),
        v.store64(i.sub(i.shl('dst',1),'x'),'b',256),
        v.store64(i.sub(i.shl('dst',1),'x'),'b',512,1),
        inc('w',128),inc('q',-16),inc('x',8),brIf(i.lt('w',WIN+15*128))
      ),
      inc('p',512),inc('dst',512),brIf(i.lt('dst',PCM+576*8))
    ),
    copy(L,L+18*256,15*256)
  ]);
}
function synth() {
  const narrow = offset => i4.fromD(d2.nearest(v.load('p',offset)));
  const four = j => i4.shuffle(narrow(j),narrow(j+16),0,1,4,5);
  return func('synth',{integer:'i32'},{p:'i32',dst:'i32'},[
    call('dct2'),call('window'),set('p',PCM),set('dst',PCM),
    when('integer',loop(
      v.store('dst',s8.narrowS(four(0),four(32))),
      inc('p',64),inc('dst',16),brIf(i.lt('p',PCM+576*8))
    ),loop(
      range(4,j=>v.store('p',mul(v.load('p',j*16),c(1/32768)),j*16)),
      inc('p',64),brIf(i.lt('p',PCM+576*8))
    ))
  ]);
}
module.exports = () => assemble([alias(),imdct36(),dct2(),window(),synth()]);
