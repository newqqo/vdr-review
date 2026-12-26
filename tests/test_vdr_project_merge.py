"""Pure, synthetic source-bound progress merges; no case files or browser I/O."""
import json
from pathlib import Path
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
PROJECT = (ROOT / "scripts" / "vdr_review" / "src" / "project.js").as_posix()
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")
PRELUDE = """
const P=require(PROJECT_PATH),hash='a'.repeat(64);
function cue(id,start,end,text='synthetic',more={}){
 return {id,start,end,text,spk:'A',st:0,orig:'source',origNo:null,ovl:false,...more};
}
function project(cues=[],more={}){
 return {version:4,recording_id:hash,t0_utc:'2026-10-22T00:00:00.000Z',tz_hours:8,
 state:{A1:cues},uid:Math.max(0,...cues.map(c=>c.id))+1,spks:['A'],spkColor:{A:'#123456'},
 extra:{events:'current settings',other:'',fixed:false,time_offset_s:2.3,time_offset_basis:'synthetic'},...more};
}
const errorOf=f=>{try{f();return ''}catch(e){return e.message}};
""".replace("PROJECT_PATH", json.dumps(PROJECT))


def run_js(code):
    result = subprocess.run([NODE, "-e", PRELUDE + code], check=True, capture_output=True,
                            text=True, encoding="utf-8", timeout=30)
    return json.loads(result.stdout)


def test_front_middle_and_late_progress_merge_without_changing_current_metadata():
    result = run_js("""
const a=project([cue(7,0,2,'front'),cue(2,7000,7002,'middle')],{uid:90,tool:'current',
 saved_at:'keep this stamp',custom:{keep:['all','values']}});
const b=project([cue(7,14000,14002,'late')],{uid:1000,tz_hours:-4,tool:'incoming',extra:{events:'replace?'}});
const aBefore=JSON.stringify(a),bBefore=JSON.stringify(b),r=P.mergeProjects(a,b);
const settings=({state,uid,spks,spkColor,import_history,replaced,extra:{events,...extra},...rest})=>({...rest,extra});
console.log(JSON.stringify({r,unchanged:aBefore===JSON.stringify(a)&&bBefore===JSON.stringify(b),
 settings:JSON.stringify(settings(a))===JSON.stringify(settings(r.project))}));
""")
    assert result["unchanged"] and result["settings"]
    merged = result["r"]
    # The notes of both; the time correction and the other settings stay.
    assert merged["stats"] == {"added": 1, "duplicates": 0, "conflicts": 0, "notes": 1}
    assert merged["project"]["extra"]["events"] == "current settings\nreplace?"
    # Neither text of the notes is the present one any more.
    assert [x.split("-")[:2] for x in merged["project"]["replaced"]] == [["s", "notes"]] * 2
    assert [(c["id"], c["text"]) for c in merged["project"]["state"]["A1"]] == [(7, "front"), (2, "middle"), (90, "late")]
    assert merged["project"]["uid"] == 91 and merged["idMap"] == {"7": 90}


def test_different_t0_uses_source_clock_not_either_display_correction():
    result = run_js("""
const a=project([cue(1,0,2,'front')]);
const b=project([cue(1,-1,1,'overlap'),cue(3,60,61,'later')],{
 t0_utc:'2026-10-22T01:00:00.500Z',tz_hours:-8,
 extra:{time_offset_s:-5,time_offset_basis:'different clock'}});
console.log(JSON.stringify(P.mergeProjects(a,b)));
""")
    assert result["timeShiftSeconds"] == 3600.5
    assert [(c["start"], c["end"]) for c in result["project"]["state"]["A1"]] == [(0, 2), (3599.5, 3601.5), (3660.5, 3661.5)]
    assert result["project"]["extra"]["time_offset_s"] == 2.3


def test_nonidentical_overlap_retains_both_and_reports_pair_ids_and_intersection():
    result = run_js("""
const a=project([cue(10,0,10,'current'),cue(11,6,9,'also current')]);
const b=project([cue(10,5,12,'incoming')]);
console.log(JSON.stringify(P.mergeProjects(a,b)));
""")
    assert result["stats"] == {"added": 1, "duplicates": 0, "conflicts": 2}
    assert [c["text"] for c in result["project"]["state"]["A1"]] == ["current", "incoming", "also current"]
    assert result["conflicts"] == [
        {"channel": "A1", "currentId": 10, "incomingId": 12, "sourceIncomingId": 10, "start": 5, "end": 10},
        {"channel": "A1", "currentId": 11, "incomingId": 12, "sourceIncomingId": 10, "start": 6, "end": 9},
    ]


def test_precise_duplicates_ignore_id_and_object_key_order_and_repeat_import_is_idempotent():
    result = run_js("""
const a=project([cue(9,0,2)]),b=project([{ovl:false,origNo:null,orig:'source',st:0,spk:'A',text:'synthetic',end:2,start:0,id:1},cue(2,3,4,'new')]);
const first=P.mergeProjects(a,b),again=P.mergeProjects(first.project,b);
console.log(JSON.stringify({first,again,same:JSON.stringify(first.project)===JSON.stringify(again.project)}));
""")
    assert result["first"]["stats"] == {"added": 1, "duplicates": 1, "conflicts": 0}
    assert result["again"]["stats"] == {"added": 0, "duplicates": 2, "conflicts": 0}
    assert result["same"]
    assert result["first"]["idMap"] == {"1": 9, "2": 10}


@pytest.mark.parametrize("field,value", [("text", "different"), ("spk", "B"),
                                         ("orig", "different original"),
                                         ("origNo", 7)])
def test_differences_in_any_investigation_content_are_preserved_not_deduplicated(field, value):
    result = run_js(f"""
const a=project([cue(1,0,2)]),b=project([cue(1,0,2,'synthetic',{{[{json.dumps(field)}]:{json.dumps(value)}}})]);
console.log(JSON.stringify(P.mergeProjects(a,b)));
""")
    assert result["stats"] == {"added": 1, "duplicates": 0, "conflicts": 1}
    assert len(result["project"]["state"]["A1"]) == 2


def test_a_line_only_listened_to_or_marked_stays_one_line_with_the_further_mark():
    result = run_js("""
const a=project([cue(1,0,2),cue(2,3,5,'reply',{st:2}),cue(3,6,8,'third')]);
const b=project([cue(1,0,2,'synthetic',{st:1}),cue(2,3,5,'reply'),cue(3,6,8,'third')]);
const first=P.mergeProjects(a,b),again=P.mergeProjects(first.project,b);
console.log(JSON.stringify({stats:first.stats,st:first.project.state.A1.map(c=>c.st),kept:a.state.A1[0].st,again:again.stats,back:P.mergeProjects(b,a).project.state.A1.map(c=>c.st)}));
""")
    assert result["stats"] == {"added": 0, "duplicates": 3, "conflicts": 0, "marked": 1}
    assert result["st"] == [1, 2, 0] == result["back"] and result["kept"] == 0
    assert result["again"] == {"added": 0, "duplicates": 3, "conflicts": 0}


def test_the_same_words_at_the_same_time_are_one_line_when_only_one_file_names_the_speaker():
    result = run_js("""
const lines=[cue(1,0,2,'one',{spk:''}),cue(2,3,5,'two',{spk:''}),cue(3,6,8,'three',{spk:''})];
const a=project(JSON.parse(JSON.stringify(lines))),b=project([...lines,cue(9,20,22,'later')]);
for(const c of a.state.A1)c.spk='A';a.state.A1[1].ovl=true;a.state.A1[1].repOf=1;
const show=r=>({stats:r.stats,only:r.only,ahead:r.ahead,lines:r.project.state.A1.map(c=>[c.text,c.spk,c.ovl,c.repOf??null])});
// Twice in one file, or two speakers: nothing says which is meant.
const twice=P.mergeProjects(project([cue(1,0,2,'one',{spk:''}),cue(2,0,2,'one',{spk:'B'})]),project([cue(1,0,2,'one')]));
console.log(JSON.stringify({r:show(P.mergeProjects(a,b)),back:show(P.mergeProjects(b,a)),twice:twice.stats}));
""")
    lines = [["one", "A", False, None], ["two", "A", True, 1], ["three", "A", False, None], ["later", "A", False, None]]
    assert result["r"] == {"stats": {"added": 1, "duplicates": 3, "conflicts": 0}, "only": 0, "ahead": True, "lines": lines}
    assert result["back"]["lines"] == lines and result["back"]["stats"] == {"added": 0, "duplicates": 3, "conflicts": 0, "updated": 3}
    assert result["twice"]["added"] == 1


REPLACED = """
// saved(before,now): the file of somebody who took up the case "before" and saved "now".
const copy=x=>JSON.parse(JSON.stringify(x));
const saved=(before,now,list=before.replaced||[])=>{const next=P.replacedSince(list,P.contents(before),P.contents(now));return next.length?{...now,replaced:next}:now;};
const work=(before,change)=>{const now=copy(before);delete now.replaced;change(now,now.state.A1);now.uid=Math.max(now.uid,...now.state.A1.map(c=>c.id+1));return saved(before,now);};
const texts=x=>(x.project||x).state.A1.map(c=>c.text+(c.repOf?'<'+c.repOf:''));
const start=()=>project([cue(1,0,2,'ten to port'),cue(2,10,12,'steady'),cue(3,20,22,'noise')]);
"""


def test_what_was_changed_or_taken_out_since_the_case_was_taken_up_is_noted_without_its_words():
    result = run_js(REPLACED + """
const a=start(),b=work(a,(d,l)=>{l[0].text='twenty to port';l.splice(2,1);d.extra.events='';});
const c=work(b,(d,l)=>{l.push(cue(4,20,22,'noise'));});
console.log(JSON.stringify({same:P.replacedSince([],P.contents(a),P.contents(copy(a))),list:b.replaced,again:c.replaced,held:P.contents(a).length,
 valid:!!P.validateImport(b,hash),odd:P.replacedSince(['<b>','x'.repeat(5000),7,null],P.contents(a),P.contents(a))}));
""")
    assert result["same"] == [] and result["odd"] == [] and result["valid"] and result["held"] > 6
    # Two lines with their numbers, the note, and the notes as a whole.
    assert len(result["list"]) == 4 and [x[-2:] for x in result["list"][:2]] == [".1", ".3"]
    assert not any("port" in x or "noise" in x or "settings" in x for x in result["list"])
    # Put back: counted on, and the rest stays.
    assert result["again"][:4] == result["list"] and result["again"][4:] == [result["list"][1].replace(".3", ":2")]


def test_what_the_other_side_changed_and_nobody_touched_here_follows():
    result = run_js(REPLACED + """
const a=start(),b=work(a,(d,l)=>{l[0].text='twenty to port';l.splice(2,1);l.push(cue(4,30,32,'later'));d.extra.time_offset_s=5;d.spks=['A','Pilot'];});
const r=P.mergeProjects(a,b),again=P.mergeProjects(r.project,b);
// The other way round nothing old comes back.
const back=P.mergeProjects(b,a);
console.log(JSON.stringify({lines:texts(r),ids:r.project.state.A1.map(c=>c.id),stats:r.stats,ahead:r.ahead,only:r.only,offset:r.project.extra.time_offset_s,spks:r.project.spks,
 changes:r.changes,again:again.stats,same:JSON.stringify(again.project)===JSON.stringify(r.project),back:texts(back),backStats:back.stats,history:r.project.import_history.length}));
""")
    assert result["lines"] == ["twenty to port", "steady", "later"] == result["back"] and result["ids"] == [1, 2, 4]
    assert result["stats"] == {"added": 1, "duplicates": 2, "conflicts": 0, "updated": 1, "removed": 1, "notes": 0, "settings": 1} or \
        result["stats"] == {"added": 1, "duplicates": 2, "conflicts": 0, "updated": 1, "removed": 1, "settings": 1}
    assert result["ahead"] is False and result["only"] == 0 and result["offset"] == 5 and result["spks"] == ["A", "Pilot"]
    assert [(c["current"], c["incoming"]) for c in result["changes"]] == [("ten to port", "twenty to port"), ("noise", None)]
    assert result["again"]["added"] == 0 and "updated" not in result["again"] and "removed" not in result["again"] and result["same"]
    assert result["backStats"]["added"] == 0 and result["history"] == 1


def test_a_line_both_changed_is_combined_or_kept_twice_and_never_lost():
    result = run_js(REPLACED + """
const a=start();
const mine=work(a,(d,l)=>{l[0].text='twenty to port';l[1].spk='Pilot';l[2].text='noise, engine';});
const theirs=work(a,(d,l)=>{l[0].spk='Master';l[1].text='steady as she goes';l[2].text='noise, door';});
const show=r=>r.project.state.A1.map(c=>[c.text,c.spk]);
const r=P.mergeProjects(mine,theirs),b=P.mergeProjects(theirs,mine);
// Changed here, taken out there: the words stay.
const gone=P.mergeProjects(work(a,(d,l)=>{l[2].text='engine';}),work(a,(d,l)=>{l.splice(2,1);}));
// Taken out here, changed there: what was typed there is new.
const late=P.mergeProjects(work(a,(d,l)=>{l.splice(2,1);}),work(a,(d,l)=>{l[2].text='engine';}));
console.log(JSON.stringify({r:show(r),b:show(b),stats:r.stats,gone:texts(gone),late:texts(late)}));
""")
    joined = [["twenty to port", "Master"], ["steady as she goes", "Pilot"]]
    assert result["r"][:2] == joined == result["b"][:2]
    assert sorted(x[0] for x in result["r"][2:]) == ["noise, door", "noise, engine"] == sorted(x[0] for x in result["b"][2:])
    assert result["stats"]["updated"] == 2 and result["stats"]["added"] == 1
    assert result["gone"] == ["ten to port", "steady", "engine"] == result["late"]


def test_put_back_stays_and_a_mark_taken_off_does_not_return():
    result = run_js(REPLACED + """
const a=start();a.state.A1[1].st=2;
const without=work(a,(d,l)=>{l.splice(0,1);l[0].st=1;}),again=work(without,(d,l)=>{l.unshift(cue(7,0,2,'ten to port'));});
const first=P.mergeProjects(a,without),second=P.mergeProjects(first.project,again),old=P.mergeProjects(second.project,without);
console.log(JSON.stringify({first:texts(first),mark:first.project.state.A1[0].st,second:texts(second),old:texts(old),here:P.mergeProjects(without,a).project.state.A1.map(c=>c.st)}));
""")
    assert result["first"] == ["steady", "noise"] and result["mark"] == 1 and result["here"] == [1, 0]
    assert result["second"] == ["ten to port", "steady", "noise"] == result["old"]


def test_of_putting_back_and_taking_out_the_later_one_counts():
    result = run_js(REPLACED + """
const a=start(),out=work(a,(d,l)=>{l.splice(0,1);}),back=work(out,(d,l)=>{l.unshift(cue(7,0,2,'ten to port'));}),gone=work(back,(d,l)=>{l.shift();});
const r=[P.mergeProjects(a,out),P.mergeProjects(out,back),P.mergeProjects(back,out),P.mergeProjects(back,gone),P.mergeProjects(gone,back),P.mergeProjects(gone,a)];
// Nothing that is there is noted as taken out: the count of it is even.
const odd=r.map(({project})=>{const n={};for(const x of project.replaced||[]){const [,key,count]=/^([^:.]+)(?::(\\d+))?/.exec(x);n[key]=Math.max(n[key]||0,+count||1);}
 return P.contents(project).filter(x=>n[x.split('.')[0]]%2).length;});
console.log(JSON.stringify({lines:r.map(x=>texts(x).length),odd}));
""")
    assert result == {"lines": [2, 3, 3, 2, 2, 2], "odd": [0] * 6}


def test_a_line_put_back_after_the_one_it_read_back_was_taken_out_stays():
    result = run_js(REPLACED + """
const a=start();a.state.A1[1].repOf=1;
const loose=l=>{delete l.repOf;l.repetition_review={previous_id:1,reason:'deleted'};return l;};
// An order and its readback are taken out and saved; then the readback is put back by undo.
const out=work(a,(d,l)=>{l.splice(0,2);}),undone=work(out,(d,l)=>{l.unshift(loose(copy(a.state.A1[1])));});
// Only the order was taken out here, and the readback too there: it stays out, without a question.
const order=work(a,(d,l)=>{l.shift();loose(l[0]);}),there=P.mergeProjects(order,out);
// Put back here, and only then cut loose from the order; there it was cut loose first and is out since.
const back=work(work(a,(d,l)=>{l.splice(1,1);}),(d,l)=>{l.splice(1,0,copy(a.state.A1[1]));}),free=work(back,(d,l)=>{loose(l[1]);});
const other=P.mergeProjects(work(a,(d,l)=>{loose(l[1]);}),work(a,(d,l)=>{l.splice(1,1);})).project;
console.log(JSON.stringify({other:texts(other),free:texts(P.mergeProjects(free,other)),undone:texts(P.mergeProjects(undone,P.mergeProjects(a,out).project)),there:texts(there),only:there.only,stats:there.stats}));
""")
    assert result["undone"] == ["steady", "noise"]
    assert result["other"] == ["ten to port", "noise"] and result["free"] == ["ten to port", "steady", "noise"]
    assert result["there"] == ["noise"] and result["only"] == 0 and "added" in result["stats"] and result["stats"]["added"] == 0


def test_settings_follow_the_side_that_changed_them_and_two_changes_are_told():
    result = run_js(REPLACED + """
const a=start(),clock=(s,basis='synthetic')=>d=>{d.extra.time_offset_s=s;d.extra.time_offset_basis=basis;};
const show=(r)=>({value:r.project.extra.time_offset_s,told:r.settings.map(x=>[x.name,x.current.time_offset_s,x.incoming.time_offset_s,x.kept]),kept:r.stats.kept||0,ahead:r.ahead});
const five=work(a,clock(5)),seven=work(a,clock(7)),fixed=work(a,d=>{d.extra.fixed=true;});
const settings=P.contents(a).filter(x=>x.startsWith('s-')),own={since:settings};
// Saved by version 1.50.0 or older: the file does not say what it replaced.
const older=copy(five);delete older.replaced;
console.log(JSON.stringify({there:show(P.mergeProjects(a,five)),here:show(P.mergeProjects(five,a)),both:show(P.mergeProjects(five,seven)),
 back:show(P.mergeProjects(five,work(five,clock(2.3)))),apart:[P.mergeProjects(fixed,five).project.extra.fixed,P.mergeProjects(fixed,five).project.extra.time_offset_s],
 old:show(P.mergeProjects(a,older,own)),oldBoth:show(P.mergeProjects(seven,older,own)),same:show(P.mergeProjects(five,older,own)),
 blank:show(P.mergeProjects(a,older,{plain:settings}))}));
""")
    assert result["there"] == {"value": 5, "told": [["time", 2.3, 5, False]], "kept": 0, "ahead": False}
    assert result["here"] == {"value": 5, "told": [], "kept": 0, "ahead": True}
    assert result["both"] == {"value": 5, "told": [["time", 5, 7, True]], "kept": 1, "ahead": True}
    assert result["back"]["value"] == 2.3 and result["apart"] == [True, 5]
    assert result["old"] == result["there"] == result["blank"] and result["oldBoth"] == {"value": 7, "told": [["time", 7, 5, True]], "kept": 1, "ahead": True}
    assert result["same"] == {"value": 5, "told": [], "kept": 0, "ahead": False}


def test_notes_changed_on_one_side_are_taken_word_for_word_and_two_changes_are_joined_by_event():
    result = run_js(REPLACED + """
const a=start();a.extra.events='08:00:01 pilot on board\\nport side\\n08:00:09 pilot off';
const notes=text=>work(a,d=>{d.extra.events=text;});
const free='08:00:09 pilot off\\n\\nTo check:\\n  1. time\\n\\n08:00:01 pilot on board\\nport side\\nport side';
const equal=notes('08:00:01 pilot on board\\nmaster agreed\\n08:00:09 pilot off\\nmaster agreed');
const mine=notes('08:00:01 pilot on board\\nport side\\nladder checked\\n08:00:09 pilot off'),theirs=notes('08:00:01 pilot on board\\nport side\\n08:00:05 anchor up\\n08:00:09 pilot off\\nby launch');
const show=r=>[r.project.extra.events,r.stats.notes||0];
console.log(JSON.stringify({free,there:show(P.mergeProjects(a,notes(free))),here:show(P.mergeProjects(notes(free),a)),equal:show(P.mergeProjects(a,equal)),
 both:show(P.mergeProjects(mine,theirs)),again:show(P.mergeProjects(P.mergeProjects(mine,theirs).project,theirs)),gone:show(P.mergeProjects(mine,notes('08:00:09 pilot off')))}));
""")
    assert result["there"][0] == result["free"] == result["here"][0] and result["there"][1] > 0 and result["here"][1] == 0
    assert result["equal"][0].count("master agreed") == 2
    joined = "08:00:01 pilot on board\nport side\nladder checked\n08:00:05 anchor up\n08:00:09 pilot off\nby launch"
    assert result["both"] == [joined, 2] and result["again"] == [joined, 0]
    # Explained further here, taken out there: what was typed here stays.
    assert "ladder checked" in result["gone"][0]


def test_marks_times_speaker_and_words_of_one_line_are_combined():
    result = run_js(REPLACED + """
const a=start();a.state.A1[0].st=2;a.state.A1[0].ovl=true;
const line=change=>work(a,(d,l)=>change(l[0])),show=r=>{const c=r.project.state.A1[0];return [r.project.state.A1.length,c.text,c.spk,c.st,c.ovl,c.start,c.end];};
const words=line(c=>{c.text='twenty to port';}),clear=line(c=>{c.st=1;c.ovl=false;}),speaker=line(c=>{c.spk='Pilot';}),mark=line(c=>{c.st=3;});
const early=line(c=>{c.start=0.3;}),late=line(c=>{c.end=1.5;}),r=P.mergeProjects(early,late),far=line(c=>{c.start=8;c.end=9;});
console.log(JSON.stringify({marks:[show(P.mergeProjects(words,clear)),show(P.mergeProjects(clear,words))],speaker:show(P.mergeProjects(speaker,mark)),time:show(P.mergeProjects(words,early)),
 both:show(r),clashes:r.clashes,kept:r.stats.kept,far:P.mergeProjects(early,far).project.state.A1.length}));
""")
    assert result["marks"] == [[3, "twenty to port", "A", 1, False, 0, 2]] * 2
    assert result["speaker"] == [3, "ten to port", "Pilot", 3, True, 0, 2] and result["time"] == [3, "twenty to port", "A", 2, True, 0.3, 2]
    # Both dragged the line: the times on screen stay, and it is told; too far apart, both are kept.
    assert result["both"] == [3, "ten to port", "A", 2, True, 0.3, 2] and result["kept"] == 1 and result["far"] == 4
    assert result["clashes"] == [{"channel": "A1", "text": "ten to port", "current": [0.3, 2], "incoming": [0, 1.5]}]


def test_the_latest_version_both_have_had_tells_who_changed_what():
    result = run_js(REPLACED + """
const a=start(),one=work(a,(d,l)=>{l[0].text='twenty to port';}),word=(b,text,more={})=>work(b,(d,l)=>{Object.assign(l[0],{text,...more});});
// Put back here since, marked there: the mark comes, the correction does not.
const back=word(word(word(one,'thirty to port'),'twenty to port'),'ten to port'),marked=word(one,'twenty to port',{ovl:true});
const show=r=>r.project.state.A1.map(c=>[c.text,c.ovl]).slice(0,2);
// Two lines alike in the file, one of them changed here to what the other one is.
const twice=copy(a);twice.state.A1.push(cue(4,0,2,'ten to port',{ovl:true}));const plain=work(twice,(d,l)=>{l.shift();l[2].ovl=false;});
console.log(JSON.stringify({r:show(P.mergeProjects(back,marked)),b:show(P.mergeProjects(marked,back)),twice:texts(P.mergeProjects(plain,twice))}));
""")
    assert result["r"] == [["ten to port", True], ["steady", False]] == result["b"]
    assert sorted(result["twice"]) == ["noise", "steady", "ten to port"]


def test_a_readback_follows_the_line_its_order_was_joined_into():
    result = run_js(REPLACED + """
const a=project([cue(1,0,2,'please'),cue(2,2,4,'ten to port'),cue(3,5,7,'ten to port, sir',{repOf:2}),cue(4,9,11,'steady')]);
const joined=work(a,(d,l)=>{l[0].text='please ten to port';l[0].end=4;l.splice(1,1);l[1].repOf=1;});
const show=r=>[r.project.state.A1.map(c=>[c.id,c.text,c.repOf??null]),r.stats.added];
console.log(JSON.stringify({there:show(P.mergeProjects(a,joined)),marked:show(P.mergeProjects(work(a,(d,l)=>{l[2].spk='Helm';}),joined)),here:show(P.mergeProjects(joined,a))}));
""")
    lines = [[1, "please ten to port", None], [3, "ten to port, sir", 1], [4, "steady", None]]
    assert result["there"] == [lines, 0] == result["marked"] == result["here"]


def test_the_same_line_with_other_bookkeeping_is_one_line():
    result = run_js("""
const note=id=>({repetition_origin:{previous_id:id,reason:'split'}});
const a=project([cue(1,0,2,'ten to port',{spk:'',...note(8)})]),b=project([cue(5,0,2,'ten to port',{...note(9),timing_origin:{start:0,end:3}})]);
console.log(JSON.stringify(P.mergeProjects(a,b).project.state.A1.map(c=>[c.text,c.spk])));
""")
    assert result == [["ten to port", "A"]]


def test_the_own_case_file_makes_no_import_entry_and_its_lists_are_joined():
    result = run_js(REPLACED + """
const a=start(),b=work(a,(d,l)=>{l.push(cue(4,30,32,'later'));d.extra.transcription_exports=[{file:'b.wav'}];d.import_history=[{batch:1}];});
a.extra.transcription_exports=[{file:'a.wav'}];
const own=P.mergeProjects(a,b,{since:[]}).project,other=P.mergeProjects(a,b).project;
// What is here and not in the file asks for a save: files merged, not sound exported.
const more=(...lists)=>{const c=start();[c.extra.transcription_exports,c.import_history]=lists;return P.mergeProjects(c,start(),{since:[]}).more;};
console.log(JSON.stringify({own:[own.import_history,own.extra.transcription_exports],other:[other.import_history.length,other.import_history[0].added,other.extra.transcription_exports],
 more:[more([],[]),more([{file:'a.wav'}],[]),more([],[{batch:2}])]}));
""")
    assert result["more"] == [False, False, True]
    assert result["own"] == [[{"batch": 1}], [{"file": "a.wav"}, {"file": "b.wav"}]]
    assert result["other"] == [1, 1, [{"file": "a.wav"}]]


def test_readbacks_of_lines_that_went_or_changed_stay_valid():
    result = run_js(REPLACED + """
const a=start();a.state.A1[1].repOf=1;a.state.A1[1].text='ten to port';
const changed=P.mergeProjects(a,work(a,(d,l)=>{l[0].text='twenty to port';}));
const gone=P.mergeProjects(a,work(a,(d,l)=>{l.shift();delete l[0].repOf;l[0].repetition_review={previous_id:1,reason:'deleted'};}));
const file=P.mergeProjects(work(a,(d,l)=>{l[2].spk='B';}),work(a,(d,l)=>{l.push(cue(4,30,32,'reply',{repOf:3}));}));
for(const r of [changed,gone,file])P.checkRepetitions(r.project.state);
console.log(JSON.stringify({changed:texts(changed),gone:texts(gone),file:texts(file)}));
""")
    assert result["changed"] == ["twenty to port", "ten to port<1", "noise"]
    assert result["gone"] == ["ten to port", "noise"] and result["file"] == ["ten to port", "ten to port<1", "noise", "reply<3"]


def test_a_readback_follows_the_line_that_was_moved_to_another_channel_in_the_other_file():
    result = run_js(REPLACED + """
const linked=work(start(),(d,l)=>{l[1].repOf=1;}),moved=work(start(),(d,l)=>{d.state.A2=[l.shift()];});
const show=r=>{const all=Object.entries(r.project.state).flatMap(([ch,l])=>l.map(c=>({ch,c})));
 return all.map(({ch,c})=>[ch,c.text,all.find(x=>x.c.id===c.repOf)?.c.text??null,!!c.repetition_review]);};
console.log(JSON.stringify([show(P.mergeProjects(linked,moved)),show(P.mergeProjects(moved,linked))]));
""")
    # Whichever takes in the other: still linked, and nothing to look at again.
    lines = [["A1", "steady", "ten to port", False], ["A1", "noise", None, False], ["A2", "ten to port", None, False]]
    assert result == [lines, lines]


def test_a_readback_of_a_line_changed_here_is_not_doubled():
    result = run_js("""
const lines=[cue(1,0,2,'ten to port'),cue(2,3,5,'ten to port, sir',{repOf:1}),cue(3,6,8,'steady',{repOf:2})];
const a=project(JSON.parse(JSON.stringify(lines))),b=project(lines);a.state.A1[0].text='twenty to port';
const r=P.mergeProjects(a,b);
// The same numbers in another file, by chance: another text or time is another line.
const other=P.mergeProjects(project([cue(1,0,2,'x'),cue(2,3,5,'reply',{repOf:1})]),project([cue(1,20,22,'y'),cue(2,3,5,'answer',{repOf:1})]));
console.log(JSON.stringify({stats:r.stats,lines:r.project.state.A1.map(c=>[c.id,c.text,c.repOf??null]),other:other.stats}));
""")
    assert result["stats"]["added"] == 1 and result["stats"]["duplicates"] == 2
    assert result["lines"] == [[1, "twenty to port", None], [4, "ten to port", None], [2, "ten to port, sir", 1], [3, "steady", 2]] \
        or sorted(result["lines"], key=lambda x: x[0]) == [[1, "twenty to port", None], [2, "ten to port, sir", 1], [3, "steady", 2], [4, "ten to port", None]]
    assert result["other"]["added"] == 2


def test_id_collisions_and_forward_repetition_references_are_remapped_globally():
    result = run_js("""
const a=project([cue(1,0,2,'current')],{state:{A1:[cue(1,0,2,'current')],C1:[cue(2,3,4,'current other')]},uid:50});
const b=project([],{state:{A1:[cue(1,20,22,'reply',{repOf:3,ovl:true})],C1:[cue(3,10,12,'source')]},uid:4});
const first=P.mergeProjects(a,b),again=P.mergeProjects(first.project,b);
console.log(JSON.stringify({first,again}));
""")
    first = result["first"]
    assert first["idMap"] == {"3": 50, "1": 51}
    reply = first["project"]["state"]["A1"][-1]
    assert reply["repOf"] == 50 and reply["ovl"] is True and reply["id"] == 51
    assert first["project"]["state"]["A1"][0]["id"] == 1
    assert first["project"]["state"]["C1"][0]["id"] == 2
    assert result["again"]["stats"] == {"added": 0, "duplicates": 2, "conflicts": 0}
    assert result["again"]["project"] == first["project"]


def test_repetition_of_a_duplicate_points_to_existing_current_id():
    result = run_js("""
const a=project([cue(80,0,2,'source')],{uid:99});
const b=project([cue(1,0,2,'source'),cue(2,5,6,'reply',{repOf:1})]);
console.log(JSON.stringify(P.mergeProjects(a,b)));
""")
    assert result["stats"] == {"added": 1, "duplicates": 1, "conflicts": 0}
    assert result["idMap"] == {"1": 80, "2": 99}
    assert result["project"]["state"]["A1"][-1]["repOf"] == 80


def test_speakers_and_colors_are_union_with_current_values_and_order_preferred():
    result = run_js("""
const a=project([],{uid:40,spks:['B','A'],spkColor:{A:'#111',B:'#222'}});
const b=project([],{spks:['A','C','C'],spkColor:{A:'#abc',C:'#333'}});
console.log(JSON.stringify(P.mergeProjects(a,b)));
""")
    assert result["project"]["spks"] == ["B", "A", "C"]
    assert result["project"]["spkColor"] == {"A": "#111", "B": "#222", "C": "#333"}
    assert result["project"]["uid"] == 40


def test_touching_intervals_different_channels_and_incoming_own_overlaps_are_not_cross_file_conflicts():
    result = run_js("""
const a=project([cue(1,0,2)]);
const b=project([],{state:{A1:[cue(2,2,4,'touch'),cue(3,3,5,'internal overlap')],C1:[cue(4,0,2)]},uid:5});
console.log(JSON.stringify(P.mergeProjects(a,b)));
""")
    assert result["stats"] == {"added": 3, "duplicates": 0, "conflicts": 0}
    assert len(result["project"]["state"]["C1"]) == 1


def test_source_version_invalid_content_and_dangling_or_cyclic_references_reject_without_mutation():
    result = run_js("""
const a=project([cue(1,0,2,'keep')]),before=JSON.stringify(a),errors=[];
for(const mutate of [b=>b.recording_id='b'.repeat(64),b=>b.version=3,b=>b.version=6,
 b=>b.state.A1[0].st=5,b=>b.state.A1[0].end=0,b=>b.state.A1[0].repOf=99,
 b=>b.state.A1[0].repOf=1,b=>{b.state.A1=[cue(1,0,2,'a',{repOf:2}),cue(2,3,4,'b',{repOf:1})];b.uid=3}]){
 const b=project([cue(1,0,2)]);mutate(b);const previous=JSON.stringify(b);
 errors.push({error:errorOf(()=>P.mergeProjects(a,b)),unchanged:previous===JSON.stringify(b)});
}
console.log(JSON.stringify({errors,unchanged:before===JSON.stringify(a),invalidCurrent:errorOf(()=>P.mergeProjects({...a,uid:0},project()))}));
""")
    assert result["unchanged"] and result["invalidCurrent"]
    assert all(item["error"] and item["unchanged"] for item in result["errors"])
    assert "覆誦" in result["errors"][-1]["error"]


def test_existing_current_dangling_reference_and_all_custom_fields_remain_untouched():
    result = run_js("""
const a=project([cue(10,0,2,'keep',{repOf:777,custom:{flag:true,list:[1,2]}})],{uid:40});
const b=project([cue(1,3,4,'new')]),before=JSON.stringify(a.state.A1[0]),r=P.mergeProjects(a,b);
const same=before===JSON.stringify(r.project.state.A1[0]);r.project.state.A1[0].custom.list[0]=99;
console.log(JSON.stringify({same,detached:a.state.A1[0].custom.list[0]===1}));
""")
    assert result == {"same": True, "detached": True}


def test_excessive_conflict_pairs_fail_atomically_instead_of_allocating_unbounded_results():
    result = run_js("""
const a=project(Array.from({length:101},(_,i)=>cue(i+1,0,10,'current '+i)));
const b=project(Array.from({length:100},(_,i)=>cue(i+1,0,10,'incoming '+i)));
const before=JSON.stringify(a),error=errorOf(()=>P.mergeProjects(a,b));
console.log(JSON.stringify({error,unchanged:before===JSON.stringify(a)}));
""")
    assert "衝突過多" in result["error"] and result["unchanged"]


def test_v2_conversion_requires_explicit_calendar_day_and_preserves_synthetic_cues():
    result = run_js("""
const legacy={version:2,t0_utc_s:37193.45,state:{A1:[cue(1,95,99,'old progress')]},uid:2,
 spks:['A'],spkColor:{A:'#123456'},extra:{events:'old settings'}};
const before=JSON.stringify(legacy),r=P.migrateLegacyV2(legacy,hash,'2026-10-23');
console.log(JSON.stringify({r,unchanged:before===JSON.stringify(legacy),
 direct:errorOf(()=>P.validateImport(legacy,hash,{allowLegacy:true})),
 directMerge:errorOf(()=>P.mergeProjects(project(),legacy))}));
""")
    converted = result["r"]
    assert result["unchanged"] and result["direct"] and result["directMerge"]
    assert converted["version"] == 4 and converted["recording_id"] == "a" * 64
    assert converted["t0_utc"] == "2026-10-23T10:19:53.450Z"
    assert converted["state"]["A1"][0]["start"] == 95
    assert converted["state"]["A1"][0]["end"] == 99
    assert converted["migration"]["from_version"] == 2
    assert converted["migration"]["source_binding"] == "explicit_user_confirmation"
    assert converted["migration"]["confirmed_utc_date"] == "2026-10-23"
    assert converted["migration"]["original_t0_utc_s"] == 37193.45


def test_v2_calendar_validation_seconds_bounds_source_and_cue_validation_are_strict():
    result = run_js("""
const v2=()=>({version:2,t0_utc_s:0,state:{A1:[cue(1,0,1)]},uid:2});
const dates=['2026-02-29','2026-04-31','2026-13-01','2026-00-01','2026-01-00',
 '2026-1-01','2026-01-01T00:00:00Z','',undefined];
const dateErrors=dates.map(d=>errorOf(()=>P.migrateLegacyV2(v2(),hash,d)));
const secondErrors=[-1,86400,Infinity,NaN,'3600',null].map(s=>{
 const b=v2();b.t0_utc_s=s;return errorOf(()=>P.migrateLegacyV2(b,hash,'2026-10-23'));
});
const sourceErrors=[errorOf(()=>P.migrateLegacyV2(v2(),'invalid','2026-10-23')),
 errorOf(()=>P.migrateLegacyV2({...v2(),recording_id:'b'.repeat(64)},hash,'2026-10-23')),
 errorOf(()=>P.migrateLegacyV2({...v2(),version:3},hash,'2026-10-23')),
 errorOf(()=>P.migrateLegacyV2({...v2(),state:{A1:[cue(1,1,0)]}},hash,'2026-10-23'))];
const leap=P.migrateLegacyV2({...v2(),t0_utc_s:86399.999},hash,'2028-02-29');
console.log(JSON.stringify({dateErrors,secondErrors,sourceErrors,leap:leap.t0_utc}));
""")
    assert all(result["dateErrors"]) and all(result["secondErrors"]) and all(result["sourceErrors"])
    assert result["leap"] == "2028-02-29T23:59:59.999Z"


def test_merge_appends_migration_audit_without_changing_prior_history_or_repeating_it():
    result = run_js("""
const oldHistory={t0_utc:'2026-10-21T00:00:00.000Z',added:1,custom:{keep:true}};
const a=project([cue(10,0,2,'existing')],{import_history:[oldHistory],uid:30});
const v2={version:2,t0_utc_s:3600,state:{A1:[cue(1,-3600,-3598,'existing'),cue(2,-3599,-3597,'incoming')]},uid:3};
const incoming=P.migrateLegacyV2(v2,hash,'2026-10-22');
const r=P.mergeProjects(a,incoming),again=P.mergeProjects(r.project,incoming);
const before=JSON.stringify(a.import_history);r.project.import_history[0].custom.keep=false;
console.log(JSON.stringify({r,again,detached:before===JSON.stringify(a.import_history)}));
""")
    assert result["detached"]
    merged = result["r"]
    assert merged["stats"] == {"added": 1, "duplicates": 1, "conflicts": 1}
    history = result["again"]["project"]["import_history"]
    assert len(history) == 2 and history[0]["custom"]["keep"] is True
    assert history[1] == {
        "t0_utc": "2026-10-22T01:00:00.000Z", "timeShiftSeconds": 3600,
        "added": 1, "duplicates": 1, "conflicts": 1,
        "migration": merged["project"]["import_history"][1]["migration"],
    }
    assert history[1]["migration"]["original_t0_utc_s"] == 3600
    assert result["again"]["stats"] == {"added": 0, "duplicates": 2, "conflicts": 0}


def test_history_keeps_the_last_thousand_entries_and_an_invalid_one_rejects_atomically():
    result = run_js("""
const a=project([cue(1,0,2)],{import_history:Array.from({length:1000},(_,i)=>({batch:i}))});
const before=JSON.stringify(a),more=P.mergeProjects(a,project([cue(1,3,4,'new')])).project.import_history;
const same=P.mergeProjects(a,project([cue(9,0,2)]));
const invalid=[{},'history',[null],Array.from({length:1001},()=>({}))].map(h=>
 errorOf(()=>P.mergeProjects({...a,import_history:h},project())));
console.log(JSON.stringify({more:[more.length,more[0],more.at(-1).added],unchanged:before===JSON.stringify(a),same,invalid}));
""")
    # The oldest entry goes; a full history is no reason to refuse a merge.
    assert result["more"] == [1000, {"batch": 1}, 1] and result["unchanged"]
    assert all(result["invalid"])
    assert result["same"]["stats"] == {"added": 0, "duplicates": 1, "conflicts": 0}
    assert len(result["same"]["project"]["import_history"]) == 1000


def test_zero_duration_v2_requires_literal_opt_in_and_retains_text_ids_and_original_clock():
    result = run_js("""
const legacy={version:2,t0_utc_s:54000,state:{A1:[cue(8,95,95,'keep all words',{st:1})],
 A2:[cue(10,96.7,96.7,'second zero')],C1:[cue(12,100,101,'normal',{st:1})]},uid:13};
const before=JSON.stringify(legacy),denied=[undefined,{},false,{allowZeroDuration:1},{allowZeroDuration:'true'}]
 .map(options=>errorOf(()=>P.migrateLegacyV2(legacy,hash,'2026-10-23',options)));
const r=P.migrateLegacyV2(legacy,hash,'2026-10-23',{allowZeroDuration:true});
console.log(JSON.stringify({denied,r,unchanged:before===JSON.stringify(legacy)}));
""")
    assert all(result["denied"]) and result["unchanged"]
    project = result["r"]
    first = project["state"]["A1"][0]
    assert (first["id"], first["text"], first["start"], first["end"], first["st"]) == (8, "keep all words", 95, 95.1, 0)
    assert first["timing_review"] == {
        "reason": "legacy_zero_duration", "original_start": 95, "original_end": 95,
        "placeholder_seconds": 0.1, "origin_t0_utc": "2026-10-23T15:00:00.000Z",
    }
    assert project["migration"]["zero_duration_cues"] == {"count": 2, "ids": [8, 10]}
    assert project["state"]["C1"][0]["st"] == 1
    assert "timing_review" not in project["state"]["C1"][0]


def test_zero_duration_opt_in_does_not_accept_reversed_nonfinite_or_invalid_status():
    result = run_js("""
const errors=[];
for(const c of [cue(1,2,1),cue(1,NaN,NaN),cue(1,Infinity,Infinity),cue(1,3,3,'bad',{st:7}),
 cue(1,'3','3')]){
 const b={version:2,t0_utc_s:0,state:{A1:[c]},uid:2};
 errors.push(errorOf(()=>P.migrateLegacyV2(b,hash,'2026-10-23',{allowZeroDuration:true})));
}
console.log(JSON.stringify(errors));
""")
    assert all(result)


def test_timing_review_is_strict_and_cannot_claim_checked_or_other_status():
    result = run_js("""
const good=P.migrateLegacyV2({version:2,t0_utc_s:0,state:{A1:[cue(1,10,10)]},uid:2},hash,
 '2026-10-23',{allowZeroDuration:true}),errors=[];
const mutations=[c=>c.st=1,c=>c.st=2,c=>c.st=3,c=>c.timing_review=null,
 c=>c.timing_review.reason='other',c=>c.timing_review.placeholder_seconds=1,
 c=>c.timing_review.original_end=11,c=>c.timing_review.original_start='10',
 c=>c.timing_review.origin_t0_utc='2026-02-30T00:00:00.000Z',
 c=>delete c.timing_review.origin_t0_utc,c=>c.timing_review.extra=true,
 c=>c.end=12];
for(const mutate of mutations){const p=structuredClone(good);mutate(p.state.A1[0]);errors.push(errorOf(()=>P.createProject(p)));}
console.log(JSON.stringify({errors,good:P.createProject(good)}));
""")
    assert all(result["errors"])
    assert result["good"]["state"]["A1"][0]["st"] == 0


def test_merge_shifts_zero_duration_placeholder_but_preserves_origin_and_repeat_import_deduplicates():
    result = run_js("""
const a=project([cue(20,0,2,'current')]);
const legacy={version:2,t0_utc_s:3600,state:{A1:[cue(1,10,10,'zero',{st:1})]},uid:2};
const incoming=P.migrateLegacyV2(legacy,hash,'2026-10-22',{allowZeroDuration:true});
const first=P.mergeProjects(a,incoming),again=P.mergeProjects(first.project,incoming);
console.log(JSON.stringify({incoming,first,again}));
""")
    original = result["incoming"]["state"]["A1"][0]
    merged = result["first"]["project"]["state"]["A1"][-1]
    assert (merged["start"], merged["end"], merged["st"]) == (3610, 3610.1, 0)
    assert merged["timing_review"] == original["timing_review"]
    assert merged["timing_review"]["original_start"] == 10
    assert merged["timing_review"]["origin_t0_utc"] == "2026-10-22T01:00:00.000Z"
    assert result["again"]["stats"] == {"added": 0, "duplicates": 1, "conflicts": 0}
    assert result["again"]["project"] == result["first"]["project"]
    history = result["first"]["project"]["import_history"][0]
    assert history["migration"]["zero_duration_cues"] == {"count": 1, "ids": [1]}


def test_shifted_decimal_cue_matches_after_clock_roundtrip_but_real_edits_remain():
    result = run_js("""
const base=project([cue(1,1.2,3.4)]);
const early=project([],{t0_utc:'2026-10-21T23:59:00.000Z'});
const shifted=P.mergeProjects(early,base).project;
const duplicate=P.mergeProjects(base,shifted);
shifted.state.A1[0].start+=0.0001;
const edited=P.mergeProjects(base,shifted);
console.log(JSON.stringify([duplicate.stats,edited.stats]));
""")
    assert result == [{"added": 0, "duplicates": 1, "conflicts": 0},
                      {"added": 1, "duplicates": 0, "conflicts": 1}]


def test_duplicate_srt_sources_are_compact_but_load_as_original_cues():
    result = run_js("""
const source={file:'captions.srt',method:'export_receipt',srt_sha256:'b'.repeat(64),metadata:'x'.repeat(500)};
const entries=Array.from({length:36000},(_,i)=>cue(i+1,i,i+0.5,'test',{srt_source:source,srt_range:[i,i+0.5]}));
const data=project(entries), original=Buffer.byteLength(JSON.stringify(data));
const text=P.serializeProject(data), compact=JSON.parse(text);
const restored=P.validateImport(compact,hash);
const sample=restored.state.A1[35000];
console.log(JSON.stringify({original,compact:Buffer.byteLength(text),table:compact.srt_sources.length,
  count:restored.state.A1.length,same:JSON.stringify(source)===JSON.stringify(sample.srt_source),
  preserved:!!data.state.A1[0].srt_source,range:sample.srt_range,ref:'srt_source_ref' in sample}));
""")
    assert result["original"] > 20 * 1024 * 1024 and result["compact"] < 10 * 1024 * 1024
    assert result["table"] == 1 and result["count"] == 36000
    assert result["same"] and result["preserved"] and not result["ref"]
    assert result["range"] == [35000, 35000.5]


def test_large_multibyte_payload_rejected_before_file_open_or_overwrite():
    result = run_js("""
(async()=>{
 const text='字'.repeat(1000000), data=project(Array.from({length:23},(_,i)=>cue(i+1,i,i+1,text)));
 let writes=0, error;
 const handle={createWritable:async()=>{writes++;return {write:async()=>{},close:async()=>{}}}};
 try{await P.saveProject({data,handle});}catch(e){error=e.i18nKey;}
 console.log(JSON.stringify({error,writes,limit:P.MAX_PROJECT_BYTES}));
})();
""")
    assert result == {"error": "editor.projectTooLarge", "writes": 0, "limit": 64 * 1024 * 1024}


def test_source_references_and_repetitions_must_be_valid_before_serialization():
    result = run_js("""
const refs=[-1, 1, null, true, '0', 0.125].map(ref=>errorOf(()=>P.serializeProject(
 project([cue(1,0,1,'test',{srt_source_ref:ref})],{srt_sources:[{file:'synthetic'}]}))));
const invalid=errorOf(()=>P.serializeProject(project([cue(1,0,1,'test',{repOf:99})])));
const cycle=project([cue(1,0,1,'first',{repOf:2}),cue(2,1,2,'second',{repOf:1})]);
const circular=errorOf(()=>P.serializeProject(cycle));
const repaired=P.checkRepetitions(cycle.state,true),restored=P.validateImport(JSON.parse(P.serializeProject(cycle)),hash);
console.log(JSON.stringify({invalid,circular,refs,repaired,restored:restored.state.A1}));
""")
    assert all(result["refs"]) and result["invalid"] and result["circular"]
    assert result["repaired"] == 1 and [c["text"] for c in result["restored"]] == ["first", "second"]
    assert result["restored"][1]["repetition_review"] == {"previous_id": 1, "reason": "cycle"}


def test_adjacent_cues_do_not_conflict_due_to_clock_rebasing_noise():
    result = run_js("""
const current=project([cue(1, 0, 1.2, 'first')]);
const earlier=project([], {t0_utc:'2026-10-21T23:59:00.000Z'});
const rebased=P.mergeProjects(earlier,current).project;
const returned=P.mergeProjects(project([]),rebased).project;
const next=project([cue(1,1.2,2,'next')]);
const touching=P.mergeProjects(returned,next);
next.state.A1[0].start-=0.000001;
const overlapping=P.mergeProjects(returned,next);
console.log(JSON.stringify([touching.stats.conflicts,overlapping.stats.conflicts]));
""")
    assert result == [0, 1]


def test_merge_retains_first_matching_id_across_tied_starts_and_nested_extensions():
    result = run_js(r"""
const meta={x:1,a:[true,{'10':null,'1':'x'}]},a={srt_source:{title:'T',lang:'en'},srt_range:[1,2]};
const first=cue(7,1,2,'same',{...a,extra:meta});
const base=project([first,{...first,id:3},cue(8,1,2,'other',a)],{uid:11});
const duplicate={extra:{a:[true,{'1':'x','10':null}],x:1},srt_range:[1,2],srt_source_ref:0,
 ...cue(1,1.0000004,2,'same')};
const next=project([duplicate,
 {...duplicate,id:2,extra:JSON.stringify(meta)},
 {...duplicate,id:4,text:'new'},
 {...duplicate,id:5,text:'new'},
 {...duplicate,id:6,start:1.0000006},
 {...cue(9,1.0000001,2,'other'),srt_source_ref:0,srt_range:[1,2]},
 cue(10,2,3,'readback',{repOf:5})],{srt_sources:[{lang:'en',title:'T'}]});
const before=JSON.stringify([base,next]),r=P.mergeProjects(base,next);
console.log(JSON.stringify({untouched:before===JSON.stringify([base,next]),ids:r.idMap,stats:r.stats,
 duplicates:r.duplicates.map(d=>d.incomingId),parent:r.project.state.A1.find(c=>c.id===14).repOf}));
""")
    assert result == {
        "untouched": True, "ids": {"1": 7, "2": 11, "4": 12, "5": 12, "6": 13, "9": 8, "10": 14},
        "stats": {"added": 4, "duplicates": 3, "conflicts": 9},
        "duplicates": [1, 5, 9], "parent": 12,
    }


def test_merge_interns_repeated_sources_but_preserves_distinct_receipts():
    result = run_js("""
const metadata='x'.repeat(8192);
function compact(source) {
 return project(Array.from({length:256},(_,i)=>cue(i+1,i,i+1,'test',{srt_source_ref:0})),
                {srt_sources:[source]});
}
const a=compact({file:'one.srt',metadata}), b=compact({metadata,file:'one.srt'});
const stringify=JSON.stringify;
let repeats=0;
JSON.stringify=function(value,...args){
 if(value===metadata)repeats++;
 return stringify.call(this,value,...args);
};
const same=P.mergeProjects(a,b);
b.srt_sources[0].file='two.srt';
const different=P.mergeProjects(a,b);
console.log(stringify({repeats,same:same.stats,different:different.stats}));
""")
    assert result["same"] == {"added": 0, "duplicates": 256, "conflicts": 0}
    assert result["different"] == {"added": 256, "duplicates": 0, "conflicts": 256}
    assert result["repeats"] <= 8


def test_shared_receipt_table_is_written_as_version_5_so_older_releases_refuse_it():
    # Releases before 1.8.1 accept only version 4 and would keep srt_source_ref indexes without the table.
    result = run_js("""
const source={file:'captions.srt',srt_sha256:'b'.repeat(64)};
const shared=JSON.parse(P.serializeProject(project([cue(1,0,1,'a',{srt_source:source}),cue(2,1,2,'b',{srt_source:source})])));
const single=JSON.parse(P.serializeProject(project([cue(1,0,1,'a',{srt_source:source})])));
const plain=JSON.parse(P.serializeProject(project([cue(1,0,1,'a')])));
const restored=P.validateImport(shared,hash);
const early=project([cue(1,0,1,'a',{srt_source_ref:0}),cue(2,1,2,'b',{srt_source_ref:0})],{srt_sources:[source]});
const fromEarly=P.validateImport(early,hash);
const merged=P.mergeProjects(project([]),shared);
const future=errorOf(()=>P.validateImport({...shared,version:6},hash));
console.log(JSON.stringify({versions:[shared.version,single.version,plain.version],table:shared.srt_sources.length,
 restored:[restored.version,restored.state.A1.map(c=>c.srt_source.file)],
 early:fromEarly.state.A1.map(c=>c.srt_source.file),merged:merged.stats,
 mergedSources:merged.project.state.A1.map(c=>c.srt_source.file),future:!!future}));
""")
    assert result["versions"] == [5, 4, 4] and result["table"] == 1
    assert result["restored"] == [4, ["captions.srt", "captions.srt"]]
    # Version 4 files with a table, as written by 1.8.0, still open.
    assert result["early"] == ["captions.srt", "captions.srt"]
    assert result["merged"] == {"added": 2, "duplicates": 0, "conflicts": 0}
    assert result["mergedSources"] == ["captions.srt", "captions.srt"] and result["future"]


def test_channel_binding_wins_over_the_same_paths_and_old_marks_upgrade_only_for_the_original_case():
    result = run_js("""
const old='b'.repeat(64),now='c'.repeat(64),elsewhere='d'.repeat(64),d=project([cue(1,0,2)],{content_id:old});
d.extra.transcription_exports=[{recording_id:hash,content_id:old},{recording_id:hash,content_id:elsewhere},{recording_id:elsewhere,content_id:old}];
const opened=P.validateImport(d,hash,{contentId:now}),reloaded=JSON.parse(P.serializeProject(opened));
const allows=(data,id,contentId)=>{try{P.validateImport(data,id,{contentId});return true;}catch(_){return false;}};
const remapped={...reloaded,content_id:elsewhere};
let merged=false;try{P.mergeProjects(reloaded,remapped);merged=true;}catch(_){}
console.log(JSON.stringify({version:reloaded.content_id_version,own:reloaded.extra.transcription_exports.map(e=>[e.content_id[0],e.content_id_version||0]),
 oldUnchanged:d.content_id===old&&d.extra.transcription_exports[0].content_id===old,
 allowed:[allows(reloaded,elsewhere,now),allows(remapped,hash,now),allows(d,elsewhere,now),merged]}));
""")
    assert result == {"version": 2, "own": [["c", 2], ["d", 0], ["b", 0]], "oldUnchanged": True,
                      "allowed": [True, False, False, False]}


def test_a_case_file_opens_for_the_same_files_whatever_their_folder_is_called():
    result = run_js("""
const content='c'.repeat(64),named='b'.repeat(64),file=project([cue(1,0,2)],{recording_id:named,content_id:content,content_id_version:2}),{content_id,content_id_version,...older}=file;
const open=(data,options)=>{try{const p=P.validateImport(data,hash,options);return [p.recording_id===hash,p.content_id===content];}catch(e){return e.uiKey||e.key||e.message;}};
const merged=P.mergeProjects(project([cue(1,0,2)],{content_id:content,content_id_version:2}),file);
console.log(JSON.stringify({same:open(file,{contentId:content}),other:open(file,{contentId:'d'.repeat(64)}),older:open(older,{contentId:content}),
 byName:open(older,{contentId:content,keptAs:named}),saved:JSON.parse(P.serializeProject(file)).content_id===content,lines:merged.project.state.A1.length}));
""")
    assert result["same"] == result["byName"] == [True, True] and result["saved"] and result["lines"] == 1
    assert "已停止載入" in result["other"] and "存檔時" not in result["other"] and "存檔時的資料夾名稱" in result["older"]


def test_the_same_subtitles_read_in_twice_are_one_set_of_lines():
    result = run_js("""
const line=(id,more)=>cue(id,id*10,id*10+2,'line '+id,{srt_source:{file:'a.srt',srt_sha256:'e'.repeat(64),imported_at_utc:'2026-10-22T01:00:00Z',...more}});
const again={file:'a (1).srt',imported_at_utc:'2026-10-22T02:00:00Z',import_time_correction:{offset_s:5,basis:'synthetic'}};
const count=more=>P.mergeProjects(project([line(1),line(2)]),project([line(1,more),line(2,more)])).project.state.A1.length;
const waiting=t0=>({st:0,timing_review:{reason:'srt_zero_duration',original_start:10,original_end:10,placeholder_seconds:0.1,origin_t0_utc:t0},srt_source:{srt_sha256:'e'.repeat(64)}});
const none=t0=>{const c=cue(1,10,10.1,'no length',waiting(t0));return project([c]);};
const parts=more=>project([cue(1,10,14,'one two',{srt_parts:[1,2].map(n=>({text:'part '+n,srt_range:[n,n+1],srt_source:{file:'a.srt',srt_sha256:'e'.repeat(64),...more}}))})]);
const together=(a,b)=>P.mergeProjects(a,b).project.state.A1.length;
console.log(JSON.stringify([count({}),count(again),count({...again,srt_sha256:'f'.repeat(64)}),
 // Without a length, read in for another period; joined from two of them on each side; joined from another file.
 together(none('2026-01-01T00:00:00.000Z'),none('2026-01-01T00:01:00.000Z')),together(parts({}),parts(again)),together(parts({}),parts({...again,srt_sha256:'f'.repeat(64)}))]));
""")
    assert result == [2, 2, 4, 1, 1, 2]      # another subtitle file is another source


def test_the_sounds_a_case_file_lists_are_of_this_recording_under_another_folder_name():
    result = run_js("""
const content='c'.repeat(64),d=project([cue(1,1,2,'x')]);d.content_id=content;d.content_id_version=2;
d.extra.transcription_exports=[{recording_id:d.recording_id,audio_file:'a.wav'},{recording_id:'d'.repeat(64),audio_file:'b.wav'},{recording_id:'d'.repeat(64),content_id:'e'.repeat(64),audio_file:'c.wav'}];
const ids=(id,o)=>P.validateImport(d,id,o).extra.transcription_exports.map(e=>e.content_id?.[0]||'');
console.log(JSON.stringify([ids('b'.repeat(64),{contentId:content}),ids(d.recording_id),d.extra.transcription_exports.map(e=>e.content_id?.[0]||'')]));
""")
    assert result == [["c", "", "e"], ["", "", "e"], ["", "", "e"]]      # only its own, and the file that was read stays as it is
