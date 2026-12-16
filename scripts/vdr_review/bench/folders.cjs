// SPDX-License-Identifier: MIT
'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');

// Real directory listing and metadata calls behind synthetic directory
// handles. Return a minute's metadata together in call order. Without this
// barrier even two identical runs can have different completion orders.
module.exports=async function folders(folder,{epoch,stamp,measure,counts,outputs}){
  const progress=[],opened=[];
  counts.listings=0;
  const dir=(root,name)=>({name,kind:'directory',entries:async function*(){
    counts.listings++;
    const contents=await fs.readdir(root,{withFileTypes:true});
    let ready;
    function status(){
      ready??=Promise.all(contents.filter(x=>x.name.endsWith('.dat')).map(async x=>
        [x.name,await fs.stat(path.join(root,x.name))])).then(rows=>new Map(rows));
      return ready;
    }
    for(const x of contents){
      const file=path.join(root,x.name);
      yield [x.name,x.isDirectory()?dir(file,x.name):{kind:'file',getFile:async()=>{
        opened.push([name,x.name]);
        const stat=(await status()).get(x.name);
        return {size:stat.size,lastModified:epoch};
      }}];
    }
  }});
  const tree=dir(path.join(folder,'tree'),'test');
  const entries=await measure('folderWalk',()=>VDRLocal.walkFolder(tree,VDR.listedPath,n=>progress.push(n)));
  assert.equal(entries.length,1800);assert.equal(opened.length,1440);
  counts.opened=opened.length;
  outputs.walk=stamp([entries,VDR.classify(entries),progress,opened,counts.listings]);
};
