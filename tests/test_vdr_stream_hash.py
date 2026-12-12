"""Incremental export hashes and ZIPs use bounded chunks; synthetic bytes only."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
PROJECT = (ROOT / 'scripts/vdr_review/src/project.js').as_posix()
NODE = shutil.which('node')
pytestmark = pytest.mark.skipif(not NODE, reason='node unavailable')


def test_incremental_sha_matches_native_for_padding_and_arbitrary_chunk_boundaries():
    code = f"""
const P=require('{PROJECT}'),crypto=require('node:crypto');
for(const n of [0,1,55,56,63,64,65,127,128,129,1000,100000,17000003]){{
 const b=Buffer.alloc(n);for(let i=0;i<n;i++)b[i]=(i*73+19)&255;
 const h=new P.Sha256();for(let p=0;p<n;p+=1337)h.update(b.subarray(p,p+1337));
 if(h.hex()!==crypto.createHash('sha256').update(b).digest('hex'))throw Error('mismatch '+n);
}}
(async()=>{{
 const bytes=Buffer.alloc(17*1024*1024+7,47),blob=new Blob([bytes]);
 // A large Blob's arrayBuffer is deliberately unusable; hashing must stream it.
 blob.arrayBuffer=()=>{{throw Error('whole Blob allocation')}};
 const hash=await P.sha256(blob);if(hash!==crypto.createHash('sha256').update(bytes).digest('hex'))throw Error('Blob mismatch');
 const z=await P.zipEntries([{{name:'audio.wav',data:blob}}]);
 if(z.size!==blob.size+116)throw Error('ZIP size');
 console.log(JSON.stringify({{hash,zipBytes:z.size}}));
}})().catch(e=>{{console.error(e);process.exit(1)}});
"""
    run = subprocess.run([NODE, '-e', code], capture_output=True, text=True,
                         encoding='utf-8', check=True)
    assert len(json.loads(run.stdout)['hash']) == 64


def test_fractional_correction_survives_export_fields_without_time_shift():
    source = (ROOT / 'scripts/vdr_review/src/app.js').read_text(encoding='utf-8')
    formatter = source[source.index('function fmtDT('):source.index('\nfunction parseDT(')]
    review = (ROOT / 'scripts/vdr_review/src/review_state.js').as_posix()
    code = f"""
const R=require('{review}'),pad=n=>String(n).padStart(2,'0'),TZ=28800;
{formatter}
const start=Date.parse('2026-01-05T13:00:51.020Z'),offset=2300;
const text=fmtDT(start+offset),raw=R.parseDateTime(text,TZ)-offset;
if(raw!==start)throw Error('fraction lost '+text);
console.log(JSON.stringify({{text,raw,start}}));
"""
    run = subprocess.run([NODE, '-e', code], capture_output=True, text=True,
                         encoding='utf-8', check=True)
    result = json.loads(run.stdout)
    assert result['text'] == '2026-01-05 21:00:53.320'


def test_wav_builder_hashes_exact_views_once_and_reuses_only_its_immutable_blob():
    import hashlib
    import zlib

    code = "const P=require(" + json.dumps(PROJECT) + ");" + r"""
(async()=>{
 const b=P.createWavBuilder(), pcm=new Int16Array([20,1,2,-3,1000,50]);
 b.append(new Uint8Array([12,34,56]));b.append(pcm.subarray(1,5));pcm.fill(0);
 const {hash,blob}=b.finish();
 let refused=0;
 for(const action of [()=>b.append(pcm),()=>b.finish()])try{action()}catch{refused++}
 blob.stream=()=>{throw Error('unnecessary second pass')};
 const custom=new Blob(['different']);let reads=0;
 const read=custom.stream.bind(custom);custom.stream=()=>{reads++;return read()};
 async function pack(data){
  const zip=await P.zipEntries([{name:'sample.wav',data,crc:1,crc32:1}]);
  const v=new DataView(await zip.arrayBuffer());
  return [v.getUint32(14,true),v.getUint32(40+data.size+16,true)];
 }
 console.log(JSON.stringify({hash,refused,original:await pack(blob),again:await pack(blob),
                            other:await pack(custom),reads}));
})().catch(e=>{console.error(e);process.exit(1)});
"""
    result = json.loads(subprocess.check_output([NODE, '-e', code], encoding='utf-8'))
    original = bytes([12, 34, 56, 1, 0, 2, 0, 253, 255, 232, 3])
    assert result['hash'] == hashlib.sha256(original).hexdigest()
    assert result['original'] == result['again'] == [zlib.crc32(original)] * 2
    assert result['other'] == [zlib.crc32(b'different')] * 2
    assert result['reads'] == 1 and result['refused'] == 2
