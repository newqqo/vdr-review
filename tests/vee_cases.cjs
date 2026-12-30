'use strict';
// Fixed Node entry point for test_vdr_vee.py. Only JSON fixture data crosses stdin.
// Each case runs in its own process with the same globals as the reader.
const SRC = require('node:path').resolve(__dirname, '../scripts/vdr_review/src');
const fs=require('fs'),nodeCrypto=require('node:crypto');
global.DSP=require(SRC+'/dsp.js');
const V=require(SRC+'/vdr.js'),X=require(SRC+'/vee.js'),S=require(SRC+'/stream.js');
const hash=async b=>nodeCrypto.createHash('sha256').update(Buffer.from(b)).digest('hex');
let reads=0;
// A file whose slices count their reads, like a browser File.
function counted(blob){const wrap=b=>({size:b.size,slice:(a,z)=>wrap(b.slice(a,z)),arrayBuffer:async()=>{reads++;return b.arrayBuffer();}});return wrap(blob);}
const entry=async(p,name)=>{const b=await fs.openAsBlob(p);return {path:'Case/'+(name||'download.vee'),size:b.size,file:counted(b)};};
const fail=p=>p.then(()=>null,e=>e.i18nKey||String(e));
const failSync=f=>{try{f();return null;}catch(e){return e.i18nKey||String(e);}};
const bytesOf=async f=>new Uint8Array(await f.arrayBuffer());

const cases = {
  async index({ P }) {
    const x=await V.indexEntries([await entry(P)],null,{hash});
    return {vee:x.vee,skipped:x.skipped,channelInfo:x.channelInfo,logs:x.logs.map(l=>[l.start,l.format,!!l.prev,!!l.sha256]),
      screens:x.screens.map(s=>[s.unit,s.start]),
      audio:Object.fromEntries(Object.entries(x.audio).map(([k,v])=>[k,v.map(f=>({start:f.start,stamp:f.stamp,frames:f.frames,samples:f.samples,
        codec:f.codec,rate:f.rate,channelId:f.channelId,broken:f.broken,prev:!!f.prev,sha:!!f.sha256,path:f.path}))]))};
  },

  async markers({ P }) {
    const b=new Uint8Array(fs.readFileSync(P)),out=[];X.scanChunk(b,0,b.length,out);
    const count=t=>out.filter(m=>m.tag===t).length,text=out.filter(m=>m.mime==='text/plain').length;
    return {period:count('period'),nmea:count(0x6f),audio:count(0x4f),screen:count('screen')-text,text};
  },

  async damage({ P, K }) {
    const x=await V.indexEntries([await entry(P)],null,{hash});const f=x.audio.A2[K];
    const s=X.parseAudioSection(await bytesOf(f.file),f.path), c=X.channelFrames(await bytesOf(f.file),1,f.path);
    const whole=X.channelFrames(await bytesOf(x.audio.A2[0].file),1,'w');
    return {records:s.records.length,broken:s.broken,frames:c.frames,frameSize:c.frameSize,rate:c.rate,first:Array.from(whole.bytes.subarray(0,4)),
      bad:failSync(()=>X.parseAudioSection(new Uint8Array(40),'z'))};
  },

  async channels({ P }) {
    const x=await V.indexEntries([await entry(P)],null,{hash}),out={};
    for (const [ch,files] of Object.entries(x.audio)) {const parts=[];
      for (const f of files.slice(0,3)) parts.push(Buffer.from(X.channelFrames(await bytesOf(f.file),f.channelId,f.path).bytes));
      out[ch]=nodeCrypto.createHash('sha256').update(Buffer.concat(parts)).digest('hex');}
    return out;
  },

  async serialReads({ P }) {
    const assert=require('node:assert/strict'),Sources=require(SRC+'/sources.js');
    const file=await fs.openAsBlob(P),{logs}=await V.indexEntries([{file,size:file.size,path:'s.vee'}],null,{hash});
    const direct=await Promise.all(logs.map(f=>X.readLog(f,hash)));
    const load=async list=>{
      let checks=0;const rows=[];
      for await(const {result} of Sources.navigationFiles(list,{sha256:b=>{checks++;return hash(b);}}))rows.push(result);
      assert.deepEqual(rows,list.map(f=>direct[logs.indexOf(f)]));
      return checks;
    };
    // The first section in a window can need a predecessor outside it.
    const all=await load(logs),middle=await load([logs[3]]),gap=await load([logs[0],logs[3]]);
    const changed=edit=>fail(load([logs[2],{...logs[3],prev:{...logs[2],...edit}}]));
    return {all,middle,gap,errors:[await changed({file:new Blob(['wrong'])}),await changed({sha256:'0'.repeat(64)})]};
  },

  async serial({ P }) {
    const x=await V.indexEntries([await entry(P)],null,{hash});
    const l=x.logs[3], own=await bytesOf(l.file), prev=await bytesOf(l.prev.file);
    const joined=X.parseLog(own,l.start,l.path,prev), alone=X.parseLog(own,l.start,l.path,null);
    const ais=y=>y.filter(s=>s.port==='c0').map(s=>[s.t-l.start,s.s]);
    return {joined:ais(joined),alone:ais(alone),skipped:[joined.skipped,alone.skipped],
      gps:joined.filter(s=>s.port==='c4').slice(0,3).map(s=>[s.t-l.start,s.s.slice(0,6),V.checksumOk(s.s)]),
      hdt:joined.filter(s=>s.port==='c6').length, blocks:joined.blocks,
      bad:failSync(()=>X.parseNmeaSection(new Uint8Array(30),'z'))};
  },

  async wind({ B, P }) {
    const b=Uint8Array.from(B),p=Uint8Array.from(P),section=X.parseNmeaSection(b),rows=X.parseLog(b,0,'',p);
    const raw=V.sourceIndex(rows).find(g=>g.port==='c18'), wind=V.conningSeries(rows).values.wind;
    const summary=V.streamSummary(rows).find(g=>g.port==='c18');
    p[20]++;
    return {order:section.map(r=>r.ds),stamps:rows.map(r=>r.t),ports:rows.map(r=>r.port),inversions:section.inversions,
      restored:rows.restoredStarts,skipped:rows.skipped,broken:rows.broken,raw:raw.s[0]===rows[2].s.slice(1),
      wind:wind.map(w=>[w.t,w.angle,w.speed]),used:summary.uses,bad:summary.bad_checksum,
      brokenPrevious:X.parseLog(b,0,'',p).restoredStarts};
  },

  async timing({ B }) {
    return B.map(x=>{
      const r=X.parseNmeaSection(Uint8Array.from(x));return [r.length,r.broken];
    });
  },

  async checksums({ B }) {
    return B.map(bytes => {
      const rows = X.parseLog(Uint8Array.from(bytes), 0);
      const first = rows[0], raw = V.sourceIndex(rows).find(g => g.port === first.port).s[0];
      return [rows.length, first.t, rows.extraChecks, rows.skipped, rows.pendingBytes,
        raw === first.s, raw.length - first.s.length, V.checksumOk(first.s)];
    });
  },

  async alerts({ B }) {
    const rows = X.parseLog(Uint8Array.from(B), 0);
    return V.conningSeries(rows).rawEvents.map(e => [e.t, e.kind, e.list.length]);
  },

  async directory({ P }) {
    const e=await entry(P),x=await V.indexEntries([e],null,{hash}),info=x.veeFiles[0].info;
    const net=x.logs.filter(f=>f.member==='network'),d=x.veeDiagnostics[0];
    const diag=X.parseDiagnostics(await bytesOf(d.file),d.start);
    const log=X.parseLog(await bytesOf(net[0].file),net[0].start);
    const s=info.periods[0],cache=new Map([[e.path,{vee:info}]]);
    const again=await X.indexEntries([e],null,{hash,known:cache},V);
    s.network.end=s.layout.end+1;
    const changed=await X.indexEntries([e],null,{hash,known:cache},V);
    const hashes=await Promise.all([...net,d].map(async f=>(await hash(await f.file.arrayBuffer()))===f.sha256));
    return {v:x.vee,net:log.map(r=>[r.port,r.t-net[0].start,V.checksumOk(r.s)]),hashes,
      logs:x.logs.map(f=>!!f.prev),diagnostics:[x.veeDiagnostics.length,diag[0].port,diag[0].t-d.start],
      reuse:[again.reused,again.logs.length,changed.reused]};
  },

  async corruption({ P }) {
    const out={};
    for(const [k,p] of Object.entries(P)){
      const x=await V.indexEntries([await entry(p)],null,{hash}),v=x.vee,s=v.structure;
      out[k]=[s.invalid_directories,s.crc_failed,v.bad_sections,s.network_sentences,s.diagnostics,
        v.screens,v.without_nmea,v.unread.unrecognized_places];
    }
    return out;
  },

  /** What is used of files whose period headers fail their checksum, and where it lies in seconds after the first period. */
  async headers({ P }) {
    const out = {};
    for (const [name, p] of Object.entries(P)) {
      const x = await V.indexEntries([await entry(p)], null, { hash }), v = x.vee, log = x.logs.filter(l => l.path.includes('#nmea@'));
      out[name] = [v.periods, v.periods_used, v.bad_periods, log.map(l => Math.round((l.start - Math.min(...log.map(f => f.start))) / 1000)), x.audio.A1?.length ?? 0];
    }
    return out;
  },

  /** Sections that are there and hold no record. */
  async empty({ P }) {
    const x = await V.indexEntries([await entry(P)], null, { hash }), v = x.vee;
    return { bad: [v.bad_sections, v.broken_audio_sections, v.broken_nmea_sections], unknown: [v.unread.unrecognized, v.unread.unrecognized_places], without: [v.without_nmea, v.without_audio],
      logs: x.logs.map(l => l.path.split('#')[1].split('@')[0]), sound: x.audio.A1?.length ?? 0, whole: Object.values(v.unread).filter(n => typeof n === 'number').reduce((a, b) => a + b, 0) - v.unread.unrecognized_places === v.bytes };
  },

  /** A recording of 25 days in one file: more periods than a function takes as arguments. The kept index stands for the file, so that nothing is read. */
  async many({ P }) {
    const N = 150000, size = N * 1000 + 100000, periods = Array.from({ length: N }, (_, i) => ({ at: i * 1000, t: 1893456000000 + i * 15000, nmea: null, audio: null, screens: [], texts: [], badSections: 0, unread: { padding: 0, known: 0, unknown: 0, places: 0, outside: 0 } }));
    const file = { size, slice: (a, b) => new Blob([new Uint8Array(Math.max(0, Math.min(b, size) - a))]) }, e = { path: 'Case/x.vee', size, file };
    const { format } = (await V.indexEntries([await entry(P)], null, { hash })).veeFiles[0].info;
    const x = await V.indexEntries([e], null, { known: new Map([[e.path, { vee: { format, size, trailer: null, periods, markers: [N, 0] } }]]), hash });
    return [x.reused, x.vee.periods, x.vee.periods_used, x.vee.unread.outside_periods];
  },

  async ranges({ P }) {
    const e = await entry(P), x = await V.indexEntries([e], null, {hash});
    const logs = [];
    for (const l of x.logs) {
      const rows = X.parseLog(await bytesOf(l.file), l.start);
      logs.push([!!l.prev, !!l.endOfRun, rows.skipped]);
    }
    const reuse = [];
    for (const edit of [
      p => {},
      p => { delete p.network; },
      p => { p.network = null; },
      p => { p.network.at = p.nmea.at; },
      p => { p.screens[0].ds = 150; },
      p => { p.nmea.at = p.at; },
      p => { p.unread.known++; },
      p => { p.layout.end++; },
      p => { p.t = Number.MAX_VALUE; }
    ]) {
      const info = structuredClone(x.veeFiles[0].info);
      edit(info.periods[0]);
      const known = new Map([[e.path, {vee:info}]]);
      reuse.push((await V.indexEntries([e], null, {hash,known})).reused);
    }
    return { logs, reuse, unknown: x.vee.unread.unrecognized };
  },

  async coverage({ B }) {
    const assert = require('node:assert/strict');
    const rows = X.parseLog(Uint8Array.from(B), 0);
    const normal = V.decodeAis(rows);
    const checks = new Uint8Array(rows.length);
    const { coverage, ...withCounts } = await V.decodeAis(rows, async () => {}, checks, true);
    assert.equal(Object.hasOwn(normal, 'coverage'), false);
    assert.deepEqual(withCounts, normal);
    assert.deepEqual(V.decodeAis(rows, null, null, true).coverage, coverage);
    return { coverage, failed:V.streamSummary(rows, null, checks).reduce((n, p) => n + p.bad_checksum, 0),
      plotted: Object.values(normal.positions).reduce((n, v) => n + v.length, 0) };
  },

  async streams({ P }) {
    const assert = require('node:assert/strict');
    const i18n = require(SRC + '/i18n_app.js');
    global.VDR = V;
    global.VDRViewUtil = require(SRC + '/view_util.js');
    const view = require(SRC + '/view_streams.js');
    const cls = await V.indexEntries([await entry(P)], null, {hash});
    const logs = await Promise.all(cls.logs.map(l => X.readLog(l, hash)));
    const rows = logs.flatMap(l => l.r), logSources = logs.map(l => l.source);
    const config = await X.readInventory(cls.veeSettings, hash);
    const read = async (f, parse) => parse(await X.verifiedBytes(f, hash), f.path, f.start);
    const veeText = await Promise.all(cls.screenTexts.map(f => read(f, X.parseText)));
    const frames = await Promise.all(cls.screens.map(f => read(f, X.parseScreen)));
    const veeDiagnostics = [];
    for (const f of cls.veeDiagnostics) {
      veeDiagnostics.push(...X.parseDiagnostics(await X.verifiedBytes(f, hash), f.start, f.path));
    }
    for (const f of frames) assert.equal(X.chartsAt(veeText)(f.source, f.recv).length, 1);
    const nmea = V.streamSummary(rows);
    const aisCoverage = {total:10, raw:3, rawTypes:{20:2,21:1}};
    const state = {cls, logSources, veeDiagnostics, streams:{config, nmea, aisCoverage, blocks:logs.length, scope:[0,1]},
      screens:{veeText, frames, errors:[]}};
    const rendered = new Set();
    const esc = x => String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    for (const locale of ['en','zh-TW','ja','zh-CN']) {
      i18n.setLocale(locale);
      const keys = new Set();
      const tr = (key, values) => {
        keys.add(key);
        assert.ok(i18n.has('appui.' + key, locale), key);
        return i18n.t('appui.' + key, values);
      };
      const nodes = {tcgps:{},streamList:{}};
      // Two more receivers: the greatest difference of one lies in the loaded time (a jump), that of the other before it.
      const check = {main:{port:'c1',tag:'GPGGA'}, n:59, median:4.26, high:12.4, max:92.6}, sought = [];
      const nav = {positions:[{...check, port:'c2', tag:'GPRMC', at:1893484830500}, {...check, port:'c3', tag:'GNGNS', at:-5}]};
      const panel = view.create({nav, reviewStart:() => 0, reviewEnd:() => 1e15, seekReport:t => sought.push(t), S:state, CHS:{}, $:id => nodes[id], html:(id,fn) => {nodes[id].html = fn();},
        tr, esc, sourceLabel:String, confText:c => c.name, fmtDT:String, infoNote:esc,
        fmtOffset:String, clockRest:(_, v) => v, CLOCK_WARN_S:1, screenFrameInfo:new Map()});
      panel.renderStreams();
      const markup = nodes.streamList.html;
      for (const key of ['veeDirectory','veeTable','streams.veeDiagnostics','streams.veeDisplays','streams.veeConfig',
                         'streams.veeExplorer','streams.veePolicy','streams.veeWind','streams.veeExtra','streams.veeCoverageLine',
                         'streams.rawOnly','streams.aisRaw','streams.veeVersions','streams.positions','streams.positionLine'])
        assert.ok(keys.has(key), key);
      assert.match(markup, /c2 GPRMC[^<]*c1 GPGGA[^<]*4\.3 m[^<]*12 m[^<]*59[^<]*93 m <button type="button" class="etime" data-jump="1893484830500">00<\/button><\/li>/);
      assert.match(markup, /c3 GNGNS[^<]*93 m -5<\/li>/);
      nodes.streamList.onclick({target:{closest:() => ({dataset:{jump:'1893484830500'}})}});
      assert.deepEqual(sought, [1893484830500]);
      assert.equal((markup.match(/&lt;Z{3}&gt;/g) || []).length, 5);
      assert.doesNotMatch(markup, /<Z{3}>|x{30}|undefined|\{\w+\}/);
      assert.match(markup, /d201/);
      assert.match(markup, /9\.8\.7/);
      assert.match(markup, /6\.5\.4/);
      assert.equal(panel.versionInfo(), null);
      assert.match(markup, /20 × 2 · 21 × 1/);
      rendered.add(markup);
      const types = Array.from({length:13}, (_, i) => ['Z' + String(i).padStart(4, '0'), 1]);
      const utc = ['RMC','ZDA','GNS','GGA','GLL'].map(type => ({type, n:1, median_s:0, p05_s:0, p95_s:0, steps:[]}));
      state.streams.nmea = [{...nmea[0], types, utc}];
      panel.renderStreams();
      assert.ok(keys.has('streams.moreTypes'));
      for (const [name] of types) assert.ok(nodes.streamList.html.includes(name));
      for (const {type} of utc) assert.ok(nodes.streamList.html.includes(type));
      // The VLW reports the conning panel reads are not "raw only"; the other forms are.
      for (const [used, left] of [[0, 7], [3, 4], [7, 0]]) {
        state.streams.nmea = [{...nmea[0], types:[['ZZVLW', 7], ['ZZHDT', 2]], distance_logs:used}];
        panel.renderStreams();
        assert.equal(nodes.streamList.html.includes(i18n.t('appui.streams.rawOnly', {count:left})), left > 0);
      }
      // The steering sentences that the layout explains are not "raw only", and the list says where their meaning comes from.
      assert.ok(!keys.has('streams.veeOrder') && !keys.has('streams.veePumps'));
      state.streams.nmea = [{...nmea[0], port:'d200', types:[['PDANA', 5]], uses:['steering'], layout_steering:4}];
      state.streams.steering = {order:{port:'d200', scale:[[1000, 30], [-1000, -30]]}, pumps:[{id:'P'}, {id:'Q'}]};
      state.conning = {values:{pump:[{}]}};
      panel.renderStreams();
      assert.ok(nodes.streamList.html.includes(i18n.t('appui.streams.rawOnly', {count:1})));
      assert.match(nodes.streamList.html, /1000 = 30°.*-1000 = -30°/);
      assert.ok(keys.has('streams.veePumps') && !/undefined|\{\w+\}/.test(nodes.streamList.html));
      state.streams.steering = state.conning = null;
      state.streams.nmea = nmea;
      state.veeDiagnostics = Array(501).fill(veeDiagnostics[0]);
      panel.renderStreams();
      assert.ok(keys.has('streams.firstItems'));
      assert.match(nodes.streamList.html, /501/);
      state.veeDiagnostics = veeDiagnostics;
    }
    const changed = f => ({...f,sha256:'0'.repeat(64)});
    const checks = await Promise.all([
      fail(X.readLog(changed(cls.logs[1]), hash)),
      fail(X.readLog({...cls.logs[2],prev:changed(cls.logs[0])}, hash)),
      ...[cls.screens[0],cls.screenTexts[0],cls.veeDiagnostics[0]].map(f => fail(X.verifiedBytes(changed(f), hash)))
    ]);
    return {languages:rendered.size, checks,
      sources:logSources.map(s => [s.restored_mwv_starts || 0, s.verified_extra_checksums || 0, s.skipped_lines, !!s.continued_from]),
      counts:[rows.length,V.conningSeries(rows).values.wind.length,veeDiagnostics.length,frames.length,veeText.length]};
  },

  async catalog({ P }) {
    const e=await entry(P),x=await V.indexEntries([e],null,{hash}),info=x.veeFiles[0].info;
    const known=new Map([[e.path,{vee:JSON.parse(JSON.stringify(info))}]]);
    reads=0;
    const again=await V.indexEntries([e],null,{hash,known}),reuse=reads;
    const c=await X.readInventory(again.veeSettings,hash);
    const hidden='x'.repeat(30);
    const changed=await fail(X.readInventory(x.veeSettings,async()=> '0'.repeat(64)));
    return {reuse,changed,index:x.vee.structure.trailer,ports:c.nmea.map(f=>[f.port,f.name.length]),
      audio:c.audio.map(a=>[a.input,a.off]),image:c.image.length,explorer:c.explorer,
      safe:!JSON.stringify([c,x]).includes(hidden)&&!JSON.stringify(info).includes('"bbbbb"')&&
        !JSON.stringify(info).includes('9.8.7'),versions:c.veeVersions || null,
      kinds:x.veeSettings.map(f=>f.kind),errors:c.errors};
  },

  async names({ P }) {
    const x=await V.indexEntries([await entry(P)],null,{hash}),c=await X.readInventory(x.veeSettings,hash);
    const info=Object.fromEntries([1,2,3].map(n=>['A'+n,{kind:'Audio',number:n}]));
    X.nameChannels(info,c.audio);
    // The label functions of app.js, with the English text.
    const i18n=require(SRC+'/i18n_app.js'),app=fs.readFileSync(SRC+'/app.js','utf8'),at=app.indexOf('const infoPlace =');
    i18n.setLocale('en');
    const {chLabel,chPlaces}=new Function('S','tr',app.slice(at,app.indexOf('const fmtDur',at))+'return {chLabel,chPlaces};')(
      {cls:{channelInfo:{...info,M1:{kind:'MIC',number:1,inputs:[1,2],mixed:true,position:'Port / Center'},V1:{kind:'VHF',number:1,position:''}}}},(k,p)=>i18n.t('appui.'+k,p));
    return {audio:c.audio.map(a=>[a.controller,a.input,a.off,a.name,a.equipment]),info,errors:c.errors,
      labels:[...Object.keys(info),'M1','V1'].map(ch=>chLabel(ch,16000)),bare:['A1','M1'].map(ch=>chLabel(ch,0,false,true)),places:['A1','A2','A3','M1'].map(chPlaces)};
  },

  // The strip under the player: it grows with its text and shrinks only after a reset.
  async steady() {
    let tall=20;const el={getBoundingClientRect:()=>({height:tall}),style:{minHeight:''}},row=require(SRC+'/view_util.js').steadyHeight(el),seen=[];
    for(const h of [20,40.4,20,60]){tall=h;row.grow();seen.push(el.style.minHeight);}
    row.reset();seen.push(el.style.minHeight);tall=20;row.grow();seen.push(el.style.minHeight);
    return seen;
  },

  async metadata({ P }) {
    const out={};
    for(const [k,p] of Object.entries(P)){
      const x=await V.indexEntries([await entry(p)],null,{hash}),v=x.vee.structure.trailer;
      const c=await X.readInventory(x.veeSettings,hash);
      out[k]=[x.logs.length,v.disagreements,v.crc_failed,v.errors,c.errors,c.nmea.length,!!c.explorer];
    }
    return out;
  },

  async screens({ P }) {
    const x=await V.indexEntries([await entry(P)],null,{hash});const s=x.screens[5];
    const info=X.parseScreen(await bytesOf(s.file),s.path,s.start), frame={...s,...info};
    const blob=await X.screenImage(frame,hash), png=new Uint8Array(await blob.arrayBuffer());
    const bad=await fail(X.screenImage({...frame,sha256:'0'.repeat(64)},hash));
    return {unit:info.unit,w:info.width,h:info.height,recv:info.recv-s.start,type:blob.type,sig:Array.from(png.subarray(1,4)),bytes:png.length,
      len:info.image.length,bad,wrong:failSync(()=>X.parseScreen(new Uint8Array(60),'z',0))};
  },

  async tags({ P }) {
    const x=await V.indexEntries([await entry(P)],null,{hash});
    const out={};
    for(const s of x.screens.filter(s=>s.unit==='S3'||s.unit==='S4').slice(0,2)){
      const info=X.parseScreen(await bytesOf(s.file),s.path,s.start),blob=await X.screenImage({...s,...info},hash);
      const head=Array.from(new Uint8Array(await blob.arrayBuffer()).subarray(0,3));
      out[s.unit]={source:info.source,location:info.location,active:info.active,mime:info.mime,type:blob.type,head,w:info.width,h:info.height,
        early:info.time===null?null:s.start-info.time,offset:info.image.offset};
    }
    const one=x.screens.find(s=>s.unit==='S3'),bytes=await bytesOf(one.file);
    const far=X.parseScreen(bytes,'z',one.start+46000).time,near=X.parseScreen(bytes,'z',one.start+44000).time;
    const broken=bytes.slice();broken[33]=0x7b;
    return {...out,far,near:near!==null,broken:failSync(()=>X.parseScreen(broken,'z',one.start))};
  },

  async display({ B, T, BAD }) {
    const image = X.parseScreen(Uint8Array.from(B), '', 500);
    const text = X.parseText(Uint8Array.from(T), '', 600);
    const other = X.parseText(Uint8Array.from(BAD), '', 600);
    return {
      time: image.time, recv: image.recv, at: text.at, ndp: image.ndp, textTags: text.ndp,
      detail: text.details, charts: text.charts, other: [other.details, other.ndp, other.charts],
      matched: [500, 600].map(time => X.chartsAt([text])(image.source, time).length)
    };
  },

  /** The charts in use at a moment: records in any order, two of one time, one that could not be understood; and each record is looked at once, not once for every picture. */
  async chartsInUse() {
    let looks = 0;
    const record = (source, at, id) => ({ source, charts: id && [{ id }], get at() { looks++; return at; } });
    const now = X.chartsAt([record('E1', 300, 'C'), record('E2', 50, 'Z'), record('E1', 100, 'A'), record('E1', 200, null), record('E1', 100, 'B')]);
    const seen = [[50, 'E1'], [100, 'E1'], [250, 'E1'], [300, 'E1'], [900, 'E1'], [900, 'E2'], [900, 'E3']].map(([time, source]) => now(source, time).map(c => c.id).join());
    const many = X.chartsAt(Array.from({ length: 1000 }, (_, i) => record('E1', i * 10, 'N' + i))); looks = 0;
    for (let k = 0; k < 1000; k++) many('E1', k * 10 + 5);
    return { seen, looks: looks < 20000 };
  },

  async charts({ P }) {
    const x=await V.indexEntries([await entry(P)],null,{hash});
    const records=[];for(const t of x.screenTexts)records.push(X.parseText(await bytesOf(t.file),t.path,t.start));
    const shots={S3:[],S4:[]};
    for(const s of x.screens.filter(s=>s.unit in shots)){const f=X.parseScreen(await bytesOf(s.file),s.path,s.start);
      shots[s.unit].push(X.chartsAt(records)(f.source,f.time??f.recv).map(c=>c.id));}
    const one=x.screenTexts[0],bytes=await bytesOf(one.file),broken=bytes.slice();broken[33]=0x7b;
    const image=await bytesOf(x.screens.find(s=>s.unit==='S3').file);
    return {records:records.map(r=>[r.unit,r.source,r.recv-r.at,r.charts]),shots,
      broken:failSync(()=>X.parseText(broken,'z',one.start)),notScreen:failSync(()=>X.parseScreen(bytes,'z',one.start)),
      notText:failSync(()=>X.parseText(image,'z',one.start))};
  },

  async cache({ P }) {
    const first=await V.indexEntries([await entry(P)],null,{hash});
    const known=new Map([[first.veeFiles[0].path,{vee:first.veeFiles[0].info}]]);
    reads=0; const again=await V.indexEntries([await entry(P)],null,{hash,known}); const reused=reads;
    // Loading does not read again the pictures that were read for the index a moment before; with a kept index it reads them.
    const load=async x=>{reads=0;const {screens}=await require(SRC+'/sources.js').screens({files:x.screens,texts:[],from:-Infinity,to:Infinity,kept:null,sha256:hash,progress(){}});return [reads,JSON.stringify(screens.frames.map(({file,...f})=>f))];};
    const fresh=await load(first),kept=await load(again);
    const info=JSON.parse(JSON.stringify(first.veeFiles[0].info)); info.periods[0].audio.frames=-1;
    reads=0; const changed=await V.indexEntries([await entry(P)],null,{hash,known:new Map([[first.veeFiles[0].path,{vee:info}]])});
    // An index kept by an earlier version (no format mark) lacks the tagged screens and is read again.
    const older=JSON.parse(JSON.stringify(first.veeFiles[0].info)); delete older.format;
    const old=await V.indexEntries([await entry(P)],null,{hash,known:new Map([[first.veeFiles[0].path,{vee:older}]])});
    // One without the counts of what is not read is read again too.
    const uncounted=JSON.parse(JSON.stringify(first.veeFiles[0].info)); delete uncounted.periods[3].unread;
    const recount=await V.indexEntries([await entry(P)],null,{hash,known:new Map([[first.veeFiles[0].path,{vee:uncounted}]])});
    return {pictures:[fresh[0],kept[0],fresh[1]===kept[1]],reused:[again.vee.reused_index,reused],changed:[changed.vee.reused_index,reads>0],old:[old.vee.reused_index,old.vee.screens],
      recount:[recount.vee.reused_index,recount.vee.unread.unrecognized===first.vee.unread.unrecognized],
      same:JSON.stringify(again.vee.alignment)===JSON.stringify(first.vee.alignment)&&JSON.stringify(again.audio.A1.map(f=>f.sha256))===JSON.stringify(first.audio.A1.map(f=>f.sha256))};
  },

  // The clock of the recorder set back or forward during the recording: which period each one goes on from, by their order in the file.
  async clock({ P }) {
    const first=await V.indexEntries([await entry(P)],null,{hash}),path=first.veeFiles[0].path,out={};
    for(const step of [0,-5,-22,-40,5]){
      const info=JSON.parse(JSON.stringify(first.veeFiles[0].info));info.periods.forEach((p,k)=>{if(k>=4)p.t+=step*1000;});
      const x=await V.indexEntries([await entry(P)],null,{hash,known:new Map([[path,{vee:info}]])});
      const log=new Map(info.periods.map((p,k)=>[path+'#nmea@'+p.nmea.at,k])),sound=new Map(info.periods.map((p,k)=>[p.at,k])),rows=(list,number)=>{const r=Array(list.length);for(const f of list)r[number(f)]=f.prev?number(f.prev):null;return r;};
      out[step]=[x.vee.reused_index,rows(x.logs,l=>log.get(l.path)),rows(x.audio.A1,f=>sound.get(f.at))];
    }
    return out;
  },

  async gaps() {
    const B=(...parts)=>Uint8Array.from(parts.flat()), Z=n=>Array(n).fill(0), D=(n,v=7)=>Array(n).fill(v);
    const M3F=[0x3f,6,0xfc,0x4a,0x30,7,0xfc,0x4a], M5F=[0x5f,1,0xfc,0x4a,0x50,1,0xfc,0x4a], END=[0xef,1,0xfc,0x4a,0xe0,1,0xfc,0x4a];
    const G=X.BLOCK_GAP, MAX=X.MAX_BLOCK, s=(b,last)=>X.sortGap(b,last);
    return {
      zeros:s(B(Z(50))),
      block:s(B(Z(10),M3F,D(30),Z(5),D(3),Z(20))),
      // A block's own zeros (shorter than BLOCK_GAP) stay inside it; a run of BLOCK_GAP zeros ends it.
      inner:s(B(M3F,D(10),Z(G-1),D(10),Z(G),D(4))),
      unknown:s(B(Z(3),D(40),Z(3))),
      twoRuns:s(B(D(5),Z(G),D(6))),
      beforeBlock:s(B(D(40),Z(2),M3F,D(2))),
      tooLong:s(B(M5F,D(MAX+100))),
      // Data after a 5F block's end: in the last period it is the file tail, elsewhere it belongs to no known section.
      endLast:s(B(M5F,D(20),END,Z(4),D(9),Z(3)),true),
      endMiddle:s(B(M5F,D(20),END,Z(4),D(9),Z(3)),false),
      // In the last period a run of BLOCK_GAP zeros starts the tail, block or not.
      tailLast:s(B(D(8),Z(G),D(9)),true)};
  },

  async windows({ P }) {
    const assert=require('node:assert/strict');
    const group=fs.readFileSync(P),blob=new Blob(Array(4).fill(group));
    async function load(mode){
     let calls=0,total=0,windows=0;
     const file={size:blob.size,slice(a,z){
      const b=blob.slice(a,z);
      return {size:b.size,async arrayBuffer(){
       total+=b.size;calls++;
       if(calls>1&&b.size>512*1024){
        assert.ok(b.size<=2*1024**2);windows++;
        if(mode==='fail'||mode==='fatal')throw Error('wide range');
        if(mode==='short')return new ArrayBuffer(0);
       }
       if(mode==='fatal'&&calls>1&&b.size===48)throw Error('original range');
       return b.arrayBuffer();
      }};
     }};
     const progress=[],x=await V.indexEntries([{file,size:blob.size,path:'s.vee'}],
      (...pair)=>progress.push(pair),{hash});
     return {calls,total,windows,data:[x.vee,x.veeFiles,progress]};
    }
    const best=await load('ok'),retry=await load('fail'),short=await load('short');
    assert.deepEqual(best.data,retry.data);assert.deepEqual(short.data,best.data);
    for(const p of best.data[1][0].info.periods)
     for(const s of [p.audio,p.nmea,...p.screens,...p.texts])
      assert.equal(s.sha256,await hash(await blob.slice(s.at,s.end).arrayBuffer()));
    return {bounded:best.total<=2*blob.size,calls:best.calls,windows:best.windows,
      direct:retry.calls>300,message:await fail(load('fatal')),periods:best.data[0].periods};
  },

  async mixed({ P }) {
    return ({two:await fail(V.indexEntries([await entry(P,'a.vee'),await entry(P,'b.vee')],null,{hash})),
    mixed:await fail(V.indexEntries([await entry(P),{path:'Case/Audio/202610231000/A1100000.dat',size:16,file:{size:16,arrayBuffer:async()=>new ArrayBuffer(16)}}],null,{hash})),
    listed:[V.listedPath('x/y.vee'),V.recognizedPath('x/Y.VEE'),V.recognizedPath('x/._y.vee')]});
  },

  async decode({ P, TMP, FIRST }) {
    const M=require(SRC+'/mp3.js');global.VDRMp3=M;global.VDRVee=X;
    const x=await V.indexEntries([await entry(P)],null,{hash}),out={};
    for (const ch of ['A1','A3']) {
      const files=x.audio[ch], last=files[files.length-1];
      const store=S.createStore({audio:{[ch]:files},W0:files[0].start,W1:last.start+last.duration*1000});
      const whole=M.decode(new Uint8Array(fs.readFileSync(TMP+'/stream'+ch.slice(1)+'.mp3')),'w').pcm;
      const parts=[];for(let s=0;s<store.duration;s+=60) parts.push(await store.readRange(ch,s,Math.min(store.duration,s+60)));
      const pcm=Int16Array.from(parts.flatMap(y=>Array.from(y.pcm)));
      const files_out=[];
      for (const [k,f] of files.entries()) {
        const at=Math.round((f.start-files[0].start)*16000/1000), first=FIRST[k]*576;
        let diffs=0, early=0;
        for (let i=0;i<f.samples && at+i<pcm.length;i++) { const d=Math.abs(pcm[at+i]-whole[first+i]); if (i<(f.prev?1152:8*576)) early=Math.max(early,d); else if (d>1) diffs++; }
        files_out.push([diffs,early]);
      }
      const sources=parts.flatMap(y=>y.sources).filter((s,i,a)=>a.findIndex(z=>z.file===s.file)===i);
      out[ch]={files:files_out,primed:sources.map(s=>!!(s.vee&&s.vee.previous_period_frames)),bad:store.channels[ch].qa.bad.length};
    }
    // Every channel lies in the same section, and the next one starts from its end: a store reads and checks it once, the next store again.
    const files=x.audio.A1, original=files[0].file, all=x.audio;
    out.reads=[];
    for (const n of [1,2]) {
      const both=S.createStore({audio:all,W0:files[0].start,W1:files[0].start+60000}); reads=0;
      for (const ch of Object.keys(all)) await both.readRange(ch,0,60);
      out.reads.push([Object.keys(all).length,all.A1.filter(f=>f.start<files[0].start+60000).length,reads]);
    }
    // A changed previous period stops the decode, like a changed period itself.
    files[0].file={size:original.size,slice:original.slice,arrayBuffer:async()=>{const b=new Uint8Array(await original.arrayBuffer());b[300]^=1;return b.buffer;}};
    const store=S.createStore({audio:{A1:files.slice(1,2)},W0:files[1].start,W1:files[1].start+1000});
    out.changedPrevious=await fail(store.readRange('A1',0,1));
    return out;
  },

  // Rudder angle and order held in Modbus registers, named and scaled by the rudder gauges of the recording's own display layout.
  async registers({ P }) {
    const layouts = {};
    let cls;
    for (const [name, path] of Object.entries(P)) {
      const x = await V.indexEntries([await entry(path)], null, {hash});
      layouts[name] = (await X.readInventory(x.veeSettings, hash)).steering;
      if (name === 'registers') cls = x;
    }
    const rows = [], layout = layouts.registers;
    for (const l of cls.logs) rows.push(...(await X.readLog(l, hash)).r);
    const start = cls.logs[0].start, conning = V.conningSeries(rows, null, null, layout), body = 'ZZRSA,4.0,A,,V';
    const rsa = {t:start + 100, port:'c17', s:'$' + body + '*' + Buffer.from(body).reduce((x, c) => x ^ c, 0).toString(16).toUpperCase().padStart(2, '0')};
    global.VDRViewUtil = require(SRC + '/view_util.js');
    global.VDRGauges = require(SRC + '/view_gauges.js');
    const i18n = require(SRC + '/i18n_app.js'), tr = (key, values) => i18n.t('appui.' + key, values), nodes = {conningDetails:{}};
    global.window ||= globalThis;
    const view = new Function(fs.readFileSync(SRC + '/view_conning.js', 'utf8') + '\nreturn VDRConningView;')()
      .create({S:{conning}, $:id => nodes[id], tr, esc:String, html(){}, sourceLabel:String, queryMs:t => t, tNow:() => 0});
    i18n.setLocale('zh-TW');
    const list = xs => xs.map(o => [o.t - start, o.port, o.tag, +o.stbd.toFixed(2), o.loc]);
    return { layouts, rudder:list(conning.values.rudder), order:list(conning.values.order),
      shown:view.rows.filter(r => /^(order|rudder)/.test(r.key)).map(r => [r.label(), view.value(r, start + 2000).text]),
      withRsa:V.conningSeries([...rows, rsa], null, null, layout).values.rudder.map(o => [o.talker, o.stbd]),
      without:[V.conningSeries(rows).values.rudder.length, V.conningSeries(rows).values.order.length],
      uses:V.streamSummary(rows, null, null, layout).filter(o => o.port === 'd200').map(o => [o.uses, o.layout_steering]) };
  },

  // Contacts named by the layout in the recording, and their use in the stream list.
  async contacts({ P }) {
    const read = async paths => {
      const files=[];
      for (const [i,p] of paths.entries()) files.push(...(await V.indexEntries([await entry(p,i+'.vee')],null,{hash})).veeSettings);
      return (await X.readInventory(files,hash)).contacts;
    };
    const layouts={};
    for (const [name,paths] of Object.entries(P)) layouts[name]=await read(paths);
    const cls=await V.indexEntries([await entry(P.plain[0])],null,{hash}),rows=[];
    for (const l of cls.logs) rows.push(...(await X.readLog(l,hash)).r);
    const r=await require(SRC+'/inputs.js').points(rows,layouts.plain,V.checksumOk),start=cls.logs[0].start;
    return {layouts,ports:[...r.ports],states:[...r.timeline].map(([id,seq])=>[r.digital[id-1].name,seq.map(s=>[s.time-start,s.state,s.quiet])])};
  },

  // Rudder order and steering gear pumps, from the recording's own display layout to the panel, the events and the stream list.
  async steering({ P }) {
    const read = async paths => {
      const files = [];
      for (const [i, p] of paths.entries()) files.push(...(await V.indexEntries([await entry(p, i + '.vee')], null, {hash})).veeSettings);
      return (await X.readInventory(files, hash)).steering;
    };
    const layouts = {};
    for (const [name, paths] of Object.entries(P)) layouts[name] = await read(paths);
    const cls = await V.indexEntries([await entry(P.plain[0])], null, {hash});
    const rows = [];
    for (const l of cls.logs) rows.push(...(await X.readLog(l, hash)).r);
    const layout = layouts.plain, conning = V.conningSeries(rows, null, null, layout), start = cls.logs[0].start;
    const body = 'ZZROR,4.0,A,,V,B', sum = Buffer.from(body).reduce((x, c) => x ^ c, 0).toString(16).toUpperCase().padStart(2, '0');
    const ror = {t:start + 100, port:'c17', s:'$' + body + '*' + sum}; // a rudder order in the standard sentence
    const uses = l => V.streamSummary(rows, null, null, l).map(o => [o.port, o.uses.filter(u => u === 'steering').length, o.layout_steering || 0]);
    global.VDRViewUtil = require(SRC + '/view_util.js');
    global.VDRGauges = require(SRC + '/view_gauges.js');
    const i18n = require(SRC + '/i18n_app.js'), tr = (key, values) => i18n.t('appui.' + key, values), nodes = {conningDetails:{}};
    global.window ||= globalThis;
    const code = fs.readFileSync(SRC + '/view_conning.js', 'utf8');
    const view = new Function(code + '\nreturn VDRConningView;')().create({S:{conning}, $:id => nodes[id], tr, esc:String, html(){}, sourceLabel:String, queryMs:t => t, tNow:() => 0});
    const shown = {};
    for (const locale of ['zh-TW', 'en', 'ja', 'zh-CN']) {
      i18n.setLocale(locale);
      shown[locale] = view.rows.filter(r => /^(order|pump)/.test(r.key)).map(r => [r.label(), view.value(r, start + 16000).text]);
    }
    return { layouts, shown, uses:uses(layout), unread:uses(null),
      order:conning.values.order.map(o => [o.t - start, o.port, o.tag, +o.stbd.toFixed(2), o.portSide]),
      pumps:conning.values.pump.map(p => [p.t - start, p.port, p.id, p.run, p.toPort, p.toStbd, p.alarms]),
      events:conning.events.filter(e => e.kind === 'pump').map(e => [e.t - start, e.id, e.run, e.alarms, e.prev]), alerts:conning.alerts.map(a => [a.t - start, a.n]),
      withRor:V.conningSeries([...rows, ror], null, null, layout).values.order.map(o => [o.tag, o.stbd]),
      raw:[V.conningSeries(rows).values.order.length, 'pump' in V.conningSeries(rows).values] };
  },

  async drop({ P }) {
    const one=await entry(P);one.path='download.vee';
    const two=[one,{...one,path:'second.vee'}];
    const x=await V.indexEntries([one],null,{hash}),found=await V.findSources(two);
    return {channels:Object.keys(x.audio).sort(),periods:x.vee.periods,files:[...new Set(Object.values(x.audio).flat().map(f=>f.path.split('#')[0]))],
      found:found.map(s=>[s.format,s.file,s.audio]),picked:V.sourceEntries(two,found,found[1]).map(e=>e.path)};
  },
};

const name = process.argv[2];
if (!Object.hasOwn(cases, name)) throw Error('Unknown VEE test');
cases[name](JSON.parse(fs.readFileSync(0, 'utf8')))
  .then(result => console.log(JSON.stringify(result)))
  .catch(error => { console.error(error); process.exitCode = 1; });
