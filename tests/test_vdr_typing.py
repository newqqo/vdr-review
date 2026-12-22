"""Typing what was just heard: a line gets the time of the speech, also when people talk at once. Invented sound, 4 values a second."""

from test_vdr_workbench import in_workbench

HELPERS = r"""
const sound=(ch,...ranges)=>{for(const [a,b] of ranges)ctx.ENV[ch].fill(180,a*4,b*4);};
// Play from one second to another as the audio element reports it, then stop to type.
async function listen(from,to){au.currentTime=from;await au.play();on(to);au.pause();await settle();}
function on(to){while(audioTime<to){audioTime=Math.min(to,audioTime+.25);audioEvent('timeupdate');}}
const alt=letter=>listeners.keydown({target:composer,key:letter,code:'Key'+letter.toUpperCase(),altKey:true,preventDefault(){},stopPropagation(){}});
const say=text=>{type(text);key();};
const round=v=>Math.round(v*100)/100;
const lines=(ch='A1')=>editor.state()[ch].map(c=>[c.text,round(c.start),round(c.end),c.ovl]);
"""
READY = "for(const ch in known)known[ch].fill(1);ctx.pending=()=>0;"


def typing(code):
    return in_workbench(HELPERS + "(async()=>{await settle();" + code + "})();", READY)


def test_lines_typed_after_listening_take_the_time_of_each_turn_and_undo_gives_it_back():
    result = typing(r"""
 sound('A1',[10,12],[13.5,14.5]);await listen(9,15);
 const shown=$('edcomposeTime').textContent;
 say('Hard to port');const first=lines();say('Hard to port, sir');const both=lines();
 $('edundo').onclick();const undone=lines();
 console.log(JSON.stringify({shown,first,both,undone,saved:JSON.parse(storage.get('bound-key')).state.A1.length}));
""")
    # The time is shown before anything is typed: the last turn heard.
    assert result["shown"] == "A1 · 08:00:13 → 08:00:14"
    assert result["first"] == [["Hard to port", 13.4, 14.65, False]]
    assert result["both"] == [["Hard to port", 9.9, 12.15, False], ["Hard to port, sir", 13.4, 14.65, False]]
    assert result["undone"] == result["first"] and result["saved"] == 1


def test_typing_on_after_more_speech_starts_with_that_speech():
    result = typing(r"""
 sound('A1',[10,12],[20,21]);await listen(9,12.5);say('Steady');
 await au.play();on(21.5);au.pause();say('Midships');
 // Nothing was said near here, so the line starts where the recording stands.
 au.currentTime=40;say('Quiet');
 console.log(JSON.stringify(lines()));
""")
    assert result == [["Steady", 9.9, 12.15, False], ["Midships", 19.9, 21.15, False], ["Quiet", 40, 42, False]]


def test_an_order_and_its_readback_spoken_at_once_share_one_time():
    result = typing(r"""
 sound('A1',[20,24]);await listen(19,24.5);
 type('Full astern');alt('r');const copied=composer.value;
 type('Full astern, sir');alt('c');const together=lines();
 key();const cues=editor.state().A1.map(c=>[c.id,c.repOf??null]);
 alt('c');const apart=lines();
 console.log(JSON.stringify({copied,together,cues,apart}));
""")
    assert result["copied"] == "Full astern"
    assert result["together"] == [["Full astern", 19.9, 24.15, True], ["Full astern, sir", 19.9, 24.15, True]]
    assert result["cues"][1][1] == result["cues"][0][0]
    assert [line[3] for line in result["apart"]] == [False, False]


def test_playing_puts_the_cursor_in_the_typing_box_but_not_out_of_a_field_in_use():
    result = typing(r"""
 const taken=[];composer.focus=()=>{taken.push(document.activeElement.tagName);};
 document.activeElement={tagName:'BUTTON'};await au.play();au.pause();
 document.activeElement={tagName:'TEXTAREA'};await au.play();au.pause();
 document.activeElement={tagName:'INPUT',type:'text'};await au.play();au.pause();
 document.activeElement={tagName:'INPUT',type:'range'};await au.play();
 console.log(JSON.stringify(taken));
""")
    assert result == ["BUTTON", "INPUT"]


def test_space_in_the_empty_typing_box_plays_and_pauses_and_is_text_otherwise():
    result = typing(r"""
 const states=[],press=()=>{const e=key({key:' '});states.push([au.paused,e.prevented,composer.value]);};
 press();press();type('\u3000');states.push([au.paused,null,composer.value]);
 au.pause();type('Slow');press();
 console.log(JSON.stringify({states,count:editor.state().A1.length}));
""")
    assert result["states"] == [[False, True, ""], [True, True, ""], [False, None, ""], [True, False, "Slow"]]
    assert result["count"] == 1


def test_no_mark_unless_it_is_set_and_it_can_be_set_on_the_line_just_noted():
    result = typing(r"""
 sound('A1',[10,12]);await listen(9,13);say('Pilot on board');const st=()=>editor.state().A1[0].st,seen=[st()];
 alt('h');seen.push(st());alt('h');seen.push(st());
 console.log(JSON.stringify({seen,next:$('nextReview').hidden}));
""")
    assert result == {"seen": [0, 2, 0], "next": True}
