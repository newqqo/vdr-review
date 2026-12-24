"""UI-only translation foundations; no audio, case evidence, browser or network."""

import importlib.util
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
MODULE = ROOT / "scripts/vdr_review/src/i18n.js"
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="node is not installed")


def run_i18n(code):
    script = "const I=require(" + json.dumps(MODULE.as_posix()) + ");\n" + code
    proc = subprocess.run([NODE, "-e", script], check=True, capture_output=True, text=True, encoding="utf-8")
    return json.loads(proc.stdout)


def test_default_is_deterministic_traditional_chinese_with_english_fallback_and_named_keys():
    result = run_i18n("""
console.log(JSON.stringify({locale:I.getLocale(),default:I.DEFAULT_LOCALE,fallback:I.FALLBACK_LOCALE,
 locales:I.availableLocales(),play:I.t('action.play'),playing:I.t('playback.playing'),
 current:I.t('playback.currentPosition'),srt:I.t('srt.import'),unknown:I.t('unknown.key')}));
""")
    assert result == {"locale": "zh-TW", "default": "zh-TW", "fallback": "en", "locales": ["en", "ja", "zh-CN", "zh-TW"],
                      "play": "播放", "playing": "▶ 播放中", "current": "⏸ 目前位置", "srt": "匯入 SRT", "unknown": "unknown.key"}


@pytest.mark.parametrize("languages,expected", [
    (["zh-TW", "zh", "en-US"], "zh-TW"), (["zh-HK"], "zh-TW"), (["zh-Hant-CN"], "zh-TW"), (["zh_MO"], "zh-TW"), (["zh"], "zh-TW"),
    (["zh-CN", "en"], "zh-CN"), (["zh-Hans"], "zh-CN"), (["zh-SG"], "zh-CN"), (["ja-JP", "en"], "ja"), (["JA"], "ja"),
    (["en-GB"], "en"), (["fr-FR", "de"], "en"), (["fr-FR", "zh-TW"], "zh-TW"), (["de", "ja"], "ja"), ([], "en"), ([None, 7, ""], "en"),
])
def test_first_visit_takes_the_first_supported_browser_language_and_otherwise_english(languages, expected):
    result = run_i18n("console.log(JSON.stringify({pick:I.browserLocale(" + json.dumps(languages) + "),locale:I.getLocale(),bad:I.browserLocale('zh-TW')}));")
    assert result == {"pick": expected, "locale": "zh-TW", "bad": "en"}


@pytest.mark.parametrize("locale,normalized", [("en", "en"), ("en-GB", "en-GB"), ("EN_us", "en-US"), ("fr-FR", "fr-FR")])
def test_english_or_unsupported_locale_uses_english_not_a_guessed_user_language(locale, normalized):
    result = run_i18n("const T=I.create({locale:" + json.dumps(locale) + "});console.log(JSON.stringify({locale:T.getLocale(),play:T.t('action.play')}));")
    assert result == {"locale": normalized, "play": "Play"}


def test_unbound_translation_function_tracks_locale_without_this_or_affecting_other_instances():
    result = run_i18n("""
const a=I.create(),b=I.create(),t=a.t;const before=t('action.save');
a.setLocale('en');const english=t('action.save');a.setLocale('zh_tw');
console.log(JSON.stringify({before,english,after:t('action.save'),other:b.t('action.save'),global:I.t('action.save'),
 override:t('action.save',{},'en'),locale:a.getLocale()}));
""")
    assert result == {"before": "儲存案件", "english": "Save case", "after": "儲存案件", "other": "儲存案件",
                      "global": "儲存案件", "override": "Save case", "locale": "zh-TW"}


def test_repeated_locale_lookups_see_new_translations_parameters_and_fallbacks():
    result = run_i18n("""
const t=I.create({locale:'fr-CA'}),values=[t.t('action.play')];
t.addMessages('fr',{'action.play':'Lire {n}'});
values.push(t.t('action.play',{n:1}),t.t('action.play',{n:2}));
t.addMessages('fr-CA',{'action.play':'Lire'});
values.push(t.t('action.play'),t.t('action.play',{},'ja'),t.t('action.play'));
try{t.t('action.play',{},'???')}catch(e){values.push(e.message)}
values.push(t.t('action.play'),t.has('constructor'),t.t('__proto__'));
console.log(JSON.stringify(values));
""")
    assert result == ["Play", "Lire 1", "Lire 2", "Lire", "再生", "Lire", "Invalid UI locale", "Lire", False, "__proto__"]


def test_partial_extension_uses_exact_locale_then_language_then_english_and_unknown_key():
    result = run_i18n("""
const T=I.create({locale:'fr-FR',messages:{fr:{'action.play':'Lire'},'fr-FR':{'common.cancel':'Annuler'}}});
T.addMessages('en',{'extension.help':'Help {topic}'});
console.log(JSON.stringify({play:T.t('action.play'),cancel:T.t('common.cancel'),pause:T.t('action.pause'),
 help:T.t('extension.help',{topic:'SRT'}),unknown:T.t('extension.none',{name:'do not insert'}),
 known:T.has('action.pause'),unknownHas:T.has('extension.none'),locales:T.availableLocales(),global:I.has('extension.help')}));
""")
    assert result == {"play": "Lire", "cancel": "Annuler", "pause": "Pause", "help": "Help SRT", "unknown": "extension.none",
                      "known": True, "unknownHas": False, "locales": ["en", "fr", "fr-FR", "ja", "zh-CN", "zh-TW"], "global": False}


def test_explicit_fallback_locale_can_be_extended_but_english_remains_final_fallback():
    result = run_i18n("""
const T=I.create({locale:'zz',fallbackLocale:'fr',messages:{fr:{'action.play':'Lire'}}});
console.log(JSON.stringify({play:T.t('action.play'),pause:T.t('action.pause'),missing:T.t('missing.key')}));
""")
    assert result == {"play": "Lire", "pause": "Pause", "missing": "missing.key"}


def test_named_interpolation_is_literal_nonrecursive_and_keeps_missing_or_object_values_visible():
    result = run_i18n("""
const T=I.create();T.addMessages('zh-TW',{'extension.line':'{name}/{name}/{count}/{flag}/{missing}/{cue}'});
const text=T.t('extension.line',{name:'$&{count}<img>',count:0,flag:false,cue:{text:'not stringified'}});
console.log(JSON.stringify({text,progress:T.t('review.progress',{channel:'A1',total:8}),
 english:T.t('review.progress',{total:3,channel:'C1'},'en')}));
""")
    assert result == {"text": "$&{count}<img>/$&{count}<img>/0/false/{missing}/{cue}",
                      "progress": "A1　8 句", "english": "C1 · 3 lines"}


def test_template_reuse_reads_each_value_again_and_respects_live_catalog_changes():
    result = run_i18n(r"""
const T=I.create({locale:'en'}),params=Object.create({absent:'never'});
let n=0;
Object.defineProperty(params,'N',{get(){return ++n}});
params.big=9007199254740995n;params.s='$&{N}';params.flag=false;params.obj=[];
const template='{{N}}{N}{absent}|{big}|{s}|{flag}|{obj}|{a-b}|{}';
T.addMessages('en',{'example.test':template,'example.other':template});
const seen=[T.t('example.test',params),T.t('example.other',params),T.t('example.test',null)];
T.addMessages('en',{'example.test':'[{N}]'});
seen.push(T.t('example.test',params));
T.addMessages('ja',{'example.test':'{s}{N}'});
seen.push(T.t('example.test',params,'ja'));
for(let i=0;i<800;i++){
 const message=i+':{s}';
 T.addMessages('en',{'example.more':message});
 if(T.t('example.more',params)!==i+':'+params.s)throw Error('stale translation');
}
seen.push(T.t('example.other',params));
console.log(JSON.stringify(seen));
""")
    suffix = "{absent}|9007199254740995|$&{N}|false|{obj}|{a-b}|{}"
    assert result == [
        "{1}2" + suffix, "{3}4" + suffix,
        "{{N}}{N}{absent}|{big}|{s}|{flag}|{obj}|{a-b}|{}",
        "[5]", "$&{N}6", "{7}8" + suffix,
    ]


def test_message_locale_scope_is_nested_exception_safe_and_silent():
    result = run_i18n(r"""
const T=I.create({locale:'en'}),changes=[],seen=[];
T.onChange(name=>changes.push(name));
const play=()=>T.t('action.play');
const result=T.withMessageLocale('ja',()=>{
 seen.push(T.getLocale(),play(),T.t('action.play',{},'zh-CN'));
 try{T.withMessageLocale('zh-TW',()=>{seen.push(play());throw Error('stop')})}catch{}
 return play();
});
console.log(JSON.stringify([changes,seen,result,play(),
 ['ja','zh-CN','zh-TW','en'].map(locale=>T.t('action.play',{},locale))]));
""")
    changes, seen, restored, current, (ja, cn, tw, en) = result
    assert not changes and seen == ["en", ja, cn, tw]
    assert (restored, current) == (ja, en)


def test_ui_translation_never_mutates_original_cue_speaker_or_project_fields():
    result = run_i18n("""
const cue=Object.freeze({id:1,text:'播放 / Play / <b>原文</b>',orig:'未核',spk:'Delete',start:10,end:12,st:1});
const project=Object.freeze({version:4,recording_id:'a'.repeat(64),t0_utc:'2026-10-23T00:00:00.000Z',
 state:Object.freeze({A1:Object.freeze([cue])}),audio_file:'Play_原音.wav'});
const before=JSON.stringify(project),T=I.create({locale:'en'});
T.t('review.progress',{total:1,channel:'A1',project,cue});T.t('review.unassignedSpeaker',{text:cue.text,spk:cue.spk});
console.log(JSON.stringify({same:JSON.stringify(project)===before,cue,keys:Object.keys(project),locale:T.getLocale()}));
""")
    assert result["same"] and result["locale"] == "en"
    assert result["cue"] == {"id": 1, "text": "播放 / Play / <b>原文</b>", "orig": "未核", "spk": "Delete", "start": 10, "end": 12, "st": 1}
    assert result["keys"] == ["version", "recording_id", "t0_utc", "state", "audio_file"]


def test_exported_dictionaries_are_frozen_and_extension_copies_caller_dictionary():
    result = run_i18n("""
const input={'extension.name':'First'},T=I.create();T.addMessages('en',input);input['extension.name']='Changed';
console.log(JSON.stringify({apiFrozen:Object.isFrozen(I),outerFrozen:Object.isFrozen(I.messages),
 innerFrozen:Object.values(I.messages).every(Object.isFrozen),value:T.t('extension.name',{},'en'),
 global:I.has('extension.name')}));
""")
    assert result == {"apiFrozen": True, "outerFrozen": True, "innerFrozen": True, "value": "First", "global": False}


def test_core_language_keys_and_placeholders_match_and_do_not_embed_transcription_brand():
    dictionaries = run_i18n("console.log(JSON.stringify(I.messages));")
    assert set(dictionaries) == {"zh-TW", "en", "ja", "zh-CN"}
    assert all(set(values) == set(dictionaries["en"]) for values in dictionaries.values())
    required = {"action.confirmDeleteCue", "action.chooseCue", "action.playCue", "action.delete",
                "playback.playing", "playback.currentPosition", "playback.playingReplayLabel", "playback.playCueLabel",
                "review.new", "review.unclear", "review.confirm", "review.unassignedSpeaker",
                "workbench.inputPlaceholder", "workbench.inputTitle", "srt.import"}
    assert required <= set(dictionaries["en"])
    for values in dictionaries.values():
        for key, value in values.items():
            assert isinstance(value, str) and value and dictionaries["en"][key]
            assert sorted(re.findall(r"\{([a-zA-Z][a-zA-Z0-9_]*)\}", value)) == sorted(re.findall(r"\{([a-zA-Z][a-zA-Z0-9_]*)\}", dictionaries["en"][key]))
    assert "Meeting Ink" not in json.dumps(dictionaries)


def test_malformed_or_prototype_like_dictionary_updates_fail_before_installing_any_entry():
    result = run_i18n("""
const T=I.create(),before=T.t('action.play'),invalid=[null,[],{'action.play':3},
 {'action.play':'Wrong','bad..key':'bad'},JSON.parse('{"action.play":"Wrong","__proto__":"bad"}'),{'constructor':'bad'}];
const rejected=invalid.map(messages=>{try{T.addMessages('fr',messages);return false;}catch(e){return e instanceof TypeError;}});
console.log(JSON.stringify({rejected,unchanged:T.t('action.play')===before,locales:T.availableLocales(),polluted:{}.bad||null}));
""")
    assert result == {"rejected": [True] * 6, "unchanged": True, "locales": ["en", "ja", "zh-CN", "zh-TW"], "polluted": None}


def test_invalid_locale_changes_are_rejected_without_changing_current_language():
    result = run_i18n("""
const T=I.create(),rejected=['','../en','__proto__',null,12].map(name=>{
 try{T.setLocale(name);return false;}catch(e){return e instanceof TypeError;}});
console.log(JSON.stringify({rejected,locale:T.getLocale(),play:T.t('action.play')}));
""")
    assert result == {"rejected": [True] * 5, "locale": "zh-TW", "play": "播放"}


def test_browser_export_has_no_dom_storage_navigator_or_network_side_effects():
    result = run_i18n("""
const fs=require('node:fs'),vm=require('node:vm'),sandbox={self:{}};
for(const name of ['document','localStorage','sessionStorage','navigator','fetch','XMLHttpRequest','WebSocket'])
 Object.defineProperty(sandbox,name,{get(){throw Error('Unexpected global access: '+name);}});
vm.runInNewContext(fs.readFileSync(require.resolve(""" + json.dumps(MODULE.as_posix()) + """),'utf8'),sandbox);
console.log(JSON.stringify({exported:typeof sandbox.self.VDRI18n.t,locale:sandbox.self.VDRI18n.getLocale(),
 play:sandbox.self.VDRI18n.t('action.play'),keys:Object.keys(sandbox.self)}));
""")
    assert result == {"exported": "function", "locale": "zh-TW", "play": "播放", "keys": ["VDRI18n"]}


def test_builder_loads_ui_dictionary_first_and_core_dictionary_in_worker():
    path = ROOT / "scripts/vdr_review/build.py"
    spec = importlib.util.spec_from_file_location("vdr_i18n_build_test", path)
    builder = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(builder)
    assert builder.MAIN_MODULES[0] == "i18n.js" and builder.MAIN_MODULES.count("i18n.js") == 1
    assert builder.WORKER_MODULES[:2] == ("i18n.js", "i18n_core.js")
    output = builder.build()
    assert output.index("root.VDRI18n=api") < output.index("function createFileSession(")
    # The transcription step names no product: any tool that writes SRT will do.
    guide = (path.parent / "GUIDE.md").read_text(encoding="utf-8")
    assert "任何支援 SRT 的工具" in guide and "Meeting Ink" not in guide + path.read_text(encoding="utf-8")


# #49: the English interface uses US spelling. These UK forms had crept in beside the US majority.
UK_SPELLING = re.compile(
    r"\b\w*(?:colour|behaviour|favour|neighbour|harbour|centre|metre|litre|licence|grey|catalogue|artefact|judgement|manoeuvr|programme)\w*"
    r"|\b\w*(?:cancell|travell|labell|modell|signall)(?:ed|ing)\b"
    r"|\banalys(?:e|ed|es|ing)\b"
    r"|\b(?:organ|recogn|normal|synchron|optim|minim|maxim|visual|initial|summar|priorit|custom|author|special|stabil|util|real|serial|emphas|categor|final|standard|local)is(?:e|ed|es|ing|ation|ations)\b",
    re.I)


def english_texts():
    modules = [(MODULE.parent / name).as_posix() for name in ("i18n_core.js", "i18n_app.js", "i18n_ui.js", "i18n_editor.js")]
    english = run_i18n("for (const m of " + json.dumps(modules) + ") require(m); console.log(JSON.stringify(I.getMessages('en')));")
    assert len(english) > 1000
    return english


def unnamed(keys, code):
    """The keys that no code names, not even by a beginning such as 'conn.mode.' + letter."""
    quoted = set(re.findall(r"""['"`]([A-Za-z][\w.]*)['"`]""", code))
    begun = {name for name in quoted if name.endswith(".")} | set(re.findall(r"""['"]([a-z]\w*\.[\w.]*)['"] *\+""", code)) | set(re.findall(r"`([a-z]\w*\.[\w.]*)\$\{", code))
    begun -= {"appui.", "editor.", "core."}   # of these three catalogues the code gives the names without the first word
    def named(name):
        return name in quoted or any(name.startswith(first) for first in begun)
    return [key for key in keys if not named(key) and not (key.split(".")[0] in ("appui", "editor", "core") and named(key.split(".", 1)[1]))]


def test_no_text_is_kept_that_nothing_shows():
    code = "\n".join(p.read_text(encoding="utf-8") for p in sorted(MODULE.parent.iterdir()) if p.suffix in (".js", ".html") and not p.name.startswith("i18n"))
    assert unnamed(english_texts(), code) == []
    # What the search still finds, and what it takes as named.
    assert unnamed(["ui.a", "ui.b.c", "ui.b.d", "appui.e", "core.f.g", "ui.e"], "text('ui.a'); tr('e'); tr('f.' + g); pick('ui.b.', c)") == ["ui.e"]


def test_english_interface_uses_us_spelling():
    english = english_texts()
    found = {key: UK_SPELLING.findall(text) for key, text in english.items() if UK_SPELLING.search(text)}
    assert not found, found
    # The pattern still catches the forms it was written for.
    assert UK_SPELLING.findall("Centre the map; cancelled; grey; licence; metres; harbour; analyse; organised") == [
        "Centre", "cancelled", "grey", "licence", "metres", "harbour", "analyse", "organised"]
