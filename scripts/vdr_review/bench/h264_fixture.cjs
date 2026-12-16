// SPDX-License-Identifier: MIT
// Synthetic profile 144 HLD-B test pictures. One IDR followed by P slices.
// Paint a changing subset of 16x16 tiles with I_PCM and predict the rest.
// Use only the project's existing entropy probability tables.
'use strict';
const fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../src/h264.js'),'utf8');
const {initPairs,rangeTabLPS,afterMPS,afterLPS}=Function('module',
  src.replace('return { splitAnnexB,','return { initPairs, rangeTabLPS, afterMPS, afterLPS, splitAnnexB,')+
  '\nreturn module.exports;')({exports:{}});
const u=(n,b)=>n.toString(2).padStart(b,'0');
const golomb=n=>{const v=u(n+1,1);return '0'.repeat(v.length-1)+v};
const pack=(bits,fill='0')=>{
  const bytes=Buffer.alloc(Math.ceil(bits.length/8));
  for(let i=0;i<bytes.length;i++)bytes[i]=parseInt(bits.slice(i*8,i*8+8).padEnd(8,fill),2);
  return bytes;
};
function nal(header,parts){
  const rbsp=Buffer.concat(parts),out=Buffer.alloc(1+rbsp.length*2);
  let n=1,zeros=0;
  out[0]=header;
  for(const b of rbsp){
    if(zeros===2&&b<=3){out[n++]=3;zeros=0}
    out[n++]=b;zeros=b?0:zeros+1;
  }
  return out.subarray(0,n);
}
function writer(intra,parts){
  const pairs=initPairs[intra?0:1],state=new Uint8Array(18);
  for(let k=0;k<state.length;k++){
    const p=Math.max(1,Math.min(126,Math.floor(pairs[2*k]*26/16)+pairs[2*k+1]));
    state[k]=p<=63?126-2*p:2*p-127;
  }
  let base=0n,size=510,bits=9;
  function grow(){
    while(size<256){base*=2n;size*=2;bits++}
  }
  function put(i,value){
    const old=state[i],other=rangeTabLPS[4*(old>>1)+(size>>6&3)];
    size-=other;
    if((old&1)===value)state[i]=afterMPS[old];
    else {state[i]=afterLPS[old];base+=BigInt(size);size=other}
    grow();
  }
  function terminate(end){
    size-=2;
    if(!end){grow();return}
    // The terminating interval contains two integers. Its odd member
    // supplies the RBSP stop bit and the remaining byte padding is zero.
    parts.push(pack(u((base+BigInt(size))|1n,bits)));
    base=0n;size=510;bits=9;
  }
  return {put,terminate};
}
module.exports=function sequence(width=1280,height=1024,count=20,unit=0){
  const cols=width/16,rows=height/16;
  const sps=u(144,8)+u(0,8)+u(42,8)+golomb(0)+golomb(3)+'01100'+
    golomb(4)+golomb(0)+golomb(4)+golomb(3)+'0'+golomb(cols-1)+golomb(rows-1)+'11001';
  const pps='11101110001110001';
  const nals=[nal(103,[pack(sps)]),nal(104,[pack(pps)])];
  for(let f=0;f<count;f++){
    const intra=!f;
    const bits=golomb(0)+golomb(intra?2:0)+golomb(0)+u(f,8)+(intra?'1':'')+
      u(f*2,8)+(intra?'00':'0001')+'1';
    const parts=[pack(bits,'1')],{put,terminate}=writer(intra,parts);
    const changed=new Uint8Array(cols*rows);
    for(let k=0;k<changed.length;k++){
      const x=k%cols,y=Math.floor(k/cols);
      const context=(x?changed[k-1]:0)+(y?changed[k-cols]:0);
      const replace=intra||(k*73+f*13)%41===0;
      if(!intra)put(11+context,replace?0:1);
      if(replace){
        changed[k]=1;
        if(!intra)put(14,1);
        put(intra?3+context:17,1);terminate(true);
        const tile=Buffer.alloc(768);
        for(let j=0;j<256;j++)tile[j]=16+((x*5+y*7+f*2+j+unit*37)%220);
        tile.fill(72+(f+x)%110,256,512);tile.fill(72+(f+y)%110,512);
        parts.push(tile);
      }
      terminate(k===changed.length-1);
    }
    nals.push(nal(intra?101:65,parts));
  }
  return nals;
};
