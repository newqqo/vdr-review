"""Envelope activity segmentation distinguishes quiet audio from unknown bins."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
DSP = (ROOT / "scripts" / "vdr_review" / "src" / "dsp.js").as_posix()
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def run_node(code):
    result = subprocess.run(
        [NODE, "-e", f"const D=require('{DSP}');\n{code}"],
        check=True, capture_output=True, text=True, encoding="utf-8", timeout=30,
    )
    return json.loads(result.stdout)


def test_float_audio_and_enhanced_pcm_match_math_round_at_all_cutoffs():
    result = run_node("""
const assert=require('node:assert/strict');
const samples=new Float32Array(3*65536+8199),bits=new Uint32Array(samples.buffer);
let seed=322;
for(let i=3*65536;i<samples.length;i++)bits[i]=seed=Math.imul(seed,1664525)+1013904223;
samples.set([1,-1,0,-0,NaN,Infinity,-Infinity,.5,-.5,333788.9375],3*65536);
for(const gain of [null,1,20,0.72,0.49999999999999994/32767]){
  for(let n=-32768;n<32768;n++){
    const i=3*(n+32768);
    samples[i]=(n+.5)/(gain==null?(n<0?32768:32767):32767*gain);
    bits[i+1]=bits[i]-1;bits[i+2]=bits[i]+1;
  }
  const out=new Int16Array(samples.length+19).fill(1234),expected=out.slice();
  D.writePCM(samples,out,11,0,samples.length,gain);
  for(let i=0;i<samples.length;i++){
    const x=samples[i],v=Math.max(-1,Math.min(1,gain==null?x:x*gain));
    expected[i+11]=Math.round(v*(gain==null&&x<0?32768:32767));
  }
  assert.deepEqual(out,expected);
  const clip=new Int16Array(16403);
  D.writePCM(samples,clip,-23,23,23+clip.length,gain);
  assert.deepEqual(clip,expected.slice(34,34+clip.length));
}
console.log(JSON.stringify(true));
""")
    assert result is True


def test_exact_filter_state_across_bursts_zero_runs_and_resumed_audio():
    # An Int32 copy of the same PCM takes the original scalar path. Compare
    # all Float32 bits before gain (including signed zero), then all bins.
    result = run_node("""
const assert=require('node:assert/strict');
let seed=123,checked=0;
const next=()=>seed=Math.imul(seed,1664525)+1013904223;
for(const rate of [8000,11025,12000,14000,16000,22050,32000,44100,48000]){
  const pcm=new Int16Array(rate*6+17);
  for(let n=0;n<5;n++){
    const pos=n*(rate+513)+n;
    for(let i=pos;i<pos+501+n;i++)pcm[i]=next()>>8;
    pcm[pos+rate-1]=n%2?-1:1;
  }
  const plain=Int32Array.from(pcm);
  const samples=D.voiceBand(pcm,rate),expected=D.voiceBand(plain,rate);
  assert.ok(Buffer.from(samples.buffer).equals(Buffer.from(expected.buffer)),String(rate));
  assert.deepEqual(D.envelope(pcm,rate),D.envelope(plain,rate));
  checked++;
}
console.log(checked);
""")
    assert result == 9


def test_short_known_quiet_gap_bridges_but_unknown_gap_does_not():
    result = run_node("""
const env=Uint8Array.from([...Array(20).fill(180),...Array(10).fill(0),...Array(20).fill(180)]);
const known=new Uint8Array(env.length).fill(1);
const quiet=D.segments(env,64,1.5,.5,known);
known.fill(0,20,30);
console.log(JSON.stringify({quiet,unknown:D.segments(env,64,1.5,.5,known),legacy:D.segments(env)}));
""")
    assert result["quiet"] == [[0, 2.5]]
    assert result["legacy"] == result["quiet"]
    assert result["unknown"] == [[0, 1], [1.5, 2.5]]


def test_single_unknown_bin_immediately_splits_even_when_envelope_is_loud():
    result = run_node("""
const env=new Uint8Array(41).fill(255),known=new Uint8Array(41).fill(1);
known[20]=0;
console.log(JSON.stringify(D.segments(env,64,1.5,.5,known)));
""")
    assert result == [[0, 1], [1.05, 2.05]]


def test_unknown_loud_bins_neither_start_nor_extend_a_segment():
    result = run_node("""
const env=new Uint8Array(60).fill(255),known=new Uint8Array(60);
known.fill(1,20,40);
console.log(JSON.stringify(D.segments(env,64,1.5,.5,known)));
""")
    assert result == [[1, 2]]


def test_short_segments_either_side_of_unknown_are_not_joined_to_pass_minimum():
    result = run_node("""
const env=new Uint8Array(17).fill(200),known=new Uint8Array(17).fill(1);
known[8]=0;
console.log(JSON.stringify({masked:D.segments(env,64,1.5,.5,known),legacy:D.segments(env)}));
""")
    assert result["masked"] == []
    assert result["legacy"] == [[0, 0.85]]


def test_known_values_at_or_below_threshold_are_not_sound_activity():
    result = run_node("""
const known=new Uint8Array(80).fill(1);
console.log(JSON.stringify([0,1,63,64].map(value=>D.segments(new Uint8Array(80).fill(value),64,1.5,.5,known))));
""")
    assert result == [[], [], [], []]


def test_empty_and_short_masks_conservatively_leave_unmarked_bins_unknown():
    result = run_node("""
console.log(JSON.stringify({
 empty:D.segments(new Uint8Array(),64,1.5,.5,new Uint8Array()),
 unknown:D.segments(new Uint8Array(40).fill(255),64,1.5,.5,new Uint8Array()),
 short:D.segments(new Uint8Array(40).fill(255),64,1.5,.5,new Uint8Array(20).fill(1))
}));
""")
    assert result == {"empty": [], "unknown": [], "short": [[0, 1]]}


def test_legacy_results_unchanged_without_mask_or_with_all_known_bins():
    result = run_node("""
function oldSegments(env,th=64,gap=1.5,minDur=.5){
 const segs=[];let st=-1,last=-1;
 for(let k=0;k<=env.length;k++){
  const on=k<env.length&&env[k]>th;
  if(on){if(st<0)st=k;last=k;}
  else if(st>=0&&(k===env.length||(k-last)/D.ENV_RATE>gap)){
   if((last+1-st)/D.ENV_RATE>=minDur)segs.push([st/D.ENV_RATE,(last+1)/D.ENV_RATE]);
   st=-1;
  }
 }
 return segs;
}
let seed=19,checked=0;
for(const length of [0,1,9,20,71,1000]){
 const env=Uint8Array.from({length},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>24});
 for(const [th,gap,minDur] of [[64,1.5,.5],[128,.05,0],[220,0,.1],[0,5,1]]){
  const expected=JSON.stringify(oldSegments(env,th,gap,minDur));
  for(const known of [undefined,null,new Uint8Array(length).fill(1)]){
   if(JSON.stringify(D.segments(env,th,gap,minDur,known))!==expected)throw new Error('legacy mismatch');
   checked++;
  }
 }
}
console.log(JSON.stringify(checked));
""")
    assert result == 72


def test_envelope_only_scan_preserves_inputs_and_allocates_no_pcm_arrays():
    result = run_node("""
const env=new Uint8Array(4*3600*D.ENV_RATE),known=new Uint8Array(env.length).fill(1);
env.fill(180,3600*D.ENV_RATE,3601*D.ENV_RATE);
const before=Buffer.from(env),knownBefore=Buffer.from(known);
// Segment detection must consume the small envelope, not allocate decoded audio.
for(const name of ['Int16Array','Float32Array','Float64Array','ArrayBuffer']){
 global[name]=function(){throw new Error('unexpected PCM allocation: '+name)};
}
const segments=D.segments(env,64,1.5,.5,known);
console.log(JSON.stringify({segments,unchanged:Buffer.from(env).equals(before)&&Buffer.from(known).equals(knownBefore)}));
""")
    assert result == {"segments": [[3600, 3601]], "unchanged": True}


def test_out_of_order_partial_activity_updates_always_match_full_scan():
    result = run_node("""
const assert=require('node:assert/strict');
const n=4096,env=new Uint8Array(n),known=new Uint8Array(n);
let seed=19, previous=[], checks=0;
function rand(){return (seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8}
function change(lo,hi,level,seen){
 env.fill(level,lo,hi);known.fill(seen,lo,hi);
 previous=D.segments(env,64,1.5,.5,known,previous,[lo,hi]);
 assert.deepEqual(previous,D.segments(env,64,1.5,.5,known));
 checks++;
}
change(0,n,200,1);
for(const length of [1,9,10,29,30,31,39,40,41,80]){
 for(const pos of [0,n-length,100,501,2048]){
  change(pos,pos+length,64,1);
  change(pos,pos+length,255,0);
  change(pos,pos+length,65,1);
 }
}
for(let j=0;j<3000;j++){
 const a=rand()%n,b=Math.min(n,a+1+rand()%90);
 change(a,b,[0,64,65,255][rand()%4],rand()%5?1:0);
}
console.log(JSON.stringify(checks));
""")
    assert result == 3151


def test_slicing_long_native_audio_keeps_feedback_when_an_intervening_clip_reuses_the_filter():
    result = run_node("""
const assert=require('node:assert/strict');
(async()=>{
 const sample=i=>((Math.imul(i,723457)+3217)>>>7)%65536-32768;
 const pcm=Int16Array.from({length:2000101},(_,i)=>i>472001&&i<727777?0:sample(i));
 let pauses=0;
 for(const rate of [8000,14000,16000,22050,44100,48000]){
   const expected=D.envelope(pcm,rate);
   const sliced=await D.envelopeAsync(pcm,rate,async()=>{
     pauses++;
     D.voiceBand(pcm.subarray(1053,12801),12345);
     D.envelope(pcm.subarray(2001,28728),19000);
   });
   assert.deepEqual(sliced,expected);
 }
 console.log(JSON.stringify(pauses));
})().catch(e=>{console.error(e);process.exitCode=1});
""")
    assert result >= 12


def test_incremental_activity_matches_full_scan_after_every_overwrite():
    result = run_node("""
const assert=require('node:assert/strict');
let seed=129,checks=0;
const random=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>4)%n;
for(const [gap,min] of [[1.5,.5],[0,.1],[.31,1.15],[.05,0],[1.5,4]]){
 const n=1541,env=new Uint8Array(n),known=new Uint8Array(n);
 let previous=[];
 function update(a,b){
  const next=D.segments(env,64,gap,min,known,previous,[a,b]);
  assert.deepEqual(next,D.segments(env,64,gap,min,known),String([gap,min,a,b,checks]));
  previous=next;checks++;
 }
 // Split and rejoin one continuous band and bridge a formerly invisible short burst.
 known.fill(1);env.fill(255);update(0,n);
 for(const width of [1,9,10,29,30,31,32,40,41,100]){
  const a=623,b=a+width;
  known.fill(0,a,b);update(a,b);env.fill(0,a,b);known.fill(1,a,b);update(a,b);
  env.fill(255,a,b);update(a,b);
 }
 for(let i=0;i<900;i++){
  const a=random(n),b=Math.min(n,a+random(130)+1),type=random(6);
  for(let k=a;k<b;k++){
   env[k]=type===0?255:type===1?64:type===2?65:random(10)>7?241:0;
   known[k]=type===3?0:type===4?Number(random(9)>0):1;
  }
  update(a,b);
 }
}
console.log(JSON.stringify(checks));
""")
    assert result == 4655
