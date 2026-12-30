"""Typing what was just heard: a line gets the time of the speech, also when people talk at once or several channels
are heard together. Invented sound, 4 values a second."""

import re

from test_vdr_workbench import in_workbench

HELPERS = r"""
// The loudness of a voice changes all the time.
const sound=(ch,...ranges)=>{for(const [a,b] of ranges)for(let k=a*4;k<b*4;k++)ctx.ENV[ch][k]=k%2?180:140;};
// Play from one second to another as the audio element reports it, then stop to type.
async function listen(from,to){au.currentTime=from;await au.play();on(to);au.pause();await settle();}
function on(to){while(audioTime<to){audioTime=Math.min(to,audioTime+.25);audioEvent('timeupdate');}}
// The buttons above the typing box, and a speaker picked from the menu one of them opens.
const press=id=>$(id).onclick();
const pickSpeaker=v=>{$('edcSpeaker').getBoundingClientRect=()=>({left:0,top:0,right:60,bottom:20});press('edcSpeaker');
 $('edRowMenu').events.click({target:{closest:()=>({dataset:{v}})}});};
const say=text=>{type(text);key();};
const round=v=>Math.round(v*100)/100;
const lines=(ch='A1')=>editor.state()[ch].map(c=>[c.text,round(c.start),round(c.end),c.ovl]);
// Channels heard with the chosen one, as the sound box sets them.
const hear=(...extra)=>{au.mix={extra};audioEvent('mixchange');};
// The channel button above the typing box.
const onto=ch=>$('edcomposeCh').events.click({target:{closest:()=>({dataset:{ch}})}});
const list=()=>$('edlist').children.map(r=>[r.dataset.ch,editor.listed().find(c=>c.id===+r.dataset.id).text]);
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
    assert result["shown"] == "記在 08:00:13 → 08:00:14"
    # Alone it may be either turn, so it has both; the next line leaves it the first one.
    assert result["first"] == [["Hard to port", 9.9, 14.65, False]]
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


def test_going_back_and_typing_before_the_words_come_again_gives_the_line_those_words():
    result = typing(r"""
 const back=async(text,go,from,to)=>{sound('A1',[from+10,from+12],[from+20,from+21]);await listen(from+9,from+21.5);go();await settle();if(to){await au.play();on(to);}say(text);au.pause();
  return lines().find(c=>c[0]===text).slice(1,3).map(t=>round(t-from));};
 const got={};
 got.jump=await back('jump',()=>{au.currentTime=18},0,19);
 got.step=await back('step',()=>editor.nudge(-3.5),25,44);
 got.stopped=await back('stopped',()=>editor.nudge(-3.5),50);
 console.log(JSON.stringify(got));
""")
    assert result == {"jump": [19.9, 21.15], "step": [19.9, 21.15], "stopped": [19.9, 21.15]}


def test_going_back_over_two_turns_types_both_and_speech_not_heard_yet_is_never_guessed():
    result = typing(r"""
 sound('A1',[10,12],[20,21],[60,64],[80,82]);await listen(9,21.5);editor.nudge(-13.5);
 const shown=$('edcomposeTime').textContent;
 await au.play();on(9);say('Steady');on(19);say('Midships');au.pause();const both=lines();
 // The same words once more: the same time.
 au.currentTime=18;await settle();await au.play();on(19);say('Midships, sir');au.pause();const again=lines()[2];
 // Back into the middle of what was said: all of it.
 await listen(59,64.5);editor.nudge(-2.5);say('Two five nine');const middle=lines().at(-1);
 // Never heard: where the typing began.
 await listen(66,67);au.currentTime=78;await settle();await au.play();on(79);say('Early');au.pause();
 console.log(JSON.stringify({shown,both,again,middle,early:lines().at(-1)}));
""")
    assert result["shown"] == "記在 08:00:09 → 08:00:12"
    assert result["both"] == [["Steady", 9.9, 12.15, False], ["Midships", 19.9, 21.15, False]]
    assert result["again"][1:3] == [19.9, 21.15] and result["middle"][1:3] == [59.9, 64.15]
    assert result["early"] == ["Early", 79, 81, False]


def test_after_going_back_what_was_played_since_is_what_is_typed():
    """Each a recording of its own: what was heard before going back is meant only while nothing has been heard since."""
    start = "sound('A1',[10,12],[20,21]);await listen(9,21.5);au.currentTime=9;await settle();await au.play();on(12.5);au.pause();"
    lines = "console.log(JSON.stringify(lines()));"
    # Speech before the part heard, played now for the first time.
    assert typing("sound('A1',[20.5,22],[31,33]);await listen(30,35);await listen(20,22.5);say('Hard port');" + lines) == [["Hard port", 20.4, 22.15, False]]
    # The first of two, played again; then a step or the skipping of silence went on to just before the second.
    assert typing(start + "editor.nudge(3);say('Hard port');" + lines) == [["Hard port", 9.9, 12.15, False]]
    # Beeps heard again.
    assert typing("const tones=new Uint8Array(960);ctx.tones=ch=>ch==='A1'?tones:null;sound('A1',[10,13],[15,16]);tones.fill(159,40,52);"
                  "await listen(9,21.5);await listen(9,13.5);say('(alarm)');" + lines) == [["(alarm)", 9.9, 13.15, False]]
    # Another line for one that has been typed and played again, and that one again with Repeat.
    typed = "sound('A1',[10,12],[20,21]);await listen(9,12.5);say('Steady');await au.play();on(21.5);au.pause();await listen(9,12.5);"
    assert typing(typed + "say('Aye');" + lines) == [["Steady", 9.9, 12.15, False], ["Aye", 9.9, 12.15, False]]
    assert typing(typed + "press('edcRepeat');await settle();console.log(JSON.stringify(Math.round(audioTime*10)/10));") == 9.6
    # A step forward leaves speech out: that has not been heard.
    assert typing("sound('A1',[10,11],[13,14.5]);await listen(9,12);editor.nudge(3);await au.play();on(16);au.pause();editor.nudge(-3.5);say('Hard port');" + lines) == [["Hard port", 9.9, 11.15, False]]
    # Heard only in part before: all of it.
    assert typing("sound('A1',[20,23],[24,25]);await listen(18,21.5);editor.nudge(-3);await au.play();on(19);type('Hard');on(23.5);type('Hard to port');key();" + lines) == [["Hard to port", 19.9, 23.15, False]]
    # Speech some way ahead that has its line already is not typed once more.
    assert typing("sound('A1',[10,12],[20,21]);await listen(9,21.5);say('Midships');au.currentTime=13;await settle();say('Nothing here');" + lines) == [["Nothing here", 13, 15, False], ["Midships", 19.9, 21.15, False]]


def test_lines_typed_for_a_part_heard_again_stay_in_it_when_more_was_heard_before():
    sounds = "sound('A1',[10,11.25],[11.5,12],[16,18],[20,24]);await listen(9,30);"
    again = sounds + "await listen(9.5,12.6);say('Hard starboard, dead slow ahead');"
    lines = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    first, second, later = [9.9, 11.38], [11.4, 12.15], [15.9, 18.15]
    assert typing(again + "say('Thank you');" + lines) == [first, second]
    # Two lines for two phrases leave nothing over: the third is what came next the time before.
    assert typing(again + "say('Thank you');say('Two five nine');" + lines) == [first, second, later]
    # The first one typed while it was still playing, and stopped right after.
    assert typing(sounds + "au.currentTime=9.5;await settle();await au.play();on(12.2);say('Hard starboard');on(13);au.pause();say('Thank you');" + lines) == [first, second]
    # What is shown before the second is typed: a guess within the part, as for one heard for the first time.
    assert typing(again + "console.log(JSON.stringify($('edcomposeTime').textContent));") == "記在 08:00:10 → 08:00:12"
    # A step to the next speech, listening on, and typing from memory with nothing played: the speech that comes next.
    assert typing(again + "editor.nudge(3);say('Two five nine');" + lines)[1] == later
    assert typing(again + "await au.play();on(18.5);au.pause();say('Two five nine');" + lines)[1] == later
    assert typing(again + "await au.play();on(15);say('Two five nine');" + lines)[1] == later
    assert typing(sounds + "au.currentTime=9;await settle();say('Hard starboard, thank you');say('Two five nine');" + lines)[1] == later


def test_a_line_after_a_part_heard_again_is_not_put_where_nothing_was_heard():
    lines = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    first, later = [9.9, 12.15], [15.9, 18.15]
    # One sentence heard again and typed, the next one typed from memory.
    again = "sound('A1',[10,12],[16,18],[20,24]);await listen(9,30);await listen(9.5,12.6);"
    assert typing(again + "say('Hard starboard twenty');say('Two five nine');" + lines) == [first, later]
    # A step with the line still open, back over it or on into the silence, before Enter.
    assert typing("sound('A1',[10,12]);await listen(9,12.6);type('Hard starboard twenty');editor.nudge(-3);key();say('Aye sir');" + lines) == [first, first]
    assert typing(again + "type('Hard starboard twenty');editor.nudge(3);key();say('Two five nine');" + lines) == [first, later]
    # Listening went on to the next sentence, and back to where the line was finished.
    assert typing("sound('A1',[10,12],[13,15],[20,24]);await listen(9.5,12.6);say('Hard starboard twenty');await au.play();on(15.6);au.pause();editor.nudge(-3);say('Two five nine');" + lines) == [first, [12.9, 15.15]]


def test_after_changing_the_channel_a_line_is_about_what_was_just_heard():
    go = "const go=ch=>{sel.value=ch;sel.events.change();};"
    both = go + "sound('A1',[10,12],[16,18]);sound('C1',[10.5,12],[16,18]);"
    lines = "console.log(JSON.stringify([lines(),lines('C1')].map(l=>l.map(c=>c.slice(1,3)))));"
    # Changed and back; heard again on the other channel, and back; typed for the other channel, at the time of its own sound.
    assert typing(both + "await listen(9,12.6);go('C1');go('A1');say('Hard starboard twenty');" + lines) == [[[9.9, 12.15]], []]
    assert typing(both + "await listen(9,12.6);go('C1');await listen(9.5,12.6);go('A1');say('Hard starboard twenty');" + lines) == [[[9.9, 12.15]], []]
    assert typing(both + "await listen(9,12.6);go('C1');say('Hard starboard twenty');" + lines) == [[], [[10.4, 12.15]]]
    # What is said after the change comes first; a line typed already leaves the answer on the other channel.
    assert typing(both + "await listen(9,12.6);go('C1');await au.play();on(18.5);au.pause();say('Midships');" + lines) == [[], [[15.9, 18.15]]]
    assert typing(go + "sound('A1',[10,12]);sound('C1',[10,12],[12.5,14]);await listen(9,14.5);say('Hard starboard');go('C1');say('Starboard, sir');" + lines) == [[[9.9, 12.15]], [[12.4, 14.15]]]
    # Changed and back between two lines for one part: as if the channel had not been left.
    assert typing(go + "sound('A1',[10,11.25],[11.5,12]);await listen(9,12.6);say('Hard starboard');go('C1');go('A1');say('Thank you');" + lines) == [[[9.9, 11.38], [11.4, 12.15]], []]
    # A jump, or speech too long ago: where playback stands.
    assert typing(both + "await listen(9,12.6);go('C1');au.currentTime=30;await settle();go('A1');say('Quiet');" + lines) == [[[30, 32]], []]
    assert typing(both + "await listen(9,12.6);go('C1');await au.play();on(15.5);au.pause();go('A1');say('Quiet');" + lines)[0] == [[9.9, 12.15]]
    assert typing(go + "sound('A1',[10,12]);sound('C1',[10,12]);await listen(9,20);go('C1');say('Quiet');" + lines) == [[], [[20, 22]]]
    # Typed on the other channel meanwhile: the next line is about what comes after that.
    assert typing(go + "sound('A1',[10,12],[12.75,13.5]);sound('C1',[10,12]);await listen(9,12.25);go('C1');say('Hard starboard twenty');"
                  "go('A1');await au.play();on(14);au.pause();say('Starboard twenty, sir');" + lines) == [[[12.65, 13.65]], [[9.9, 12.15]]]
    # Back and forth before typing, and a step back that was not played.
    assert typing(both + "await listen(9,12.6);go('C1');go('A1');go('C1');say('Hard starboard twenty');" + lines) == [[], [[10.4, 12.15]]]
    assert typing(both + "await listen(9,12.6);go('C1');editor.nudge(-3);say('Hard starboard twenty');" + lines) == [[], [[10.4, 12.15]]]


def test_listening_time_follows_the_heard_channels_speed_and_loaded_audio():
    result = typing("""
const read=()=>$('skipEstimate').hidden?null:$('skipTime').textContent;
sound('A1',[10,15]);sound('C1',[20,25]);known.A1.fill(0,60*4);
editor.refreshMedia();const one=read();
hear('C1');const both=read();
au.playbackRate=2;audioEvent('ratechange');const faster=read();
// Even a gap filled with zero samples is missing audio, not silence.
ctx.gaps=ch=>ch==='C1'?[[19,30]]:[];editor.refreshMedia();const before=read();
au.currentTime=20;const missing=read();
au.currentTime=0;ctx.gaps=()=>[];known.A1.fill(1);editor.refreshMedia();
console.log(JSON.stringify({one,both,faster,before,missing,full:read()}));
""")
    assert result == {"one": "接下來 01:00 約聽 00:06", "both": "接下來 01:00 約聽 00:12",
                      "faster": "接下來 01:00 約聽 00:06", "before": "接下來 00:19 約聽 00:03",
                      "missing": None, "full": "剩下 10:00 約聽 00:06"}


def test_stopping_after_each_part_a_step_back_inside_one_leaves_its_line_the_whole_part():
    part = "$('playMode').onchange({target:{value:'parts'}});const part=async()=>{await au.play();await settle();for(let i=0;i<100&&!au.paused;i++){on(audioTime+.25);await settle();}};"
    code = part + "sound('A1',[34,38],[42.25,47.5],[52,54]);au.currentTime=33;await settle();await part();say('Number nine, number five calling');await part();"
    show = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    first, second = [33.9, 38.15], [42.15, 47.65]
    assert typing(code + "say('Number five, go ahead');" + show) == [first, second]
    assert typing(code + "editor.nudge(-3);say('Number five, go ahead');" + show) == [first, second]
    # Another line for it shares it, and does not go on to the next part.
    assert typing(code + "say('Number five, go ahead');editor.nudge(-3);say('Number nine, go ahead');" + show) == [first, [42.15, 45.25], [45.25, 47.65]]


def test_a_jump_to_where_a_step_had_led_is_a_new_start():
    show = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    # Stepped over the first words, listened on, then back by a click at the very place the step had led to.
    back = "sound('A1',[3.75,4.75],[7,8.75],[13.5,14.5],[16,17.5]);au.currentTime=3;await settle();editor.nudge(3);await au.play();on(27.5);au.pause();await listen(6,10);say('Half astern');"
    assert typing(back + show) == [[6.9, 8.9]]
    # The readback was said in the same run of sound, not in what was heard further on the time before.
    assert typing(back + "press('edcReadback');key();" + show) == [[6.9, 7.9], [7.9, 8.9]]
    # Back by steps: what was stepped over without being played was not heard.
    steps = "sound('A1',[3.75,4.75],[7,8.75]);au.currentTime=3;await settle();editor.nudge(3);await au.play();on(12);au.pause();editor.nudge(-3);editor.nudge(-3);await au.play();on(10);au.pause();"
    assert typing(steps + "say('Half astern');say('Half astern');" + show) == [[6.9, 7.9], [7.9, 8.9]]


def test_speech_just_played_comes_before_what_was_heard_further_on():
    show = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    heard = "sound('A1',[10,11.25],[24.25,26.75]);await listen(0,43);await listen(9.25,15.25);"
    assert typing(heard + "editor.nudge(-3);say('Midships');" + show) == [[9.9, 11.4]]
    # With a line for it, the next one typed from memory goes on to the later speech.
    assert typing(heard + "say('Midships');editor.nudge(-3);say('Two five nine');" + show) == [[9.9, 11.4], [24.15, 26.9]]


def test_a_line_added_for_the_speech_before_the_last_line_gets_its_own_time():
    show = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    code = "sound('A1',[13,14],[15,16],[20,21]);await listen(14.5,16.5);say('Steady');"
    assert typing(code + "editor.nudge(-4);await au.play();on(14.25);au.pause();say('Midships');" + show) == [[12.9, 14.15], [14.9, 16.15]]
    # Played through to its end, the next line is a second one for the same speech.
    assert typing(code + "editor.nudge(-3);await au.play();on(16.5);au.pause();say('Steady');" + show) == [[14.9, 15.5], [15.5, 16.15]]
    # A line typed while playing keeps its end when one is typed further back.
    live = "sound('A1',[12.25,12.75],[13.5,14.25],[15,16]);au.currentTime=14.5;await settle();await au.play();on(16.25);say('Steady');au.pause();"
    assert typing(live + "editor.nudge(-4);await au.play();on(14.5);say('Aye');au.pause();" + show) == [[13.4, 14.4], [14.9, 16.15]]


def test_a_line_moved_after_a_step_back_keeps_to_what_was_heard_when_it_was_typed():
    result = typing(r"""
 hear('A2');sound('A2',[10,12],[20,21]);await listen(9,12.5);type('Steady');await au.play();on(21.5);au.pause();editor.nudge(-3.5);
 onto('A2');key();console.log(JSON.stringify([lines(),lines('A2')]));
""")
    assert result == [[], [["Steady", 9.9, 12.15, False]]]


def test_words_after_the_beeps_of_an_alarm_do_not_get_the_time_of_the_beeps():
    result = typing(r"""
 const tones=new Uint8Array(960);ctx.tones=ch=>ch==='A1'?tones:null;
 // Four values a second here: beeps from 10 to 14 s, then two words.
 sound('A1',[10,14],[15,16]);tones.fill(159,40,56);await listen(9,17);
 const shown=$('edcomposeTime').textContent;say('Rudder is midships now, sir');const words=lines();
 // Nothing but beeps: the line is about them.
 sound('A1',[40,44]);tones.fill(159,160,176);await listen(39,45);say('(alarm)');
 console.log(JSON.stringify({shown,words,alarm:lines()[1]}));
""")
    assert result["shown"] == "記在 08:00:14 → 08:00:16"
    assert result["words"] == [["Rudder is midships now, sir", 14.9, 16.15, False]]
    assert result["alarm"] == ["(alarm)", 39.9, 44.15, False]


def test_the_mark_buttons_say_which_lines_they_have_marked():
    result = typing(r"""
 hear('A2');sound('A1',[10,12]);sound('A2',[12.5,14]);await listen(9,14.5);
 say('Full ahead');onto('A2');type('Stop engine');const typed=$('edcUnclear').title;key();
 const after=$('edcUnclear').title;
 press('edcOverlap');const both=$('edsave').textContent;press('edcOverlap');const off=$('edsave').textContent;
 press('edcUnclear');const one=$('edsave').textContent;
 console.log(JSON.stringify({typed,after,both,off,one}));
""")
    # While a line is typed the buttons are about that one; with the box empty the hint names the line.
    assert result["typed"] == "標注或取消" and result["after"] == "標注或取消：08:00:12 Stop engine"
    assert result["both"] == "已標「疊話」：08:00:09 Full ahead、08:00:12 Stop engine"
    assert result["off"] == "已取消「疊話」：08:00:09 Full ahead、08:00:12 Stop engine"
    assert result["one"] == "已標「聽不清楚」：08:00:12 Stop engine"


def test_a_question_typed_alone_after_the_answer_or_a_long_silence_has_its_own_sound():
    result = typing(r"""
 const heard={};
 sound('A1',[10,12],[13,18]);await listen(9,18.5);say('Which berth?');heard.question=lines();say('The south side of the coal berth, please');heard.answer=lines();
 // Waiting to be sure that nothing more is said.
 sound('A1',[50,54],[54.5,56]);await listen(49,70);say('Keep close to the bank and watch the tanker leaving');say('Thank you, all received');heard.waited=lines().slice(2);
 // Set to the same place again, still for what was heard there.
 sound('A1',[80,82]);await listen(79,83);au.currentTime=83;say('Stand by');heard.again=lines().slice(4);
 // Listening on for long after a line, the next one is for no speech.
 await au.play();on(95);au.pause();say('Quiet');heard.quiet=lines().slice(5);
 console.log(JSON.stringify(heard));
""")
    # From where the question begins; once the answer is typed, each has its own.
    assert [line[1:3] for line in result["question"]] == [[9.9, 18.15]]
    assert [line[1:3] for line in result["answer"]] == [[9.9, 12.15], [12.9, 18.15]]
    assert [line[1:3] for line in result["waited"]] == [[49.9, 54.15], [54.4, 56.15]]
    assert result["again"] == [["Stand by", 79.9, 82.15, False]]
    assert result["quiet"] == [["Quiet", 95, 97, False]]


def test_what_sounds_on_the_channel_changed_to_comes_before_the_speech_on_the_other():
    go = "const go=ch=>{sel.value=ch;sel.events.change();};const faint=(ch,a,b)=>{for(let k=a*4;k<b*4;k++)ctx.ENV[ch][k]=k%2?44:38;};"
    lines = "console.log(JSON.stringify([lines(),lines('C1')].map(l=>l.map(c=>c.slice(1,3)))));"
    # A faint answer, also with the order typed already.
    faint = go + "sound('A1',[10,12]);faint('C1',13,14);await listen(9,12.5);"
    assert typing(faint + "go('C1');await au.play();on(14.5);au.pause();say('Aye');" + lines) == [[], [[12.9, 14.15]]]
    assert typing(faint + "say('Hard to starboard');go('C1');await au.play();on(14.5);au.pause();say('Aye');" + lines) == [[[9.9, 12.15]], [[12.9, 14.15]]]
    # Stepped back on the new channel: its speech from the beginning, and an earlier call as well.
    whole = go + "sound('A1',[10,12]);sound('C1',[11,14]);await listen(9,14.5);say('Dead slow');go('C1');editor.nudge(-3);editor.nudge(-3);"
    assert typing(whole + "await au.play();on(14.5);au.pause();say('Dead slow ahead, sir');" + lines) == [[[9.9, 12.15]], [[10.9, 14.15]]]
    early = go + "sound('A1',[12,14]);sound('C1',[6,8],[12,14]);await listen(11,14.5);say('Half astern');go('C1');editor.nudge(-10);"
    assert typing(early + "await au.play();on(14.5);au.pause();say('Half astern');say('Half astern');" + lines) == [[[11.9, 14.15]], [[5.9, 8.15], [11.9, 14.15]]]


def test_a_readback_typed_after_a_step_back_stays_with_its_line():
    show = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    again = "say('Half astern');editor.nudge(-3);press('edcReadback');key();"
    assert typing("sound('A1',[10,12]);await listen(9,12.5);" + again + show) == [[9.9, 12.15], [9.9, 12.15]]
    # Never the next call, heard the time before.
    assert typing("sound('A1',[10,12],[16,18]);await listen(9,18.5);await listen(9,12.5);" + again + show) == [[9.9, 11], [11, 12.15]]


def test_a_line_too_short_for_what_was_heard_ends_before_one_typed_after_a_step_back():
    show = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    # A question, its answer a second later and one more sentence, all heard before the question is typed.
    heard = "sound('A1',[13.5,14.5],[15.75,18.25],[18.75,20.25]);await listen(12,20.5);say('船長，要停車嗎？');"
    assert typing(heard + "editor.nudge(-3);say('要停車，馬上停車。');" + show) == [[13.4, 14.65], [15.65, 18.4]]
    # Both short: the step back lands before the question, and the two share what was heard by their length.
    short = "sound('A1',[10.5,11.5],[12,12.75]);await listen(8,13);say('Stop?');editor.nudge(-3);say('Yes');"
    assert typing(short + show) == [[10.4, 11.65], [11.9, 12.9]]
    # A line as long as its speech keeps it: the next one is another voice.
    whole = "sound('A1',[10,12],[12.5,14.5]);await listen(9,14.75);say('Hard to starboard, then midships and steady');editor.nudge(-3);"
    assert typing(whole + "say('Hard to starboard, then midships and steady');" + show) == [[9.9, 14.65], [9.9, 14.65]]
    # One set by hand stays as it was set.
    moved = "const c=editor.state().A1[0];c.start=13;c.end=16;editor.nudge(-3);"
    assert typing(heard + moved + "say('要停車，馬上停車。');" + show)[0] == [13, 16]
    # One word said at the same time as a line leaves that line whole.
    full = "sound('A1',[10,12],[12.5,14.5]);await listen(9,14.75);say('Hard to starboard, then midships and steady');"
    assert typing(full + "say('Yes');press('edcOverlap');editor.nudge(-3);say('Slowly');" + show) == [[9.9, 12.15], [9.9, 14.65], [9.9, 14.65]]
    # A short remark for all that was heard: the sentence after the place gone back to has its own time.
    remark = "sound('A1',[10,12],[12.5,14.5],[15,17],[17.75,19.75]);await listen(9,20.25);say('(unclear)');editor.nudge(-3);"
    assert typing(remark + "say('Stop her now please');" + show) == [[9.9, 17.15], [17.65, 19.9]]
    # Said at the same time after all: the line before gets its time back.
    voice = "sound('A1',[10,11.25],[11.75,13],[13.5,14.75]);await listen(9,15.25);say('Slowly');editor.nudge(-3);say('Yes');"
    assert typing(voice + show) == [[9.9, 11.4], [11.65, 13.15]]
    assert typing(voice + "press('edcOverlap');" + show) == [[9.9, 14.9], [11.65, 13.15]]


def test_a_line_typed_after_going_back_leaves_out_speech_that_was_only_beginning():
    show = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    sound = "sound('A1',[13.5,14.5],[15.75,18.5]);"
    # Stopped a moment after the answer began: the question alone, as the box showed it.
    assert typing(sound + "await listen(12,16.1);editor.nudge(-3);say('好像要停車了嗎');" + show) == [[13.4, 14.65]]
    # Gone back to before the question, and then played on through the answer: it is what is left of that speech.
    more = "await listen(12,17.5);editor.nudge(-3);editor.nudge(-3);say('好像要停車了嗎');await au.play();on(17.5);au.pause();await settle();say('有看到，有看到。');"
    assert typing(sound + more + show) == [[13.4, 14.65], [15.65, 18.65]]
    # Heard on into the second part of a sentence: all of it.
    assert typing(sound + "await listen(12,17);editor.nudge(-3);say('請船長現在馬上把主機停下來好不好');" + show) == [[13.4, 18.65]]


def test_lines_typed_one_after_another_after_going_back_share_all_the_speech_there():
    show = "console.log(JSON.stringify(lines().map(c=>c.slice(0,3))));"
    # An order, a short answer, and the next order that had only just begun, or stopped before it.
    sound = "sound('A1',[10,12.25],[12.75,13.25],[13.75,15.75]);"
    more = "editor.nudge(-3);editor.nudge(-3);say('先把纜繩收緊再放鬆');say('好');await au.play();on(16);au.pause();await settle();say('然後請他們到船頭去');"
    assert typing(sound + "await listen(9,14.25);" + more + show) == [["先把纜繩收緊再放鬆", 9.9, 12.4], ["好", 12.65, 13.4], ["然後請他們到船頭去", 13.65, 15.9]]
    assert typing(sound + "await listen(9,13.5);" + more + show) == [["先把纜繩收緊再放鬆", 9.9, 12.4], ["好", 12.65, 13.4], ["然後請他們到船頭去", 13.65, 15.9]]
    # An order and the readback that had just begun, both typed.
    begun = "sound('A1',[10,11.75],[12.25,13.5]);await listen(9,12.75);editor.nudge(-3);"
    assert typing(begun + "say('先把纜繩收緊再放鬆');say('收緊再放鬆');" + show) == [["先把纜繩收緊再放鬆", 9.9, 11.9], ["收緊再放鬆", 12.15, 13.65]]
    # The first line took two sentences until its length and that of the others were known.
    three = "await listen(9,16);for(let i=0;i<3;i++)editor.nudge(-3);say('先把纜繩收緊再放鬆');say('知道了');say('然後請他們到船頭去');"
    other = "sound('A1',[10,11.5],[12,13],[13.75,15.75]);"
    assert typing(other + three + show) == [["先把纜繩收緊再放鬆", 9.9, 11.65], ["知道了", 11.9, 13.15], ["然後請他們到船頭去", 13.65, 15.9]]
    # Taken back, the lines before have their times of then.
    assert typing(other + three + "$('edundo').onclick();" + show) == [["先把纜繩收緊再放鬆", 9.9, 13.15], ["知道了", 13.65, 15.9]]
    # Each typed just before its speech comes, with the sound running: a line whose speech has gone by keeps it.
    each = "await listen(9,26);au.currentTime=9;await au.play();on(9.5);say('Full ahead please now');await au.play();on(19);say('Hard port');on(23);say('Midships');"
    assert typing("sound('A1',[10,12],[20,21],[24,25.5]);" + each + show) == [["Full ahead please now", 9.9, 12.15], ["Hard port", 19.9, 21.15], ["Midships", 23.9, 25.65]]


def test_one_sentence_of_a_part_heard_again_and_speech_after_a_typed_line():
    show = "console.log(JSON.stringify(lines().map(c=>c.slice(1,3))));"
    part = "$('playMode').onchange({target:{value:'parts'}});const part=async()=>{await au.play();await settle();for(let i=0;i<100&&!au.paused;i++){on(audioTime+.25);await settle();}};"
    code = part + "sound('A1',[10,12],[12.75,14.5],[15.25,17]);au.currentTime=9;await settle();await part();au.currentTime=9.75;await settle();await au.play();"
    assert typing(code + "on(12.25);au.pause();say('Half astern');" + show) == [[9.9, 12.15]]
    # Stopped in the middle of a sentence heard before: the whole of it.
    assert typing(code + "on(11);au.pause();say('Half astern');" + show) == [[9.9, 12.15]]
    # Played on through a line typed before: the next lines are about what comes after it.
    ahead = "sound('A1',[10,12],[16,18],[24,26],[33,35]);await listen(15,18.5);say('Half astern');editor.nudge(-10);await au.play();on(12.5);au.pause();say('Dead slow');"
    assert typing(ahead + "await au.play();on(35.5);au.pause();say('Half astern');say('Half astern');" + show) == [[9.9, 12.15], [15.9, 18.15], [23.9, 26.15], [32.9, 35.15]]


def test_an_answer_on_another_channel_does_not_begin_with_the_question_typed_before():
    result = typing(r"""
 // The microphone of the second channel hears both.
 sound('A1',[10,11]);sound('C1',[10,11],[11.5,13]);await listen(9,13.5);hear('C1');au.currentTime=9;await listen(9,13.5);
 say('How fast?');onto('C1');say('Two point eight astern');const parted=lines('C1');
 // Said at the same time: each line has the sound of its own channel.
 sound('A1',[30,32]);sound('C1',[30,32]);await listen(29,32.5);onto('A1');say('Hard to port');onto('C1');say('Full astern');
 console.log(JSON.stringify({parted,question:lines(),both:lines('C1').slice(1)}));
""")
    assert result["parted"] == [["Two point eight astern", 11.4, 13.15, False]]
    assert result["question"] == [["How fast?", 9.9, 11.15, False], ["Hard to port", 29.9, 32.15, False]]
    assert result["both"] == [["Full astern", 29.9, 32.15, False]]


def test_repeat_plays_the_sound_just_heard_over_and_over_while_it_is_typed():
    result = typing(r"""
 const tick=n=>{const at=[];for(let i=0;i<n;i++){audioTime+=.25;audioEvent('timeupdate');at.push(round(audioTime));}return at;};
 const on1=()=>$('edcRepeat').attrs['aria-pressed'];
 sound('A1',[10,12],[20,22]);au.currentTime=18;await au.play();on(23);
 press('edcRepeat');const start=round(audioTime),round1=tick(12);
 type('Mid');tick(12);type('Midships');tick(3);const open=composer.value;key();
 const state=[on1(),au.paused],noted=lines(),more=tick(12);
 press('edcRepeat');const off=on1(),after=tick(20);
 console.log(JSON.stringify({start,round1,open,state,noted,more,off,after,paused:au.paused}));
""")
    assert result["start"] == 19.6 and result["round1"][-2:] == [22.35, 19.6]
    # Going back to the start leaves the line being typed open, and the line gets the time of the whole piece.
    assert result["open"] == "Midships" and result["noted"] == [["Midships", 19.9, 22.15, False]]
    assert result["state"] == ["true", False] and max(result["more"]) < 22.5
    # Switched off, playback goes on.
    assert result["off"] == "false" and result["after"][-1] > 23 and not result["paused"]


def test_repeat_plays_the_time_written_beside_it():
    result = typing(r"""
 const choose=c=>$('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(c.id)}})}}),press=a=>$('edtool').events.click({target:{closest:()=>({dataset:{a}})}});
 sound('A1',[10,12],[20,22],[30,32]);await listen(9,12.5);say('first');await listen(12.5,22.5);say('secnd');await listen(22.5,33);say('third');
 // A line is deleted to type it anew: the box offers its time, not that of the last words heard.
 const c=editor.state().A1[1];choose(c);au.currentTime=c.start-.3;press('del');
 $('edcRepeat').onclick();
 console.log(JSON.stringify({shown:$('edcomposeTime').textContent,from:round(audioTime)}));
""")
    assert result == {"shown": "記在 08:00:19 → 08:00:22", "from": 19.6}


def test_an_order_and_its_readback_spoken_at_once_share_one_time():
    result = typing(r"""
 sound('A1',[20,24]);await listen(19,24.5);
 type('Full astern');const says=$('edcReadback').title;press('edcReadback');const copied=composer.value;
 type('Full astern, sir');press('edcOverlap');const together=lines();
 key();const cues=editor.state().A1.map(c=>[c.id,c.repOf??null]);
 press('edcOverlap');const apart=lines();
 console.log(JSON.stringify({says,copied,together,cues,apart}));
""")
    assert result["copied"] == "Full astern" and result["says"].endswith("Full astern")
    assert result["together"] == [["Full astern", 19.9, 24.15, True], ["Full astern, sir", 19.9, 24.15, True]]
    assert result["cues"][1][1] == result["cues"][0][0]
    assert [line[3] for line in result["apart"]] == [False, False]


def test_lines_for_speech_without_a_pause_are_divided_by_the_length_of_their_text():
    result = typing(r"""
 sound('A1',[20,24]);await listen(19,24.5);
 say('Full astern, both engines');const alone=lines();type('A');const open=lines();type('Aye');key();const both=lines();
 // Times set by hand stay when another line is typed for the same speech.
 editor.state().A1[0].end=22.5;say('Stop');const three=lines();$('edundo').onclick();
 console.log(JSON.stringify({alone,open,both,three,undone:lines()}));
""")
    assert result["alone"] == [["Full astern, both engines", 19.9, 24.15, False]]
    # The line being typed counts as an average one until it is finished.
    assert [line[1:3] for line in result["open"]] == [[19.9, 22], [22, 24.15]]
    assert [line[1:3] for line in result["both"]] == [[19.9, 23.1], [23.1, 24.15]]
    assert [line[1:3] for line in result["three"]] == [[19.9, 22.5], [22.4, 23.2], [23.2, 24.15]]
    assert [line[1:3] for line in result["undone"]] == [[19.9, 22.5], [23.1, 24.15]]


def test_overlap_means_the_line_typed_last_also_on_another_channel():
    result = typing(r"""
 hear('C1');sound('A1',[10,11],[14,15]);sound('C1',[13.5,15.5]);await listen(9,16);
 const here=()=>({A1:lines(),C1:lines('C1')});
 say('Steady');type('Tug ready');onto('C1');key();onto('A1');say('Stop her');press('edcOverlap');const on=here();
 press('edcOverlap');const off=here();
 press('edcOverlap');$('edundo').onclick();
 console.log(JSON.stringify({on,off,undone:here()}));
""")
    assert result["on"] == {"A1": [["Steady", 9.9, 11.15, False], ["Stop her", 13.9, 15.15, True]], "C1": [["Tug ready", 13.4, 15.65, True]]}
    assert result["off"]["A1"][1][3] is False and result["off"]["C1"][0][3] is False
    assert result["undone"] == result["off"]


def test_overlap_after_going_back_means_the_line_before_and_the_sound_that_was_heard_again():
    result = typing(r"""
 // An order with a short answer inside it, and the next order. Both heard, then back into the first for the answer.
 sound('A1',[10,13],[14,16]);await listen(9,13.25);say('Take channel four');await au.play();on(14.5);au.pause();
 editor.nudge(-2.5);type('Midships, sir');const own=lines();
 press('edcOverlap');const marked=lines();press('edcOverlap');const off=lines();press('edcOverlap');key();const typed=lines();
 // Once more after it was finished, and undone step by step; the next order still gets its own time.
 press('edcOverlap');const later=lines();$('edundo').onclick();const back=lines();
 await listen(13.5,16.5);say('Channel four');
 console.log(JSON.stringify({own,marked,off,typed,later,back,next:lines()}));
""")
    order, own = ["Take channel four", 9.9, 13.15], ["Midships, sir", 13.9, 16.15]
    both = [[*order, True], ["Midships, sir", *order[1:], True]]
    assert result["own"] == result["off"] == result["later"] == [[*order, False], [*own, False]]
    assert result["marked"] == result["typed"] == result["back"] == both
    assert result["next"] == [*both, ["Channel four", 13.9, 16.15, False]]


def test_overlap_works_on_a_line_whose_neighbor_was_deleted():
    result = typing(r"""
 sound('A1',[10,12],[13.5,14.5]);await listen(9,15);say('Hard to port');say('Hard to port, sir');
 selectCue(editor.listed()[0].id);$('edtool').events.click({target:{closest:()=>({dataset:{a:'del'}})}});const left=lines();
 press('edcOverlap');const marked=lines();press('edcOverlap');
 console.log(JSON.stringify([left,marked,lines()]));
""")
    assert result == [[["Hard to port, sir", 13.4, 14.65, on]] for on in (False, True, False)]


def test_overlap_after_going_back_keeps_a_time_that_is_shared_already_or_was_set_by_hand():
    result = typing(r"""
 // Three orders typed, then back into the first one for its answer: the first is meant, not the one typed last.
 sound('A1',[10,12],[13,14],[15,16.5]);await listen(9,17);say('Take channel four');say('Midships');say('Steady as she goes');
 editor.nudge(-3);editor.nudge(-3);type('Aye sir');const own=lines();press('edcOverlap');const typed=lines();key();press('edcOverlap');press('edcOverlap');
 const later=lines();
 // Later on, a line whose time was moved by hand.
 sound('A1',[60,63],[64,66]);await listen(59,63.25);say('Slow ahead');await au.play();on(64.5);au.pause();editor.nudge(-2.5);say('Slow ahead, sir');
 const c=editor.state().A1.find(x=>x.text==='Slow ahead, sir');c.start=65;c.end=65.8;press('edcOverlap');
 console.log(JSON.stringify({own,typed,later,moved:lines().slice(-2)}));
""")
    def expected(mark):
        return [["Take channel four", 9.9, 12.15, mark], ["Aye sir", 9.9, 12.15, mark], ["Midships", 12.9, 14.15, False], ["Steady as she goes", 14.9, 16.65, False]]
    assert result["own"] == expected(False) and result["typed"] == result["later"] == expected(True)
    assert result["moved"] == [["Slow ahead", 59.9, 63.15, True], ["Slow ahead, sir", 65, 65.8, True]]


def test_overlap_pressed_again_and_again_after_going_back_gives_the_same_two_results():
    result = typing(r"""
 sound('A1',[10,13],[14,16]);await listen(9,13.25);say('Take channel four');await au.play();on(14.5);au.pause();
 editor.nudge(-2.5);type('Midships, sir');const got=[];press('edcOverlap');key();
 for(let n=0;n<4;n++){got.push(lines());press('edcOverlap');}
 console.log(JSON.stringify(got));
""")
    marked = [["Take channel four", 9.9, 13.15, True], ["Midships, sir", 9.9, 13.15, True]]
    plain = [["Take channel four", 9.9, 13.15, False], ["Midships, sir", 13.9, 16.15, False]]
    assert result == [marked, plain, marked, plain]


def test_overlap_never_moves_a_line_to_what_was_said_after_it():
    # The answer between two orders was left out at first and is added after going back: it has a sound of its own.
    assert typing(r"""
 sound('A1',[10,12],[13.5,14.25],[16,18]);await listen(9,18.5);say('Take channel four');say('Slow ahead please');editor.nudge(-3);editor.nudge(-3);type('Aye sir');
 const own=lines();press('edcOverlap');const on=lines();press('edcOverlap');console.log(JSON.stringify([own,on,lines()]));
""") == [[["Take channel four", 9.9, 12.15, False], ["Aye sir", 13.4, 14.4, mark], ["Slow ahead please", 15.9, 18.15, mark]] for mark in (False, True, False)]


def test_overlap_gives_a_line_its_own_time_back_also_after_the_mark_was_taken_off_the_other_line():
    result = typing(r"""
 sound('A1',[10,13],[14,16]);await listen(9,13.25);say('Take channel four');await au.play();on(14.5);au.pause();
 // Another line touches the new one by the margin around the speech only: no common time, and no mark.
 editor.state().A1.push({...cue,id:90,start:16.1,end:18,text:'imported'});editor.nudge(-2.5);type('Midships, sir');press('edcOverlap');key();const joined=lines();
 // The mark on the order is clicked away, then the button pressed twice.
 const row={dataset:{id:String(editor.state().A1[0].id)}};
 $('edlist').events.click({target:{closest:s=>s==='.er'?row:s.startsWith('.est')?{dataset:{a:'ovl'}}:null}});
 const got=[joined,lines()];for(let n=0;n<2;n++){press('edcOverlap');got.push(lines());}
 console.log(JSON.stringify(got));
""")
    def expected(mark, *time):
        return [["Take channel four", 9.9, 13.15, mark], ["Midships, sir", *time, mark], ["imported", 16.1, 18, False]]
    assert result == [expected(True, 9.9, 13.15), expected(False, 9.9, 13.15), expected(True, 9.9, 13.15), expected(False, 13.9, 16.15)]


def test_taking_overlap_back_leaves_the_mark_of_an_earlier_pair():
    result = typing(r"""
 sound('A1',[10,11],[12.5,14],[15.5,17]);await listen(9,11.5);say('Hard port');await au.play();on(14.5);au.pause();say('Hard port, sir');press('edcOverlap');
 // A third line, first one that shares the piece of the second, then one with a piece of its own.
 say('Yes');press('edcOverlap');press('edcOverlap');const shared=lines().map(x=>x[3]);$('edundo').onclick();$('edundo').onclick();$('edundo').onclick();
 await au.play();on(17.5);au.pause();say('Hard port now');press('edcOverlap');const three=lines().map(x=>x[3]);press('edcOverlap');
 console.log(JSON.stringify([shared,three,lines().map(x=>x[3])]));
""")
    assert result == [[True, True, False], [True, True, True], [True, True, False]]


def test_overlap_of_two_pieces_of_sound_marks_both_lines_and_leaves_their_times():
    assert typing(r"""
 sound('A1',[10,11],[12.5,14]);await listen(9,11.5);say('Hard port');await au.play();on(14.5);au.pause();say('Hard port, sir');
 press('edcOverlap');const marked=lines();press('edcOverlap');console.log(JSON.stringify([marked,lines()]));
""") == [[["Hard port", 9.9, 11.15, mark], ["Hard port, sir", 12.4, 14.15, mark]] for mark in (True, False)]


def test_the_results_package_has_the_subtitles_and_the_sound_of_every_channel_with_lines():
    result = typing(r"""
 let made,without='';const zip=VDRProject.zipEntries;VDRProject.zipEntries=async e=>{made=e;return zip(e);};
 ctx.investigationEventsCsv=()=>'';
 ctx.bundleEntries=async(channels,deliver)=>{const there=channels.filter(ch=>ch!==without);
  await deliver(there.map(ch=>({name:ch+'.wav',data:new Uint8Array([1])})),()=>{},there.map(channel=>({channel,zero_filled_samples:0,output_wav_sha256:'c'.repeat(64)})),
   without?[{channel:without,error:Error('nothing recorded')}]:[]);};
 const text=end=>made.find(e=>e.name.endsWith(end)).data.replace('\uFEFF',''),names=end=>made.filter(e=>e.name.endsWith(end)).map(e=>e.name);
 const pack=async()=>{await $('exBundle').onclick();return {zip:downloads.at(-1),wav:names('.wav'),srt:names('.srt').map(name=>[name.split('_')[1],text(name).split('\n')[2]??'']),
  says:$('edsave').textContent,notes:text('.txt').split('\r\n').filter(line=>line.includes('WAV：')),
  sheet:[text('.html').match(/\w+(?= <span class="picked-tag">)/g),text('.html').match(/(?<=WAV　)\w+/g)]};};
 const out={none:await pack()};
 hear('C1');sound('C1',[10,11],[13,14]);await listen(9,11.5);type('Tug ready');onto('C1');key();out.other=await pack();
 await listen(12,14.5);onto('A1');say('Bridge aye');out.both=await pack();
 $('handoffDialog').showModal=()=>{};$('reviewHandoff').onclick();out.before=$('handoffPreview').innerHTML.match(/\w+(?= <span class="picked-tag">)/g);
 // The recording of one cannot be read; too much for one ZIP.
 without='C1';out.missing=await pack();without='';ctx.bundleFits=channels=>channels.length<2;out.large=await pack();
 console.log(JSON.stringify(out));
""")
    # Without any line there is an empty file of subtitles, of the channel chosen, with its sound.
    none, other, both, missing, large = (result[key] for key in ("none", "other", "both", "missing", "large"))
    assert (none["srt"], none["wav"], none["zip"]) == ([["A1", ""]], ["A1.wav"], "SYNTHETIC_A1_核聽交接成果.zip")
    assert (other["srt"], other["wav"], other["zip"]) == ([["C1", "Tug ready"]], ["C1.wav"], "SYNTHETIC_C1_核聽交接成果.zip")
    assert [x[0] for x in both["srt"]] == ["A1", "C1"] and both["wav"] == ["A1.wav", "C1.wav"] and both["zip"] == "SYNTHETIC_A1-C1_核聽交接成果.zip"
    # The message names the file, and the file its channels.
    assert both["says"] == "已下載 " + both["zip"] + "（見瀏覽器的下載清單）" and both["notes"][0].startswith("WAV：聲道 A1、C1。") and both["sheet"] == [["A1", "C1"]] * 2
    assert result["before"] == ["A1", "C1"]
    # What is not in it is said, here and in the notes.
    assert missing["wav"] == ["A1.wav"] and missing["sheet"] == [["A1"]] * 2 and missing["zip"] == none["zip"]
    assert missing["says"].startswith("C1 沒有 WAV：nothing recorded") and missing["zip"] in missing["says"]
    assert missing["notes"][0].startswith("WAV：聲道 A1。") and missing["notes"][1] == "C1 沒有 WAV：nothing recorded"
    assert large["wav"] == ["A1.wav"] and [x[0] for x in large["srt"]] == ["A1", "C1"]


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
 press('edcUnclear');seen.push(st());press('edcUnclear');seen.push(st());
 console.log(JSON.stringify({seen,next:$('nextReview').hidden}));
""")
    assert result == {"seen": [0, 2, 0], "next": True}


def test_channels_heard_together_make_one_list_in_time_order_and_their_lines_stay_apart():
    result = typing(r"""
 hear('C1');hear();const alone=$('edcomposeCh').hidden;
 au.currentTime=30;say('Bridge later');au.currentTime=10;say('Bridge first');
 hear('C1');const shown=[$('edcomposeCh').hidden,$('edcomposeCh').innerHTML.match(/data-ch="\w+" aria-pressed="\w+"/g)];
 au.currentTime=20;type('Harbor calling');onto('C1');key();
 const merged=list(),state={A1:lines(),C1:lines('C1')},progress=$('edprog').textContent;
 const html=$('edlist').children.map(r=>r.innerHTML);
 hear();const again=list();
 console.log(JSON.stringify({alone,shown,merged,state,progress,again,
  tags:html.map(h=>(h.match(/data-a="ch"[^>]*>(\w+)</)||[])[1]),numbers:html.map(h=>h.match(/#\d+/)[0]),
  plain:$('edlist').children.some(r=>r.innerHTML.includes('data-a="ch"'))}));
""")
    assert result["alone"] is True
    assert result["shown"] == [False, ['data-ch="A1" aria-pressed="true"', 'data-ch="C1" aria-pressed="false"']]
    assert result["merged"] == [["A1", "Bridge first"], ["C1", "Harbor calling"], ["A1", "Bridge later"]]
    assert result["tags"] == ["A1", "C1", "A1"] and result["numbers"] == ["#1", "#1", "#2"]
    assert [line[0] for line in result["state"]["A1"]] == ["Bridge first", "Bridge later"]
    assert [line[0] for line in result["state"]["C1"]] == ["Harbor calling"]
    assert result["progress"].startswith("A1＋C1") and "3" in result["progress"]
    # Heard alone again, the list is the chosen channel's, without tags.
    assert [text for _, text in result["again"]] == ["Bridge first", "Bridge later"] and not result["plain"]


def test_a_line_put_on_another_channel_takes_the_time_of_what_was_said_there():
    result = typing(r"""
 hear('C1');sound('A1',[10,12]);sound('C1',[13,15]);await listen(9,15.5);
 const here=()=>({A1:lines(),C1:lines('C1')}),next=()=>$('edcomposeCh').innerHTML.match(/data-ch="(\w+)" aria-pressed="true"/)[1];
 type('Harbor');const first=here();onto('C1');const moved=here();onto('A1');const back=here();onto('C1');
 pickSpeaker('A');type('Harbor calling');const box=composer.value,during=next();key();const after=next();
 onto('A1');say('Aye');const both=here(),speaker=editor.state().C1[0].spk;
 $('edundo').onclick();$('edundo').onclick();$('edundo').onclick();
 console.log(JSON.stringify({first,moved,back,box,during,after,both,speaker,left:here()}));
""")
    assert result["first"] == {"A1": [["Harbor", 9.9, 12.15, False]], "C1": []}
    assert result["moved"] == {"A1": [], "C1": [["Harbor", 12.9, 15.15, False]]}
    assert result["back"] == result["first"]
    # The channel picked stays picked: a call on the radio has an answer.
    assert result["box"] == "Harbor calling" and result["during"] == "C1" and result["after"] == "C1"
    assert result["both"] == {"A1": [["Aye", 9.9, 12.15, False]], "C1": [["Harbor calling", 12.9, 15.15, False]]}
    assert result["speaker"] and result["left"] == {"A1": [], "C1": []}


def test_a_finished_line_moves_to_the_right_channel_and_undo_brings_it_back():
    result = typing(r"""
 hear('C1');sound('A1',[10,12]);sound('C1',[13,15]);await listen(9,15.5);
 const here=()=>({A1:lines(),C1:lines('C1')}),tags=()=>list().map((x,i)=>$('edlist').children[i].innerHTML.match(/data-a="ch"[^>]*>(\w+)</)[1]);
 const move=(n,ch)=>{const row=$('edlist').children[n],tag={dataset:{a:'ch'},closest:q=>q.includes('data-a=ch')?tag:q==='.er'?row:null,
   getBoundingClientRect:()=>({left:0,top:0,bottom:20,right:40})};
  $('edlist').events.click({target:tag,detail:1});
  document.body.children.at(-1).events.click({target:{closest:()=>({dataset:{v:ch}})}});};
 say('Harbor calling');const wrong=here();move(0,'C1');const moved=here();$('edundo').onclick();const undone=here();
 // Nothing was heard here: the line keeps its time, and only its channel changes.
 au.currentTime=40;say('Silent');move(1,'C1');const silent=[lines('C1'),tags()];
 $('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(editor.state().A1[0].id)}})}});
 $('edundo').onclick();
 console.log(JSON.stringify({wrong,moved,undone,silent,back:[lines('C1'),tags()]}));
""")
    assert result["wrong"] == {"A1": [["Harbor calling", 9.9, 12.15, False]], "C1": []}
    assert result["moved"] == {"A1": [], "C1": [["Harbor calling", 12.9, 15.15, False]]}
    assert result["undone"] == result["wrong"]
    assert result["silent"] == [[["Silent", 40, 42, False]], ["A1", "C1"]] and result["back"] == [[], ["A1", "A1"]]


def test_two_calls_on_the_radio_heard_with_the_bridge_are_typed_one_after_the_other():
    result = typing(r"""
 hear('C1');sound('A1',[2,4]);sound('C1',[10,13.5],[14.25,17]);await listen(1,18);
 const call='Synthetic Alpha this is harbour control',answer='Harbour control go ahead',next=()=>$('edcomposeCh').innerHTML.match(/data-ch="(\w+)" aria-pressed="true"/)[1];
 onto('C1');say(call);say(answer);const typed=[lines(),lines('C1')];
 // A readback stays with its line; the channel picked before it is still the one picked.
 onto('A1');press('edcReadback');const during=next();$('edundo').onclick();
 // Another channel chosen in the menu is where the next line goes.
 console.log(JSON.stringify({typed,during,after:next()}));
""")
    assert result["typed"] == [[], [["Synthetic Alpha this is harbour control", 9.9, 13.65, False], ["Harbour control go ahead", 14.15, 17.15, False]]]
    assert result["during"] == "C1" and result["after"] == "A1"


def test_a_line_noted_on_the_wrong_channel_shares_the_sound_there_with_the_line_before():
    result = typing(r"""
 hear('C1');sound('C1',[10,13.5],[14.25,17]);await listen(9,18);
 const here=()=>[lines(),lines('C1')],move=(n,ch)=>{const row=$('edlist').children[n],tag={dataset:{a:'ch'},closest:q=>q.includes('data-a=ch')?tag:q==='.er'?row:null,
   getBoundingClientRect:()=>({left:0,top:0,bottom:20,right:40})};
  $('edlist').events.click({target:tag,detail:1});document.body.children.at(-1).events.click({target:{closest:()=>({dataset:{v:ch}})}});};
 onto('C1');say('Synthetic Alpha this is harbour control');onto('A1');say('Harbour control go ahead');const wrong=here();
 move(1,'C1');const moved=here();$('edundo').onclick();const undone=here();move(1,'C1');
 console.log(JSON.stringify({wrong,moved,undone,again:here()}));
""")
    # Nothing was said on the first channel; on the second one all the sound had its line.
    assert result["wrong"] == [[["Harbour control go ahead", 18, 20, False]], [["Synthetic Alpha this is harbour control", 9.9, 17.15, False]]]
    assert result["moved"] == [[], [["Synthetic Alpha this is harbour control", 9.9, 13.65, False], ["Harbour control go ahead", 14.15, 17.15, False]]]
    assert result["undone"] == result["wrong"] and result["again"] == result["moved"]


# Moves a finished line by the channel button of its row, then lists the lines of both channels in time order.
MOVE = r"""
 const move=(text,ch)=>{const id=['A1','C1'].flatMap(x=>editor.state()[x]).find(c=>c.text===text).id,row=[...$('edlist').children].find(r=>+r.dataset.id===id),
   tag={dataset:{a:'ch'},closest:q=>q.includes('data-a=ch')?tag:q==='.er'?row:null,getBoundingClientRect:()=>({left:0,top:0,bottom:20,right:40})};
  $('edlist').events.click({target:tag,detail:1});document.body.children.at(-1).events.click({target:{closest:()=>({dataset:{v:ch}})}});};
 const show=()=>console.log(JSON.stringify(['A1','C1'].map(x=>lines(x).map(c=>c.slice(0,3)).sort((a,b)=>a[1]-b[1]))));
"""


def test_lines_moved_to_another_channel_are_as_if_typed_there():
    one, two = "Synthetic Alpha this is harbour control", "Harbour control go ahead"
    radio = MOVE + f"const one='{one}',two='{two}';hear('C1');sound('C1',[10,13.5],[14.5,17]);await listen(9,18);"
    right = [[], [[one, 9.9, 13.65], [two, 14.4, 17.15]]]
    assert typing(radio + "onto('C1');say(one);say(two);move(two,'A1');move(two,'C1');show();") == right  # away and back, without undo
    assert typing(radio + "say(one);move(one,'C1');say(two);move(two,'C1');show();") == right  # each as soon as it was typed
    # The line left behind gets back what the moved one had taken of its sound.
    assert typing(MOVE + r"""
 hear('C1');sound('A1',[10,12]);sound('C1',[14,16]);await listen(9,17);say('Hard to port');say('Tug ready');move('Tug ready','C1');show();
""") == [[["Hard to port", 9.9, 12.15]], [["Tug ready", 13.9, 16.15]]]


def test_the_channel_menu_and_a_channel_no_longer_heard_end_the_pick():
    result = typing(r"""
 hear('C1');sound('A1',[2,4]);sound('C1',[10,12]);await listen(1,13);
 const next=()=>$('edcomposeCh').innerHTML.match(/data-ch="(\w+)" aria-pressed="true"/)?.[1]??null,out=[];
 onto('C1');out.push(next());sel.value='C1';sel.events.change();hear('A1');out.push(next());
 onto('A1');out.push(next());sel.value='A1';sel.events.change();hear('C1');out.push(next());
 onto('C1');hear();hear('C1');out.push(next());
 console.log(JSON.stringify(out));
""")
    assert result == ["C1", "C1", "A1", "A1", "A1"]


def test_a_channel_button_is_for_the_next_line_and_after_it_a_line_goes_where_somebody_spoke():
    result = typing(r"""
 hear('C1');sound('A1',[30,32]);sound('C1',[10,12]);await listen(9,13);
 const next=()=>$('edcomposeCh').innerHTML.match(/data-ch="(\w+)" aria-pressed="true"/)[1],seen=[next()];
 onto('A1');seen.push(next());say('Note');seen.push(next());say('Harbor calling');
 // Picked while it is typed: the same.
 await listen(13,33);seen.push(next());type('Mid');onto('C1');type('Midships');seen.push(next());key();seen.push(next());
 console.log(JSON.stringify({seen,here:{A1:lines().map(c=>c[0]),C1:lines('C1').map(c=>c.slice(0,3))}}));
""")
    assert result["seen"][:4] == ["C1", "A1", "C1", "A1"] and result["seen"][4] == "C1"
    assert result["here"]["A1"] == ["Note"] and result["here"]["C1"][0] == ["Harbor calling", 9.9, 12.15]
    assert [line[0] for line in result["here"]["C1"]] == ["Harbor calling", "Midships"]


def test_a_short_reply_keeps_its_sound_when_the_subtitle_beside_it_runs_into_it():
    subtitles = "editor.state().A1.push(...[[10,13.6],[16,19]].map(([start,end],i)=>({...cue,id:90+i,spk:'',text:'imported',start,end})));editor.changed();"
    reply = typing("sound('A1',[10,13],[13.5,14],[16,19]);" + subtitles + "await listen(9,20);say('Aye');console.log(JSON.stringify(lines().find(c=>c[0]==='Aye')));")
    assert reply == ["Aye", 13.5, 14.15, False]


def test_what_a_subtitle_leaves_over_of_its_sentence_is_not_a_sentence_of_its_own():
    # Subtitles that begin or end up to half a second off, as programs make them.
    subtitles = "editor.state().A1.push(...%s.map(([start,end],i)=>({...cue,id:90+i,spk:'',text:'imported',start,end})));editor.changed();"
    sound = "sound('A1',[10,13.5],[14.5,17],[24,27],[50,53],[54,56]);"
    show = "console.log(JSON.stringify([$('edcomposeTime').textContent,...(say('Say again'),lines()).filter(c=>c[0]!=='imported').map(c=>c.slice(1,3))]));"
    # All of it has a line: another one is about what was heard last.
    whole = subtitles % "[[10.1,13],[14.6,16.5],[24.4,27],[50,52.5],[54,55.5]]"
    assert typing(sound + whole + "await listen(9,57);" + show) == ["記在 08:00:53 → 08:00:56", [53.9, 56.15]]
    # One is missing: the line typed is that one, however long ago it was heard.
    missing = subtitles % "[[10.1,13],[24.4,27],[50,52.5],[54,55.5]]"
    assert typing(sound + missing + "await listen(9,57);" + show) == ["記在 08:00:14 → 08:00:17", [14.4, 17.15]]
    # Someone else who was only starting to speak when the listening stopped is not left over.
    assert typing("sound('A1',[10,14]);" + subtitles % "[[10,13]]" + "await listen(9,13.5);" + show)[1] == [12.9, 13.65]


def test_a_channel_heard_later_counts_from_then_and_a_chosen_line_is_worked_on_in_its_own_channel():
    result = typing(r"""
 sound('A1',[10,12]);sound('C1',[10,12],[20,21]);
 au.currentTime=9;await au.play();on(15);hear('C1');on(22);au.pause();await settle();
 type('Harbor one');onto('C1');key();const late=lines('C1');
 onto('A1');au.currentTime=40;say('Bridge');au.currentTime=30;type('Harbor two');onto('C1');key();
 const act=a=>$('edtool').events.click({target:{closest:()=>({dataset:{a}})}});
 const pick=id=>$('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(id)}})}});
 pick(editor.state().C1[0].id);act('merge');const merged={A1:lines(),C1:lines('C1')};
 $('edundo').onclick();const undone=lines('C1').length;
 // The other channel becomes the chosen one: the same two are heard, and both lists are still there.
 au.mix={extra:['A1']};sel.value='C1';sel.events.change();
 console.log(JSON.stringify({late,merged,undone,swapped:list()}));
""")
    # What was said on it before it was switched on was not heard.
    assert result["late"] == [["Harbor one", 19.9, 21.15, False]]
    assert result["merged"]["A1"] == [["Bridge", 40, 42, False]]
    assert result["merged"]["C1"] == [["Harbor one Harbor two", 19.9, 32, False]]
    assert result["undone"] == 2
    assert result["swapped"] == [["C1", "Harbor one"], ["C1", "Harbor two"], ["A1", "Bridge"]]


def test_the_speaker_button_sets_the_line_being_typed_or_just_noted_without_leaving_the_box():
    result = typing(r"""
 sound('A1',[10,12]);await listen(9,12.5);
 const none=$('edcSpeaker').disabled,seen=()=>[editor.state().A1.length,editor.state().A1[0].spk,composer.value,$('edcSpeaker').textContent,$('edcSpeaker').title];
 const above=()=>/^<div[^>]*>([^<]*)/.exec($('edRowMenu').innerHTML)?.[1]??null;
 type('Dead slow');$('edcSpeaker').getBoundingClientRect=()=>({left:0,top:0,right:60,bottom:20});press('edcSpeaker');
 // Opening the menu takes the focus from the box: the line stays open.
 composer.events.blur();const open=[$('edRowMenu').hidden,composer.value,above()];
 $('edRowMenu').events.click({target:{closest:()=>({dataset:{v:'A'}})}});const during=seen();
 type('Dead slow ahead');key();const noted=seen();press('edcSpeaker');const later=above();press('edcSpeaker');pickSpeaker('B');const after=seen();
 // The next line begins without a speaker.
 sound('A1',[10,12],[20,22]);await listen(19,22.5);type('Stop');const next=$('edcSpeaker').textContent;key();const without=[$('edcSpeaker').textContent,editor.state().A1[1].spk];
 console.log(JSON.stringify({none,open,during,noted,later,after,next,without,lines:lines()}));
""")
    assert result["none"] and result["open"] == [False, "Dead slow", None]
    assert result["during"] == [1, "A", "Dead slow", "A", "選擇講者"]
    # With nothing typed the button is about the line just noted: it says so, shows its speaker and names the line, also above the names to choose from.
    assert result["noted"][:3] == [1, "A", ""] and result["noted"][3] == "上一句：A" and re.fullmatch(r"選擇講者：\S+ Dead slow ahead", result["noted"][4])
    assert re.fullmatch(r"上一句：\S+ Dead slow ahead", result["later"])
    assert result["after"][1] == "B" and result["after"][3] == "上一句：B" and result["lines"][0] == ["Dead slow ahead", 9.9, 12.15, False]
    assert result["next"] == result["without"][0] == "講者" and result["without"][1] == ""


def test_undoing_a_mark_set_while_typing_keeps_the_finished_line():
    result = typing(r"""
 sound('A1',[10,11],[13,14],[16,17]);const out={};
 for(const [name,mark] of [['speaker',()=>pickSpeaker('A')],['unclear',()=>press('edcUnclear')],['overlap',()=>press('edcOverlap')]]){
  await listen(9,17.5);say('Midships');type('Hard');mark();type('Hard to port and full astern');key();
  const c=()=>editor.state().A1.at(-1),marks=()=>[c().spk,c().st,c().ovl];
  const done=marks();$('edundo').onclick();out[name]={done,undone:marks(),lines:lines()};
  $('edundo').onclick();out[name].first=lines();$('edundo').onclick();
 }
 // Without speech found the end is where the finished line ended.
 au.currentTime=40;type('Hard');press('edcUnclear');audioTime=45;type('Hard to port');key();$('edundo').onclick();out.silent=lines();
 console.log(JSON.stringify(out));
""")
    alone = [["Midships", 9.9, 11.15, False], ["Hard to port and full astern", 15.9, 17.15, False]]
    assert result["speaker"]["done"] == ["A", 0, False] and result["unclear"]["done"] == ["", 2, False] and result["overlap"]["done"] == ["", 0, True]
    for name in ("speaker", "unclear", "overlap"):
        assert result[name]["undone"] == ["", 0, False] and result[name]["lines"] == alone, name
        assert result[name]["first"] == [["Midships", 15.9, 17.15, False]], name
    assert result["silent"] == [["Hard to port", 40, 45, False]]


def test_a_low_voice_is_found_when_nothing_was_said_at_the_usual_level():
    result = typing(r"""
 const low=(a,b)=>ctx.ENV.A1.fill(40,a*4,b*4);
 low(5,6);await listen(3,7);say('Aye');
 sound('A1',[20,22]);low(24,25);await listen(19,22.5);say('Port ten');await au.play();on(25.5);au.pause();await settle();say('Port ten, sir');
 // With speech at the usual level the low sound around it does not count.
 low(40,41);sound('A1',[43,44]);await listen(39,44.5);say('Midships');
 console.log(JSON.stringify(lines()));
""")
    assert result == [["Aye", 4.9, 6.15, False], ["Port ten", 19.9, 22.15, False], ["Port ten, sir", 23.9, 25.15, False], ["Midships", 42.9, 44.15, False]]


def test_an_opened_case_has_nothing_to_do_with_the_lines_typed_before():
    result = typing(r"""
 sound('A1',[20,24]);await listen(19,24.5);say('test');const before=$('edcUnclear').disabled;
 const d=doc();d.state.A1=[{...cue,id:1,start:100,end:102,text:'Opened line, much longer than the other'}];d.uid=2;await load(d);
 const after=['edcUnclear','edcOverlap','edcSpeaker','edcReadback'].map(id=>$(id).disabled);say('Aye');
 console.log(JSON.stringify({before,after,lines:lines()}));
""")
    assert result["before"] is False and result["after"] == [True] * 4
    assert [line[:3] for line in result["lines"]] == [["Aye", 19.9, 24.15], ["Opened line, much longer than the other", 100, 102]]


def test_an_empty_line_inside_a_text_does_not_break_the_subtitle_file():
    result = typing(r"""
 const blobs=[];URL.createObjectURL=b=>{blobs.push(b);return 'blob:x';};
 au.currentTime=10;say('Port ten\n\n \nStarboard five\n');au.currentTime=20;say('Steady\nas she goes');
 // Two lines without a word: one of them has a speaker, which is something to read.
 editor.state().A1.push({...cue,id:90,spk:'',text:' ',start:30,end:31},{...cue,id:91,text:'',spk:'Pilot',start:32,end:33});
 $('exSrt').onclick();const srt=await blobs[0].text();
 console.log(JSON.stringify({back:require(SRC+'/srt.js').parseSrt(srt).map(x=>x.text.trim()),numbers:srt.match(/^\d+$/gm),kept:editor.state().A1.map(c=>c.text)}));
""")
    assert result["back"] == ["Port ten\nStarboard five", "Steady\nas she goes", "Pilot："] and result["numbers"] == ["1", "2", "3"]
    assert result["kept"][0].startswith("Port ten\n\n")


def test_a_recording_open_in_two_tabs_says_so_in_both():
    result = typing(r"""
 const hails=[],set=localStorage.setItem;localStorage.setItem=(k,v)=>{if(k.endsWith('_open'))hails.push(k);set.call(localStorage,k,v);};
 const status=()=>$('edsave').textContent;say('Port ten');const alone=status();
 listeners.storage({key:'another',newValue:'1'});listeners.storage({key:hails[0]||'bound-key_open',newValue:null});const still=status();
 listeners.storage({key:'bound-key_open',newValue:'1'});const both=status(),answered=hails.length;
 listeners.storage({key:'bound-key_open',newValue:'2'});
 console.log(JSON.stringify({alone,still,both,answered,after:hails.length}));
""")
    assert "另一個分頁" not in result["alone"] and "另一個分頁" not in result["still"] and "另一個分頁" in result["both"]
    # One answer, so that two tabs do not go on answering each other.
    assert (result["answered"], result["after"]) == (1, 1)


def test_lines_on_a_channel_not_heard_are_counted_and_listed_on_request():
    result = typing(r"""
 const seen=()=>[$('edOthers').hidden,$('edOthers').textContent];
 ctx.channelKind=ch=>ch==='A1'?'駕駛台':'';  // the recording says what A1 is, and nothing of C1
 sound('A1',[10,12]);sound('C1',[20,22]);await listen(9,12.5);const alone=seen();say('Midships');
 sel.value='C1';sel.events.change();await listen(19,22.5);say('Tug standing by');
 const other=seen(),before=editor.listed().length;
 au.setMix=async({extra})=>hear(...extra);await $('edOthers').onclick();
 const chips=$('edcomposeCh').innerHTML.match(/data-ch="\w+"[^>]*>[^<]*</g).map(x=>x.replace(/^.*>/,'').slice(0,-1));
 console.log(JSON.stringify({alone:alone[0],other,chips,before,after:editor.listed().map(c=>c.text),gone:seen()[0]}));
""")
    assert result == {"alone": True, "other": [False, "一起聽 A1 駕駛台（1 句）"], "chips": ["A1 駕駛台", "C1"], "before": 1,
                      "after": ["Midships", "Tug standing by"], "gone": True}


def test_while_typing_pauses_the_line_shows_the_time_that_enter_gives():
    result = typing(r"""
 const timers=[];global.setTimeout=(fn,delay)=>{if(delay===250)timers.push(fn);return timers.length;};
 const shown=()=>$('edlist').children.map(r=>/▶ ([0-9:]+)/.exec(r.innerHTML)?.[1]);
 sound('A1',[10,12],[13.5,14.5]);await listen(9,15);
 type('Aye');type('Hard to port');const typed=shown();timers.pop()();const paused=[shown(),$('edcomposeTime').textContent,composer.value];
 key();const entered=[shown(),lines()];
 // The words went on to the end of the last turn: the line before gives it up at the pause already.
 type('Aye');timers.pop()();const second=[shown(),lines()];key();
 console.log(JSON.stringify({typed,paused,entered,second,done:lines(),undone:($('edundo').onclick(),lines())}));
""")
    assert result["typed"] == ["08:00:13"] and result["paused"] == [["08:00:09"], "記在 08:00:09 → 08:00:14", "Hard to port"]
    assert result["entered"] == [["08:00:09"], [["Hard to port", 9.9, 14.65, False]]]
    assert result["second"] == [["08:00:09", "08:00:13"], result["done"]]
    assert result["done"] == [["Hard to port", 9.9, 12.15, False], ["Aye", 13.4, 14.65, False]]
    assert result["undone"] == result["entered"][1]


def test_a_speaker_typed_before_a_colon_is_the_speaker_of_the_line():
    result = typing(r"""
 const all=()=>editor.state().A1.map(c=>[c.spk,c.text]);
 sound('A1',[10,12]);await listen(9,12.5);say('船長：左舵十度');const named=all();
 // One chosen with the button is kept, and the words stay as they were typed.
 au.currentTime=20;type('引水人：右舵');pickSpeaker('船長');key();const chosen=all()[1];
 au.currentTime=30;say('水手：好');const stranger=all()[2];
 // What was set while it was typed is taken back by itself; the words and the speaker stay.
 au.currentTime=40;type('引水人：把定');press('edcUnclear');key();const marked=[all()[3],editor.state().A1[3].st];
 $('edundo').onclick();const undone=[all()[3],editor.state().A1[3].st];$('edundo').onclick();
 console.log(JSON.stringify({named,chosen,stranger,marked,undone,left:all().length}));
""")
    assert result["named"] == [["船長", "左舵十度"]]
    assert result["chosen"] == ["船長", "引水人：右舵"] and result["stranger"] == ["", "水手：好"]
    assert result["marked"] == [["引水人", "把定"], 2] and result["undone"][0] == ["引水人", "把定"] and result["undone"][1] != 2
    assert result["left"] == 3


def test_a_double_click_on_a_button_of_a_line_counts_once():
    result = typing(r"""
 const choose=c=>$('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(c.id)}})}}),on=(data,detail)=>$('edtool').events.click({detail,target:{closest:()=>({dataset:data})}});
 au.currentTime=10;say('Port ten');const c=editor.state().A1[0];choose(c);
 au.currentTime=11;on({a:'setS'},1);on({a:'setE'},2);const time=[c.start,c.end];
 on({mark:'unclear'},1);on({mark:'unclear'},2);const mark=c.st;
 // The button with the time plays the line; the second click does not stop it again.
 const row=$('edlist').children[0],play={closest:q=>q==='.er'?row:q==='button'||q.includes('play')?play:null};
 for(const detail of [1,2])$('edlist').events.click({target:play,detail});
 console.log(JSON.stringify({time,mark,playing:!au.paused}));
""")
    assert result == {"time": [11, 12], "mark": 2, "playing": True}


def test_a_line_forgotten_is_added_above_the_one_chosen():
    result = typing(r"""
 const choose=c=>$('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(c.id)}})}}),press=a=>$('edtool').events.click({target:{closest:()=>({dataset:{a}})}});
 au.currentTime=10;say('Port ten');au.currentTime=13;say('Port ten, sir');
 choose(editor.state().A1[1]);press('above');
 const now=editor.state().A1,own=now[1],row=$('edlist').children.map(r=>+r.dataset.id);
 console.log(JSON.stringify({lines:lines(),shown:row.indexOf(own.id),chosen:$('ts').value,undone:($('edundo').onclick(),lines().length)}));
""")
    assert result["lines"] == [["Port ten", 10, 12, False], ["", 12, 13, False], ["Port ten, sir", 13, 15, False]]
    assert result["shown"] == 1 and result["chosen"] == "00:12.00" and result["undone"] == 2


def test_the_buttons_for_start_and_end_say_what_they_did_and_refuse_an_end_before_the_start():
    result = typing(r"""
 const choose=c=>$('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(c.id)}})}}),press=a=>{$('edtool').events.click({target:{closest:()=>({dataset:{a}})}});return [$('edsave').textContent,c.start,c.end];};
 au.currentTime=10;say('Port ten');const c=editor.state().A1[0];choose(c);
 au.currentTime=11;const start=press('setS');au.currentTime=14;const end=press('setE');
 // The sound stands before the line: no end there, and nothing to take back.
 au.currentTime=5;const refused=press('setE');$('edundo').onclick();const undone=[c.start,editor.state().A1[0].end];
 choose(editor.state().A1[0]);au.currentTime=30;$('edtool').events.click({target:{closest:()=>({dataset:{a:'setS'}})}});
 console.log(JSON.stringify({start,end,refused,undone,far:[$('edsave').textContent,lines()[0].slice(1,3)]}));
""")
    assert result["start"] == ["開始時間改為 08:00:11.0", 11, 12] and result["end"] == ["結束時間改為 08:00:14.0", 11, 14]
    assert result["refused"][1:] == [11, 14] and "08:00" not in result["refused"][0] and result["undone"] == [11, 12]
    # Past its end the whole line goes there.
    assert result["far"] == ["這一句移到 08:00:30.0", [30, 31]]


def test_a_line_deleted_and_typed_anew_gets_its_time_back():
    result = typing(r"""
 const choose=c=>$('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(c.id)}})}}),press=a=>$('edtool').events.click({target:{closest:()=>({dataset:{a}})}});
 sound('A1',[10,12],[20,22],[30,32]);await listen(9,12.5);say('first');await listen(12.5,22.5);say('secnd');await listen(22.5,33);say('third');
 const was=lines(),c=editor.state().A1[1];choose(c);au.currentTime=c.start-.3;press('del');const shown=$('edcomposeTime').textContent;
 say('second');const anew=lines();$('edundo').onclick();$('edundo').onclick();
 console.log(JSON.stringify({was,shown,anew,undone:lines()}));
""")
    assert result["was"][1] == ["secnd", 19.9, 22.15, False] and result["shown"] == "記在 08:00:19 → 08:00:22"
    assert result["anew"] == [result["was"][0], ["second", 19.9, 22.15, False], result["was"][2]] and result["undone"] == result["was"]


def test_moving_a_line_to_another_channel_says_so_when_its_time_changes():
    result = typing(r"""
 hear('C1');sound('A1',[10,12]);sound('C1',[13,15]);await listen(9,15.5);
 const move=(n,ch)=>{const row=$('edlist').children[n],tag={dataset:{a:'ch'},closest:q=>q.includes('data-a=ch')?tag:q==='.er'?row:null,getBoundingClientRect:()=>({left:0,top:0,bottom:20,right:40})};
  $('edlist').events.click({target:tag,detail:1});document.body.children.at(-1).events.click({target:{closest:()=>({dataset:{v:ch}})}});return $('edsave').textContent;};
 onto('A1');say('Harbor calling');const moved=move(0,'C1');
 au.currentTime=40;onto('A1');say('Silent');$('edsave').textContent='';const silent=move(1,'C1');
 console.log(JSON.stringify({moved,silent,lines:lines('C1')}));
""")
    assert result["moved"] == "改到 C1，時間改為 08:00:12" and "改到" not in result["silent"]
    assert result["lines"] == [["Harbor calling", 12.9, 15.15, False], ["Silent", 40, 42, False]]


def test_the_chosen_line_stays_chosen_when_its_own_channel_becomes_the_main_one():
    result = typing(r"""
 const choose=c=>$('edlist').events.focusin({target:{closest:()=>({dataset:{id:String(c.id)}})}}),split=()=>$('edtool').events.click({target:{closest:()=>({dataset:{a:'split'}})}});
 sound('C1',[20,24]);hear('C1');await listen(19,24.5);onto('C1');say('Pushing full, holding there');
 choose(editor.state().C1[0]);
 // Its waveform was clicked: C1 is the main channel now and A1 is still heard.
 au.mix={extra:['A1']};sel.value='C1';sel.events.change();audioTime=22;split();const cut=lines('C1').length;
 // Another channel chosen from the menu lets go of it.
 choose(editor.state().C1[0]);au.mix={extra:[]};sel.value='A1';sel.events.change();audioTime=20.5;split();
 console.log(JSON.stringify({cut,after:lines('C1').length}));
""")
    assert result == {"cut": 2, "after": 2}


def test_a_menu_used_with_the_mouse_gives_the_focus_back_to_the_typing_box():
    result = typing(r"""
 let given=0;composer.focus=()=>{given++;};const out=[];
 for(const id of ['edrate','playMode']){const menu=$(id),value=id==='edrate'?'2':'skip';
  const use=(...before)=>{const was=given;for(const name of before)menu.events[name]?.({target:menu});menu.value=value;menu.events.change({target:menu});return given-was;};
  out.push([use('pointerdown'),use('keydown'),use('pointerdown','keydown'),use('pointerdown','blur')]);}
 console.log(JSON.stringify(out));
""")
    # With the keyboard the menu keeps the focus: each arrow key is a choice there.
    assert result == [[1, 0, 0, 0], [1, 0, 0, 0]]


def test_the_shown_range_of_the_waveform_gives_the_date_and_the_zone_once():
    result = typing(r"""
 const label=()=>$('edwaveRange').textContent,day=label();
 ctx.ofs=()=>57598;au.currentTime=9;audioEvent('timeupdate');console.log(JSON.stringify([day,label()]));
""")
    assert result == ["2026-01-01 08:00:00.0 ～ 08:01:00.0 UTC+8", "2026-01-01 23:59:58.0 ～ 2026-01-02 00:00:58.0 UTC+8"]


def test_undo_names_the_line_and_what_it_took_back():
    result = typing(r"""
 const said=[],undo=()=>{$('edundo').onclick();said.push($('edsave').textContent);};
 sound('A1',[10,12],[20,22]);await listen(9,13);say('Hard to port');await listen(19,23);say('Midships');
 press('edcUnclear');undo();pickSpeaker('A');undo();undo();
 // A channel with nothing typed yet says where the lines are.
 sel.value='C1';sel.events.change();console.log(JSON.stringify({said,empty:$('edlist').innerHTML.replace(/<[^>]*>/g,'')}));
""")
    assert result["said"] == ["已復原標注：08:00:19 Midships", "已復原講者：08:00:19 Midships", "已復原，拿掉剛加的：08:00:19 Midships"]
    assert result["empty"] == "C1 還沒有句子。A1 有 1 句"


def test_undoing_a_readback_puts_the_line_back_in_its_place():
    result = typing(r"""
 const data=doc();data.state.A1=[{...cue,id:1,start:14,end:16,text:'Roger',orig:'',spk:'',st:1}];data.uid=2;await load(data);
 sound('A1',[10,12],[14,16],[18,20]);await listen(6,21);type('Port ten');const typed=lines();
 press('edcReadback');await settle();const readback=lines();$('edundo').onclick();
 console.log(JSON.stringify({typed,readback,undone:lines()}));
""")
    assert [line[0] for line in result["readback"]] == ["Port ten", "Roger", "Port ten"]
    assert [line[0] for line in result["typed"]] == ["Roger", "Port ten"] and result["undone"] == result["typed"]
