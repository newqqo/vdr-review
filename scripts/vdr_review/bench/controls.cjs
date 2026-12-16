// SPDX-License-Identifier: MIT
'use strict';
// Minimal instrumented controls. No CSS or layout timing model.
// Track write/read batches and capture the actual downloaded Blobs.
module.exports=function controls(epoch,counts){
  const assert=require('node:assert/strict');
  const original={setTimeout,clearTimeout,Date};
  global.Date=class extends original.Date{
    constructor(...args){super(...(args.length?args:[epoch]))}
    static now(){return epoch}
  };
  let layoutDirty=false,callbacks=0;
  const layout={clusters:0,titles:0,created:0};
  const ids=new Map(),storage=new Map(),timers=new Map(),downloads=[];
  global.setTimeout=(f,d)=>{if(!d)return original.setTimeout(f,0);timers.set(++callbacks,{f,d});return callbacks};
  global.clearTimeout=id=>timers.delete(id);
  global.localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  function get(id){if(!ids.has(id)){let el=new El();el.id=id}return ids.get(id)}
  const fake2d={measureText:()=>({width:90})};
  for(const name of ['clearRect','fillRect','fillText','save','restore','beginPath','rect','clip','moveTo','lineTo','stroke','strokeRect','drawImage'])fake2d[name]=(...a)=>{if(name==='fillRect')counts.rectangles++;};
  class El {
    constructor(tag='div'){
      layout.created++;
      this.tagName=tag.toUpperCase();this.value='';this.className='';this.dataset={};this.attributes={};this.children=[];this.events={};
      const cls=()=>new Set(this.className.split(' ').filter(Boolean));
      this.classList={toggle:(c,on)=>{const set=cls();if(on??!set.has(c))set.add(c);else set.delete(c);this.className=[...set].join(' ')},contains:s=>cls().has(s)};
      this.classList.add=(...names)=>names.forEach(name=>this.classList.toggle(name,true));
      this.classList.remove=(...names)=>names.forEach(name=>this.classList.toggle(name,false));
      this.style={setProperty(){},set height(h){layoutDirty=true}};
      this.clientWidth=640;this.scrollTop=0;this.clientHeight=80;
    }
    set id(v){ids.set(v,this);this.name=v}
    get id(){return this.name}
    set innerHTML(v){
      layoutDirty=true;this.children=[];this.markup=v;
      if(this.tagName==='SELECT'){
        this.value='';
        for(const [,attributes] of v.matchAll(/<option\b([^>]*)>/gi)){
          const option=new El('option');
          option.value=attributes.match(/value="([^"]*)"/)?.[1]||'';
          this.appendChild(option);
          if(/\bselected\b/.test(attributes))this.value=option.value;
        }
      }
      if(v.includes('class="tx"')){
        this.tx=new El('textarea');this.tx.className='tx';this.tx.parentNode=this;
        this.play=new El('button');this.play.className='etime';this.badge=new El('span');this.badge.hidden=true;
        this.eno=new El('span');this.eno.textContent=v.match(/class="eno">([^<]+)/)?.[1];
      }
    }
    get innerHTML(){return this.markup||''}
    get scrollHeight(){if(layoutDirty){layout.clusters++;layoutDirty=false}return 27}
    setAttribute(k,v){if(k==='aria-current')layout.titles++;this.attributes[k]=String(v)}
    addEventListener(name,f){(this.events[name]??=[]).push(f)}
    fire(name,e={}){for(const f of this.events[name]||[])f(e)}
    appendChild(el){if(this.tagName==='SELECT'&&!this.children.length)this.value=el.value;this.children.push(el);el.parentNode=this;layoutDirty=true;return el}
    removeChild(el){const i=this.children.indexOf(el);assert.ok(i>=0);this.children.splice(i,1);el.parentNode=null;layoutDirty=true}
    insertBefore(el,ref){let i=this.children.indexOf(el);if(i>=0)this.children.splice(i,1);if(ref){this.children.splice(this.children.indexOf(ref),0,el);el.parentNode=this}else this.appendChild(el);return el}
    append(...items){for(const child of items)this.appendChild(child)}
    get parentElement(){return this.parentNode}
    async decode(){}
    prepend(el){this.insertBefore(el,this.children[0])}
    replaceChildren(...items){this.children=[];for(const el of items)this.appendChild(el)}
    insertAdjacentElement(){}
    querySelector(selector){
      if(selector==='.tx')return this.tx;
      if(selector==='.etime')return this.play;
      if(selector==='.eno')return this.eno;
      if(selector==='.cue-playstate')return this.badge;
      if(selector==='.edhead')return this.head??=new El();
      if(selector==='.er.act')return this.children.find(el=>el.classList.contains('act'));
      const which=selector.match(/data-id="(\d+)"/);
      if(which){const el=this.children.find(node=>+node.dataset.id===+which[1]);return selector.endsWith('.tx')?el?.tx:el}
      return null;
    }
    querySelectorAll(){return []}
    closest(selector){return selector==='.er'?(this.tx?this:this.parentNode):null}
    getContext(){return this.graphics??={...fake2d,canvas:this}}
    getClientRects(){return [this.getBoundingClientRect()]}
    getBoundingClientRect(){return {left:0,top:0,bottom:80,width:640,height:80}}
    scrollIntoView(){} focus(){} setSelectionRange(){}
    get selectedOptions(){return this.options.filter(el=>el.value===this.value)}
    get options(){return this.children}
    cloneNode(){const el=new El(this.tagName);el.value=this.value;el.title=this.title;el.textContent=this.textContent;return el}
    removeAttribute(k){delete this.attributes[k];delete this[k]}
    getAttribute(k){return this.attributes[k]??null}
    hasAttribute(k){return k in this.attributes}
    removeEventListener(k,f){this.events[k]=(this.events[k]||[]).filter(g=>g!==f)}
    click(){if(this.download)downloads.push([this.download,require('node:buffer').resolveObjectURL(this.href)])}
  }
  global.document={getElementById:get,createElement:t=>new El(t),createTextNode:text=>({textContent:text}),body:new El('body'),activeElement:new El('body'),addEventListener(){},querySelectorAll:()=>[]};
  global.confirm=()=>true;global.alert=m=>{throw Error(m)};
  counts.rectangles=0;
  return {get,El,original,fake2d,layout,storage,timers,downloads};
};
