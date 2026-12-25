// SPDX-License-Identifier: MIT
// The scripts of a built page as text, for running them in Node. The page holds every module once, in several script
// elements, and puts its workers together from them. Here they are one program again, with the code of each worker in full.
'use strict';
const {source}=require('../src/workers.js');
module.exports=html=>{
  const run=[],modules=new Map();
  for(const [,attributes,text] of html.slice(html.indexOf('<script>const BUILD_INFO=')).replace(/\r\n/g,'\n').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)){
    const name=/ data-module="([^"]+)"/.exec(attributes)?.[1];
    if(name)modules.set(name,text);
    if(!/ type="text\/plain"/.test(attributes))run.push(text);
  }
  function read(name){
    if(!modules.has(name))throw Error('no script element for '+name);
    return modules.get(name);
  }
  // The constants stand in the first element; each is one line of JSON.
  const worker=name=>source(JSON.parse(new RegExp('^const '+name+'=(.+);$','m').exec(run[0])[1]),read);
  const constants=run[0].replace(/^const (\w*WORKER_SRC)=.+;$/gm,(_,name)=>'const '+name+'='+JSON.stringify(worker(name))+';');
  return {program:[constants,...run.slice(1)].join('\n'),worker,modules};
};
